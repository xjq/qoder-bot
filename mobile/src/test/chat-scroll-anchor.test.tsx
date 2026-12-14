// F2 regression (Issue #64 / PR #75 r2): the F1 keyboard padding fix shrinks the chat
// viewport, but the message list had no bottom anchoring, so the newest messages fell
// below the fold and were never rendered while the keyboard was up. The list must stick
// to the bottom on initial load, content growth and viewport shrink (onLayout fires after
// VirtualizedList refreshes visibleLength) — and must not yank the user down while they
// are reading older history.
import React from 'react';
import { FlatList } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { MessageList } from '../components/MessageList';
import { ThemeContext, palette } from '../ui/tokens';
import type { Message } from '../types';

const avatar = { shape: 'star', color: 'blue' };
const message = (id: string, overrides: Partial<Message> = {}): Message => ({
  id, sessionId: 's', role: 'assistant', text: `消息 ${id}`, createdAt: '2026-12-14T00:00:00Z', ...overrides,
});
const messages: Message[] = [message('m1'), message('m2', { role: 'user' }), message('m3')];

const wrap = (node: React.ReactNode) => (
  <ThemeContext.Provider value={{ dark: false, p: palette(false) }}>{node}</ThemeContext.Provider>
);

function renderList(props: Partial<React.ComponentProps<typeof MessageList>> = {}) {
  render(wrap(<MessageList messages={messages} nextPage={null} onLoadOlder={jest.fn()} {...props} />));
  return screen.UNSAFE_getByType(FlatList);
}

// 视口高 600、内容高 2000：offset 1400 即在底部，offset 0 即在读历史。
const scrollTo = (list: React.ElementRef<typeof FlatList>, y: number) => fireEvent.scroll(list, {
  nativeEvent: { contentOffset: { x: 0, y }, contentSize: { width: 400, height: 2000 }, layoutMeasurement: { width: 400, height: 600 } },
});
const growContent = (list: React.ElementRef<typeof FlatList>, height = 2200) => fireEvent(list, 'contentSizeChange', 400, height);
// 键盘 padding 使视口收缩（KAV 动画帧逐次 onLayout），高度 600 → 300。
const shrinkViewport = (list: React.ElementRef<typeof FlatList>, height = 300) => fireEvent(list, 'layout', {
  nativeEvent: { layout: { x: 0, y: 0, width: 400, height } },
});

describe('MessageList 底部锚定（F2）', () => {
  let scrollSpy: jest.SpyInstance;
  beforeEach(() => {
    scrollSpy = jest.spyOn(FlatList.prototype, 'scrollToEnd').mockImplementation(() => {});
  });
  afterEach(() => { scrollSpy.mockRestore(); });

  test('初次历史加载：内容尺寸确定后自动滚底，最近消息可见', () => {
    const list = renderList();
    growContent(list);
    expect(scrollSpy).toHaveBeenCalledWith({ animated: false });
  });

  test('视口在底部时新消息/流式增长（contentSize 变化）保持粘底', () => {
    const list = renderList();
    scrollTo(list, 1400);
    scrollSpy.mockClear();
    growContent(list);
    expect(scrollSpy).toHaveBeenCalledWith({ animated: false });
  });

  test('在底部时视口收缩（键盘 padding onLayout）滚底，收起恢复同样锚定', () => {
    const list = renderList();
    scrollTo(list, 1400);
    scrollSpy.mockClear();
    shrinkViewport(list);
    expect(scrollSpy).toHaveBeenCalledWith({ animated: false });
    scrollSpy.mockClear();
    shrinkViewport(list, 600);
    expect(scrollSpy).toHaveBeenCalledWith({ animated: false });
  });

  test('用户上滑读历史时，内容增长与视口收缩均不强拉到底', () => {
    const list = renderList();
    // 真实用户滚动必伴随 drag 事件；仅程序性滚动不得解除粘底（F3）。
    fireEvent(list, 'scrollBeginDrag');
    scrollTo(list, 0);
    scrollSpy.mockClear();
    growContent(list);
    shrinkViewport(list);
    expect(scrollSpy).not.toHaveBeenCalled();
  });

  test('加载更早消息（位于顶部）不触发滚底，入口行为不变', () => {
    const onLoadOlder = jest.fn();
    const list = renderList({ nextPage: 'opaque:cursor', onLoadOlder });
    fireEvent(list, 'scrollBeginDrag');
    scrollTo(list, 0);
    scrollSpy.mockClear();
    growContent(list, 4000);
    expect(scrollSpy).not.toHaveBeenCalled();
    fireEvent.press(screen.getByLabelText('加载更早消息'));
    expect(onLoadOlder).toHaveBeenCalledWith('opaque:cursor');
  });

  test('群聊多成员消息同一路径粘底，Coordinator 过滤不受影响', () => {
    const speaker = { botId: 'bot-1', name: '小星', avatar, archived: false };
    const list = renderList({
      messages: [
        message('g1', { speaker }),
        message('g2', { speaker: { botId: 'agent_group', name: '群协调', avatar, archived: false } }),
        message('g3', { speaker: { botId: 'bot-2', name: '阿月', avatar, archived: true } }),
      ],
      groupBotId: 'agent_group',
    });
    growContent(list);
    expect(scrollSpy).toHaveBeenCalledWith({ animated: false });
    expect(screen.queryByTestId('bubble-g2')).toBeNull();
    expect(screen.getByTestId('speaker-g1')).toBeTruthy();
  });

  test('空列表内容尺寸与视口变化安全无操作（真实 scrollToEnd 不抛错）', () => {
    const list = renderList({ messages: [] });
    scrollSpy.mockRestore();
    expect(() => { growContent(list, 40); shrinkViewport(list); }).not.toThrow();
  });
});

// F3 regression (Issue #64 / PR #75 r3): on group re-entry with history taller than the
// viewport, the programmatic scrollToEnd settles short because the last speaker header +
// tall Markdown bubble measures late. The resulting onScroll must NOT clear the sticky
// flag (no user drag happened), so later content measurement and keyboard shrink still
// anchor to the true bottom. Only user drag/momentum may release the stick.
describe('MessageList 底部锚定（F3 群聊重进）', () => {
  let scrollSpy: jest.SpyInstance;
  beforeEach(() => {
    scrollSpy = jest.spyOn(FlatList.prototype, 'scrollToEnd').mockImplementation(() => {});
  });
  afterEach(() => { scrollSpy.mockRestore(); });

  test('群聊重进：程序性落位 shortfall 后，内容晚测量与键盘收缩仍滚底', () => {
    const speaker = { botId: 'bot-1', name: '成员A', avatar, archived: false };
    const list = renderList({
      messages: [message('g1', { role: 'user' }), message('g2', { speaker }), message('g3', { speaker })],
      groupBotId: 'agent_group',
    });
    growContent(list);
    expect(scrollSpy).toHaveBeenCalledWith({ animated: false });
    scrollSpy.mockClear();
    // 程序性滚动因末条高气泡晚测量落位短缺 ≈200px（>80px 容差），期间无用户拖动。
    scrollTo(list, 1200);
    growContent(list, 2200);
    expect(scrollSpy).toHaveBeenCalledWith({ animated: false });
    scrollSpy.mockClear();
    // shortfall 状态下弹起键盘（视口收缩）同样纠正。
    shrinkViewport(list, 300);
    expect(scrollSpy).toHaveBeenCalledWith({ animated: false });
  });

  test('momentum 上滑离底后，内容增长与视口收缩不强拉', () => {
    const list = renderList();
    fireEvent(list, 'momentumScrollBegin');
    scrollTo(list, 0);
    scrollSpy.mockClear();
    growContent(list);
    shrinkViewport(list);
    expect(scrollSpy).not.toHaveBeenCalled();
  });

  test('用户手动回底重粘，其后程序性落位 shortfall 不再自锁', () => {
    const list = renderList();
    fireEvent(list, 'scrollBeginDrag');
    scrollTo(list, 0);
    scrollSpy.mockClear();
    growContent(list);
    expect(scrollSpy).not.toHaveBeenCalled();
    scrollTo(list, 1400);
    scrollSpy.mockClear();
    growContent(list);
    expect(scrollSpy).toHaveBeenCalledWith({ animated: false });
    scrollSpy.mockClear();
    // 重粘后的程序性滚动再次落位短缺（无新用户拖动）→ 粘底保持，后续测量仍纠正。
    scrollTo(list, 1200);
    growContent(list, 2200);
    expect(scrollSpy).toHaveBeenCalledWith({ animated: false });
  });
});

// F4 regression (Issue #64 / PR #75 r4): on device the initial group history can finish
// measuring AFTER the last contentSize/layout event, so the event-driven sticks alone
// settle ~1-2 messages short with no later correction (remount 2/2 + cold start 1/1).
// A one-shot post-settle terminal stick must anchor to the true bottom even when no
// further events ever fire — while user drag still wins (T06 guard).
describe('MessageList 底部锚定（F4 初始落定终态锚定）', () => {
  let scrollSpy: jest.SpyInstance;
  beforeEach(() => {
    // 只 fake setTimeout/clearTimeout（@types/jest 30 仅暴露 doNotFake 补集写法），
    // 不触碰 React scheduler 与微任务，保证渲染与 act 行为不变。
    jest.useFakeTimers({
      doNotFake: ['Date', 'hrtime', 'nextTick', 'performance', 'queueMicrotask',
        'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback',
        'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval'],
    });
    scrollSpy = jest.spyOn(FlatList.prototype, 'scrollToEnd').mockImplementation(() => {});
  });
  afterEach(() => {
    scrollSpy.mockRestore();
    jest.useRealTimers();
  });

  const flushSettle = () => act(() => { jest.runAllTimers(); });
  const speaker = { botId: 'bot-1', name: '成员A', avatar, archived: false };

  test('群聊重进：初始落定后无 contentSize/layout 事件，终态滚底仍锚定最新', () => {
    const list = renderList({
      messages: [message('g1', { role: 'user' }), message('g2', { speaker }), message('g3', { speaker })],
      groupBotId: 'agent_group',
    });
    growContent(list);
    expect(scrollSpy).toHaveBeenCalledWith({ animated: false });
    scrollSpy.mockClear();
    // 程序性落位 shortfall ≈200px（>80px 容差），无用户拖动；此后无任何事件（r4 真机时序）。
    scrollTo(list, 1200);
    flushSettle();
    expect(scrollSpy).toHaveBeenCalledWith({ animated: false });
  });

  test('冷启动首次进群：全程零 contentSize/layout 事件，终态滚底仍触发', () => {
    renderList({
      messages: [message('g1', { role: 'user' }), message('g2', { speaker })],
      groupBotId: 'agent_group',
    });
    expect(scrollSpy).not.toHaveBeenCalled();
    flushSettle();
    expect(scrollSpy).toHaveBeenCalledWith({ animated: false });
  });

  test('终态滚底前用户已上滑读历史：不强拉（T06 守护）', () => {
    const list = renderList();
    fireEvent(list, 'scrollBeginDrag');
    scrollTo(list, 0);
    scrollSpy.mockClear();
    flushSettle();
    expect(scrollSpy).not.toHaveBeenCalled();
  });

  test('终态滚底只触发一次，其后不再重复调度', () => {
    renderList();
    flushSettle();
    expect(scrollSpy).toHaveBeenCalledTimes(1);
    scrollSpy.mockClear();
    flushSettle();
    expect(scrollSpy).not.toHaveBeenCalled();
  });

  test('空列表不调度终态滚底，首份数据到达后武装一次', () => {
    const { rerender } = render(wrap(<MessageList messages={[]} nextPage={null} onLoadOlder={jest.fn()} />));
    flushSettle();
    expect(scrollSpy).not.toHaveBeenCalled();
    rerender(wrap(<MessageList messages={messages} nextPage={null} onLoadOlder={jest.fn()} />));
    flushSettle();
    expect(scrollSpy).toHaveBeenCalledTimes(1);
  });

  test('卸载取消未触发的终态滚底', () => {
    const { unmount } = render(wrap(<MessageList messages={messages} nextPage={null} onLoadOlder={jest.fn()} />));
    unmount();
    flushSettle();
    expect(scrollSpy).not.toHaveBeenCalled();
  });
});