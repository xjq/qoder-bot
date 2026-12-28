import type { ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { elevation, layout, radius, type, useTheme } from '../ui/tokens';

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
  const { dark, p, status } = useTheme();
  const equalRow = actions.length === 2;
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={[styles.backdrop, { backgroundColor: p.scrim }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="关闭弹窗" style={StyleSheet.absoluteFill} onPress={onClose} />
        <View testID={testID} style={[styles.card, { backgroundColor: p.card, borderColor: p.line, ...elevation('modal', dark) }]}>
          <Text style={[type.title, { color: p.ink }]}>{title}</Text>
          {message ? <Text style={[type.small, { color: p.ink2 }]}>{message}</Text> : null}
          {children}
          {error ? <Text accessibilityRole="alert" style={[type.small, { color: p.danger }]}>{error}</Text> : null}
          <View style={[styles.actions, equalRow ? styles.actionsEqual : null]}>
            {actions.map(action => (
              <Pressable key={action.label} accessibilityRole="button" accessibilityLabel={action.label}
                disabled={action.disabled} accessibilityState={{ disabled: action.disabled === true }}
                onPress={action.onPress}
                style={[styles.action, equalRow ? styles.actionEqual : null, {
                  backgroundColor: action.primary
                    ? (action.disabled ? p.primaryDisabledBg : p.primaryBg)
                    : action.danger ? status.danger.background : 'transparent',
                  borderColor: action.primary
                    ? 'transparent'
                    : action.danger ? status.danger.border : p.line2,
                  opacity: action.disabled && !action.primary ? 0.35 : 1,
                }]}>
                <Text style={[type.button, { color: action.primary ? (action.disabled ? p.primaryDisabledInk : p.primaryInk) : action.danger ? p.danger : p.ink }]}>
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
  backdrop: { flex: 1, justifyContent: 'center', paddingHorizontal: layout.dialogPadding },
  card: { borderRadius: radius.dialog, borderWidth: 1, padding: layout.dialogPadding, gap: 14 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 10 },
  actionsEqual: { flexWrap: 'nowrap', justifyContent: 'space-between' },
  action: { minHeight: layout.touchTarget, minWidth: 72, paddingHorizontal: 14, borderRadius: radius.card, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  actionEqual: { flex: 1 },
});