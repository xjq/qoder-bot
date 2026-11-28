import { useState } from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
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

  it('同页两个选择器的环、头像及渐变各自解析本地mask，重绘不串用', async () => {
    const { container, rerender } = render(<><AvatarPicker value={{ shape: 'gem', color: 'aurora' }} onChange={vi.fn()} /><AvatarPicker value={{ shape: 'gem', color: 'aurora' }} onChange={vi.fn()} /><BotAvatar avatar={{ shape: 'gem', color: 'aurora' }} label="独立头像" /></>);
    function checkMasks() {
      const ids = [...container.querySelectorAll('[id]')].map(element => element.id);
      expect(new Set(ids).size).toBe(ids.length);
      const cells = screen.getAllByRole('button', { name: '头像形状 gem' });
      const svgs = cells.flatMap(cell => [cell.querySelector('svg.bt-ring'), within(cell).getByRole('img', { name: 'gem' }).querySelector('svg')]);
      svgs.push(screen.getByRole('img', { name: '独立头像' }).querySelector('svg'));
      expect(new Set(svgs.map(svg => svg.querySelector('mask').id)).size).toBe(5);
      for (const svg of svgs) {
        const references = [...svg.querySelectorAll('[mask], [fill]')].flatMap(element => ['mask', 'fill'].map(attribute => element.getAttribute(attribute))).filter(value => value?.startsWith('url(#'));
        expect(references.length).toBeGreaterThan(0);
        for (const reference of references) {
          const id = reference.slice(5, -1);
          expect([...svg.querySelectorAll('defs [id]')].some(element => element.id === id)).toBe(true);
        }
      }
    }
    checkMasks();
    rerender(<><AvatarPicker value={{ shape: 'gem', color: 'green' }} onChange={vi.fn()} /><AvatarPicker value={{ shape: 'gem', color: 'aurora' }} onChange={vi.fn()} /><BotAvatar avatar={{ shape: 'gem', color: 'aurora' }} label="独立头像" /></>);
    checkMasks();
  });
});
