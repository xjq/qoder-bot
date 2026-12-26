// QoderBot 主题解析器（固定 QoderWork 暖中性浅/深色板，跨平台设计系统 v0.2.0）。
// 纯函数：不访问 DOM、React、网络或存储。输入仅为外观与动效偏好，
// 输出扁平语义 Token。数值来源是 docs/design-tokens.json 的同步副本（见 scripts/sync-assets.mjs）。
import tokens from './design-tokens.json' with { type: 'json' };

const HEX = /^#[0-9a-fA-F]{6}$/;
const PROFILE = tokens.defaults.profile;
const CONTRAST = tokens.color.contrast;
const DERIVE = tokens.color.derive;

export const APPEARANCES = Object.freeze(['system', 'light', 'dark']);
export const MOTIONS = Object.freeze(['system', 'off']);

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

/** `#RRGGBB` → `[r, g, b]`；其它输入返回 null。 */
export function parseColor(hex) {
  if (typeof hex !== 'string' || !HEX.test(hex)) return null;
  return [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16));
}

const toHex = channels => `#${channels.map(value => clamp(Math.round(value), 0, 255).toString(16).padStart(2, '0')).join('').toUpperCase()}`;

/** sRGB 三通道线性混合，`t` 为 B 的占比，通道四舍五入（half-up）。 */
export function mix(colorA, colorB, t) {
  const a = parseColor(colorA);
  const b = parseColor(colorB);
  if (!a || !b) throw new TypeError('mix() 只接受 #RRGGBB 颜色');
  const weight = Math.round(clamp(Number(t) || 0, 0, 1) * 1000);
  return toHex(a.map((value, index) => Math.floor((value * (1000 - weight) + b[index] * weight) / 1000 + 0.5)));
}

/** WCAG 相对亮度。 */
export function luminance(color) {
  const channels = parseColor(color);
  if (!channels) throw new TypeError('luminance() 只接受 #RRGGBB 颜色');
  const linear = channels.map(value => {
    const v = value / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

export function contrast(colorA, colorB) {
  const a = luminance(colorA);
  const b = luminance(colorB);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const minContrast = (color, surfaces) => Math.min(...surfaces.map(surface => contrast(color, surface)));

/**
 * 原色在全部给定表面上的最小对比度不足时，浅色向黑、深色向白按 adjustStep 步进混合，
 * 返回第一个达标的值；始终无法满足时退回对比度最高的中性前景，并报告该组合。
 */
export function ensure(color, surfaces, ratio, mode) {
  const neutral = mode === 'dark' ? tokens.color.neutral.white : tokens.color.neutral.black;
  const step = CONTRAST.adjustStep;
  for (let t = 0; t <= 1 + 1e-9; t += step) {
    const candidate = t === 0 ? color : mix(color, neutral, Math.min(t, 1));
    if (minContrast(candidate, surfaces) >= ratio) return { color: candidate, adjusted: t > 0, fallback: false };
  }
  return { color: neutral, adjusted: true, fallback: true };
}

/** 实心按钮前景优先选对比度达标的白色，否则黑色。 */
export function onColor(background) {
  const { white, black } = tokens.color.neutral;
  return contrast(white, background) >= CONTRAST.textMinimum ? white : black;
}

/**
 * 解析一组主题输入。
 * @param {{profile?: string, appearance?: string, systemScheme?: string,
 *   motion?: string, systemReducedMotion?: boolean}} input
 */
export function resolveTheme({
  profile = PROFILE, appearance = tokens.defaults.appearance, systemScheme = 'light',
  motion = tokens.defaults.motion, systemReducedMotion = false,
} = {}) {
  const mode = appearance === 'light' || appearance === 'dark' ? appearance : (systemScheme === 'dark' ? 'dark' : 'light');
  const profiles = tokens.color.profiles;
  const byMode = value => value[mode];
  const P = profiles[profile]?.[mode] || profiles[PROFILE][mode];
  const fallbacks = [];
  const ensured = (color, surfaces, ratio) => {
    const result = ensure(color, surfaces, ratio, mode);
    if (result.fallback) fallbacks.push({ color, ratio, surfaces: [...surfaces] });
    return result.color;
  };

  const status = {};
  for (const [kind, entry] of Object.entries(tokens.color.status)) {
    const seed = entry[mode];
    const background = mix(P.panel, seed, byMode(DERIVE.statusSurfaceTint));
    status[kind] = {
      seed,
      background,
      text: ensured(seed, [background, P.panel], CONTRAST.derivedInkTarget),
      icon: ensured(seed, [background, P.panel, P.sidebar], CONTRAST.essentialGraphicMinimum),
      border: mix(P.border, seed, DERIVE.statusBorderTint),
    };
  }

  const elevation = Object.fromEntries(Object.entries(tokens.elevation).map(([name, entry]) => [name, {
    x: entry.x, y: entry.y, blur: entry.blur, opacity: mode === 'dark' ? entry.darkOpacity : entry.lightOpacity,
  }]));

  const colors = {
    'surface.canvas': P.canvas,
    'surface.workspace': P.workspace,
    'surface.sidebar': P.sidebar,
    'surface.panel': P.panel,
    'text.primary': P.text,
    'text.secondary': P.muted,
    'text.placeholder': P.placeholder,
    'text.disabled': P.disabledText,
    'border.subtle': P.border,
    'border.strong': P.borderStrong,
    'border.control': ensured(P.border, [P.panel, P.sidebar, P.workspace], CONTRAST.essentialGraphicMinimum),
    'state.hover': P.hover,
    'state.pressed': P.pressed,
    'state.selected': P.selected,
    'state.selectedBorder': P.selectedBorder,
    'state.selectedText': P.selectedText,
    'focus.ring': P.focusRing,
    'accent.base': P.accent,
    'accent.brand': P.accentBrand,
    'accent.soft': P.accentSoft,
    'accent.border': P.accentBorder,
    'accent.borderHover': P.accentBorderHover,
    'accent.ink': P.accent,
    'link.text': P.accent,
    'action.primary.background': P.actionPrimary,
    'action.primary.foreground': P.actionPrimaryForeground,
    'action.primary.hover': P.actionPrimaryHover,
    'action.primary.hoverForeground': P.actionPrimaryForeground,
    'action.primary.pressed': P.actionPrimaryPressed,
    'action.primary.pressedForeground': P.actionPrimaryForeground,
    'action.disabled.background': P.actionDisabled,
    'action.disabled.foreground': P.actionDisabledForeground,
    'action.secondary.background': P.panel,
    'action.secondary.foreground': P.text,
    'action.ghost.foreground': P.muted,
    'chat.assistant.background': P.assistantBubble,
    'chat.assistant.foreground': P.text,
    'chat.user.background': P.userBubble,
    'chat.user.foreground': P.text,
    'chat.code.background': P.codeSurface,
    'chat.code.foreground': P.text,
    'chat.composer.border': P.accentBorder,
    'chat.composer.borderHover': P.accentBorderHover,
    'overlay.scrim': `rgba(0,0,0,${byMode(DERIVE.scrimOpacity)})`,
  };

  return {
    version: tokens.version,
    profile,
    mode,
    appearance,
    colors,
    status,
    elevation,
    static: motion === 'off' || systemReducedMotion === true,
    fallbacks,
  };
}

/** `color.chat.composer.borderHover` → `--qb-color-chat-composer-border-hover`。 */
export const cssName = path => `--qb-${path.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase().replaceAll('.', '-')}`;
