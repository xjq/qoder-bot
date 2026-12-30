// 设计系统 v0.2.0 语义 Token（固定 QoderWork 暖中性浅/深色板）。
// 色彩解析与 Web/桌面共享同一算法与 Token 副本（web/src/theme/core.js + docs/design-tokens.json）。
// Bot 头像的形状/配色白名单与矢量数据统一来自跨端共享的几何头像源（web/src/bot-avatars.js，
// 经 ui/bot-avatars.js 重导出，见 Issue #147），不随 dark 切换；下面的 INKS 仅为保留的 inkColor
// 兼容导出服务，冻结的 visual/ 资产不再参与 Bot 头像绘制。
import { createContext, useContext } from 'react'
import { INKS } from '../visual/inks.js'
import {
  DEFAULT_PREFERENCES, resolveTheme, tokens,
  type ElevationLevel, type ResolvedTheme, type ThemePreferences,
} from '../theme/resolver'

// 兼容 Palette：旧键平滑映射到 v0.2.0 语义色，新增语义键供各组件直接消费。
export interface Palette {
  ink: string; ink2: string; ink3: string
  bubble: string; sidebar: string; main: string; card: string
  line: string; line2: string; lineWeak: string; lineStrong: string
  hover: string; active: string
  accent: string; accentInk: string; accentSoft: string; selectedBorder: string
  user: string; userInk: string
  tagBg: string; tagInk: string
  knob: string
  danger: string; warning: string; green: string; info: string; star: string
  primaryBg: string; primaryInk: string; primaryDisabledBg: string; primaryDisabledInk: string
  codeBg: string; codeInk: string
  composerBorder: string; composerBorderFocus: string
  scrim: string
}

export function palette(dark: boolean): Palette {
  const { colors, status } = resolveTheme({ appearance: dark ? 'dark' : 'light' })
  return {
    main: colors['surface.workspace'],
    sidebar: colors['surface.sidebar'],
    card: colors['surface.panel'],
    ink: colors['text.primary'], ink2: colors['text.secondary'], ink3: colors['text.placeholder'],
    line: colors['border.subtle'], line2: colors['border.control'], lineWeak: colors['border.subtle'],
    lineStrong: colors['border.strong'],
    hover: colors['state.hover'], active: colors['state.selected'],
    accent: colors['accent.base'], accentInk: colors['action.primary.foreground'],
    accentSoft: colors['accent.soft'], selectedBorder: colors['state.selectedBorder'],
    primaryBg: colors['action.primary.background'], primaryInk: colors['action.primary.foreground'],
    primaryDisabledBg: colors['action.disabled.background'], primaryDisabledInk: colors['action.disabled.foreground'],
    bubble: colors['chat.assistant.background'],
    user: colors['chat.user.background'], userInk: colors['chat.user.foreground'],
    codeBg: colors['chat.code.background'], codeInk: colors['chat.code.foreground'],
    composerBorder: colors['chat.composer.border'], composerBorderFocus: colors['chat.composer.borderHover'],
    scrim: colors['overlay.scrim'],
    tagBg: colors['state.hover'], tagInk: colors['text.secondary'],
    knob: '#ffffff',
    danger: status.danger.text, warning: status.warning.text, green: status.success.icon,
    info: status.info.text, star: status.warning.text,
  }
}

// A Bot's color, resolved the way names and marks do on the desktop: a named ink has
// a light and a dark value, a #rrggbb color is used as is.
const inks = INKS as Record<string, string[]>
export function inkColor(color: string | undefined, dark: boolean): string {
  if (color !== undefined && inks[color] !== undefined) return inks[color][dark ? 1 : 0]
  if (color !== undefined && /^#[0-9a-f]{6}$/i.test(color)) return color
  return inks.gray[dark ? 1 : 0]
}

// Mobile 字阶（docs/design-tokens.json type.mobile）；保留旧键别名避免破坏次级引用。
type TypeEntry = { fontSize: number; lineHeight: number; fontWeight: '400' | '500' | '600' | '700' }
const typeOf = (entry: { size: number; line: number; weight: number }): TypeEntry =>
  ({ fontSize: entry.size, lineHeight: entry.line, fontWeight: String(entry.weight) as TypeEntry['fontWeight'] })
const mobileType = tokens.type.mobile
export const type = {
  hero: typeOf(mobileType.hero),
  pageTitle: typeOf(mobileType.pageTitle),
  title: typeOf(mobileType.title),
  body: typeOf(mobileType.body),
  rowName: typeOf(mobileType.rowName),
  rowPreview: typeOf(mobileType.rowPreview),
  group: typeOf(mobileType.group),
  button: typeOf(mobileType.button),
  caption: typeOf(mobileType.caption),
  code: typeOf(mobileType.code),
  // 旧键兼容别名
  bubble: typeOf(mobileType.body),
  headerTitle: typeOf(mobileType.title),
  largeTitle: typeOf(mobileType.hero),
  settingsRow: typeOf(mobileType.body),
  small: { fontSize: 13, lineHeight: 18, fontWeight: '400' as const },
}

// 圆角阶梯（docs/design-tokens.json radius）；旧键兼容映射到新数值。
// composerSingle/composerLong 为输入卡片单行/多行圆角（设计 §4.4，对应单测已同步）。
export const radius = {
  ...tokens.radius,
  item: tokens.radius.compact,
  input: tokens.radius.control,
  option: tokens.radius.card,
  composerSingle: 22,
  composerLong: 16,
}

// Mobile 布局尺寸（docs/design-tokens.json layout.mobile）与 ≥48dp 触控规范。
export const layout = { ...tokens.layout.mobile, touchTarget: tokens.size.mobileTouchTarget }

// 四级投影（flat/raised/popover/modal）：iOS shadow* 取 Token 浅/深透明度，Android 取 elevation 0/1/4/8。
export function elevation(level: ElevationLevel, dark: boolean) {
  const entry = tokens.elevation[level]
  return {
    shadowColor: '#000000',
    shadowOffset: { width: entry.x, height: entry.y },
    shadowRadius: entry.blur / 2,
    shadowOpacity: dark ? entry.darkOpacity : entry.lightOpacity,
    elevation: entry.androidElevation,
  }
}

export const MONO = 'monospace'

// 主题上下文：换主题只更新 Context 值，不重建 BusinessOwner、路由、会话或草稿。
export interface Theme {
  dark: boolean
  mode: 'light' | 'dark'
  static: boolean
  preferences: ThemePreferences
  saved: boolean
  systemReducedMotion: boolean
  setPreference: (patch: Partial<ThemePreferences>) => void
  colors: ResolvedTheme['colors']
  status: ResolvedTheme['status']
  elevation: ResolvedTheme['elevation']
  p: Palette
}

/** 构造完整主题上下文值（测试与默认 Context 使用）；overrides 可注入偏好/保存状态等。 */
export function themeOf(dark: boolean, overrides: Partial<Theme> = {}): Theme {
  const resolved = resolveTheme({ appearance: dark ? 'dark' : 'light' })
  return {
    dark,
    mode: resolved.mode,
    static: resolved.static,
    preferences: DEFAULT_PREFERENCES,
    saved: true,
    systemReducedMotion: false,
    setPreference: () => undefined,
    colors: resolved.colors,
    status: resolved.status,
    elevation: resolved.elevation,
    p: palette(dark),
    ...overrides,
  }
}

export const ThemeContext = createContext<Theme>(themeOf(false))
export const useTheme = () => useContext(ThemeContext)