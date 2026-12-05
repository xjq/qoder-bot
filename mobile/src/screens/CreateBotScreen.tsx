import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AvatarPicker } from '../components/AvatarPicker';
import type { Avatar } from '../types';
import { DEFAULT_AVATAR } from '../ui/marks';
import { radius, type, useTheme } from '../ui/tokens';

export interface CreateBotInput { name: string; avatar: Avatar }
export interface CreateBotScreenProps {
  onCreate: (input: CreateBotInput) => void | Promise<void>;
  onClose: () => void;
  canCreate: boolean;
  busy: boolean;
  error: string | null;
}
export function CreateBotScreen({ onCreate, onClose, canCreate, busy, error }: CreateBotScreenProps) {
  const { p } = useTheme();
  const insets = useSafeAreaInsets();
  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState<Avatar>({ ...DEFAULT_AVATAR });
  const [locked, setLocked] = useState(false);
  const [unknown, setUnknown] = useState(false);
  const [focused, setFocused] = useState(false);
  const submitted = useRef<{ name: string; avatar: Avatar; error: string | null; inFlight: boolean; acknowledged: boolean; sawBusy: boolean } | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; submitted.current = null; };
  }, []);
  useEffect(() => {
    const operation = submitted.current;
    if (!operation) return;
    if (busy) operation.sawBusy = true;
    if (name !== operation.name || avatar !== operation.avatar || error !== operation.error || (operation.sawBusy && !busy)) {
      operation.acknowledged = true; setUnknown(false);
    }
    if (operation.acknowledged && !operation.inFlight) { submitted.current = null; setLocked(false); }
  }, [busy, error, name, avatar]);
  const trimmedName = name.trim();
  const oversized = trimmedName.length > 100;
  const enabled = canCreate && !busy && !locked && trimmedName.length >= 1 && !oversized;
  const create = () => {
    if (!enabled || submitted.current) return;
    const operation = { name, avatar, error, inFlight: true, acknowledged: false, sawBusy: false };
    submitted.current = operation; setLocked(true); setUnknown(false);
    const settle = (failed = false) => {
      if (!mounted.current || submitted.current !== operation) return;
      operation.inFlight = false;
      if (failed && !operation.acknowledged) setUnknown(true);
      if (operation.acknowledged) { submitted.current = null; setLocked(false); }
    };
    try {
      const result = onCreate({ name: trimmedName, avatar });
      if (result) void Promise.resolve(result).then(() => settle(), () => settle(true));
      else settle();
    } catch { settle(true); }
  };
  return <ScrollView keyboardShouldPersistTaps="handled" style={{ flex: 1, backgroundColor: p.main }}
    contentContainerStyle={{ paddingTop: Math.max(insets.top, 16) }}>
    <View testID="create-safe-area" style={[styles.screen, { paddingBottom: Math.max(insets.bottom, 10) }]}>
      <View style={styles.header}><Text style={[type.headerTitle, { color: p.ink }]}>创建 Bot</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="关闭" onPress={onClose} style={styles.close}><Text style={[type.rowName, { color: p.ink2 }]}>关闭</Text></Pressable></View>
      <TextInput accessibilityLabel="Bot 名字" value={name} onChangeText={setName} editable={!busy} placeholder="Bot 名字" placeholderTextColor={p.ink3}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        style={[styles.input, { color: p.ink, backgroundColor: p.card, borderColor: focused ? p.accentText : p.line2 }]} />
      <View pointerEvents={busy ? 'none' : 'auto'} accessibilityElementsHidden={busy} importantForAccessibility={busy ? 'no-hide-descendants' : 'auto'}>
        <AvatarPicker value={avatar} onChange={value => { if (!busy) setAvatar(value); }} /></View>
      {oversized ? <Text accessibilityRole="alert" style={[type.small, { color: p.danger }]}>Bot 名字须为 1–100 个字符</Text> : null}
      {!canCreate ? <Text accessibilityRole="alert" style={[type.small, { color: p.ink2 }]}>固定提示词尚未配置</Text> : null}
      {error || unknown ? <Text accessibilityRole="alert" style={[type.small, { color: p.danger }]}>{error || '创建结果未知，请核对记录后重试'}</Text> : null}
      <Pressable accessibilityRole="button" accessibilityLabel="创建" disabled={!enabled} accessibilityState={{ disabled: !enabled }} onPress={create}
        style={[styles.create, { backgroundColor: p.accent, opacity: enabled ? 1 : 0.35 }]}><Text style={[type.rowName, { color: p.accentInk }]}>{busy ? '创建中…' : '创建'}</Text></Pressable>
    </View>
  </ScrollView>;
}
const styles = StyleSheet.create({
  screen: { paddingHorizontal: 20, gap: 16 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  close: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  input: { ...type.rowName, minHeight: 48, borderWidth: 0.5, borderRadius: radius.input, paddingHorizontal: 14, paddingVertical: 10 },
  create: { minHeight: 48, borderRadius: radius.option, alignItems: 'center', justifyContent: 'center' },
});
