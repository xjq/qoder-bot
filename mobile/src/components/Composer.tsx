// Native dimensions adapted from DS Bot's mobile composer; no photos or transport.
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowUpIcon, StopIcon } from '../ui/icons';
import { radius, shadow, type, useTheme } from '../ui/tokens';

export interface ComposerProps {
  draft: string;
  onDraft: (draft: string) => void;
  onSend: (text: string) => void | Promise<void>;
  onCancel: () => void | Promise<void>;
  ready: boolean;
  busy: boolean;
  canceling: boolean;
}
export function Composer({ draft, onDraft, onSend, onCancel, ready, busy, canceling }: ComposerProps) {
  const { p } = useTheme();
  const insets = useSafeAreaInsets();
  const sent = useRef<{ draft: string; inFlight: boolean; acknowledged: boolean; sawBusy: boolean } | null>(null);
  const stopped = useRef<object | null>(null);
  const mounted = useRef(true);
  const [unknown, setUnknown] = useState(false);
  const [cancelUnknown, setCancelUnknown] = useState(false);
  const [locked, setLocked] = useState(false);
  const [stopLocked, setStopLocked] = useState(false);
  const [focused, setFocused] = useState(false);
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
      const result = onSend(text);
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
      <View testID="composer-card" style={[styles.card, { backgroundColor: p.card, borderRadius: multi ? radius.composerLong : radius.composer, borderColor: focused ? p.accentText : p.accentLine }]}>
        <View style={styles.line}>
          <TextInput accessibilityLabel="消息" value={draft} onChangeText={value => { setUnknown(false); onDraft(value); }}
            onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
            placeholder="输入消息" placeholderTextColor={p.ink3} multiline style={[styles.input, { color: p.ink }]} />
          {busy || canceling ? <Pressable accessibilityRole="button" accessibilityLabel="取消生成" accessibilityState={{ disabled: !canCancel }} disabled={!canCancel}
            onPress={cancel} hitSlop={6} style={[styles.send, { backgroundColor: p.accent, opacity: canCancel ? 1 : 0.35 }]}><StopIcon size={14} /></Pressable>
            : <Pressable accessibilityRole="button" accessibilityLabel="发送" accessibilityState={{ disabled: !canSend }} disabled={!canSend}
              onPress={send} hitSlop={6} style={[styles.send, { backgroundColor: p.accent, opacity: canSend ? 1 : 0.35 }]}><ArrowUpIcon size={18} /></Pressable>}
        </View>
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  card: { marginHorizontal: 12, paddingHorizontal: 7.5, paddingVertical: 7.5, borderWidth: 0.5, ...shadow(1) },
  line: { flexDirection: 'row', alignItems: 'flex-end' },
  input: { flex: 1, fontSize: 16, lineHeight: 22, paddingTop: 7, paddingBottom: 7, paddingLeft: 6, paddingRight: 6, maxHeight: 130 },
  send: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
});
