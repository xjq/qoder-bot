// D407 (Issue #27): pure presentational Android update block. Props-driven, no business or
// native imports, injected into ConfigScreen through an optional slot. No download percentage
// (the frozen ports expose no progress callback). Double confirmation is preserved: the
// "下载更新" / "安装更新" buttons are explicit user gates, and the system installer confirms again.
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { radius, type, useTheme } from '../ui/tokens';
import type { UpdateState } from '../business/app-update';

export interface AppUpdateSectionProps {
  state: UpdateState;
  versionName: string | null;
  versionCode: number | null;
  onCheck: () => void;
  onConfirmDownload: () => void;
  onConfirmInstall: () => void;
}

function formatSize(bytes: number | null): string | null {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return null;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

export function AppUpdateSection({ state, versionName, versionCode, onCheck, onConfirmDownload, onConfirmInstall }: AppUpdateSectionProps) {
  const { p } = useTheme();
  const { phase, candidate, error, upToDate } = state;
  const busy = phase === 'checking' || phase === 'downloading' || phase === 'verifying' || phase === 'installing';
  const size = candidate ? formatSize(candidate.sizeBytes) : null;

  const button = (label: string, onPress: () => void, disabled: boolean, primary: boolean) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled}
      accessibilityState={{ disabled }} onPress={onPress}
      style={[styles.button, {
        backgroundColor: primary ? p.accent : p.card,
        borderColor: primary ? p.accent : p.line2,
        opacity: disabled ? 0.35 : 1,
      }]}>
      <Text style={[type.rowName, { color: primary ? p.accentInk : p.ink }]}>{label}</Text>
    </Pressable>
  );

  return (
    <View style={[styles.section, { borderColor: p.line }]}>
      <Text style={[type.headerTitle, { color: p.ink }]}>应用更新</Text>
      <Text style={[type.small, { color: p.ink2 }]}>
        {`当前版本 ${versionName ?? '—'}（${versionCode ?? '—'}）`}
      </Text>

      {phase === 'idle' && upToDate ? <Text style={[type.small, { color: p.ink2 }]}>已是最新版本</Text> : null}
      {phase === 'checking' ? <Text style={[type.small, { color: p.ink2 }]}>正在检查更新…</Text> : null}
      {phase === 'downloading' ? <Text style={[type.small, { color: p.ink2 }]}>正在下载更新…</Text> : null}
      {phase === 'verifying' ? <Text style={[type.small, { color: p.ink2 }]}>正在校验更新包…</Text> : null}
      {phase === 'installing' ? <Text style={[type.small, { color: p.ink2 }]}>已交由系统安装器处理</Text> : null}

      {phase === 'available' && candidate ? (
        <View style={styles.detail}>
          <Text style={[type.rowName, { color: p.ink }]}>{`发现新版本 ${candidate.versionName}（${candidate.versionCode}）`}</Text>
          {size ? <Text style={[type.small, { color: p.ink2 }]}>{`大小 ${size}`}</Text> : null}
          {button('下载更新', onConfirmDownload, false, true)}
        </View>
      ) : null}

      {phase === 'ready' ? (
        <View style={styles.detail}>
          <Text style={[type.small, { color: p.ink2 }]}>下载完成，校验通过，可安装</Text>
          {button('安装更新', onConfirmInstall, false, true)}
        </View>
      ) : null}

      {phase === 'failed' && error ? (
        <View style={styles.detail}>
          <Text accessibilityRole="alert" style={[type.small, { color: p.danger }]}>{error.message}</Text>
          {button('重新检查', onCheck, false, false)}
        </View>
      ) : null}

      {phase === 'idle' ? button(upToDate ? '重新检查' : '检查更新', onCheck, false, false) : null}
      {busy ? button('检查更新', onCheck, true, false) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 12, borderWidth: 0.5, borderRadius: radius.card, padding: 16 },
  detail: { gap: 10 },
  button: { minHeight: 48, borderWidth: 0.5, borderRadius: radius.option, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
});