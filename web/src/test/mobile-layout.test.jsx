import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import appCss from '../styles.css?inline';

// Issue #152：移动端显示比例。jsdom 不做布局计算，这里把样式源解析成规则表，按媒体查询是否命中与来源顺序计算
// 某视口下某选择器的最终声明值，直接验证层叠结果（而非只匹配字面量）。styles.css?inline 会连同它 @import 的
// 冻结 dsbot-ui/*.css 一并内联，因此这里算出的就是页面实际生效的层叠（冻结规则在前，同优先级时被 styles.css 覆盖）。
const source = appCss.replace(/\/\*[\s\S]*?\*\//g, '');

function parseRules(css) {
  const rules = [];
  let index = 0;
  const skipSpace = () => { while (/\s/.test(css[index] ?? '')) index++; };
  const readUntil = character => { const end = css.indexOf(character, index); const text = css.slice(index, end); index = end; return text; };
  const readBlock = () => {
    index++; // {
    let depth = 1; const start = index;
    while (depth) { const current = css[index++]; if (current === '{') depth++; else if (current === '}') depth--; }
    return css.slice(start, index - 1);
  };
  while (index < css.length) {
    skipSpace();
    if (index >= css.length) break;
    if (css.startsWith('@import', index)) { readUntil(';'); index++; continue; }
    if (css.startsWith('@keyframes', index)) { readUntil('{'); readBlock(); continue; }
    if (css.startsWith('@media', index)) {
      const media = readUntil('{').trim();
      rules.push(...parseRules(readBlock()).map(rule => ({ ...rule, media })));
      continue;
    }
    const selector = readUntil('{').trim();
    const body = readBlock();
    rules.push({ selector, body, media: null });
  }
  return rules;
}

const rules = parseRules(source);

// 视口环境：宽度、是否粗指针（触屏）、是否要求减少动效。
const mediaMatches = (media, env) => media.replace(/\s+/g, ' ').slice(6).split(' and ').every(part => {
  const [feature, value] = part.trim().slice(1, -1).split(':').map(side => side.trim());
  if (feature === 'max-width') return env.width <= Number(value.replace('px', ''));
  if (feature === 'pointer') return env.coarse === (value === 'coarse');
  if (feature === 'prefers-reduced-motion') return env.reducedMotion === (value === 'reduce');
  throw new Error(`测试未覆盖的媒体特性 ${feature}`);
});
const touch = width => ({ width, coarse: true, reducedMotion: false });
const fine = width => ({ width, coarse: false, reducedMotion: false });
const desktopEnv = { width: 1280, coarse: false, reducedMotion: false };
const declarations = body => Object.fromEntries(body.split(';').map(part => part.trim()).filter(Boolean).map(part => {
  const colon = part.indexOf(':');
  return [part.slice(0, colon).trim(), part.slice(colon + 1).trim()];
}));

/** 该环境下某选择器（整条选择器列表中的一项）的最终声明：按来源顺序合并所有命中规则，后写的同名胜出。 */
const resolveRule = (selector, env) => {
  const hits = rules.filter(rule => rule.selector.split(',').map(part => part.trim()).includes(selector) && (!rule.media || mediaMatches(rule.media, env)));
  return hits.length ? Object.assign({}, ...hits.map(rule => declarations(rule.body))) : undefined;
};
const lastValue = (selector, property, env) => resolveRule(selector, env)?.[property];

const gridSelectors = ['.dsb-frame', '.dsb-frame[data-rail]', '.dsb-frame[data-props-open]', '.dsb-frame[data-rail][data-props-open]'];
const mobileWidths = [320, 375, 390, 430, 768];

describe('Issue #152 窄屏网格恢复单列满宽', () => {
  it.each(mobileWidths)('%spx 视口下四类框架状态都是单列，主区域不再被塞进 228px / 56px 的固定首列', width => {
    for (const selector of gridSelectors) {
      expect(lastValue(selector, 'grid-template-columns', touch(width)), selector).toBe('minmax(0, 1fr)');
      expect(lastValue(selector, 'transition', touch(width)), selector).toBe('none');
    }
  });

  it('侧栏抽屉与属性浮层脱离网格，不再被声明为网格的固定列', () => {
    const env = touch(390);
    // 抽屉由冻结 frame.css 设为 position:fixed，脱离网格流，不占任何一列。
    expect(lastValue('.dsb-side', 'position', env)).toBe('fixed');
    expect(lastValue('.dsb-side', 'position', desktopEnv)).toBe('relative');
    expect(lastValue('.qb-props', 'position', env)).toBe('fixed');
    expect(lastValue('.qb-props', 'width', env)).toBe('min(320px, 88vw)');
  });

  it('≤1024px 的防御性网格回退与断点顺序正确：1024px 段先于 768px 段书写', () => {
    const tablet = touch(900);
    expect(lastValue('.dsb-frame', 'grid-template-columns', tablet)).toBe('228px minmax(0, 1fr)');
    expect(lastValue('.dsb-frame[data-props-open]', 'grid-template-columns', tablet)).toBe('228px minmax(0, 1fr)');
    expect(lastValue('.dsb-frame[data-rail][data-props-open]', 'grid-template-columns', tablet)).toBe('56px minmax(0, 1fr)');
    // 769–1024px 之间最接近窄屏断点处，仍是双栏而非单列。
    expect(lastValue('.dsb-frame[data-props-open]', 'grid-template-columns', touch(769))).toBe('228px minmax(0, 1fr)');
    const wide1024 = mediaIndex('@media (max-width: 1024px)');
    const narrow = mediaIndex('@media (max-width: 768px)');
    expect(wide1024).toBeGreaterThan(-1);
    expect(wide1024).toBeLessThan(narrow);
  });

  it('宽屏桌面布局零变化：1280px 仍是 228 / 56 / 320 三种栏宽', () => {
    expect(lastValue('.dsb-frame', 'grid-template-columns', desktopEnv)).toBe('228px minmax(0, 1fr)');
    expect(lastValue('.dsb-frame[data-rail]', 'grid-template-columns', desktopEnv)).toBe('56px minmax(0, 1fr)');
    expect(lastValue('.dsb-frame[data-props-open]', 'grid-template-columns', desktopEnv)).toBe('228px minmax(0, 1fr) 320px');
    expect(lastValue('.dsb-frame[data-rail][data-props-open]', 'grid-template-columns', desktopEnv)).toBe('56px minmax(0, 1fr) 320px');
    expect(lastValue('.dsb-frame', 'width', desktopEnv)).toBe('100%');
    expect(lastValue('.dsb-frame', 'max-width', desktopEnv)).toBe('100%');
  });

  it('减少动效与静态模式规则排在 768px 段之后，窄屏下仍能压掉抽屉过渡时长', () => {
    const narrow = mediaIndex('@media (max-width: 768px)');
    const coarse = mediaIndex('@media (max-width: 768px) and (pointer: coarse)');
    const reduced = mediaIndex('@media (prefers-reduced-motion: reduce)');
    const reducedRule = rules.find(rule => rule.media === '@media (prefers-reduced-motion: reduce)' && rule.selector === '*, *::before, *::after');
    expect(coarse).toBeGreaterThan(narrow);
    expect(reduced).toBeGreaterThan(coarse);
    expect(reducedRule.body).toContain('transition-duration: 0s !important');
    expect(source.indexOf('[data-qb-motion="off"] *')).toBeGreaterThan(reduced);
    expect(lastValue('.dsb-side', 'transition', touch(390))).toContain('transform var(--qb-duration-layout) var(--qb-ease-standard)');
  });
});

function mediaIndex(media) {
  return rules.find(rule => rule.media === media) ? source.indexOf(media) : -1;
}

describe('Issue #152 安全区（刘海屏 / Home 指示条）', () => {
  const env = touch(430);

  it('viewport 开启 viewport-fit=cover 且不禁用用户缩放', () => {
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
    const viewport = html.match(/<meta name="viewport" content="([^"]*)"/)?.[1];
    expect(viewport).toContain('width=device-width');
    expect(viewport).toContain('initial-scale=1.0');
    expect(viewport).toContain('viewport-fit=cover');
    expect(viewport).not.toMatch(/user-scalable\s*=\s*no/i);
    expect(viewport).not.toMatch(/maximum-scale/i);
  });

  it('顶部按钮、胶囊、提示条与对话头都计入左右及顶部安全区', () => {
    expect(lastValue('.dsb-mobile-menu', 'top', env)).toBe('calc(9px + env(safe-area-inset-top, 0px))');
    expect(lastValue('.dsb-mobile-menu', 'left', env)).toBe('calc(12px + env(safe-area-inset-left, 0px))');
    expect(lastValue('.qb-chat-head', 'padding', env)).toBe('calc(10px + env(safe-area-inset-top, 0px)) calc(56px + env(safe-area-inset-right, 0px)) 0 calc(56px + env(safe-area-inset-left, 0px))');
    expect(lastValue('.qb-chat-stale', 'padding-inline', env)).toBe('calc(56px + env(safe-area-inset-left, 0px)) calc(16px + env(safe-area-inset-right, 0px))');
  });

  it('抽屉、弹窗遮罩、弹窗与属性面板计入底部及左右安全区', () => {
    expect(lastValue('.dsb-side', 'padding-bottom', env)).toBe('calc(8px + env(safe-area-inset-bottom, 0px))');
    expect(lastValue('.dsb-frame[data-rail] .dsb-side', 'padding-bottom', env)).toBe('calc(8px + env(safe-area-inset-bottom, 0px))');
    expect(lastValue('.qb-overlay', 'padding', env)).toBe('calc(12px + env(safe-area-inset-top, 0px)) calc(12px + env(safe-area-inset-right, 0px)) calc(12px + env(safe-area-inset-bottom, 0px)) calc(12px + env(safe-area-inset-left, 0px))');
    expect(lastValue('.qb-dialog', 'max-height', env)).toBe('calc(100dvh - 24px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px))');
    expect(lastValue('.qb-props-top', 'padding', env)).toBe('calc(8px + env(safe-area-inset-top, 0px)) calc(10px + var(--dsb-buttons-w, 0px) + env(safe-area-inset-right, 0px)) 8px calc(16px + env(safe-area-inset-left, 0px))');
    expect(lastValue('.qb-props-scroll', 'padding', env)).toBe('4px calc(16px + env(safe-area-inset-right, 0px)) calc(24px + env(safe-area-inset-bottom, 0px)) 16px');
  });

  it('抽屉投影只在拉开时显示，收起后不在聊天区左缘留下灰带', () => {
    expect(lastValue('.dsb-side', 'box-shadow', env)).toBe('none');
    expect(lastValue('.dsb-frame[data-rail] .dsb-side', 'box-shadow', env)).toBe('none');
    expect(lastValue('.dsb-frame[data-drawer-open] .dsb-side', 'box-shadow', env)).toBe('var(--qb-shadow-modal)');
    // 宽屏侧栏是常驻网格列，不使用抽屉投影。
    expect(lastValue('.dsb-frame[data-drawer-open] .dsb-side', 'box-shadow', desktopEnv)).toBeUndefined();
  });

  it('非触屏窄屏下侧栏按钮回到 32px 方案的对齐位置', () => {
    expect(lastValue('.dsb-mobile-menu', 'top', fine(390))).toBe('calc(10px + env(safe-area-inset-top, 0px))');
    expect(lastValue('.dsb-mobile-menu', 'top', env)).toBe('calc(9px + env(safe-area-inset-top, 0px))');
  });
});

describe('Issue #152 触屏输入控件不小于 16px，避免 iOS 聚焦时自动放大', () => {
  const baseFontSize = { '.bt-input': '13px', '.qb-group-name input': '14px', '.qb-bot-name': 'inherit' };

  it.each(['.bt-input', '.qb-group-name input', '.qb-bot-name'])('%s 在触屏窄屏下字号为 16px', selector => {
    expect(lastValue(selector, 'font-size', touch(390))).toBe('16px');
    // 触屏断点之外沿用全局字号，桌面排版不变。
    expect(lastValue(selector, 'font-size', touch(1024))).toBe(baseFontSize[selector]);
    expect(lastValue(selector, 'font-size', fine(390))).toBe(baseFontSize[selector]);
  });

  it('行内重命名框不再用固定高度裁切放大后的文字', () => {
    expect(lastValue('.qb-bot-name', 'height', touch(390))).toBe('auto');
    expect(lastValue('.qb-bot-name', 'min-height', touch(390))).toBe('24px');
    expect(lastValue('.qb-bot-name', 'height', desktopEnv)).toBe('20px');
  });
});

describe('Issue #152 窄屏内容比例', () => {
  const env = touch(320);

  it('图片附件最宽 240px 且不超出气泡，保持原比例', () => {
    const image = resolveRule('.qb-msg-image', env);
    expect(image['max-width']).toBe('min(240px, 100%)');
    expect(image['max-height']).toBe('240px');
    expect(image.width).toBe('auto');
    expect(image.height).toBe('auto');
  });

  it('气泡、跨 Bot 中继条与气泡内中继内容同为 88%，左右边距对称', () => {
    expect(lastValue('.bt-bubble', 'max-width', env)).toBe('88%');
    expect(lastValue('.bt-ububble', 'max-width', env)).toBe('88%');
    expect(lastValue('.qb-relay-strip', 'max-width', env)).toBe('88%');
    expect(lastValue('.qb-relay-in-bubble', 'max-width', env)).toBe('88%');
    const scroll = resolveRule('.dsb-chat .dsb-scroll', env);
    expect(scroll['margin-right']).toBe('0');
    expect(scroll['padding-inline']).toBe('calc(16px + env(safe-area-inset-left, 0px)) calc(16px + env(safe-area-inset-right, 0px))');
    expect(lastValue('.bt-bubble', 'max-width', desktopEnv)).toBe('calc(var(--bt-msg-w) * 100%)');
    expect(lastValue('.qb-relay-strip', 'max-width', desktopEnv)).toBe('calc(var(--bt-msg-w) * 100%)');
  });

  it('空态形象取设计 Token 的移动端尺寸', () => {
    const tokens = JSON.parse(readFileSync(resolve(process.cwd(), '../docs/design-tokens.json'), 'utf8'));
    const mobile = tokens.size.workspaceMascot.mobile;
    expect(mobile).toBe(88);
    expect(lastValue('.qb-mascot', 'width', env)).toBe(`${mobile}px`);
    expect(lastValue('.qb-mascot', 'height', env)).toBe(`${mobile}px`);
    expect(lastValue('.qb-mascot', 'width', desktopEnv)).toBe(`${tokens.size.workspaceMascot.desktop}px`);
  });
});
