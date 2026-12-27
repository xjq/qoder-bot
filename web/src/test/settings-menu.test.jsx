import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsMenu } from '../components/SettingsMenu.jsx';
import { THEME_STORAGE_KEY } from '../theme/preferences.js';
import { setThemePreference } from '../theme/store.js';

const stored = () => JSON.parse(localStorage.getItem(THEME_STORAGE_KEY) ?? 'null');
const itemNames = () => within(screen.getByRole('menu', { name: '设置菜单' })).getAllByRole('menuitem').map(item => item.textContent);
const radioNames = menu => within(menu).getAllByRole('menuitemradio').map(item => item.textContent);
const desktop = () => vi.stubGlobal('qoderbot', { getUpdateState: vi.fn(), checkForUpdates: vi.fn(), installUpdate: vi.fn() });

beforeEach(() => { localStorage.clear(); setThemePreference({ appearance: 'system', motion: 'system' }); });
afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

// 受控开关由宿主持有（界面上是 BotSidebar），这里用同样的方式承载；
// 外层容器的 onKeyDown 记录冒泡出来的按键，用来验证 Escape 被阻断在菜单内。
function MenuHarness({ handlers }) {
  const [open, setOpen] = useState(false);
  const { escape, ...rest } = handlers;
  return <div onKeyDown={escape}><SettingsMenu {...rest} open={open} onOpenChange={value => { handlers.onOpenChange(value); setOpen(value); }} /></div>;
}

function mount(props = {}) {
  const handlers = { escape: vi.fn(), onOpenChange: vi.fn(), onUpdatePat: vi.fn(), onCheckUpdate: vi.fn(), onDisconnect: vi.fn(), ...props };
  const view = render(<MenuHarness handlers={handlers} />);
  return { ...view, ...handlers, trigger: screen.getByRole('button', { name: '设置' }) };
}

describe('设置菜单：条目与动作', () => {
  it('未打开时只有齿轮按钮；点击后在原地展开菜单，再点齿轮收起', async () => {
    const user = userEvent.setup();
    const { trigger, onOpenChange } = mount();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await user.click(trigger);
    expect(screen.getByRole('menu', { name: '设置菜单' })).toBeInTheDocument();
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    await user.click(trigger);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it('Web 端从上到下只有外观、动态效果、更新 PAT、断开连接，不渲染检查更新', async () => {
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole('button', { name: '设置' }));
    expect(itemNames()).toEqual(['外观', '动态效果', '更新 PAT', '断开连接']);
    expect(screen.queryByRole('menuitem', { name: '检查更新' })).toBeNull();
  });

  it('桌面端在动态效果与更新 PAT 之间多出检查更新，点击后收起菜单并打开更新小窗', async () => {
    const user = userEvent.setup();
    desktop();
    const { onCheckUpdate, onUpdatePat } = mount();
    await user.click(screen.getByRole('button', { name: '设置' }));
    expect(itemNames()).toEqual(['外观', '动态效果', '检查更新', '更新 PAT', '断开连接']);
    await user.click(screen.getByRole('menuitem', { name: '检查更新' }));
    expect(onCheckUpdate).toHaveBeenCalledTimes(1);
    expect(onUpdatePat).not.toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('更新 PAT 与断开连接各自只触发对应回调，收起菜单并把焦点还给齿轮；忙碌时禁用', async () => {
    const user = userEvent.setup();
    const { onUpdatePat, onDisconnect, trigger } = mount();
    await user.click(trigger);
    await user.click(screen.getByRole('menuitem', { name: '更新 PAT' }));
    expect(onUpdatePat).toHaveBeenCalledTimes(1);
    expect(onDisconnect).not.toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(trigger).toHaveFocus();
    await user.click(trigger);
    await user.click(screen.getByRole('menuitem', { name: '断开连接' }));
    expect(onDisconnect).toHaveBeenCalledTimes(1);
    expect(trigger).toHaveFocus();

  });

  it('忙碌时禁用更新 PAT 与断开连接，外观仍可用', () => {
    render(<SettingsMenu disabled open onOpenChange={vi.fn()} />);
    const menu = screen.getByRole('menu', { name: '设置菜单' });
    expect(within(menu).getByRole('menuitem', { name: '更新 PAT' })).toBeDisabled();
    expect(within(menu).getByRole('menuitem', { name: '断开连接' })).toBeDisabled();
    expect(within(menu).getByRole('menuitem', { name: '外观' })).toBeEnabled();
    expect(screen.getByRole('menuitem', { name: '外观' })).toHaveFocus();
  });

  it('打开后焦点落在首个可用菜单项；点击菜单外或按 Tab 收起菜单', async () => {
    const user = userEvent.setup();
    const { trigger } = mount();
    await user.click(trigger);
    expect(screen.getByRole('menuitem', { name: '外观' })).toHaveFocus();
    await user.click(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
    await user.click(trigger);
    await user.tab();
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('设置菜单：外观与动态效果二级菜单', () => {
  it('外观的辅助名称恒为「外观」，当前模式以简写展示且不进入辅助名称', async () => {
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole('button', { name: '设置' }));
    const appearance = within(screen.getByRole('menu')).getByRole('menuitem', { name: '外观' });
    expect(appearance).toHaveAccessibleName('外观');
    expect(appearance).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('menu', { name: '外观选项' })).toBeNull();
    await user.click(appearance);
    expect(appearance).toHaveAttribute('aria-expanded', 'true');
    const options = within(screen.getByRole('menu', { name: '外观选项' })).getAllByRole('menuitemradio');
    expect(radioNames(screen.getByRole('menu', { name: '外观选项' }))).toEqual(['跟随系统', '浅色', '深色']);
    expect(options[0]).toHaveAttribute('aria-checked', 'true');
    expect(options[1]).toHaveAttribute('aria-checked', 'false');
    expect(within(screen.getByRole('menu', { name: '设置菜单' })).getAllByRole('menuitem')).toHaveLength(4);
  });

  it('点选深色即时生效、写入本浏览器存储且菜单保持打开；鼠标已展开的二级菜单不会被同一菜单项上的点击收起', async () => {
    const user = userEvent.setup();
    const { trigger } = mount();
    await user.click(trigger);
    await user.click(screen.getByRole('menuitem', { name: '外观' }));
    await user.click(within(screen.getByRole('menu', { name: '外观选项' })).getByRole('menuitemradio', { name: '深色' }));
    expect(document.documentElement.dataset.qbTheme).toBe('dark');
    expect(stored()).toMatchObject({ appearance: 'dark' });
    expect(within(screen.getByRole('menu', { name: '外观选项' })).getByRole('menuitemradio', { name: '深色' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('menu', { name: '设置菜单' })).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: '外观' }));
    expect(screen.getByRole('menu', { name: '外观选项' })).toBeInTheDocument();
    await user.click(within(screen.getByRole('menu', { name: '外观选项' })).getByRole('menuitemradio', { name: '跟随系统' }));
    expect(stored()).toMatchObject({ appearance: 'system' });
  });

  it('触屏点按同一菜单项可展开与收起二级菜单，展开时焦点移入当前选中项', () => {
    render(<SettingsMenu open onOpenChange={vi.fn()} />);
    const motion = screen.getByRole('menuitem', { name: '动态效果' });
    // 没有鼠标移入（mouseenter）的点按：模拟触屏。
    fireEvent.click(motion);
    const options = screen.getByRole('menu', { name: '动态效果选项' });
    expect(radioNames(options)).toEqual(['跟随系统', '关闭动效']);
    expect(within(options).getByRole('menuitemradio', { name: '跟随系统' })).toHaveFocus();
    fireEvent.click(motion);
    expect(screen.queryByRole('menu', { name: '动态效果选项' })).toBeNull();
    expect(motion).toHaveFocus();
  });

  it('动态效果提供跟随系统与关闭动效；移入另一个带二级菜单的项会切换，移入普通项会收起', async () => {
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole('button', { name: '设置' }));
    await user.hover(screen.getByRole('menuitem', { name: '动态效果' }));
    expect(screen.queryByRole('menu', { name: '外观选项' })).toBeNull();
    const motion = within(screen.getByRole('menu', { name: '动态效果选项' })).getAllByRole('menuitemradio');
    expect(radioNames(screen.getByRole('menu', { name: '动态效果选项' }))).toEqual(['跟随系统', '关闭动效']);
    await user.click(within(screen.getByRole('menu', { name: '动态效果选项' })).getByRole('menuitemradio', { name: '关闭动效' }));
    expect(document.documentElement.dataset.qbMotion).toBe('off');
    expect(stored()).toMatchObject({ motion: 'off' });
    expect(screen.queryByRole('alert')).toBeNull();
    await user.hover(screen.getByRole('menuitem', { name: '外观' }));
    expect(screen.queryByRole('menu', { name: '动态效果选项' })).toBeNull();
    expect(screen.getByRole('menu', { name: '外观选项' })).toBeInTheDocument();
    await user.hover(screen.getByRole('menuitem', { name: '更新 PAT' }));
    expect(screen.queryByRole('menu', { name: '外观选项' })).toBeNull();
    // 焦点不会随着二级菜单卸载而落回 body。
    expect(screen.getByRole('menuitem', { name: '外观' })).toHaveFocus();
  });

  it('本浏览器拒绝写入本地存储时，选择仍即时生效并在菜单底部给出降级提示', async () => {
    const user = userEvent.setup();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError'); });
    mount();
    await user.click(screen.getByRole('button', { name: '设置' }));
    await user.click(screen.getByRole('menuitem', { name: '外观' }));
    await user.click(within(screen.getByRole('menu', { name: '外观选项' })).getByRole('menuitemradio', { name: '深色' }));
    expect(document.documentElement.dataset.qbTheme).toBe('dark');
    const alert = within(screen.getByRole('menu', { name: '设置菜单' })).getByRole('alert');
    expect(alert).toHaveTextContent('外观偏好未能写入本浏览器的本地存储，本次选择仅在当前页面有效。');
  });

  it('系统已开启减少动态效果时，动态效果二级菜单给出非交互提示', async () => {
    vi.resetModules();
    vi.stubGlobal('matchMedia', query => ({ media: query, matches: query.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }));
    const { SettingsMenu: Fresh } = await import('../components/SettingsMenu.jsx');
    const user = userEvent.setup();
    render(<Fresh open onOpenChange={vi.fn()} />);
    await user.click(screen.getByRole('menuitem', { name: '动态效果' }));
    const options = screen.getByRole('menu', { name: '动态效果选项' });
    expect(within(options).getByText('系统已开启减少动态效果')).toBeInTheDocument();
    expect(within(options).getAllByRole('menuitemradio')).toHaveLength(2);
  });
});

describe('设置菜单：键盘操作', () => {
  const setup = async () => {
    const user = userEvent.setup();
    const mounted = mount();
    await user.click(mounted.trigger);
    return { user, ...mounted };
  };

  it('一级菜单支持上下键循环与 Home/End', async () => {
    const { user } = await setup();
    const names = ['外观', '动态效果', '更新 PAT', '断开连接'];
    for (const name of names.slice(1)) { await user.keyboard('{ArrowDown}'); expect(screen.getByRole('menuitem', { name })).toHaveFocus(); }
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: names[0] })).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(screen.getByRole('menuitem', { name: names[3] })).toHaveFocus();
    await user.keyboard('{Home}');
    expect(screen.getByRole('menuitem', { name: names[0] })).toHaveFocus();
    await user.keyboard('{End}');
    expect(screen.getByRole('menuitem', { name: names[3] })).toHaveFocus();
  });

  it('右键方向键、Enter、空格打开二级菜单并聚焦当前选中项；上下键在二级菜单内循环', async () => {
    const { user } = await setup();
    setThemePreference({ appearance: 'light' });
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('menu', { name: '外观选项' })).toBeInTheDocument();
    expect(within(screen.getByRole('menu', { name: '外观选项' })).getByRole('menuitemradio', { name: '浅色' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(within(screen.getByRole('menu', { name: '外观选项' })).getByRole('menuitemradio', { name: '深色' })).toHaveFocus();
    await user.keyboard('{End}{Home}');
    expect(within(screen.getByRole('menu', { name: '外观选项' })).getByRole('menuitemradio', { name: '跟随系统' })).toHaveFocus();
    await user.keyboard('{Escape}{ArrowDown}{Enter}');
    expect(screen.getByRole('menu', { name: '动态效果选项' })).toBeInTheDocument();
    expect(within(screen.getByRole('menu', { name: '动态效果选项' })).getByRole('menuitemradio', { name: '跟随系统' })).toHaveFocus();
    await user.keyboard('{End} ');
    expect(document.documentElement.dataset.qbMotion).toBe('off');
    expect(screen.getByRole('menu', { name: '动态效果选项' })).toBeInTheDocument();
  });

  it('左键方向键或 Escape 只收起二级菜单并把焦点还给父级菜单项', async () => {
    const { user } = await setup();
    await user.keyboard('{ArrowRight}{ArrowLeft}');
    expect(screen.queryByRole('menu', { name: '外观选项' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: '外观' })).toHaveFocus();
    await user.keyboard('{Enter}{Escape}');
    expect(screen.queryByRole('menu', { name: '外观选项' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: '外观' })).toHaveFocus();
    expect(screen.getByRole('menu', { name: '设置菜单' })).toBeInTheDocument();
  });

  it('一级菜单的 Escape 收起菜单、归还焦点且不冒泡到外层（窄屏抽屉不会被一起关闭）', async () => {
    const { user, trigger, escape } = await setup();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(trigger).toHaveFocus();
    expect(escape).not.toHaveBeenCalled();
    // 直接派发键盘事件，验证 Escape 被显式阻断在菜单内。
    fireEvent.keyDown(trigger, { key: 'Escape' });
    expect(escape).toHaveBeenCalledTimes(1);
  });

  it('焦点在二级菜单内时，鼠标移入其他项不会抢走二级菜单', async () => {
    const { user } = await setup();
    await user.keyboard('{ArrowRight}');
    await user.hover(screen.getByRole('menuitem', { name: '更新 PAT' }));
    expect(screen.getByRole('menu', { name: '外观选项' })).toBeInTheDocument();
    expect(within(screen.getByRole('menu', { name: '外观选项' })).getByRole('menuitemradio', { name: '跟随系统' })).toHaveFocus();
  });
});
