import test from 'node:test';
import assert from 'node:assert/strict';
import { api, withApp, mockCloud, cloudAgent, cloudSession } from './helpers.mjs';
import { firstSentence, botPreview } from '../timeline-service.mjs';

const connect = async origin => (await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } })).data.revision;
const event = (id, role, text, processedAt) => ({ id, type: role === 'user' ? 'user.message' : 'agent.message', content: [{ type: 'text', text }], processed_at: processedAt });
const day = n => `2026-01-${String(n).padStart(2, '0')}T00:00:00Z`;
const session = (id, createdAt, welcome) => ({ id, createdAt, ...(welcome ? { welcome } : {}) });
const message = (id, text, createdAt = null) => ({ id, text, createdAt });

test('firstSentence cuts at the first sentence-final mark and keeps the punctuation', () => {
  assert.equal(firstSentence('你好。世界'), '你好。');
  assert.equal(firstSentence('真的吗？是的'), '真的吗？');
  assert.equal(firstSentence('走！快走'), '走！');
  assert.equal(firstSentence('Really? Yes'), 'Really?');
  assert.equal(firstSentence('Wait! Now'), 'Wait!');
  assert.equal(firstSentence('等等…后面还有'), '等等…');
  assert.equal(firstSentence('Done. Next'), 'Done.');
  assert.equal(firstSentence('Hello.World'), 'Hello.');
});

test('firstSentence keeps ASCII dots between digits and full text without sentence marks', () => {
  assert.equal(firstSentence('3.14 是圆周率'), '3.14 是圆周率');
  assert.equal(firstSentence('版本 v1.2 发布'), '版本 v1.2 发布');
  assert.equal(firstSentence('没有句末标点的整段文本'), '没有句末标点的整段文本');
  assert.equal(firstSentence('.开头'), '.');
});

test('firstSentence collapses whitespace, removes control characters and trims', () => {
  assert.equal(firstSentence('  第一行\r\n第二行\t 第三段  '), '第一行 第二行 第三段');
  assert.equal(firstSentence('a\x00\x07b'), 'ab');
  assert.equal(firstSentence('   '), null);
  assert.equal(firstSentence('\x00\x07'), null);
  assert.equal(firstSentence(''), null);
  assert.equal(firstSentence(null), null);
});

test('firstSentence truncates to 200 Unicode code points without ellipsis', () => {
  const long = '😀'.repeat(250);
  const result = firstSentence(long);
  assert.equal([...result].length, 200);
  assert.equal(result, '😀'.repeat(200));
  assert.equal(firstSentence(`${'字'.repeat(250)}。后面`), '字'.repeat(200));
});

test('botPreview takes the latest non-empty text in merged order and skips image-only or blank messages', () => {
  const sessions = [session('sess_a', day(2)), session('sess_b', day(3))];
  const messages = {
    sess_a: [message('evt_a1', '较早的回答。', day(4)), message('evt_a2', '', day(9))],
    sess_b: [message('evt_b1', '   ', day(5)), message('evt_b2', '最新的回答！', day(6))],
  };
  assert.equal(botPreview(sessions, id => messages[id]), '最新的回答！');
  const onlyBlank = { sess_a: [message('evt_a1', '', day(4))], sess_b: [message('evt_b1', '  ', day(5))] };
  assert.equal(botPreview(sessions, id => onlyBlank[id]), null);
  assert.equal(botPreview([], () => []), null);
});

test('botPreview follows merged-timeline welcome filtering and null-time anchoring', () => {
  const sessions = [
    session('sess_hidden', day(1), { status: 'pending', messageId: null }),
    session('sess_sent', day(2), { status: 'sent', messageId: 'evt_welcome' }),
  ];
  const messages = {
    sess_hidden: [message('evt_hidden', '不该出现的预览。', day(9))],
    sess_sent: [message('evt_welcome', '引导正文', day(3)), message('evt_real', '欢迎回复。', null)],
  };
  assert.equal(botPreview(sessions, id => messages[id]), '欢迎回复。');
});

test('bots list carries previews from cached messages, omits uncached bots and never persists previews', async () => {
  const cloud = mockCloud();
  cloud.agents.push(cloudAgent('agent_2'));
  cloud.events.set('sess_demo', [
    event('evt_user_1', 'user', '你好', day(1)),
    event('evt_answer_1', 'assistant', '你好，我是助手。', day(2)),
    event('evt_user_2', 'user', '再给一个建议', day(3)),
    event('evt_answer_2', 'assistant', '从一个小目标开始。', day(4)),
  ]);
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const timeline = await api(origin, '/api/bots/agent_demo/messages', { revision });
    assert.equal(timeline.status, 200);
    const listed = await api(origin, '/api/bots', { revision });
    assert.equal(listed.status, 200);
    const demo = listed.data.items.find(bot => bot.id === 'agent_demo');
    const untouched = listed.data.items.find(bot => bot.id === 'agent_2');
    assert.equal(demo.preview, '从一个小目标开始。');
    assert.equal(Object.hasOwn(untouched, 'preview'), false);
    const cache = app.locals.configStore.snapshot().cache;
    const savedPage = cache.readPage(JSON.stringify(['bots', null]));
    assert.equal(savedPage.items.every(bot => !Object.hasOwn(bot, 'preview')), true);
    assert.equal(Object.hasOwn(cache.readBot('agent_demo'), 'preview'), false);
    const again = await api(origin, '/api/bots', { revision });
    assert.equal(again.data.cache.source, 'cloud');
    assert.equal(again.data.items.find(bot => bot.id === 'agent_demo').preview, '从一个小目标开始。');
    assert.equal(cache.readPage(JSON.stringify(['bots', null])) !== null, true);
  });
});

test('stale fallback recomputes previews from the current cache without invalidating pages', async () => {
  const cloud = mockCloud();
  cloud.events.set('sess_demo', [
    event('evt_user_1', 'user', '你好', day(1)),
    event('evt_answer_1', 'assistant', '第一条建议。', day(2)),
  ]);
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    await api(origin, '/api/bots/agent_demo/messages', { revision });
    await api(origin, '/api/bots', { revision });
    cloud.hooks.set('GET /agents', () => cloud.error(503));
    const stale = await api(origin, '/api/bots', { revision });
    assert.equal(stale.status, 200);
    assert.equal(stale.data.cache.stale, true);
    assert.equal(stale.data.items.find(bot => bot.id === 'agent_demo').preview, '第一条建议。');
    cloud.events.get('sess_demo').push(event('evt_answer_2', 'assistant', '更新的建议。', day(3)));
    await api(origin, '/api/sessions/sess_demo/messages', { revision });
    const refreshed = await api(origin, '/api/bots', { revision });
    assert.equal(refreshed.data.cache.stale, true);
    assert.equal(refreshed.data.items.find(bot => bot.id === 'agent_demo').preview, '更新的建议。');
  });
});

test('blank latest messages fall back to earlier text and derivation failures never fail the list', async () => {
  const cloud = mockCloud();
  cloud.events.set('sess_demo', [
    event('evt_answer_1', 'assistant', '有效预览。', day(1)),
    event('evt_user_blank', 'user', '   ', day(2)),
  ]);
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    await api(origin, '/api/bots/agent_demo/messages', { revision });
    const listed = await api(origin, '/api/bots', { revision });
    assert.equal(listed.data.items.find(bot => bot.id === 'agent_demo').preview, '有效预览。');
    app.locals.configStore.snapshot().cache.close();
    const degraded = await api(origin, '/api/bots', { revision });
    assert.equal(degraded.status, 200);
    assert.equal(degraded.data.items.every(bot => !Object.hasOwn(bot, 'preview')), true);
  });
});