// QoderBot 主题解析器（跨平台设计系统 §4.3 / §8）。
// 纯函数：不访问 DOM、React、网络或存储。输入仅为外观、主色 seed 与动效偏好，
// 输出扁平语义 Token。数值来源是 docs/design-tokens.json 的同步副本（见 scripts/sync-assets.mjs）。
import tokens from './design-tokens.json' with { type: 'json' };

const HEX = /^#[0-9a-fA-F]{6}$/;
const PROFILE = tokens.defaults.profile;
const CONTRAST = tokens.color.contrast;
const DERIVE = tokens.color.derive;

export const ACCENTS = Object.freeze(Object.fromEntries(
  Object.entries(tokens.color.accents).map(([id, entry]) => [id, Object.freeze({ label: entry.label, seed: entry.seed.toUpperCase() })]),
));
export const ACCENT_IDS = Object.freeze(Object.keys(ACCENTS));
export const APPEARANCES = Object.freeze(['system', 'light', 'dark']);
export const MOTIONS = Object.freeze(['system', 'off']);
export const CUSTOM_ACCENT = 'custom';

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

/** `#RRGGBB` → `[r, g, b]`；其它输入返回 null。 */
export function parseColor(hex) {
  if (typeof hex !== 'string' || !HEX.test(hex)) return null;
  return [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16));
}

const toHex = channels => `#${channels.map(value => clamp(Math.round(value), 0, 255).toString(16).padStart(2, '0')).join('').toUpperCase()}`;

/** 规则 1：sRGB 三通道线性混合，`t` 为 B 的占比，通道四舍五入（half-up）。 */
export function mix(colorA, colorB, t) {
  const a = parseColor(colorA);
  const b = parseColor(colorB);
  if (!a || !b) throw new TypeError('mix() 只接受 #RRGGBB 颜色');
  const weight = Math.round(clamp(Number(t) || 0, 0, 1) * 1000);
  return toHex(a.map((value, index) => Math.floor((value * (1000 - weight) + b[index] * weight) / 1000 + 0.5)));
}

/** 规则 2：WCAG 相对亮度。 */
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
 * 规则 3：原色在全部给定表面上的最小对比度不足时，浅色向黑、深色向白按 adjustStep 步进混合，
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

/** 规则 5：实心主按钮前景优先选对比度达标的白色，否则黑色。 */
export function onColor(background) {
  const { white, black } = tokens.color.neutral;
  return contrast(white, background) >= CONTRAST.textMinimum ? white : black;
}

/**
 * 解析一组主题输入。
 * @param {{profile?: string, appearance?: string, systemScheme?: string, accent?: string,
 *   customAccent?: string|null, motion?: string, systemReducedMotion?: boolean}} input
 */
export function resolveTheme({
  profile = PROFILE, appearance = tokens.defaults.appearance, systemScheme = 'light',
  accent = tokens.defaults.accent, customAccent = null, motion = tokens.defaults.motion, systemReducedMotion = false,
} = {}) {
  const neutral = tokens.color.neutral;
  const seed = accent === CUSTOM_ACCENT
    ? (parseColor(customAccent) ? customAccent.toUpperCase() : ACCENTS[tokens.defaults.accent].seed)
    : (ACCENTS[accent] || ACCENTS[tokens.defaults.accent]).seed;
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

  // 规则 4：深色模式先提亮 seed，再对画布、侧栏、面板保证 3:1。
  const lifted = mode === 'dark' ? mix(seed, neutral.white, DERIVE.darkAccentLift) : seed;
  const A = ensured(lifted, [P.canvas, P.sidebar, P.panel], CONTRAST.largeTextMinimum);

  const workspace = mix(P.canvas, A, byMode(DERIVE.canvasTint));
  const selected = mix(P.sidebar, A, byMode(DERIVE.selectionTint));
  const hover = P.hover;
  const pressed = mix(P.hover, P.text, DERIVE.pressedNeutralTint);
  const panel = P.panel;
  const canvas = P.canvas;
  const sidebar = P.sidebar;

  // 流体两层中心叠加的保守峰值表面：主色有效不透明度 = a + b − a·b。
  const fluid = tokens.motion.fluid;
  const opacity = mode === 'dark' ? fluid.darkOpacity : fluid.lightOpacity;
  const [alphaA, alphaB] = opacity;
  const fluidPeak = mix(workspace, A, 1 - (1 - alphaA) * (1 - alphaB));

  // 主按钮悬停/按压：浅色向黑、深色向白。
  const direction = mode === 'dark' ? neutral.white : neutral.black;
  const primary = {
    background: A,
    foreground: onColor(A),
    hover: mix(A, direction, DERIVE.actionHoverTint),
    pressed: mix(A, direction, DERIVE.actionPressedTint),
  };
  primary.hoverForeground = onColor(primary.hover);
  primary.pressedForeground = onColor(primary.pressed);

  const disabledBackground = mix(P.panel, P.text, DERIVE.disabledSurfaceTint);
  const chat = {
    assistantBackground: mix(P.canvas, P.text, byMode(DERIVE.assistantBubbleTint)),
    userBackground: mix(P.panel, A, byMode(DERIVE.userBubbleTint)),
    codeBackground: mix(P.panel, P.text, byMode(DERIVE.codeSurfaceTint)),
  };
  const textSurfaces = [canvas, workspace, sidebar, panel, hover, pressed, selected, fluidPeak, chat.assistantBackground, chat.codeBackground];
  const muted = ensured(P.muted, [...textSurfaces, chat.userBackground], CONTRAST.derivedInkTarget);

  const status = {};
  for (const [kind, entry] of Object.entries(tokens.color.status)) {
    const seed = entry[mode];
    const background = mix(P.panel, seed, byMode(DERIVE.statusSurfaceTint));
    status[kind] = {
      seed,
      background,
      text: ensured(seed, [background, panel], CONTRAST.derivedInkTarget),
      icon: ensured(seed, [background, panel, sidebar], CONTRAST.essentialGraphicMinimum),
      border: mix(P.border, seed, DERIVE.statusBorderTint),
    };
  }

  const elevation = Object.fromEntries(Object.entries(tokens.elevation).map(([name, entry]) => [name, {
    x: entry.x, y: entry.y, blur: entry.blur, opacity: mode === 'dark' ? entry.darkOpacity : entry.lightOpacity,
  }]));

  const colors = {
    'surface.canvas': canvas,
    'surface.workspace': workspace,
    'surface.sidebar': sidebar,
    'surface.panel': panel,
    'surface.fluidPeak': fluidPeak,
    'text.primary': ensured(P.text, textSurfaces, CONTRAST.derivedInkTarget),
    'text.secondary': muted,
    'text.disabled': mix(P.muted, P.sidebar, DERIVE.disabledTextTint),
    'border.subtle': P.border,
    'border.control': ensured(P.border, [panel, sidebar, workspace], CONTRAST.essentialGraphicMinimum),
    // Web 适配层补充：对话框、滚动条滑块等比 subtle 更清晰、但不必达到控件 3:1 的分隔。
    'border.strong': mix(P.border, P.text, 0.12),
    'state.hover': hover,
    'state.pressed': pressed,
    'state.selected': selected,
    'state.selectedBorder': mix(P.border, A, DERIVE.selectionBorderTint),
    'state.selectedText': ensured(A, [selected], CONTRAST.derivedInkTarget),
    'focus.ring': ensured(A, [panel, sidebar, workspace], CONTRAST.essentialGraphicMinimum),
    'accent.base': A,
    'accent.ink': ensured(A, textSurfaces, CONTRAST.derivedInkTarget),
    'link.text': null,
    'action.primary.background': primary.background,
    'action.primary.foreground': primary.foreground,
    'action.primary.hover': primary.hover,
    'action.primary.hoverForeground': primary.hoverForeground,
    'action.primary.pressed': primary.pressed,
    'action.primary.pressedForeground': primary.pressedForeground,
    'action.disabled.background': disabledBackground,
    'action.disabled.foreground': ensured(P.muted, [disabledBackground], CONTRAST.essentialGraphicMinimum),
    'action.secondary.background': panel,
    'action.secondary.foreground': null,
    'action.ghost.foreground': muted,
    'chat.assistant.background': chat.assistantBackground,
    'chat.assistant.foreground': ensured(P.text, [chat.assistantBackground, chat.codeBackground], CONTRAST.derivedInkTarget),
    'chat.user.background': chat.userBackground,
    'chat.user.foreground': ensured(P.text, [chat.userBackground], CONTRAST.derivedInkTarget),
    'chat.code.background': chat.codeBackground,
    'chat.code.foreground': ensured(P.text, [chat.codeBackground], CONTRAST.derivedInkTarget),
    'overlay.scrim': `rgba(0,0,0,${byMode(DERIVE.scrimOpacity)})`,
  };
  colors['link.text'] = colors['accent.ink'];
  colors['action.secondary.foreground'] = colors['text.primary'];

  return {
    version: tokens.version,
    profile,
    mode,
    appearance,
    accent,
    accentSeed: seed,
    colors,
    status,
    elevation,
    static: motion === 'off' || systemReducedMotion === true,
    fallbacks,
  };
}

/** `color.surface.canvas` → `--qb-color-surface-canvas`。 */
export const cssName = path => `--qb-${path.replaceAll('.', '-')}`;
