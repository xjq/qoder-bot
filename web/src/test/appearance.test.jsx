import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppearanceSection } from '../components/AppearanceSection.jsx';
import { ConfigDialog } from '../components/ConfigDialog.jsx';
import { WorkspaceFluid } from '../components/WorkspaceFluid.jsx';
import { WorkspaceMascot } from '../components/WorkspaceMascot.jsx';
import { THEME_STORAGE_KEY } from '../theme/preferences.js';
import { resolveTheme } from '../theme/resolver.js';
import { setThemePreference } from '../theme/store.js';

const root = () => document.documentElement;
const accent = () => root().style.getPropertyValue('--qb-color-accent-base');
const stored = () => JSON.parse(localStorage.getItem(THEME_STORAGE_KEY) ?? 'null');
const visibility = state => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
};

beforeEach(() => { localStorage.clear(); setThemePreference({ appearance: 'system', accent: 'cobalt', customAccent: null, motion: 'system' }); });
afterEach(() => { localStorage.clear(); visibility('visible'); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('工作区眨眼形象', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });

  it('几何与权威源 mascot-blink.svg 一致：去底板、无演示样式、两眼为独立图层', () => {
    const source = readFileSync(resolve(process.cwd(), '../assets/brand/mascot-blink.svg'), 'utf8');
    const { container } = render(<WorkspaceMascot />);
    const svg = container.querySelector('svg.qb-mascot');
    const markup = svg.innerHTML;
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveAttribute('width', '96');
    // 权威源里的身体、双眼（眼白 + 瞳孔）与卷须逐字保留（DOM 会把自闭合标签展开为开闭标签）
    const shapes = source.match(/<(path|ellipse)\b[^>]*>/g).map(shape => shape.replace(/\/>$/, ''));
    expect(shapes).toHaveLength(6);
    for (const shape of shapes) expect(markup).toContain(shape);
    expect(markup).not.toContain('<style');
    expect(markup).not.toContain('<rect');
    expect(svg.querySelectorAll('g.qb-mascot-eye')).toHaveLength(2);
    expect(svg.querySelectorAll('g.qb-mascot-eye > ellipse')).toHaveLength(4);
  });

  it('首次延迟后眨眼，间隔落在 2800–6000ms 内，20% 概率二连眨', async () => {
    // random() 决定二连眨（< 0.2）与间隔：1 取最大间隔且不二连眨，0 二连眨且取最小间隔。
    let roll = 1;
    const { container } = render(<WorkspaceMascot random={() => roll} />);
    const eyes = () => container.querySelector('.qb-mascot[data-closed]');
    const advance = async ms => { await act(async () => { vi.advanceTimersByTime(ms); }); };
    expect(vi.getTimerCount()).toBe(1);
    await advance(1199);
    expect(eyes()).toBeNull();
    await advance(1);
    expect(eyes()).not.toBeNull(); // 首次延迟 1200ms
    await advance(99);
    expect(eyes()).not.toBeNull(); // 闭合 60ms + 保持 40ms
    await advance(1);
    expect(eyes()).toBeNull(); // 睁开
    // 不二连眨：间隔取最大值 6000ms
    await advance(5999);
    expect(eyes()).toBeNull();
    await advance(1);
    expect(eyes()).not.toBeNull();
    // 睁开时以 random() < 0.2 决定二连眨；随后 140ms 再次闭合
    roll = 0;
    await advance(100);
    expect(eyes()).toBeNull();
    await advance(139);
    expect(eyes()).toBeNull();
    await advance(1);
    expect(eyes()).not.toBeNull();
    await advance(100);
    expect(eyes()).toBeNull();
    // 二连眨之后进入下一次随机间隔，最小值 2800ms
    await advance(2799);
    expect(eyes()).toBeNull();
    await advance(1);
    expect(eyes()).not.toBeNull();
  });

  it('页面不可见时暂停并保持睁眼，恢复可见后从首次延迟重新开始', async () => {
    const { container } = render(<WorkspaceMascot random={() => 1} />);
    await act(async () => { vi.advanceTimersByTime(1250); });
    expect(container.querySelector('.qb-mascot[data-closed]')).not.toBeNull();
    await act(async () => { visibility('hidden'); });
    expect(container.querySelector('.qb-mascot[data-closed]')).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => { vi.advanceTimersByTime(10000); });
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => { visibility('visible'); });
    expect(vi.getTimerCount()).toBe(1);
    await act(async () => { vi.advanceTimersByTime(1200); });
    expect(container.querySelector('.qb-mascot[data-closed]')).not.toBeNull();
  });

  it('静态模式（关闭动效）不启动眨眼计时；卸载时清理全部计时器', () => {
    setThemePreference({ motion: 'off' });
    expect(root().dataset.qbMotion).toBe('off');
    const still = render(<WorkspaceMascot />);
    expect(vi.getTimerCount()).toBe(0);
    expect(still.container.querySelector('.qb-mascot[data-closed]')).toBeNull();
    still.unmount();
    setThemePreference({ motion: 'system' });
    const live = render(<WorkspaceMascot />);
    expect(vi.getTimerCount()).toBe(1);
    live.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('工作区流体背景', () => {
  it('不可点击、辅助技术不可感知，页面不可见时暂停', () => {
    const { container } = render(<WorkspaceFluid />);
    const fluid = container.querySelector('.qb-fluid');
    expect(fluid).toHaveAttribute('aria-hidden', 'true');
    expect(fluid.querySelectorAll('.qb-fluid-layer')).toHaveLength(2);
    expect(fluid).not.toHaveAttribute('data-paused');
    act(() => { visibility('hidden'); });
    expect(fluid).toHaveAttribute('data-paused');
    act(() => { visibility('visible'); });
    expect(fluid).not.toHaveAttribute('data-paused');
  });
});

describe('设置中的外观分区', () => {
  it('已连接时弹窗标题为「设置」；未连接时保留强制连接标题且同样可调整外观', () => {
    const { rerender } = render(<ConfigDialog configured onSubmit={vi.fn()} onDisconnect={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole('dialog', { name: '设置' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '外观' })).toBeInTheDocument();
    rerender(<ConfigDialog configured={false} onSubmit={vi.fn()} onRetry={vi.fn()} />);
    expect(screen.getByRole('dialog', { name: '连接 Qoder Cloud Agents' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: '深色' })).toBeInTheDocument();
  });

  it('外观模式与预设主色即时生效并写入本浏览器存储，弹窗保持打开', async () => {
    const user = userEvent.setup();
    render(<ConfigDialog configured onSubmit={vi.fn()} onDisconnect={vi.fn()} onClose={vi.fn()} />);
    expect(root().dataset.qbTheme).toBe('light');
    await user.click(screen.getByRole('radio', { name: '深色' }));
    expect(root().dataset.qbTheme).toBe('dark');
    expect(stored()).toMatchObject({ appearance: 'dark' });
    expect(screen.getByRole('radio', { name: '深色' })).toBeChecked();
    await user.click(screen.getByRole('radio', { name: '玫瑰' }));
    expect(accent()).toBe(resolveTheme({ appearance: 'dark', accent: 'rose' }).colors['accent.base']);
    expect(stored()).toMatchObject({ appearance: 'dark', accent: 'rose' });
    await user.click(within(screen.getByRole('group', { name: '外观模式' })).getByRole('radio', { name: '跟随系统' }));
    expect(root().dataset.qbTheme).toBe('light');
    await user.click(within(screen.getByRole('group', { name: '动态效果' })).getByRole('radio', { name: '关闭动效' }));
    expect(root().dataset.qbMotion).toBe('off');
    expect(screen.getByRole('dialog', { name: '设置' })).toBeInTheDocument();
  });

  it('自定义颜色只接受 #RRGGBB：非法输入保留原文并提示，不改动当前主色', async () => {
    const user = userEvent.setup();
    render(<AppearanceSection />);
    const before = accent();
    const input = screen.getByRole('textbox', { name: '自定义颜色' });
    await user.type(input, '#12');
    expect(input).toHaveValue('#12');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('6 位十六进制颜色');
    expect(accent()).toBe(before);
    expect(screen.getByRole('radio', { name: '自定义' })).not.toBeChecked();
    await user.type(input, 'zz;<img>');
    expect(accent()).toBe(before);
    expect(document.querySelector('img')).toBeNull();
    await user.clear(input);
    await user.type(input, '#1a2b3c');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(input).not.toHaveAttribute('aria-invalid', 'true');
    expect(accent()).toBe('#1A2B3C');
    expect(screen.getByRole('radio', { name: '自定义' })).toBeChecked();
    expect(stored()).toMatchObject({ accent: 'custom', customAccent: '#1A2B3C' });
    // 系统色盘的改动同样生效
    fireEvent.change(screen.getByLabelText('自定义颜色选择器'), { target: { value: '#00ff00' } });
    // 纯绿在浅色画布上对比度不足，按规则 4 加深后再用于渲染
    await waitFor(() => expect(accent()).toBe(resolveTheme({ accent: 'custom', customAccent: '#00FF00' }).colors['accent.base']));
    expect(input).toHaveValue('#00ff00');
  });

  it('存储被拒绝时如实提示本次选择仅在当前页面有效', async () => {
    const user = userEvent.setup();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError'); });
    render(<AppearanceSection />);
    expect(screen.queryByRole('alert')).toBeNull();
    await user.click(screen.getByRole('radio', { name: '薄荷' }));
    expect(accent()).toBe('#16866B');
    expect(screen.getByRole('alert')).toHaveTextContent('未能写入本浏览器的本地存储');
  });
});
