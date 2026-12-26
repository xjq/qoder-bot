// 移动端主题解析入口（跨平台设计系统 v0.2.0）。
// 与 Web/桌面消费同一套共享纯核心算法（web/src/theme/core.js）与同一份 Token 数值
// （docs/design-tokens.json 经 scripts/sync-assets.mjs 同步到本目录，防漂移由 CI 校验）。
import {
  APPEARANCES, MOTIONS, DEFAULT_PREFERENCES, createThemeResolver, normalizePreferences,
  parseColor, mix, luminance, contrast, cssName,
} from './core.js';
import tokens from './design-tokens.json';

const resolver = createThemeResolver(tokens);

export const resolveTheme = resolver.resolveTheme;
export const ensure = resolver.ensure;
export const onColor = resolver.onColor;

export { APPEARANCES, MOTIONS, DEFAULT_PREFERENCES, normalizePreferences, tokens, parseColor, mix, luminance, contrast, cssName };
export type {
  Appearance, Motion, ThemePreferences, ThemeInput, ResolvedTheme, StatusEntry, ElevationEntry,
  StatusKind, ElevationLevel, EnsureResult, ThemeResolver,
} from './core.js';