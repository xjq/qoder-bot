import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import baseCss from '../dsbot-ui/base.css?raw';
import frameCss from '../dsbot-ui/frame.css?raw';
import stylesCss from '../styles.css?raw';
import sourceManifest from '../../visual/source.json';
import charactersJs from '../dsbot-ui/characters.js?raw';
import inksJs from '../dsbot-ui/inks.js?raw';
import iconsJsx from '../dsbot-ui/icons.jsx?raw';
import tokensJs from '../dsbot-ui/tokens.js?raw';
import chatCss from '../dsbot-ui/chat.css?raw';
import notices from '../../THIRD_PARTY_NOTICES.txt?raw';
import dsbotLicense from '../../licenses/DS-Bot-Apache-2.0.txt?raw';
import reactLicense from '../../licenses/React-MIT.txt?raw';

// U161：断言产品层实际生效的运行变量与规则，而不是测试常量；
// 冻结移植文件与 source.json 输出哈希保持一致（不依赖本机 DS-Bot 仓库）。
const rawOutputs = {
  'src/dsbot-ui/characters.js': charactersJs,
  'src/dsbot-ui/inks.js': inksJs,
  'src/dsbot-ui/icons.jsx': iconsJsx,
  'src/dsbot-ui/base.css': baseCss,
  'src/dsbot-ui/chat.css': chatCss,
  'src/dsbot-ui/frame.css': frameCss,
  'src/dsbot-ui/tokens.js': tokensJs,
  'THIRD_PARTY_NOTICES.txt': notices,
  'licenses/DS-Bot-Apache-2.0.txt': dsbotLicense,
  'licenses/React-MIT.txt': reactLicense,
};
const norm = text => text.replace(/\s+/g, ' ');
const injected = [];
const inject = css => {
  const style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);
  injected.push(style);
  return style;
};
afterEach(() => {
  while (injected.length) injected.pop().remove();
});
const bodyVar = name => getComputedStyle(document.body).getPropertyValue(name).trim();

const srgb = hex => {
  const value = hex.replace('#', '');
  return [0, 2, 4].map(i => parseInt(value.slice(i, i + 2), 16) / 255);
};
const luminance = hex => {
  const [r, g, b] = srgb(hex).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const mixHex = (a, b, weightA) => {
  const [ca, cb] = [srgb(a), srgb(b)];
  return '#' + ca.map((c, i) => Math.round((c * weightA + cb[i] * (1 - weightA)) * 255).toString(16).padStart(2, '0').toUpperCase()).join('');
};

describe('U161 产品层薄荷绿主题', () => {
  it('产品样式级联后 body 生效薄荷绿语义 Token', () => {
    inject(stylesCss);
    expect(bodyVar('--bt-accent')).toBe('#8EE5A1');
    expect(bodyVar('--bt-accent-ink')).toBe('#141414');
    expect(bodyVar('--bt-accent-hover')).toBe('#73CD94');
    expect(bodyVar('--bt-accent-bg')).toBe('#F1FAF3');
    expect(bodyVar('--bt-accent-border')).toBe('#CDEFD9');
    // jsdom 不解析 color-mix 计算值；断言产品层实际声明，派生结果由对比度用例数值锁定。
    expect(norm(stylesCss)).toMatch(/--bt-accent-text: color-mix\(in srgb, var\(--bt-accent\) 40%, var\(--bt-ink\)\);/);
  });

  it('冻结 base.css 的原始 accent 保持不变，覆盖只发生在产品层', () => {
    inject(baseCss);
    expect(bodyVar('--bt-accent')).toBe('#4d6bfe');
    expect(baseCss).not.toContain('#8EE5A1');
  });

  it('主按钮与打断按钮前景使用 accent-ink，不再白字压薄荷绿', () => {
    const css = norm(stylesCss);
    expect(css).toMatch(/\.qb-primary {[^}]*color: var\(--bt-accent-ink\)/);
    expect(css).toMatch(/\.qb-stop {[^}]*color: var\(--bt-accent-ink\)/);
    expect(css).not.toMatch(/\.qb-primary {[^}]*color: #fff/i);
    expect(css).not.toMatch(/\.qb-stop {[^}]*color: #fff/i);
  });

  it('accent 填充与派生深色文字满足验收对比度', () => {
    inject(stylesCss);
    const accent = bodyVar('--bt-accent');
    const ink = bodyVar('--bt-accent-ink');
    const text = mixHex(accent, ink, 0.4);
    expect(contrast(ink, accent)).toBeGreaterThanOrEqual(4.5);
    expect(contrast('#FFFFFF', accent)).toBeLessThan(4.5);
    for (const surface of ['#FFFFFF', '#FCFCFC', '#F1FAF3', '#F7F7F7']) {
      expect(contrast(text, surface)).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(text, '#FFFFFF')).toBeGreaterThanOrEqual(3);
  });

  it('宽屏侧栏 256px 且会话与输入区共用 800px 阅读宽度', () => {
    const css = norm(stylesCss);
    expect(css).toMatch(/@media \(min-width: 769px\) { \.dsb-frame { grid-template-columns: 256px minmax\(0, 1fr\); } }/);
    expect(css).toMatch(/\.dsb-main { --dsh-chat-content-width: min\(800px, 100%\); }/);
    expect(css).toMatch(/\.dsb-column { max-width: min\(800px, 100%\); }/);
    expect(css).toMatch(/\.dsb-composer-wrap { max-width: min\(800px, 100%\); }/);
  });

  it('既有 768px／700px 响应式边界与 reduced-motion 降级保留', () => {
    expect(norm(frameCss)).toMatch(/@media \(max-width:\s*768px\)/);
    expect(norm(stylesCss)).toMatch(/@media \(max-width: 700px\)/);
    expect(norm(stylesCss)).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
    expect(norm(frameCss)).toMatch(/\.dsb-frame\[data-rail\]\s*{\s*grid-template-columns:\s*56px minmax\(0,\s*1fr\)/);
  });

  it('气泡 12px 圆角与 4px 节奏留白，助手气泡用浅绿层级', () => {
    const css = norm(stylesCss);
    expect(css).toMatch(/\.bt-bubble, \.bt-ububble { border-radius: 12px; padding: 8px 12px; }/);
    expect(css).toMatch(/\.bt-bubble { background: var\(--bt-accent-bg\); }/);
    expect(norm(chatCss)).toMatch(/border-start-start-radius:\s*6px/);
  });

  it('输入卡为实底细边框卡片，多行同 12px，焦点态用深薄荷且过渡不超过 200ms', () => {
    const css = norm(stylesCss);
    expect(css).toMatch(/\[data-composer-card\] {[^}]*border-radius: 12px !important/);
    expect(css).toMatch(/\[data-composer-card\] {[^}]*background: var\(--bt-card\) !important/);
    expect(css).toMatch(/\[data-composer-card\] {[^}]*backdrop-filter: none !important/);
    expect(css).toMatch(/\[data-composer-card\] {[^}]*border: 1px solid var\(--bt-line-2\) !important/);
    expect(css).toMatch(/\[data-composer-card\]:focus-within { border-color: var\(--bt-accent-text\) !important; }/);
    expect(css).toMatch(/\.dsb-composer\[data-multiline\] { border-radius: 12px !important; }/);
    expect(css).toMatch(/\[data-composer-card\] {[^}]*transition: border-color \.18s ease, background-color \.18s ease, border-radius \.18s ease !important/);
  });

  it('选中会话入口用浅绿底与浅绿边，焦点描边与链接用深薄荷', () => {
    const css = norm(stylesCss);
    expect(css).toMatch(/\.bt-row\[aria-current=page\] { background: var\(--bt-accent-bg\); box-shadow: inset 0 0 0 1px var\(--bt-accent-border\); }/);
    expect(css).toMatch(/\.bt-row:focus-visible { outline-color: var\(--bt-accent-text\); }/);
    expect(css).toMatch(/\.md_markdown a { color: var\(--bt-accent-text\); }/);
    expect(css).toMatch(/button:focus-visible { outline: 2px solid var\(--bt-accent-text\); outline-offset: 3px; }/);
    expect(norm(baseCss)).toMatch(/\.bt-row\[aria-current=page\] \.bt-row-name\s*{\s*font-weight:\s*500/);
  });

  it('移植文件与许可产物哈希同 source.json 输出记录逐一一致', () => {
    const entries = Object.entries(sourceManifest.outputs);
    expect(entries.length).toBeGreaterThanOrEqual(10);
    for (const [file, hash] of entries) {
      const raw = rawOutputs[file];
      expect(raw, file).toBeDefined();
      const actual = createHash('sha256').update(raw, 'utf8').digest('hex');
      expect(actual, file).toBe(hash);
    }
  });
});