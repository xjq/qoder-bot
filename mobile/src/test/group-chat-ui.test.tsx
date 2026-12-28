import React, { useState } from 'react';
import { fireEvent, render, screen, waitFor, act } from '@testing-library/react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import type { BusinessOwner } from '../business/owner';
import type { Bot, Message, Session, StreamFrame } from '../business/types';
import { HomeScreen } from '../screens/HomeScreen';
import { ChatScreen } from '../screens/ChatScreen';
import { GroupMembersScreen } from '../screens/GroupMembersScreen';
import { Composer, type MentionCandidate } from '../components/Composer';
import { MessageList } from '../components/MessageList';
import { ThemeContext, themeOf } from '../ui/tokens';

const avatar = { shape: 'star', color: 'blue' };
const chatBot1: Bot = { id: 'bot-1', name: '小星', avatar, group: null, kind: 'chat' };
const chatBot2: Bot = { id: 'bot-2', name: '阿月', avatar, group: null, kind: 'chat' };
const groupBot: Bot = {
  id: 'agent_group', name: '研发群', avatar, group: null, kind: 'group',
  members: [
    { botId: 'bot-1', name: '小星', avatar, state: 'active' },
    { botId: 'bot-2', name: '阿月', avatar, state: 'archived' },
  ],
};
const cache = { source: 'cloud' as const, syncedAt: null, stale: false };
const insets = { top: 24, right: 0, bottom: 34, left: 0 };

const wrap = (node: React.ReactNode) => (
  <SafeAreaInsetsContext.Provider value={insets}>
    <ThemeContext.Provider value={themeOf(false)}>{node}</ThemeContext.Provider>
  </SafeAreaInsetsContext.Provider>
);

function fakeOwner() {
  let emit: ((frame: StreamFrame) => void) | null = null;
  let finish: (() => void) | null = null;
  const session: Session = { id: 'sess_g', botId: 'agent_group', environmentId: 'env-1', status: 'idle', archived: false, createdAt: null };
  const owner = {
    listBots: jest.fn().mockResolvedValue({ data: { items: [chatBot1, chatBot2, groupBot], nextPage: null, cache, previews: {} }, revision: 'r1' }),
    ensureEnvironment: jest.fn().mockResolvedValue({ data: { environment: { id: 'env', name: 'env' } }, revision: 'r1' }),
    newOperationId: jest.fn(() => '22222222-2222-4222-8222-222222222222'),
    createBot: jest.fn(),
    createGroupBot: jest.fn(),
    renameBot: jest.fn(), checkBotName: jest.fn(), moveBot: jest.fn(), checkBotGroup: jest.fn(), archiveBot: jest.fn(), getBot: jest.fn(),
    loadCollapsedGroups: jest.fn().mockResolvedValue([]),
    saveCollapsedGroups: jest.fn().mockResolvedValue(undefined),
    getGroupMembers: jest.fn().mockResolvedValue({ data: { members: [
      { botId: 'bot-1', name: '小星', avatar, archived: false },
      { botId: 'bot-2', name: '阿月', avatar, archived: true },
    ] }, revision: 'r1' }),
    updateGroupMembers: jest.fn(),
    checkGroupMembers: jest.fn(),
    findSession: jest.fn().mockResolvedValue({ data: { session, cache }, revision: 'r1' }),
    startSession: jest.fn(),
    getSession: jest.fn().mockResolvedValue({ data: { session }, revision: 'r1' }),
    getHistory: jest.fn().mockResolvedValue({ data: { items: [], nextPage: null, latestEventId: 'e0', session, cache }, revision: 'r1' }),
    getTimeline: jest.fn().mockResolvedValue({ data: { items: [], nextPage: null, cache }, revision: 'r1' }),
    subscribeSession: jest.fn((_id: string, _cursor: string | null, handlers: { onEvent: (frame: StreamFrame) => void }) => {
      emit = handlers.onEvent;
      return new Promise<void>(resolve => { finish = resolve; });
    }),
    sendMessage: jest.fn(),
    cancelSession: jest.fn(),
    abortSubscription: jest.fn(() => { finish?.(); finish = null; }),
  };
  return { owner: owner as unknown as BusinessOwner & typeof owner, get emit() { return emit; }, session };
}

describe('HomeScreen 群聊入口与列表区分', () => {
  test('群聊行带徽记与成员数，普通 Bot 行无徽记', async () => {
    const { owner } = fakeOwner();
    render(wrap(<HomeScreen owner={owner} revision="r1" onOpenChat={jest.fn()} onOpenConfig={jest.fn()} />));
    await screen.findByText('研发群');
    expect(screen.getByText('群聊 · 2 成员')).toBeTruthy();
    expect(screen.queryByText(/^群聊/)).toBeTruthy();
    expect(screen.getAllByText(/^群聊/)).toHaveLength(1);
  });

  test('新建群聊勾选成员后创建并进入群聊页，群聊自身不可成为成员候选', async () => {
    const { owner } = fakeOwner();
    const created: Bot = { ...groupBot, id: 'agent_new', name: '新群' };
    owner.createGroupBot.mockResolvedValueOnce({ data: { bot: created }, revision: 'r1' });
    const onOpenChat = jest.fn();
    render(wrap(<HomeScreen owner={owner} revision="r1" onOpenChat={onOpenChat} onOpenConfig={jest.fn()} />));
    await screen.findByText('研发群');
    fireEvent.press(screen.getByLabelText('新建群聊'));
    expect(screen.queryByLabelText('选择成员 研发群')).toBeNull();
    fireEvent.press(screen.getByLabelText('创建群聊'));
    expect(owner.createGroupBot).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByLabelText('群聊名字'), '新群');
    fireEvent.press(screen.getByLabelText('选择成员 小星'));
    fireEvent.press(screen.getByLabelText('选择成员 阿月'));
    fireEvent.press(screen.getByLabelText('创建群聊'));
    await waitFor(() => expect(owner.createGroupBot).toHaveBeenCalledWith('新群', avatar, ['bot-1', 'bot-2'], '22222222-2222-4222-8222-222222222222'));
    await waitFor(() => expect(onOpenChat).toHaveBeenCalledWith(created));
  });

  test('创建结果未知时不残留本地伪群，也不自动重发', async () => {
    const { owner } = fakeOwner();
    owner.createGroupBot.mockRejectedValueOnce(Object.assign(new Error('unknown'), { code: 'CREATE_OUTCOME_UNKNOWN' }));
    render(wrap(<HomeScreen owner={owner} revision="r1" onOpenChat={jest.fn()} onOpenConfig={jest.fn()} />));
    await screen.findByText('研发群');
    fireEvent.press(screen.getByLabelText('新建群聊'));
    fireEvent.changeText(screen.getByLabelText('群聊名字'), '未知群');
    fireEvent.press(screen.getByLabelText('选择成员 小星'));
    fireEvent.press(screen.getByLabelText('创建群聊'));
    await screen.findByText('创建结果待确认，请核对 Bot 列表');
    expect(owner.createGroupBot).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('未知群')).toBeNull();
  });

  test('分页未完成时提供加载更多候选，不把未加载 Bot 断言为不存在', async () => {
    const { owner } = fakeOwner();
    owner.listBots.mockResolvedValue({ data: { items: [chatBot1], nextPage: 'p2', cache, previews: {} }, revision: 'r1' });
    render(wrap(<HomeScreen owner={owner} revision="r1" onOpenChat={jest.fn()} onOpenConfig={jest.fn()} />));
    await screen.findByText('小星');
    fireEvent.press(screen.getByLabelText('新建群聊'));
    expect(screen.getByText('候选仅含已加载的 Bot；未加载不代表不存在')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('加载更多候选成员'));
    await waitFor(() => expect(owner.listBots).toHaveBeenCalledWith('p2'));
  });
});

describe('MessageList 发言归属渲染', () => {
  const memberMessage: Message = {
    id: 'm1', sessionId: 'sess_g', role: 'assistant', text: 'alice 的回答', images: [], createdAt: null,
    speaker: { botId: 'agent_alice', name: 'alice', avatar, archived: false },
  };
  test('speaker 非空时渲染成员头栏；归档成员加徽记', () => {
    render(wrap(<MessageList messages={[memberMessage, { ...memberMessage, id: 'm2', speaker: { ...memberMessage.speaker!, name: 'bob', archived: true } }]} nextPage={null} onLoadOlder={jest.fn()} />));
    expect(screen.getByTestId('speaker-m1')).toBeTruthy();
    expect(screen.getByText('alice')).toBeTruthy();
    expect(screen.getByText('bob')).toBeTruthy();
    expect(screen.getByText('已归档')).toBeTruthy();
  });
  test('speaker 为 null 的单聊 assistant 与 user 排版零退化', () => {
    render(wrap(<MessageList messages={[
      { id: 'a', sessionId: 's', role: 'assistant', text: '单聊回答', createdAt: null, speaker: null },
      { id: 'u', sessionId: 's', role: 'user', text: '用户消息', createdAt: null, speaker: null },
    ]} nextPage={null} onLoadOlder={jest.fn()} />));
    expect(screen.queryByTestId('speaker-a')).toBeNull();
    expect(screen.queryByTestId('speaker-u')).toBeNull();
    expect(screen.getByTestId('bubble-a')).toBeTruthy();
    expect(screen.getByTestId('bubble-u')).toBeTruthy();
  });
  test('Coordinator 自身 ID 的发言被防御性过滤，不渲染正文', () => {
    const coordinator: Message = { ...memberMessage, id: 'coord', text: '协调者内部指令', speaker: { botId: 'agent_group', name: '研发群', avatar, archived: false } };
    render(wrap(<MessageList messages={[coordinator, memberMessage]} nextPage={null} onLoadOlder={jest.fn()} groupBotId="agent_group" />));
    expect(screen.queryByTestId('bubble-coord')).toBeNull();
    expect(screen.queryByText('协调者内部指令')).toBeNull();
    expect(screen.getByTestId('bubble-m1')).toBeTruthy();
  });
});

function ControlledComposer({ onSend, candidates }: { onSend: (text: string, mentions?: string[]) => void; candidates: MentionCandidate[] }) {
  const [draft, setDraft] = useState('');
  return <Composer draft={draft} onDraft={setDraft} onSend={onSend} onCancel={jest.fn()} ready busy={false} canceling={false} mentionCandidates={candidates} />;
}
const candidates: MentionCandidate[] = [
  { botId: 'agent_alice', name: 'alice', avatar, archived: false },
  { botId: 'agent_bob', name: 'bob', avatar: null, archived: true },
];

describe('Composer 群聊 @成员 选择', () => {
  test('输入新增 @ 弹出浮层，点选插入 @显示名 并随发送附 mentions', () => {
    const onSend = jest.fn();
    render(wrap(<ControlledComposer onSend={onSend} candidates={candidates} />));
    fireEvent.changeText(screen.getByLabelText('消息'), '请 @');
    expect(screen.getByTestId('mention-picker')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('提及 alice'));
    expect(screen.getByLabelText('消息').props.value).toBe('请 @alice ');
    fireEvent.changeText(screen.getByLabelText('消息'), '请 @alice 你好');
    fireEvent.press(screen.getByLabelText('发送'));
    expect(onSend).toHaveBeenCalledWith('请 @alice 你好', ['agent_alice']);
  });

  test('已归档成员不可点选', () => {
    const onSend = jest.fn();
    render(wrap(<ControlledComposer onSend={onSend} candidates={candidates} />));
    fireEvent.changeText(screen.getByLabelText('消息'), '请 @');
    fireEvent.press(screen.getByLabelText('提及 bob'));
    expect(screen.getByLabelText('消息').props.value).toBe('请 @');
    expect(screen.getByTestId('mention-picker')).toBeTruthy();
  });

  test('删除 @文本 后对应 mention 不再发送；无 @ 发送保持单参契约', () => {
    const onSend = jest.fn();
    render(wrap(<ControlledComposer onSend={onSend} candidates={candidates} />));
    fireEvent.changeText(screen.getByLabelText('消息'), '请 @');
    fireEvent.press(screen.getByLabelText('提及 alice'));
    fireEvent.changeText(screen.getByLabelText('消息'), '请 你好');
    fireEvent.press(screen.getByLabelText('发送'));
    expect(onSend).toHaveBeenCalledWith('请 你好');
  });

  test('中文组合态插入不触发浮层也不重写受控值；删除触发 @ 关闭浮层', () => {
    const onSend = jest.fn();
    render(wrap(<ControlledComposer onSend={onSend} candidates={candidates} />));
    fireEvent.changeText(screen.getByLabelText('消息'), '你好世界');
    expect(screen.queryByTestId('mention-picker')).toBeNull();
    expect(screen.getByLabelText('消息').props.value).toBe('你好世界');
    fireEvent.changeText(screen.getByLabelText('消息'), '你好世界 @');
    expect(screen.getByTestId('mention-picker')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('消息'), '你好世界 ');
    expect(screen.queryByTestId('mention-picker')).toBeNull();
  });

  test('@ 按钮打开浮层并在草稿末尾插入成员', () => {
    const onSend = jest.fn();
    render(wrap(<ControlledComposer onSend={onSend} candidates={candidates} />));
    fireEvent.changeText(screen.getByLabelText('消息'), '问题');
    fireEvent.press(screen.getByLabelText('选择群成员'));
    fireEvent.press(screen.getByLabelText('提及 alice'));
    expect(screen.getByLabelText('消息').props.value).toBe('问题 @alice ');
    fireEvent.press(screen.getByLabelText('发送'));
    expect(onSend).toHaveBeenCalledWith('问题 @alice', ['agent_alice']);
  });
});

describe('GroupMembersScreen 成员管理', () => {
  const rosterOwner = () => {
    const fake = fakeOwner();
    fake.owner.listBots.mockResolvedValue({ data: { items: [
      { ...chatBot1, id: 'agent_alice', name: 'alice' },
      { ...chatBot2, id: 'agent_bob', name: 'bob' },
      { ...chatBot1, id: 'agent_carol', name: 'carol' },
      groupBot,
    ], nextPage: null, cache, previews: {} }, revision: 'r1' });
    fake.owner.getGroupMembers.mockResolvedValue({ data: { members: [
      { botId: 'agent_alice', name: 'alice', avatar, archived: false },
      { botId: 'agent_bob', name: 'bob', avatar, archived: true },
    ] }, revision: 'r1' });
    return fake;
  };
  const renderMembers = (owner: BusinessOwner, onUpdated = jest.fn()) => render(wrap(
    <GroupMembersScreen owner={owner} bot={groupBot} revision="r1" onClose={jest.fn()} onUpdated={onUpdated} />));

  test('常显 Session 快照提示；未变更时保存禁用', async () => {
    const { owner } = rosterOwner();
    renderMembers(owner);
    await screen.findByText('成员变更仅对之后新建的会话生效，既有会话沿用旧名录。');
    await screen.findByLabelText('移除成员 alice');
    expect(screen.getByLabelText('保存成员').props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.getByText('已归档')).toBeTruthy();
  });

  test('声明式全量提交：变更含归档成员先提示移除，移除后提交目标集合', async () => {
    const { owner } = rosterOwner();
    const updated: Bot = { ...groupBot, members: [{ botId: 'agent_carol', name: 'carol', avatar, state: 'active' }] };
    owner.updateGroupMembers.mockResolvedValueOnce({ data: { bot: updated }, revision: 'r1' });
    const onUpdated = jest.fn();
    renderMembers(owner, onUpdated);
    await screen.findByLabelText('移除成员 alice');
    fireEvent.press(screen.getByLabelText('移除成员 alice'));
    fireEvent.press(screen.getByLabelText('添加成员 carol'));
    fireEvent.press(screen.getByLabelText('保存成员'));
    await screen.findByText('已归档成员须先移除后再保存');
    expect(owner.updateGroupMembers).not.toHaveBeenCalled();
    fireEvent.press(screen.getByLabelText('移除成员 bob'));
    fireEvent.press(screen.getByLabelText('保存成员'));
    await waitFor(() => expect(owner.updateGroupMembers).toHaveBeenCalledWith('agent_group', ['agent_carol']));
    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith(updated));
    await screen.findByText('成员已更新');
  });

  test('OCC 冲突明确报错且不自动重试', async () => {
    const { owner } = rosterOwner();
    owner.updateGroupMembers.mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'BOT_UPDATE_CONFLICT' }));
    renderMembers(owner);
    await screen.findByLabelText('移除成员 alice');
    fireEvent.press(screen.getByLabelText('移除成员 bob'));
    fireEvent.press(screen.getByLabelText('保存成员'));
    await screen.findByText('Bot 已被其他客户端更新，请核对 Bot 信息');
    expect(owner.updateGroupMembers).toHaveBeenCalledTimes(1);
  });

  test('结果未知进入只读核对，确认后落定；不重发更新', async () => {
    const { owner } = rosterOwner();
    owner.updateGroupMembers.mockRejectedValueOnce(Object.assign(new Error('unknown'), { code: 'UPDATE_OUTCOME_UNKNOWN' }));
    const updated: Bot = { ...groupBot, members: [{ botId: 'agent_alice', name: 'alice', avatar, state: 'active' }] };
    owner.checkGroupMembers.mockResolvedValueOnce({ data: { bot: updated, archived: false, confirmed: true }, revision: 'r1' });
    const onUpdated = jest.fn();
    renderMembers(owner, onUpdated);
    await screen.findByLabelText('移除成员 alice');
    fireEvent.press(screen.getByLabelText('移除成员 bob'));
    fireEvent.press(screen.getByLabelText('保存成员'));
    await screen.findByLabelText('核对成员');
    fireEvent.press(screen.getByLabelText('核对成员'));
    await waitFor(() => expect(owner.checkGroupMembers).toHaveBeenCalledWith('agent_group', ['agent_alice']));
    await screen.findByText('成员更新已确认');
    expect(owner.updateGroupMembers).toHaveBeenCalledTimes(1);
    expect(onUpdated).toHaveBeenCalledWith(updated);
  });

  test('已归档成员不能重新加入', async () => {
    const { owner } = rosterOwner();
    renderMembers(owner);
    await screen.findByLabelText('移除成员 alice');
    fireEvent.press(screen.getByLabelText('移除成员 bob'));
    fireEvent.press(screen.getByLabelText('保留成员 bob'));
    await screen.findByText('已归档成员不能重新加入，请先移除');
  });
});

describe('ChatScreen 群聊接线', () => {
  test('群聊页经顶部胶囊属性面板提供成员入口，正常连接态不常驻状态灰条，运行态展示成员回复提示与 @ 名录', async () => {
    const fake = fakeOwner();
    render(wrap(<ChatScreen owner={fake.owner} bot={groupBot} revision="r1" blocked={false} onBack={jest.fn()} onArchived={jest.fn()} />));
    await waitFor(() => expect(fake.owner.subscribeSession).toHaveBeenCalled());
    await act(async () => { fake.emit?.({ event: { type: 'ready', sessionId: 'sess_g' }, frameId: null }); });
    expect(screen.queryByText(/云端已连接/)).toBeNull();
    expect(screen.queryByLabelText('群成员管理')).toBeNull();
    expect(fake.owner.getGroupMembers).toHaveBeenCalledWith('agent_group');
    fireEvent.press(screen.getByLabelText('研发群 属性'));
    fireEvent.press(await screen.findByLabelText('管理成员'));
    await screen.findByText('成员变更仅对之后新建的会话生效，既有会话沿用旧名录。');
    fireEvent.press(screen.getByLabelText('关闭成员管理'));
    fireEvent.press(screen.getByLabelText('关闭属性面板'));
    await act(async () => {
      fake.emit?.({ event: { type: 'session.status', sessionId: 'sess_g', status: 'running' }, frameId: 'e1' });
    });
    await screen.findByText(/成员回复中/);
    fireEvent.changeText(screen.getByLabelText('消息'), '@');
    expect(screen.getByTestId('mention-picker')).toBeTruthy();
    expect(screen.getByLabelText('提及 小星')).toBeTruthy();
  });

  test('单聊页不出现成员入口与 @ 浮层（零退化）', async () => {
    const fake = fakeOwner();
    render(wrap(<ChatScreen owner={fake.owner} bot={chatBot1} revision="r1" blocked={false} onBack={jest.fn()} onArchived={jest.fn()} />));
    await waitFor(() => expect(fake.owner.subscribeSession).toHaveBeenCalled());
    await act(async () => { fake.emit?.({ event: { type: 'ready', sessionId: 'sess_g' }, frameId: null }); });
    expect(screen.queryByText(/云端已连接/)).toBeNull();
    expect(screen.queryByLabelText('群成员管理')).toBeNull();
    expect(screen.queryByLabelText('选择群成员')).toBeNull();
    fireEvent.changeText(screen.getByLabelText('消息'), '@');
    expect(screen.queryByTestId('mention-picker')).toBeNull();
  });
});