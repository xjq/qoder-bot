import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BotSidebar } from '../components/BotSidebar.jsx';
import appCss from '../styles.css?inline';

const baseProps = () => ({
  bots: [{ id: 'a', name: '助手甲', avatar: { shape: 'star', color: 'blue' }, group: null }],
  selectedId: 'a', collapsed: false, loading: false,
  onSelect: vi.fn(), onCreate: vi.fn(), onDelete: vi.fn(), onMove: vi.fn(), onOpenMove: vi.fn(),
  onSettings: vi.fn(), onToggle: vi.fn(), onLoadMore: vi.fn(), onRefresh: vi.fn(),
});

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });
afterEach(() => { vi.useRealTimers(); });

describe('U172 侧栏滚动条活动驱动显隐', () => {
  it('静止无活动标记；滚动出现，停止 800ms 后移除，余量内再次滚动重置计时', () => {
    const { container } = render(<BotSidebar {...baseProps()} />);
    const list = container.querySelector('.dsb-side-list');
    expect(list).not.toHaveAttribute('data-scrolling');
    fireEvent.scroll(list);
    expect(list).toHaveAttribute('data-scrolling', 'true');
    act(() => { vi.advanceTimersByTime(500); });
    expect(list).toHaveAttribute('data-scrolling', 'true');
    fireEvent.scroll(list);
    act(() => { vi.advanceTimersByTime(500); });
    expect(list).toHaveAttribute('data-scrolling', 'true');
    act(() => { vi.advanceTimersByTime(300); });
    expect(list).not.toHaveAttribute('data-scrolling');
  });

  it('滚动仍关闭已打开的 Bot 菜单', () => {
    const { container } = render(<BotSidebar {...baseProps()} />);
    fireEvent.contextMenu(screen.getByRole('button', { name: `打开 Bot 助手甲` }), { clientX: 160, clientY: 240 });
    expect(screen.getByRole('menu', { name: 'Bot 助手甲 菜单' })).toBeTruthy();
    fireEvent.scroll(container.querySelector('.dsb-side-list'));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('卸载时清理滚动定时器', () => {
    const { container, unmount } = render(<BotSidebar {...baseProps()} />);
    fireEvent.scroll(container.querySelector('.dsb-side-list'));
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('滚动条规则 scoped 到侧栏列表容器，颜色走 --bt-* 派生值，渐变仅在 no-preference 下启用', () => {
    expect(appCss).toContain('.dsb-side-list.bt-list::-webkit-scrollbar-thumb{background-color:transparent}');
    expect(appCss).toContain('.dsb-side-list.bt-list[data-scrolling]::-webkit-scrollbar-thumb{background-color:var(--bt-line-2)}');
    expect(appCss).toContain('.dsb-side-list.bt-list[data-scrolling]::-webkit-scrollbar-thumb:hover{background-color:var(--bt-ink-3)}');
    expect(appCss).toMatch(/@media \(prefers-reduced-motion: no-preference\)\{\s*\.dsb-side-list\.bt-list::-webkit-scrollbar-thumb\{transition:background-color \.16s ease\}\s*\}/);
  });
});