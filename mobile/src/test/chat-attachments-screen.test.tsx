// Issue #116: the attachment entry is wired only on Android. iOS keeps the text composer and the
// same permission surface; the Android screen also clears orphaned temporary copies on entry.
import React from 'react';
import { Platform } from 'react-native';
import { render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import type { BusinessOwner } from '../business/owner';
import type { Bot, Session } from '../business/types';
import { ChatScreen } from '../screens/ChatScreen';
import { ThemeContext, themeOf } from '../ui/tokens';

const fsState = { listed: [] as { uri: string; deleted: boolean }[], created: 0, picks: [] as unknown[] };

jest.mock('expo-file-system', () => {
  class MockEntry {
    uri: string;
    deleted = false;
    constructor(uri: string) { this.uri = uri; }
    delete() { this.deleted = true; fsState.listed = fsState.listed.filter(entry => entry !== (this as unknown as { uri: string; deleted: boolean })); }
  }
  return {
    File: class MockFile {
      static async pickFileAsync(options: unknown) { fsState.picks.push(options); return { canceled: true, result: null }; }
    },
    Directory: class MockDirectory {
      constructor(_base: unknown, name: unknown) { if (name !== 'qoderbot-draft-attachments') throw new Error('unexpected directory'); }
      get exists() { return true; }
      create() { fsState.created += 1; }
      list() { return fsState.listed; }
    },
    Paths: { cache: { uri: 'file:///cache' } },
    __entry: (uri: string) => new MockEntry(uri),
  };
});

const avatar = { shape: 'star', color: 'blue' };
const bot: Bot = { id: 'bot-1', name: '小星', avatar, group: null, kind: 'chat' };
const session: Session = { id: 'sess_1', botId: 'bot-1', environmentId: 'env-1', status: 'idle', archived: false, createdAt: null };
const cache = { source: 'cloud' as const, syncedAt: null, stale: false };

function fakeOwner() {
  const owner = {
    newOperationId: jest.fn(() => '33333333-3333-4333-8333-333333333333'),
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
  return owner as unknown as BusinessOwner & typeof owner;
}

function renderChat() {
  render(
    <SafeAreaInsetsContext.Provider value={{ top: 24, right: 0, bottom: 34, left: 0 }}>
      <ThemeContext.Provider value={themeOf(false)}>
        <ChatScreen owner={fakeOwner()} bot={bot} revision="r1" blocked={false} onBack={jest.fn()} onArchived={jest.fn()} />
      </ThemeContext.Provider>
    </SafeAreaInsetsContext.Provider>,
  );
}

describe('ChatScreen attachment entry by platform', () => {
  let platformRestore: (() => void) | null = null;
  const setPlatform = (os: 'android' | 'ios') => {
    const replaced = jest.replaceProperty(Platform, 'OS', os);
    platformRestore = () => replaced.restore();
  };
  afterEach(() => { platformRestore?.(); platformRestore = null; fsState.listed = []; });

  test('iOS has no attachment entry', async () => {
    setPlatform('ios');
    renderChat();
    await screen.findByTestId('composer-card');
    expect(screen.queryByLabelText('添加附件')).toBeNull();
    expect(screen.queryByTestId('attachment-chips')).toBeNull();
  });

  test('Android shows the attachment entry and clears orphaned copies from an earlier run', async () => {
    setPlatform('android');
    const orphan = (jest.requireMock('expo-file-system') as { __entry: (uri: string) => { uri: string; deleted: boolean } }).__entry('file:///cache/qoderbot-draft-attachments/orphan.tmp');
    fsState.listed = [orphan];
    renderChat();
    await screen.findByTestId('composer-card');
    expect(await screen.findByLabelText('添加附件')).toBeTruthy();
    await waitFor(() => expect(orphan.deleted).toBe(true));
    expect(fsState.listed).toEqual([]);
    expect(fsState.created).toBe(0);
    expect(fsState.picks).toEqual([]);
  });
});
