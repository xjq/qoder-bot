// Issue #127: the top-bar Bot pill and the native properties panel of the mobile chat screen,
// driven through ChatScreen, BotPropertiesScreen and the business owner methods.
import React from 'react';
import { BackHandler, Keyboard, Modal, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import type { BusinessOwner } from '../business/owner';
import type { Bot, Session, StreamFrame } from '../business/types';
import { ChatScreen } from '../screens/ChatScreen';
import { ThemeContext, themeOf } from '../ui/tokens';

const avatar = { shape: 'star', color: 'blue' };
const chatBot: Bot = { id: 'bot-1', name: '小星', avatar, group: { id: 'g1', name: '工作' }, kind: 'chat' };
const chatBot2: Bot = { id: 'bot-9', name: '阿月', avatar, group: null, kind: 'chat' };
const groupBot: Bot = {
  id: 'agent_group', name: '研发群', avatar, group: null, kind: 'group',
  members: [{ botId: 'bot-1', name: '小星', avatar, state: 'active' }, { botId: 'bot-2', name: '阿月', avatar, state: 'archived' }],
};
const session: Session = { id: 'sess_1', botId: 'bot-1', environmentId: 'env-1', status: 'idle', archived: false, createdAt: null };
const groupSession: Session = { ...session, id: 'sess_g', botId: 'agent_group' };
const cache = { source: 'cloud' as const, syncedAt: null, stale: false };
const staleCache = { source: 'cache' as const, syncedAt: null, stale: true };
const models = [
  { id: 'mode-a', displayName: 'Qwen4-Max', contextWindow: 200000, maxContextWindow: 1000000 },
  { id: 'mode-b', displayName: 'DeepSeek-V4-Pro', contextWindow: 200000, maxContextWindow: 204000 },
];
// `content` is an upstream routine field the panel must never render.
const routine = (id: string, name: string, enabled = true) => ({
  id, name, content: 'TEST ONLY routine content', cron: '0 9 * * *', timezone: 'UTC', enabled, updatedAt: null,
  upcomingRunsAt: enabled ? ['2030-01-01T00:00:00Z'] : [],
});

function fakeOwner(found: Session | null = session) {
  let emit: ((frame: StreamFrame) => void) | null = null;
  const owner = {
    findSession: jest.fn().mockResolvedValue({ data: { session: found, cache }, revision: 'r1' }),
    startSession: jest.fn(),
    getSession: jest.fn().mockResolvedValue({ data: { session: found }, revision: 'r1' }),
    getHistory: jest.fn().mockResolvedValue({ data: { items: [], nextPage: null, latestEventId: 'e0', session: found, cache }, revision: 'r1' }),
    getTimeline: jest.fn().mockResolvedValue({ data: { items: [], nextPage: null, cache }, revision: 'r1' }),
    subscribeSession: jest.fn((_id: string, _cursor: string | null, handlers: { onEvent: (frame: StreamFrame) => void }) => {
      emit = handlers.onEvent;
      return new Promise<void>(() => {});
    }),
    sendMessage: jest.fn(), cancelSession: jest.fn(), abortSubscription: jest.fn(),
    listModels: jest.fn().mockResolvedValue({ data: { items: models, defaultModelId: 'mode-a' }, revision: 'r1' }),
    getBotModel: jest.fn().mockResolvedValue({ data: { model: { id: 'mode-a', contextWindow: 1000000 } }, revision: 'r1' }),
    updateBotModel: jest.fn().mockResolvedValue({ data: {
      model: { id: 'mode-b', contextWindow: 204000 }, sessionSync: { status: 'updated', sessionId: 'sess_1' },
    }, revision: 'r1' }),
    checkBotModel: jest.fn().mockResolvedValue({ data: { model: { id: 'mode-b', contextWindow: 204000 }, archived: false, confirmed: true }, revision: 'r1' }),
    listRoutines: jest.fn().mockResolvedValue({ data: { items: [routine('r1', '每日早报'), routine('r2', '周报', false)], nextPage: null, cache }, revision: 'r1' }),
    pauseRoutine: jest.fn().mockResolvedValue({ data: { routine: routine('r1', '每日早报', false) }, revision: 'r1' }),
    resumeRoutine: jest.fn().mockResolvedValue({ data: { routine: routine('r2', '周报', true) }, revision: 'r1' }),
    checkRoutine: jest.fn().mockResolvedValue({ data: { status: 'confirmed', routine: routine('r1', '每日早报', false) }, revision: 'r1' }),
    getGroupMembers: jest.fn().mockResolvedValue({ data: { members: [
      { botId: 'bot-1', name: '小星', avatar, archived: false }, { botId: 'bot-2', name: '阿月', avatar, archived: true },
    ] }, revision: 'r1' }),
    updateGroupMembers: jest.fn(), checkGroupMembers: jest.fn(), listBots: jest.fn(),
  };
  return { owner: owner as unknown as BusinessOwner & typeof owner, get emit() { return emit; } };
}

const wrap = (node: React.ReactNode, dark = false) => (
  <SafeAreaInsetsContext.Provider value={{ top: 24, right: 0, bottom: 34, left: 0 }}>
    <ThemeContext.Provider value={themeOf(dark)}>{node}</ThemeContext.Provider>
  </SafeAreaInsetsContext.Provider>
);
const screenFor = (owner: BusinessOwner, bot: Bot) =>
  <ChatScreen owner={owner} bot={bot} revision="r1" blocked={false} onBack={jest.fn()} onArchived={jest.fn()} />;

async function openPanel(found: Session | null = session, bot = chatBot) {
  const fake = fakeOwner(found);
  render(wrap(screenFor(fake.owner, bot)));
  const pill = await screen.findByLabelText(`${bot.name} 属性`);
  fireEvent.press(pill);
  const close = await screen.findByLabelText('关闭属性面板');
  return { ...fake, pill, close };
}

describe('顶栏 Bot 属性入口', () => {
  test('顶栏居中胶囊是 ≥48dp 的按钮入口，点击先收起键盘再打开属性面板', async () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => undefined);
    try {
      const { pill } = await openPanel();
      expect(StyleSheet.flatten(pill.props.style).minHeight).toBeGreaterThanOrEqual(48);
      expect(pill.props.accessibilityRole).toBe('button');
      expect(pill.props.accessibilityState.expanded).toBe(true);
      expect(dismiss).toHaveBeenCalled();
      const panel = screen.getByTestId('bot-properties');
      expect(screen.getByText('Bot 属性')).toBeTruthy();
      expect(within(panel).getByText('小星')).toBeTruthy();
      expect(within(panel).getByText('工作')).toBeTruthy();
    } finally { dismiss.mockRestore(); }
  });

  test('打开与关闭属性面板不重建 Session、不断开 SSE、不清空草稿', async () => {
    const fake = fakeOwner();
    render(wrap(screenFor(fake.owner, chatBot)));
    await waitFor(() => expect(fake.owner.subscribeSession).toHaveBeenCalledTimes(1));
    fireEvent.changeText(screen.getByLabelText('消息'), '保留这段草稿');
    fireEvent.press(await screen.findByLabelText('小星 属性'));
    await screen.findByLabelText('关闭属性面板');
    // The chat view stays mounted under the panel: same composer, same draft, same stream.
    expect(screen.getByLabelText('消息').props.value).toBe('保留这段草稿');
    fireEvent.press(screen.getByLabelText('关闭属性面板'));
    expect(screen.queryByLabelText('关闭属性面板')).toBeNull();
    await act(async () => undefined);
    expect(fake.owner.subscribeSession).toHaveBeenCalledTimes(1);
    expect(fake.owner.findSession).toHaveBeenCalledTimes(1);
    expect(fake.owner.abortSubscription).not.toHaveBeenCalled();
    expect(screen.getByLabelText('消息').props.value).toBe('保留这段草稿');
  });

  test('尚未建立会话的 Bot 同样可以打开属性面板，关闭后回到开始会话页', async () => {
    const fake = fakeOwner(null);
    const { close } = await openPanel(null);
    await screen.findByLabelText('开始会话');
    expect(within(screen.getByTestId('bot-properties')).getByText('尚未建立会话')).toBeTruthy();
    fireEvent.press(close);
    expect(screen.queryByLabelText('关闭属性面板')).toBeNull();
    expect(screen.getByLabelText('开始会话')).toBeTruthy();
    expect(fake.owner.subscribeSession).not.toHaveBeenCalled();
  });

  test('切换 Bot 时自动关闭属性面板', async () => {
    const fake = fakeOwner();
    const view = render(wrap(screenFor(fake.owner, chatBot)));
    fireEvent.press(await screen.findByLabelText('小星 属性'));
    await screen.findByLabelText('关闭属性面板');
    await act(async () => { view.update(wrap(screenFor(fake.owner, chatBot2))); });
    await screen.findByLabelText('阿月 属性');
    expect(screen.queryByLabelText('关闭属性面板')).toBeNull();
    expect(screen.getByLabelText('阿月 属性').props.accessibilityState.expanded).toBe(false);
    // Opening the next Bot's panel reads that Bot's model, never the previous one's.
    fireEvent.press(screen.getByLabelText('阿月 属性'));
    await screen.findByLabelText('关闭属性面板');
    await waitFor(() => expect(fake.owner.getBotModel).toHaveBeenLastCalledWith('bot-9', expect.anything()));
  });

  test('Android 硬件返回键先关闭属性面板，面板关闭后再返回 Bot 列表', async () => {
    // The registered hardware-back callback, captured from the platform mock.
    const back: { press: (() => boolean) | null } = { press: null };
    const spy = jest.spyOn(BackHandler, 'addEventListener').mockImplementation(((type: string, callback: () => boolean) => {
      if (type === 'hardwareBackPress') back.press = callback;
      return { remove: () => undefined };
    }) as never);
    const press = () => {
      if (!back.press) throw new Error('no hardware back handler registered');
      return back.press();
    };
    try {
      const fake = fakeOwner();
      const onBack = jest.fn();
      render(wrap(
        <ChatScreen owner={fake.owner} bot={chatBot} revision="r1" blocked={false} onBack={onBack} onArchived={jest.fn()} />,
      ));
      await screen.findByLabelText('小星 属性');
      // Issue #129: the chat itself now takes back and returns to the Bot list instead of exiting.
      await act(async () => { expect(press()).toBe(true); });
      expect(onBack).toHaveBeenCalledTimes(1);
      fireEvent.press(screen.getByLabelText('小星 属性'));
      await screen.findByLabelText('关闭属性面板');
      await act(async () => { expect(press()).toBe(true); });
      expect(screen.queryByLabelText('关闭属性面板')).toBeNull();
      expect(onBack).toHaveBeenCalledTimes(1);
      expect(press()).toBe(true);
      expect(onBack).toHaveBeenCalledTimes(2);
      expect(fake.owner.abortSubscription).not.toHaveBeenCalled();
    } finally { spy.mockRestore(); }
  });
});

describe('单聊属性面板：模型', () => {
  test('读取模型目录与当前模型；弹窗单选切换模型并提示已同步至当前会话', async () => {
    const { owner } = await openPanel();
    await screen.findByText('Qwen4-Max');
    expect(owner.listModels).toHaveBeenCalledTimes(1);
    expect(owner.getBotModel).toHaveBeenCalledWith('bot-1', { signal: expect.anything() });
    expect(screen.getByText(/当前 1M/)).toBeTruthy();
    // Opening the panel is read-only: nothing is written until the user picks a model.
    expect(owner.updateBotModel).not.toHaveBeenCalled();

    fireEvent.press(screen.getByLabelText('选择模型'));
    await screen.findByTestId('bot-model-picker');
    expect(screen.getByText('自动最大上下文 204K')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('切换模型 DeepSeek-V4-Pro'));
    await waitFor(() => expect(owner.updateBotModel).toHaveBeenCalledWith('bot-1', 'mode-b'));
    expect(await screen.findByText('模型已切换并同步至当前会话')).toBeTruthy();
    expect(screen.getByText('DeepSeek-V4-Pro')).toBeTruthy();
    expect(screen.queryByTestId('bot-model-picker')).toBeNull();
  });

  test('当前会话同步失败时如实提示，但已保存的 Bot 模型不回退', async () => {
    const { owner } = await openPanel();
    await screen.findByText('Qwen4-Max');
    owner.updateBotModel.mockResolvedValueOnce({ data: {
      model: { id: 'mode-b', contextWindow: 204000 }, sessionSync: { status: 'failed', sessionId: 'sess_1' },
    }, revision: 'r1' } as never);
    fireEvent.press(screen.getByLabelText('选择模型'));
    fireEvent.press(await screen.findByLabelText('切换模型 DeepSeek-V4-Pro'));
    expect(await screen.findByText(/当前会话同步失败/)).toBeTruthy();
    expect(screen.getByText('DeepSeek-V4-Pro')).toBeTruthy();
  });

  test('切换结果未知时进入只读核对，不自动重放写请求', async () => {
    const { owner } = await openPanel();
    await screen.findByText('Qwen4-Max');
    owner.updateBotModel.mockRejectedValueOnce(Object.assign(new Error('timeout'), { code: 'CLOUD_TIMEOUT' }));
    fireEvent.press(screen.getByLabelText('选择模型'));
    fireEvent.press(await screen.findByLabelText('切换模型 DeepSeek-V4-Pro'));
    expect(await screen.findByText(/模型更新结果待确认/)).toBeTruthy();
    await waitFor(() => expect(owner.updateBotModel).toHaveBeenCalledTimes(1));
    // While the outcome is unknown the model trigger stays closed.
    await waitFor(() => expect(screen.getByLabelText('选择模型').props.accessibilityState.disabled).toBe(true));
    fireEvent.press(screen.getByLabelText('核对模型状态'));
    await waitFor(() => expect(owner.checkBotModel).toHaveBeenCalledWith('bot-1', 'mode-b'));
    expect(await screen.findByText('已核对云端模型更新成功')).toBeTruthy();
    expect(owner.updateBotModel).toHaveBeenCalledTimes(1);
  });

  test('只读核对发现 Bot 已归档时通知会话页离开', async () => {
    const fake = fakeOwner();
    const onArchived = jest.fn();
    render(wrap(<ChatScreen owner={fake.owner} bot={chatBot} revision="r1" blocked={false} onBack={jest.fn()} onArchived={onArchived} />));
    fireEvent.press(await screen.findByLabelText('小星 属性'));
    await screen.findByText('Qwen4-Max');
    fake.owner.updateBotModel.mockRejectedValueOnce(Object.assign(new Error('unknown'), { code: 'UPDATE_OUTCOME_UNKNOWN' }));
    fake.owner.checkBotModel.mockResolvedValueOnce({ data: { model: null, archived: true, confirmed: false }, revision: 'r1' } as never);
    fireEvent.press(screen.getByLabelText('选择模型'));
    fireEvent.press(await screen.findByLabelText('切换模型 DeepSeek-V4-Pro'));
    fireEvent.press(await screen.findByLabelText('核对模型状态'));
    await waitFor(() => expect(onArchived).toHaveBeenCalledWith('bot-1'));
  });
});

describe('单聊属性面板：定时任务', () => {
  test('列出定时任务与真实连接态，暂停与恢复分别给出明确提示', async () => {
    const { owner } = await openPanel();
    await screen.findByText('每日早报');
    expect(owner.listRoutines).toHaveBeenCalledWith('bot-1', undefined, { signal: expect.anything() });
    expect(screen.getAllByText('每天 09:00 · UTC')).toHaveLength(2);
    // A paused routine says so; an enabled one shows the cloud timestamp, never a computed one.
    expect(screen.getAllByText('已暂停')).toHaveLength(1);
    expect(screen.getAllByText(/下次：/)).toHaveLength(1);
    expect(within(screen.getByTestId('bot-properties')).getByText('2')).toBeTruthy();

    fireEvent.press(screen.getByLabelText('暂停定时任务 每日早报'));
    await waitFor(() => expect(owner.pauseRoutine).toHaveBeenCalledWith('bot-1', 'r1'));
    expect(await screen.findByText('已暂停定时任务，后续计划不再触发')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('开启定时任务 周报'));
    await waitFor(() => expect(owner.resumeRoutine).toHaveBeenCalledWith('bot-1', 'r2'));
    expect(await screen.findByText('已开启定时任务，仅恢复后续计划，不补跑停用期间任务')).toBeTruthy();
    // Resuming never backfills: the cloud timestamp is formatted, never computed on the device.
    expect(screen.getByText(/下次：/)).toBeTruthy();
  });

  test('列表分页加载更多定时任务，空列表展示空态且没有新建或编辑入口', async () => {
    const fake = fakeOwner();
    fake.owner.listRoutines.mockResolvedValueOnce({ data: { items: [routine('r1', '每日早报')], nextPage: 'p2', cache }, revision: 'r1' });
    render(wrap(screenFor(fake.owner, chatBot)));
    fireEvent.press(await screen.findByLabelText('小星 属性'));
    fireEvent.press(await screen.findByLabelText('加载更多定时任务'));
    await waitFor(() => expect(fake.owner.listRoutines).toHaveBeenCalledWith('bot-1', 'p2'));
    await screen.findByText('周报');

    fake.owner.listRoutines.mockResolvedValue({ data: { items: [], nextPage: null, cache }, revision: 'r1' });
    fireEvent.press(screen.getByLabelText('关闭属性面板'));
    fireEvent.press(screen.getByLabelText('小星 属性'));
    expect(await screen.findByText('暂无定时任务')).toBeTruthy();
    for (const label of ['新建定时任务', '编辑定时任务', '删除定时任务']) expect(screen.queryByLabelText(label)).toBeNull();
  });

  test('离线缓存只读时禁用启停开关并给出提示', async () => {
    const fake = fakeOwner();
    fake.owner.listRoutines.mockResolvedValue({ data: { items: [routine('r1', '每日早报')], nextPage: null, cache: staleCache }, revision: 'r1' });
    render(wrap(screenFor(fake.owner, chatBot)));
    fireEvent.press(await screen.findByLabelText('小星 属性'));
    const toggle = await screen.findByLabelText('暂停定时任务 每日早报');
    expect(toggle.props.accessibilityState.disabled).toBe(true);
    expect(screen.getByText('当前展示离线缓存，恢复网络后可启停定时任务。')).toBeTruthy();
    fireEvent.press(toggle);
    expect(fake.owner.pauseRoutine).not.toHaveBeenCalled();
  });

  test('启停结果未知时只读核对且不重放；routine.result 流帧自动刷新列表', async () => {
    const fake = fakeOwner();
    fake.owner.pauseRoutine.mockRejectedValueOnce(Object.assign(new Error('unknown'), { code: 'UPDATE_OUTCOME_UNKNOWN' }));
    render(wrap(screenFor(fake.owner, chatBot)));
    fireEvent.press(await screen.findByLabelText('小星 属性'));
    await screen.findByText('每日早报');
    const callsBefore = fake.owner.listRoutines.mock.calls.length;
    await act(async () => {
      fake.emit?.({ event: { type: 'routine.result', sessionId: 'sess_1', eventId: 'e1', status: 'created', routine: null, error: null }, frameId: 'f1' });
    });
    await waitFor(() => expect(fake.owner.listRoutines.mock.calls.length).toBe(callsBefore + 1));

    fireEvent.press(screen.getByLabelText('暂停定时任务 每日早报'));
    expect(await screen.findByText('启停结果待确认，请先核对云端状态')).toBeTruthy();
    expect(screen.getByLabelText('暂停定时任务 每日早报').props.accessibilityState.disabled).toBe(true);
    fireEvent.press(screen.getByLabelText('核对状态'));
    await waitFor(() => expect(fake.owner.checkRoutine).toHaveBeenCalledWith('bot-1', 'r1', { operation: 'pause' }));
    expect(await screen.findByText('已确认暂停')).toBeTruthy();
    expect(fake.owner.pauseRoutine).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('开启定时任务 每日早报')).toBeTruthy();
  });
});

describe('群聊属性面板与隐私边界', () => {
  test('移除顶栏重复成员入口，统一经胶囊属性面板展示权威成员与管理入口，不请求模型或定时任务', async () => {
    const fake = fakeOwner(groupSession);
    render(wrap(screenFor(fake.owner, groupBot)));
    await waitFor(() => expect(fake.owner.subscribeSession).toHaveBeenCalledTimes(1));
    // Duplicate top-bar "成员" entry is removed to match Web/Desktop; entry goes through the Bot pill.
    expect(screen.queryByLabelText('群成员管理')).toBeNull();

    fireEvent.press(screen.getByLabelText('研发群 属性'));
    const panel = await screen.findByTestId('bot-properties');
    await screen.findByText('已归档');
    expect(screen.getByText('群聊属性')).toBeTruthy();
    expect(within(panel).getByText('小星')).toBeTruthy();
    expect(within(panel).getByText('阿月')).toBeTruthy();
    expect(within(panel).getByText('2')).toBeTruthy();
    expect(screen.queryByText('模型')).toBeNull();
    expect(screen.queryByText('定时任务')).toBeNull();
    expect(screen.queryByText('选择模型')).toBeNull();
    for (const method of ['listModels', 'getBotModel', 'listRoutines'] as const) expect(fake.owner[method]).not.toHaveBeenCalled();

    fireEvent.press(screen.getByLabelText('管理成员'));
    await screen.findByLabelText('关闭成员管理');
    // Closing the member manager returns to the properties sheet, not straight to the chat.
    fireEvent.press(screen.getByLabelText('关闭成员管理'));
    expect(screen.queryByLabelText('关闭成员管理')).toBeNull();
    expect(screen.getByLabelText('关闭属性面板')).toBeTruthy();
    expect(screen.getByText('群聊不支持切换模型；增删群成员对之后新建会话生效。')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('关闭属性面板'));
    expect(fake.owner.subscribeSession).toHaveBeenCalledTimes(1);
  });

  test('成员管理保存后属性面板回显最新权威名录', async () => {
    const fake = fakeOwner(groupSession);
    type Member = { botId: string; name: string; avatar: typeof avatar; archived: boolean };
    const roster = (members: Member[]) => ({ data: { members }, revision: 'r1' });
    // The cloud roster holds one member; 阿月 is an addable candidate Bot. The cloud list changes
    // only once the member write is confirmed, exactly as a real GET /members would.
    const single: Member[] = [{ botId: 'bot-1', name: '小星', avatar, archived: false }];
    const afterSave: Member[] = [...single, { botId: 'bot-9', name: '阿月', avatar, archived: false }];
    let cloud: Member[] = single;
    fake.owner.getGroupMembers.mockImplementation(async () => roster(cloud));
    fake.owner.listBots.mockResolvedValue({ data: { items: [chatBot2], nextPage: null, cache, previews: {} }, revision: 'r1' });
    const oneMember: Bot = { ...groupBot, members: [{ botId: 'bot-1', name: '小星', avatar, state: 'active' }] };
    const twoMembers: Bot = { ...oneMember, members: [...oneMember.members!, { botId: 'bot-9', name: '阿月', avatar, state: 'active' }] };
    fake.owner.updateGroupMembers.mockImplementation(async () => { cloud = afterSave; return { data: { bot: twoMembers }, revision: 'r1' }; });
    render(wrap(screenFor(fake.owner, oneMember)));
    fireEvent.press(await screen.findByLabelText('研发群 属性'));
    await within(await screen.findByTestId('bot-properties')).findByText('小星');
    expect(screen.queryByText('阿月')).toBeNull();

    fireEvent.press(screen.getByLabelText('管理成员'));
    await screen.findByLabelText('添加成员 阿月');
    fireEvent.press(screen.getByLabelText('添加成员 阿月'));
    fireEvent.press(screen.getByLabelText('保存成员'));
    await screen.findByText('成员已更新');
    expect(fake.owner.updateGroupMembers).toHaveBeenCalledWith('agent_group', ['bot-1', 'bot-9']);
    fireEvent.press(screen.getByLabelText('关闭成员管理'));
    // The chat screen re-reads its shared roster after the write, so the panel under the member
    // manager shows the new authoritative list without being reopened.
    await within(await screen.findByTestId('bot-properties')).findByText('阿月');
    expect(within(screen.getByTestId('bot-properties')).getByText('2')).toBeTruthy();
  });

  test('不展示定时任务正文等上游字段，深色主题下同样呈现', async () => {
    const fake = fakeOwner();
    render(wrap(screenFor(fake.owner, chatBot), true));
    fireEvent.press(await screen.findByLabelText('小星 属性'));
    await screen.findByText('每日早报');
    expect(screen.queryByText('TEST ONLY routine content')).toBeNull();
    expect(screen.queryByText(/"cron"/)).toBeNull();
    expect(screen.getByText('工作')).toBeTruthy();
  });
});

describe('属性面板触控与内联下拉规范', () => {
  test('模型触发、内联下拉选项、操作按钮与启停开关的触控高度均不小于 48', async () => {
    await openPanel();
    const trigger = await screen.findByLabelText('选择模型');
    expect(StyleSheet.flatten(trigger.props.style).minHeight).toBeGreaterThanOrEqual(48);
    const toggle = await screen.findByLabelText('暂停定时任务 每日早报');
    const track = StyleSheet.flatten(toggle.props.style);
    expect(track.height + toggle.props.hitSlop.top + toggle.props.hitSlop.bottom).toBeGreaterThanOrEqual(48);
    for (const label of ['刷新模型', '管理成员', '加载更多定时任务', '关闭属性面板']) {
      const found = screen.queryByLabelText(label);
      if (found) expect(StyleSheet.flatten(found.props.style).minHeight).toBeGreaterThanOrEqual(48);
    }
    fireEvent.press(trigger);
    await screen.findByTestId('bot-model-picker');
    expect(StyleSheet.flatten(screen.getByLabelText('切换模型 Qwen4-Max').props.style).minHeight).toBeGreaterThanOrEqual(48);
  });

  test('模型采用卡片内联下拉（不叠加 Modal），可切换收起，点击遮罩关闭底部属性面板', async () => {
    await openPanel();
    await screen.findByText('Qwen4-Max');
    const trigger = screen.getByLabelText('选择模型');
    expect(trigger.props.accessibilityState.expanded).toBe(false);
    fireEvent.press(trigger);
    await screen.findByTestId('bot-model-picker');
    expect(screen.UNSAFE_queryAllByType(Modal)).toHaveLength(0);
    expect(screen.getByLabelText('选择模型').props.accessibilityState.expanded).toBe(true);
    // Picking a model collapses the dropdown immediately and awaits the async save.
    fireEvent.press(screen.getByLabelText('切换模型 Qwen4-Max'));
    expect(screen.queryByTestId('bot-model-picker')).toBeNull();
    await waitFor(() => expect(screen.getByLabelText('选择模型').props.accessibilityState.disabled).toBe(false));
    // Re-open and collapse by tapping the trigger again.
    fireEvent.press(screen.getByLabelText('选择模型'));
    await screen.findByTestId('bot-model-picker');
    fireEvent.press(screen.getByLabelText('选择模型'));
    expect(screen.queryByTestId('bot-model-picker')).toBeNull();
    // Tapping the bottom sheet backdrop dismisses the properties sheet cleanly.
    fireEvent.press(screen.getByLabelText('关闭属性面板遮罩'));
    expect(screen.queryByLabelText('关闭属性面板')).toBeNull();
  });
});
