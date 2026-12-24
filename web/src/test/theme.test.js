import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyTheme, themeVariables } from '../theme/css-vars.js';
import docsTokens from '../../../docs/design-tokens.json' with { type: 'json' };
import tokens from '../theme/design-tokens.json' with { type: 'json' };
import { DEFAULT_PREFERENCES, normalizePreferences, readPreferences, THEME_STORAGE_KEY, writePreferences } from '../theme/preferences.js';
import { ACCENT_IDS, contrast, ensure, mix, onColor, resolveTheme } from '../theme/resolver.js';
import { createThemeController } from '../theme/store.js';

const STEP = tokens.color.contrast.adjustStep;
const CUSTOM_SEEDS = ['#000000', '#FFFFFF', '#FF0000', '#00FF00', '#0000FF', '#808080'];
// console 布局 × 五种预设与六种自定义颜色 × 浅/深模式，共 22 组设计输入。
const inputs = [
  ...ACCENT_IDS.flatMap(accent => ['light', 'dark'].map(appearance => ({ appearance, accent }))),
  ...CUSTOM_SEEDS.flatMap(customAccent => ['light', 'dark'].map(appearance => ({ appearance, accent: 'custom', customAccent }))),
];
const cases = inputs.map(input => [`${input.appearance}/${input.accent}${input.customAccent ?? ''}`, input]);
const memory = () => {
  const map = new Map();
  return { getItem: key => map.get(key) ?? null, setItem: (key, value) => { map.set(key, value); }, dump: map };
};
// 第一个让 `color` 在 `surface` 上达到 `ratio` 的步进值。
const firstPassingStep = (color, surface, ratio, neutral) => Array.from({ length: Math.round(1 / STEP) + 1 }, (_, index) => index).find(index => contrast(mix(color, neutral, index * STEP), surface) >= ratio);

describe('设计 Token 副本', () => {
  it('Web 运行时副本与 docs/design-tokens.json 完全一致', () => {
    expect(tokens).toEqual(docsTokens);
    expect(tokens.version).toBe('0.1.2');
  });
});

describe('主题生成规则（设计系统 §4.3）', () => {
  it('规则 1：mix 在 sRGB 三通道线性混合，通道四舍五入（half-up）', () => {
    expect(mix('#FFFFFF', '#000000', 0.1)).toBe('#E6E6E6');
    expect(mix('#FCFCFE', '#16866B', 0.05)).toBe('#F1F6F7');
    expect(mix('#000000', '#FFFFFF', 0.25)).toBe('#404040');
    expect(mix('#4169DC', '#4169DC', 0.5)).toBe('#4169DC');
    expect(mix('#4169DC', '#FFFFFF', 0)).toBe('#4169DC');
    expect(() => mix('red', '#000000', 0.5)).toThrow(TypeError);
  });

  it('规则 2：contrast 使用 WCAG 相对亮度', () => {
    expect(contrast('#FFFFFF', '#000000')).toBeCloseTo(21, 5);
    expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrast('#4169DC', '#FFFFFF')).toBeCloseTo(4.9079, 3);
  });

  it('规则 3：ensure 浅色向黑、深色向白按 5% 步进，取第一个达标的值；始终不足时退回中性前景并报告', () => {
    for (const [color, surface, mode, neutral] of [['#DEE1EB', '#FFFFFF', 'light', '#000000'], ['#303447', '#232634', 'dark', '#FFFFFF']]) {
      const result = ensure(color, [surface], 3, mode);
      const step = firstPassingStep(color, surface, 3, neutral);
      expect(step).toBeGreaterThan(0);
      expect(result).toEqual({ color: mix(color, neutral, step * STEP), adjusted: true, fallback: false });
      expect(contrast(result.color, surface)).toBeGreaterThanOrEqual(3);
      expect(contrast(mix(color, neutral, (step - 1) * STEP), surface)).toBeLessThan(3);
    }
    // 多个表面取最小对比度
    expect(ensure('#808080', ['#FFFFFF'], 4.5, 'light').color).toBe('#737373');
    // 表面更多（取最小对比度）时只会更靠向中性前景
    const wider = ensure('#808080', ['#FFFFFF', '#F2F3F7'], 4.5, 'light').color;
    expect(contrast(wider, '#F2F3F7')).toBeGreaterThanOrEqual(4.5);
    expect(contrast(wider, '#FFFFFF')).toBeGreaterThanOrEqual(contrast('#737373', '#FFFFFF'));
    expect(ensure('#808080', ['#FFFFFF', '#000000'], 21, 'light')).toEqual({ color: '#000000', adjusted: true, fallback: true });
    // 白底白字靠加深修复，而不是直接退回中性前景
    expect(ensure('#FFFFFF', ['#FFFFFF'], 4.5, 'light')).toEqual({ color: '#737373', adjusted: true, fallback: false });
  });

  it('规则 5：实心主按钮前景优先选择对比度达标的白色，否则黑色', () => {
    expect(onColor('#4169DC')).toBe('#FFFFFF');
    expect(onColor('#8B65D6')).toBe('#000000');
    expect(onColor('#8C8C8C')).toBe('#000000');
    expect(onColor('#707070')).toBe('#FFFFFF');
  });

  it('规则 4：深色模式先提亮主色，再对画布、侧栏和面板保证 3:1', () => {
    const { colors } = resolveTheme({ appearance: 'dark' });
    expect(colors['accent.base']).toBe(mix('#4169DC', '#FFFFFF', tokens.color.derive.darkAccentLift));
    for (const surface of ['canvas', 'sidebar', 'panel']) expect(contrast(colors['accent.base'], colors[`surface.${surface}`])).toBeGreaterThanOrEqual(3);
    // 极端自定义色同样获得合格的解析主色；原始 seed 不直接参与渲染
    expect(resolveTheme({ appearance: 'light', accent: 'custom', customAccent: '#FFFFFF' }).colors['accent.base']).toBe('#8C8C8C');
    expect(resolveTheme({ appearance: 'dark', accent: 'custom', customAccent: '#000000' }).colors['accent.base']).toBe('#707070');
    expect(resolveTheme({ appearance: 'light', accent: 'custom', customAccent: '#ffffff' }).colors['accent.base']).toBe('#8C8C8C');
  });

  it('配色解析示例：主色、按钮前景、选中底色与选中文本与文档逐项一致', () => {
    const rows = [
      ['cobalt', 'light', null, '#4169DC', '#FFFFFF', '#DFE4F4', '#3759BB'],
      ['mint', 'light', null, '#16866B', '#FFFFFF', '#DAE7E8', '#126B56'],
      ['iris', 'light', null, '#8B65D6', '#000000', '#E7E3F3', '#6F51AB'],
      ['cobalt', 'dark', null, '#718FE5', '#000000', '#2C354F', '#86A0E9'],
      ['iris', 'dark', null, '#A88CE0', '#000000', '#37344E', '#B198E3'],
      ['custom', 'light', '#FFFFFF', '#8C8C8C', '#000000', '#E7E8EB', '#626262'],
      ['custom', 'dark', '#000000', '#707070', '#FFFFFF', '#2C2E37', '#9B9B9B'],
    ];
    for (const [accent, appearance, customAccent, base, foreground, selected, selectedText] of rows) {
      const { colors } = resolveTheme({ appearance, accent, customAccent });
      expect(colors['accent.base']).toBe(base);
      expect(colors['action.primary.foreground']).toBe(foreground);
      expect(colors['state.selected']).toBe(selected);
      expect(colors['state.selectedText']).toBe(selectedText);
    }
  });

  it('配色解析示例：主题染色工作区按规则 1 计算', () => {
    const workspace = (appearance, accent, customAccent = null) => resolveTheme({ appearance, accent, customAccent }).colors['surface.workspace'];
    expect(workspace('light', 'cobalt')).toBe('#F3F5FC');
    expect(workspace('light', 'iris')).toBe('#F6F4FC');
    expect(workspace('dark', 'cobalt')).toBe('#1D2230');
    expect(workspace('dark', 'iris')).toBe('#22212F');
    expect(workspace('light', 'custom', '#FFFFFF')).toBe('#F6F6F8');
    expect(workspace('dark', 'custom', '#000000')).toBe('#1D1F26');
    // 文档示例表写作 #F0F6F7；252×0.95 + 22×0.05 = 241.4，按规则 1 四舍五入为 241（#F1）。
    expect(workspace('light', 'mint')).toBe('#F1F6F7');
  });

  it('文本检查覆盖流体两层中心叠加的保守峰值表面', () => {
    for (const theme of inputs.map(resolveTheme)) {
      const { colors } = theme;
      const opacity = theme.mode === 'dark' ? tokens.motion.fluid.darkOpacity : tokens.motion.fluid.lightOpacity;
      expect(colors['surface.fluidPeak']).toBe(mix(colors['surface.workspace'], colors['accent.base'], opacity[0] + opacity[1] - opacity[0] * opacity[1]));
      expect(contrast(colors['text.primary'], colors['surface.fluidPeak'])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(colors['text.secondary'], colors['surface.fluidPeak'])).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('console × 预设与极端自定义色 × 浅深模式（22 组）', () => {
  it('覆盖 22 组设计输入，且没有任何角色退回中性前景', () => {
    expect(inputs).toHaveLength(22);
    for (const input of inputs) expect(resolveTheme(input).fallbacks, JSON.stringify(input)).toEqual([]);
  });

  it.each(cases)('%s：正文、链接与按钮文字 ≥4.5:1', (_name, input) => {
    const { colors, status } = resolveTheme(input);
    const reading = ['surface.canvas', 'surface.workspace', 'surface.fluidPeak', 'surface.sidebar', 'surface.panel', 'state.selected', 'chat.assistant.background', 'chat.code.background'].map(name => colors[name]);
    for (const ink of ['text.primary', 'accent.ink', 'link.text']) {
      for (const surface of reading) expect(contrast(colors[ink], surface), `${ink} on ${surface}`).toBeGreaterThanOrEqual(4.5);
    }
    for (const surface of [...reading, colors['state.hover'], colors['state.pressed'], colors['chat.user.background']]) {
      expect(contrast(colors['text.secondary'], surface), `text.secondary on ${surface}`).toBeGreaterThanOrEqual(4.5);
    }
    for (const [background, foreground] of [['background', 'foreground'], ['hover', 'hoverForeground'], ['pressed', 'pressedForeground']]) {
      expect(contrast(colors[`action.primary.${background}`], colors[`action.primary.${foreground}`])).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(colors['action.secondary.background'], colors['action.secondary.foreground'])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors['action.disabled.background'], colors['action.disabled.foreground'])).toBeGreaterThanOrEqual(3);
    expect(contrast(colors['chat.assistant.background'], colors['chat.assistant.foreground'])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors['chat.user.background'], colors['chat.user.foreground'])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors['chat.code.background'], colors['chat.code.foreground'])).toBeGreaterThanOrEqual(4.5);
    for (const [kind, entry] of Object.entries(status)) {
      expect(contrast(entry.text, entry.background), `${kind} text`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(entry.text, colors['surface.panel']), `${kind} text on panel`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(entry.icon, entry.background), `${kind} icon`).toBeGreaterThanOrEqual(3);
      expect(contrast(entry.icon, colors['surface.sidebar']), `${kind} icon on sidebar`).toBeGreaterThanOrEqual(3);
    }
  });

  it.each(cases)('%s：焦点环、控件边界与选中标记 ≥3:1', (_name, input) => {
    const { colors } = resolveTheme(input);
    for (const mark of ['focus.ring', 'border.control']) {
      for (const surface of ['panel', 'sidebar', 'workspace']) expect(contrast(colors[mark], colors[`surface.${surface}`]), `${mark} on ${surface}`).toBeGreaterThanOrEqual(3);
    }
    for (const surface of ['canvas', 'sidebar', 'panel']) expect(contrast(colors['accent.base'], colors[`surface.${surface}`])).toBeGreaterThanOrEqual(3);
    expect(contrast(colors['state.selectedText'], colors['state.selected'])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors['state.selectedText'], colors['state.selectedBorder'])).toBeGreaterThanOrEqual(3);
    expect(colors['overlay.scrim']).toBe(`rgba(0,0,0,${(input.appearance === 'dark' ? tokens.color.derive.scrimOpacity.dark : tokens.color.derive.scrimOpacity.light)})`);
  });

  it('功能语义色不随主题主色换色', () => {
    for (const input of inputs) {
      const { status } = resolveTheme(input);
      for (const [kind, entry] of Object.entries(tokens.color.status)) expect(status[kind].seed).toBe(entry[input.appearance]);
    }
  });

  it('静态模式由动效开关或系统减少动态效果决定', () => {
    expect(resolveTheme().static).toBe(false);
    expect(resolveTheme({ motion: 'off' }).static).toBe(true);
    expect(resolveTheme({ systemReducedMotion: true }).static).toBe(true);
  });

  it('外观只在显式浅色或深色时偏离系统；无效主色回退默认预设', () => {
    expect(resolveTheme({ appearance: 'system', systemScheme: 'dark' }).mode).toBe('dark');
    expect(resolveTheme({ appearance: 'light', systemScheme: 'dark' }).mode).toBe('light');
    expect(resolveTheme({ accent: 'custom' }).accentSeed).toBe('#4169DC');
    expect(resolveTheme({ accent: '<script>' }).colors['accent.base']).toBe('#4169DC');
  });
});

describe('主题偏好输入与本地存储', () => {
  it('缺失、损坏、非法枚举与注入字符串一律回退受控值，不抛异常', () => {
    expect(normalizePreferences(null).value).toEqual(DEFAULT_PREFERENCES);
    expect(normalizePreferences('dark').value).toEqual(DEFAULT_PREFERENCES);
    expect(normalizePreferences([]).value).toEqual(DEFAULT_PREFERENCES);
    expect(normalizePreferences({ appearance: '<img src=x onerror=alert(1)>', accent: 'url(javascript:)', motion: 'all', profile: 'wide' }).value).toEqual(DEFAULT_PREFERENCES);
    // 非法自定义色不会让 accent 停留在 custom
    expect(normalizePreferences({ accent: 'custom', customAccent: '#12' })).toEqual({ value: DEFAULT_PREFERENCES, valid: false });
    expect(normalizePreferences({ accent: 'custom', customAccent: 'red; background:url(x)' }).value).toEqual(DEFAULT_PREFERENCES);
  });

  it('保留合法偏好，自定义色规范为大写，未知键被丢弃', () => {
    const { value, valid } = normalizePreferences({ appearance: 'dark', accent: 'custom', customAccent: '#1a2b3c', motion: 'off', pat: 'secret', profile: 'console' });
    expect(value).toEqual({ profile: 'console', appearance: 'dark', accent: 'custom', customAccent: '#1A2B3C', motion: 'off' });
    expect(valid).toBe(false);
    // 切回预设后保留最近一次合法自定义色，便于再次选择
    expect(normalizePreferences({ accent: 'rose', customAccent: '#1A2B3C' }).value.customAccent).toBe('#1A2B3C');
    expect(normalizePreferences({ appearance: 'dark', accent: 'mint' })).toEqual({ value: { ...DEFAULT_PREFERENCES, appearance: 'dark', accent: 'mint' }, valid: true });
    // 缺失的键取默认值，不算损坏
    expect(normalizePreferences({}).valid).toBe(true);
  });

  it('读取：缺失与损坏 JSON 回退默认，合法偏好恢复', () => {
    const storage = memory();
    expect(readPreferences(storage)).toEqual({ value: DEFAULT_PREFERENCES, corrupted: false });
    storage.setItem(THEME_STORAGE_KEY, '{not json');
    expect(readPreferences(storage)).toEqual({ value: DEFAULT_PREFERENCES, corrupted: true });
    storage.setItem(THEME_STORAGE_KEY, JSON.stringify({ appearance: 'dark', accent: 'mint' }));
    expect(readPreferences(storage).value).toMatchObject({ appearance: 'dark', accent: 'mint' });
    expect(readPreferences({ getItem() { throw new Error('SecurityError'); } }).value).toEqual(DEFAULT_PREFERENCES);
  });

  it('写入：只保存受控键；存储被拒绝或不可用时返回 false', () => {
    const storage = memory();
    expect(writePreferences({ appearance: 'dark', extra: 1 }, storage)).toBe(true);
    expect(JSON.parse(storage.dump.get(THEME_STORAGE_KEY))).toEqual({ ...DEFAULT_PREFERENCES, appearance: 'dark' });
    expect(writePreferences(DEFAULT_PREFERENCES, { setItem() { throw new Error('QuotaExceededError'); } })).toBe(false);
    expect(writePreferences(DEFAULT_PREFERENCES, null)).toBe(false);
  });
});

describe('CSS 变量与文档状态', () => {
  it('静态模式下交互时长归零，正常模式使用 Token 时长', () => {
    const motion = themeVariables(resolveTheme());
    expect(motion['--qb-duration-theme']).toBe('280ms');
    expect(motion['--qb-duration-page']).toBe('210ms');
    expect(motion['--qb-duration-fluid-color']).toBe('420ms');
    expect(motion['--qb-motion-scale']).toBe('1');
    expect(motion['--qb-ease-standard']).toBe('cubic-bezier(0.20, 0.70, 0.30, 1.00)');
    const still = themeVariables(resolveTheme({ motion: 'off' }));
    expect(Object.keys(still).filter(name => name.startsWith('--qb-duration-')).every(name => still[name] === '0ms')).toBe(true);
    expect(still['--qb-motion-scale']).toBe('0');
  });

  it('语义 Token 一一对应到 --qb-* 变量，流体不透明度按模式取值', () => {
    const vars = themeVariables(resolveTheme());
    const { colors, status } = resolveTheme();
    for (const [path, value] of Object.entries(colors)) expect(vars[`--qb-color-${path.replaceAll('.', '-')}`]).toBe(value);
    for (const kind of Object.keys(status)) expect(vars[`--qb-color-status-${kind}-text`]).toBe(status[kind].text);
    expect(vars['--qb-fluid-a-opacity']).toBe(String(tokens.motion.fluid.lightOpacity[0]));
    expect(themeVariables(resolveTheme({ appearance: 'dark' }))['--qb-fluid-b-opacity']).toBe(String(tokens.motion.fluid.darkOpacity[1]));
  });

  it('applyTheme 写入外观模式、动效状态、theme-color 与深色头像墨色', () => {
    const meta = document.createElement('meta');
    meta.name = 'theme-color';
    document.head.append(meta);
    const root = document.documentElement;
    try {
      applyTheme(root, resolveTheme({ appearance: 'dark' }), document.body);
      expect(root.dataset.qbTheme).toBe('dark');
      expect(root.dataset.qbMotion).toBe('on');
      expect(root.style.colorScheme).toBe('dark');
      expect(root.style.getPropertyValue('--qb-color-surface-workspace')).toBe('#1D2230');
      expect(root.style.getPropertyValue('--qb-color-status-danger-text')).toBeTruthy();
      expect(meta.getAttribute('content')).toBe('#161820');
      // Bot 头像墨色随外观取 INKS 的深色值；Bot 自身形状与配色不变
      expect(document.body.style.getPropertyValue('--bt-ink-black')).toBe('#FFFFFF');
      applyTheme(root, resolveTheme({ appearance: 'light', motion: 'off' }), document.body);
      expect(root.dataset.qbTheme).toBe('light');
      expect(root.dataset.qbMotion).toBe('off');
      expect(root.style.colorScheme).toBe('light');
      expect(root.style.getPropertyValue('--qb-duration-page')).toBe('0ms');
      expect(document.body.style.getPropertyValue('--bt-ink-black')).toBe('#000000');
    } finally { meta.remove(); }
  });
});

describe('主题状态源', () => {
  it('偏好改动即时重新解析并持久化；系统深浅变化只影响跟随系统的外观', () => {
    const storage = memory();
    const listeners = new Set();
    let dark = false;
    const window = { matchMedia: query => ({
      get matches() { return query.includes('color-scheme') ? dark : false; },
      addEventListener: (_type, listener) => listeners.add(listener),
      removeEventListener: listener => listeners.delete(listener),
    }) };
    const controller = createThemeController({ root: document.documentElement, storage, window });
    expect(controller.getSnapshot().mode).toBe('light');
    expect(controller.setPreference({ appearance: 'dark' })).toBe(true);
    expect(controller.getSnapshot()).toMatchObject({ mode: 'dark', saved: true, preferences: { appearance: 'dark' } });
    expect(JSON.parse(storage.dump.get(THEME_STORAGE_KEY)).appearance).toBe('dark');
    let notified = 0;
    controller.subscribe(() => { notified++; });
    // 手动选择了深色：系统切到深色不改变解析结果
    dark = true;
    for (const listener of [...listeners]) listener();
    expect(controller.getSnapshot().mode).toBe('dark');
    controller.setPreference({ appearance: 'system' });
    expect(controller.getSnapshot().mode).toBe('dark');
    expect(notified).toBeGreaterThanOrEqual(2);
    expect(controller.setPreference({ accent: 'custom', customAccent: '#123456' })).toBe(true);
    expect(controller.getSnapshot().preferences).toMatchObject({ accent: 'custom', customAccent: '#123456' });
    expect(document.documentElement.style.getPropertyValue('--qb-color-accent-base')).toBeTruthy();
  });

  it('存储被拒绝时本次运行仍使用临时选择，并如实报告未保存', () => {
    const controller = createThemeController({ root: document.documentElement, storage: { getItem: () => null, setItem() { throw new Error('SecurityError'); } }, window: undefined });
    expect(controller.setPreference({ accent: 'rose' })).toBe(false);
    expect(controller.getSnapshot()).toMatchObject({ saved: false, preferences: { accent: 'rose' } });
    expect(document.documentElement.style.getPropertyValue('--qb-color-accent-base')).toBe('#BE5077');
  });

  it('已保存的偏好在下次启动时恢复', () => {
    const storage = memory();
    writePreferences({ appearance: 'dark', accent: 'iris', motion: 'off' }, storage);
    const controller = createThemeController({ root: document.documentElement, storage, window: undefined });
    expect(controller.getSnapshot()).toMatchObject({ mode: 'dark', static: true, preferences: { accent: 'iris' } });
    expect(document.documentElement.dataset.qbTheme).toBe('dark');
  });
});
