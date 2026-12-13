jest.mock('expo-crypto', () => ({ randomUUID: () => '11111111-1111-4111-8111-111111111111' }));
jest.mock('expo-sqlite', () => {
  const { DatabaseSync } = require('node:sqlite');
  return {
    openDatabaseSync: () => {
      const database = new DatabaseSync(':memory:');
      return {
        execSync: (sql: string) => database.exec(sql),
        runSync: (sql: string, params?: unknown[]) => database.prepare(sql).run(...((params ?? []) as never[])),
        getFirstSync: (sql: string, params?: unknown[]) => database.prepare(sql).get(...((params ?? []) as never[])),
        getAllSync: (sql: string, params?: unknown[]) => database.prepare(sql).all(...((params ?? []) as never[])),
        closeSync: () => database.close(),
      };
    },
  };
});

import { BusinessOwner } from '../business/owner';
import { openPatCache } from '../business/sqlite-cache';
import type { ConfigState, Message, SendResult } from '../business/types';

const config = (revision: string): ConfigState => ({ configured: true, revision, sync: { status: 'ok', lastSyncedAt: null } });

async function connected() {
  const execute = jest.fn();
  const owner = new BusinessOwner({ execute, subscribe: jest.fn(), shutdown: jest.fn().mockResolvedValue(undefined) } as never);
  execute.mockResolvedValueOnce({ data: config('r1'), revision: 'r1' });
  await owner.init();
  return { owner, execute };
}

describe('mobile group stream transport adaptation', () => {
  test('sendMessage forwards optional mentions and omits them when absent', async () => {
    const { owner, execute } = await connected();
    const userMessage: Message = { id: 'evt_u', sessionId: 'sess_g', role: 'user', text: '请回答', images: [], createdAt: null, speaker: null };
    const result: SendResult = { userMessage };
    execute.mockResolvedValue({ data: result, revision: 'r1' });
    await owner.sendMessage('sess_g', '请回答', ['agent_alice']);
    expect(execute).toHaveBeenLastCalledWith('sendMessage', { sessionId: 'sess_g', text: '请回答', mentions: ['agent_alice'] }, { revision: 'r1' });
    await owner.sendMessage('sess_g', '普通');
    expect(execute).toHaveBeenLastCalledWith('sendMessage', { sessionId: 'sess_g', text: '普通' }, { revision: 'r1' });
  });

  test('group assistant message carries a nullable authoritative speaker', async () => {
    const { owner, execute } = await connected();
    const member: Message = { id: 'evt_a', sessionId: 'sess_g', role: 'assistant', text: 'alice 的回答', images: [], createdAt: null,
      speaker: { botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, archived: false } };
    execute.mockResolvedValueOnce({ data: { items: [member], nextPage: null, latestEventId: 'evt_a', session: { id: 'sess_g', botId: 'agent_group', environmentId: 'env', status: 'idle', archived: false, createdAt: null } }, revision: 'r1' });
    const page = await owner.getHistory('sess_g');
    expect(page.data.items[0].speaker).toEqual({ botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, archived: false });
  });

  test('expo-sqlite cache projects speaker, reads legacy rows as null and keeps archived members visible', () => {
    const cache = openPatCache({ pat: 'group-stream-pat' });
    const bot = { id: 'agent_group', name: '研发群', avatar: { shape: 'star', color: 'blue' }, group: null, kind: 'group', members: [] };
    const session = { id: 'sess_g', botId: 'agent_group', environmentId: 'env', status: 'idle', archived: false, createdAt: null };
    cache.applyMetadata([bot], [session], '2026-12-14T00:00:00Z');
    const speaker = { botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, archived: true };
    cache.upsertMessages('sess_g', [
      { id: 'evt_a', sessionId: 'sess_g', role: 'assistant', text: '归档成员发言', images: [], createdAt: null, speaker },
      { id: 'evt_legacy', sessionId: 'sess_g', role: 'user', text: '旧行', images: [], createdAt: null },
    ]);
    const messages = cache.listMessages('sess_g');
    expect(messages.find(m => m.id === 'evt_a').speaker).toEqual(speaker);
    expect(messages.find(m => m.id === 'evt_legacy').speaker).toBeNull();
    // Archived speaker must not hide the message through page filtering (archive first, then cache a page).
    cache.markBotArchived('agent_alice', '2026-12-14T00:00:00Z');
    cache.savePage('group-page', { items: [{ id: 'evt_a', sessionId: 'sess_g', role: 'assistant', text: '归档成员发言', images: [], createdAt: null, speaker }], nextPage: null });
    const page = cache.readPage('group-page') as { items: Message[] } | null;
    expect(page?.items).toHaveLength(1);
    expect(page?.items[0].speaker?.archived).toBe(true);
    cache.close();
  });
});