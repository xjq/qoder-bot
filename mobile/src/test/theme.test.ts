// 跨端共享主题核心回归（Issue #108）：移动端与 Web 消费同一套 v0.2.0 解析算法与 Token 数值。
// 共享核心的零 JSON 导入属性/零平台依赖源码守卫见 web/src/test/theme-core.test.js。
import { createThemeResolver } from '../theme/core.js';
import {
  APPEARANCES, MOTIONS, DEFAULT_PREFERENCES, contrast, normalizePreferences, resolveTheme, tokens,
} from '../theme/resolver';
import docsTokens from '../../../docs/design-tokens.json';

describe('设计 Token 单一权威源', () => {
  test('移动端运行时副本与 docs/design-tokens.json 逐项一致（v0.2.0）', () => {
    expect(tokens).toEqual(docsTokens);
    expect(tokens.version).toBe('0.2.0');
  });

});

describe('Web 与 Mobile 解析结果完全一致', () => {
  const web = createThemeResolver(docsTokens);
  const inputs = [
    {},
    { appearance: 'light' },
    { appearance: 'dark' },
    { appearance: 'system', systemScheme: 'dark' },
    { appearance: 'system', systemScheme: 'light' },
    { appearance: 'light', motion: 'off' },
    { appearance: 'dark', motion: 'off' },
    { appearance: 'dark', systemReducedMotion: true },
    { appearance: 'system', systemScheme: 'dark', systemReducedMotion: true },
    { appearance: '<script>', motion: 'all', profile: 'wide' },
  ];
  test.each(inputs.map(input => [JSON.stringify(input), input] as const))('输入 %s 的语义色、状态色与投影逐键一致', (_label, input) => {
    expect(resolveTheme(input)).toEqual(web.resolveTheme(input));
  });

  test('浅/深模式 fallbacks 为空，静态模式由动效开关或系统减少动态效果决定', () => {
    for (const appearance of ['light', 'dark'] as const) {
      const theme = resolveTheme({ appearance });
      expect(theme.fallbacks).toEqual([]);
      expect(theme.mode).toBe(appearance);
    }
    expect(resolveTheme().static).toBe(false);
    expect(resolveTheme({ motion: 'off' }).static).toBe(true);
    expect(resolveTheme({ systemReducedMotion: true }).static).toBe(true);
  });
});

describe('v0.2.0 固定色板与对比度', () => {
  test('浅色与深色解析出预期的 QoderWork 暖中性与 Qoder 绿色值', () => {
    const light = resolveTheme({ appearance: 'light' });
    expect(light.colors['surface.canvas']).toBe('#FFFFFF');
    expect(light.colors['surface.workspace']).toBe('#FFFFFF');
    expect(light.colors['surface.sidebar']).toBe('#F9F9F9');
    expect(light.colors['chat.assistant.background']).toBe('#F4F4F2');
    expect(light.colors['chat.user.background']).toBe('#EFF3F2');
    expect(light.colors['chat.code.background']).toBe('#F5F5F4');
    expect(light.colors['chat.composer.border']).toBe('#CDEFD9');
    expect(light.colors['chat.composer.borderHover']).toBe('#B3E6C7');
    expect(light.colors['action.primary.background']).toBe('#080807');
    expect(light.colors['action.primary.foreground']).toBe('#FFFFFF');

    const dark = resolveTheme({ appearance: 'dark' });
    expect(dark.colors['surface.canvas']).toBe('#171716');
    expect(dark.colors['surface.workspace']).toBe('#171716');
    expect(dark.colors['surface.sidebar']).toBe('#121211');
    expect(dark.colors['chat.assistant.background']).toBe('#1F1F1C');
    expect(dark.colors['chat.user.background']).toBe('#22221F');
    expect(dark.colors['chat.code.background']).toBe('#22221F');
    expect(dark.colors['chat.composer.border']).toBe('#335942');
    expect(dark.colors['chat.composer.borderHover']).toBe('#407354');
    expect(dark.colors['action.primary.background']).toBe('#FFFFFF');
    expect(dark.colors['action.primary.foreground']).toBe('#080807');
  });

  test.each(['light', 'dark'] as const)('%s：正文/按钮 ≥4.5:1，焦点/控件边界 ≥3:1', appearance => {
    const { colors, status } = resolveTheme({ appearance });
    // Issue #140：助手气泡为非透明底色，须作为阅读表面通过全部对比度检查（移动端气泡 UI 另行启用）。
    const reading = ['surface.canvas', 'surface.workspace', 'surface.sidebar', 'surface.panel', 'state.selected', 'chat.code.background', 'chat.assistant.background'].map(name => colors[name]);
    for (const ink of ['text.primary', 'text.secondary', 'accent.ink', 'link.text']) {
      for (const surface of reading) expect(contrast(colors[ink], surface)).toBeGreaterThanOrEqual(4.5);
    }
    for (const pair of [['action.primary.background', 'action.primary.foreground'], ['chat.user.background', 'chat.user.foreground'], ['chat.assistant.background', 'chat.assistant.foreground'], ['chat.code.background', 'chat.code.foreground'], ['action.disabled.background', 'action.disabled.foreground']] as const) {
      const ratio = contrast(colors[pair[0]], colors[pair[1]]);
      expect(ratio).toBeGreaterThanOrEqual(pair[0] === 'action.disabled.background' ? 3 : 4.5);
    }
    for (const mark of ['focus.ring', 'border.control']) {
      for (const surface of ['panel', 'sidebar', 'workspace']) expect(contrast(colors[mark], colors[`surface.${surface}`])).toBeGreaterThanOrEqual(3);
    }
    for (const entry of Object.values(status)) {
      expect(contrast(entry.text, entry.background)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(entry.icon, entry.background)).toBeGreaterThanOrEqual(3);
    }
  });

  test('四级投影参数取 Token 浅/深透明度', () => {
    const light = resolveTheme({ appearance: 'light' });
    const dark = resolveTheme({ appearance: 'dark' });
    expect(light.elevation.raised).toEqual({ x: 0, y: 2, blur: 8, opacity: 0.06 });
    expect(dark.elevation.raised).toEqual({ x: 0, y: 2, blur: 8, opacity: 0.24 });
    expect(light.elevation.modal.opacity).toBe(0.16);
    expect(dark.elevation.modal.opacity).toBe(0.52);
  });
});

describe('受控偏好输入', () => {
  test('缺失、损坏与非法枚举安全回退默认，不抛异常', () => {
    expect(normalizePreferences(null).value).toEqual(DEFAULT_PREFERENCES);
    expect(normalizePreferences('dark').value).toEqual(DEFAULT_PREFERENCES);
    expect(normalizePreferences([]).value).toEqual(DEFAULT_PREFERENCES);
    expect(normalizePreferences({ appearance: '<img src=x>', motion: 'all', profile: 'wide' }).value).toEqual(DEFAULT_PREFERENCES);
  });

  test('保留合法偏好，丢弃未知键；枚举与默认值受控', () => {
    expect(normalizePreferences({ appearance: 'dark', motion: 'off', pat: 'secret' })).toEqual({
      value: { profile: 'console', appearance: 'dark', motion: 'off' }, valid: false,
    });
    expect(APPEARANCES).toEqual(['system', 'light', 'dark']);
    expect(MOTIONS).toEqual(['system', 'off']);
    expect(DEFAULT_PREFERENCES).toEqual({ profile: 'console', appearance: 'system', motion: 'system' });
  });
});