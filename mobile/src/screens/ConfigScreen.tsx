import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppearanceSection } from '../components/AppearanceSection';
import { radius, type, useTheme } from '../ui/tokens';

export interface ConfigScreenProps {
  // true = verified, false = rejected candidate (e.g. 401), rejection = unknown outcome.
  onConnect: (pat: string) => Promise<boolean>;
  configured: boolean;
  onDisconnect: () => void | Promise<void>;
  busy: boolean;
  error: string | null;
  // Optional Android-only update block injected by Shell; ConfigScreen stays purely
  // presentational and renders the node verbatim (iOS passes nothing).
  updateSection?: ReactNode;
}
export function ConfigScreen({ onConnect, configured, onDisconnect, busy, error, updateSection }: ConfigScreenProps) {
  const { p, status } = useTheme();
  const insets = useSafeAreaInsets();
  const [pat, setPat] = useState('');
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const locked = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { if (configured) setPat(''); }, [configured]);
  const working = busy || pending;
  const connect = async () => {
    if (working || pat.trim() === '' || locked.current) return;
    locked.current = true; setPending(true); setFailure(null);
    try {
      const verified = await onConnect(pat);
      if (!mounted.current) return;
      if (verified === true) setPat('');
      else if (verified === false) setFailure('验证失败，请修改 PAT 后重试');
      else { setPat(''); setFailure('连接结果未知，请核对后重试'); }
    } catch {
      if (mounted.current) { setPat(''); setFailure('连接结果未知，请核对后重试'); }
    } finally {
      locked.current = false;
      if (mounted.current) setPending(false);
    }
  };
  const disconnect = async () => {
    if (working || locked.current) return;
    locked.current = true; setPat(''); setPending(true); setFailure(null);
    try { await onDisconnect(); }
    catch { if (mounted.current) setFailure('连接结果未知，请核对后重试'); }
    finally { locked.current = false; if (mounted.current) setPending(false); }
  };
  return <ScrollView keyboardShouldPersistTaps="handled" style={{ flex: 1, backgroundColor: p.main }}
    contentContainerStyle={[styles.screen, { paddingTop: Math.max(insets.top, 16), paddingBottom: Math.max(insets.bottom, 10) }]}>
    <Text style={[type.largeTitle, { color: p.ink }]}>连接配置</Text>
    <Text style={[type.small, { color: p.ink2 }]}>验证与凭据保存由后端接入方负责，此屏不建立网络连接。</Text>
    <View style={styles.fields}>
      {configured ? <Text style={[type.rowName, { color: p.ink }]}>已配置</Text> : null}
      <Text style={[type.small, { color: p.ink2 }]}>PAT</Text>
      <TextInput accessibilityLabel="PAT" value={pat} onChangeText={value => { setPat(value); setFailure(null); }} secureTextEntry
        autoCapitalize="none" autoCorrect={false} autoComplete="off" textContentType="none" importantForAutofill="no"
        editable={!working} placeholder="输入 PAT" placeholderTextColor={p.ink3}
        style={[styles.input, { color: p.ink, backgroundColor: p.card, borderColor: p.line2 }]} />
      <Pressable accessibilityRole="button" accessibilityLabel={configured ? '更新连接' : '验证并连接'} disabled={working || pat.trim() === ''} accessibilityState={{ disabled: working || pat.trim() === '' }}
        onPress={() => void connect()} style={[styles.button, { backgroundColor: working || pat.trim() === '' ? p.primaryDisabledBg : p.primaryBg, borderColor: 'transparent' }]}>
        <Text style={[type.button, { color: working || pat.trim() === '' ? p.primaryDisabledInk : p.primaryInk }]}>{working ? '验证中…' : configured ? '更新连接' : '验证并连接'}</Text></Pressable>
      {configured ? <Pressable accessibilityRole="button" accessibilityLabel="断开连接" disabled={working} accessibilityState={{ disabled: working }} onPress={() => void disconnect()}
        style={[styles.button, { backgroundColor: p.card, borderColor: status.danger.border, opacity: working ? 0.35 : 1 }]}><Text style={[type.button, { color: p.danger }]}>断开连接</Text></Pressable> : null}
    </View>
    {error || failure ? <Text accessibilityRole="alert" style={[type.small, { color: p.danger }]}>{error || failure}</Text> : null}
    {/* 外观分区无论是否已连接都可用：安装级本地偏好，独立于 PAT 与业务缓存。 */}
    <AppearanceSection />
    {updateSection}
  </ScrollView>;
}
const styles = StyleSheet.create({
  screen: { paddingHorizontal: 20, gap: 16 },
  fields: { gap: 12 },
  input: { ...type.rowName, minHeight: 48, borderWidth: 1, borderRadius: radius.input, paddingHorizontal: 14, paddingVertical: 10 },
  button: { minHeight: 48, borderWidth: 1, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
});
