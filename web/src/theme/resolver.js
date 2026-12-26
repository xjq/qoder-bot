// QoderBot 主题解析器（固定 QoderWork 暖中性浅/深色板，跨平台设计系统 v0.2.0）。
// 纯函数：不访问 DOM、React、网络或存储。解析算法位于跨端共享纯核心 core.js；
// 本模块仅注入 design-tokens.json 同步副本（见 scripts/sync-assets.mjs），保持 web/Dockerfile 自包含。
import tokens from './design-tokens.json' with { type: 'json' };
import { createThemeResolver } from './core.js';

export { APPEARANCES, MOTIONS, parseColor, mix, luminance, contrast, cssName } from './core.js';

const resolver = createThemeResolver(tokens);

/** 解析一组主题输入；签名与共享核心一致。 */
export const resolveTheme = resolver.resolveTheme;
export const ensure = resolver.ensure;
export const onColor = resolver.onColor;