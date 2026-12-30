// Issue #136: the group Bot collage on the mobile screens. The screens hand the roster and the
// loaded Bot list to BotMark, which draws a group as the collage of its members' avatars and a
// chat Bot as the single mark it always had.
import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import type { BusinessOwner } from '../business/owner';
import type { Bot, Session } from '../business/types';
import { BotList } from '../components/BotList';
import { Composer } from '../components/Composer';
import { MessageList } from '../components/MessageList';
import { HomeScreen } from '../screens/HomeScreen';
import { ChatScreen } from '../screens/ChatScreen';
import { CreateGroupScreen } from '../screens/CreateGroupScreen';
import { GroupMembersScreen } from '../screens/GroupMembersScreen';
import { CreateBotScreen } from '../screens/CreateBotScreen';
import { ThemeContext, themeOf } from '../ui/tokens';

const star = { shape: 'star', color: 'blue' };
const bunny = { shape: 'bunny', color: 'orange' };
const kitty = { shape: 'kitty', color: 'gray' };
const chatBot1: Bot = { id: 'bot-1', name: '小星', avatar: star, group: null, kind: 'chat' };
const chatBot2: Bot = { id: 'bot-2', name: '阿月', avatar: bunny, group: null, kind: 'chat' };
// This group's cloud description still holds the avatar it was created with before Issue #134
// (gem/violet); it is never drawn. Its list summary knows 小星's avatar, has none for the archived
// 阿月 (the loaded Bot list supplies it) and none for a member that is not loaded (a neutral block).
const legacyGroup: Bot = {
  id: 'agent_group', name: '研发群', avatar: { shape: 'gem', color: 'violet' }, group: null, kind: 'group',
  members: [
    { botId: 'bot-1', name: '小星', avatar: star, state: 'active' },
    { botId: 'bot-2', name: '阿月', avatar: null, state: 'archived' },
    { botId: 'bot-3', name: '退休猫', avatar: null, state: 'unknown' },
  ],
};
const roster = [
  { botId: 'bot-1', name: '小星', avatar: star, archived: false },
  { botId: 'bot-2', name: '阿月', avatar: bunny, archived: true },
  { botId: 'bot-3', name: '退休猫', avatar: kitty, archived: true },
];
const cache = { source: 'cloud' as const, syncedAt: null, stale: false };
const wrap = (node: React.ReactNode) => (
  <SafeAreaInsetsContext.Provider value={{ top: 24, right: 0, bottom: 34, left: 0 }}>
    <ThemeContext.Provider value={themeOf(false)}>{node}</ThemeContext.Provider>
  </SafeAreaInsetsContext.Provider>
);

// Every collage below a node, and its tiles: drawn characters, neutral placeholders, empty state.
const find = (node: any, test: (entry: any) => boolean, out: any[] = []): any[] => {
  if (test(node)) out.push(node);
  for (const child of node.children ?? []) find(child, test, out);
  return out;
};
// Host nodes only: react-native's View is itself a component wrapping a host of the same name.
const collagesIn = (node: any) => find(node, (entry: any) => typeof entry.type === 'string' && entry.props.testID === 'group-avatar');
const tiles = (collage: any) => {
  const children = [collage.props.children].flat();
  return {
    drawn: children.filter((child: any) => child.props.testID === 'group-avatar-tile').length,
    fallbacks: children.filter((child: any) => child.props.testID === 'group-avatar-fallback').length,
    empty: children.some((child: any) => child.props.testID === 'group-avatar-empty'),
  };
};
const collageOf = (node: any) => collagesIn(node).map(tiles);
const PILL = '研发群 属性';

function fakeOwner(found: Session | null) {
  const session: Session = { id: 'sess_g', botId: 'agent_group', environmentId: 'env-1', status: 'idle', archived: false, createdAt: null };
  const owner = {
    listBots: jest.fn().mockResolvedValue({ data: { items: [chatBot1, chatBot2, legacyGroup], nextPage: null, cache, previews: {} }, revision: 'r1' }),
    ensureEnvironment: jest.fn().mockResolvedValue({ data: { environment: { id: 'env', name: 'env' } }, revision: 'r1' }),
    newOperationId: jest.fn(() => '22222222-2222-4222-8222-222222222222'),
    createBot: jest.fn(), createGroupBot: jest.fn(),
    renameBot: jest.fn(), checkBotName: jest.fn(), moveBot: jest.fn(), checkBotGroup: jest.fn(), archiveBot: jest.fn(), getBot: jest.fn(),
    loadCollapsedGroups: jest.fn().mockResolvedValue([]), saveCollapsedGroups: jest.fn().mockResolvedValue(undefined),
    getGroupMembers: jest.fn().mockResolvedValue({ data: { members: roster }, revision: 'r1' }),
    updateGroupMembers: jest.fn(), checkGroupMembers: jest.fn(),
    findSession: jest.fn().mockResolvedValue({ data: { session: found, cache }, revision: 'r1' }),
    startSession: jest.fn(), getSession: jest.fn().mockResolvedValue({ data: { session }, revision: 'r1' }),
    getHistory: jest.fn().mockResolvedValue({ data: { items: [], nextPage: null, latestEventId: 'e0', session, cache }, revision: 'r1' }),
    getTimeline: jest.fn().mockResolvedValue({ data: { items: [], nextPage: null, cache }, revision: 'r1' }),
    subscribeSession: jest.fn(() => new Promise<void>(() => {})),
    sendMessage: jest.fn(), cancelSession: jest.fn(), abortSubscription: jest.fn(),
    listModels: jest.fn().mockResolvedValue({ data: { items: [], defaultModelId: null }, revision: 'r1' }),
  };
  return owner as unknown as BusinessOwner & typeof owner;
}

describe('CreateGroupScreen 不再自选群聊头像', () => {
  const candidates = [chatBot1, chatBot2];
  const renderCreate = (onCreate = jest.fn()) => render(wrap(<CreateGroupScreen onCreate={onCreate} onClose={jest.fn()} busy={false} error={null}
    candidates={candidates} hasMore={false} loadingMore={false} onLoadMore={jest.fn()} />));
  const preview = () => within(screen.getByLabelText('新群聊头像')).getByTestId('group-avatar');

  test('没有头像选择器；预览随勾选与取消实时拼接；提交体不带 avatar', async () => {
    const onCreate = jest.fn();
    renderCreate(onCreate);
    expect(screen.queryByLabelText(/^头像 /)).toBeNull();
    expect(screen.queryByText('头像与颜色')).toBeNull();
    expect(screen.getByText('群聊头像由成员头像自动拼接')).toBeTruthy();
    expect(tiles(preview())).toEqual({ drawn: 0, fallbacks: 0, empty: true });

    fireEvent.press(screen.getByLabelText('选择成员 小星'));
    expect(tiles(preview())).toEqual({ drawn: 1, fallbacks: 0, empty: false });
    fireEvent.press(screen.getByLabelText('选择成员 阿月'));
    expect(tiles(preview())).toEqual({ drawn: 2, fallbacks: 0, empty: false });
    fireEvent.press(screen.getByLabelText('选择成员 小星'));
    expect(tiles(preview())).toEqual({ drawn: 1, fallbacks: 0, empty: false });
    fireEvent.press(screen.getByLabelText('选择成员 阿月'));
    expect(tiles(preview())).toEqual({ drawn: 0, fallbacks: 0, empty: true });

    fireEvent.changeText(screen.getByLabelText('群聊名字'), '周末群');
    expect(screen.queryByLabelText('新群聊头像')).toBeNull();
    const named = () => within(screen.getByLabelText('周末群头像')).getByTestId('group-avatar');
    fireEvent.press(screen.getByLabelText('选择成员 小星'));
    fireEvent.press(screen.getByLabelText('选择成员 阿月'));
    expect(tiles(named())).toEqual({ drawn: 2, fallbacks: 0, empty: false });

    fireEvent.press(screen.getByLabelText('创建群聊'));
    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1));
    expect(onCreate).toHaveBeenCalledWith({ name: '周末群', members: ['bot-1', 'bot-2'] });
  });

  test('候选成员行仍是单头像；iOS 键盘避让与点击处理保持不变', () => {
    renderCreate();
    const row = screen.getByLabelText('选择成员 小星');
    expect(collagesIn(row)).toHaveLength(0);
    const view = render(wrap(<CreateGroupScreen onCreate={jest.fn()} onClose={jest.fn()} busy={false} error={null}
      candidates={candidates} hasMore={false} loadingMore={false} onLoadMore={jest.fn()} />));
    const avoiding = view.UNSAFE_getByType(KeyboardAvoidingView);
    expect(avoiding.props.behavior).toBe(Platform.OS === 'ios' ? 'padding' : undefined);
    expect(view.UNSAFE_getByType(ScrollView).props.keyboardShouldPersistTaps).toBe('handled');
  });
});

describe('首页列表与底部操作面板', () => {
  test('群聊行按成员拼接：列表 Bot 补齐摘要缺失的头像，未加载成员为中性占位；单聊行不变', async () => {
    render(wrap(<HomeScreen owner={fakeOwner(null)} revision="r1" onOpenChat={jest.fn()} onOpenConfig={jest.fn()} />));
    await screen.findByText('研发群');
    expect(collageOf(screen.getByLabelText('选择 研发群'))).toEqual([{ drawn: 2, fallbacks: 1, empty: false }]);
    expect(collagesIn(screen.getByLabelText('选择 小星'))).toHaveLength(0);
    expect(collagesIn(screen.getByLabelText('选择 阿月'))).toHaveLength(0);
  });

  test('长按群聊行打开的底部操作面板头部同样使用拼接头像', async () => {
    render(wrap(<HomeScreen owner={fakeOwner(null)} revision="r1" onOpenChat={jest.fn()} onOpenConfig={jest.fn()} />));
    const row = await screen.findByLabelText('选择 研发群');
    fireEvent(row, 'longPress');
    const sheet = await screen.findByTestId('bot-action-sheet');
    const [head] = collagesIn(sheet);
    expect(tiles(head)).toEqual({ drawn: 2, fallbacks: 1, empty: false });
    expect(StyleSheet.flatten(head.props.style).width).toBe(28);
  });
});

describe('聊天页顶栏胶囊与开始会话页', () => {
  test('开始会话页先按摘要拼接，权威名录到达后补齐归档成员与未加载成员的真实头像', async () => {
    const owner = fakeOwner(null);
    // The roster is held back until the test releases it, so the summary-only state is observable.
    let release!: (value: { data: { members: typeof roster }; revision: string }) => void;
    owner.getGroupMembers.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    const view = render(wrap(<ChatScreen owner={owner} bot={legacyGroup} revision="r1" blocked={false} onBack={jest.fn()} onArchived={jest.fn()} />));
    await screen.findByLabelText('开始会话');
    const collageOfWidth = (width: number) => collagesIn(view.root).filter((collage: any) => StyleSheet.flatten(collage.props.style).width === width);
    // Before the roster lands the chat page has no Bot list: only 小星's summary avatar draws, and
    // the archived 阿月 and the unloaded 退休猫 are neutral blocks. The tile count never changes.
    expect(collageOfWidth(72).map(tiles)).toEqual([{ drawn: 1, fallbacks: 2, empty: false }]);
    // The authoritative roster brings the real avatars of both.
    await act(async () => { release({ data: { members: roster }, revision: 'r1' }); });
    await waitFor(() => expect(collageOfWidth(72).map(tiles)).toEqual([{ drawn: 3, fallbacks: 0, empty: false }]));
    expect(owner.getGroupMembers).toHaveBeenCalledWith('agent_group');
    expect(collageOfWidth(24).map(tiles)).toEqual([{ drawn: 3, fallbacks: 0, empty: false }]);
  });

  test('顶栏胶囊使用拼接头像并随权威名录补齐，云端旧头像不出现', async () => {
    const owner = fakeOwner(null);
    render(wrap(<ChatScreen owner={owner} bot={legacyGroup} revision="r1" blocked={false} onBack={jest.fn()} onArchived={jest.fn()} />));
    const pill = await screen.findByLabelText(PILL);
    expect(collagesIn(pill)).toHaveLength(1);
    await waitFor(() => expect(collageOf(pill)).toEqual([{ drawn: 3, fallbacks: 0, empty: false }]));
    const [head] = collagesIn(pill);
    expect(StyleSheet.flatten(head.props.style).width).toBe(24);
  });

  test('单聊页没有拼接头像（零退化）', async () => {
    const view = render(wrap(<ChatScreen owner={fakeOwner(null)} bot={chatBot1} revision="r1" blocked={false} onBack={jest.fn()} onArchived={jest.fn()} />));
    await screen.findByLabelText('开始会话');
    expect(collagesIn(view.root)).toHaveLength(0);
  });
});

describe('属性面板与 BotList', () => {
  test('群聊属性面板头部按权威名录拼接，成员行保持单头像', async () => {
    const owner = fakeOwner(null);
    render(wrap(<ChatScreen owner={owner} bot={legacyGroup} revision="r1" blocked={false} onBack={jest.fn()} onArchived={jest.fn()} />));
    fireEvent.press(await screen.findByLabelText(PILL));
    const panel = await screen.findByTestId('bot-properties');
    expect(collageOf(panel)).toEqual([{ drawn: 3, fallbacks: 0, empty: false }]);
    expect(collagesIn(within(panel).getByText('退休猫'))).toHaveLength(0);
    expect(within(panel).getByText('退休猫')).toBeTruthy();
  });

  test('BotList 的群聊项同样拼接，单聊项不变', () => {
    render(wrap(<BotList bots={[chatBot1, chatBot2, legacyGroup]} selectedId={null} onSelect={jest.fn()} onCreate={jest.fn()} onDelete={jest.fn()} blockedIds={[]} />));
    expect(collageOf(screen.getByLabelText('选择 研发群'))).toEqual([{ drawn: 2, fallbacks: 1, empty: false }]);
    expect(collagesIn(screen.getByLabelText('选择 小星'))).toHaveLength(0);
  });
});

describe('成员管理保存后', () => {
  test('保存成员后顶栏胶囊与属性面板的拼接头像随最新成员更新', async () => {
    const owner = fakeOwner(null);
    const updated: Bot = { ...legacyGroup, members: [{ botId: 'bot-1', name: '小星', avatar: star, state: 'active' }] };
    let cloud = roster;
    owner.getGroupMembers.mockImplementation(async () => ({ data: { members: cloud }, revision: 'r1' }));
    owner.updateGroupMembers.mockImplementation(async (_id: string, members: string[]) => {
      cloud = roster.filter(member => members.includes(member.botId));
      return { data: { bot: { ...updated, members: cloud.map(member => ({ ...member, state: 'active' })) } }, revision: 'r1' };
    });
    render(wrap(<ChatScreen owner={owner} bot={legacyGroup} revision="r1" blocked={false} onBack={jest.fn()} onArchived={jest.fn()} />));
    const pill = await screen.findByLabelText(PILL);
    await waitFor(() => expect(collageOf(pill)).toEqual([{ drawn: 3, fallbacks: 0, empty: false }]));

    fireEvent.press(pill);
    fireEvent.press(await screen.findByLabelText('管理成员'));
    fireEvent.press(await screen.findByLabelText('移除成员 阿月'));
    fireEvent.press(await screen.findByLabelText('移除成员 退休猫'));
    fireEvent.press(screen.getByLabelText('保存成员'));
    await screen.findByText('成员已更新');
    // 小星 stays; 阿月 and the archived 退休猫 leave.
    await waitFor(() => expect(collageOf(pill)).toEqual([{ drawn: 1, fallbacks: 0, empty: false }]));
    expect(owner.updateGroupMembers).toHaveBeenCalledWith('agent_group', ['bot-1']);
  });
});

describe('新版几何头像全入口（Issue #147）', () => {
  // Every Bot avatar on a screen goes through Mark/BotMark/GroupMark, so each one is the geometric
  // avatar of the shared source: character for character, in a 100×100 box, with no mask and no
  // old ink variable.
  const GEOMETRIC_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">';
  const marksIn = (root: any): string[] => {
    const out: string[] = [];
    const walk = (node: any) => {
      if (node.type === SvgXml) out.push(node.props.xml);
      for (const child of node.children ?? []) walk(child);
    };
    walk(root);
    return out;
  };
  const expectGeometric = (xmls: string[], least: number) => {
    expect(xmls.length).toBeGreaterThanOrEqual(least);
    for (const xml of xmls) {
      expect(xml.startsWith(GEOMETRIC_SVG)).toBe(true);
      expect(xml).toContain('translate(-513.2875 -533.09)');
      expect(xml).not.toContain('<mask');
      expect(xml).not.toContain('var(--bt-ink-');
      expect(xml).not.toContain('#2563EB');
    }
  };

  test('首页列表行、聊天页顶栏胶囊与开始会话页、BotList 的单聊与拼接瓦片', async () => {
    const home = render(wrap(<HomeScreen owner={fakeOwner(null)} revision="r1" onOpenChat={jest.fn()} onOpenConfig={jest.fn()} />));
    await screen.findByText('研发群');
    // 小星, 阿月 and the two drawn tiles of 研发群.
    expectGeometric(marksIn(home.root), 4);
    home.unmount();

    const chat = render(wrap(<ChatScreen owner={fakeOwner(null)} bot={chatBot1} revision="r1" blocked={false} onBack={jest.fn()} onArchived={jest.fn()} />));
    await screen.findByLabelText('开始会话');
    // The top pill and the start page of the chat Bot.
    expectGeometric(marksIn(screen.getByLabelText('小星 属性')), 1);
    expectGeometric(marksIn(chat.root), 2);
    chat.unmount();

    const list = render(wrap(<BotList bots={[chatBot1, chatBot2, legacyGroup]} selectedId={null} onSelect={jest.fn()} onCreate={jest.fn()} onDelete={jest.fn()} blockedIds={[]} />));
    expectGeometric(marksIn(screen.getByLabelText('选择 小星')), 1);
    expectGeometric(marksIn(screen.getByLabelText('选择 研发群')), 2);
    expectGeometric(marksIn(list.root), 4);
  });

  test('新建 Bot 页的预览与 20 款造型、新建群聊页的预览与候选成员', () => {
    const create = render(wrap(<CreateBotScreen onClose={jest.fn()} busy={false} error={null} canCreate={false} onCreate={jest.fn()} />));
    // The identity preview card and the twenty shapes of the picker.
    expect(screen.getAllByRole('button', { name: /^头像 / })).toHaveLength(20);
    expect(screen.getAllByRole('button', { name: /^颜色 / })).toHaveLength(12);
    expectGeometric(marksIn(create.root), 21);
    create.unmount();

    const group = render(wrap(<CreateGroupScreen onCreate={jest.fn()} onClose={jest.fn()} busy={false} error={null}
      candidates={[chatBot1, chatBot2]} hasMore={false} loadingMore={false} onLoadMore={jest.fn()} />));
    expectGeometric(marksIn(group.root), 2);
  });

  test('群聊消息的发言人头栏与 Composer 的 @成员浮层', () => {
    const speaker = { botId: 'bot-1', name: '小星', avatar: star, archived: false };
    const messages = render(wrap(<MessageList messages={[{ id: 'm1', sessionId: 'sess_g', role: 'assistant', text: '成员回答',
      speaker, createdAt: null }]} nextPage={null} onLoadOlder={jest.fn()} />));
    expect(screen.getByTestId('speaker-m1')).toBeTruthy();
    expectGeometric(marksIn(screen.getByTestId('speaker-m1')), 1);
    messages.unmount();

    const composer = render(wrap(<Composer draft="" onDraft={jest.fn()} onSend={jest.fn()} onCancel={jest.fn()} ready busy={false} canceling={false}
      mentionCandidates={[{ botId: 'bot-1', name: '小星', avatar: { shape: 'gem', color: 'aurora' }, archived: false }]} />));
    fireEvent.changeText(screen.getByLabelText('消息'), '@');
    const picker = screen.getByTestId('mention-picker');
    expectGeometric(marksIn(picker), 1);
    expect(marksIn(picker)[0]).toContain('gradientUnits="userSpaceOnUse"');
    composer.unmount();
  });

  test('成员管理页的成员行', async () => {
    const view = render(wrap(<ChatScreen owner={fakeOwner(null)} bot={legacyGroup} revision="r1" blocked={false} onBack={jest.fn()} onArchived={jest.fn()} />));
    fireEvent.press(await screen.findByLabelText(PILL));
    fireEvent.press(await screen.findByLabelText('管理成员'));
    await screen.findByLabelText('移除成员 退休猫', { includeHiddenElements: true });
    // The roster is loaded and every member row carries its own avatar.
    const screenNode = view.UNSAFE_getByType(GroupMembersScreen);
    expectGeometric(marksIn(screenNode), 3);
  });
});
