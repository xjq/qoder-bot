import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AVATAR_COLORS, AVATAR_SHAPES, avatarMarkup, normalizeAvatar } from '../avatar.js';
import { BotAvatar } from '../components/BotAvatar.jsx';
import { palette } from '../dsbot-ui/tokens.js';
import baseCss from '../dsbot-ui/base.css?inline';

describe('DS-Bot 视觉适配', () => {
  it('将原始浅色主题映射到页面背景、侧栏及气泡', () => {
    expect(palette.main).toBe('#fcfcfc');
    expect(palette.sidebar).toBe('#f7f7f7');
    expect(palette.bubble).toBe('#eeeeee');
    expect(palette.ink).toBe('#141414');
  });

  it('不执行云描述中的形状、颜色或图片字符串', () => {
    expect(normalizeAvatar({ shape: '<script>', color: 'url(https://bad.test)', image: 'bad' }))
      .toEqual({ shape: 'star', color: 'blue' });
    const markup = avatarMarkup({ shape: '<script>', color: 'red;bad' }, 'safe');
    expect(markup).toContain('<path');
    expect(markup).not.toMatch(/<script|https:|red;bad/);
  });

  it.each(AVATAR_SHAPES)('几何 %s 头像能以所有合法颜色绘制，裁剪与渐变只引用本页传入的 ID', shape => {
    // The two silhouettes built only from a body and a part behind it have nothing to crop.
    const cropped = !['wave', 'pebbles'].includes(shape);
    for (const color of AVATAR_COLORS) {
      const markup = avatarMarkup({ shape, color }, 'test');
      expect(markup).toContain('<path');
      expect(markup).not.toContain('undefined');
      expect(markup).not.toContain('%ID%');
      expect(markup).not.toContain('%MASK%');
      expect(markup).toContain('<ellipse');
      expect(markup).toContain('transform="rotate(10 ');
      expect(markup.includes('<clipPath id="test">')).toBe(cropped);
      expect(markup.includes('clip-path="url(#test)"')).toBe(cropped);
      expect(markup.includes('<linearGradient id="testg"')).toBe(color === 'aurora');
      expect(markup.includes('fill="url(#testg)"')).toBe(color === 'aurora');
    }
  });

  it('选择器配色映射仍依赖的原始颜色变量在页面可解析', () => {
    const style = document.createElement('style');
    style.textContent = baseCss;
    document.head.appendChild(style);
    render(<BotAvatar />);
    expect(getComputedStyle(document.body).getPropertyValue('--bt-ink-blue').trim()).toBe('#2563EB');
    style.remove();
  });

  it('头像保留原始外层结构，SVG能应用源样式的溢出规则', () => {
    const style = document.createElement('style');
    style.textContent = baseCss;
    document.head.appendChild(style);
    render(<BotAvatar />);
    const avatar = screen.getByRole('img', { name: 'Bot头像' });
    const svg = avatar.querySelector('svg') || avatar;
    expect(getComputedStyle(svg).overflow).toBe('visible');
    style.remove();
  });

  it('同页头像使用不同裁剪ID，默认头像可访问', () => {
    render(<><BotAvatar /><BotAvatar /></>);
    const avatars = screen.getAllByRole('img', { name: 'Bot头像' });
    expect(avatars).toHaveLength(2);
    const ids = avatars.map(svg => svg.querySelector('clipPath').id);
    expect(ids[0]).not.toBe(ids[1]);
    expect(avatars[0]).toHaveAttribute('data-shape', 'star');
  });
});
