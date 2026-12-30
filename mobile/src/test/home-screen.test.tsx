import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { KeyboardAvoidingView, Platform, Pressable, SectionList, StyleSheet } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import type { BusinessOwner } from '../business/owner';
import type { Bot } from '../business/types';
import { buildSystemPrompt } from '../business/prompt';
import { HomeScreen } from '../screens/HomeScreen';
import { layout, ThemeContext, themeOf } from '../ui/tokens';

const avatar = { shape: 'star', color: 'blue' };
const bot = { id: 'bot-1', name: '小星', avatar, group: null, kind: 'chat' as const };
const cache = { source: 'cloud' as const, syncedAt: null, stale: false };

function fakeOwner() {
  const owner = {
    listBots: jest.fn().mockResolvedValue({ data: { items: [bot], nextPage: null, cache, previews: {} }, revision: 'r1' }),
    ensureEnvironment: jest.fn().mockResolvedValue({ data: { environment: { id: 'env', name: 'env' } }, revision: 'r1' }),
    newOperationId: jest.fn(() => '22222222-2222-4222-8222-222222222222'),
    renameBot: jest.fn(),
    checkBotName: jest.fn(),
    moveBot: jest.fn(),
    checkBotGroup: jest.fn(),
    archiveBot: jest.fn(),
    getBot: jest.fn(),
    createBot: jest.fn(),
    listModels: jest.fn().mockResolvedValue({
      data: {
        items: [
          { id: 'qwen4max', displayName: 'Qwen4-Max', contextWindow: 1000000 },
          { id: 'mode-b', displayName: 'Mode B', contextWindow: 200000 },
        ],
        defaultModelId: 'qwen4max',
      },
      revision: 'r1',
    }),
    loadCollapsedGroups: jest.fn().mockResolvedValue([]),
    saveCollapsedGroups: jest.fn().mockResolvedValue(undefined),
  };
  return owner as unknown as BusinessOwner & typeof owner;
}

const renderHome = (owner: BusinessOwner, onOpenChat = jest.fn()) => render(
  <SafeAreaInsetsContext.Provider value={{ top: 24, right: 0, bottom: 34, left: 0 }}>
    <ThemeContext.Provider value={themeOf(false)}>
      <HomeScreen owner={owner} revision="r1" onOpenChat={onOpenChat} onOpenConfig={jest.fn()} />
    </ThemeContext.Provider>
  </SafeAreaInsetsContext.Provider>,
);

describe('HomeScreen bot management', () => {
  test('lists bots and opens a chat without pending unknowns', async () => {
    const owner = fakeOwner();
    const onOpenChat = jest.fn();
    renderHome(owner, onOpenChat);
    await screen.findByText('小星');
    fireEvent.press(screen.getByLabelText('选择 小星'));
    expect(onOpenChat).toHaveBeenCalledWith(bot);
  });

  test('renames a bot through the dialog and updates the row', async () => {
    const owner = fakeOwner();
    owner.renameBot.mockResolvedValueOnce({
      data: { bot: { ...bot, name: '新名字' } }, revision: 'r1',
    });
    renderHome(owner);
    await screen.findByText('小星');
    fireEvent(screen.getByLabelText('选择 小星'), 'longPress');
    fireEvent.press(screen.getByLabelText('重命名'));
    fireEvent.changeText(screen.getByLabelText('重命名 小星'), '新名字');
    fireEvent.press(screen.getByLabelText('保存'));
    await waitFor(() => expect(owner.renameBot).toHaveBeenCalledWith('bot-1', '新名字'));
    await screen.findByText('新名字');
  });

  test('unknown rename keeps the bot blocked until it is checked', async () => {
    const owner = fakeOwner();
    owner.renameBot.mockRejectedValueOnce(Object.assign(new Error('unknown'), { code: 'UPDATE_OUTCOME_UNKNOWN' }));
    const onOpenChat = jest.fn();
    renderHome(owner, onOpenChat);
    await screen.findByText('小星');
    fireEvent(screen.getByLabelText('选择 小星'), 'longPress');
    fireEvent.press(screen.getByLabelText('重命名'));
    fireEvent.changeText(screen.getByLabelText('重命名 小星'), '待确认');
    fireEvent.press(screen.getByLabelText('保存'));
    await screen.findByText('结果待确认，点按或长按核对');
    fireEvent.press(screen.getByLabelText('取消'));
    fireEvent.press(screen.getByLabelText('核对 小星（只读）'));
    expect(screen.getByText(/该 Bot 有结果待确认/)).toBeTruthy();
    expect(onOpenChat).not.toHaveBeenCalled();
  });

  test('archives only after explicit confirmation', async () => {
    const owner = fakeOwner();
    owner.archiveBot.mockResolvedValueOnce({ data: { botId: 'bot-1', archived: true }, revision: 'r1' });
    renderHome(owner);
    await screen.findByText('小星');
    fireEvent(screen.getByLabelText('选择 小星'), 'longPress');
    fireEvent.press(screen.getByLabelText('归档'));
    expect(screen.getByText('归档 小星')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('确认归档'));
    await waitFor(() => expect(owner.archiveBot).toHaveBeenCalledWith('bot-1'));
    await waitFor(() => expect(screen.queryByText('小星')).toBeNull());
  });
});

describe('HomeScreen 空态 (Issue #108)', () => {
  test('无 Bot 时展示 88dp 原生眨眼形象与轻量文案，不遮挡创建入口', async () => {
    const owner = fakeOwner();
    owner.listBots.mockResolvedValue({ data: { items: [], nextPage: null, cache, previews: {} }, revision: 'r1' });
    renderHome(owner);
    // 形象对无障碍隐藏（装饰性），查询需显式包含隐藏元素。
    const mascot = await screen.findByTestId('workspace-mascot', { includeHiddenElements: true });
    expect(mascot.props.width).toBe(88);
    expect(mascot.props.height).toBe(88);
    expect(screen.getByText('暂无 Bot')).toBeTruthy();
    expect(screen.getByLabelText('创建 Bot')).toBeTruthy();
    expect(screen.getByLabelText('新建群聊')).toBeTruthy();
  });
});

describe('HomeScreen bot preview subtitle (U174)', () => {
  const withPreviews = (previews: Record<string, string>, page?: Partial<{ items: unknown[]; nextPage: string | null }>) => {
    const owner = fakeOwner();
    owner.listBots.mockResolvedValue({
      data: { items: [bot], nextPage: null, cache, previews, ...page }, revision: 'r1',
    });
    return owner;
  };

  test('renders the preview first sentence as a single-line subtitle', async () => {
    const longPreview = '这是一段很长的最近消息预览'.repeat(10);
    renderHome(withPreviews({ 'bot-1': longPreview }));
    const subtitle = await screen.findByText(longPreview);
    expect(subtitle.props.numberOfLines).toBe(1);
  });

  test('falls back to 云端对话 when the previews map has no entry', async () => {
    renderHome(withPreviews({}));
    await screen.findByText('小星');
    expect(screen.getByText('云端对话')).toBeTruthy();
  });

  test('falls back to 云端对话 when the preview entry is an empty string', async () => {
    renderHome(withPreviews({ 'bot-1': '' }));
    await screen.findByText('小星');
    expect(screen.getByText('云端对话')).toBeTruthy();
  });

  test('pending confirmation hint takes priority over the preview', async () => {
    const owner = withPreviews({ 'bot-1': '最近消息预览' });
    owner.renameBot.mockRejectedValueOnce(Object.assign(new Error('unknown'), { code: 'UPDATE_OUTCOME_UNKNOWN' }));
    renderHome(owner);
    await screen.findByText('最近消息预览');
    fireEvent(screen.getByLabelText('选择 小星'), 'longPress');
    fireEvent.press(screen.getByLabelText('重命名'));
    fireEvent.changeText(screen.getByLabelText('重命名 小星'), '待确认');
    fireEvent.press(screen.getByLabelText('保存'));
    await screen.findByText('结果待确认，点按或长按核对');
    expect(screen.queryByText('最近消息预览')).toBeNull();
  });

  test('remount rereads listBots and shows the updated preview', async () => {
    const owner = withPreviews({ 'bot-1': '旧预览' });
    const view = renderHome(owner);
    await screen.findByText('旧预览');
    view.unmount();
    owner.listBots.mockResolvedValue({
      data: { items: [bot], nextPage: null, cache, previews: { 'bot-1': '新完成消息的首句' } }, revision: 'r1',
    });
    renderHome(owner);
    await screen.findByText('新完成消息的首句');
    expect(screen.queryByText('旧预览')).toBeNull();
  });

  test('pagination append merges previews instead of replacing them', async () => {
    const bot2 = { id: 'bot-2', name: '小月', avatar, group: null, kind: 'chat' as const };
    const owner = fakeOwner();
    owner.listBots
      .mockResolvedValueOnce({ data: { items: [bot], nextPage: 'p2', cache, previews: { 'bot-1': '第一页预览' } }, revision: 'r1' })
      .mockResolvedValueOnce({ data: { items: [bot2], nextPage: null, cache, previews: { 'bot-2': '第二页预览' } }, revision: 'r1' });
    renderHome(owner);
    await screen.findByText('第一页预览');
    fireEvent(screen.getByLabelText('选择 小星'), 'longPress');
    fireEvent.press(screen.getByLabelText('移动分组'));
    fireEvent.press(screen.getByLabelText('加载更多分组'));
    await waitFor(() => expect(owner.listBots).toHaveBeenCalledWith('p2'));
    await screen.findByText('第二页预览');
    expect(screen.getByText('第一页预览')).toBeTruthy();
  });
});

describe('HomeScreen 群聊 Bot 行副标题 (U175/#40)', () => {
  const groupBot = {
    id: 'agent_group', name: '研发群', avatar, group: null, kind: 'group' as const,
    members: [{ botId: 'bot-1', name: '小星', avatar, state: 'active' as const }],
  };
  const groupOwner = (previews: Record<string, string>) => {
    const owner = fakeOwner();
    owner.listBots.mockResolvedValue({
      data: { items: [groupBot], nextPage: null, cache, previews }, revision: 'r1',
    });
    return owner;
  };

  test('群聊行有预览时按同一规则渲染单行副标题，并与群聊徽记共存', async () => {
    const longPreview = '群聊最近一条消息的首句'.repeat(10);
    renderHome(groupOwner({ agent_group: longPreview }));
    const subtitle = await screen.findByText(longPreview);
    expect(subtitle.props.numberOfLines).toBe(1);
    expect(screen.getByText('群聊 · 1 成员')).toBeTruthy();
    expect(screen.queryByLabelText('管理 研发群')).toBeNull();
  });

  test('群聊行无预览键时回退「云端对话」，徽记不受影响', async () => {
    renderHome(groupOwner({}));
    await screen.findByText('研发群');
    expect(screen.getByText('云端对话')).toBeTruthy();
    expect(screen.getByText('群聊 · 1 成员')).toBeTruthy();
    expect(screen.queryByLabelText('管理 研发群')).toBeNull();
  });
});

describe('HomeScreen 分组折叠与展开 (Issue #78)', () => {
  const workGroup = { id: 'g-work', name: '工作' };
  const lifeGroup = { id: 'g-life', name: '生活' };
  const groupedItems = [
    { id: 'bot-w1', name: '周报助手', avatar, group: workGroup, kind: 'chat' as const },
    { id: 'bot-w2', name: '会议纪要', avatar, group: workGroup, kind: 'chat' as const },
    { id: 'bot-l1', name: '旅行规划', avatar, group: lifeGroup, kind: 'chat' as const },
    bot,
  ];
  const groupedOwner = (page?: Partial<{ items: unknown[]; nextPage: string | null }>) => {
    const owner = fakeOwner();
    owner.listBots.mockResolvedValue({
      data: { items: groupedItems, nextPage: null, cache, previews: {}, ...page }, revision: 'r1',
    });
    return owner;
  };
  const renderAt = (owner: BusinessOwner, revision: string) => render(
    <SafeAreaInsetsContext.Provider value={{ top: 24, right: 0, bottom: 34, left: 0 }}>
      <ThemeContext.Provider value={themeOf(false)}>
        <HomeScreen owner={owner} revision={revision} onOpenChat={jest.fn()} onOpenConfig={jest.fn()} />
      </ThemeContext.Provider>
    </SafeAreaInsetsContext.Provider>,
  );

  test('collapses and expands one group without affecting other groups or ungrouped', async () => {
    const owner = groupedOwner();
    renderHome(owner);
    await screen.findByText('周报助手');
    fireEvent.press(screen.getByLabelText('展开或收起分组 工作'));
    expect(screen.queryByText('周报助手')).toBeNull();
    expect(screen.queryByText('会议纪要')).toBeNull();
    expect(screen.getByText('旅行规划')).toBeTruthy();
    expect(screen.getByText('小星')).toBeTruthy();
    expect(screen.getByLabelText('展开或收起分组 工作')).toBeTruthy();
    await waitFor(() => expect(owner.saveCollapsedGroups).toHaveBeenCalledWith(['g-work']));
    fireEvent.press(screen.getByLabelText('展开或收起分组 工作'));
    expect(screen.getByText('周报助手')).toBeTruthy();
    expect(screen.getByText('会议纪要')).toBeTruthy();
    await waitFor(() => expect(owner.saveCollapsedGroups).toHaveBeenLastCalledWith([]));
  });

  test('keeps multiple groups independent while collapsed', async () => {
    const owner = groupedOwner();
    renderHome(owner);
    await screen.findByText('周报助手');
    fireEvent.press(screen.getByLabelText('展开或收起分组 工作'));
    fireEvent.press(screen.getByLabelText('展开或收起分组 生活'));
    expect(screen.queryByText('周报助手')).toBeNull();
    expect(screen.queryByText('旅行规划')).toBeNull();
    expect(screen.getByText('小星')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('展开或收起分组 工作'));
    expect(screen.getByText('周报助手')).toBeTruthy();
    expect(screen.queryByText('旅行规划')).toBeNull();
    await waitFor(() => expect(owner.saveCollapsedGroups).toHaveBeenLastCalledWith(['g-life']));
  });

  test('collapses the ungrouped section under the sentinel key', async () => {
    const owner = groupedOwner();
    renderHome(owner);
    await screen.findByText('小星');
    fireEvent.press(screen.getByLabelText('展开或收起分组 未分组'));
    expect(screen.queryByText('小星')).toBeNull();
    expect(screen.getByText('周报助手')).toBeTruthy();
    await waitFor(() => expect(owner.saveCollapsedGroups).toHaveBeenCalledWith(['__ungrouped__']));
  });

  test('flips the arrow and accessibilityState with the collapse state', async () => {
    renderHome(groupedOwner());
    await screen.findByText('周报助手');
    const heading = screen.getByLabelText('展开或收起分组 工作');
    expect(heading.props.accessibilityState).toEqual({ expanded: true });
    expect(screen.getByText('工作')).toBeTruthy();
    expect(screen.getByText('2')).toBeTruthy();
    fireEvent.press(heading);
    expect(screen.getByLabelText('展开或收起分组 工作').props.accessibilityState).toEqual({ expanded: false });
    expect(screen.getByText('工作')).toBeTruthy();
    expect(screen.getByText('2')).toBeTruthy();
  });

  test('restores persisted collapse state on mount and keeps the header visible', async () => {
    const owner = groupedOwner();
    owner.loadCollapsedGroups.mockResolvedValue(['g-work']);
    renderHome(owner);
    await screen.findByText('旅行规划');
    expect(screen.queryByText('周报助手')).toBeNull();
    expect(screen.getByLabelText('展开或收起分组 工作')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('展开或收起分组 工作'));
    expect(screen.getByText('周报助手')).toBeTruthy();
    await waitFor(() => expect(owner.saveCollapsedGroups).toHaveBeenLastCalledWith([]));
  });

  test('degrades to fully expanded when loading prefs fails', async () => {
    const owner = groupedOwner();
    owner.loadCollapsedGroups.mockRejectedValue(new Error('prefs unavailable'));
    renderHome(owner);
    await screen.findByText('周报助手');
    expect(screen.getByText('旅行规划')).toBeTruthy();
    expect(screen.getByText('小星')).toBeTruthy();
    expect(screen.queryByText(/点按关闭/)).toBeNull();
  });

  test('keeps the collapse interaction working when saving prefs fails', async () => {
    const owner = groupedOwner();
    owner.saveCollapsedGroups.mockRejectedValue(new Error('prefs unavailable'));
    renderHome(owner);
    await screen.findByText('周报助手');
    fireEvent.press(screen.getByLabelText('展开或收起分组 工作'));
    expect(screen.queryByText('周报助手')).toBeNull();
    expect(screen.queryByText(/点按关闭/)).toBeNull();
  });

  test('resets in-memory collapse state and reloads prefs on revision change', async () => {
    const owner = groupedOwner();
    const view = renderAt(owner, 'r1');
    await screen.findByText('周报助手');
    fireEvent.press(screen.getByLabelText('展开或收起分组 工作'));
    expect(screen.queryByText('周报助手')).toBeNull();
    owner.loadCollapsedGroups.mockResolvedValue([]);
    view.rerender(
      <SafeAreaInsetsContext.Provider value={{ top: 24, right: 0, bottom: 34, left: 0 }}>
        <ThemeContext.Provider value={themeOf(false)}>
          <HomeScreen owner={owner} revision="r2" onOpenChat={jest.fn()} onOpenConfig={jest.fn()} />
        </ThemeContext.Provider>
      </SafeAreaInsetsContext.Provider>,
    );
    await waitFor(() => expect(screen.getByText('周报助手')).toBeTruthy());
    expect(owner.loadCollapsedGroups).toHaveBeenCalledTimes(2);
  });

  test('cleans stale group keys on write only when the list is fully loaded', async () => {
    const owner = groupedOwner();
    owner.loadCollapsedGroups.mockResolvedValue(['g-work', 'g-gone']);
    renderHome(owner);
    await screen.findByText('旅行规划');
    fireEvent.press(screen.getByLabelText('展开或收起分组 生活'));
    await waitFor(() => expect(owner.saveCollapsedGroups).toHaveBeenLastCalledWith(['g-work', 'g-life']));
  });

  test('keeps unknown-page group keys while pagination is incomplete', async () => {
    const owner = groupedOwner({ nextPage: 'p2' });
    owner.loadCollapsedGroups.mockResolvedValue(['g-work', 'g-gone']);
    renderHome(owner);
    await screen.findByText('旅行规划');
    fireEvent.press(screen.getByLabelText('展开或收起分组 生活'));
    await waitFor(() => expect(owner.saveCollapsedGroups).toHaveBeenLastCalledWith(['g-work', 'g-gone', 'g-life']));
  });

  test('bot selection and management menu still work in expanded groups', async () => {
    const owner = groupedOwner();
    const onOpenChat = jest.fn();
    render(
      <SafeAreaInsetsContext.Provider value={{ top: 24, right: 0, bottom: 34, left: 0 }}>
        <ThemeContext.Provider value={themeOf(false)}>
          <HomeScreen owner={owner} revision="r1" onOpenChat={onOpenChat} onOpenConfig={jest.fn()} />
        </ThemeContext.Provider>
      </SafeAreaInsetsContext.Provider>,
    );
    await screen.findByText('周报助手');
    fireEvent.press(screen.getByLabelText('选择 周报助手'));
    expect(onOpenChat).toHaveBeenCalledWith(groupedItems[0]);
    fireEvent(screen.getByLabelText('选择 周报助手'), 'longPress');
    expect(screen.getByLabelText('重命名')).toBeTruthy();
    expect(screen.getByLabelText('移动分组')).toBeTruthy();
    expect(screen.getByLabelText('归档')).toBeTruthy();
  });
});

describe('HomeScreen 列表项移除三点菜单按钮 (Issue #141)', () => {
  // Issue #141: the row itself is the only way into management (tap opens the chat, long-press opens the
  // sheet), so every path that used to start from the removed "管理 <名>" button starts from the row.
  type StyledNode = { type: unknown; props: { style?: never } };
  const flattened = (node: StyledNode) => StyleSheet.flatten(node.props.style);

  test('每行只有行级一个点击区：无三点图标、无「管理」按钮、无右侧占位，左右内边距对称', async () => {
    const owner = fakeOwner();
    renderHome(owner);
    const row = await screen.findByLabelText('选择 小星');
    expect(screen.queryByLabelText('管理 小星')).toBeNull();
    expect(screen.queryAllByLabelText(/^管理 /)).toHaveLength(0);
    // Nothing inside the row is a separate control, and no child keeps the removed 48dp button slot.
    expect(within(row).queryAllByRole('button').filter(node => node !== row)).toHaveLength(0);
    expect(row.findAll((node: StyledNode) => flattened(node)?.width === layout.touchTarget)).toHaveLength(0);
    const style = flattened(row);
    expect(style.paddingLeft).toBeUndefined();
    expect(style.paddingRight).toBeUndefined();
    expect(style.paddingHorizontal).toBe(layout.rowHorizontalPadding);
    expect(style.marginHorizontal).toBe(8);
    expect(style.gap).toBe(layout.avatarTextGap);
    expect(style.minHeight).toBe(layout.rowMinHeight);
    // The text column fills the width the button used to occupy.
    // Host views only (the test tree lists each View twice: component and host element).
    const columns = row.findAll((node: StyledNode) => typeof node.type === 'string'
      && flattened(node)?.flex === 1 && flattened(node)?.gap === layout.rowTextGap);
    expect(columns).toHaveLength(1);
    expect(within(columns[0]).getByText('小星')).toBeTruthy();
  });

  test('行级按压态使用 hover 背景色反馈，静息态为列表底色', async () => {
    renderHome(fakeOwner());
    const row = await screen.findByLabelText('选择 小星');
    expect(flattened(row).backgroundColor).toBe(themeOf(false).p.sidebar);
    // The list hands back the row element itself: a single Pressable, styled by its pressed state.
    const element = screen.UNSAFE_getByType(SectionList).props.renderItem({ item: bot });
    expect(element.type).toBe(Pressable);
    expect(StyleSheet.flatten(element.props.style({ pressed: true })).backgroundColor).toBe(themeOf(false).p.hover);
    expect(StyleSheet.flatten(element.props.style({ pressed: false })).backgroundColor).toBe(themeOf(false).p.sidebar);
  });

  test('点按正常行进入对话，长按打开管理面板', async () => {
    const owner = fakeOwner();
    const onOpenChat = jest.fn();
    renderHome(owner, onOpenChat);
    const row = await screen.findByLabelText('选择 小星');
    fireEvent.press(row);
    expect(onOpenChat).toHaveBeenCalledTimes(1);
    expect(onOpenChat).toHaveBeenCalledWith(bot);
    expect(screen.queryByTestId('bot-action-sheet')).toBeNull();
    fireEvent(row, 'longPress');
    expect(await screen.findByLabelText('重命名')).toBeTruthy();
    expect(screen.getByLabelText('移动分组')).toBeTruthy();
    expect(screen.getByLabelText('归档')).toBeTruthy();
    // 单聊行没有群成员入口。
    expect(screen.queryByLabelText('群成员')).toBeNull();
    expect(onOpenChat).toHaveBeenCalledTimes(1);
  });

  test('长按群聊行可到达群成员与归档二次确认，全程不进入对话', async () => {
    const owner = fakeOwner();
    const groupBot: Bot = {
      id: 'agent_group', name: '研发群', avatar, group: null, kind: 'group',
      members: [{ botId: 'bot-1', name: '小星', avatar, state: 'active' }],
    };
    owner.listBots.mockResolvedValue({ data: { items: [groupBot], nextPage: null, cache, previews: {} }, revision: 'r1' });
    const onOpenChat = jest.fn();
    renderHome(owner, onOpenChat);
    const row = await screen.findByLabelText('选择 研发群');
    fireEvent(row, 'longPress');
    fireEvent.press(screen.getByLabelText('群成员'));
    await screen.findByLabelText('关闭成员管理');
    expect(onOpenChat).not.toHaveBeenCalled();
    // 归档守卫不变：确认前不发请求。
    expect(owner.archiveBot).not.toHaveBeenCalled();
    fireEvent.press(screen.getByLabelText('关闭成员管理'));
    fireEvent(screen.getByLabelText('选择 研发群'), 'longPress');
    fireEvent.press(screen.getByLabelText('归档'));
    expect(await screen.findByText('归档 研发群')).toBeTruthy();
    expect(owner.archiveBot).not.toHaveBeenCalled();
    expect(onOpenChat).not.toHaveBeenCalled();
  });

  test('读屏 longpress 自定义操作与提示文案指向长按管理', async () => {
    renderHome(fakeOwner());
    const row = await screen.findByLabelText('选择 小星');
    expect(row.props.accessibilityRole).toBe('button');
    expect(row.props.accessibilityHint).toBe('长按管理此 Bot');
    expect(row.props.accessibilityActions).toEqual([{ name: 'longpress', label: '管理' }]);
    fireEvent(row, 'accessibilityAction', { nativeEvent: { actionName: 'longpress' } });
    expect(await screen.findByLabelText('重命名')).toBeTruthy();
  });

  test('长按面板仍可创建新分组并移动', async () => {
    const owner = fakeOwner();
    renderHome(owner);
    const row = await screen.findByLabelText('选择 小星');
    fireEvent(row, 'longPress');
    fireEvent.press(screen.getByLabelText('移动分组'));
    fireEvent.press(screen.getByLabelText('创建新分组'));
    fireEvent.changeText(screen.getByPlaceholderText('例如：工作'), '工作');
    fireEvent.press(screen.getByLabelText('创建并移动'));
    await waitFor(() => expect(owner.moveBot).toHaveBeenCalledWith('bot-1', expect.objectContaining({ name: '工作' })));
  });

  test('结果待确认态：点按、长按与读屏操作均打开只读核对面板而非进入对话，核对走只读接口', async () => {
    const owner = fakeOwner();
    owner.renameBot.mockRejectedValueOnce(Object.assign(new Error('unknown'), { code: 'UPDATE_OUTCOME_UNKNOWN' }));
    owner.checkBotName.mockResolvedValueOnce({
      data: { confirmed: true, archived: false, bot: { ...bot, name: '待确认' } }, revision: 'r1',
    });
    const onOpenChat = jest.fn();
    renderHome(owner, onOpenChat);
    await screen.findByText('小星');
    fireEvent(screen.getByLabelText('选择 小星'), 'longPress');
    fireEvent.press(screen.getByLabelText('重命名'));
    fireEvent.changeText(screen.getByLabelText('重命名 小星'), '待确认');
    fireEvent.press(screen.getByLabelText('保存'));
    await screen.findByText('结果待确认，点按或长按核对');
    // 关闭仍停留在错误态的重命名弹窗。
    fireEvent.press(screen.getByLabelText('取消'));
    const blockedRow = screen.getByLabelText('核对 小星（只读）');
    expect(screen.queryByText(/点击管理并核对/)).toBeNull();
    expect(screen.queryByText('云端对话')).toBeNull();
    expect(blockedRow.props.accessibilityHint).toBe('点按或长按核对云端状态');
    expect(blockedRow.props.accessibilityActions).toEqual([{ name: 'longpress', label: '核对云端状态' }]);
    const open = async () => {
      const sheet = await screen.findByTestId('bot-action-sheet');
      expect(within(sheet).getByText('该 Bot 有结果待确认，请先核对云端状态')).toBeTruthy();
      expect(screen.queryByLabelText('重命名')).toBeNull();
      expect(screen.queryByLabelText('移动分组')).toBeNull();
      expect(screen.queryByLabelText('归档')).toBeNull();
      return sheet;
    };
    const close = () => {
      fireEvent.press(screen.getByLabelText('取消'));
      return waitFor(() => expect(screen.queryByTestId('bot-action-sheet')).toBeNull());
    };
    fireEvent.press(blockedRow);
    await open();
    await close();
    fireEvent(blockedRow, 'longPress');
    await open();
    await close();
    fireEvent(blockedRow, 'accessibilityAction', { nativeEvent: { actionName: 'longpress' } });
    const sheet = await open();
    fireEvent.press(within(sheet).getByLabelText('核对云端状态'));
    await waitFor(() => expect(owner.checkBotName).toHaveBeenCalledWith('bot-1', '待确认'));
    await screen.findByText('待确认');
    await waitFor(() => expect(screen.queryByLabelText('核对 小星（只读）')).toBeNull());
    expect(owner.renameBot).toHaveBeenCalledTimes(1);
    expect(onOpenChat).not.toHaveBeenCalled();
  });

  test('归档结果未知后：列表行点按打开只读核对面板，不出现旧「管理」指引', async () => {
    const owner = fakeOwner();
    owner.archiveBot.mockRejectedValueOnce(Object.assign(new Error('unknown'), { code: 'DELETE_OUTCOME_UNKNOWN' }));
    const onOpenChat = jest.fn();
    renderHome(owner, onOpenChat);
    const row = await screen.findByLabelText('选择 小星');
    fireEvent(row, 'longPress');
    fireEvent.press(screen.getByLabelText('归档'));
    fireEvent.press(await screen.findByLabelText('确认归档'));
    await waitFor(() => expect(owner.archiveBot).toHaveBeenCalledWith('bot-1'));
    fireEvent.press(screen.getByLabelText('取消'));
    await waitFor(() => expect(screen.queryByLabelText('归档 小星')).toBeNull());
    const blockedRow = await screen.findByLabelText('核对 小星（只读）');
    expect(screen.getByText('结果待确认，点按或长按核对')).toBeTruthy();
    fireEvent.press(blockedRow);
    const sheet = await screen.findByTestId('bot-action-sheet');
    expect(within(sheet).getByText('该 Bot 有结果待确认，请先核对云端状态')).toBeTruthy();
    expect(owner.getBot).not.toHaveBeenCalled();
    expect(onOpenChat).not.toHaveBeenCalled();
  });
});

// Issue #122: choosing a model when creating a Bot, wired through the Home screen (Android + iOS).
describe('HomeScreen 新建 Bot 模型选择 (Issue #122)', () => {
  const created = {
    data: {
      bot: { id: 'bot-new', name: '助手', avatar, group: null, kind: 'chat' as const },
      session: { id: 'sess-new', botId: 'bot-new', environmentId: 'env', status: 'idle', archived: false, revision: 'r1', sync: { status: 'ok', lastSyncedAt: null } },
    },
    revision: 'r1',
  };
  const openCreate = async (owner: BusinessOwner, onOpenChat = jest.fn()) => {
    renderHome(owner, onOpenChat);
    fireEvent.press(screen.getByLabelText('创建 Bot'));
    await screen.findByText('Qwen4-Max');
    return onOpenChat;
  };

  test('打开创建页即实时读取目录，默认选中 defaultModelId 并随创建提交', async () => {
    const owner = fakeOwner();
    (owner.createBot as jest.Mock).mockResolvedValueOnce(created);
    const onOpenChat = await openCreate(owner);
    expect(owner.listModels).toHaveBeenCalledTimes(1);
    expect((owner.listModels as jest.Mock).mock.calls[0][0].signal).toBeInstanceOf(AbortSignal);
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), '助手');
    fireEvent.press(screen.getByLabelText('创建'));
    await waitFor(() => expect(owner.createBot).toHaveBeenCalledWith('助手', avatar, buildSystemPrompt('助手'), '22222222-2222-4222-8222-222222222222', 'qwen4max'));
    await waitFor(() => expect(onOpenChat).toHaveBeenCalledWith(created.data.bot));
    await waitFor(() => expect(screen.queryByText('创建 Bot')).toBeNull());
  });

  test('切换模型后以所选模型创建', async () => {
    const owner = fakeOwner();
    (owner.createBot as jest.Mock).mockResolvedValueOnce(created);
    await openCreate(owner);
    fireEvent.press(screen.getByLabelText('模型'));
    fireEvent.press(screen.getByLabelText('选择模型 Mode B'));
    await waitFor(() => expect(screen.queryByText('选择模型')).toBeNull());
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), '助手');
    fireEvent.press(screen.getByLabelText('创建'));
    await waitFor(() => expect(owner.createBot).toHaveBeenCalledWith('助手', avatar, buildSystemPrompt('助手'), '22222222-2222-4222-8222-222222222222', 'mode-b'));
  });

  test('创建被 MODEL_UNAVAILABLE 拒绝：显示所选模型文案与重新加载入口，不提供核对入口', async () => {
    const owner = fakeOwner();
    (owner.createBot as jest.Mock).mockRejectedValueOnce(Object.assign(new Error('unavailable'), { code: 'MODEL_UNAVAILABLE' }));
    await openCreate(owner);
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), '助手');
    fireEvent.press(screen.getByLabelText('创建'));
    await screen.findByText('所选模型不可用');
    expect(screen.getByLabelText('重新加载模型')).toBeTruthy();
    expect(screen.queryByLabelText('核对 Bot 列表')).toBeNull();
    expect(screen.getByLabelText('Bot 名字')).toHaveProp('editable', true);
    fireEvent.press(screen.getByLabelText('重新加载模型'));
    await waitFor(() => expect(owner.listModels).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText('所选模型不可用')).toBeNull());
  });

  test('创建结果未知：冻结名字与模型等草稿内容，只读核对刷新列表且不重发创建', async () => {
    const owner = fakeOwner();
    (owner.createBot as jest.Mock).mockRejectedValueOnce(Object.assign(new Error('unknown'), { code: 'CREATE_OUTCOME_UNKNOWN' }));
    await openCreate(owner);
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), '助手');
    fireEvent.press(screen.getByLabelText('创建'));
    await screen.findByText('创建结果待确认，请核对 Bot 列表');
    expect(screen.getByLabelText('Bot 名字')).toHaveProp('editable', false);
    expect(screen.getByRole('button', { name: '模型' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '创建' })).toBeDisabled();
    expect(screen.queryByLabelText('重新加载模型')).toBeNull();
    const before = (owner.listBots as jest.Mock).mock.calls.length;
    fireEvent.press(screen.getByLabelText('核对 Bot 列表'));
    await screen.findByText('已核对 Bot 列表，创建结果仍待确认；不会按同名判断成功或自动重发');
    expect((owner.listBots as jest.Mock).mock.calls.length).toBe(before + 1);
    expect(owner.createBot).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: '创建' })).toBeDisabled();
    expect(screen.getByLabelText('Bot 名字')).toHaveProp('editable', false);
  });

  test('核对本身失败时显示脱敏失败提示，结果保持未知', async () => {
    const owner = fakeOwner();
    (owner.createBot as jest.Mock).mockRejectedValueOnce(Object.assign(new Error('unknown'), { code: 'CREATE_OUTCOME_UNKNOWN' }));
    (owner.listBots as jest.Mock).mockResolvedValueOnce({ data: { items: [bot], nextPage: null, cache, previews: {} }, revision: 'r1' });
    await openCreate(owner);
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), '助手');
    fireEvent.press(screen.getByLabelText('创建'));
    await screen.findByText('创建结果待确认，请核对 Bot 列表');
    (owner.listBots as jest.Mock).mockRejectedValueOnce(new Error('private upstream detail'));
    fireEvent.press(screen.getByLabelText('核对 Bot 列表'));
    await screen.findByText('无法核对 Bot 列表：服务暂时不可用；创建结果仍待确认');
    expect(screen.queryByText(/private upstream detail/)).toBeNull();
    expect(screen.getByRole('button', { name: '创建' })).toBeDisabled();
    expect(owner.createBot).toHaveBeenCalledTimes(1);
  });

  test('新建群聊不读取目录、不展示模型选择', async () => {
    const owner = fakeOwner();
    renderHome(owner);
    await screen.findByText('小星');
    fireEvent.press(screen.getByLabelText('新建群聊'));
    await screen.findByLabelText('群聊名字');
    expect(owner.listModels).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: '模型' })).toBeNull();
  });

  test.each([
    ['ios', 'padding'],
    ['android', undefined],
  ] as const)('%s 创建页由 KeyboardAvoidingView(%s) 包裹', async (os, behavior) => {
    const replaced = jest.replaceProperty(Platform, 'OS', os);
    try {
      await openCreate(fakeOwner());
      const kav = screen.UNSAFE_getByType(KeyboardAvoidingView);
      expect(kav.props.behavior).toBe(behavior);
    } finally { replaced.restore(); }
  });
});
