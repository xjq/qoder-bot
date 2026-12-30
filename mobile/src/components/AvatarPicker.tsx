import { useId } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Circle, Defs, LinearGradient, Stop, Svg } from 'react-native-svg';
import type { Avatar } from '../types';
import { AURORA_STOPS, GEOMETRIC_COLORS } from '../ui/bot-avatars.js';
import { AVATAR_COLORS, AVATAR_SHAPES, Mark, normalizeAvatar } from '../ui/marks';
import { layout, radius, type, useTheme } from '../ui/tokens';

export interface AvatarPickerProps { value: Avatar; onChange: (value: Avatar) => void }
export function AvatarPicker({ value, onChange }: AvatarPickerProps) {
  const { dark, p } = useTheme();
  const look = normalizeAvatar(value);
  // Every picker owns its aurora gradient id, so several pickers on one screen never share it.
  const auroraId = `aurora${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return (
    <View style={styles.section}>
      <Text style={[type.group, styles.sectionLabel, { color: p.ink2 }]}>头像与颜色</Text>
      <View style={[styles.card, { backgroundColor: p.card, borderColor: p.line }]}>
        <View style={styles.grid}>
          {AVATAR_SHAPES.map((shape: string) => {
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
          {AVATAR_COLORS.map((color: string) => {
            const selected = look.color === color;
            return (
              <View key={color} style={styles.swatchCell}>
                <Pressable accessibilityRole="button" accessibilityLabel={`颜色 ${color}`}
                  accessibilityState={{ selected }} onPress={() => onChange({ ...look, color })}
                  style={[styles.swatch, { borderColor: selected ? p.accent : 'transparent' }]}>
                  {color === 'aurora' ? (
                    // The same three-stop gradient as the Web swatch, drawn by react-native-svg.
                    <Svg width={SWATCH} height={SWATCH} viewBox="0 0 24 24">
                      <Defs>
                        <LinearGradient id={auroraId} x1="0%" y1="0%" x2="100%" y2="100%">
                          {AURORA_STOPS.map(([offset, stop]) => <Stop key={offset} offset={offset} stopColor={stop} />)}
                        </LinearGradient>
                      </Defs>
                      <Circle cx={12} cy={12} r={11.5} fill={`url(#${auroraId})`} stroke={p.line} strokeWidth={1} />
                    </Svg>
                  ) : (
                    <View testID="avatar-paint" style={[styles.paint, { backgroundColor: GEOMETRIC_COLORS[color][0], borderColor: p.line }]} />
                  )}
                </Pressable>
              </View>
            );
          })}
        </View>
      </View>
    </View>
  );
}

// The diameter of a color swatch; its 1px hairline is the outline of a dark `black` or a light `yellow`.
const SWATCH = 24;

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
  paint: { width: SWATCH, height: SWATCH, borderRadius: radius.pill, borderWidth: 1 },
});
