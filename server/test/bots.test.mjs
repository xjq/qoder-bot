import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { api, withApp, withServer, mockCloud, deferred , textBody } from './helpers.mjs';
import { createApp } from '../app.mjs';
import { createSseParser } from '../stream.mjs';
import { ROUTINE_TOOL, SKILL_TOOL, LIST_PEER_BOTS_TOOL, SEND_BOT_MESSAGE_TOOL } from '../bot-format.mjs';
import { realCatalogEntry, QWEN4_MAX_ID } from './helpers.mjs';

const input = () => ({ name: ' abc ', system: 'TEST ONLY: name=abc', avatar: { shape: 'star', color: 'blue' }, operationId: randomUUID() });
const connect = async origin => (await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } })).data.revision;

test('damaged Agent success is an unknown creation outcome, not a retryable read error', async () => {
  const cloud = mockCloud();
  cloud.hooks.set('POST /agents', () => cloud.json({ type: 'agent' }));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await api(origin, '/api/bots', { method: 'POST', body: input(), revision });
    assert.equal(result.data.error.code, 'CREATE_OUTCOME_UNKNOWN');
    assert.equal(result.data.error.retryable, false);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/agents').length, 1);
  });
});

test('cloud-confirmed creation remains201 with cache warning if SQLite fails afterwards', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    cloud.hooks.set('POST /agents', () => { app.locals.configStore.snapshot().cache.close(); });
    const result = await api(origin, '/api/bots', { method: 'POST', body: input(), revision });
    assert.equal(result.status, 201);
    assert.equal(result.data.bot.id, 'agent_2');
    assert.equal(result.headers.get('x-qoderbot-cache-status'), 'error');
    assert.equal(cloud.agents.length, 2);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/agents').length, 1);
  });
});

test('creating Bot uses fixed model and starts one welcome Session without files', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const body = input();
    const result = await api(origin, '/api/bots', { method: 'POST', body, revision });
    assert.equal(result.status, 201);
    assert.deepEqual(result.data.bot, { id: 'agent_2', name: 'abc', avatar: { shape: 'star', color: 'blue' }, group: null, kind: 'chat', welcomeEnabled: true });
    const call = cloud.calls.find(call => call.path === '/agents' && call.method === 'POST');
    assert.deepEqual(call.body, { name: 'qoderbot_abc', model: { id: 'mode-6b51c5e2eee3482b95357e47b3509642', context_window: 1000000 }, system: body.system, description: '{"shape":"star","color":"blue","group":null}', tools: [{ type: 'agent_toolset_20260401' }, ROUTINE_TOOL, SKILL_TOOL, LIST_PEER_BOTS_TOOL, SEND_BOT_MESSAGE_TOOL], metadata: { qoderbot_welcome_v1: 'enabled' } });
    assert.equal(call.headers.get('idempotency-key'), body.operationId);
    assert.equal(result.data.session.botId, result.data.bot.id);
    assert.equal(result.data.session.environmentId, 'env_default');
    assert.equal(result.data.session.status, 'running');
    assert.deepEqual(result.data.session.welcome, { status: 'sent', messageId: 'evt_user_1' });
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/sessions').length, 1);
    const trigger = cloud.calls.find(call => call.method === 'POST' && call.path === `/sessions/${result.data.session.id}/events`);
    assert.equal(trigger.body.events[0].type, 'user.message');
    assert.match(trigger.body.events[0].content[0].text, /展示名称是"abc"/);
    assert.match(trigger.body.events[0].content[0].text, /提问示例/);
    assert.equal(trigger.body.events[0].content[0].text.includes('qoderbot_'), false);
    assert.equal(cloud.calls.some(call => call.path.startsWith('/files')), false);
    const repeated = await api(origin, '/api/bots', { method: 'POST', body, revision });
    assert.equal(repeated.data.bot.id, result.data.bot.id);
    assert.equal(repeated.data.session.id, result.data.session.id);
    assert.equal(cloud.agents.length, 2);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/sessions').length, 1);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path.endsWith('/events')).length, 1);
  });
});

test('welcome uses the public movie Bot name and requests topic-specific questions without changing its system', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const created = await api(origin, '/api/bots', { method: 'POST', body: { ...input(), name: '电影大师', system: '你是电影大师，可以完成各种各样的任务。' }, revision });
    assert.equal(created.status, 201);
    const agent = cloud.agents.find(agent => agent.id === created.data.bot.id);
    assert.equal(agent.name, 'qoderbot_电影大师');
    assert.equal(agent.system, '你是电影大师，可以完成各种各样的任务。');
    const trigger = cloud.events.get(created.data.session.id).find(event => event.type === 'user.message');
    assert.match(trigger.content[0].text, /展示名称是"电影大师"/);
    assert.match(trigger.content[0].text, /结合名称.*主题/);
    assert.match(trigger.content[0].text, /三条.*提问示例/);
    assert.equal(trigger.content[0].text.includes('qoderbot_'), false);
    const before = cloud.calls.filter(call => call.method === 'POST' && call.path.endsWith('/events')).length;
    await api(origin, `/api/bots/${created.data.bot.id}/session`, { method: 'POST', body: {}, revision });
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path.endsWith('/events')).length, before);
  });
});

test('a pending welcome keeps its original display name across a Bot rename and hides a lost acknowledgement after restart', async () => {
  const cloud = mockCloud();
  cloud.hooks.set('POST /sessions/sess_2/events', () => cloud.error(429));
  await withApp(cloud, async (origin, app, cacheDir) => {
    const revision = await connect(origin);
    const created = await api(origin, '/api/bots', { method: 'POST', body: { ...input(), name: '电影大师' }, revision });
    assert.equal(created.data.session.welcome.status, 'pending');
    const first = cloud.calls.find(call => call.method === 'POST' && call.path.endsWith('/events')).body.events[0].content[0].text;
    assert.match(first, /展示名称是"电影大师"/);
    cloud.agents.find(agent => agent.id === created.data.bot.id).name = 'qoderbot_音乐大师';
    cloud.hooks.delete('POST /sessions/sess_2/events');
    cloud.hooks.set('POST /sessions/sess_2', call => {
      if (JSON.parse(call.body.metadata.qoderbot_welcome_v1).status === 'sent') throw new TypeError('TEST ONLY lost acknowledgement');
    });
    const retried = await api(origin, '/api/bots/agent_2/session', { method: 'POST', body: {}, revision });
    assert.equal(retried.status, 200);
    const sent = cloud.events.get('sess_2').find(event => event.type === 'user.message');
    assert.equal(sent.content[0].text, first);
    const marker = JSON.parse(cloud.sessions.find(session => session.id === 'sess_2').metadata.qoderbot_welcome_v1);
    assert.match(marker.promptHash, /^[a-f0-9]{64}$/);
    await app.locals.shutdown();
    await withServer(createApp({ fetchImpl: cloud.fetch, cacheDir }), async nextOrigin => {
      const config = await api(nextOrigin, '/api/config');
      const history = await api(nextOrigin, '/api/sessions/sess_2/messages', { revision: config.data.revision });
      assert.equal(history.status, 200);
      assert.deepEqual(history.data.items, []);
      assert.equal(history.data.session.welcome.messageId, sent.id);
      assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path.endsWith('/events')).length, 2);
    });
  });
});

test('invalid Bot input cannot override tools/model/description or make cloud writes', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    for (const override of [{ model: 'other' }, { tools: ['Bash'] }, { description: 'arbitrary' }, { name: '' }, { system: '' }, { avatar: { shape: '<svg>', color: 'blue' } }, { operationId: 'not-uuid' }]) {
      const result = await api(origin, '/api/bots', { method: 'POST', body: { ...input(), ...override }, revision });
      assert.equal(result.status, 400);
    }
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/agents').length, 0);
  });
});

test('an unavailable or disabled default model and an unsupported 1M tier are explicit instead of silently downgraded', async () => {
  // Issue #114: the default is the catalog entry named Qwen4-Max. Entries are shaped like the
  // real catalog (opaque ids, display_name); neither `auto` nor another product is a fallback.
  const qwen4Max = (change = {}) => realCatalogEntry(QWEN4_MAX_ID, 'Qwen4-Max', change);
  const glm54 = realCatalogEntry('mode-0effee77178043b29c05089b0adb2f83', 'GLM-5.4');
  for (const [models, code] of [
    [[glm54], 'MODEL_UNAVAILABLE'],
    [[realCatalogEntry('mode-legacy', 'Auto')], 'MODEL_UNAVAILABLE'],
    [[realCatalogEntry('mode-preview', 'Qwen4-Max-Preview')], 'MODEL_UNAVAILABLE'],
    [[qwen4Max({ is_enabled: false })], 'MODEL_UNAVAILABLE'],
    [[qwen4Max({ available_context_windows: [200000] })], 'CONTEXT_WINDOW_UNSUPPORTED'],
    [[qwen4Max({ available_context_windows: [1048576] })], 'CONTEXT_WINDOW_UNSUPPORTED'],
  ]) {
    const cloud = mockCloud(); cloud.models.splice(0, cloud.models.length, ...models);
    await withApp(cloud, async origin => {
      const revision = await connect(origin);
      const result = await api(origin, '/api/bots', { method: 'POST', body: input(), revision });
      assert.equal(result.status, 409);
      assert.equal(result.data.error.code, code);
      // Group Bots fail the same way: neither can be created without the Qwen4-Max entry.
      const group = await api(origin, '/api/bots/group', { method: 'POST', revision,
        body: { name: '研发群', operationId: randomUUID(), members: ['agent_demo'] } });
      assert.equal(group.status, 409);
      assert.equal(group.data.error.code, code);
      assert.equal(cloud.calls.some(call => call.method === 'POST' && call.path === '/agents'), false);
    });
  }
});

test('lost Agent creation response is unknown and never automatically resent', async () => {
  const cloud = mockCloud();
  cloud.hooks.set('POST /agents', () => { throw new TypeError('TEST ONLY unknown outcome'); });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await api(origin, '/api/bots', { method: 'POST', body: input(), revision });
    assert.equal(result.status, 502);
    assert.equal(result.data.error.code, 'CREATE_OUTCOME_UNKNOWN');
    assert.equal(result.data.error.retryable, false);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/agents').length, 1);
  });
});

test('welcome trigger is absent from history, cache and initial SSE but identical later user text stays visible after restart', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app, cacheDir) => {
    const revision = await connect(origin);
    const created = await api(origin, '/api/bots', { method: 'POST', body: input(), revision });
    assert.ok(created.data.session, 'creation should return its initialized Session');
    const id = created.data.session.id;
    const trigger = cloud.events.get(id).find(event => event.type === 'user.message');
    cloud.emit(id, { id: 'evt_welcome_reply', type: 'agent.message', content: [{ type: 'text', text: '你好，我是abc！说明目标、背景和输出格式。' }] });
    cloud.sessions.find(session => session.id === id).status = 'idle';
    const later = await api(origin, `/api/sessions/${id}/messages`, { method: 'POST', ...textBody(trigger.content[0].text), revision });
    assert.equal(later.status, 202);
    const history = await api(origin, `/api/sessions/${id}/messages`, { revision });
    assert.deepEqual(history.data.items.map(message => message.id), ['evt_welcome_reply', later.data.userMessage.id]);
    assert.equal(app.locals.configStore.snapshot().cache.listMessages(id).some(message => message.id === trigger.id), false);
    const controller = new AbortController();
    try {
      const response = await fetch(`${origin}/api/sessions/${id}/stream`, { headers: { 'X-QoderBot-Revision': revision }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]) });
      assert.equal(response.status, 200);
      const frames = [], reader = response.body.getReader(), decoder = new TextDecoder();
      const parser = createSseParser(frame => frames.push(JSON.parse(frame.data)));
      while (!frames.some(frame => frame.type === 'ready')) {
        const chunk = await reader.read();
        assert.equal(chunk.done, false);
        parser.push(decoder.decode(chunk.value, { stream: true }));
      }
      assert.equal(frames.some(frame => frame.message?.id === trigger.id), false);
      assert.ok(frames.some(frame => frame.type === 'cursor'));
      assert.ok(frames.some(frame => frame.message?.id === 'evt_welcome_reply'));
      assert.ok(frames.some(frame => frame.message?.id === later.data.userMessage.id));
    } finally { controller.abort(); }
    await app.locals.shutdown();
    await withServer(createApp({ fetchImpl: cloud.fetch, cacheDir }), async nextOrigin => {
      const config = await api(nextOrigin, '/api/config');
      const recovered = await api(nextOrigin, `/api/sessions/${id}/messages`, { revision: config.data.revision });
      assert.deepEqual(recovered.data.items.map(message => message.id), ['evt_welcome_reply', later.data.userMessage.id]);
      assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path.endsWith('/events')).length, 2);
    });
  });
});

test('Session failure after Bot creation is partial success and recovery does not recreate the Bot', async () => {
  const cloud = mockCloud();
  cloud.hooks.set('POST /sessions', () => cloud.error(400));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const created = await api(origin, '/api/bots', { method: 'POST', body: input(), revision });
    assert.equal(created.status, 201);
    assert.equal(created.data.bot.id, 'agent_2');
    assert.equal(created.data.session, null);
    assert.equal(created.data.bot.welcomeEnabled, true);
    const list = await api(origin, '/api/bots', { revision });
    assert.equal(list.data.items.find(bot => bot.id === created.data.bot.id).welcomeEnabled, true);
    assert.equal(created.data.initializationError.code, 'INVALID_INPUT');
    cloud.hooks.delete('POST /sessions');
    const recovered = await api(origin, '/api/bots/agent_2/session', { method: 'POST', body: {}, revision });
    assert.equal(recovered.status, 200);
    assert.deepEqual(recovered.data.session.welcome, { status: 'sent', messageId: 'evt_user_1' });
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/agents').length, 1);
  });
});

test('lost welcome send remains unknown and read-only recovery never resends it', async () => {
  const cloud = mockCloud();
  cloud.hooks.set('POST /sessions/sess_2/events', () => { throw new TypeError('TEST ONLY lost response'); });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const created = await api(origin, '/api/bots', { method: 'POST', body: input(), revision });
    assert.equal(created.status, 201);
    assert.ok(created.data.session);
    assert.equal(created.data.initializationError.code, 'SEND_OUTCOME_UNKNOWN');
    assert.equal(created.data.session.welcome.status, 'unknown');
    cloud.hooks.delete('POST /sessions/sess_2/events');
    const check = await api(origin, '/api/bots/agent_2/session', { method: 'POST', body: {}, revision });
    assert.equal(check.data.session.welcome.status, 'unknown');
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path.endsWith('/events')).length, 1);
    const send = await api(origin, '/api/sessions/sess_2/messages', { method: 'POST', ...textBody('must wait'), revision });
    assert.equal(send.status, 409);
  });
});

test('lost sent-marker patch is resolved from cloud event IDs without another welcome turn', async () => {
  const cloud = mockCloud();
  cloud.hooks.set('POST /sessions/sess_2', call => {
    if (JSON.parse(call.body.metadata.qoderbot_welcome_v1).status === 'sent') throw new TypeError('TEST ONLY lost patch');
  });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const created = await api(origin, '/api/bots', { method: 'POST', body: input(), revision });
    assert.equal(created.status, 201);
    assert.ok(created.data.session);
    const history = await api(origin, '/api/sessions/sess_2/messages', { revision });
    assert.equal(history.status, 200);
    assert.deepEqual(history.data.items, []);
    assert.deepEqual(history.data.session.welcome, { status: 'sent', messageId: 'evt_user_1' });
    const check = await api(origin, '/api/bots/agent_2/session', { method: 'POST', body: {}, revision });
    assert.equal(check.data.session.id, 'sess_2');
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path.endsWith('/events')).length, 1);
  });
});

test('welcome initialization blocks another user send until its cloud trigger is accepted', async () => {
  const cloud = mockCloud(), entered = deferred(), release = deferred();
  cloud.hooks.set('POST /sessions/sess_2/events', async () => { entered.resolve(); await release.promise; });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const creating = api(origin, '/api/bots', { method: 'POST', body: input(), revision });
    await entered.promise;
    try {
      const send = await api(origin, '/api/sessions/sess_2/messages', { method: 'POST', ...textBody('too early'), revision });
      assert.equal(send.status, 409);
    } finally { release.resolve(); }
    assert.equal((await creating).status, 201);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path.endsWith('/events')).length, 1);
  });
});

test('a definite rejection of the sending marker leaves welcome pending and safely retryable', async () => {
  const cloud = mockCloud();
  cloud.hooks.set('POST /sessions/sess_2', () => cloud.error(400));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const created = await api(origin, '/api/bots', { method: 'POST', body: input(), revision });
    assert.equal(created.data.session.welcome.status, 'pending');
    assert.equal(cloud.calls.some(call => call.method === 'POST' && call.path.endsWith('/events')), false);
    cloud.hooks.delete('POST /sessions/sess_2');
    const retried = await api(origin, '/api/bots/agent_2/session', { method: 'POST', body: {}, revision });
    assert.equal(retried.data.session.welcome.status, 'sent');
    assert.equal(cloud.sessions.length, 2);
  });
});

test('a Session success missing its welcome marker is unknown rather than a silent empty chat', async () => {
  const cloud = mockCloud();
  cloud.hooks.set('POST /sessions', call => cloud.json({ id: 'sess_unmarked', agent: call.body.agent, environment_id: call.body.environment_id, status: 'idle', archived_at: null, metadata: {} }));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const created = await api(origin, '/api/bots', { method: 'POST', body: input(), revision });
    assert.equal(created.status, 201);
    assert.equal(created.data.session, null);
    assert.equal(created.data.initializationError.code, 'CREATE_OUTCOME_UNKNOWN');
  });
});

test('an unknown Session creation cannot be repeated just because the list still returns empty', async () => {
  const cloud = mockCloud();
  cloud.hooks.set('POST /sessions', () => { throw new TypeError('TEST ONLY lost Session response'); });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const created = await api(origin, '/api/bots', { method: 'POST', body: input(), revision });
    assert.equal(created.status, 201);
    assert.equal(created.data.initializationError.code, 'CREATE_OUTCOME_UNKNOWN');
    cloud.hooks.delete('POST /sessions');
    const retried = await api(origin, '/api/bots/agent_2/session', { method: 'POST', body: {}, revision });
    assert.equal(retried.status, 502);
    assert.equal(retried.data.error.code, 'CREATE_OUTCOME_UNKNOWN');
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/sessions').length, 1);
  });
});

test('history fails closed when the trigger appears after an empty initialization lookup', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const created = await api(origin, '/api/bots', { method: 'POST', body: input(), revision });
    const id = created.data.session.id;
    const trigger = cloud.events.get(id).find(event => event.type === 'user.message');
    const rawSession = cloud.sessions.find(session => session.id === id);
    rawSession.metadata.qoderbot_welcome_v1 = JSON.stringify({ ...JSON.parse(rawSession.metadata.qoderbot_welcome_v1), status: 'sending', messageId: null });
    let reads = 0;
    cloud.hooks.set(`GET /sessions/${id}/events`, () => cloud.json({ data: ++reads === 2 ? [trigger] : [], has_more: false, next_page: null }));
    const history = await api(origin, `/api/sessions/${id}/messages`, { revision });
    assert.equal(history.status, 502);
    assert.equal(history.data.error.code, 'SEND_OUTCOME_UNKNOWN');
    assert.equal(app.locals.configStore.snapshot().cache.listMessages(id).some(message => message.id === trigger.id), false);
    cloud.hooks.delete(`GET /sessions/${id}/events`);
    const recovered = await api(origin, `/api/sessions/${id}/messages`, { revision });
    assert.equal(recovered.status, 200);
    assert.equal(recovered.data.items.some(message => message.id === trigger.id), false);
  });
});

test('live trigger cannot be shown or cached before its ID is visible in initialization history', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const created = await api(origin, '/api/bots', { method: 'POST', body: input(), revision });
    const id = created.data.session.id;
    const trigger = cloud.events.get(id).find(event => event.type === 'user.message');
    cloud.events.set(id, []);
    const rawSession = cloud.sessions.find(session => session.id === id);
    rawSession.metadata.qoderbot_welcome_v1 = JSON.stringify({ ...JSON.parse(rawSession.metadata.qoderbot_welcome_v1), status: 'sending', messageId: null });
    const controller = new AbortController();
    try {
      const response = await fetch(`${origin}/api/sessions/${id}/stream`, { headers: { 'X-QoderBot-Revision': revision }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]) });
      assert.equal(response.status, 200);
      const frames = [], reader = response.body.getReader(), decoder = new TextDecoder();
      const parser = createSseParser(frame => frames.push(JSON.parse(frame.data)));
      while (!frames.some(frame => frame.type === 'ready')) {
        const chunk = await reader.read();
        assert.equal(chunk.done, false);
        parser.push(decoder.decode(chunk.value, { stream: true }));
      }
      cloud.emit(id, trigger, { persist: false });
      const running = { id: 'evt_probe_running', type: 'session.status_running' };
      cloud.emit(id, running, { persist: false });
      while (!frames.some(frame => frame.type === 'error' || frame.type === 'session.status')) {
        const chunk = await reader.read();
        if (chunk.done) break;
        parser.push(decoder.decode(chunk.value, { stream: true }));
      }
      assert.equal(frames.some(frame => frame.message?.id === trigger.id), false);
      assert.ok(frames.some(frame => frame.error?.code === 'SEND_OUTCOME_UNKNOWN'));
      assert.equal(app.locals.configStore.snapshot().cache.listMessages(id).some(message => message.id === trigger.id), false);
    } finally { controller.abort(); }
  });
});

test('temporary list failure returns explicit cache but 403 never bypasses permissions', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const fresh = await api(origin, '/api/bots', { revision });
    assert.equal(fresh.data.cache.source, 'cloud');
    cloud.hooks.set('GET /agents', () => cloud.error(503));
    const cached = await api(origin, '/api/bots', { revision });
    assert.equal(cached.status, 200);
    assert.deepEqual(cached.data.items, fresh.data.items);
    assert.equal(cached.data.cache.stale, true);
    assert.equal(cached.data.cache.source, 'cache');
    cloud.hooks.set('GET /agents', () => cloud.error(403));
    assert.equal((await api(origin, '/api/bots', { revision })).status, 403);
  });
});
