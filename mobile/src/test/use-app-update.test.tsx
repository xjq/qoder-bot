// D407 (Issue #27): update UI lifecycle hook — startup check gating, state subscription,
// action delegation, and O-4 foreground rebuild after the installing terminal handoff.
// The adapter factory is mocked; no native module, network, or install is touched.
jest.mock('../business/app-update-adapters', () => ({ createAppUpdateController: jest.fn() }));
jest.mock('expo-application', () => ({ nativeApplicationVersion: '0.1.0', nativeBuildVersion: '2' }));

import { AppState } from 'react-native';
import { act, renderHook } from '@testing-library/react-native';
import { useAppUpdate } from '../update/useAppUpdate';
import { createAppUpdateController } from '../business/app-update-adapters';
import type { UpdateState } from '../business/app-update';

const factory = createAppUpdateController as jest.Mock;
const IDLE: UpdateState = { phase: 'idle', candidate: null, error: null, upToDate: false };

interface FakeController {
  getState(): UpdateState;
  onState(listener: (s: UpdateState) => void): () => void;
  check: jest.Mock;
  confirmDownload: jest.Mock;
  confirmInstall: jest.Mock;
  emit(next: UpdateState): void;
}

function fakeController(): FakeController {
  let state = IDLE;
  const listeners = new Set<(s: UpdateState) => void>();
  return {
    getState: () => state,
    onState: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    check: jest.fn(async () => state),
    confirmDownload: jest.fn(async () => state),
    confirmInstall: jest.fn(async () => state),
    emit: (next) => { state = next; for (const listener of listeners) listener(state); },
  };
}

let instances: FakeController[] = [];
let foreground: ((next: string) => void) | null = null;

beforeEach(() => {
  instances = [];
  foreground = null;
  factory.mockImplementation(() => { const controller = fakeController(); instances.push(controller); return controller; });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
    foreground = handler as (next: string) => void;
    return { remove: jest.fn() } as never;
  });
});

afterEach(() => { jest.restoreAllMocks(); });

test('enabled=false（iOS）不构造控制器、不读版本、check 为空操作', () => {
  const { result } = renderHook(() => useAppUpdate(false, true));
  expect(factory).not.toHaveBeenCalled();
  expect(result.current.versionName).toBeNull();
  expect(result.current.versionCode).toBeNull();
  expect(result.current.state.phase).toBe('idle');
  act(() => { result.current.check(); });
  expect(instances).toHaveLength(0);
});

test('enabled=true 但 ready=false 时构造控制器但不触发启动检查', () => {
  renderHook(() => useAppUpdate(true, false));
  expect(factory).toHaveBeenCalledTimes(1);
  expect(instances[0].check).not.toHaveBeenCalled();
});

test('ready=true 后启动检查 fire-and-forget 触发一次', () => {
  renderHook(() => useAppUpdate(true, true));
  expect(instances[0].check).toHaveBeenCalledTimes(1);
});

test('版本信息取自 expo-application（Android）', () => {
  const { result } = renderHook(() => useAppUpdate(true, true));
  expect(result.current.versionName).toBe('0.1.0');
  expect(result.current.versionCode).toBe(2);
});

test('订阅控制器状态：emit 后 hook 状态更新', () => {
  const { result } = renderHook(() => useAppUpdate(true, true));
  act(() => { instances[0].emit({ phase: 'checking', candidate: null, error: null, upToDate: false }); });
  expect(result.current.state.phase).toBe('checking');
});

test('confirmDownload / confirmInstall 委托当前控制器', () => {
  const { result } = renderHook(() => useAppUpdate(true, true));
  act(() => { result.current.confirmDownload(); });
  act(() => { result.current.confirmInstall(); });
  expect(instances[0].confirmDownload).toHaveBeenCalledTimes(1);
  expect(instances[0].confirmInstall).toHaveBeenCalledTimes(1);
});

test('O-4：installing 终态后回前台重建控制器并重新检查', () => {
  const { result } = renderHook(() => useAppUpdate(true, true));
  expect(factory).toHaveBeenCalledTimes(1);
  act(() => { instances[0].emit({ phase: 'installing', candidate: null, error: null, upToDate: false }); });
  act(() => { foreground?.('active'); });
  expect(factory).toHaveBeenCalledTimes(2);
  expect(instances[1].check).toHaveBeenCalledTimes(1);
  expect(result.current.state.phase).toBe('idle');
});

test('O-4 负例：非 installing 相位回前台不重建', () => {
  renderHook(() => useAppUpdate(true, true));
  act(() => { instances[0].emit({ phase: 'ready', candidate: null, error: null, upToDate: false }); });
  act(() => { foreground?.('active'); });
  expect(factory).toHaveBeenCalledTimes(1);
});

test('O-4 负例：非 active 状态不重建', () => {
  renderHook(() => useAppUpdate(true, true));
  act(() => { instances[0].emit({ phase: 'installing', candidate: null, error: null, upToDate: false }); });
  act(() => { foreground?.('background'); });
  expect(factory).toHaveBeenCalledTimes(1);
});

test('构造抛错时静默降级为空控制器，不崩溃', () => {
  factory.mockImplementation(() => { throw new Error('invalid versionCode'); });
  const { result } = renderHook(() => useAppUpdate(true, true));
  expect(result.current.state.phase).toBe('idle');
  act(() => { result.current.check(); result.current.confirmDownload(); result.current.confirmInstall(); });
});