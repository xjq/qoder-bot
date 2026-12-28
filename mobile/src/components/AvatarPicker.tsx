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
  return (
    <View style={styles.section}>
      <Text style={[type.group, styles.sectionLabel, { color: p.ink2 }]}>头像与颜色</Text>
      <View style={[styles.card, { backgroundColor: p.card, borderColor: p.line }]}>
        <View style={styles.grid}>
          {PICKER_SHAPES.map((shape: string) => {
            const selected = look.shape === shape;
            return (
              <View key={shape} style={styles.cell}>
                <Pressable accessibilityRole="button" accessibilityLabel={`头像 ${shape}`} accessibilityState={{ selected }}
                  onPress={() => onChange({ ...look, shape })}
                  style={[styles.option, {
                    borderColor: selected ? p.accent : 'transparent',
                    backgroundColor: selected ? p.accentSoft : p.sidebar,
                  }]}>
                  <Mark look={{ shape, color: look.color }} dark={dark} size={34} />
                </Pressable>
              </View>
            );
          })}
        </View>
        <View style={[styles.divider, { backgroundColor: p.line }]} />
        <View style={styles.grid}>
          {CHARACTER_COLORS.map((color: string) => {
            const selected = look.color === color;
            return (
              <View key={color} style={styles.swatchCell}>
                <Pressable accessibilityRole="button" accessibilityLabel={`颜色 ${color}`}
                  accessibilityState={{ selected }} onPress={() => onChange({ ...look, color })}
                  style={[styles.swatch, { borderColor: selected ? p.accent : 'transparent' }]}>
                  {color === 'aurora'
                    ? <Mark look={{ shape: 'star', color }} dark={dark} size={26} />
                    : <View style={[styles.paint, { backgroundColor: inks[color][dark ? 1 : 0] }]} />}
                </Pressable>
              </View>
            );
          })}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  sectionLabel: { paddingHorizontal: 4 },
  card: { borderWidth: 1, borderRadius: radius.card, padding: 12, gap: 12 },
  divider: { height: 1 },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: '20%', alignItems: 'center', paddingVertical: 4 },
  swatchCell: { width: '16.666%', alignItems: 'center', paddingVertical: 2 },
  option: { minWidth: layout.touchTarget, minHeight: layout.touchTarget, borderWidth: 1.5, borderRadius: radius.card, alignItems: 'center', justifyContent: 'center' },
  swatch: { width: layout.touchTarget, height: layout.touchTarget, borderWidth: 1.5, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  paint: { width: 24, height: 24, borderRadius: radius.pill },
});
