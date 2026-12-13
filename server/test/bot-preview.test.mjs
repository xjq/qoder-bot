import test from 'node:test';
import assert from 'node:assert/strict';
import { api, withApp, mockCloud, cloudAgent, cloudSession } from './helpers.mjs';
import { firstSentence, botPreview, botPreviews } from '../bot-preview.mjs';

const connect = async origin => (await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } })).data.revision;
const event = (id, role, text, processedAt) => ({ id, type: role === 'user' ? 'user.message' : 'agent.message', content: [{ type: 'text', text }], processed_at: processedAt });
const day = n => `2026-01-${String(n).padStart(2, '0')}T00:00:00Z`;
const welcomeMeta = (status, messageId) => ({ qoderbot_welcome_v1: JSON.stringify({ status, messageId }) });
const message = (id, sessionId, role, text, createdAt = null) => ({ id, sessionId, role, text, images: [], createdAt });
const session = (id, createdAt, welcome) => ({ id, botId: 'bot_1', environmentId: 'env_1', status: 'idle', archived: false, createdAt, ...(welcome ? { welcome } : {}) });

test('firstSentence cuts before the first sentence end without keeping the punctuation', () => {
  assert.equal(firstSentence('你好。世界'), '你好');
  assert.equal(firstSentence('什么？真的'), '什么');
  assert.equal(firstSentence('哇！好'), '哇');
  assert.equal(firstSentence('Hello! World'), 'Hello');
  assert.equal(firstSentence('真的吗?是的'), '真的吗');
  assert.equal(firstSentence('等等……后面'), '等等');
  assert.equal(firstSentence('……'), '');
  assert.equal(firstSentence('。开头'), '');
});

test('firstSentence keeps ASCII dots, full text without sentence ends, and compresses whitespace and control characters', () => {
  assert.equal(firstSentence('版本 1.2.3 发布'), '版本 1.2.3 发布');
  assert.equal(firstSentence('https://example.com/a.b 上线'), 'https://example.com/a.b 上线');
  assert.equal(firstSentence('no punctuation here'), 'no punctuation here');
  assert.equal(firstSentence('  多个   空白\n和换行\t压缩  '), '多个 空白 和换行 压缩');
  assert.equal(firstSentence('a\u0000b\u0007c'), 'abc');
  assert.equal(firstSentence(''), '');
  assert.equal(firstSentence(null), '');
});

test('firstSentence truncates at 100 Unicode code points without ellipsis', () => {
  assert.equal(firstSentence('x'.repeat(150)), 'x'.repeat(100));
  assert.equal(firstSentence('y'.repeat(101)), 'y'.repeat(100));
  const emoji = firstSentence('😀'.repeat(120));
  assert.equal([...emoji].length, 100);
  assert.equal(emoji, '😀'.repeat(100));
  assert.equal(firstSentence('z'.repeat(100)), 'z'.repeat(100));
});

test('botPreview follows merged-timeline order across sessions and anchors null times', () => {
  const sessions = [session('sess_new', '2026-01-03T00:00:00Z'), session('sess_old', '2026-01-02T00:00:00Z')];
  const messages = {
    sess_old: [message('evt_o1', 'sess_old', 'user', '旧会话先说。', day(2)), message('evt_o2', 'sess_old', 'assistant', '旧会话后说。', day(8))],
    sess_new: [message('evt_n1', 'sess_new', 'user', '新会话早说。', day(3)), message('evt_n2', 'sess_new', 'assistant', '锚定消息。', null)],
  };
  // evt_n2 anchors after evt_n1 (day 3), so the day-8 message stays the latest.
  assert.equal(botPreview(sessions, id => messages[id]), '旧会话后说');
  const anchored = [session('sess_a', '2026-01-02T00:00:00Z'), session('sess_b', '2026-01-03T00:00:00Z')];
  const anchoredMessages = {
    sess_a: [message('evt_a1', 'sess_a', 'user', '早先。', day(2)), message('evt_a2', 'sess_a', 'assistant', '锚定消息。', null)],
    sess_b: [message('evt_b1', 'sess_b', 'user', '更晚。', day(3))],
  };
  assert.equal(botPreview(anchored, id => anchoredMessages[id]), '更晚');
  assert.equal(botPreview([session('sess_a', '2026-01-02T00:00:00Z')], id => anchoredMessages[id]), '锚定消息');
});

test('botPreview skips empty, whitespace and punctuation-only texts and dedups real event IDs', () => {
  const sessions = [session('sess_a', '2026-01-02T00:00:00Z'), session('sess_b', '2026-01-03T00:00:00Z')];
  const messages = {
    sess_a: [message('evt_shared', 'sess_a', 'user', '共享正文。', day(5)), message('evt_a1', 'sess_a', 'assistant', '更早回复。', day(4))],
    sess_b: [message('evt_shared', 'sess_b', 'user', '共享正文。', day(5)), message('evt_b1', 'sess_b', 'user', '', day(6)),
      message('evt_b2', 'sess_b', 'assistant', '   ', day(7)), message('evt_b3', 'sess_b', 'assistant', '？！', day(8))],
  };
  assert.equal(botPreview(sessions, id => messages[id]), '共享正文');
  assert.equal(botPreview([], () => []), null);
  assert.equal(botPreview([session('sess_a', null)], () => [message('evt_img', 'sess_a', 'user', '', day(1))]), null);
});

test('botPreview hides pending/unknown welcome sessions and filters sent welcome messages', () => {
  const hidden = [session('sess_p', '2026-01-02T00:00:00Z', { status: 'pending', messageId: null }),
    session('sess_u', '2026-01-03T00:00:00Z', { status: 'unknown', messageId: null })];
  const messages = {
    sess_p: [message('evt_p1', 'sess_p', 'assistant', '隐藏回复。', day(9))],
    sess_u: [message('evt_u1', 'sess_u', 'assistant', '隐藏回复。', day(9))],
  };
  assert.equal(botPreview(hidden, id => messages[id]), null);
  const sent = [session('sess_s', '2026-01-02T00:00:00Z', { status: 'sent', messageId: 'evt_welcome' })];
  const sentMessages = { sess_s: [message('evt_real', 'sess_s', 'assistant', '真实回复。', day(5)),
    message('evt_welcome', 'sess_s', 'user', '引导正文', day(9))] };
  assert.equal(botPreview(sent, id => sentMessages[id]), '真实回复');
});

test('botPreviews maps only bots with usable previews and propagates cache failures', () => {
  const cache = {
    listSessions: botId => botId === 'bot_1' ? [session('sess_a', '2026-01-02T00:00:00Z')] : [],
    listMessages: () => [message('evt_1', 'sess_a', 'assistant', '预览正文。', day(1))],
  };
  assert.deepEqual(botPreviews(cache, [{ id: 'bot_1' }, { id: 'bot_2' }]), { bot_1: '预览正文' });
  assert.deepEqual(botPreviews(cache, []), {});
  const broken = { listSessions: () => { throw new Error('TEST ONLY cache failure'); }, listMessages: () => [] };
  assert.throws(() => botPreviews(broken, [{ id: 'bot_1' }]));
});

test('listBots derives previews lazily from the message cache without touching Bot objects or cache generation', async () => {
  const cloud = mockCloud();
  cloud.agents.push(cloudAgent('agent_other', { name: 'qoderbot_other' }));
  cloud.sessions.splice(0, cloud.sessions.length,
    cloudSession('sess_a', 'agent_demo', { created_at: '2026-01-02T00:00:00Z', metadata: welcomeMeta('sent', 'evt_welcome_a') }),
    cloudSession('sess_b', 'agent_demo', { created_at: '2026-01-03T00:00:00Z' }));
  cloud.events.set('sess_a', [
    event('evt_welcome_a', 'user', '引导正文', day(11)),
    event('evt_a1', 'assistant', '早先回复。第二句', day(6)),
  ]);
  cloud.events.set('sess_b', [
    event('evt_b1', 'user', '最新的问题？后面还有', day(9)),
    event('evt_b2', 'assistant', '最终回复！收尾', day(10)),
  ]);
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const lazy = await api(origin, '/api/bots', { revision });
    assert.equal(lazy.status, 200);
    assert.deepEqual(lazy.data.previews, {});
    const timeline = await api(origin, '/api/bots/agent_demo/messages', { revision });
    assert.equal(timeline.status, 200);
    const cache = app.locals.configStore.snapshot().cache;
    const generationBefore = cache.generation;
    const listed = await api(origin, '/api/bots', { revision });
    assert.equal(listed.status, 200);
    assert.deepEqual(listed.data.previews, { agent_demo: '最终回复' });
    assert.deepEqual(listed.data.items.map(bot => bot.id).sort(), ['agent_demo', 'agent_other']);
    for (const bot of listed.data.items) assert.equal('preview' in bot, false);
    assert.deepEqual(Object.keys(listed.data.items[0]).sort(), ['avatar', 'group', 'id', 'kind', 'name']);
    assert.equal(cache.generation, generationBefore);
    const again = await api(origin, '/api/bots', { revision });
    assert.deepEqual(again.data.previews, { agent_demo: '最终回复' });
    assert.equal(cache.generation, generationBefore);
    const savedPage = cache.readPage(JSON.stringify(['bots', null]));
    assert.ok(savedPage);
    assert.equal('previews' in savedPage, false);
    const eventsCalls = cloud.calls.filter(call => call.method === 'GET' && call.path.endsWith('/events')).length;
    assert.equal(eventsCalls, 2);
  });
});

test('stale fallback recomputes previews from the current message cache and never invents them', async () => {
  const cloud = mockCloud();
  cloud.events.set('sess_demo', [event('evt_1', 'assistant', '缓存回复。第二句', day(5))]);
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    await api(origin, '/api/bots/agent_demo/messages', { revision });
    const fresh = await api(origin, '/api/bots', { revision });
    assert.deepEqual(fresh.data.previews, { agent_demo: '缓存回复' });
    cloud.hooks.set('GET /agents', () => cloud.error(429));
    const stale = await api(origin, '/api/bots', { revision });
    assert.equal(stale.status, 200);
    assert.equal(stale.data.cache.stale, true);
    assert.equal(stale.data.cache.source, 'cache');
    assert.deepEqual(stale.data.previews, { agent_demo: '缓存回复' });
  });
});

test('stale fallback without cached messages keeps previews empty', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const fresh = await api(origin, '/api/bots', { revision });
    assert.deepEqual(fresh.data.previews, {});
    cloud.hooks.set('GET /agents', () => cloud.error(429));
    const stale = await api(origin, '/api/bots', { revision });
    assert.equal(stale.status, 200);
    assert.equal(stale.data.cache.stale, true);
    assert.deepEqual(stale.data.previews, {});
  });
});

test('cache read failure degrades previews to an empty map without failing the cloud list', async () => {
  const cloud = mockCloud();
  cloud.events.set('sess_demo', [event('evt_1', 'assistant', '缓存回复。', day(5))]);
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    await api(origin, '/api/bots/agent_demo/messages', { revision });
    app.locals.configStore.snapshot().cache.close();
    const listed = await api(origin, '/api/bots', { revision });
    assert.equal(listed.status, 200);
    assert.deepEqual(listed.data.previews, {});
    assert.equal(listed.headers.get('x-qoderbot-cache-status'), 'error');
    assert.deepEqual(listed.data.items.map(bot => bot.id), ['agent_demo']);
  });
});