// Issue #129: Android back / edge swipe navigation. One BackHandler listener is active at most at
// any time (each screen owns its own), so a back press unwinds the screen's layers from the top and
// only the Bot list itself lets the system leave the app.
import React from 'react';
import { BackHandler, Modal, Platform } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import App from '../../App';
import appJson from '../../app.json';
import { createMobileOwner } from '../business/mobile-owner';
import type { BusinessOwner } from '../business/owner';
import type { Bot, ConfigState, GroupMember, Session } from '../business/types';
import { Composer } from '../components/Composer';
import { ChatScreen } from '../screens/ChatScreen';
import { HomeScreen } from '../screens/HomeScreen';
import { ThemeContext, themeOf } from '../ui/tokens';

jest.mock('../business/mobile-owner', () => ({ createMobileOwner: jest.fn() }));
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('expo-sqlite', () => ({ openDatabaseSync: jest.fn(() => { throw new Error('sqlite unavailable in back test'); }) }));
// The Android composer attachment entry needs the file-system picker module to exist.
jest.mock('expo-file-system', () => ({
  File: class MockFile { static async pickFileAsync() { return { canceled: true, result: null }; } },
  Directory: class MockDirectory {
    get exists() { return false; }
    create() { return undefined; }
    list() { return []; }
  },
  Paths: { cache: { uri: 'file:///cache' } },
}));

type BackListener = () => boolean;

/** Replaces BackHandler.addEventListener with a removable, last-in-first-out registry of listeners. */
function backRegistry() {
  const listeners: BackListener[] = [];
  const spy = jest.spyOn(BackHandler, 'addEventListener').mockImplementation(((type: string, listener: BackListener) => {
    if (type === 'hardwareBackPress') listeners.push(listener);
    return {
      remove: () => {
        const index = listeners.indexOf(listener);
        if (index !== -1) listeners.splice(index, 1);
      },
    };
  }) as never);
  return {
    active: () => listeners.length,
    /** Runs the listeners last-registered-first, as the platform does, inside act(). */
    press: () => {
      let handled = false;
      act(() => {
        for (let index = listeners.length - 1; index >= 0; index -= 1) if (listeners[index]()) { handled = true; break; }
      });
      return handled;
    },
    restore: () => spy.mockRestore(),
  };
}

const avatar = { shape: 'star', color: 'blue' };
const chatBot: Bot = { id: 'bot-1', name: '小星', avatar, group: null, kind: 'chat' };
const groupBot: Bot = {
  id: 'agent_group', name: '研发群', avatar, group: null, kind: 'group',
  members: [{ botId: 'bot-1', name: '小星', avatar, state: 'active' }],
};
const session: Session = { id: 'sess_1', botId: 'bot-1', environmentId: 'env-1', status: 'idle', archived: false, createdAt: null };
const cache = { source: 'cloud' as const, syncedAt: null, stale: false };
const members: GroupMember[] = [{ botId: 'bot-1', name: '小星', avatar, archived: false }];
const configState: ConfigState = { configured: true, revision: 'r1', sync: { status: 'none', lastSyncedAt: null } };

const insets = { top: 24, right: 0, bottom: 34, left: 0 };
const wrap = (node: React.ReactNode) => (
  <SafeAreaInsetsContext.Provider value={insets}>
    <ThemeContext.Provider value={themeOf(false)}>{node}</ThemeContext.Provider>
  </SafeAreaInsetsContext.Provider>
);

// The chat composer accepts input only after the stream reports ready, as on a device.
let stream: { onEvent: (frame: { event: { type: string; sessionId: string }; frameId: null }) => void } | null = null;
async function streamReady() {
  await waitFor(() => expect(stream).not.toBeNull());
  await act(async () => { stream!.onEvent({ event: { type: 'ready', sessionId: session.id }, frameId: null }); });
}

function chatOwner(found: Session | null = session, stale = false) {
  const owner = {
    findSession: jest.fn().mockResolvedValue({ data: { session: found, cache: { ...cache, stale } }, revision: 'r1' }),
    startSession: jest.fn(),
    getSession: jest.fn().mockResolvedValue({ data: { session: found }, revision: 'r1' }),
    getHistory: jest.fn().mockResolvedValue({ data: { items: [], nextPage: null, latestEventId: 'e0', session: found, cache }, revision: 'r1' }),
    getTimeline: jest.fn().mockResolvedValue({ data: { items: [], nextPage: null, cache }, revision: 'r1' }),
    subscribeSession: jest.fn((_id: string, _cursor: string | null, handlers: { onEvent: (frame: { event: { type: string; sessionId: string }; frameId: null }) => void }) => {
      stream = handlers;
      return new Promise<void>(() => undefined);
    }),
    sendMessage: jest.fn(), cancelSession: jest.fn(), abortSubscription: jest.fn(),
    getGroupMembers: jest.fn().mockResolvedValue({ data: { members }, revision: 'r1' }),
    updateGroupMembers: jest.fn(), checkGroupMembers: jest.fn(),
    listBots: jest.fn().mockResolvedValue({ data: { items: [chatBot], nextPage: null, cache, previews: {} }, revision: 'r1' }),
    listModels: jest.fn().mockResolvedValue({ data: { items: [
      { id: 'qwen4max', displayName: 'Qwen4-Max', contextWindow: 1000000 },
    ], defaultModelId: 'qwen4max' }, revision: 'r1' }),
    newOperationId: jest.fn(() => '44444444-4444-4444-8444-444444444444'),
    getBotModel: jest.fn().mockResolvedValue({ data: { model: null }, revision: 'r1' }),
    listRoutines: jest.fn().mockResolvedValue({ data: { items: [], nextPage: null, cache }, revision: 'r1' }),
    ensureEnvironment: jest.fn().mockResolvedValue({ data: { environment: { id: 'env', name: 'env' } }, revision: 'r1' }),
    loadCollapsedGroups: jest.fn().mockResolvedValue([]),
    saveCollapsedGroups: jest.fn().mockResolvedValue(undefined),
    createBot: jest.fn(), createGroupBot: jest.fn(),
  };
  return owner as unknown as BusinessOwner & typeof owner;
}

function renderChat(owner: BusinessOwner, bot: Bot = chatBot) {
  const onBack = jest.fn();
  render(wrap(<ChatScreen owner={owner} bot={bot} revision="r1" blocked={false} onBack={onBack} onArchived={jest.fn()} />));
  return onBack;
}

function appOwner() {
  const owner = {
    ...chatOwner(null),
    init: jest.fn(async () => configState),
    reconcile: jest.fn(async () => configState),
    onConfig: jest.fn(() => () => undefined),
    shutdown: jest.fn(async () => undefined),
    listBots: jest.fn(async () => ({ data: { items: [chatBot], nextPage: null, cache, previews: {} }, revision: 'r1' })),
    ensureEnvironment: jest.fn(async () => ({ data: { environment: { id: 'env', name: 'env' } }, revision: 'r1' })),
    loadCollapsedGroups: jest.fn(async () => []),
  };
  (createMobileOwner as jest.Mock).mockReturnValue(owner);
  return owner;
}

let back: ReturnType<typeof backRegistry>;
let platformRestore: (() => void) | null = null;
beforeEach(() => { back = backRegistry(); });
afterEach(() => { back.restore(); platformRestore?.(); platformRestore = null; });
const setPlatform = (os: 'android' | 'ios') => {
  const replaced = jest.replaceProperty(Platform, 'OS', os);
  platformRestore = () => replaced.restore();
};

describe('聊天页返回栈', () => {
  test('尚未建立会话时返回到 Bot 列表，而不是退出应用', async () => {
    const onBack = renderChat(chatOwner(null));
    await screen.findByLabelText('开始会话');
    expect(back.active()).toBe(1);
    expect(back.press()).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  test('会话仍在读取时返回到 Bot 列表', async () => {
    const owner = chatOwner();
    let resolve!: (value: unknown) => void;
    owner.findSession.mockImplementation(() => new Promise(yes => { resolve = yes; }));
    const onBack = renderChat(owner);
    await screen.findByLabelText('小星 属性');
    expect(back.press()).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(1);
    await act(async () => { resolve({ data: { session: null, cache }, revision: 'r1' }); });
  });

  test('离线缓存只读时返回到 Bot 列表', async () => {
    const onBack = renderChat(chatOwner(session, true));
    await screen.findByText(/离线缓存只读/);
    expect(back.active()).toBe(1);
    expect(back.press()).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  test('属性面板 → 聊天页：逐级返回，关闭面板不重建会话也不清空草稿', async () => {
    const owner = chatOwner();
    const onBack = renderChat(owner);
    await waitFor(() => expect(owner.subscribeSession).toHaveBeenCalledTimes(1));
    fireEvent.changeText(screen.getByLabelText('消息'), '保留这段草稿');
    fireEvent.press(screen.getByLabelText('小星 属性'));
    await screen.findByLabelText('关闭属性面板');
    expect(back.press()).toBe(true);
    expect(screen.queryByLabelText('关闭属性面板')).toBeNull();
    expect(onBack).not.toHaveBeenCalled();
    expect(screen.getByLabelText('消息').props.value).toBe('保留这段草稿');
    expect(back.press()).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(owner.subscribeSession).toHaveBeenCalledTimes(1);
    expect(owner.abortSubscription).not.toHaveBeenCalled();
  });
});

describe('聊天页 Composer 内联浮层', () => {
  test('Composer 通过 ref 关闭附件菜单，再次调用返回 false', () => {
    const dismissPopoverRef = { current: null as (() => boolean) | null };
    render(wrap(<Composer draft="" onDraft={jest.fn()} onSend={jest.fn()} onCancel={jest.fn()} ready busy={false} canceling={false}
      onPickImage={jest.fn()} onPickFile={jest.fn()} dismissPopoverRef={dismissPopoverRef} />));
    expect(dismissPopoverRef.current).not.toBeNull();
    expect(dismissPopoverRef.current!()).toBe(false);
    fireEvent.press(screen.getByLabelText('添加附件'));
    expect(screen.getByTestId('attachment-menu')).toBeTruthy();
    act(() => { expect(dismissPopoverRef.current!()).toBe(true); });
    expect(screen.queryByTestId('attachment-menu')).toBeNull();
    expect(dismissPopoverRef.current!()).toBe(false);
  });

  test('Composer 通过 ref 关闭 @ 成员选择浮层；卸载后清空 ref', () => {
    const dismissPopoverRef = { current: null as (() => boolean) | null };
    const view = render(wrap(<Composer draft="" onDraft={jest.fn()} onSend={jest.fn()} onCancel={jest.fn()} ready busy={false} canceling={false}
      mentionCandidates={[{ botId: 'bot-1', name: '小星', avatar, archived: false }]} dismissPopoverRef={dismissPopoverRef} />));
    fireEvent.press(screen.getByLabelText('选择群成员'));
    expect(screen.getByTestId('mention-picker')).toBeTruthy();
    act(() => { expect(dismissPopoverRef.current!()).toBe(true); });
    expect(screen.queryByTestId('mention-picker')).toBeNull();
    view.unmount();
    expect(dismissPopoverRef.current).toBeNull();
  });

  test('Android 聊天页先关附件菜单，草稿保留，再返回 Bot 列表', async () => {
    setPlatform('android');
    const onBack = renderChat(chatOwner());
    await screen.findByLabelText('添加附件');
    await streamReady();
    await waitFor(() => expect(screen.getByLabelText('添加附件').props.accessibilityState.disabled).toBe(false));
    fireEvent.changeText(screen.getByLabelText('消息'), '草稿内容');
    fireEvent.press(screen.getByLabelText('添加附件'));
    await screen.findByTestId('attachment-menu');
    expect(back.press()).toBe(true);
    expect(screen.queryByTestId('attachment-menu')).toBeNull();
    expect(onBack).not.toHaveBeenCalled();
    expect(screen.getByLabelText('消息').props.value).toBe('草稿内容');
    expect(back.press()).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  test('群聊 @ 成员选择浮层打开时返回只关闭浮层', async () => {
    const onBack = renderChat(chatOwner(), groupBot);
    await screen.findByLabelText('选择群成员');
    fireEvent.press(screen.getByLabelText('选择群成员'));
    await screen.findByTestId('mention-picker');
    expect(back.press()).toBe(true);
    expect(screen.queryByTestId('mention-picker')).toBeNull();
    expect(onBack).not.toHaveBeenCalled();
    expect(back.press()).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

describe('聊天页群成员管理浮层', () => {
  test('从顶栏打开：返回关闭成员管理并回到聊天页', async () => {
    const onBack = renderChat(chatOwner(), groupBot);
    fireEvent.press(await screen.findByLabelText('群成员管理'));
    await screen.findByLabelText('关闭成员管理');
    expect(back.press()).toBe(true);
    expect(screen.queryByLabelText('关闭成员管理')).toBeNull();
    expect(onBack).not.toHaveBeenCalled();
    expect(back.press()).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  test('从属性面板打开：返回先关成员管理回到属性面板，再关面板，最后回到 Bot 列表', async () => {
    const onBack = renderChat(chatOwner(), groupBot);
    fireEvent.press(await screen.findByLabelText('研发群 属性'));
    await screen.findByLabelText('管理成员');
    fireEvent.press(screen.getByLabelText('管理成员'));
    await screen.findByLabelText('关闭成员管理');
    expect(back.press()).toBe(true);
    expect(screen.queryByLabelText('关闭成员管理')).toBeNull();
    expect(screen.getByLabelText('关闭属性面板')).toBeTruthy();
    expect(onBack).not.toHaveBeenCalled();
    expect(back.press()).toBe(true);
    expect(screen.queryByLabelText('关闭属性面板')).toBeNull();
    expect(back.press()).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  test('保存进行中：返回被消费但成员管理保持打开，保存结束后可关闭', async () => {
    const owner = chatOwner();
    let finish!: (value: unknown) => void;
    owner.updateGroupMembers.mockImplementation(() => new Promise(yes => { finish = yes; }));
    const onBack = renderChat(owner, groupBot);
    // 阿月 is an addable candidate Bot, so adding it makes the target differ from the cloud roster.
    owner.listBots.mockResolvedValue({ data: { items: [{ ...chatBot, id: 'bot-9', name: '阿月' }], nextPage: null, cache, previews: {} }, revision: 'r1' });
    fireEvent.press(await screen.findByLabelText('群成员管理'));
    fireEvent.press(await screen.findByLabelText('添加成员 阿月'));
    fireEvent.press(screen.getByLabelText('保存成员'));
    await waitFor(() => expect(owner.updateGroupMembers).toHaveBeenCalledWith('agent_group', ['bot-1', 'bot-9']));
    // A second back press during the save must not close the manager.
    expect(back.press()).toBe(true);
    expect(back.press()).toBe(true);
    expect(screen.getByLabelText('关闭成员管理')).toBeTruthy();
    expect(onBack).not.toHaveBeenCalled();
    await act(async () => {
      finish({ data: { bot: { ...groupBot, members: [...groupBot.members!, { botId: 'bot-9', name: '阿月', avatar, state: 'active' }] } }, revision: 'r1' });
    });
    await screen.findByText('成员已更新');
    expect(back.press()).toBe(true);
    expect(screen.queryByLabelText('关闭成员管理')).toBeNull();
    expect(onBack).not.toHaveBeenCalled();
    expect(back.press()).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

describe('主界面子页', () => {
  test('创建 Bot 页：返回关闭子页回到 Bot 列表；主界面本体不拦截', async () => {
    const owner = chatOwner(null);
    render(wrap(<HomeScreen owner={owner} revision="r1" onOpenChat={jest.fn()} onOpenConfig={jest.fn()} />));
    fireEvent.press(await screen.findByLabelText('创建 Bot'));
    await screen.findByLabelText('Bot 名字');
    expect(back.active()).toBe(1);
    expect(back.press()).toBe(true);
    expect(screen.queryByLabelText('Bot 名字')).toBeNull();
    expect(await screen.findByLabelText('选择 小星')).toBeTruthy();
    // Back on the list itself is left to the system (the app goes to the background or exits).
    expect(back.active()).toBe(1);
    expect(back.press()).toBe(false);
  });

  test('创建 Bot 页的模型弹窗先由原生 Modal 消费返回，子页保持打开', async () => {
    const owner = chatOwner(null);
    render(wrap(<HomeScreen owner={owner} revision="r1" onOpenChat={jest.fn()} onOpenConfig={jest.fn()} />));
    fireEvent.press(await screen.findByLabelText('创建 Bot'));
    fireEvent.press(await screen.findByLabelText('模型'));
    // HomeScreen renders its dialogs as Modal too; only the model picker is visible.
    const picker = () => screen.UNSAFE_getAllByType(Modal).find(node => node.props.visible);
    await waitFor(() => expect(picker()).toBeTruthy());
    // A native Modal takes Android back itself through onRequestClose; the BackHandler below is not reached.
    act(() => { picker()!.props.onRequestClose(); });
    expect(picker()).toBeUndefined();
    expect(screen.getByLabelText('Bot 名字')).toBeTruthy();
    expect(back.press()).toBe(true);
    expect(screen.queryByLabelText('Bot 名字')).toBeNull();
  });

  test('新建群聊页：返回关闭子页回到 Bot 列表', async () => {
    const owner = chatOwner(null);
    render(wrap(<HomeScreen owner={owner} revision="r1" onOpenChat={jest.fn()} onOpenConfig={jest.fn()} />));
    fireEvent.press(await screen.findByLabelText('新建群聊'));
    await screen.findByLabelText('群聊名字');
    expect(back.press()).toBe(true);
    expect(screen.queryByLabelText('群聊名字')).toBeNull();
    expect(await screen.findByLabelText('选择 小星')).toBeTruthy();
    expect(back.press()).toBe(false);
  });
});

describe('App 全路由返回栈', () => {
  test('启动恢复态与未配置初始页不拦截返回，交由系统退出', async () => {
    const owner = appOwner();
    let resolve!: (state: ConfigState) => void;
    owner.init.mockImplementation(() => new Promise(yes => { resolve = yes; }));
    render(<App />);
    expect(screen.getByText('正在检查并自动恢复连接…')).toBeTruthy();
    expect(back.active()).toBe(0);
    expect(back.press()).toBe(false);
    await act(async () => {
      resolve({ ...configState, configured: false, revision: 'startup' });
    });
    await screen.findByLabelText('PAT');
    expect(back.active()).toBe(0);
    expect(back.press()).toBe(false);
  });

  test('设置页返回主界面；主界面、子页与聊天页全程至多一个返回监听', async () => {
    appOwner();
    render(<App />);
    const row = () => screen.findByLabelText('选择 小星');
    await row();
    expect(back.active()).toBe(1);
    expect(back.press()).toBe(false);

    fireEvent.press(screen.getByLabelText('设置'));
    await screen.findByLabelText('返回 Bot 列表');
    expect(back.active()).toBe(1);
    expect(back.press()).toBe(true);
    expect(screen.queryByLabelText('返回 Bot 列表')).toBeNull();
    await row();

    fireEvent.press(screen.getByLabelText('创建 Bot'));
    await screen.findByLabelText('Bot 名字');
    expect(back.active()).toBe(1);
    expect(back.press()).toBe(true);
    await row();

    fireEvent.press(screen.getByLabelText('新建群聊'));
    await screen.findByLabelText('群聊名字');
    expect(back.active()).toBe(1);
    expect(back.press()).toBe(true);
    await row();

    fireEvent.press(screen.getByLabelText('选择 小星'));
    await screen.findByLabelText('小星 属性');
    expect(back.active()).toBe(1);
    fireEvent.press(screen.getByLabelText('小星 属性'));
    await screen.findByLabelText('关闭属性面板');
    expect(back.active()).toBe(1);
    expect(back.press()).toBe(true);
    expect(screen.queryByLabelText('关闭属性面板')).toBeNull();
    // Still on the chat: the next back press is the one that returns to the Bot list.
    expect(screen.getByLabelText('小星 属性')).toBeTruthy();
    expect(back.press()).toBe(true);
    await row();
    expect(back.active()).toBe(1);
    expect(back.press()).toBe(false);
  });
});

describe('Android 配置', () => {
  test('app.json 显式关闭预测性返回手势，Android 16 下返回事件仍到达 BackHandler', () => {
    expect(appJson.expo.android.predictiveBackGestureEnabled).toBe(false);
    expect(Object.keys(appJson.expo.android).sort()).toEqual(['package', 'predictiveBackGestureEnabled', 'versionCode']);
    // iOS keeps its pinned configuration contract (ios-app-config.test.ts).
    expect(Object.keys(appJson.expo.ios).sort()).toEqual(['bundleIdentifier', 'supportsTablet']);
  });

  test('iOS 仍注册监听但不改变行为：聊天页返回栈逻辑与平台无关', async () => {
    setPlatform('ios');
    const onBack = renderChat(chatOwner(null));
    await screen.findByLabelText('开始会话');
    expect(screen.queryByLabelText('添加附件')).toBeNull();
    expect(back.active()).toBe(1);
    expect(back.press()).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
