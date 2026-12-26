// 设置页「外观」分区（跨平台设计系统 v0.2.0 §4.4）：纯表现组件。
// 外观模式与动态效果分段控件即时更新全局主题，不关闭设置页；偏好属安装级本地状态。
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { elevation, layout, radius, type, useTheme } from '../ui/tokens';
import { APPEARANCES, MOTIONS, type Appearance, type Motion } from '../theme/resolver';

const APPEARANCE_LABELS: Record<Appearance, string> = { system: '跟随系统', light: '浅色', dark: '深色' };
const MOTION_LABELS: Record<Motion, string> = { system: '跟随系统', off: '关闭动效' };

export function AppearanceSection() {
  const { dark, p, status, preferences, saved, systemReducedMotion, setPreference } = useTheme();

  const segment = <T extends string>(options: readonly T[], labels: Record<T, string>, current: T,
    onPick: (value: T) => void, groupLabel: string) => (
    <View accessibilityRole="radiogroup" accessibilityLabel={groupLabel}
      style={[styles.track, { backgroundColor: p.hover }]}>
      {options.map(option => {
        const checked = current === option;
        return (
          <Pressable key={option} accessibilityRole="radio" accessibilityLabel={labels[option]}
            accessibilityState={{ checked }} onPress={() => onPick(option)}
            style={[styles.option, checked ? { backgroundColor: p.card, ...elevation('raised', dark) } : null]}>
            <Text style={[type.button, { color: checked ? p.ink : p.ink2, fontWeight: checked ? '600' : type.button.fontWeight }]}>
              {labels[option]}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );

  return (
    <View style={[styles.section, { borderColor: p.line }]}>
      <Text style={[type.title, { color: p.ink }]}>外观</Text>
      <Text style={[type.small, { color: p.ink2 }]}>外观模式</Text>
      {segment(APPEARANCES, APPEARANCE_LABELS, preferences.appearance,
        value => setPreference({ appearance: value }), '外观模式')}
      <Text style={[type.small, { color: p.ink2 }]}>动态效果</Text>
      {segment(MOTIONS, MOTION_LABELS, preferences.motion,
        value => setPreference({ motion: value }), '动态效果')}
      {systemReducedMotion ? (
        <Text style={[type.caption, { color: p.ink2 }]}>系统已开启「减少动态效果」，当前以静态模式显示。</Text>
      ) : null}
      {!saved ? (
        <Text accessibilityRole="alert" style={[type.caption, { color: status.warning.text }]}>
          外观偏好未能写入本地存储，本次选择仅在当前会话有效。
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 10, borderTopWidth: 1, paddingTop: 16 },
  track: { flexDirection: 'row', borderRadius: radius.control, padding: 2, gap: 2 },
  option: { flex: 1, minHeight: layout.touchTarget, borderRadius: radius.compact, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
});