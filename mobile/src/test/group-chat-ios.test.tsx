// C165 (Issue #65): iOS group-chat platform adaptation regressions — create-page keyboard
// avoidance, IME composition safety, @ picker lift/insert, list tap persistence and member
// overlay keyboard dismissal. Android behavior must stay unchanged (C164 contract).
import React, { useState } from 'react';
import { FlatList, Keyboard, KeyboardAvoidingView, Platform, ScrollView, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import type { BusinessOwner } from '../business/owner';
import type { Bot, Session } from '../business/types';
import { ChatScreen } from '../screens/ChatScreen';
import { CreateGroupScreen } from '../screens/CreateGroupScreen';
import { Composer, type MentionCandidate } from '../components/Composer';
import { MessageList } from '../components/MessageList';
import { ThemeContext, themeOf } from '../ui/tokens';
import type { Message } from '../types';

const avatar = { shape: 'star', color: 'blue' };
const memberBot: Bot = { id: 'bot-1', name: '小星', avatar, group: null, kind: 'chat' };
const groupBot: Bot = {
  id: 'agent_group', name: '研发群', avatar, group: null, kind: 'group',
  members: [{ botId: 'bot-1', name: '小星', avatar, state: 'active' }],
};
const cache = { source: 'cloud' as const, syncedAt: null, stale: false };
const insets = { top: 47, right: 0, bottom: 34, left: 0 };
const candidates: MentionCandidate[] = [{ botId: 'bot-1', name: '小星', avatar, archived: false }];

const wrap = (node: React.ReactNode) => (
  <SafeAreaInsetsContext.Provider value={insets}>
    <ThemeContext.Provider value={themeOf(false)}>{node}</ThemeContext.Provider>
  </SafeAreaInsetsContext.Provider>
);

function fakeOwner() {
  const session: Session = { id: 'sess_k', botId: 'agent_group', environmentId: 'env-1', status: 'idle', archived: false, createdAt: null };
  const owner = {
    newOperationId: jest.fn(() => '33333333-3333-4333-8333-333333333333'),
    getGroupMembers: jest.fn().mockResolvedValue({ data: { members: [{ botId: 'bot-1', name: '小星', avatar, archived: false }] }, revision: 'r1' }),
    listBots: jest.fn().mockResolvedValue({ data: { items: [memberBot], nextPage: null }, revision: 'r1' }),
    findSession: jest.fn().mockResolvedValue({ data: { session, cache }, revision: 'r1' }),
    startSession: jest.fn(),
    getSession: jest.fn().mockResolvedValue({ data: { session }, revision: 'r1' }),
    getHistory: jest.fn().mockResolvedValue({ data: { items: [], nextPage: null, latestEventId: 'e0', session, cache }, revision: 'r1' }),
    getTimeline: jest.fn().mockResolvedValue({ data: { items: [], nextPage: null, cache }, revision: 'r1' }),
    subscribeSession: jest.fn(() => new Promise<void>(() => {})),
    sendMessage: jest.fn(),
    cancelSession: jest.fn(),
    abortSubscription: jest.fn(),
  };
  return { owner: owner as unknown as BusinessOwner & typeof owner, session };
}

async function renderChat() {
  const fake = fakeOwner();
  render(wrap(<ChatScreen owner={fake.owner} bot={groupBot} revision="r1" blocked={false} onBack={jest.fn()} onArchived={jest.fn()} />));
  await waitFor(() => expect(screen.getByLabelText('消息')).toBeTruthy());
  // 等群成员名录异步落定，避免 act 外状态更新警告。
  await act(async () => { await Promise.resolve(); });
  return fake;
}

function renderCreateGroup() {
  render(wrap(<CreateGroupScreen onCreate={jest.fn()} onClose={jest.fn()} busy={false} error={null}
    candidates={[memberBot]} hasMore={false} loadingMore={false} onLoadMore={jest.fn()} />));
}

// 模拟键盘事件：iOS KAV 消费 keyboardWillShow/WillHide，Android 消费 keyboardDidShow/DidHide。
function mockKeyboardEvents() {
  const listeners = new Map<string, (event: unknown) => void>();
  const spy = jest.spyOn(Keyboard, 'addListener').mockImplementation(((type: string, handler: (event: unknown) => void) => {
    listeners.set(type, handler);
    return { remove: () => listeners.delete(type) };
  }) as never);
  const show = async (screenY: number, height: number) => {
    const event = {
      duration: 0, easing: undefined, startCoordinates: null, isEventFromThisApp: true,
      endCoordinates: { screenY, height, width: 400 },
    };
    await act(async () => {
      const handler = listeners.get('keyboardWillShow') ?? listeners.get('keyboardDidShow');
      handler?.(event);
    });
  };
  return { spy, listeners, show };
}

const kavPadding = (kav: { children: readonly unknown[] }) =>
  StyleSheet.flatten((kav.children[0] as { props: { style: never } }).props.style).paddingBottom;

describe('C165 iOS 群聊平台适配', () => {
  let platformRestore: (() => void) | null = null;
  const setPlatform = (os: 'android' | 'ios') => {
    const replaced = jest.replaceProperty(Platform, 'OS', os);
    platformRestore = () => replaced.restore();
  };
  afterEach(() => { platformRestore?.(); platformRestore = null; });

  test('AC-1 iOS 创建群聊页由 padding KAV 包裹 ScrollView，键盘弹起时底部内容可避让', async () => {
    setPlatform('ios');
    const keyboard = mockKeyboardEvents();
    try {
      renderCreateGroup();
      const kav = screen.UNSAFE_getByType(KeyboardAvoidingView);
      expect(kav.props.behavior).toBe('padding');
      expect(kav.findAll((node: { type: unknown }) => node.type === ScrollView)).toHaveLength(1);
      const host = kav.children[0];
      fireEvent(host as never, 'layout', { persist: () => {}, nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } } });
      await keyboard.show(500, 300);
      expect(kavPadding(kav)).toBe(300);
    } finally { keyboard.spy.mockRestore(); }
  });

  test('AC-1 Android 创建群聊页 KAV behavior 保持 undefined（C164 零退化）', () => {
    setPlatform('android');
    renderCreateGroup();
    expect(screen.UNSAFE_getByType(KeyboardAvoidingView).props.behavior).toBeUndefined();
  });

  test('AC-2 iOS 键盘弹起时 @ 浮层位于 KAV 子树随容器抬升，点选成员插入 @名字 并关闭浮层', async () => {
    setPlatform('ios');
    const keyboard = mockKeyboardEvents();
    try {
      await renderChat();
      const kav = screen.UNSAFE_getByType(KeyboardAvoidingView);
      fireEvent(kav.children[0] as never, 'layout', { persist: () => {}, nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } } });
      await keyboard.show(500, 300);
      expect(kavPadding(kav)).toBe(300);

      fireEvent.changeText(screen.getByLabelText('消息'), '@');
      await act(async () => { await Promise.resolve(); });
      expect(screen.getByTestId('mention-picker')).toBeTruthy();
      expect(kav.findAll((node: { type: unknown; props?: { testID?: string } }) => typeof node.type === 'string' && node.props?.testID === 'mention-picker')).toHaveLength(1);
      expect(kavPadding(kav)).toBe(300);

      fireEvent.press(screen.getByLabelText('提及 小星'));
      expect(screen.getByLabelText('消息').props.value).toBe('@小星 ');
      expect(screen.queryByTestId('mention-picker')).toBeNull();
    } finally { keyboard.spy.mockRestore(); }
  });

  test('AC-5 iOS 键盘弹起时经顶部胶囊打开属性与成员管理浮层会收起键盘', async () => {
    setPlatform('ios');
    const keyboard = mockKeyboardEvents();
    const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
    try {
      await renderChat();
      const kav = screen.UNSAFE_getByType(KeyboardAvoidingView);
      fireEvent(kav.children[0] as never, 'layout', { persist: () => {}, nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } } });
      await keyboard.show(500, 300);
      fireEvent.press(screen.getByLabelText('研发群 属性'));
      expect(dismiss).toHaveBeenCalled();
      fireEvent.press(await screen.findByLabelText('管理成员'));
      await waitFor(() => expect(screen.getByLabelText('关闭成员管理')).toBeTruthy());
    } finally { dismiss.mockRestore(); keyboard.spy.mockRestore(); }
  });

  test('AC-4 消息列表 keyboardShouldPersistTaps=handled（iOS 与 Android 一致，键盘弹起可点按加载更早）', () => {
    const messages: Message[] = [{ id: 'm1', sessionId: 's', role: 'user', text: '早', createdAt: null }];
    for (const os of ['ios', 'android'] as const) {
      setPlatform(os);
      const onLoadOlder = jest.fn();
      const view = render(wrap(<MessageList messages={messages} nextPage="p1" onLoadOlder={onLoadOlder} />));
      const list = screen.UNSAFE_getByType(FlatList);
      expect(list.props.keyboardShouldPersistTaps).toBe('handled');
      fireEvent.press(screen.getByLabelText('加载更早消息'));
      expect(onLoadOlder).toHaveBeenCalledWith('p1');
      view.unmount();
      platformRestore?.(); platformRestore = null;
    }
  });
});

// AC-3：受控 Composer  harness，模拟 iOS 拼音组合态（marked text 增量替换）。
function ComposerHarness({ onDraft }: { onDraft: (value: string) => void }) {
  const [draft, setDraft] = useState('');
  return <Composer draft={draft} onDraft={value => { onDraft(value); setDraft(value); }}
    onSend={jest.fn()} onCancel={jest.fn()} ready busy={false} canceling={false} mentionCandidates={candidates} />;
}

describe('C165 iOS 中文 IME 组合态 @ 触发', () => {
  let platformRestore: (() => void) | null = null;
  beforeEach(() => {
    const replaced = jest.replaceProperty(Platform, 'OS', 'ios');
    platformRestore = () => replaced.restore();
  });
  afterEach(() => { platformRestore?.(); platformRestore = null; });

  test('AC-3 组合态期间不重写受控 value、不误触发浮层；组合结束后 ASCII @ 正常触发并可点选插入', () => {
    const onDraft = jest.fn();
    render(wrap(<ComposerHarness onDraft={onDraft} />));
    const input = screen.getByLabelText('消息');
    // iOS 拼音 marked text 序列：n → ni → nih → 你（逐次替换，未提交）。
    for (const marked of ['n', 'ni', 'nih', '你']) {
      fireEvent.changeText(input, marked);
      expect(screen.queryByTestId('mention-picker')).toBeNull();
    }
    expect(onDraft.mock.calls.map(call => call[0])).toEqual(['n', 'ni', 'nih', '你']);
    expect(input.props.value).toBe('你');
    // 组合结束后输入 ASCII @：浮层打开，点选成员在已提交文本后插入。
    fireEvent.changeText(input, '你@');
    expect(screen.getByTestId('mention-picker')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('提及 小星'));
    expect(input.props.value).toBe('你@小星 ');
    expect(screen.queryByTestId('mention-picker')).toBeNull();
  });

  test('AC-3 全角 ＠ 不触发浮层；组合态替换掉触发位 @ 时浮层关闭', () => {
    render(wrap(<ComposerHarness onDraft={jest.fn()} />));
    const input = screen.getByLabelText('消息');
    fireEvent.changeText(input, '＠');
    expect(screen.queryByTestId('mention-picker')).toBeNull();
    fireEvent.changeText(input, '＠@');
    expect(screen.getByTestId('mention-picker')).toBeTruthy();
    // 组合态提交把触发位字符替换掉：浮层必须关闭，不残留错误触发位。
    fireEvent.changeText(input, '你好');
    expect(screen.queryByTestId('mention-picker')).toBeNull();
  });
});