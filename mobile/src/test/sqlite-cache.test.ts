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

import { openPatCache } from '../business/sqlite-cache';
import { sha256Hex } from '../business/sha256';

const avatar = { shape: 'star', color: 'blue' };
const bot = (id: string, name: string, group: { id: string; name: string } | null = null) =>
  ({ id, name, avatar, group });
const session = (id: string, botId: string) =>
  ({ id, botId, environmentId: 'env-1', status: 'idle', archived: false, createdAt: null });
const message = (id: string, sessionId: string, role: 'user' | 'assistant', text: string) =>
  ({ id, sessionId, role, text, images: [], createdAt: '2026-12-01T00:00:00.000Z' });

const cacheOf = () => openPatCache({ pat: 'cache-test-pat' });

describe('expo-sqlite business cache adapter', () => {
  test('requires a PAT and uses its SHA-256 as the namespace id', () => {
    expect(() => openPatCache({})).toThrow(expect.objectContaining({ code: 'PAT_REQUIRED' }));
    const cache = cacheOf();
    expect(cache.id).toBe(sha256Hex('cache-test-pat'));
    cache.close();
  });

  test('stores bots, sessions and pages with the shared projections', () => {
    const cache = cacheOf();
    cache.upsertBot(bot('bot-1', '小星', { id: '11111111-1111-4111-8111-111111111111', name: '工作' }));
    cache.upsertSession(session('session-1', 'bot-1'));
    expect(cache.readBot('bot-1')).toMatchObject({ id: 'bot-1', name: '小星', group: { name: '工作' } });
    expect(cache.readSession('session-1')).toMatchObject({ id: 'session-1', botId: 'bot-1', status: 'idle' });
    expect(cache.listBots().map(item => item.id)).toEqual(['bot-1']);
    expect(cache.listSessions('bot-1').map(item => item.id)).toEqual(['session-1']);

    cache.savePage('bots', {
      items: [bot('bot-1', '小星')], nextPage: null, latestEventId: null,
      cache: { source: 'cloud', syncedAt: '2026-12-01T00:00:00.000Z', stale: false },
    });
    expect(cache.readPage('bots')).toMatchObject({ items: [{ id: 'bot-1' }], cache: { source: 'cloud' } });
    cache.close();
  });

  test('metadata sync replaces indexes and invalidates cached pages', () => {
    const cache = cacheOf();
    cache.upsertBot(bot('old', '旧 Bot'));
    cache.savePage('bots', { items: [bot('old', '旧 Bot')], nextPage: 'p2' });
    expect(cache.generation).toBe(1);
    cache.applyMetadata([bot('bot-1', '新 Bot')], [session('session-1', 'bot-1')], '2026-12-01T00:00:00.000Z');
    expect(cache.generation).toBe(2);
    expect(cache.listBots().map(item => item.id)).toEqual(['bot-1']);
    expect(cache.readPage('bots')).toBeNull();
    cache.close();
  });

  test('archived bots disappear and their cached pages are filtered', () => {
    const cache = cacheOf();
    cache.applyMetadata([bot('bot-1', '小星')], [session('session-1', 'bot-1')], 'now');
    cache.savePage('list', { items: [bot('bot-1', '小星')], nextPage: null });
    cache.markBotArchived('bot-1', '2026-12-01T00:00:00.000Z');
    expect(cache.isBotArchived('bot-1')).toBe(true);
    expect(cache.readBot('bot-1')).toBeNull();
    expect(cache.listBots()).toEqual([]);
    expect(cache.readPage('list')).toBeNull();
    cache.close();
  });

  test('messages require a known session and are deduplicated by event id', () => {
    const cache = cacheOf();
    cache.applyMetadata([bot('bot-1', '小星')], [session('session-1', 'bot-1')], 'now');
    cache.upsertMessages('session-1', [message('e1', 'session-1', 'user', '你好')]);
    cache.upsertMessages('session-1', [message('e1', 'session-1', 'user', '你好')]);
    expect(cache.listMessages('session-1')).toHaveLength(1);
    cache.upsertMessages('missing', [message('e2', 'missing', 'user', 'x')]);
    expect(cache.listMessages('missing')).toEqual([]);
    cache.close();
  });

  test('invalid payloads and closed databases surface CACHE_ERROR', () => {
    const cache = cacheOf();
    expect(() => cache.upsertBot({ id: 'x' })).toThrow(expect.objectContaining({ code: 'CACHE_ERROR' }));
    expect(() => cache.readBot('')).toThrow(expect.objectContaining({ code: 'CACHE_ERROR' }));
    cache.close();
    expect(() => cache.listBots()).toThrow(expect.objectContaining({ code: 'CACHE_ERROR' }));
  });

  test('separate PAT namespaces use separate databases', () => {
    const first = openPatCache({ pat: 'pat-one' });
    const second = openPatCache({ pat: 'pat-two' });
    first.upsertBot(bot('bot-1', '一号'));
    expect(first.listBots()).toHaveLength(1);
    expect(second.listBots()).toEqual([]);
    expect(first.id).not.toBe(second.id);
    first.close();
    second.close();
  });
});