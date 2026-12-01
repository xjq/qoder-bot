import type { ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { radius, shadow, type, useTheme } from '../ui/tokens';

export interface DialogAction {
  label: string;
  onPress: () => void;
  danger?: boolean;
  primary?: boolean;
  disabled?: boolean;
}

export interface DialogProps {
  visible: boolean;
  title: string;
  message?: string;
  error?: string | null;
  children?: ReactNode;
  actions: DialogAction[];
  onClose: () => void;
  testID?: string;
}

export function Dialog({ visible, title, message, error, children, actions, onClose, testID }: DialogProps) {
  const { p } = useTheme();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.backdrop}>
        <Pressable accessibilityRole="button" accessibilityLabel="关闭弹窗" style={StyleSheet.absoluteFill} onPress={onClose} />
        <View testID={testID} style={[styles.card, { backgroundColor: p.card }]}>
          <Text style={[type.headerTitle, { color: p.ink }]}>{title}</Text>
          {message ? <Text style={[type.small, { color: p.ink2 }]}>{message}</Text> : null}
          {children}
          {error ? <Text accessibilityRole="alert" style={[type.small, { color: p.danger }]}>{error}</Text> : null}
          <View style={styles.actions}>
            {actions.map(action => (
              <Pressable key={action.label} accessibilityRole="button" accessibilityLabel={action.label}
                disabled={action.disabled} accessibilityState={{ disabled: action.disabled === true }}
                onPress={action.onPress}
                style={[styles.action, {
                  backgroundColor: action.primary ? p.accent : 'transparent',
                  borderColor: action.primary ? p.accent : p.line2,
                  opacity: action.disabled ? 0.35 : 1,
                }]}>
                <Text style={[type.rowName, { color: action.primary ? p.accentInk : action.danger ? p.danger : p.ink }]}>
                  {action.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', paddingHorizontal: 24 },
  card: { borderRadius: radius.dialog, padding: 20, gap: 14, ...shadow(3) },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 10 },
  action: { minHeight: 44, minWidth: 72, paddingHorizontal: 14, borderRadius: radius.option, borderWidth: 0.5, alignItems: 'center', justifyContent: 'center' },
});