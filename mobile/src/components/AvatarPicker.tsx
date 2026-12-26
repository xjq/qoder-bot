import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Avatar } from '../types';
import { CHARACTER_COLORS, PICKER_SHAPES } from '../visual/characters.js';
import { INKS } from '../visual/inks.js';
import { Mark, normalizeAvatar } from '../ui/marks';
import { layout, radius, type, useTheme } from '../ui/tokens';

export interface AvatarPickerProps { value: Avatar; onChange: (value: Avatar) => void }
export function AvatarPicker({ value, onChange }: AvatarPickerProps) {
  const { dark, p } = useTheme();
  const look = normalizeAvatar(value);
  const inks = INKS as Record<string, string[]>;
  return <View style={styles.picker}>
    <Text style={[type.small, { color: p.ink2 }]}>头像</Text>
    <View style={styles.grid}>{PICKER_SHAPES.map((shape: string) => <View key={shape} style={styles.cell}>
      <Pressable accessibilityRole="button" accessibilityLabel={`头像 ${shape}`} accessibilityState={{ selected: look.shape === shape }}
        onPress={() => onChange({ ...look, shape })} style={[styles.option, { borderColor: look.shape === shape ? p.accent : 'transparent', backgroundColor: look.shape === shape ? p.active : p.card }]}>
        <Mark look={{ shape, color: look.color }} dark={dark} size={36} />
      </Pressable></View>)}</View>
    <Text style={[type.small, { color: p.ink2 }]}>颜色</Text>
    <View style={styles.grid}>{CHARACTER_COLORS.map((color: string) => <Pressable key={color} accessibilityRole="button" accessibilityLabel={`颜色 ${color}`}
      accessibilityState={{ selected: look.color === color }} onPress={() => onChange({ ...look, color })}
      style={[styles.swatch, { borderColor: look.color === color ? p.accent : 'transparent' }]}>
      {color === 'aurora' ? <Mark look={{ shape: 'star', color }} dark={dark} size={28} /> : <View style={[styles.paint, { backgroundColor: inks[color][dark ? 1 : 0] }]} />}
    </Pressable>)}</View>
  </View>;
}
const styles = StyleSheet.create({
  picker: { gap: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: '20%', alignItems: 'center', paddingVertical: 4 },
  option: { minWidth: layout.touchTarget, minHeight: layout.touchTarget, borderWidth: 1.5, borderRadius: radius.card, alignItems: 'center', justifyContent: 'center' },
  swatch: { width: layout.touchTarget, height: layout.touchTarget, borderWidth: 1.5, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  paint: { width: 24, height: 24, borderRadius: radius.pill },
});
