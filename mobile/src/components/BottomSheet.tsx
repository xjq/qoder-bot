// Unified rounded bottom sheet primitive for mobile panels (Bot properties, row action sheet,
// group move sheet). Supports both Modal presentation and in-tree overlay presentation (so the
// underlying chat view stays mounted with its SSE stream, draft, and scroll position intact).
import type { ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, View, type DimensionValue } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { elevation, useTheme } from '../ui/tokens';

export interface BottomSheetProps {
  visible?: boolean;
  mode?: 'modal' | 'overlay';
  height?: DimensionValue;
  maxHeight?: DimensionValue;
  onClose: () => void;
  closeLabel?: string;
  testID?: string;
  children: ReactNode;
}

export function BottomSheet({
  visible = true,
  mode = 'modal',
  height,
  maxHeight = '85%',
  onClose,
  closeLabel = '关闭面板',
  testID,
  children,
}: BottomSheetProps) {
  const { dark, p } = useTheme();
  const insets = useSafeAreaInsets();

  const content = (
    <View style={[styles.backdrop, { backgroundColor: p.scrim }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={closeLabel}
        style={StyleSheet.absoluteFill}
        onPress={onClose}
      />
      <View
        testID={testID}
        style={[
          styles.sheet,
          {
            backgroundColor: p.sidebar,
            borderColor: p.line,
            paddingBottom: Math.max(insets.bottom, 16),
            ...(height !== undefined ? { height } : { maxHeight }),
            ...elevation('modal', dark),
          },
        ]}
      >
        <View accessible={false} style={styles.handleWrap}>
          <View style={[styles.handle, { backgroundColor: p.lineStrong }]} />
        </View>
        {children}
      </View>
    </View>
  );

  if (mode === 'overlay') {
    if (!visible) return null;
    return <View style={StyleSheet.absoluteFill}>{content}</View>;
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      {content}
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    overflow: 'hidden',
  },
  handleWrap: { paddingTop: 10, paddingBottom: 4, alignItems: 'center' },
  handle: { width: 36, height: 4, borderRadius: 2 },
});
