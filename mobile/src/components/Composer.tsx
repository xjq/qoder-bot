// Native dimensions adapted from DS Bot's mobile composer; no photos or transport.
// Draft attachments are optional: without the picker callbacks the composer renders exactly as before.
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Avatar } from '../types';
import { formatBytes } from '../business/attachment-picker';
import type { DraftAttachment } from '../business/types';
import { ATTACHMENT_ERROR_TEXT, aggregateAttachmentError, attachmentDraftError } from '../chat/attachments';
import { ArrowUpIcon, CloseIcon, ImageIcon, PaperclipIcon, PlusIcon, StopIcon } from '../ui/icons';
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
  attachments?: readonly DraftAttachment[];
  attachError?: string | null;
  picking?: boolean;
  onPickImage?: () => void | Promise<void>;
  onPickFile?: () => void | Promise<void>;
  onRemoveAttachment?: (id: string) => void | Promise<void>;
  /**
   * Receives a function that closes the inline attachment menu or @ member picker; returns false when neither is open.
   * The owner calls it on Android back. Composer registers no BackHandler of its own.
   */
  dismissPopoverRef?: MutableRefObject<(() => boolean) | null>;
}
interface SendOperation { draft: string; attachmentKey: string; inFlight: boolean; acknowledged: boolean; sawBusy: boolean }

export function Composer({
  draft, onDraft, onSend, onCancel, ready, busy, canceling, mentionCandidates, onMentionOpen,
  attachments, attachError, picking = false, onPickImage, onPickFile, onRemoveAttachment, dismissPopoverRef,
}: ComposerProps) {
  const { dark, p, status } = useTheme();
  const insets = useSafeAreaInsets();
  const sent = useRef<SendOperation | null>(null);
  const stopped = useRef<object | null>(null);
  const mounted = useRef(true);
  const [unknown, setUnknown] = useState(false);
  const [cancelUnknown, setCancelUnknown] = useState(false);
  const [locked, setLocked] = useState(false);
  const [stopLocked, setStopLocked] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const trigger = useRef<number | null>(null);
  const mentions = useRef(new Map<string, string>());
  const items = attachments ?? [];
  const canAttach = Boolean(onPickImage || onPickFile);
  const attachmentKey = items.map(item => item.id).join(',');
  const hasAttachments = items.length > 0;
  const aggregateError = aggregateAttachmentError(items);
  const rejected = items.find(item => item.error !== null);
  // One inline notice: the first rule that keeps this draft from being sent, else the last read failure.
  const attachmentNotice = attachmentDraftError(items, attachError ?? null);
  const canPick = canAttach && ready && !busy && !canceling && !picking && !locked;
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; sent.current = null; stopped.current = null; };
  }, []);
  // Owner acknowledgement never releases a callback that has not settled. The attachment key is
  // part of the acknowledgement so a send carrying no text still releases the lock.
  useEffect(() => {
    const operation = sent.current;
    if (!operation) return;
    if (busy) operation.sawBusy = true;
    if (draft !== operation.draft || attachmentKey !== operation.attachmentKey || (operation.sawBusy && !busy)) {
      operation.acknowledged = true; setUnknown(false);
    }
    if (operation.acknowledged && !operation.inFlight) { sent.current = null; setLocked(false); }
  }, [draft, attachmentKey, busy]);
  useEffect(() => {
    if (!busy && !canceling) { stopped.current = null; setStopLocked(false); setCancelUnknown(false); }
  }, [busy, canceling]);
  useEffect(() => {
    if (draft === '') { mentions.current.clear(); trigger.current = null; setPickerOpen(false); }
  }, [draft]);
  // The attachment menu closes itself whenever the composer stops accepting input.
  useEffect(() => {
    if (!canPick) setAttachMenuOpen(false);
  }, [canPick]);
  // Kept in sync with the open state through effects, so the ref always reads current values.
  useEffect(() => {
    if (!dismissPopoverRef) return undefined;
    dismissPopoverRef.current = () => {
      if (attachMenuOpen) { setAttachMenuOpen(false); return true; }
      if (pickerOpen) { trigger.current = null; setPickerOpen(false); return true; }
      return false;
    };
    return () => { dismissPopoverRef.current = null; };
  }, [dismissPopoverRef, attachMenuOpen, pickerOpen]);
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
        setAttachMenuOpen(false);
        onMentionOpen?.();
      } else if (trigger.current !== null && value[trigger.current] !== '@') {
        trigger.current = null; setPickerOpen(false);
      }
    }
    onDraft(value);
  };
  const openPicker = () => { trigger.current = null; setPickerOpen(true); setAttachMenuOpen(false); onMentionOpen?.(); };
  const toggleAttachMenu = () => {
    if (!canPick) return;
    // The attachment menu and the @ member list are never open together.
    setPickerOpen(false); trigger.current = null;
    setAttachMenuOpen(open => !open);
  };
  const choose = (pick: 'image' | 'file') => {
    setAttachMenuOpen(false);
    if (pick === 'image') void onPickImage?.();
    else void onPickFile?.();
  };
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
  const canSend = ready && !busy && !canceling && !picking && (text.length >= 1 || hasAttachments)
    && !oversized && !rejected && !aggregateError && !locked;
  const send = () => {
    if (!canSend || sent.current) return;
    const operation = { draft, attachmentKey, inFlight: true, acknowledged: false, sawBusy: false };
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
  const removeDisabled = busy || canceling || locked;
  const multi = draft.includes('\n') || draft.length > 80;
  return (
    <View testID="composer-safe-area" style={{ marginBottom: Math.max(insets.bottom, 10) }}>
      {oversized ? <Text accessibilityRole="alert" style={[type.small, { color: p.danger, textAlign: 'center', marginBottom: 4 }]}>消息须为 1–20000 个字符</Text> : null}
      {attachmentNotice ? <Text testID="attachment-error" accessibilityRole="alert" style={[type.small, { color: p.danger, textAlign: 'center', marginBottom: 4 }]}>{attachmentNotice}</Text> : null}
      {unknown ? <Text accessibilityRole="alert" style={[type.small, { color: p.danger, textAlign: 'center', marginBottom: 4 }]}>发送结果未知，请核对记录后重试</Text> : null}
      {cancelUnknown ? <Text accessibilityRole="alert" style={[type.small, { color: p.danger, textAlign: 'center', marginBottom: 4 }]}>打断结果待确认，请核对记录</Text> : null}
      {canceling || (stopLocked && !cancelUnknown) ? <Text style={[type.small, { color: p.ink2, textAlign: 'center', marginBottom: 4 }]}>正在打断</Text> : null}
      {attachMenuOpen && canPick ? (
        <View testID="attachment-menu" style={[styles.picker, { backgroundColor: p.card, borderColor: p.line, ...elevation('popover', dark) }]}>
          {onPickImage ? (
            <Pressable testID="attachment-menu-image" accessibilityRole="button" accessibilityLabel="选择图片" onPress={() => choose('image')} style={styles.attachRow}>
              <ImageIcon size={18} />
              <Text style={[type.rowName, { color: p.ink }]}>选择图片</Text>
            </Pressable>
          ) : null}
          {onPickFile ? (
            <Pressable testID="attachment-menu-file" accessibilityRole="button" accessibilityLabel="选择文件" onPress={() => choose('file')} style={styles.attachRow}>
              <PaperclipIcon size={18} />
              <Text style={[type.rowName, { color: p.ink }]}>选择文件</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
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
      {hasAttachments ? (
        <ScrollView testID="attachment-chips" horizontal keyboardShouldPersistTaps="handled" contentContainerStyle={styles.chips}>
          {items.map(item => (
            <View key={item.id} testID={`attachment-${item.id}`} style={[styles.chip, item.error
              ? { borderColor: status.danger.border, backgroundColor: status.danger.background }
              : { borderColor: p.line, backgroundColor: p.card }]}>
              {item.kind === 'image' && item.uri
                ? <Image testID={`attachment-thumb-${item.id}`} source={{ uri: item.uri }} style={styles.thumb} />
                : item.kind === 'image' ? <ImageIcon size={16} /> : <PaperclipIcon size={16} />}
              <View style={styles.chipText}>
                <Text numberOfLines={1} style={[type.caption, { color: p.ink }]}>{item.name}</Text>
                <Text numberOfLines={1} style={[type.caption, { color: item.error ? p.danger : p.ink2 }]}>
                  {item.error ? ATTACHMENT_ERROR_TEXT[item.error] : `${item.kind === 'image' ? item.mimeType.replace('image/', '').toUpperCase() : '文件'} · ${formatBytes(item.size)}`}
                </Text>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel={`移除附件 ${item.name}`} accessibilityState={{ disabled: removeDisabled }}
                disabled={removeDisabled} onPress={() => void onRemoveAttachment?.(item.id)} hitSlop={6} style={styles.chipRemove}>
                <CloseIcon size={14} color={p.ink2} />
              </Pressable>
            </View>
          ))}
        </ScrollView>
      ) : null}
      {/* v0.2.0：面板底色 + 淡薄荷绿边框（焦点加深）；发送/停止为高对比黑/白主按钮与语义禁用态。 */}
      <View testID="composer-card" style={[styles.card, { backgroundColor: p.card, borderRadius: multi ? radius.composerLong : radius.composerSingle, borderColor: focused ? p.composerBorderFocus : p.composerBorder, ...elevation('raised', dark) }]}>
        <View style={styles.line}>
          {canAttach ? (
            <Pressable testID="composer-attach" accessibilityRole="button" accessibilityLabel="添加附件" accessibilityState={{ disabled: !canPick }}
              disabled={!canPick} onPress={toggleAttachMenu} hitSlop={6} style={styles.attachButton}>
              <PlusIcon size={20} color={canPick ? p.ink2 : p.ink3} />
            </Pressable>
          ) : null}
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
  attachButton: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  mentionButton: { width: 32, height: 36, alignItems: 'center', justifyContent: 'center' },
  picker: { marginHorizontal: layout.chatHorizontalPadding, marginBottom: 6, borderWidth: 1, borderRadius: radius.card, paddingHorizontal: 10, paddingVertical: 8 },
  attachRow: { minHeight: layout.touchTarget, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  pickerHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  pickerClose: { minHeight: layout.touchTarget, minWidth: layout.touchTarget, alignItems: 'center', justifyContent: 'center' },
  pickerList: { maxHeight: 180 },
  mentionRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: layout.touchTarget, paddingVertical: 4 },
  chips: { paddingHorizontal: layout.chatHorizontalPadding, paddingBottom: 6, gap: 8, alignItems: 'center' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 8, maxWidth: 260, borderWidth: 1, borderRadius: radius.control, paddingLeft: 8, paddingRight: 2, paddingVertical: 4 },
  thumb: { width: 32, height: 32, borderRadius: radius.pill },
  chipText: { flexShrink: 1 },
  chipRemove: { width: 32, height: 36, alignItems: 'center', justifyContent: 'center' },
});
