import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openPatCache } from '../cache-store.mjs';
import { AppError } from '../errors.mjs';

const bot = { id: 'agent_demo', name: 'abc', avatar: { shape: 'star', color: 'blue' }, group: null, kind: 'chat' };
const session = { id: 'sess_demo', botId: 'agent_demo', environmentId: 'env_demo', status: 'idle', archived: false, createdAt: null };
const message = { id: 'evt_demo', sessionId: 'sess_demo', role: 'assistant', text: '你好', images: [], createdAt: null, speaker: null, sender: null };
const syncedAt = '2026-05-18T15:27:11.187Z';
const secret = 'TEST-ONLY-PAT-MUST-NEVER-REACH-SQLITE';
async function withCache(fn) {
  const cacheDir = await mkdtemp(join(tmpdir(), 'qoder-bot-cache-unit-'));
  const handles = [];
  const open = (pat = secret) => {
    const cache = openPatCache({ cacheDir, pat });
    handles.push(cache);
    return cache;
  };
  try { await fn(open(), { cacheDir, open }); }
  finally {
    for (const cache of handles) cache.close();
    await rm(cacheDir, { recursive: true, force: true });
  }
}
const cacheError = (fn) => assert.throws(fn, (error) => {
  assert.ok(error instanceof AppError);
  assert.equal(error.code, 'CACHE_ERROR');
  assert.equal(error.status, 503);
  assert.equal(error.retryable, false);
  assert.equal(error.cause, undefined);
  assert.doesNotMatch(error.stack + JSON.stringify(error), /TEST-ONLY-PAT|SQLITE|database is closed|upstream-secret/);
  return true;
});

test('original PAT hashes to a stable private file; other PATs with identical resource IDs remain independent', async () => {
  await withCache(async (cache, { cacheDir, open }) => {
    assert.equal(cache.id, createHash('sha256').update(secret).digest('hex'));
    assert.match(cache.id, /^[a-f0-9]{64}$/);
    cache.applyMetadata([bot], [session], syncedAt);
    cache.upsertMessages(session.id, [message]);
    const other = open('TEST-ONLY-OTHER-PAT');
    assert.notEqual(other.id, cache.id);
    assert.equal(other.readBot(bot.id), null);
    assert.deepEqual(other.listMessages(session.id), []);
    other.applyMetadata([{ ...bot, name: 'other-account' }], [session], syncedAt);
    assert.equal(cache.readBot(bot.id).name, 'abc');
    assert.equal(other.readBot(bot.id).name, 'other-account');
    const id = cache.id;
    cache.close();
    cache.close();
    assert.ok((await readdir(cacheDir)).includes(`${id}.sqlite`));
    const reopened = open();
    assert.equal(reopened.id, id);
    assert.deepEqual(reopened.readBot(bot.id), bot);
    assert.deepEqual(reopened.listMessages(session.id), [message]);
    const rawOriginal = open(` ${secret} `);
    assert.notEqual(rawOriginal.id, id);
    assert.throws(() => openPatCache({ cacheDir }), { code: 'PAT_REQUIRED' });
    assert.throws(() => openPatCache({ cacheDir, pat: '' }), { code: 'PAT_REQUIRED' });
    for (const filename of await readdir(cacheDir)) {
      assert.match(filename, /^[a-f0-9]{64}\.sqlite(?:-wal|-shm)?$/);
      const bytes = await readFile(join(cacheDir, filename));
      assert.equal(bytes.includes(Buffer.from(secret)), false, filename);
    }
  });
});

test('all records and nested page resources are projected to the BFF whitelist before persistence', async () => {
  await withCache(async (cache, { cacheDir }) => {
    const extra = { pat: secret, system: secret, model: { id: secret }, Authorization: `Bearer ${secret}`,
      environment_variables: { TOKEN: secret }, payload: { secret }, revision: secret, configured: true };
    cache.applyMetadata([{ ...bot, ...extra, avatar: { ...bot.avatar, url: secret } }], [{ ...session, ...extra }], syncedAt);
    cache.upsertMessages(session.id, [{ ...message, ...extra }]);
    const scope = JSON.stringify(['history', session.id, 'opaque-page']);
    cache.savePage(scope, { items: [{ ...message, ...extra }], nextPage: 'next+opaque',
      latestEventId: 'evt_status', session: { ...session, ...extra }, cursor: { eventId: 'evt_status' },
      cache: { source: 'cloud', syncedAt, stale: false, ...extra }, ...extra });
    assert.deepEqual(cache.readBot(bot.id), bot);
    assert.deepEqual(cache.readSession(session.id), session);
    assert.deepEqual(cache.listMessages(session.id), [message]);
    assert.deepEqual(cache.readPage(scope), { items: [message], nextPage: 'next+opaque',
      latestEventId: 'evt_status', session, cursor: { eventId: 'evt_status' },
      cache: { source: 'cloud', syncedAt, stale: false } });
    cache.close();
    for (const filename of await readdir(cacheDir)) {
      assert.equal((await readFile(join(cacheDir, filename))).includes(Buffer.from(secret)), false);
    }
  });
});

test('page cache metadata drops misplaced resource fields before SQLite persistence', async () => {
  await withCache(async (cache, { cacheDir }) => {
    cache.savePage('cache-projection', { items: [], nextPage: null,
      cache: { source: 'cache', syncedAt: null, stale: true, name: secret, text: secret,
        items: [secret], session: { name: secret }, cursor: { eventId: secret }, botId: secret } });
    cache.savePage('page-projection', { items: [], nextPage: null, name: secret, text: secret,
      source: secret, syncedAt: secret, stale: secret, eventId: secret, environmentId: secret,
      id: secret, hasMore: secret, firstId: secret, lastId: secret });
    assert.deepEqual(cache.readPage('cache-projection'), { items: [], nextPage: null,
      cache: { source: 'cache', syncedAt: null, stale: true } });
    assert.deepEqual(cache.readPage('page-projection'), { items: [], nextPage: null });
    cache.close();
    for (const filename of await readdir(cacheDir)) {
      assert.equal((await readFile(join(cacheDir, filename))).includes(Buffer.from(secret)), false, filename);
    }
  });
});

test('page resources and internal cursors use their own shallow projections', async () => {
  await withCache(async (cache, { cacheDir }) => {
    cache.applyMetadata([bot], [session], syncedAt);
    const extra = { name: secret, text: secret, cache: { source: secret }, cursor: { eventId: secret } };
    const page = { items: [bot, session, message], bot, session,
      environment: { id: 'env_demo', name: 'qoder-bot-env' }, userMessage: message,
      sessionId: session.id, botId: bot.id, archived: false, status: 'canceling',
      nextPage: 'opaque+/?&', latestEventId: null, cursor: { eventId: 'evt_cursor' },
      cache: { source: 'cloud', syncedAt, stale: false } };
    cache.savePage('resources', { ...page, items: [
      { ...extra, ...bot, avatar: { ...bot.avatar, text: secret } },
      { ...extra, ...session }, { ...extra, ...message, name: secret },
    ], bot: { ...extra, ...bot }, session: { ...extra, ...session },
    environment: { ...extra, ...page.environment, bot: { name: secret } },
    userMessage: { ...extra, ...message, name: secret }, cursor: { ...extra, eventId: 'evt_cursor' } });
    assert.deepEqual(cache.readPage('resources'), page);
    cache.savePage('no-session', { session: null, cursor: 'opaque+/?&', nextPage: null, latestEventId: 'evt_latest' });
    assert.deepEqual(cache.readPage('no-session'), {
      session: null, cursor: 'opaque+/?&', nextPage: null, latestEventId: 'evt_latest',
    });
    cache.close();
    for (const filename of await readdir(cacheDir)) {
      assert.equal((await readFile(join(cacheDir, filename))).includes(Buffer.from(secret)), false, filename);
    }
  });
});

const invalidPages = [
  ['cache envelope', [secret, [], [secret], null, false, 42].map((cache) => ({ cache }))],
  ['cache.source', [secret, null, 42, false, [], { name: secret }, undefined]
    .map((source) => ({ cache: { source, syncedAt, stale: false } }))],
  ['cache.syncedAt', [42, false, [], { name: secret }, undefined]
    .map((syncedAt) => ({ cache: { source: 'cloud', syncedAt, stale: false } }))],
  ['cache.stale', [secret, null, 42, [], { name: secret }, undefined]
    .map((stale) => ({ cache: { source: 'cloud', syncedAt, stale } }))],
  ...['nextPage', 'latestEventId'].map((field) => [field,
    [42, false, [], { name: secret }, undefined].map((value) => ({ [field]: value }))]),
  ['items array', [secret, null, false, 42, { name: secret }, undefined].map((items) => ({ items }))],
  ['normalized items only', [secret, null, false, 42, [], { name: secret },
    { id: 'evt_tool', type: 'tool', name: secret, payload: { text: secret } },
    { id: bot.id, name: secret, description: secret },
    { id: session.id, agent: bot.id, environment_id: session.environmentId, status: 'running' },
    { id: message.id, type: 'agent.message', content: [{ type: 'text', text: secret }] },
  ].map((item) => ({ items: [item] }))],
  ['normalized Bot fields', [
    { ...bot, avatar: secret }, { ...bot, avatar: [] }, { ...bot, avatar: null },
    { ...bot, avatar: { shape: 'invalid', color: 'blue' } },
    { ...bot, avatar: { shape: 'star', color: { name: secret } } },
    { ...bot, avatar: undefined }, { ...bot, id: 42 }, { ...bot, id: '' }, { ...bot, name: [] },
  ].flatMap((bot) => [{ bot }, { items: [bot] }])],
  ['normalized Session fields', [
    { ...session, status: secret }, { ...session, status: 'rescheduling' }, { ...session, status: [] },
    { ...session, archived: secret }, { ...session, archived: null }, { ...session, archived: undefined },
    { ...session, status: undefined }, { ...session, id: 42 }, { ...session, botId: [] },
    { ...session, environmentId: { name: secret } },
  ].flatMap((session) => [{ session }, { items: [session] }])],
  ['normalized Message fields', [
    { ...message, createdAt: { name: secret } }, { ...message, createdAt: 42 },
    { ...message, createdAt: [] }, { ...message, createdAt: undefined },
    { ...message, id: 42 }, { ...message, sessionId: [] },
    { ...message, role: 'tool' }, { ...message, text: { name: secret } },
  ].flatMap((userMessage) => [{ userMessage }, { items: [userMessage] }])],
  ['Session envelope', [secret, [], false, 42, { name: secret }].map((session) => ({ session }))],
  ['Environment envelope', [secret, [], null, false, 42, { name: secret },
    { id: 'env_demo', name: [] }, { id: 42, name: 'qoder-bot-env' }].map((environment) => ({ environment }))],
  ['internal cursor', [42, false, null, [], { name: secret }, { eventId: [] },
    { eventId: null }, { eventId: { name: secret } }].map((cursor) => ({ cursor }))],
  ...['sessionId', 'botId'].map((field) => [field,
    [42, null, false, [], { name: secret }].map((value) => ({ [field]: value }))]),
  ['archived flag', [secret, null, 42, [], { name: secret }].map((archived) => ({ archived }))],
  ['cancel status', [secret, 'running', null, 42, [], { name: secret }].map((status) => ({ status }))],
];
for (const [field, pages] of invalidPages) {
  test(`invalid page ${field} fails safely without replacing the saved page`, async () => {
    await withCache(async (cache) => {
      cache.applyMetadata([bot], [session], syncedAt);
      const saved = { items: [message], nextPage: null, latestEventId: message.id };
      cache.savePage('validated-page', saved);
      const generation = cache.generation;
      for (const page of pages) {
        cacheError(() => cache.savePage('validated-page', page));
        assert.deepEqual(cache.readPage('validated-page'), saved);
        assert.equal(cache.generation, generation);
      }
    });
  });
}

test('metadata replaces both indexes atomically, keeps messages private for invalidated sessions and clears pages', async () => {
  await withCache(async (cache) => {
    const oldBot = { ...bot, id: 'agent_old' };
    const oldSession = { ...session, id: 'sess_old', botId: oldBot.id };
    cache.applyMetadata([bot, oldBot], [session, oldSession], syncedAt);
    cache.upsertMessages(oldSession.id, [{ ...message, sessionId: oldSession.id }]);
    cache.savePage('bots-page1', { items: [bot], nextPage: 'page2' });
    cache.savePage('bots-page2', { items: [oldBot], nextPage: null });
    const before = cache.generation;
    cache.applyMetadata([bot], [session], syncedAt);
    assert.ok(cache.generation > before);
    assert.deepEqual(cache.listBots(), [bot]);
    assert.deepEqual(cache.listSessions(bot.id), [session]);
    assert.equal(cache.readBot(oldBot.id), null);
    assert.equal(cache.readSession(oldSession.id), null);
    assert.deepEqual(cache.listMessages(oldSession.id), []);
    assert.equal(cache.readPage('bots-page1'), null);
    assert.equal(cache.readPage('bots-page2'), null);
    cache.applyMetadata([bot, oldBot], [session, oldSession], syncedAt);
    assert.deepEqual(cache.listMessages(oldSession.id), [{ ...message, sessionId: oldSession.id }]);
  });
});

test('a mid-transaction SQLite constraint failure rolls back metadata, pages, generation and sync timestamp', async () => {
  await withCache(async (cache, { cacheDir }) => {
    cache.applyMetadata([bot], [session], syncedAt);
    cache.savePage('bots', { items: [bot], nextPage: 'p2' });
    const before = cache.generation;
    cacheError(() => cache.applyMetadata([{ ...bot, id: 'replacement' }],
      [{ ...session, botId: 'missing-parent' }], '2026-05-19T00:00:00Z'));
    assert.deepEqual(cache.listBots(), [bot]);
    assert.deepEqual(cache.listSessions(bot.id), [session]);
    assert.deepEqual(cache.readPage('bots'), { items: [bot], nextPage: 'p2' });
    assert.equal(cache.generation, before);
    const inspection = new DatabaseSync(join(cacheDir, `${cache.id}.sqlite`));
    try {
      assert.equal(inspection.prepare('SELECT last_synced_at FROM sync_state WHERE scope = ?').get('metadata').last_synced_at, syncedAt);
    } finally { inspection.close(); }
  });
});

test('upserts bind SQL injection IDs safely and deduplicate 205 messages by session/event without lexical ID sorting', async () => {
  await withCache(async (cache) => {
    const id = "agent'); DROP TABLE bots; --";
    const sid = "session'); DROP TABLE messages; --";
    const safeBot = { ...bot, id };
    const safeSession = { ...session, id: sid, botId: id };
    cache.upsertBot(safeBot);
    cache.upsertSession(safeSession);
    const items = Array.from({ length: 205 }, (_, index) => ({ ...message,
      id: `evt_${205 - index}`, sessionId: sid, text: `message-${index}` }));
    cache.upsertMessages(sid, items);
    cache.upsertMessages(sid, [{ ...items[100], text: 'updated' }]);
    const stored = cache.listMessages(sid);
    assert.equal(stored.length, 205);
    assert.equal(stored[100].text, 'updated');
    assert.equal(stored[0].id, 'evt_205');
    assert.equal(stored[204].id, 'evt_1');
    assert.deepEqual(cache.readBot(id), safeBot);
    assert.deepEqual(cache.readSession(sid), safeSession);
    cache.savePage("scope'); DROP TABLE pages; --", { session: safeSession, cursor: 'cursor+/?&', items: [] });
    assert.deepEqual(cache.readPage("scope'); DROP TABLE pages; --"), { session: safeSession, cursor: 'cursor+/?&', items: [] });
    cacheError(() => cache.upsertMessages(sid, [{ ...message, sessionId: 'other-session' }]));
    assert.equal(cache.listMessages(sid).length, 205);
  });
});

test('creation and archive invalidate pages and advance generation; durable tombstones reject late writes', async () => {
  await withCache(async (cache, { open }) => {
    cache.applyMetadata([bot], [session], syncedAt);
    cache.upsertMessages(session.id, [message]);
    cache.savePage('bots', { items: [bot], nextPage: null });
    let before = cache.generation;
    const activeBot = { ...bot, id: 'agent_active' };
    cache.upsertBot(activeBot);
    assert.ok(cache.generation > before);
    assert.equal(cache.readPage('bots'), null);
    cache.savePage('sessions', { session, cursor: 'cursor' });
    before = cache.generation;
    cache.markBotArchived(bot.id, syncedAt);
    assert.ok(cache.generation > before);
    assert.equal(cache.readPage('sessions'), null);
    assert.equal(cache.isBotArchived(bot.id), true);
    assert.equal(cache.readBot(bot.id), null);
    assert.equal(cache.readSession(session.id), null);
    assert.deepEqual(cache.listSessions(bot.id), []);
    assert.deepEqual(cache.listMessages(session.id), []);
    cache.upsertBot(bot);
    cache.upsertSession(session);
    cache.applyMetadata([bot, activeBot], [session], syncedAt);
    cache.savePage('late-bots', { items: [bot, activeBot], nextPage: null });
    cache.savePage('late-session', { session, items: [message], latestEventId: 'evt_demo' });
    assert.deepEqual(cache.listBots(), [activeBot]);
    assert.deepEqual(cache.readPage('late-bots'), { items: [activeBot], nextPage: null });
    assert.equal(cache.readPage('late-session'), null);
    cache.close();
    const reopened = open();
    reopened.upsertBot(bot);
    assert.equal(reopened.isBotArchived(bot.id), true);
    assert.equal(reopened.readBot(bot.id), null);
  });
});

test('late cached pages cannot expose a session removed by a complete metadata replacement', async () => {
  await withCache(async (cache) => {
    cache.applyMetadata([bot], [session], syncedAt);
    cache.applyMetadata([bot], [], syncedAt);
    cache.savePage(JSON.stringify(['session', bot.id]), { session, cursor: 'cursor', items: [] });
    assert.equal(cache.readPage(JSON.stringify(['session', bot.id])), null);
  });
});

test('closing is idempotent and every subsequent operation fails as a sanitized CACHE_ERROR', async () => {
  await withCache(async (cache) => {
    cache.close();
    cache.close();
    for (const operation of [() => cache.applyMetadata([], [], syncedAt), () => cache.upsertBot(bot),
      () => cache.upsertSession(session), () => cache.markBotArchived(bot.id, syncedAt),
      () => cache.isBotArchived(bot.id), () => cache.upsertMessages(session.id, [message]),
      () => cache.savePage('bots', { items: [] }), () => cache.readPage('bots'),
      () => cache.readBot(bot.id), () => cache.readSession(session.id), () => cache.listBots(),
      () => cache.listSessions(bot.id), () => cache.listMessages(session.id), () => cache.generation]) cacheError(operation);
  });
});

test('legacy SQLite Bot payloads and nested pages read with null group without rewriting stored payloads', async () => {
  await withCache(async (cache, { cacheDir }) => {
    const legacy = { id: 'agent_demo', name: 'abc', avatar: { shape: 'star', color: 'blue' } };
    cache.applyMetadata([bot], [session], syncedAt);
    cache.savePage('legacy', { items: [bot], bot, nextPage: null });
    const database = new DatabaseSync(join(cacheDir, `${cache.id}.sqlite`));
    const stored = JSON.stringify(legacy);
    try {
      database.prepare('UPDATE bots SET payload_json = ? WHERE id = ?').run(stored, bot.id);
      database.prepare('UPDATE pages SET page_json = ? WHERE scope = ?')
        .run(JSON.stringify({ items: [legacy], bot: legacy, nextPage: null }), 'legacy');
      assert.deepEqual(cache.readBot(bot.id), bot);
      assert.deepEqual(cache.listBots(), [bot]);
      assert.deepEqual(cache.readPage('legacy'), { items: [bot], bot, nextPage: null });
      assert.equal(database.prepare('SELECT payload_json FROM bots WHERE id = ?').get(bot.id).payload_json, stored);
    } finally { database.close(); }
  });
});

test('Bot and page projections preserve valid groups and turn malformed legacy groups into null', async () => {
  await withCache(async cache => {
    const group = { id: 'b936c5a0-5345-4a55-9d65-775466af1171', name: '工作' };
    const grouped = { ...bot, group };
    cache.applyMetadata([grouped], [session], syncedAt);
    cache.savePage('grouped', { items: [grouped], bot: grouped, nextPage: null });
    assert.deepEqual(cache.readBot(bot.id), grouped);
    assert.deepEqual(cache.readPage('grouped'), { items: [grouped], bot: grouped, nextPage: null });
    for (const group of [undefined, {}, [], { id: 'bad', name: 'work' },
      { id: 'b936c5a0-5345-4a55-9d65-775466af1171', name: '未分组' }]) {
      cache.upsertBot({ ...bot, group });
      cache.savePage('bad-group', { items: [{ ...bot, group }], nextPage: null });
      assert.deepEqual(cache.readBot(bot.id), bot);
      assert.deepEqual(cache.readPage('bad-group'), { items: [bot], nextPage: null });
    }
  });
});

test('open failures are sanitized and do not disclose the configured filesystem path', async () => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'qoder-bot-cache-invalid-'));
  try {
    cacheError(() => openPatCache({ cacheDir: join(cacheDir, 'upstream-secret\0'), pat: secret }));
  } finally { await rm(cacheDir, { recursive: true, force: true }); }
});

test('session createdAt keeps valid ISO strings and repairs missing or malformed values to null', async () => {
  await withCache(async cache => {
    const createdAt = '2026-01-02T00:00:00Z';
    cache.applyMetadata([bot], [{ ...session, createdAt }], syncedAt);
    assert.equal(cache.readSession(session.id).createdAt, createdAt);
    assert.deepEqual(cache.listSessions(bot.id), [{ ...session, createdAt }]);
    for (const value of [undefined, null, 42, '', 'not-a-date', { name: secret }]) {
      cache.upsertSession({ ...session, createdAt: value });
      assert.equal(cache.readSession(session.id).createdAt, null);
    }
    cache.savePage('session-created', { session: { ...session, createdAt } });
    assert.equal(cache.readPage('session-created').session.createdAt, createdAt);
  });
});

test('Issue #148 message sender projects, legacy rows read null and an archived sender never hides the received history', async () => {
  await withCache(async (cache) => {
    const target = { id: 'agent_target', name: '小助手', avatar: { shape: 'star', color: 'blue' }, group: null, kind: 'chat' };
    const session = { id: 'sess_t', botId: 'agent_target', environmentId: 'env_demo', status: 'idle', archived: false, createdAt: null };
    cache.applyMetadata([{ id: 'agent_source', name: '来源', avatar: { shape: 'star', color: 'blue' }, group: null, kind: 'chat' }, target], [session], syncedAt);
    const sender = { kind: 'bot', botId: 'agent_source', name: '来源', avatar: { shape: 'whale', color: 'cyan' }, archived: false };
    cache.upsertMessages('sess_t', [
      { id: 'evt_relay', sessionId: 'sess_t', role: 'user', text: '今晚8点同步进度', images: [], createdAt: null, speaker: null, sender },
      { id: 'evt_legacy', sessionId: 'sess_t', role: 'user', text: '旧行', images: [], createdAt: null },
      { id: 'evt_human', sessionId: 'sess_t', role: 'user', text: '人类消息', images: [], createdAt: null, speaker: null, sender: null },
    ]);
    const messages = cache.listMessages('sess_t');
    assert.deepEqual(messages.find(m => m.id === 'evt_relay').sender, sender);
    assert.equal(messages.find(m => m.id === 'evt_legacy').sender, null);
    assert.equal(messages.find(m => m.id === 'evt_human').sender, null);
    // Strict shape: only a Bot projection with the five known fields is stored.
    for (const malformed of [{ botId: 'agent_x', name: 'n', avatar: null, archived: true }, { ...sender, kind: 'human' },
      { ...sender, botId: '' }, { ...sender, archived: 'no' }, { ...sender, avatar: { shape: 'nope', color: 'blue' } }, { ...sender, extra: 1 }]) {
      assert.throws(() => cache.upsertMessages('sess_t', [{ id: 'bad', sessionId: 'sess_t', role: 'user', text: 'x', speaker: null, sender: malformed }]), { code: 'CACHE_ERROR' });
    }
    // Archiving the source later keeps the target's timeline page and flags the sender.
    cache.markBotArchived('agent_source', '2026-02-01T00:00:00Z');
    cache.savePage('timeline-page', { items: [{ ...messages.find(m => m.id === 'evt_relay') }], nextPage: null });
    const page = cache.readPage('timeline-page');
    assert.equal(page.items.length, 1);
    assert.deepEqual(page.items[0].sender, sender);
    // The source's own rows are gone, as for any archived Bot.
    assert.equal(cache.readBot('agent_source'), null);
  });
});

test('C023 message speaker projects, reads legacy rows as null and archived speakers never hide pages', async () => {
  await withCache(async (cache) => {
    const groupBot = { id: 'agent_group', name: '研发群', avatar: { shape: 'star', color: 'blue' }, group: null, kind: 'group', members: [] };
    const groupSession = { id: 'sess_g', botId: 'agent_group', environmentId: 'env_demo', status: 'idle', archived: false, createdAt: null };
    cache.applyMetadata([groupBot], [groupSession], syncedAt);
    const speaker = { botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, archived: true };
    cache.upsertMessages('sess_g', [
      { id: 'evt_a', sessionId: 'sess_g', role: 'assistant', text: '归档成员发言', images: [], createdAt: null, speaker },
      { id: 'evt_legacy', sessionId: 'sess_g', role: 'user', text: '旧行', images: [], createdAt: null },
    ]);
    const messages = cache.listMessages('sess_g');
    assert.deepEqual(messages.find(m => m.id === 'evt_a').speaker, speaker);
    assert.equal(messages.find(m => m.id === 'evt_legacy').speaker, null);
    cache.markBotArchived('agent_alice', '2026-02-01T00:00:00Z');
    cache.savePage('group-page', { items: [{ ...messages.find(m => m.id === 'evt_a') }], nextPage: null });
    const page = cache.readPage('group-page');
    assert.equal(page.items.length, 1);
    assert.equal(page.items[0].speaker.archived, true);
    assert.throws(() => cache.upsertMessages('sess_g', [{ id: 'bad', sessionId: 'sess_g', role: 'assistant', text: 'x', speaker: { botId: 'a', name: 'n', avatar: null, archived: 'no' } }]), { code: 'CACHE_ERROR' });
  });
});
