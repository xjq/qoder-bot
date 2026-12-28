import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppearanceSection } from '../components/AppearanceSection';
import { ChevronDownIcon, KeyIcon } from '../ui/icons';
import { layout, radius, type, useTheme } from '../ui/tokens';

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
  const { p } = useTheme();
  const insets = useSafeAreaInsets();
  const [pat, setPat] = useState('');
  const [patExpanded, setPatExpanded] = useState(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const locked = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (configured) { setPat(''); setPatExpanded(false); }
  }, [configured]);
  const working = busy || pending;
  const showPatForm = !configured || patExpanded || Boolean(error || failure);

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

  const patInputBlock = (
    <View style={styles.fields}>
      <TextInput accessibilityLabel="PAT" value={pat} onChangeText={value => { setPat(value); setFailure(null); }} secureTextEntry
        autoCapitalize="none" autoCorrect={false} autoComplete="off" textContentType="none" importantForAutofill="no"
        editable={!working} placeholder={configured ? '输入新的 PAT' : '输入 PAT'} placeholderTextColor={p.ink3}
        style={[styles.input, { color: p.ink, backgroundColor: p.sidebar, borderColor: p.line2 }]} />
      <Pressable accessibilityRole="button" accessibilityLabel={configured ? '更新连接' : '验证并连接'} disabled={working || pat.trim() === ''}
        accessibilityState={{ disabled: working || pat.trim() === '' }}
        onPress={() => void connect()}
        style={[styles.button, { backgroundColor: working || pat.trim() === '' ? p.primaryDisabledBg : p.primaryBg }]}>
        <Text style={[type.button, { color: working || pat.trim() === '' ? p.primaryDisabledInk : p.primaryInk }]}>
          {working ? '验证中…' : configured ? '更新连接' : '验证并连接'}
        </Text>
      </Pressable>
      {error || failure ? <Text accessibilityRole="alert" style={[type.small, { color: p.danger }]}>{error || failure}</Text> : null}
    </View>
  );

  return (
    <ScrollView keyboardShouldPersistTaps="handled" style={{ flex: 1, backgroundColor: p.sidebar }}
      contentContainerStyle={[styles.screen, { paddingTop: configured ? 12 : Math.max(insets.top, 20), paddingBottom: Math.max(insets.bottom, 20) }]}>
      {configured ? (
        <>
          <AppearanceSection />

          <View style={styles.section}>
            <Text style={[type.group, styles.sectionLabel, { color: p.ink2 }]}>账号与连接</Text>
            <View style={[styles.card, { backgroundColor: p.card, borderColor: p.line }]}>
              <View style={styles.statusRow}>
                <View style={[styles.dot, { backgroundColor: p.green }]} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={[type.rowName, { color: p.ink }]}>已配置</Text>
                  <Text style={[type.caption, { color: p.ink3 }]}>凭据仅保存在本机安全存储</Text>
                </View>
              </View>

              <Pressable accessibilityRole="button" accessibilityLabel="更新 PAT"
                accessibilityState={{ expanded: showPatForm }}
                onPress={() => setPatExpanded(open => !open)}
                style={[styles.actionRow, styles.divider, { borderColor: p.line }]}>
                <View style={styles.rowLeft}>
                  <KeyIcon size={18} color={p.ink2} />
                  <Text style={[type.rowName, { color: p.ink }]}>更新 PAT</Text>
                </View>
                <View style={{ transform: [{ rotate: showPatForm ? '180deg' : '0deg' }] }}>
                  <ChevronDownIcon size={16} color={p.ink3} />
                </View>
              </Pressable>

              {showPatForm ? (
                <View style={styles.patDrawer}>
                  {patInputBlock}
                </View>
              ) : null}

              <Pressable accessibilityRole="button" accessibilityLabel="断开连接" disabled={working}
                accessibilityState={{ disabled: working }} onPress={() => void disconnect()}
                style={[styles.actionRow, styles.divider, { borderColor: p.line, opacity: working ? 0.4 : 1 }]}>
                <Text style={[type.rowName, { color: p.danger }]}>断开连接</Text>
              </Pressable>
            </View>
          </View>

          {updateSection}
        </>
      ) : (
        <>
          <View style={styles.welcomeHead}>
            <Text style={[type.largeTitle, { color: p.ink }]}>连接配置</Text>
            <Text style={[type.small, { color: p.ink2 }]}>输入 PAT 连接云端，凭据仅保存在本机安全存储。</Text>
          </View>
          <View style={[styles.card, styles.cardPad, { backgroundColor: p.card, borderColor: p.line }]}>
            <Text style={[type.small, { color: p.ink2 }]}>PAT</Text>
            {patInputBlock}
          </View>
          {/* 外观分区无论是否已连接都可用：安装级本地偏好，独立于 PAT 与业务缓存。 */}
          <AppearanceSection />
          {updateSection}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { paddingHorizontal: 16, gap: 18 },
  welcomeHead: { gap: 6, paddingHorizontal: 2 },
  section: { gap: 8 },
  sectionLabel: { paddingHorizontal: 4 },
  card: { borderWidth: 1, borderRadius: radius.card, overflow: 'hidden' },
  cardPad: { padding: 14, gap: 10 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 12 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  actionRow: { minHeight: layout.touchTarget, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14 },
  rowLeft: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  divider: { borderTopWidth: 1 },
  patDrawer: { paddingHorizontal: 14, paddingBottom: 14, paddingTop: 4 },
  fields: { gap: 10 },
  input: { ...type.rowName, minHeight: 48, borderWidth: 1, borderRadius: radius.input, paddingHorizontal: 14, paddingVertical: 10 },
  button: { minHeight: 48, borderRadius: radius.card, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
});
