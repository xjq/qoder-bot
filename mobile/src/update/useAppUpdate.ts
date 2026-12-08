// D407 (Issue #27): Android-only update UI lifecycle. Holds the frozen controller instance,
// subscribes to its state, fires the startup check after owner.init succeeds, and implements
// O-4 (rebuild + re-check when returning to foreground after the installing terminal handoff).
// iOS passes enabled=false: no controller, no native calls, no version reads -> zero behavior.
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as Application from 'expo-application';
import { createAppUpdateController } from '../business/app-update-adapters';
import type { AppUpdateController, UpdateState } from '../business/app-update';

const IDLE: UpdateState = { phase: 'idle', candidate: null, error: null, upToDate: false };

// Construction reads nativeBuildVersion; the frozen constructor rejects invalid values.
// Fail silently (no update entry behavior) rather than crashing the config screen.
function safeCreate(): AppUpdateController | null {
  try {
    return createAppUpdateController();
  } catch {
    return null;
  }
}

export interface AppUpdateApi {
  state: UpdateState;
  versionName: string | null;
  versionCode: number | null;
  check: () => void;
  confirmDownload: () => void;
  confirmInstall: () => void;
}

export function useAppUpdate(enabled: boolean, ready: boolean): AppUpdateApi {
  const [controller, setController] = useState<AppUpdateController | null>(() => (enabled ? safeCreate() : null));
  const [state, setState] = useState<UpdateState>(() => controller?.getState() ?? IDLE);
  const checkedRef = useRef<AppUpdateController | null>(null);

  // Bind the state subscription to the current controller instance.
  useEffect(() => {
    if (!controller) {
      setState(IDLE);
      return;
    }
    setState(controller.getState());
    return controller.onState(setState);
  }, [controller]);

  // Startup check: fire-and-forget once per controller instance after init success.
  // Silent failure, no polling, no auto-retry; independent of owner.reconcile.
  useEffect(() => {
    if (!enabled || !ready || !controller) return;
    if (checkedRef.current === controller) return;
    checkedRef.current = controller;
    void controller.check().catch(() => undefined);
  }, [enabled, ready, controller]);

  // O-4: the installing phase is a terminal handoff to the system installer. On return to
  // foreground, rebuild the controller (dropping only the update phase) and re-check; an
  // upgraded build reports upToDate, a cancelled install can restart the flow. The business
  // owner and user data are never touched.
  useEffect(() => {
    if (!enabled) return;
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      if (controller?.getState().phase !== 'installing') return;
      setController(safeCreate());
    });
    return () => subscription.remove();
  }, [enabled, controller]);

  const check = useCallback(() => { void controller?.check().catch(() => undefined); }, [controller]);
  const confirmDownload = useCallback(() => { void controller?.confirmDownload().catch(() => undefined); }, [controller]);
  const confirmInstall = useCallback(() => { void controller?.confirmInstall().catch(() => undefined); }, [controller]);

  const versionName = enabled ? Application.nativeApplicationVersion : null;
  const rawCode = enabled ? Number(Application.nativeBuildVersion) : NaN;
  const versionCode = Number.isSafeInteger(rawCode) && rawCode > 0 ? rawCode : null;

  return { state, versionName, versionCode, check, confirmDownload, confirmInstall };
}