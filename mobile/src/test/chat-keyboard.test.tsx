// F1 regression (Issue #64 / PR #75): Android edge-to-edge ignores adjustResize, so the chat
// screen must consume keyboard events via KeyboardAvoidingView padding to keep the composer
// and the group @ picker above the IME. iOS padding behavior must stay unchanged.
import React from 'react';
import { Keyboard, KeyboardAvoidingView, Platform, StyleSheet } from 'react-native';
import { fireEvent, render, screen, waitFor, act } from '@testing-library/react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import type { BusinessOwner } from '../business/owner';
import type { Bot, Session, StreamFrame } from '../business/types';
import { ChatScreen } from '../screens/ChatScreen';
import { ThemeContext, palette } from '../ui/tokens';

const avatar = { shape: 'star', color: 'blue' };
const chatBot: Bot = { id: 'bot-1', name: '小星', avatar, group: null, kind: 'chat' };
const groupBot: Bot = {
  id: 'agent_group', name: '研发群', avatar, group: null, kind: 'group',
  members: [{ botId: 'bot-1', name: '小星', avatar, state: 'active' }],
};
const cache = { source: 'cloud' as const, syncedAt: null, stale: false };
const insets = { top: 24, right: 0, bottom: 34, left: 0 };

const wrap = (node: React.ReactNode) => (
  <SafeAreaInsetsContext.Provider value={insets}>
    <ThemeContext.Provider value={{ dark: false, p: palette(false) }}>{node}</ThemeContext.Provider>
  </SafeAreaInsetsContext.Provider>
);

function fakeOwner() {
  const session: Session = { id: 'sess_k', botId: 'agent_group', environmentId: 'env-1', status: 'idle', archived: false, createdAt: null };
  const owner = {
    newOperationId: jest.fn(() => '33333333-3333-4333-8333-333333333333'),
    getGroupMembers: jest.fn().mockResolvedValue({ data: { members: [{ botId: 'bot-1', name: '小星', avatar, archived: false }] }, revision: 'r1' }),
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

function renderChat(bot: Bot) {
  const fake = fakeOwner();
  render(wrap(<ChatScreen owner={fake.owner} bot={bot} revision="r1" blocked={false} onBack={jest.fn()} onArchived={jest.fn()} />));
  return fake;
}

describe('ChatScreen 键盘 inset 适配（F1）', () => {
  let platformRestore: (() => void) | null = null;
  const setPlatform = (os: 'android' | 'ios') => {
    const replaced = jest.replaceProperty(Platform, 'OS', os);
    platformRestore = () => replaced.restore();
  };
  afterEach(() => { platformRestore?.(); platformRestore = null; });

  test('Android 群聊页 KeyboardAvoidingView 启用 padding（修复前为 undefined）', async () => {
    setPlatform('android');
    renderChat(groupBot);
    await waitFor(() => expect(screen.UNSAFE_getByType(KeyboardAvoidingView)).toBeTruthy());
    expect(screen.UNSAFE_getByType(KeyboardAvoidingView).props.behavior).toBe('padding');
  });

  test('Android 单聊页同样启用 padding（单聊/群聊同一路径）', async () => {
    setPlatform('android');
    renderChat(chatBot);
    await waitFor(() => expect(screen.UNSAFE_getByType(KeyboardAvoidingView)).toBeTruthy());
    expect(screen.UNSAFE_getByType(KeyboardAvoidingView).props.behavior).toBe('padding');
  });

  test('iOS 保持现行 padding 行为不变', async () => {
    setPlatform('ios');
    renderChat(groupBot);
    await waitFor(() => expect(screen.UNSAFE_getByType(KeyboardAvoidingView)).toBeTruthy());
    expect(screen.UNSAFE_getByType(KeyboardAvoidingView).props.behavior).toBe('padding');
  });

  test('Android 键盘弹起时容器底部 padding 等于键盘遮挡高度，收起归零，@ 浮层随容器上移', async () => {
    setPlatform('android');
    const listeners = new Map<string, (event: unknown) => void>();
    const spy = jest.spyOn(Keyboard, 'addListener').mockImplementation(((type: string, handler: (event: unknown) => void) => {
      listeners.set(type, handler);
      return { remove: () => listeners.delete(type) };
    }) as never);
    try {
      renderChat(groupBot);
      await waitFor(() => expect(listeners.has('keyboardDidShow')).toBe(true));
      const kav = screen.UNSAFE_getByType(KeyboardAvoidingView);
      const host = kav.children[0];
      expect(typeof host).not.toBe('string');
      // 容器全屏（edge-to-edge），高 800；键盘顶边 screenY=500 → 遮挡 300。
      fireEvent(host as never, 'layout', { persist: () => {}, nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } } });
      await act(async () => {
        listeners.get('keyboardDidShow')?.({
          duration: 0, easing: undefined, startCoordinates: null, isEventFromThisApp: true,
          endCoordinates: { screenY: 500, height: 300, width: 400 },
        });
      });
      expect(StyleSheet.flatten((kav.children[0] as { props: { style: never } }).props.style).paddingBottom).toBe(300);

      // 群聊 @ 浮层位于同一容器子树内，随 padding 一起抬升，不被键盘遮挡。
      fireEvent.changeText(screen.getByLabelText('消息'), '@');
      expect(screen.getByTestId('mention-picker')).toBeTruthy();
      expect(kav.findAll((node: { type: unknown; props?: { testID?: string } }) => typeof node.type === 'string' && node.props?.testID === 'mention-picker')).toHaveLength(1);
      expect(StyleSheet.flatten((kav.children[0] as { props: { style: never } }).props.style).paddingBottom).toBe(300);

      await act(async () => {
        listeners.get('keyboardDidHide')?.({
          duration: 0, easing: undefined, startCoordinates: null, isEventFromThisApp: true,
          endCoordinates: { screenY: 800, height: 0, width: 400 },
        });
      });
      expect(StyleSheet.flatten((kav.children[0] as { props: { style: never } }).props.style).paddingBottom).toBe(0);
    } finally {
      spy.mockRestore();
    }
  });
});