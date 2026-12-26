// 跨端共享主题纯核心回归（Issue #108）：core.js 抽离后 Web 既有 API 与行为零变更，
// 且任意平台注入同一份 Token 即得到完全一致的解析结果。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import docsTokens from '../../../docs/design-tokens.json' with { type: 'json' };
import {
  APPEARANCES, MOTIONS, DEFAULT_PREFERENCES, createThemeResolver, cssName, normalizePreferences,
} from '../theme/core.js';
import { contrast, ensure, mix, onColor, resolveTheme } from '../theme/resolver.js';
import { normalizePreferences as preferencesNormalize, DEFAULT_PREFERENCES as preferencesDefault } from '../theme/preferences.js';

describe('共享纯核心边界', () => {
  it('core.js 零 JSON 导入属性、零平台依赖（RN/Babel 可直接消费）', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/theme/core.js'), 'utf8');
    expect(source).not.toMatch(/^\s*import\s/m);
    expect(source).not.toMatch(/with\s*\{\s*type/);
    expect(source).not.toMatch(/\bdocument\b|\bwindow\b|react-native|node:/);
  });

  it('resolver.js 保持既有导出签名，preferences.js 复用核心受控收敛', () => {
    expect(preferencesNormalize).toBe(normalizePreferences);
    expect(preferencesDefault).toBe(DEFAULT_PREFERENCES);
    expect(APPEARANCES).toEqual(['system', 'light', 'dark']);
    expect(MOTIONS).toEqual(['system', 'off']);
    expect(cssName('color.chat.composer.borderHover')).toBe('--qb-color-chat-composer-border-hover');
  });
});

describe('createThemeResolver 与 Web resolver 输出逐键一致', () => {
  const core = createThemeResolver(docsTokens);
  const inputs = [
    {},
    { appearance: 'light' },
    { appearance: 'dark' },
    { appearance: 'system', systemScheme: 'dark' },
    { appearance: 'light', motion: 'off' },
    { appearance: 'dark', systemReducedMotion: true },
    { appearance: 'system', systemScheme: 'dark', motion: 'off', systemReducedMotion: true },
    { appearance: 'invalid', profile: 'unknown' },
  ];
  it.each(inputs.map(input => [JSON.stringify(input), input]))('%s', (_label, input) => {
    expect(core.resolveTheme(input)).toEqual(resolveTheme(input));
  });

  it('ensure/onColor 绑定注入 Token，与 resolver 导出行为一致', () => {
    expect(core.ensure('#E6E6E6', ['#FFFFFF'], 3, 'light')).toEqual(ensure('#E6E6E6', ['#FFFFFF'], 3, 'light'));
    expect(core.ensure('#292926', ['#1F1F1C'], 3, 'dark')).toEqual(ensure('#292926', ['#1F1F1C'], 3, 'dark'));
    expect(core.onColor('#080807')).toBe(onColor('#080807'));
    expect(core.onColor('#FFFFFF')).toBe(onColor('#FFFFFF'));
    expect(mix('#FFFFFF', '#000000', 0.1)).toBe('#E6E6E6');
    expect(contrast('#FFFFFF', '#000000')).toBeCloseTo(21, 5);
  });

  it('浅/深/静态模式 fallbacks 为空且对比度达标（与移动端共享同一算法）', () => {
    for (const appearance of ['light', 'dark']) {
      const theme = core.resolveTheme({ appearance });
      expect(theme.fallbacks).toEqual([]);
      expect(contrast(theme.colors['text.primary'], theme.colors['surface.workspace'])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(theme.colors['action.primary.background'], theme.colors['action.primary.foreground'])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(theme.colors['border.control'], theme.colors['surface.panel'])).toBeGreaterThanOrEqual(3);
    }
    expect(core.resolveTheme({ motion: 'off' }).static).toBe(true);
    expect(core.resolveTheme({ systemReducedMotion: true }).static).toBe(true);
  });
});