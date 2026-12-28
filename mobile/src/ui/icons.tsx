// Modified: selected non-brand icons only. FishLogo and all official marks excluded.
// 统一线性风格（跨平台设计系统 v0.2.0）：线宽 1.7、圆角端帽；颜色默认取主题语义色。
import { createElement as h } from 'react'
import Svg, { Circle, Path, Rect } from 'react-native-svg'
import { useTheme } from './tokens'

interface IconProps { size?: number; color?: string }
const use = (color: string | undefined, fallback: string) => color ?? fallback
const STROKE = 1.7

export function PlusIcon({ size = 16, color }: IconProps) {
  const { p } = useTheme()
  return h(Svg, { width: size, height: size, viewBox: '0 0 20 20' },
    h(Path, { d: 'M10 4v12M4 10h12', stroke: use(color, p.ink2), strokeWidth: STROKE, strokeLinecap: 'round' }))
}

export function ArrowUpIcon({ size = 16, color }: IconProps) {
  const { p } = useTheme()
  return h(Svg, { width: size, height: size, viewBox: '0 0 20 20' },
    h(Path, { d: 'M10 16V4M5 9l5-5 5 5', stroke: use(color, p.primaryInk), strokeWidth: STROKE, fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' }))
}

export function StopIcon({ size = 14, color }: IconProps) {
  const { p } = useTheme()
  return h(Svg, { width: size, height: size, viewBox: '0 0 20 20', fill: use(color, p.primaryInk) },
    h(Rect, { x: 5, y: 5, width: 10, height: 10, rx: 2 }))
}

export function CloseIcon({ size = 18, color }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke={color} strokeWidth={STROKE} strokeLinecap="round">
      <Path d="M5 5l10 10M15 5L5 15" />
    </Svg>
  )
}

export function ImageIcon({ size = 18, color }: IconProps) {
  const { p } = useTheme()
  return h(Svg, { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: use(color, p.ink2), strokeWidth: STROKE, strokeLinecap: 'round', strokeLinejoin: 'round' },
    h(Rect, { x: 3, y: 3, width: 18, height: 18, rx: 4 }),
    h(Circle, { cx: 8.5, cy: 8.5, r: 1.5 }),
    h(Path, { d: 'M21 15l-5-5L5 21' }))
}

export function PaperclipIcon({ size = 18, color }: IconProps) {
  const { p } = useTheme()
  return h(Svg, { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: use(color, p.ink2), strokeWidth: STROKE, strokeLinecap: 'round', strokeLinejoin: 'round' },
    h(Path, { d: 'M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48' }))
}

export function CheckIcon({ size = 15, color }: IconProps) {
  const { p } = useTheme()
  return h(Svg, { width: size, height: size, viewBox: '0 0 20 20', fill: 'none', stroke: use(color, p.accent), strokeWidth: STROKE, strokeLinecap: 'round', strokeLinejoin: 'round' },
    h(Path, { d: 'M4.5 10.5l3.5 3.5 7.5-8' }))
}

export function ChevronLeftIcon({ size = 20, color }: IconProps) {
  const { p } = useTheme()
  return h(Svg, { width: size, height: size, viewBox: '0 0 20 20', fill: 'none', stroke: use(color, p.ink2), strokeWidth: STROKE, strokeLinecap: 'round', strokeLinejoin: 'round' },
    h(Path, { d: 'M12.5 4.5L7 10l5.5 5.5' }))
}

export function ChevronRightIcon({ size = 16, color }: IconProps) {
  const { p } = useTheme()
  return h(Svg, { width: size, height: size, viewBox: '0 0 20 20', fill: 'none', stroke: use(color, p.ink2), strokeWidth: STROKE, strokeLinecap: 'round', strokeLinejoin: 'round' },
    h(Path, { d: 'M7.5 4.5L13 10l-5.5 5.5' }))
}

export function ClockIcon({ size = 16, color }: IconProps) {
  const { p } = useTheme()
  return h(Svg, { width: size, height: size, viewBox: '0 0 20 20', fill: 'none', stroke: use(color, p.ink2), strokeWidth: STROKE, strokeLinecap: 'round', strokeLinejoin: 'round' },
    h(Circle, { cx: 10, cy: 10, r: 7 }),
    h(Path, { d: 'M10 6v4.2l2.8 1.6' }))
}

// 齿轮（设置）、成员、刷新与更多操作：24 viewBox 线性图标，随主题语义色。
export function GearIcon({ size = 20, color }: IconProps) {
  const { p } = useTheme()
  return h(Svg, { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: use(color, p.ink2), strokeWidth: STROKE, strokeLinecap: 'round', strokeLinejoin: 'round' },
    h(Circle, { cx: 12, cy: 12, r: 3 }),
    h(Path, { d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z' }))
}

export function PeopleIcon({ size = 20, color }: IconProps) {
  const { p } = useTheme()
  return h(Svg, { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: use(color, p.ink2), strokeWidth: STROKE, strokeLinecap: 'round', strokeLinejoin: 'round' },
    h(Path, { d: 'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2' }),
    h(Circle, { cx: 9, cy: 7, r: 4 }),
    h(Path, { d: 'M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75' }))
}

export function RefreshIcon({ size = 20, color }: IconProps) {
  const { p } = useTheme()
  return h(Svg, { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: use(color, p.ink2), strokeWidth: STROKE, strokeLinecap: 'round', strokeLinejoin: 'round' },
    h(Path, { d: 'M23 4v6h-6M20.49 15a9 9 0 1 1-2.12-9.36L23 10' }))
}

export function DotsIcon({ size = 20, color }: IconProps) {
  const { p } = useTheme()
  const fill = use(color, p.ink2)
  return h(Svg, { width: size, height: size, viewBox: '0 0 20 20', fill },
    h(Circle, { cx: 4.5, cy: 10, r: 1.6 }),
    h(Circle, { cx: 10, cy: 10, r: 1.6 }),
    h(Circle, { cx: 15.5, cy: 10, r: 1.6 }))
}