import { useState } from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AVATAR_COLORS, AVATAR_SHAPES, DEFAULT_AVATAR, avatarColorCss, avatarMarkup, avatarRingMarkup } from '../avatar.js';
import { GEOMETRIC_SHAPES } from '../bot-avatars.js';
import { AvatarPicker } from '../components/AvatarPicker.jsx';
import { BotAvatar } from '../components/BotAvatar.jsx';
import { resetMockState } from '../mocks/handlers.js';
import { server } from './mock-server.js';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => resetMockState());
afterEach(() => { server.resetHandlers(); cleanup(); });
afterAll(() => server.close());

function AvatarConsumer({ initial, onChange }) {
  const [avatar, setAvatar] = useState(initial);
  return <><AvatarPicker value={avatar} onChange={next => { setAvatar(next); onChange(next); }} /><BotAvatar avatar={avatar} label="选择的头像" /></>;
}

function expectSelection(shape, color) {
  expect(screen.getByRole('button', { name: `头像形状 ${shape}` })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: `头像颜色 ${color}` })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('img', { name: '选择的头像' })).toHaveAttribute('data-shape', shape);
}

describe('头像的真实消费者', () => {
  it('用户选择形状后改颜色只回调新颜色，受控选择和预览保留形状', async () => {
    const change = vi.fn();
    render(<AvatarConsumer initial={{ shape: 'star', color: 'blue' }} onChange={change} />);
    await userEvent.click(screen.getByRole('button', { name: '头像形状 gem' }));
    change.mockClear();
    await userEvent.click(screen.getByRole('button', { name: '头像颜色 aurora' }));
    expect(change).toHaveBeenCalledExactlyOnceWith({ shape: 'gem', color: 'aurora' });
    expectSelection('gem', 'aurora');
    expect(screen.getByRole('button', { name: '头像形状 star' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: '头像颜色 blue' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('img', { name: '选择的头像' }).querySelector('linearGradient')).not.toBeNull();
  });

  it('未提供头像时默认回显，首次改颜色传回完整默认形状', async () => {
    const change = vi.fn();
    render(<AvatarConsumer onChange={change} />);
    expectSelection('star', 'blue');
    expect(change).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: '头像颜色 green' }));
    expect(change).toHaveBeenCalledExactlyOnceWith({ shape: 'star', color: 'green' });
    expectSelection('star', 'green');
  });

  it.each([
    null,
    { shape: 'gem', color: 'invalid' },
    { shape: '<script>', color: 'red' },
  ])('非法外部头像 %j 在选择器与预览共同回退默认，不自动触发修改', initial => {
    const change = vi.fn();
    render(<AvatarConsumer initial={initial} onChange={change} />);
    expectSelection('star', 'blue');
    expect(change).not.toHaveBeenCalled();
    expect(screen.getByRole('img', { name: '选择的头像' }).querySelector('script')).toBeNull();
  });

  it('同页两个选择器的环、头像及渐变各自解析本地定义，重绘不串用', async () => {
    const { container, rerender } = render(<><AvatarPicker value={{ shape: 'gem', color: 'aurora' }} onChange={vi.fn()} /><AvatarPicker value={{ shape: 'gem', color: 'aurora' }} onChange={vi.fn()} /><BotAvatar avatar={{ shape: 'gem', color: 'aurora' }} label="独立头像" /></>);
    function checkDefinitions() {
      const ids = [...container.querySelectorAll('[id]')].map(element => element.id);
      expect(new Set(ids).size).toBe(ids.length);
      const cells = screen.getAllByRole('button', { name: '头像形状 gem' });
      const rings = cells.map(cell => cell.querySelector('svg.bt-ring'));
      const marks = cells.map(cell => within(cell).getByRole('img', { name: 'gem' }).querySelector('svg'));
      marks.push(screen.getByRole('img', { name: '独立头像' }).querySelector('svg'));
      expect(rings.every(Boolean)).toBe(true);
      // Each ring keeps its own mask; each mark keeps its own clipPath and gradient.
      expect(new Set(rings.map(svg => svg.querySelector('mask').id)).size).toBe(2);
      expect(new Set(marks.map(svg => svg.querySelector('clipPath').id)).size).toBe(3);
      for (const svg of [...rings, ...marks]) {
        const own = [...svg.querySelectorAll('defs [id]')].map(element => element.id);
        const references = [...svg.querySelectorAll('[mask], [clip-path], [fill]')].flatMap(element => ['mask', 'clip-path', 'fill'].map(attribute => element.getAttribute(attribute))).filter(value => value?.startsWith('url(#'));
        expect(references.length).toBeGreaterThan(0);
        for (const reference of references) expect(own).toContain(reference.slice(5, -1));
      }
    }
    checkDefinitions();
    rerender(<><AvatarPicker value={{ shape: 'gem', color: 'green' }} onChange={vi.fn()} /><AvatarPicker value={{ shape: 'gem', color: 'aurora' }} onChange={vi.fn()} /><BotAvatar avatar={{ shape: 'gem', color: 'aurora' }} label="独立头像" /></>);
    checkDefinitions();
  });
});

describe('几何头像（Issue #138）', () => {
  const svgOf = markup => { const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.innerHTML = markup; return svg; };

  it.each(AVATAR_SHAPES)('%s 的选中描边贴合外伸部件、主体与顶层部件，不含内部配色块', shape => {
    const def = GEOMETRIC_SHAPES[shape];
    const expected = [...(def.under ?? []), [0, def.body], ...(def.over ?? [])].map(([, d]) => d);
    const svg = svgOf(avatarRingMarkup(shape, 'ring', 36));
    const mask = svg.querySelector('defs > mask');
    expect(mask.getAttribute('maskUnits')).toBe('userSpaceOnUse');
    expect(mask.getAttribute('id')).toBe('ring');
    expect(mask.querySelector('rect').getAttribute('fill')).toBe('#fff');
    const hollow = mask.querySelector('g[stroke="#000"]');
    const ring = svg.querySelector(':scope > g[fill="currentColor"]');
    for (const [group, width] of [[hollow, 6 * 100 / 36], [ring, 8 * 100 / 36]]) {
      expect(Number(group.getAttribute('stroke-width'))).toBeCloseTo(width, 9);
      expect(group.getAttribute('stroke-linejoin')).toBe('round');
      expect([...group.querySelectorAll('path')].map(path => path.getAttribute('d'))).toEqual(expected);
      expect(group.getAttribute('fill-rule')).toBeNull();
    }
    expect(ring.getAttribute('mask')).toBe('url(#ring)');
    expect(svg.querySelectorAll('path').length).toBe(expected.length * 2);
    expect(svg.querySelector('linearGradient, clipPath')).toBeNull();
  });

  it('描边轮廓包含星环、垂耳、浪鲸尾鳍与水花、信标天线、犄角、橡果帽檐等外伸部件', () => {
    const parts = shape => svgOf(avatarRingMarkup(shape, 'ring')).querySelector(':scope > g').querySelectorAll('path').length;
    expect({ ring: parts('ring'), bunny: parts('bunny'), whale: parts('whale'), beacon: parts('beacon'), zed: parts('zed'), acorn: parts('acorn'), wave: parts('wave'), pebbles: parts('pebbles'), saucer: parts('saucer') })
      .toEqual({ ring: 3, bunny: 4, whale: 4, beacon: 3, zed: 2, acorn: 4, wave: 2, pebbles: 3, saucer: 4 });
    // A part that only sits inside another (the highlight on the acorn cap) is a top layer and stays.
    expect(avatarRingMarkup('acorn', 'ring')).toContain(GEOMETRIC_SHAPES.acorn.over[0][1]);
    expect(avatarRingMarkup('squircle', 'ring')).not.toContain('stroke-width="30"');
    // The cropped paint of the hex flower reaches past its silhouette and must not widen the ring.
    expect(avatarRingMarkup('hex', 'ring')).not.toContain(GEOMETRIC_SHAPES.hex.paint[0][1]);
  });

  it.each([[undefined, 'star'], ['', 'star'], ['__proto__', 'star'], ['<script>', 'star'], ['star ', 'star']])('非法造型 %j 的描边回退默认 star', (shape, fallback) => {
    expect(avatarRingMarkup(shape, 'ring')).toBe(avatarRingMarkup(fallback, 'ring'));
  });

  it.each(['', 'ring"', 'a b', 'x/y', '<i>', '__proto__ id'])('描边与头像拒绝非法本地 ID %j', id => {
    expect(() => avatarRingMarkup('star', id)).toThrow('Invalid avatar mask ID');
    expect(() => avatarMarkup(DEFAULT_AVATAR, id)).toThrow('Invalid avatar mask ID');
  });

  it.each([0, -1, Infinity, NaN, '36'])('描边拒绝非法尺寸 %j', size => {
    expect(() => avatarRingMarkup('star', 'ring', size)).toThrow('Invalid avatar ring size');
  });

  it('选择器的 12 个色块使用新配色，极光为三色渐变', () => {
    const { container } = render(<AvatarPicker value={DEFAULT_AVATAR} onChange={vi.fn()} />);
    const swatch = color => screen.getByRole('button', { name: `头像颜色 ${color}` }).querySelector('span');
    const aurora = 'linear-gradient(135deg,#85FB72 0%,#00E1BC 47%,#2188FF 100%)';
    expect(AVATAR_COLORS.map(avatarColorCss)).toEqual(['#32323F', '#B86436', '#F92948', '#FF761B', '#FFC508', '#2ADB5C', '#00BADE', '#2456FF', '#7536F5', '#FF308F', '#8592A6', aurora]);
    // jsdom serialises solid colors as rgb(); the gradient keeps its three stops in order.
    expect([...container.querySelectorAll('.bt-color span')].map(span => span.style.background)).toEqual([
      'rgb(50, 50, 63)', 'rgb(184, 100, 54)', 'rgb(249, 41, 72)', 'rgb(255, 118, 27)', 'rgb(255, 197, 8)', 'rgb(42, 219, 92)', 'rgb(0, 186, 222)', 'rgb(36, 86, 255)',
      'rgb(117, 54, 245)', 'rgb(255, 48, 143)', 'rgb(133, 146, 166)',
      'linear-gradient(135deg, rgb(133, 251, 114) 0%, rgb(0, 225, 188) 47%, rgb(33, 136, 255) 100%)',
    ]);
    expect(swatch('aurora').style.background).toContain('rgb(133, 251, 114) 0%');
  });

  it('默认 star/blue 为电光蓝折星，全部造型都带品牌双眼', () => {
    const defaults = svgOf(avatarMarkup(undefined, 'default'));
    expect(defaults.querySelector(':scope > path[fill="#2456FF"]')).not.toBeNull();
    expect(defaults.querySelector(':scope > path').getAttribute('d')).toBe(GEOMETRIC_SHAPES.star.body);
    for (const shape of AVATAR_SHAPES) {
      const eyes = [...svgOf(avatarMarkup({ shape, color: 'blue' }, 'id')).querySelectorAll('ellipse')];
      expect(eyes).toHaveLength(4);
      expect(eyes.map(eye => eye.getAttribute('fill'))).toEqual(['white', 'black', 'white', 'black']);
      for (const eye of eyes) expect(eye.getAttribute('transform')).toMatch(/^rotate\(10 /);
    }
  });
});
