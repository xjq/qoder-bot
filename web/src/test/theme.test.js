import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyTheme, themeVariables } from '../theme/css-vars.js';
import docsTokens from '../../../docs/design-tokens.json' with { type: 'json' };
import tokens from '../theme/design-tokens.json' with { type: 'json' };
import { DEFAULT_PREFERENCES, normalizePreferences, readPreferences, THEME_STORAGE_KEY, writePreferences } from '../theme/preferences.js';
import { contrast, cssName, ensure, mix, onColor, resolveTheme } from '../theme/resolver.js';
import { createThemeController } from '../theme/store.js';

const STEP = tokens.color.contrast.adjustStep;
const modes = ['light', 'dark'];
const memory = () => {
  const map = new Map();
  return { getItem: key => map.get(key) ?? null, setItem: (key, value) => { map.set(key, value); }, dump: map };
};
const firstPassingStep = (color, surface, ratio, neutral) => Array.from({ length: Math.round(1 / STEP) + 1 }, (_, index) => index).find(index => contrast(mix(color, neutral, index * STEP), surface) >= ratio);

describe('设计 Token 副本', () => {
  it('Web 运行时副本与 docs/design-tokens.json 完全一致', () => {
    expect(tokens).toEqual(docsTokens);
    expect(tokens.version).toBe('0.2.0');
  });
});

describe('基础色彩函数与对比度规则', () => {
  it('mix 在 sRGB 三通道线性混合，通道四舍五入（half-up）', () => {
    expect(mix('#FFFFFF', '#000000', 0.1)).toBe('#E6E6E6');
    expect(mix('#000000', '#FFFFFF', 0.25)).toBe('#404040');
    expect(mix('#8EE5A1', '#8EE5A1', 0.5)).toBe('#8EE5A1');
    expect(mix('#8EE5A1', '#FFFFFF', 0)).toBe('#8EE5A1');
    expect(() => mix('red', '#000000', 0.5)).toThrow(TypeError);
  });

  it('contrast 使用 WCAG 相对亮度', () => {
    expect(contrast('#FFFFFF', '#000000')).toBeCloseTo(21, 5);
    expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrast('#141414', '#FFFFFF')).toBeGreaterThan(18);
  });

  it('ensure 浅色向黑、深色向白按 5% 步进，取第一个达标的值；始终不足时退回中性前景并报告', () => {
    for (const [color, surface, mode, neutral] of [['#E6E6E6', '#FFFFFF', 'light', '#000000'], ['#292926', '#1F1F1C', 'dark', '#FFFFFF']]) {
      const result = ensure(color, [surface], 3, mode);
      const step = firstPassingStep(color, surface, 3, neutral);
      expect(step).toBeGreaterThan(0);
      expect(result).toEqual({ color: mix(color, neutral, step * STEP), adjusted: true, fallback: false });
      expect(contrast(result.color, surface)).toBeGreaterThanOrEqual(3);
      expect(contrast(mix(color, neutral, (step - 1) * STEP), surface)).toBeLessThan(3);
    }
    expect(ensure('#808080', ['#FFFFFF', '#000000'], 21, 'light')).toEqual({ color: '#000000', adjusted: true, fallback: true });
  });

  it('onColor 优先选择对比度达标的白色，否则黑色', () => {
    expect(onColor('#080807')).toBe('#FFFFFF');
    expect(onColor('#FFFFFF')).toBe('#000000');
    expect(onColor('#8EE5A1')).toBe('#000000');
  });
});

describe('QoderWork 固定浅/深色板（console）', () => {
  it('浅色与深色解析出预期的固定暖中性与 Qoder 绿色值，且无任何退回', () => {
    const light = resolveTheme({ appearance: 'light' });
    expect(light.fallbacks).toEqual([]);
    expect(light.colors['surface.workspace']).toBe('#FFFFFF');
    expect(light.colors['surface.sidebar']).toBe('#F9F9F9');
    expect(light.colors['chat.assistant.background']).toBe('#F4F4F2');
    expect(light.colors['chat.user.background']).toBe('#EFF3F2');
    expect(light.colors['chat.composer.border']).toBe('#CDEFD9');
    expect(light.colors['action.primary.background']).toBe('#080807');
    expect(light.colors['action.primary.foreground']).toBe('#FFFFFF');
    expect(light.colors['state.selected']).toBe('#EFEFEF');

    const dark = resolveTheme({ appearance: 'dark' });
    expect(dark.fallbacks).toEqual([]);
    expect(dark.colors['surface.workspace']).toBe('#171716');
    expect(dark.colors['surface.sidebar']).toBe('#121211');
    expect(dark.colors['chat.assistant.background']).toBe('#1F1F1C');
    expect(dark.colors['chat.user.background']).toBe('#22221F');
    expect(dark.colors['chat.composer.border']).toBe('#335942');
    expect(dark.colors['action.primary.background']).toBe('#FFFFFF');
    expect(dark.colors['action.primary.foreground']).toBe('#080807');
    expect(dark.colors['state.selected']).toBe('#292926');
  });

  it.each(modes)('%s：正文、链接与按钮文字 ≥4.5:1，控件边界与焦点环 ≥3:1', appearance => {
    const { colors, status } = resolveTheme({ appearance });
    // Issue #140：助手气泡为非透明底色，须作为阅读表面通过全部对比度检查。
    const reading = ['surface.canvas', 'surface.workspace', 'surface.sidebar', 'surface.panel', 'state.selected', 'chat.code.background', 'chat.assistant.background'].map(name => colors[name]);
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
    expect(contrast(colors['surface.workspace'], colors['chat.assistant.foreground'])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors['chat.assistant.background'], colors['chat.assistant.foreground'])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors['chat.user.background'], colors['chat.user.foreground'])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors['chat.code.background'], colors['chat.code.foreground'])).toBeGreaterThanOrEqual(4.5);
    for (const mark of ['focus.ring', 'border.control']) {
      for (const surface of ['panel', 'sidebar', 'workspace']) expect(contrast(colors[mark], colors[`surface.${surface}`]), `${mark} on ${surface}`).toBeGreaterThanOrEqual(3);
    }
    expect(contrast(colors['state.selectedText'], colors['state.selected'])).toBeGreaterThanOrEqual(4.5);
    for (const [kind, entry] of Object.entries(status)) {
      expect(contrast(entry.text, entry.background), `${kind} text`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(entry.text, colors['surface.panel']), `${kind} text on panel`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(entry.icon, entry.background), `${kind} icon`).toBeGreaterThanOrEqual(3);
      expect(contrast(entry.icon, colors['surface.sidebar']), `${kind} icon on sidebar`).toBeGreaterThanOrEqual(3);
    }
    expect(colors['overlay.scrim']).toBe(`rgba(0,0,0,${tokens.color.derive.scrimOpacity[appearance]})`);
  });

  it('静态模式由动效开关或系统减少动态效果决定', () => {
    expect(resolveTheme().static).toBe(false);
    expect(resolveTheme({ motion: 'off' }).static).toBe(true);
    expect(resolveTheme({ systemReducedMotion: true }).static).toBe(true);
  });

  it('外观只在显式浅色或深色时偏离系统', () => {
    expect(resolveTheme({ appearance: 'system', systemScheme: 'dark' }).mode).toBe('dark');
    expect(resolveTheme({ appearance: 'light', systemScheme: 'dark' }).mode).toBe('light');
    expect(resolveTheme({ appearance: '<script>', systemScheme: 'light' }).mode).toBe('light');
  });
});

describe('主题偏好输入与本地存储', () => {
  it('缺失、损坏、非法枚举与注入字符串一律回退受控值，不抛异常', () => {
    expect(normalizePreferences(null).value).toEqual(DEFAULT_PREFERENCES);
    expect(normalizePreferences('dark').value).toEqual(DEFAULT_PREFERENCES);
    expect(normalizePreferences([]).value).toEqual(DEFAULT_PREFERENCES);
    expect(normalizePreferences({ appearance: '<img src=x onerror=alert(1)>', motion: 'all', profile: 'wide' }).value).toEqual(DEFAULT_PREFERENCES);
  });

  it('保留合法外观与动效偏好，丢弃旧版主色键与未知键', () => {
    const { value, valid } = normalizePreferences({ appearance: 'dark', accent: 'rose', customAccent: '#1a2b3c', motion: 'off', pat: 'secret', profile: 'console' });
    expect(value).toEqual({ profile: 'console', appearance: 'dark', motion: 'off' });
    expect(valid).toBe(false);
    expect(normalizePreferences({ appearance: 'dark', motion: 'off' })).toEqual({ value: { profile: 'console', appearance: 'dark', motion: 'off' }, valid: true });
    expect(normalizePreferences({}).valid).toBe(true);
  });

  it('读取：缺失与损坏 JSON 回退默认，合法偏好恢复', () => {
    const storage = memory();
    expect(readPreferences(storage)).toEqual({ value: DEFAULT_PREFERENCES, corrupted: false });
    storage.setItem(THEME_STORAGE_KEY, '{not json');
    expect(readPreferences(storage)).toEqual({ value: DEFAULT_PREFERENCES, corrupted: true });
    storage.setItem(THEME_STORAGE_KEY, JSON.stringify({ appearance: 'dark', motion: 'off' }));
    expect(readPreferences(storage)).toEqual({ value: { profile: 'console', appearance: 'dark', motion: 'off' }, corrupted: false });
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
  it('静态模式下交互时长归零，正常模式使用 Token 时长且不包含流体变量', () => {
    const motion = themeVariables(resolveTheme());
    expect(motion['--qb-duration-theme']).toBe('280ms');
    expect(motion['--qb-duration-page']).toBe('210ms');
    expect(motion['--qb-duration-fluid-color']).toBeUndefined();
    expect(motion['--qb-fluid-a-opacity']).toBeUndefined();
    expect(motion['--qb-fluid-b-opacity']).toBeUndefined();
    expect(motion['--qb-shadow-composer']).toBeTruthy();
    expect(motion['--qb-motion-scale']).toBe('1');
    expect(motion['--qb-ease-standard']).toBe('cubic-bezier(0.20, 0.70, 0.30, 1.00)');
    const still = themeVariables(resolveTheme({ motion: 'off' }));
    expect(Object.keys(still).filter(name => name.startsWith('--qb-duration-')).every(name => still[name] === '0ms')).toBe(true);
    expect(still['--qb-motion-scale']).toBe('0');
  });

  it('语义 Token 一一对应到 kebab-case 的 --qb-* 变量，且 styles.css 引用的每个变量均已定义', () => {
    const theme = resolveTheme();
    const vars = themeVariables(theme);
    for (const [path, value] of Object.entries(theme.colors)) expect(vars[cssName(`color.${path}`)]).toBe(value);
    for (const kind of Object.keys(theme.status)) expect(vars[`--qb-color-status-${kind}-text`]).toBe(theme.status[kind].text);
    expect(vars['--qb-color-chat-composer-border-hover']).toBe('#B3E6C7');
    expect(vars['--qb-color-state-selected-text']).toBe('#141414');
    expect(vars['--qb-color-action-primary-hover-foreground']).toBe('#FFFFFF');
    const css = readFileSync(resolve(process.cwd(), 'src/styles.css'), 'utf8');
    const refs = [...new Set([...css.matchAll(/var\((--qb-[a-z0-9-]+)\)/g)].map(match => match[1]))];
    for (const name of refs) expect(vars[name], `missing CSS variable ${name}`).toBeTruthy();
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
      expect(root.style.getPropertyValue('--qb-color-surface-workspace')).toBe('#171716');
      expect(root.style.getPropertyValue('--qb-color-chat-assistant-background')).toBe('#1F1F1C');
      expect(root.style.getPropertyValue('--qb-color-status-danger-text')).toBeTruthy();
      expect(meta.getAttribute('content')).toBe('#171716');
      expect(document.body.style.getPropertyValue('--bt-ink-black')).toBe('#FFFFFF');
      applyTheme(root, resolveTheme({ appearance: 'light', motion: 'off' }), document.body);
      expect(root.dataset.qbTheme).toBe('light');
      expect(root.dataset.qbMotion).toBe('off');
      expect(root.style.colorScheme).toBe('light');
      expect(root.style.getPropertyValue('--qb-color-surface-workspace')).toBe('#FFFFFF');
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
    dark = true;
    for (const listener of [...listeners]) listener();
    expect(controller.getSnapshot().mode).toBe('dark');
    controller.setPreference({ appearance: 'system' });
    expect(controller.getSnapshot().mode).toBe('dark');
    expect(notified).toBeGreaterThanOrEqual(2);
  });

  it('存储被拒绝时本次运行仍使用临时选择，并如实报告未保存', () => {
    const controller = createThemeController({ root: document.documentElement, storage: { getItem: () => null, setItem() { throw new Error('SecurityError'); } }, window: undefined });
    expect(controller.setPreference({ appearance: 'dark' })).toBe(false);
    expect(controller.getSnapshot()).toMatchObject({ saved: false, mode: 'dark', preferences: { appearance: 'dark' } });
    expect(document.documentElement.style.getPropertyValue('--qb-color-surface-workspace')).toBe('#171716');
  });

  it('已保存的偏好在下次启动时恢复', () => {
    const storage = memory();
    writePreferences({ appearance: 'dark', motion: 'off' }, storage);
    const controller = createThemeController({ root: document.documentElement, storage, window: undefined });
    expect(controller.getSnapshot()).toMatchObject({ mode: 'dark', static: true, preferences: { appearance: 'dark', motion: 'off' } });
    expect(document.documentElement.dataset.qbTheme).toBe('dark');
  });
});
