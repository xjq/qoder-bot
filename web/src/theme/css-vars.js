// 主题解析结果 → CSS 变量与文档状态。只写 `--qb-*` 语义变量；`--bt-*` 兼容映射见 styles.css。
import tokens from './design-tokens.json' with { type: 'json' };
import { cssName } from './resolver.js';
import { INKS } from '../dsbot-ui/inks.js';

const EASE = { standard: 'cubic-bezier(0.20, 0.70, 0.30, 1.00)', theme: 'cubic-bezier(0.25, 0.10, 0.25, 1.00)', ambient: 'cubic-bezier(0.42, 0.00, 0.58, 1.00)' };
const DURATIONS = { press: 120, hover: 160, popover: 180, page: 210, layout: 240, theme: 280, fluidColor: 420 };
export const MOTION_DURATIONS = Object.freeze(Object.keys(DURATIONS));

/** 语义 Token → 扁平 CSS 变量表（纯函数，便于测试）。 */
export function themeVariables(theme) {
  const vars = {};
  for (const [path, value] of Object.entries(theme.colors)) vars[cssName(`color.${path}`)] = value;
  for (const [kind, entry] of Object.entries(theme.status)) {
    for (const role of ['background', 'text', 'icon', 'border']) vars[cssName(`color.status.${kind}.${role}`)] = entry[role];
  }
  const shadow = level => {
    const entry = theme.elevation[level];
    return entry.opacity ? `${entry.x}px ${entry.y}px ${entry.blur}px rgba(0, 0, 0, ${entry.opacity})` : 'none';
  };
  vars['--qb-shadow-raised'] = shadow('raised');
  vars['--qb-shadow-popover'] = shadow('popover');
  vars['--qb-shadow-modal'] = shadow('modal');
  for (const name of MOTION_DURATIONS) vars[`--qb-duration-${name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`] = `${theme.static ? 0 : DURATIONS[name]}ms`;
  vars['--qb-motion-scale'] = theme.static ? '0' : '1';
  // 流体两层的中心不透明度与模糊半径按外观模式取值。
  const fluid = tokens.motion.fluid;
  const opacity = theme.mode === 'dark' ? fluid.darkOpacity : fluid.lightOpacity;
  vars['--qb-fluid-a-opacity'] = String(opacity[0]);
  vars['--qb-fluid-b-opacity'] = String(opacity[1]);
  vars['--qb-fluid-blur'] = `${fluid.desktopBlur}px`;
  for (const [name, curve] of Object.entries(EASE)) vars[`--qb-ease-${name}`] = curve;
  return vars;
}

/** 把解析结果写入文档根元素，并同步外观模式、动效状态与深色头像墨色。 */
export function applyTheme(root, theme, body = root.ownerDocument?.body ?? null) {
  for (const [name, value] of Object.entries(themeVariables(theme))) root.style.setProperty(name, value);
  root.dataset.qbTheme = theme.mode;
  root.dataset.qbMotion = theme.static ? 'off' : 'on';
  root.style.colorScheme = theme.mode;
  const meta = root.ownerDocument?.querySelector?.('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme.colors['surface.canvas']);
  // Bot 头像墨色随外观模式取 INKS 的浅/深值（如 black → #FFFFFF），Bot 自身的形状与配色不变。
  if (body) for (const [name, pair] of Object.entries(INKS)) body.style.setProperty(`--bt-ink-${name}`, pair[theme.mode === 'dark' ? 1 : 0]);
  return theme;
}
