// Native dimensions adapted from DS Bot's mobile composer; no photos or transport.
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Avatar } from '../types';
import { ArrowUpIcon, StopIcon } from '../ui/icons';
import { Mark } from '../ui/marks';
import { elevation, layout, radius, type, useTheme } from '../ui/tokens';

export interface MentionCandidate { botId: string; name: string; avatar: Avatar | null; archived: boolean }

export interface ComposerProps {
  draft: string;
  onDraft: (draft: string) => void;
  onSend: (text: string, mentions?: string[]) => void | Promise<void>;
  onCancel: () => void | Promise<void>;
  ready: boolean;
  busy: boolean;
  canceling: boolean;
  mentionCandidates?: MentionCandidate[];
  onMentionOpen?: () => void;
}
export function Composer({ draft, onDraft, onSend, onCancel, ready, busy, canceling, mentionCandidates, onMentionOpen }: ComposerProps) {
  const { dark, p } = useTheme();
  const insets = useSafeAreaInsets();
  const sent = useRef<{ draft: string; inFlight: boolean; acknowledged: boolean; sawBusy: boolean } | null>(null);
  const stopped = useRef<object | null>(null);
  const mounted = useRef(true);
  const [unknown, setUnknown] = useState(false);
  const [cancelUnknown, setCancelUnknown] = useState(false);
  const [locked, setLocked] = useState(false);
  const [stopLocked, setStopLocked] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const trigger = useRef<number | null>(null);
  const mentions = useRef(new Map<string, string>());
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; sent.current = null; stopped.current = null; };
  }, []);
  // Owner acknowledgement never releases a callback that has not settled.
  useEffect(() => {
    const operation = sent.current;
    if (!operation) return;
    if (busy) operation.sawBusy = true;
    if (draft !== operation.draft || (operation.sawBusy && !busy)) {
      operation.acknowledged = true; setUnknown(false);
    }
    if (operation.acknowledged && !operation.inFlight) { sent.current = null; setLocked(false); }
  }, [draft, busy]);
  useEffect(() => {
    if (!busy && !canceling) { stopped.current = null; setStopLocked(false); setCancelUnknown(false); }
  }, [busy, canceling]);
  useEffect(() => {
    if (draft === '') { mentions.current.clear(); trigger.current = null; setPickerOpen(false); }
  }, [draft]);
  // Group @ mode: detect a newly inserted ASCII '@' by incremental diff only. The controlled
  // value is never rewritten here, so IME composition (incl. Android Chinese input) stays safe;
  // member text is inserted only when a picker entry is tapped.
  const changeDraft = (value: string) => {
    setUnknown(false);
    if (mentionCandidates) {
      let start = 0;
      const shared = Math.min(draft.length, value.length);
      while (start < shared && draft[start] === value[start]) start++;
      let endOld = draft.length; let endNew = value.length;
      while (endOld > start && endNew > start && draft[endOld - 1] === value[endNew - 1]) { endOld--; endNew--; }
      const at = value.slice(start, endNew).indexOf('@');
      if (at >= 0) {
        trigger.current = start + at;
        setPickerOpen(true);
        onMentionOpen?.();
      } else if (trigger.current !== null && value[trigger.current] !== '@') {
        trigger.current = null; setPickerOpen(false);
      }
    }
    onDraft(value);
  };
  const openPicker = () => { trigger.current = null; setPickerOpen(true); onMentionOpen?.(); };
  const pick = (candidate: MentionCandidate) => {
    if (candidate.archived) return;
    const label = `@${candidate.name} `;
    const index = trigger.current;
    const next = index !== null && draft[index] === '@'
      ? draft.slice(0, index) + label + draft.slice(index + 1)
      : `${draft}${draft && !/\s$/.test(draft) ? ' ' : ''}${label}`;
    mentions.current.set(candidate.botId, candidate.name);
    trigger.current = null; setPickerOpen(false);
    setUnknown(false);
    onDraft(next);
  };
  const text = draft.trim();
  const oversized = text.length > 20000;
  const canSend = ready && !busy && !canceling && text.length >= 1 && !oversized && !locked;
  const send = () => {
    if (!canSend || sent.current) return;
    const operation = { draft, inFlight: true, acknowledged: false, sawBusy: false };
    sent.current = operation; setLocked(true); setUnknown(false);
    const settle = (failed = false) => {
      if (!mounted.current || sent.current !== operation) return;
      operation.inFlight = false;
      if (failed && !operation.acknowledged) setUnknown(true);
      if (operation.acknowledged) { sent.current = null; setLocked(false); }
    };
    try {
      // Only mentions whose inserted @name text still exists in the draft are sent;
      // attribution itself always comes from the authoritative speaker projection.
      const active = mentionCandidates
        ? [...mentions.current].filter(([, name]) => text.includes(`@${name}`)).map(([botId]) => botId)
        : [];
      const result = active.length ? onSend(text, [...new Set(active)]) : onSend(text);
      if (result) void Promise.resolve(result).then(() => settle(), () => settle(true));
      else settle();
    } catch { settle(true); }
  };
  const canCancel = ready && busy && !canceling && !stopLocked;
  const cancel = () => {
    if (!canCancel || stopped.current) return;
    const operation = {};
    stopped.current = operation; setStopLocked(true); setCancelUnknown(false); setUnknown(false);
    const failed = () => {
      if (mounted.current && stopped.current === operation) setCancelUnknown(true);
    };
    try { void Promise.resolve(onCancel()).catch(failed); }
    catch { failed(); }
  };
  const multi = draft.includes('\n') || draft.length > 80;
  return (
    <View testID="composer-safe-area" style={{ marginBottom: Math.max(insets.bottom, 10) }}>
      {oversized ? <Text accessibilityRole="alert" style={[type.small, { color: p.danger, textAlign: 'center', marginBottom: 4 }]}>消息须为 1–20000 个字符</Text> : null}
      {unknown ? <Text accessibilityRole="alert" style={[type.small, { color: p.danger, textAlign: 'center', marginBottom: 4 }]}>发送结果未知，请核对记录后重试</Text> : null}
      {cancelUnknown ? <Text accessibilityRole="alert" style={[type.small, { color: p.danger, textAlign: 'center', marginBottom: 4 }]}>打断结果待确认，请核对记录</Text> : null}
      {canceling || (stopLocked && !cancelUnknown) ? <Text style={[type.small, { color: p.ink2, textAlign: 'center', marginBottom: 4 }]}>正在打断</Text> : null}
      {pickerOpen && mentionCandidates ? (
        <View testID="mention-picker" style={[styles.picker, { backgroundColor: p.card, borderColor: p.line, ...elevation('popover', dark) }]}>
          <View style={styles.pickerHeader}>
            <Text style={[type.small, { color: p.ink2 }]}>选择成员</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="关闭成员选择" onPress={() => { trigger.current = null; setPickerOpen(false); }} style={styles.pickerClose}>
              <Text style={[type.small, { color: p.accent }]}>关闭</Text>
            </Pressable>
          </View>
          <ScrollView style={styles.pickerList} keyboardShouldPersistTaps="handled">
            {mentionCandidates.map(candidate => (
              <Pressable key={candidate.botId} accessibilityRole="button" accessibilityLabel={`提及 ${candidate.name}`}
                accessibilityState={{ disabled: candidate.archived }} disabled={candidate.archived}
                onPress={() => pick(candidate)} style={[styles.mentionRow, { opacity: candidate.archived ? 0.4 : 1 }]}>
                <Mark look={candidate.avatar} dark={dark} size={22} />
                <Text numberOfLines={1} style={[type.rowName, { color: p.ink, flex: 1 }]}>{candidate.name}</Text>
                {candidate.archived ? <Text style={[type.caption, { color: p.ink3 }]}>已归档</Text> : null}
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : null}
      {/* v0.2.0：面板底色 + 淡薄荷绿边框（焦点加深）；发送/停止为高对比黑/白主按钮与语义禁用态。 */}
      <View testID="composer-card" style={[styles.card, { backgroundColor: p.card, borderRadius: multi ? radius.composerLong : radius.composerSingle, borderColor: focused ? p.composerBorderFocus : p.composerBorder, ...elevation('raised', dark) }]}>
        <View style={styles.line}>
          {mentionCandidates ? (
            <Pressable accessibilityRole="button" accessibilityLabel="选择群成员" onPress={openPicker} hitSlop={6} style={styles.mentionButton}>
              <Text style={[type.rowName, { color: p.accent }]}>@</Text>
            </Pressable>
          ) : null}
          <TextInput accessibilityLabel="消息" value={draft} onChangeText={changeDraft}
            onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
            placeholder="输入消息" placeholderTextColor={p.ink3} multiline style={[styles.input, { color: p.ink }]} />
          {busy || canceling ? <Pressable accessibilityRole="button" accessibilityLabel="取消生成" accessibilityState={{ disabled: !canCancel }} disabled={!canCancel}
            onPress={cancel} hitSlop={6} style={[styles.send, { backgroundColor: canCancel ? p.primaryBg : p.primaryDisabledBg }]}><StopIcon size={14} color={canCancel ? p.primaryInk : p.primaryDisabledInk} /></Pressable>
            : <Pressable accessibilityRole="button" accessibilityLabel="发送" accessibilityState={{ disabled: !canSend }} disabled={!canSend}
              onPress={send} hitSlop={6} style={[styles.send, { backgroundColor: canSend ? p.primaryBg : p.primaryDisabledBg }]}><ArrowUpIcon size={18} color={canSend ? p.primaryInk : p.primaryDisabledInk} /></Pressable>}
        </View>
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  card: { marginHorizontal: layout.chatHorizontalPadding, paddingHorizontal: 7.5, paddingVertical: 7.5, borderWidth: 1 },
  line: { flexDirection: 'row', alignItems: 'flex-end' },
  input: { flex: 1, fontSize: 16, lineHeight: 22, paddingTop: 7, paddingBottom: 7, paddingLeft: 6, paddingRight: 6, maxHeight: 130 },
  send: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  mentionButton: { width: 32, height: 36, alignItems: 'center', justifyContent: 'center' },
  picker: { marginHorizontal: layout.chatHorizontalPadding, marginBottom: 6, borderWidth: 1, borderRadius: radius.card, paddingHorizontal: 10, paddingVertical: 8 },
  pickerHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  pickerClose: { minHeight: layout.touchTarget, minWidth: layout.touchTarget, alignItems: 'center', justifyContent: 'center' },
  pickerList: { maxHeight: 180 },
  mentionRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: layout.touchTarget, paddingVertical: 4 },
});