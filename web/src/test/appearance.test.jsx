import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppearanceSection } from '../components/AppearanceSection.jsx';
import { ConfigDialog } from '../components/ConfigDialog.jsx';
import { WorkspaceMascot } from '../components/WorkspaceMascot.jsx';
import { THEME_STORAGE_KEY } from '../theme/preferences.js';
import { setThemePreference } from '../theme/store.js';

const root = () => document.documentElement;
const stored = () => JSON.parse(localStorage.getItem(THEME_STORAGE_KEY) ?? 'null');
const visibility = state => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
};

beforeEach(() => { localStorage.clear(); setThemePreference({ appearance: 'system', motion: 'system' }); });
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
    const shapes = source.match(/<(path|ellipse)\b[^>]*>/g).map(shape => shape.replace(/\/>$/, ''));
    expect(shapes).toHaveLength(6);
    for (const shape of shapes) expect(markup).toContain(shape);
    expect(markup).not.toContain('<style');
    expect(markup).not.toContain('<rect');
    expect(svg.querySelectorAll('g.qb-mascot-eye')).toHaveLength(2);
    expect(svg.querySelectorAll('g.qb-mascot-eye > ellipse')).toHaveLength(4);
  });

  it('首次延迟后眨眼，间隔落在 2800–6000ms 内，20% 概率二连眨', async () => {
    let roll = 1;
    const { container } = render(<WorkspaceMascot random={() => roll} />);
    const eyes = () => container.querySelector('.qb-mascot[data-closed]');
    const advance = async ms => { await act(async () => { vi.advanceTimersByTime(ms); }); };
    expect(vi.getTimerCount()).toBe(1);
    await advance(1199);
    expect(eyes()).toBeNull();
    await advance(1);
    expect(eyes()).not.toBeNull();
    await advance(99);
    expect(eyes()).not.toBeNull();
    await advance(1);
    expect(eyes()).toBeNull();
    await advance(5999);
    expect(eyes()).toBeNull();
    await advance(1);
    expect(eyes()).not.toBeNull();
    roll = 0;
    await advance(100);
    expect(eyes()).toBeNull();
    await advance(139);
    expect(eyes()).toBeNull();
    await advance(1);
    expect(eyes()).not.toBeNull();
    await advance(100);
    expect(eyes()).toBeNull();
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

describe('设置中的外观分区', () => {
  it('已连接的「更新 PAT」小窗只含 PAT 表单；未连接时保留强制连接标题且同样可调整外观，且不提供多主色切换', () => {
    const { rerender } = render(<ConfigDialog configured onSubmit={vi.fn()} onDisconnect={vi.fn()} onClose={vi.fn()} />);
    const compact = screen.getByRole('dialog', { name: '更新 PAT' });
    expect(within(compact).getByLabelText('Qoder PAT')).toBeInTheDocument();
    expect(within(compact).queryByRole('heading', { name: '外观' })).not.toBeInTheDocument();
    expect(within(compact).queryByRole('button', { name: '断开连接' })).not.toBeInTheDocument();
    rerender(<ConfigDialog configured={false} onSubmit={vi.fn()} onDisconnect={vi.fn()} onRetry={vi.fn()} />);
    const forced = screen.getByRole('dialog', { name: '连接 Qoder Cloud Agents' });
    expect(within(forced).getByRole('button', { name: '清除已保存的 PAT' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: '深色' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: '主题主色' })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: '自定义颜色' })).not.toBeInTheDocument();
  });

  it('未连接时外观模式与动效开关即时生效并写入本浏览器存储，弹窗保持打开', async () => {
    const user = userEvent.setup();
    render(<ConfigDialog configured={false} onSubmit={vi.fn()} />);
    expect(root().dataset.qbTheme).toBe('light');
    expect(root().style.getPropertyValue('--qb-color-surface-workspace')).toBe('#FFFFFF');
    await user.click(screen.getByRole('radio', { name: '深色' }));
    expect(root().dataset.qbTheme).toBe('dark');
    expect(root().style.getPropertyValue('--qb-color-surface-workspace')).toBe('#171716');
    expect(stored()).toMatchObject({ appearance: 'dark' });
    expect(screen.getByRole('radio', { name: '深色' })).toBeChecked();
    await user.click(within(screen.getByRole('group', { name: '外观模式' })).getByRole('radio', { name: '跟随系统' }));
    expect(root().dataset.qbTheme).toBe('light');
    await user.click(within(screen.getByRole('group', { name: '动态效果' })).getByRole('radio', { name: '关闭动效' }));
    expect(root().dataset.qbMotion).toBe('off');
    expect(screen.getByRole('dialog', { name: '连接 Qoder Cloud Agents' })).toBeInTheDocument();
  });

  it('存储被拒绝时如实提示本次选择仅在当前页面有效', async () => {
    const user = userEvent.setup();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError'); });
    render(<AppearanceSection />);
    expect(screen.queryByRole('alert')).toBeNull();
    await user.click(screen.getByRole('radio', { name: '深色' }));
    expect(root().dataset.qbTheme).toBe('dark');
    expect(screen.getByRole('alert')).toHaveTextContent('未能写入本浏览器的本地存储');
  });
});
