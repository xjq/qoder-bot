import { useMemo, useReducer, useEffect, useRef, useState } from 'react';
import { AppState, BackHandler, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import type { BusinessOwner } from './src/business/owner';
import { createMobileOwner } from './src/business/mobile-owner';
import { toUiError } from './src/business/errors';
import type { Bot, ConfigState, ErrorPayload } from './src/business/types';
import { ConfigScreen } from './src/screens/ConfigScreen';
import { ChatScreen } from './src/screens/ChatScreen';
import { HomeScreen } from './src/screens/HomeScreen';
import { AppUpdateSection } from './src/components/AppUpdateSection';
import { useAppUpdate } from './src/update/useAppUpdate';
import { ThemeProvider } from './src/theme/ThemeProvider';
import { ChevronLeftIcon } from './src/ui/icons';
import { layout, type, useTheme } from './src/ui/tokens';

type Route = { name: 'home' } | { name: 'config' } | { name: 'chat'; bot: Bot };

function AppFrame({ owner }: { owner: BusinessOwner }) {
  // 主题状态源只包裹表现层：换主题不重建 BusinessOwner、路由、会话或草稿。
  return (
    <ThemeProvider>
      <Shell owner={owner} />
    </ThemeProvider>
  );
}

function Shell({ owner }: { owner: BusinessOwner }) {
  const { p } = useTheme();
  const insets = useSafeAreaInsets();
  const [config, setConfig] = useState<ConfigState | null>(null);
  const [bootError, setBootError] = useState<ErrorPayload | null>(null);
  const [route, setRoute] = useState<Route>({ name: 'home' });
  const [busy, setBusy] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);
  const [bootToken, retryBoot] = useReducer((value: number) => value + 1, 0);
  const revisionRef = useRef<string | null>(null);

  // Android-only in-app update (D407). iOS: enabled=false -> no controller, no native calls,
  // no slot. ready gates the startup check on owner.init success (config loaded).
  const isAndroid = Platform.OS === 'android';
  const update = useAppUpdate(isAndroid, config !== null);
  const updateSection = isAndroid ? (
    <AppUpdateSection state={update.state} versionName={update.versionName} versionCode={update.versionCode}
      onCheck={update.check} onConfirmDownload={update.confirmDownload} onConfirmInstall={update.confirmInstall} />
  ) : undefined;

  useEffect(() => owner.onConfig((state) => {
    setConfig(state);
    if (!state.configured) setRoute({ name: 'config' });
  }), [owner]);

  useEffect(() => {
    let alive = true;
    setBootError(null);
    owner.init().then((state) => {
      if (!alive) return;
      setConfig(state);
      if (!state.configured) setRoute({ name: 'config' });
    }).catch((error) => {
      if (alive) setBootError(toUiError(error));
    });
    return () => { alive = false; };
  }, [owner, bootToken]);

  useEffect(() => () => { void owner.shutdown(); }, [owner]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void owner.reconcile().catch(() => undefined);
    });
    return () => subscription.remove();
  }, [owner]);

  useEffect(() => {
    const revision = config?.revision ?? null;
    if (revisionRef.current !== null && revision !== revisionRef.current) {
      setRoute(current => current.name === 'chat'
        ? (config?.configured ? { name: 'home' } : { name: 'config' })
        : current);
    }
    revisionRef.current = revision;
  }, [config?.revision, config?.configured]);

  // Issue #129: Android back / edge swipe on the settings page returns to the Bot list, same as the
  // header button. The Shell renders exactly one route, so this is the only listener there; the
  // startup screen and the unconfigured page register nothing and leave the default exit.
  const configured = Boolean(config?.configured);
  useEffect(() => {
    if (!configured || route.name !== 'config') return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setRoute({ name: 'home' });
      return true;
    });
    return () => subscription.remove();
  }, [configured, route.name]);

  const connect = async (pat: string) => {
    setBusy(true);
    setConfigError(null);
    try {
      const result = await owner.configure(pat);
      setConfig(result.data);
      setRoute({ name: 'home' });
      return true;
    } catch (error) {
      const ui = toUiError(error);
      setConfigError(ui.message);
      if (ui.code === 'PAT_INVALID') return false;
      throw error;
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    setConfigError(null);
    try {
      const result = await owner.disconnect();
      setConfig(result.data);
      setRoute({ name: 'config' });
    } catch (error) {
      setConfigError(toUiError(error).message);
      await owner.reconcile().catch(() => undefined);
      throw error;
    } finally {
      setBusy(false);
    }
  };

  if (!config) {
    return (
      <View style={[styles.center, { backgroundColor: p.main }]}>
        <Text accessibilityRole="text" accessibilityLiveRegion="polite" style={[type.rowName, { color: p.ink2 }]}>
          {bootError ? `连接检查失败：${bootError.message}` : '正在检查并自动恢复连接…'}
        </Text>
        {bootError ? (
          <Pressable accessibilityRole="button" accessibilityLabel="重试连接检查" onPress={() => retryBoot()}
            style={[styles.retry, { borderColor: p.line2 }]}>
            <Text style={[type.rowName, { color: p.accent }]}>重试</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }

  if (!config.configured) {
    return (
      <View style={{ flex: 1, backgroundColor: p.main, paddingTop: insets.top }}>
        <ConfigScreen configured={false} busy={busy} error={configError}
          onConnect={connect} onDisconnect={disconnect} updateSection={updateSection} />
      </View>
    );
  }

  if (route.name === 'config') {
    return (
      <View style={{ flex: 1, backgroundColor: p.main }}>
        <View style={[styles.configHeader, { paddingTop: insets.top, minHeight: layout.headerMinHeight + insets.top, borderColor: p.line }]}>
          <Pressable accessibilityRole="button" accessibilityLabel="返回 Bot 列表" onPress={() => setRoute({ name: 'home' })} style={styles.back}>
            <ChevronLeftIcon size={20} color={p.ink2} />
            <Text style={[type.button, { color: p.ink2 }]}>返回</Text>
          </Pressable>
          <Text style={[type.headerTitle, { color: p.ink }]}>设置</Text>
          <View style={styles.back} />
        </View>
        <ConfigScreen configured busy={busy} error={configError} onConnect={connect} onDisconnect={disconnect} updateSection={updateSection} />
      </View>
    );
  }

  if (route.name === 'chat') {
    return (
      <ChatScreen owner={owner} bot={route.bot} revision={config.revision} blocked={false}
        onBack={() => setRoute({ name: 'home' })}
        onArchived={() => setRoute({ name: 'home' })} />
    );
  }

  return (
    <HomeScreen owner={owner} revision={config.revision}
      onOpenChat={bot => setRoute({ name: 'chat', bot })}
      onOpenConfig={() => { setConfigError(null); setRoute({ name: 'config' }); }} />
  );
}

export default function App() {
  const owner = useMemo(() => createMobileOwner(), []);
  return (
    <SafeAreaProvider>
      <AppFrame owner={owner} />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, paddingHorizontal: 24 },
  retry: { minHeight: layout.touchTarget, minWidth: 96, borderWidth: 1, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  configHeader: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingBottom: 8, borderBottomWidth: 1 },
  back: { minWidth: layout.touchTarget, minHeight: layout.touchTarget, flexDirection: 'row', gap: 2, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 6 },
});
