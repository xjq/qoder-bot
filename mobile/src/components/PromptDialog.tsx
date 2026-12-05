import { useEffect, useState } from 'react';
import { StyleSheet, TextInput } from 'react-native';
import { Dialog } from './Dialog';
import { radius, type, useTheme } from '../ui/tokens';

export interface PromptDialogProps {
  visible: boolean;
  title: string;
  placeholder: string;
  initialValue?: string;
  confirmLabel: string;
  busy?: boolean;
  error?: string | null;
  onConfirm: (value: string) => void;
  onCancel: () => void;
  extraActions?: { label: string; onPress: () => void; disabled?: boolean }[];
}

export function PromptDialog({ visible, title, placeholder, initialValue = '', confirmLabel, busy, error, onConfirm, onCancel, extraActions = [] }: PromptDialogProps) {
  const { p } = useTheme();
  const [value, setValue] = useState(initialValue);
  const [focused, setFocused] = useState(false);
  useEffect(() => { if (visible) setValue(initialValue); }, [visible, initialValue]);
  const trimmed = value.trim();
  return (
    <Dialog visible={visible} title={title} error={error} onClose={busy ? () => undefined : onCancel}
      testID="prompt-dialog"
      actions={[
        ...extraActions,
        { label: '取消', onPress: onCancel, disabled: busy },
        { label: busy ? '处理中…' : confirmLabel, primary: true, disabled: busy || trimmed.length === 0, onPress: () => onConfirm(trimmed) },
      ]}>
      <TextInput accessibilityLabel={title} value={value} onChangeText={setValue} editable={!busy}
        placeholder={placeholder} placeholderTextColor={p.ink3} autoCapitalize="none" autoCorrect={false}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        style={[styles.input, type.rowName, { color: p.ink, backgroundColor: p.main, borderColor: focused ? p.accentText : p.line2 }]} />
    </Dialog>
  );
}

const styles = StyleSheet.create({
  input: { minHeight: 48, borderWidth: 0.5, borderRadius: radius.input, paddingHorizontal: 14, paddingVertical: 10 },
});