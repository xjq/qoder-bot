import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AvatarPicker } from '../components/AvatarPicker';
import type { Bot } from '../business/types';
import type { Avatar } from '../types';
import { CheckIcon, CloseIcon } from '../ui/icons';
import { BotMark, DEFAULT_AVATAR, Mark } from '../ui/marks';
import { layout, radius, type, useTheme } from '../ui/tokens';

// C022 定案上限；服务端校验仍是权威。
const GROUP_MEMBERS_MAX = 10;

export interface CreateGroupInput { name: string; avatar: Avatar; members: string[] }
export interface CreateGroupScreenProps {
  onCreate: (input: CreateGroupInput) => void | Promise<void>;
  onClose: () => void;
  busy: boolean;
  error: string | null;
  candidates: Bot[];
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
}

const validName = (name: string) => [...name].length >= 1 && [...name].length <= 100
  && !/[\u0000-\u001f\u007f-\u009f]/.test(name);

export function CreateGroupScreen({ onCreate, onClose, busy, error, candidates, hasMore, loadingMore, onLoadMore }: CreateGroupScreenProps) {
  const { dark, p } = useTheme();
  const insets = useSafeAreaInsets();
  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState<Avatar>({ ...DEFAULT_AVATAR });
  const [members, setMembers] = useState<string[]>([]);
  const [locked, setLocked] = useState(false);
  const [unknown, setUnknown] = useState(false);
  const submitted = useRef<{ key: string; error: string | null; inFlight: boolean; acknowledged: boolean; sawBusy: boolean } | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; submitted.current = null; };
  }, []);
  const key = `${name}\u0000${avatar.shape}\u0000${avatar.color}\u0000${members.join(',')}`;
  useEffect(() => {
    const operation = submitted.current;
    if (!operation) return;
    if (busy) operation.sawBusy = true;
    if (key !== operation.key || error !== operation.error || (operation.sawBusy && !busy)) {
      operation.acknowledged = true; setUnknown(false);
    }
    if (operation.acknowledged && !operation.inFlight) { submitted.current = null; setLocked(false); }
  }, [busy, error, key]);
  const trimmedName = name.trim();
  const oversized = [...trimmedName].length > 100;
  const tooMany = members.length > GROUP_MEMBERS_MAX;
  const enabled = !busy && !locked && validName(trimmedName) && members.length >= 1 && !tooMany;
  const toggle = (botId: string) => {
    if (busy) return;
    setMembers(before => before.includes(botId) ? before.filter(id => id !== botId) : [...before, botId]);
  };
  const create = () => {
    if (!enabled || submitted.current) return;
    const operation = { key, error, inFlight: true, acknowledged: false, sawBusy: false };
    submitted.current = operation; setLocked(true); setUnknown(false);
    const settle = (failed = false) => {
      if (!mounted.current || submitted.current !== operation) return;
      operation.inFlight = false;
      if (failed && !operation.acknowledged) setUnknown(true);
      if (operation.acknowledged) { submitted.current = null; setLocked(false); }
    };
    try {
      const result = onCreate({ name: trimmedName, avatar, members });
      if (result) void Promise.resolve(result).then(() => settle(), () => settle(true));
      else settle();
    } catch { settle(true); }
  };

  // C165: iOS-only keyboard padding keeps the create button reachable above the IME; Android unchanged.
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: p.sidebar }}>
      <View style={[styles.header, { paddingTop: insets.top, minHeight: layout.headerMinHeight + insets.top }]}>
        <Text style={[type.headerTitle, { color: p.ink }]}>新建群聊</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="关闭" onPress={onClose} style={styles.close}>
          <CloseIcon size={18} color={p.ink2} />
        </Pressable>
      </View>

      <ScrollView keyboardShouldPersistTaps="handled" style={{ flex: 1 }} contentContainerStyle={styles.screen}>
        <View style={[styles.card, styles.identityCard, { backgroundColor: p.card, borderColor: p.line }]}>
          <Mark look={avatar} dark={dark} size={46} />
          <TextInput accessibilityLabel="群聊名字" value={name} onChangeText={setName} editable={!busy} placeholder="群聊名字" placeholderTextColor={p.ink3}
            style={[styles.input, { color: p.ink, backgroundColor: p.sidebar, borderColor: p.line2 }]} />
        </View>

        <View pointerEvents={busy ? 'none' : 'auto'} accessibilityElementsHidden={busy} importantForAccessibility={busy ? 'no-hide-descendants' : 'auto'}>
          <AvatarPicker value={avatar} onChange={value => { if (!busy) setAvatar(value); }} />
        </View>

        <View style={styles.section}>
          <Text style={[type.group, styles.sectionLabel, { color: p.ink2 }]}>选择成员（1–{GROUP_MEMBERS_MAX}，已选 {members.length}）</Text>
          <View style={[styles.card, { backgroundColor: p.card, borderColor: p.line }]}>
            {candidates.length === 0 ? (
              <Text style={[type.small, styles.emptyCard, { color: p.ink3 }]}>暂无已加载的普通 Bot 可选</Text>
            ) : candidates.map((bot, index) => {
              const selected = members.includes(bot.id);
              return (
                <Pressable key={bot.id} accessibilityRole="button" accessibilityLabel={`选择成员 ${bot.name}`}
                  accessibilityState={{ selected, disabled: busy }} disabled={busy} onPress={() => toggle(bot.id)}
                  style={[styles.member, index > 0 ? [styles.divider, { borderColor: p.line }] : null, { opacity: busy ? 0.5 : 1 }]}>
                  <BotMark bot={bot} dark={dark} size={30} />
                  <Text numberOfLines={1} style={[type.rowName, { color: p.ink, flex: 1 }]}>{bot.name}</Text>
                  <View style={[styles.checkCircle, {
                    borderColor: selected ? p.accent : p.line2,
                    backgroundColor: selected ? p.accent : 'transparent',
                  }]}>
                    {selected ? <CheckIcon size={14} color={p.primaryInk} /> : null}
                  </View>
                </Pressable>
              );
            })}
            {hasMore ? (
              <Pressable accessibilityRole="button" accessibilityLabel="加载更多候选成员" disabled={busy || loadingMore} onPress={onLoadMore}
                style={[styles.member, styles.divider, { borderColor: p.line, opacity: busy || loadingMore ? 0.45 : 1 }]}>
                <Text style={[type.small, { color: p.accent }]}>{loadingMore ? '正在加载…' : '加载更多候选成员…'}</Text>
              </Pressable>
            ) : null}
          </View>
          {hasMore ? <Text style={[type.caption, { color: p.ink3, paddingHorizontal: 4 }]}>候选仅含已加载的 Bot；未加载不代表不存在</Text> : null}
        </View>
      </ScrollView>

      <View style={[styles.footer, { borderColor: p.line, backgroundColor: p.sidebar, paddingBottom: Math.max(insets.bottom, 12) }]}>
        {oversized ? <Text accessibilityRole="alert" style={[type.small, { color: p.danger }]}>群聊名字须为 1–100 个字符</Text> : null}
        {tooMany ? <Text accessibilityRole="alert" style={[type.small, { color: p.danger }]}>群成员最多 {GROUP_MEMBERS_MAX} 个</Text> : null}
        {members.length === 0 ? <Text style={[type.caption, { color: p.ink3 }]}>至少选择 1 个成员</Text> : null}
        {error || unknown ? <Text accessibilityRole="alert" style={[type.small, { color: p.danger }]}>{error || '创建结果未知，请刷新列表核对后重试'}</Text> : null}
        <Pressable accessibilityRole="button" accessibilityLabel="创建群聊" disabled={!enabled} accessibilityState={{ disabled: !enabled }} onPress={create}
          style={[styles.create, { backgroundColor: enabled ? p.primaryBg : p.primaryDisabledBg }]}>
          <Text style={[type.button, { color: enabled ? p.primaryInk : p.primaryDisabledInk }]}>{busy ? '创建中…' : '创建群聊'}</Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 18, paddingRight: 8, paddingBottom: 4 },
  close: { minHeight: layout.touchTarget, minWidth: layout.touchTarget, alignItems: 'center', justifyContent: 'center' },
  screen: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 20, gap: 16 },
  section: { gap: 8 },
  sectionLabel: { paddingHorizontal: 4 },
  card: { borderWidth: 1, borderRadius: radius.card, overflow: 'hidden' },
  identityCard: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  input: { ...type.rowName, flex: 1, minHeight: 48, borderWidth: 1, borderRadius: radius.input, paddingHorizontal: 12, paddingVertical: 10 },
  emptyCard: { textAlign: 'center', paddingVertical: 18, paddingHorizontal: 14 },
  divider: { borderTopWidth: 1 },
  member: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52, paddingHorizontal: 14, paddingVertical: 8 },
  checkCircle: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  footer: { borderTopWidth: 1, paddingHorizontal: 16, paddingTop: 12, gap: 8 },
  create: { minHeight: 48, borderRadius: radius.card, alignItems: 'center', justifyContent: 'center' },
});