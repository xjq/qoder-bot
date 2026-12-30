import { StrictMode } from 'react';
import { act, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BotSidebar } from '../components/BotSidebar.jsx';
import { clampContextMenuPosition } from '../context-menu-position.js';
import appCss from '../styles.css?inline';

const avatar = { shape: 'star', color: 'blue' };
const work = { id: '11111111-1111-4111-8111-111111111111', name: '工作' };
const single = { id: 'a', name: '助手甲', avatar, group: null };
const group = { id: 'g', name: '研发群', kind: 'group', avatar, group: null, members: [] };
const other = { id: 'b', name: '助手乙', avatar, group: work };
const bots = () => [single, group, other];
const row = name => screen.getByRole('button', { name: `打开 Bot ${name}` });
const items = name => within(screen.getByRole('menu', { name })).getAllByRole('menuitem').map(item => item.textContent);
const contextMenu = (element, x = 160, y = 240) => {
  const event = createEvent.contextMenu(element, { clientX: x, clientY: y });
  fireEvent(element, event);
  return event;
};
const renaming = extra => ({ open: vi.fn(), cancel: vi.fn(), save: vi.fn(), change: vi.fn(), renames: {}, pendingIds: [], blockedIds: [], ...extra });

const setup = (overrides = {}) => {
  const props = {
    bots: bots(), selectedId: 'a', collapsed: false, loading: false,
    onSelect: vi.fn(), onCreate: vi.fn(), onCreateGroup: vi.fn(), onDelete: vi.fn(), onMove: vi.fn(), onOpenMove: vi.fn(),
    onOpenMembers: vi.fn(), onHome: vi.fn(), onUpdatePat: vi.fn(), onCheckUpdate: vi.fn(), onDisconnect: vi.fn(),
    onToggle: vi.fn(), onLoadMore: vi.fn(), onRefresh: vi.fn(), ...overrides,
  };
  const view = render(<StrictMode><BotSidebar {...props} /></StrictMode>);
  return { ...view, props, rerender: next => { Object.assign(props, next); view.rerender(<StrictMode><BotSidebar {...props} /></StrictMode>); } };
};

afterEach(() => { vi.restoreAllMocks(); });

describe('clampContextMenuPosition 视口防溢出定位', () => {
  const box = (x, y, extra = {}) => clampContextMenuPosition({ x, y, width: 160, height: 100, viewportWidth: 1024, viewportHeight: 768, ...extra });

  it('放得下时原样落在指针位置，贴齐安全边距也不翻转', () => {
    expect(box(100, 200)).toEqual({ left: 100, top: 200 });
    expect(box(856, 660)).toEqual({ left: 856, top: 660 });
  });

  it('右缘或下缘越界时向左、向上翻转到指针另一侧', () => {
    expect(box(960, 200)).toEqual({ left: 800, top: 200 });
    expect(box(100, 720)).toEqual({ left: 100, top: 620 });
    expect(box(960, 720)).toEqual({ left: 800, top: 620 });
  });

  it('翻转后仍越界，或菜单比可用区域还大时，钳制到安全边距', () => {
    // 指针贴近左缘：向左翻转会越过左安全边距，改为贴齐右侧安全边距。
    expect(box(30, 30, { width: 1000, height: 740 })).toEqual({ left: 16, top: 20 });
    // 菜单比视口减去边距还大：以安全边距为下限，不出现负坐标。
    expect(box(960, 720, { width: 1100, height: 800 })).toEqual({ left: 8, top: 8 });
  });

  it('指针坐标为负、以及自定义边距', () => {
    expect(box(-50, -50, { margin: 24 })).toEqual({ left: 24, top: 24 });
  });
});

describe('Issue 142 桌面端 Bot 行右键菜单', () => {
  it('行内不再渲染三点按钮，样式也不再保留右侧按钮占位', () => {
    const { container } = setup();
    for (const bot of bots()) {
      expect(screen.queryByRole('button', { name: `Bot ${bot.name} 操作` })).toBeNull();
      expect(within(row(bot.name)).getByRole('img', { name: `${bot.name}头像` })).toBeInTheDocument();
    }
    expect(container.querySelector('.qb-bot-menu')).toBeNull();
    expect(container.querySelector('.bt-row')).not.toHaveStyle({ paddingRight: '34px' });
    expect(appCss).not.toContain('.qb-bot-menu');
    expect(appCss).not.toContain('padding-right: 34px');
    expect(appCss).toMatch(/\.qb-bot-actions \{[^}]*position: fixed/);
  });

  it('右键在鼠标位置弹出该 Bot 的菜单：阻止默认菜单、不切换当前 Bot、浮层挂在 body 下', () => {
    const { props } = setup();
    const event = contextMenu(row('助手乙'), 300, 420);
    expect(event.defaultPrevented).toBe(true);
    expect(props.onSelect).not.toHaveBeenCalled();
    const menu = screen.getByRole('menu', { name: 'Bot 助手乙 菜单' });
    expect(menu.parentElement).toBe(document.body);
    expect(menu.closest('.dsb-side-list')).toBeNull();
    expect(menu.closest('.dsb-side')).toBeNull();
    expect(menu).toHaveStyle({ left: '300px', top: '420px' });
    expect(items('Bot 助手乙 菜单')).toEqual(['重命名', '移至…', '删除 Bot']);
    expect(document.activeElement).toBe(within(menu).getByRole('menuitem', { name: '重命名' }));
    expect(row('助手甲')).toHaveAttribute('aria-current', 'page');
    expect(row('助手乙')).not.toHaveAttribute('aria-current');
  });

  it('菜单靠近视口右下角时按实际尺寸向左上修正，不溢出视口', () => {
    setup();
    // 尺寸取自布局宽高（offsetWidth/offsetHeight），不受入场动画缩放的影响。
    const size = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(200);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(120);
    const x = window.innerWidth - 10, y = window.innerHeight - 10;
    contextMenu(row('助手甲'), x, y);
    expect(screen.getByRole('menu', { name: 'Bot 助手甲 菜单' })).toHaveStyle({ left: `${x - 200}px`, top: `${y - 120}px` });
    size.mockRestore();
  });

  it('左键点击行为不变；菜单打开时左键点其他行，先关菜单再切换 Bot', () => {
    const { props } = setup();
    fireEvent.click(row('助手乙'));
    expect(props.onSelect).toHaveBeenCalledTimes(1);
    expect(props.onSelect).toHaveBeenLastCalledWith(other);
    contextMenu(row('助手甲'));
    fireEvent.pointerDown(row('助手乙'));
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(row('助手乙'));
    expect(props.onSelect).toHaveBeenCalledTimes(2);
  });

  it('右键另一 Bot 切换菜单；右键同一 Bot 只重定位到新的鼠标位置', () => {
    setup();
    contextMenu(row('助手甲'), 100, 100);
    contextMenu(row('研发群'), 200, 200);
    expect(screen.queryByRole('menu', { name: 'Bot 助手甲 菜单' })).toBeNull();
    const menu = screen.getByRole('menu', { name: 'Bot 研发群 菜单' });
    expect(items('Bot 研发群 菜单')).toEqual(['重命名', '移至…', '群成员…', '删除 Bot']);
    contextMenu(row('研发群'), 260, 280);
    expect(screen.getAllByRole('menu')).toHaveLength(1);
    expect(screen.getByRole('menu', { name: 'Bot 研发群 菜单' })).toBe(menu);
    expect(menu).toHaveStyle({ left: '260px', top: '280px' });
  });

  it('在已打开的菜单上按右键不再弹出系统菜单，菜单保持原位', () => {
    setup();
    contextMenu(row('助手甲'), 100, 100);
    const menu = screen.getByRole('menu');
    expect(contextMenu(menu, 500, 500).defaultPrevented).toBe(true);
    expect(menu).toHaveStyle({ left: '100px', top: '100px' });
    expect(document.activeElement).toBe(within(menu).getByRole('menuitem', { name: '重命名' }));
  });

  it('折叠窄轨不响应右键；展开态的菜单在折叠时关闭', () => {
    const { props, rerender } = setup();
    contextMenu(row('助手甲'));
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '折叠或展开侧栏' }));
    expect(props.onToggle).toHaveBeenCalledTimes(1);
    rerender({ collapsed: true });
    expect(contextMenu(row('助手甲')).defaultPrevented).toBe(false);
    expect(screen.queryByRole('menu')).toBeNull();
    // 重新展开后旧菜单不会复现。
    rerender({ collapsed: false });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('行内重命名编辑时，右键输入框保留系统原生菜单', () => {
    setup({ renaming: renaming({ editing: { bot: single, name: '助手甲' } }) });
    const input = screen.getByRole('textbox', { name: '重命名 Bot 助手甲' });
    expect(contextMenu(input).defaultPrevented).toBe(false);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('菜单项与回调保持不变，守卫逐项生效', () => {
    const rename = renaming();
    const { props, rerender } = setup({ renaming: rename, activeBusy: true });
    contextMenu(row('助手甲'));
    // 当前 Bot 正在处理时不可删除，其余可用。
    expect(within(screen.getByRole('menu')).getByRole('menuitem', { name: '删除 Bot' })).toBeDisabled();
    fireEvent.click(screen.getByRole('menuitem', { name: '重命名' }));
    expect(rename.open).toHaveBeenCalledWith(single);
    contextMenu(row('助手甲'));
    fireEvent.click(screen.getByRole('menuitem', { name: '移至…' }));
    expect(props.onOpenMove).toHaveBeenCalledWith(single);
    contextMenu(row('研发群'));
    fireEvent.click(screen.getByRole('menuitem', { name: '群成员…' }));
    expect(props.onOpenMembers).toHaveBeenCalledWith(group);
    contextMenu(row('助手乙'));
    fireEvent.click(screen.getByRole('menuitem', { name: '删除 Bot' }));
    expect(props.onDelete).toHaveBeenCalledWith(other);
    // 归档结果未知、分组与群成员核对中：文案切换为「核对…」，各项按原守卫禁用。
    rerender({ activeBusy: false, blockedIds: ['a'], movingIds: ['a', 'g'], membersIds: ['g'] });
    contextMenu(row('助手甲'));
    expect(items('Bot 助手甲 菜单')).toEqual(['重命名', '核对分组…', '核对归档状态']);
    for (const item of screen.getAllByRole('menuitem')) expect(item).toBeDisabled();
    contextMenu(row('研发群'));
    expect(items('Bot 研发群 菜单')).toEqual(['重命名', '核对分组…', '核对群成员…', '删除 Bot']);
    for (const item of screen.getAllByRole('menuitem')) expect(item).toBeDisabled();
  });
});

describe('Issue 142 右键菜单的关闭、互斥与键盘操作', () => {
  const closeCases = () => [
    ['点击菜单外区域', ({ props }) => fireEvent.pointerDown(screen.getByRole('button', { name: '新建 Bot' }))],
    ['侧栏列表滚动', ({ container }) => fireEvent.scroll(container.querySelector('.dsb-side-list'))],
    ['开始拖拽 Bot', () => fireEvent.dragStart(row('助手乙'), { dataTransfer: { setData: vi.fn(), effectAllowed: '', dropEffect: '' } })],
    ['折叠分组', () => fireEvent.click(screen.getByRole('button', { name: '展开或收起分组 未分组' }))],
    ['点击品牌回主页', ({ props }) => { fireEvent.click(screen.getByRole('button', { name: 'QoderBot' })); expect(props.onHome).toHaveBeenCalledTimes(1); }],
    ['打开设置菜单', () => { fireEvent.click(screen.getByRole('button', { name: '设置' })); expect(screen.getByRole('menu', { name: '设置菜单' })).toBeTruthy(); }],
    ['窗口缩放', () => fireEvent(window, new Event('resize'))],
    ['窗口失焦', () => fireEvent(window, new Event('blur'))],
  ];

  it.each(closeCases())('菜单随「%s」关闭', (_name, close) => {
    const context = setup();
    contextMenu(row('助手甲'));
    expect(screen.getByRole('menu')).toBeTruthy();
    close(context);
    expect(screen.queryByRole('menu', { name: 'Bot 助手甲 菜单' })).toBeNull();
  });

  it('打开设置菜单后，再右键 Bot 会收起设置菜单', () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    expect(screen.getByRole('menu', { name: '设置菜单' })).toBeTruthy();
    contextMenu(row('助手甲'));
    expect(screen.queryByRole('menu', { name: '设置菜单' })).toBeNull();
    expect(screen.getByRole('menu', { name: 'Bot 助手甲 菜单' })).toBeTruthy();
  });

  it('目标 Bot 从列表消失后菜单关闭', () => {
    const { rerender } = setup();
    contextMenu(row('助手乙'));
    rerender({ bots: [single, group] });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('Escape 关闭菜单、不向侧栏外冒泡，并把焦点归还该 Bot 行', () => {
    const { container } = setup();
    const onKey = vi.fn();
    container.addEventListener('keydown', onKey);
    contextMenu(row('助手乙'));
    const escape = createEvent.keyDown(document.activeElement, { key: 'Escape' });
    fireEvent(document.activeElement, escape);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(escape.defaultPrevented).toBe(true);
    expect(onKey).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(row('助手乙'));
  });

  it('Tab 关闭菜单并让焦点继续前进', () => {
    setup();
    contextMenu(row('助手甲'));
    fireEvent.keyDown(document.activeElement, { key: 'Tab' });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('方向键与 Home/End 在可用菜单项之间循环', () => {
    setup({ activeBusy: true });
    contextMenu(row('助手甲'));
    const names = () => [...screen.getAllByRole('menuitem')];
    expect(document.activeElement).toBe(names()[0]);
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(names()[1]);
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    // 「删除 Bot」被禁用时跳过，回到首项。
    expect(document.activeElement).toBe(names()[0]);
    fireEvent.keyDown(document.activeElement, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(names()[1]);
    fireEvent.keyDown(document.activeElement, { key: 'End' });
    expect(document.activeElement).toBe(names()[1]);
    fireEvent.keyDown(document.activeElement, { key: 'Home' });
    expect(document.activeElement).toBe(names()[0]);
  });

  it('全部菜单项禁用时焦点落在菜单容器，Escape 仍可关闭', () => {
    setup({ renaming: renaming({ pendingIds: ['a'], renames: { a: { status: 'pending', name: '新名字' } } }) });
    contextMenu(row('助手甲'));
    const menu = screen.getByRole('menu');
    expect(screen.getAllByRole('menuitem').every(item => item.disabled)).toBe(true);
    expect(document.activeElement).toBe(menu);
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(menu);
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(row('助手甲'));
  });

  it('键盘 ContextMenu 与 Shift+F10 在行下方打开同一菜单，Enter/普通按键不触发', () => {
    const { props } = setup();
    const key = createEvent.keyDown(row('助手乙'), { key: 'Enter' });
    fireEvent(row('助手乙'), key);
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.keyDown(row('助手乙'), { key: 'F10' });
    expect(screen.queryByRole('menu')).toBeNull();
    const menuKey = createEvent.keyDown(row('助手乙'), { key: 'ContextMenu' });
    fireEvent(row('助手乙'), menuKey);
    expect(menuKey.defaultPrevented).toBe(true);
    expect(screen.getByRole('menu', { name: 'Bot 助手乙 菜单' })).toBeTruthy();
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    const f10 = createEvent.keyDown(row('助手乙'), { key: 'F10', shiftKey: true });
    fireEvent(row('助手乙'), f10);
    expect(f10.defaultPrevented).toBe(true);
    expect(screen.getByRole('menu', { name: 'Bot 助手乙 菜单' })).toBeTruthy();
    expect(props.onSelect).not.toHaveBeenCalled();
  });

  it('行内重命名取消后，焦点回到还原后的行按钮', async () => {
    const rename = renaming();
    const { rerender } = setup({ renaming: rename });
    contextMenu(row('助手甲'));
    fireEvent.click(screen.getByRole('menuitem', { name: '重命名' }));
    expect(rename.open).toHaveBeenCalledWith(single);
    expect(screen.queryByRole('menu')).toBeNull();
    rerender({ renaming: { ...rename, editing: { bot: single, name: '助手甲' } } });
    const input = await screen.findByRole('textbox', { name: '重命名 Bot 助手甲' });
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: '新名字' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(rename.cancel).toHaveBeenCalledTimes(1);
    rerender({ renaming: rename });
    expect(screen.queryByRole('textbox', { name: '重命名 Bot 助手甲' })).toBeNull();
    expect(document.activeElement).toBe(row('助手甲'));
  });
});
