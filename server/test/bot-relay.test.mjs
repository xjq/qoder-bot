import test from 'node:test';
import assert from 'node:assert/strict';
import { api, withApp, mockCloud, cloudAgent, cloudSession, deferred } from './helpers.mjs';
import { LIST_PEER_BOTS_TOOL, SEND_BOT_MESSAGE_TOOL, ROUTINE_TOOL, SKILL_TOOL,
  formatRelayUserText, formatRelayMetaText, parseRelayMetaEvent, missingRelayTools, mergeRelayTools } from '../bot-format.mjs';
import { normalizeEventMessages } from '../sync-service.mjs';
import { createBotRelayService, MAX_RELAYS_PER_TURN, MAX_MESSAGE_CHARS } from '../bot-relay-service.mjs';
import { AppError } from '../errors.mjs';

const connect = async origin => (await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } })).data.revision;
const sourceId = 'agent_demo', targetId = 'agent_b', sourceSession = 'sess_demo', targetSession = 'sess_b';
const targetBotId = targetId;
const metaOf = text => JSON.parse(text.slice('[QODERBOT_RELAY_META] '.length));

// A second single-chat Bot with its own idle Session; both Sessions carry an anchor so the
// streams below open with a cursor and only observe live frames.
function relayCloud() {
  const cloud = mockCloud();
  cloud.agents.push(cloudAgent(targetId, { name: 'qoderbot_小助手', description: '{"shape":"bunny","color":"orange","group":null}' }));
  cloud.sessions.push(cloudSession(targetSession, targetId, { created_at: '2026-01-04T00:00:00Z' }));
  cloud.events.set(targetSession, []);
  cloud.emit(sourceSession, { id: 'anchor', type: 'fixture.anchor' });
  cloud.emit(targetSession, { id: 'anchor_b', type: 'fixture.anchor' });
  return cloud;
}

async function frameReader(reader) {
  const decoder = new TextDecoder();
  let buffer = '';
  const next = async () => {
    for (;;) {
      const separator = buffer.indexOf('\n\n');
      if (separator >= 0) {
        const text = buffer.slice(0, separator); buffer = buffer.slice(separator + 2);
        if (!text.includes('data:')) continue;
        const data = text.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
        return { event: JSON.parse(data), frameId: text.match(/^id: (.+)$/m)?.[1] ?? null };
      }
      const result = await reader.read();
      if (result.done) throw new Error('SSE ended before expected frame');
      buffer += decoder.decode(result.value, { stream: true });
    }
  };
  return next;
}

async function openStream(origin, revision, controller, sessionId, cursor) {
  const response = await fetch(`${origin}/api/sessions/${sessionId}/stream`, {
    headers: { 'X-QoderBot-Revision': revision, ...(cursor ? { 'Last-Event-ID': cursor } : {}) },
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
  });
  assert.equal(response.status, 200);
  const next = await frameReader(response.body.getReader());
  assert.equal((await next()).event.type, 'ready');
  return next;
}

const toolUse = (id, name, input) => ({ id, type: 'agent.custom_tool_use', name, input });
const relayCall = (id, message = '今晚8点同步进度', targetBotId = targetId) => toolUse(id, 'send_bot_message', { targetBotId, message });
const requiresActionIdle = id => ({ id: `idle_${id}`, type: 'session.status_idle', stop_reason: { type: 'requires_action', event_ids: [id] } });
const targetWrites = cloud => cloud.calls.filter(call => call.method === 'POST' && call.path === `/sessions/${targetSession}/events`);
const toolResults = cloud => cloud.calls.filter(call => call.method === 'POST' && call.path === `/sessions/${sourceSession}/events`)
  .flatMap(call => call.body.events).filter(event => event.type === 'user.custom_tool_result');
const stored = (cloud, sessionId) => cloud.events.get(sessionId);

// Drains frames until one of the given types arrives; returns it with the frames read before it.
async function until(next, types, frameId = null) {
  const seen = [];
  for (let guard = 0; guard < 50; guard++) {
    const frame = await next();
    if (types.includes(frame.event.type) && (frameId === null || frame.frameId === frameId)) return { frame, seen };
    seen.push(frame);
  }
  throw new Error(`Expected one of ${types}`);
}

test('tool definitions and merge helpers keep existing tools and never duplicate relay tools', () => {
  assert.deepEqual(missingRelayTools(undefined), [LIST_PEER_BOTS_TOOL, SEND_BOT_MESSAGE_TOOL]);
  assert.deepEqual(missingRelayTools([{ type: 'agent_toolset_20260401' }, ROUTINE_TOOL]), [LIST_PEER_BOTS_TOOL, SEND_BOT_MESSAGE_TOOL]);
  const partial = [{ type: 'agent_toolset_20260401' }, { type: 'custom', name: 'list_peer_bots', input_schema: {} }];
  assert.deepEqual(missingRelayTools(partial), [SEND_BOT_MESSAGE_TOOL]);
  const merged = mergeRelayTools(partial);
  assert.equal(merged.length, 3);
  assert.equal(merged[1], partial[1]);
  assert.deepEqual(mergeRelayTools(merged), merged);
  assert.equal(LIST_PEER_BOTS_TOOL.input_schema.additionalProperties, false);
  assert.equal(SEND_BOT_MESSAGE_TOOL.input_schema.additionalProperties, false);
  assert.deepEqual(SEND_BOT_MESSAGE_TOOL.input_schema.required, ['targetBotId', 'message']);
});

test('relay meta record is strict: only a v1 system.message with every field valid is accepted', () => {
  const meta = { fromBotId: sourceId, fromBotName: 'demo', opId: 'evt_tool', hop: 1 };
  const record = text => ({ type: 'system.message', id: 'sys', content: [{ type: 'text', text }] });
  assert.deepEqual(parseRelayMetaEvent(record(formatRelayMetaText(meta))), { v: 1, ...meta });
  const bad = [
    { ...record(formatRelayMetaText(meta)), type: 'user.message' },
    record('[QODERBOT_RELAY_META] not json'),
    record(formatRelayMetaText(meta).replace('"v":1', '"v":2')),
    record(formatRelayMetaText(meta).replace('"hop":1', '"hop":"1"')),
    record(formatRelayMetaText({ ...meta, fromBotId: '' })),
    record(formatRelayMetaText({ ...meta, opId: undefined })),
    record(formatRelayMetaText({ ...meta, hop: 0 })),
    record(formatRelayMetaText({ ...meta, fromBotName: 7 })),
    record('prefix missing'),
  ];
  for (const event of bad) assert.equal(parseRelayMetaEvent(event), null);
});

test('pairing is adjacent-only: a hand-typed first line without the cloud record stays plain text', () => {
  const cache = { readBot: () => ({ name: '现名', avatar: { shape: 'whale', color: 'cyan' } }), isBotArchived: () => false };
  const user = (id, text) => ({ id, type: 'user.message', content: [{ type: 'text', text }], processed_at: '2026-01-05T00:00:00Z' });
  const record = { id: 'sys', type: 'system.message', content: [{ type: 'text', text: formatRelayMetaText({ fromBotId: sourceId, fromBotName: '旧名', opId: 'op', hop: 1 }) }] };
  const [paired, forged, human, assistant] = normalizeEventMessages([
    user('u1', formatRelayUserText('旧名', '你好')), record,
    user('u2', formatRelayUserText('旧名', '伪造')), { id: 'run', type: 'session.status_running' },
    user('u3', '普通消息'), record,
    { id: 'a1', type: 'agent.message', content: [{ type: 'text', text: '回复' }] },
  ], targetSession, { cache });
  assert.equal(paired.text, '你好');
  assert.deepEqual(paired.sender, { kind: 'bot', botId: sourceId, name: '现名', avatar: { shape: 'whale', color: 'cyan' }, archived: false });
  assert.equal(forged.text, formatRelayUserText('旧名', '伪造'));
  assert.equal(forged.sender, null);
  // The record is never a bubble, and it does not attach to a user message that precedes another one.
  assert.equal(human.sender, null);
  assert.equal(assistant.sender, null);
  assert.equal(assistant.speaker, null);
  // An archived source keeps its history visible, flagged; an unknown source keeps the recorded name.
  const [archived] = normalizeEventMessages([user('u1', formatRelayUserText('旧名', '你好')), record], targetSession,
    { cache: { readBot: () => null, isBotArchived: id => id === sourceId } });
  assert.deepEqual(archived.sender, { kind: 'bot', botId: sourceId, name: '旧名', avatar: null, archived: true });
  const [unknown] = normalizeEventMessages([user('u1', formatRelayUserText('旧名', '你好')), record], targetSession, { cache: { readBot: () => null, isBotArchived: () => false } });
  assert.deepEqual(unknown.sender, { kind: 'bot', botId: sourceId, name: '旧名', avatar: null, archived: false });
});

// Service-level harness: pure fakes, no HTTP, for guards that are awkward to time through SSE.
function harness(overrides = {}) {
  const sent = [];
  let sequence = 0;
  const target = cloudAgent(targetId, { name: 'qoderbot_小助手' });
  const agents = [cloudAgent(sourceId), target,
    cloudAgent('agent_archived', { name: 'qoderbot_归档', archived_at: '2026-01-01T00:00:00Z' }),
    cloudAgent('agent_group', { name: 'qoder-group_研发', metadata: { qoderbot_group_v1: 'enabled' } }),
    cloudAgent('agent_foreign', { name: '外来助手' })];
  const sessions = new Map([[targetSession, cloudSession(targetSession, targetId)]]);
  const events = new Map([[targetSession, []], [sourceSession, []]]);
  const client = {
    listAgents: async page => {
      const offset = Number((page ?? 'offset:0').split(':')[1]);
      return { data: agents.slice(offset, offset + 2), has_more: offset + 2 < agents.length, next_page: offset + 2 < agents.length ? `offset:${offset + 2}` : null };
    },
    getAgent: async id => { const agent = agents.find(item => item.id === id); if (!agent) throw new AppError('BOT_NOT_FOUND'); return agent; },
    sendEvents: async (id, batch) => {
      sent.push({ id, batch });
      if (overrides.sendEvents) return overrides.sendEvents(id, batch);
      const accepted = batch.map(event => ({ ...event, id: `evt_${++sequence}`, processed_at: '2026-01-05T00:00:00Z' }));
      events.get(id).push(...accepted);
      sessions.get(id).status = 'running';
      return { data: accepted };
    },
    listEvents: async (id, page) => ({ data: [...events.get(id)].reverse(), has_more: false, next_page: null }),
    listSessions: async (id, page) => ({ data: [...sessions.values()], has_more: false, next_page: null }),
  };
  const context = { cache: { id: 'cache-one', revisionOf: null, readBot: id => (id === sourceId ? { name: 'demo', avatar: { shape: 'star', color: 'blue' } } : null), isBotArchived: () => false },
    revision: 'rev-one', isCurrent: () => true, assertCurrent() {}, cacheWarning() {}, client,
    withFreshClient: async action => action(client) };
  const botService = {
    assertLive: async (ctx, id) => { const agent = await client.getAgent(id); if (agent.archived_at) throw new AppError('BOT_ARCHIVED'); return { id, name: agent.name.replace(/^qoder(?:bot|group)_/, ''), kind: agent.metadata?.qoderbot_group_v1 ? 'group' : 'chat' }; },
    archivedLocally: (ctx, id) => id === 'agent_archived', withBotMutation: async (ctx, id, action) => action(),
    ...overrides.botService,
  };
  const sessionService = {
    prepareRelaySession: async (ctx, id) => {
      let session = [...sessions.values()].find(item => (item.agent?.id ?? item.agent) === id);
      if (!session) { session = cloudSession('sess_new', id); sessions.set(session.id, session); events.set(session.id, []); }
      if (session.status !== 'idle') throw new AppError('SESSION_BUSY');
      return session;
    },
    withSessionSendLock: async (ctx, id, action) => action(),
    ...overrides.sessionService,
  };
  const service = createBotRelayService({ botService, sessionService });
  return { service, context, client, sent, events, sessions, agents };
}

test('list_peer_bots pages through every Agent and returns only the minimal projection of eligible Bots', async () => {
  const { service, context } = harness();
  const peers = await service.listPeerBots(context, sourceId, { id: 'evt_list', name: 'list_peer_bots', input: {} });
  assert.deepEqual(peers, [{ botId: targetId, name: '小助手', groupName: null }]);
  for (const badInput of [{ extra: 1 }, [], 'x']) {
    await assert.rejects(service.listPeerBots(context, sourceId, { id: 'evt_list', name: 'list_peer_bots', input: badInput }), error => error.code === 'INVALID_INPUT');
  }
  await assert.rejects(service.listPeerBots(context, sourceId, { id: 'evt_list', name: 'send_bot_message', input: {} }), error => error.code === 'INVALID_INPUT');
});

test('send_bot_message validates input and guards before any cloud write', async () => {
  const { service, context, sent, sessions } = harness();
  const call = (input, id = `evt_${sent.length}`) => ({ id, name: 'send_bot_message', input });
  const limit = { turnRelayCount: 0 };
  const failed = async (input, code, id) => {
    const result = await service.sendBotMessage(context, sourceId, sourceSession, call(input, id), limit);
    assert.equal(result.status, 'failed', JSON.stringify(input));
    assert.equal(result.error.code, code);
    assert.equal(result.targetMessageId, null);
  };
  await failed({ targetBotId }, 'INVALID_INPUT', 'a1');
  await failed({ message: 'x' }, 'INVALID_INPUT', 'a2');
  await failed({ targetBotId, message: 'x', extra: 1 }, 'INVALID_INPUT', 'a3');
  await failed({ targetBotId, message: '   ' }, 'INVALID_INPUT', 'a4');
  await failed({ targetBotId, message: 'a'.repeat(MAX_MESSAGE_CHARS + 1) }, 'INVALID_INPUT', 'a5');
  await failed({ targetBotId, message: '含\0空字节' }, 'INVALID_INPUT', 'a6');
  await failed({ targetBotId, message: '含\x07控制符' }, 'INVALID_INPUT', 'a7');
  await failed({ targetBotId: '../x', message: 'ok' }, 'INVALID_INPUT', 'a8');
  await failed({ targetBotId: sourceId, message: '发给自己' }, 'INVALID_INPUT', 'a9');
  await failed({ targetBotId: 'agent_group', message: '发给群' }, 'INVALID_INPUT', 'a10');
  await failed({ targetBotId: 'agent_foreign', message: '发给外来' }, 'INVALID_INPUT', 'a11');
  await failed({ targetBotId: 'agent_archived', message: '发给归档' }, 'BOT_ARCHIVED', 'a12');
  await failed({ targetBotId: 'agent_missing', message: '不存在' }, 'BOT_NOT_FOUND', 'a13');
  assert.equal(sent.length, 0);
  // Newlines and tabs are ordinary text; the limit counts Unicode code points after trimming.
  const exact = await service.sendBotMessage(context, sourceId, sourceSession, call({ targetBotId, message: `  ${'字'.repeat(MAX_MESSAGE_CHARS)}  ` }, 'b1'), limit);
  assert.equal(exact.status, 'sent', JSON.stringify(exact));
  sessions.get(targetSession).status = 'idle';
  const multi = await service.sendBotMessage(context, sourceId, sourceSession, call({ targetBotId, message: '第一行\n第二行\t缩进' }, 'b2'), limit);
  assert.equal(multi.status, 'sent', JSON.stringify(multi));
  assert.equal(sent.length, 2);
  assert.equal(sent[1].batch[0].content[0].text, '[来自 Bot「demo」的消息]\n第一行\n第二行\t缩进');
});

test('a turn may relay at most three times; a turn that started from a relayed message may not relay', async () => {
  const { service, context, sent, sessions } = harness();
  const call = id => ({ id, name: 'send_bot_message', input: { targetBotId, message: '请跟进' } });
  for (let round = 1; round <= MAX_RELAYS_PER_TURN; round++) {
    sessions.get(targetSession).status = 'idle';
    const result = await service.sendBotMessage(context, sourceId, sourceSession, call(`q${round}`), { turnHop: 0, turnRelayCount: round });
    assert.equal(result.status, 'sent', JSON.stringify(result));
  }
  sessions.get(targetSession).status = 'idle';
  const fourth = await service.sendBotMessage(context, sourceId, sourceSession, call('q4'), { turnHop: 0, turnRelayCount: MAX_RELAYS_PER_TURN + 1 });
  assert.equal(fourth.status, 'failed');
  assert.equal(fourth.error.code, 'RELAY_TURN_LIMIT');
  assert.equal(sent.length, 3);
  const hopped = await service.sendBotMessage(context, sourceId, sourceSession, call('h1'), { turnHop: 1, turnRelayCount: 0 });
  assert.equal(hopped.error.code, 'RELAY_HOP_LIMIT');
  assert.equal(sent.length, 3);
});

test('when the opening message was not observed, the source Session history decides the hop read-only', async () => {
  const { service, context, sent, events } = harness();
  const record = { id: 'sys', type: 'system.message', content: [{ type: 'text', text: formatRelayMetaText({ fromBotId: targetId, fromBotName: 'b', opId: 'op', hop: 1 }) }] };
  events.get(sourceSession).push(
    { id: 'in', type: 'user.message', content: [{ type: 'text', text: formatRelayUserText('b', '转给你') }] }, record,
    { id: 'run', type: 'session.status_running' },
    { id: 'tool', type: 'agent.custom_tool_use', name: 'send_bot_message', input: {} },
    { id: 'result', type: 'user.custom_tool_result', custom_tool_use_id: 'tool', content: [] });
  const call = { id: 'h2', name: 'send_bot_message', input: { targetBotId, message: '再转' } };
  const blocked = await service.sendBotMessage(context, sourceId, sourceSession, call);
  assert.equal(blocked.error.code, 'RELAY_HOP_LIMIT');
  // A human message after the relayed one starts a fresh turn.
  events.get(sourceSession).push({ id: 'human', type: 'user.message', content: [{ type: 'text', text: '请发给小助手' }] }, { id: 'run2', type: 'session.status_running' });
  const allowed = await service.sendBotMessage(context, sourceId, sourceSession, { ...call, id: 'h3' });
  assert.equal(allowed.status, 'sent', JSON.stringify(allowed));
  assert.equal(sent.length, 1);
});

test('an uncertain write is never replayed: one read-only look confirms the record or reports unknown', async () => {
  let attempts = 0;
  const { service, context, events } = harness({ sendEvents: async (id, batch) => {
    attempts++;
    // Upstream stored the batch but the answer was lost.
    events.get(id).push(...batch.map(event => ({ ...event, id: `evt_late_${events.get(id).length}` })));
    return { nope: true };
  } });
  const call = { id: 'u1', name: 'send_bot_message', input: { targetBotId, message: '已收到但丢失回执' } };
  const confirmed = await service.sendBotMessage(context, sourceId, sourceSession, call);
  assert.equal(confirmed.status, 'sent', JSON.stringify(confirmed));
  assert.ok(confirmed.targetMessageId);
  assert.equal(attempts, 1);
  const { service: silent, context: other } = harness({ sendEvents: async () => { throw new AppError('SEND_OUTCOME_UNKNOWN'); } });
  const unknown = await silent.sendBotMessage(other, sourceId, sourceSession, { ...call, id: 'u2' });
  assert.equal(unknown.status, 'unknown');
  assert.equal(unknown.error.code, 'SEND_OUTCOME_UNKNOWN');
  assert.equal(unknown.targetMessageId, null);
  assert.equal(unknown.targetSessionId, targetSession);
  assert.equal((await silent.sendBotMessage(other, sourceId, sourceSession, { ...call, id: 'u2' })).status, 'unknown');
  const check = await silent.checkRelayDelivery(other, sourceId, { operationId: 'u2', targetBotId });
  assert.deepEqual(check, { status: 'unknown', targetSessionId: null, targetMessageId: null });
  const found = await service.checkRelayDelivery(context, sourceId, { operationId: 'u1', targetBotId });
  assert.equal(found.status, 'confirmed');
  assert.equal(found.targetSessionId, targetSession);
  assert.equal(found.targetMessageId, confirmed.targetMessageId);
  // The record of another operation or another source is not evidence.
  assert.equal((await service.checkRelayDelivery(context, sourceId, { operationId: 'other', targetBotId })).status, 'unknown');
  assert.equal((await service.checkRelayDelivery(context, 'agent_foreign', { operationId: 'u1', targetBotId })).status, 'unknown');
  await assert.rejects(service.checkRelayDelivery(context, sourceId, { operationId: 'u1', targetBotId: sourceId }), error => error.code === 'INVALID_INPUT');
  await assert.rejects(service.checkRelayDelivery(context, sourceId, { operationId: '', targetBotId }), error => error.code === 'INVALID_INPUT');
});

test('the same tool call is delivered once, and bookkeeping never crosses PAT cache or revision', async () => {
  const { service, context, sent, sessions } = harness();
  const call = { id: 'same', name: 'send_bot_message', input: { targetBotId, message: '只发一次' } };
  const [first, second] = await Promise.all([
    service.sendBotMessage(context, sourceId, sourceSession, call),
    service.sendBotMessage(context, sourceId, sourceSession, call),
  ]);
  assert.equal(first.status, 'sent', JSON.stringify(first));
  assert.deepEqual(second, first);
  await service.sendBotMessage(context, sourceId, sourceSession, call);
  assert.equal(sent.length, 1);
  // Like the cloud, the fake marks the target Session busy after a turn: relax it for the next one.
  const relax = () => sessions.get(targetSession).status = 'idle';
  relax();
  const otherCache = { ...context, cache: { ...context.cache, id: 'cache-two' } };
  const fromOther = await service.sendBotMessage(otherCache, sourceId, sourceSession, call);
  assert.equal(fromOther.status, 'sent', JSON.stringify(fromOther));
  relax();
  const otherRevision = { ...context, revision: 'rev-two' };
  await service.sendBotMessage(otherRevision, sourceId, sourceSession, call);
  assert.equal(sent.length, 3);
  const stale = { ...context, isCurrent: () => false, assertCurrent() { throw new AppError('CONFIG_CHANGED'); } };
  await assert.rejects(service.sendBotMessage(stale, sourceId, sourceSession, { ...call, id: 'stale' }), error => error.code === 'CONFIG_CHANGED');
  assert.equal(sent.length, 3);
  service.shutdown();
});

test('a busy target is refused at once: no queue, no cancel, no write', async () => {
  const { service, context, sent, sessions } = harness();
  sessions.get(targetSession).status = 'running';
  const busy = await service.sendBotMessage(context, sourceId, sourceSession, relayCall('busy'));
  assert.equal(busy.status, 'failed');
  assert.equal(busy.error.code, 'SESSION_BUSY');
  assert.equal(busy.target.name, '小助手');
  assert.equal(sent.length, 0);
  const locked = harness({ botService: { withBotMutation: async () => { throw new AppError('BOT_BUSY'); } } });
  const refused = await locked.service.sendBotMessage(locked.context, sourceId, sourceSession, relayCall('locked'));
  assert.equal(refused.error.code, 'BOT_BUSY');
  assert.equal(locked.sent.length, 0);
});

test('stream: list_peer_bots answers the Bot with the peer list and advances the cursor', { timeout: 10000 }, async () => {
  const cloud = relayCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin), controller = new AbortController();
    try {
      const next = await openStream(origin, revision, controller, sourceSession, 'anchor');
      cloud.emit(sourceSession, toolUse('evt_list', 'list_peer_bots', {}));
      const frame = (await until(next, ['cursor'])).frame;
      assert.equal(frame.frameId, 'evt_list');
      const result = toolResults(cloud).at(-1);
      assert.equal(result.custom_tool_use_id, 'evt_list');
      assert.deepEqual(JSON.parse(result.content[0].text.slice(result.content[0].text.indexOf('['))), [{ botId: targetId, name: '小助手', groupName: null }]);
      assert.equal(cloud.calls.some(call => call.method === 'POST' && call.path.startsWith('/sessions/') && call.path.endsWith('/events') && call.path !== `/sessions/${sourceSession}/events`), false);
    } finally { controller.abort(); }
  });
});

test('stream: a relayed message is one atomic batch with its record, reported to the source Bot and shown to the target stream', { timeout: 10000 }, async () => {
  const cloud = relayCloud();
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin), source = new AbortController(), target = new AbortController();
    try {
      const fromSource = await openStream(origin, revision, source, sourceSession, 'anchor');
      const fromTarget = await openStream(origin, revision, target, targetSession, 'anchor_b');
      cloud.emit(sourceSession, relayCall('evt_relay'));
      const frame = (await until(fromSource, ['bot_message.result'])).frame;
      assert.equal(frame.frameId, 'evt_relay');
      assert.equal(frame.event.status, 'sent', JSON.stringify(frame.event));
      assert.deepEqual(frame.event.target, { botId: targetId, name: '小助手', avatar: { shape: 'bunny', color: 'orange' } });
      assert.equal(frame.event.targetSessionId, targetSession);
      assert.equal(frame.event.preview, '今晚8点同步进度');
      assert.equal(frame.event.error, null);
      assert.ok(frame.event.targetMessageId);
      // One atomic batch: the readable first line, then the cloud-stored record; nothing else.
      const batch = targetWrites(cloud);
      assert.equal(batch.length, 1);
      assert.equal(batch[0].body.events.length, 2);
      assert.deepEqual(batch[0].body.events.map(event => event.type), ['user.message', 'system.message']);
      assert.equal(batch[0].body.events[0].content[0].text, '[来自 Bot「demo」的消息]\n今晚8点同步进度');
      assert.deepEqual(metaOf(batch[0].body.events[1].content[0].text), { v: 1, fromBotId: sourceId, fromBotName: 'demo', opId: 'evt_relay', hop: 1 });
      const record = stored(cloud, targetSession).find(event => event.type === 'system.message');
      assert.equal(record.content[0].text, batch[0].body.events[1].content[0].text);
      // The source Bot is told to confirm in the conversation; the target's reply is not relayed back.
      const answer = toolResults(cloud).at(-1);
      assert.equal(answer.custom_tool_use_id, 'evt_relay');
      assert.match(answer.content[0].text, /^已成功发送消息给「小助手」（消息 ID：evt_user_\d+）。请在当前对话中用一句话简短告知用户已发送。$/);
      // The target stream receives the relayed turn with its authoritative sender, and the
      // record itself only moves the cursor.
      const delivered = (await until(fromTarget, ['message.complete'])).frame;
      assert.equal(delivered.frameId, frame.event.targetMessageId);
      assert.equal(delivered.event.message.role, 'user');
      assert.equal(delivered.event.message.text, '今晚8点同步进度');
      assert.deepEqual(delivered.event.message.sender, { kind: 'bot', botId: sourceId, name: 'demo', avatar: { shape: 'star', color: 'blue' }, archived: false });
      const cursor = (await until(fromTarget, ['cursor'])).frame;
      assert.equal(cursor.frameId, record.id);
      assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === `/sessions/${sourceSession}/events` && !call.body.events[0].custom_tool_use_id).length, 0);
      // A tool pause is not an end of turn: the requires_action idle frame only moves the cursor.
      cloud.emit(sourceSession, requiresActionIdle('evt_relay'));
      const paused = (await until(fromSource, ['cursor', 'session.status'], 'idle_evt_relay')).frame;
      assert.equal(paused.event.type, 'cursor');
      assert.equal(paused.frameId, 'idle_evt_relay');
      cloud.emit(sourceSession, { id: 'idle_real', type: 'session.status_idle', stop_reason: { type: 'end_turn' } });
      const idle = (await until(fromSource, ['session.status'])).frame;
      assert.equal(idle.event.status, 'idle');
      // History and the merged timeline carry the same projection; the source is cached too.
      const history = await api(origin, `/api/sessions/${targetSession}/messages`, { revision });
      assert.equal(history.data.items.at(-1).text, '今晚8点同步进度');
      assert.deepEqual(history.data.items.at(-1).sender, delivered.event.message.sender);
      const timeline = await api(origin, `/api/bots/${targetId}/messages`, { revision });
      assert.equal(timeline.data.items.length, 1);
      assert.deepEqual(timeline.data.items[0].sender, delivered.event.message.sender);
      const cache = app.locals.configStore.snapshot().cache;
      assert.deepEqual(cache.listMessages(targetSession).at(-1).sender, delivered.event.message.sender);
      // Archiving the source later keeps the target's received history, flagged archived.
      cloud.agents[0].archived_at = '2026-02-01T00:00:00Z';
      cache.markBotArchived(sourceId, '2026-02-01T00:00:00Z');
      // The cached timeline page is never hidden by the source's archive, and the next cloud
      // read of the target Session re-projects the sender as archived.
      const cachedTimeline = await api(origin, `/api/bots/${targetId}/messages`, { revision });
      assert.equal(cachedTimeline.data.items.length, 1);
      assert.equal(cachedTimeline.data.items[0].text, '今晚8点同步进度');
      const afterArchive = await api(origin, `/api/sessions/${targetSession}/messages`, { revision });
      assert.equal(afterArchive.data.items.at(-1).text, '今晚8点同步进度');
      assert.equal(afterArchive.data.items.at(-1).sender.archived, true);
      assert.deepEqual(cache.listMessages(targetSession).at(-1).sender.archived, true);
    } finally { source.abort(); target.abort(); }
  });
});

test('stream: busy target, hop limit and per-turn quota are reported as failures with zero target writes', { timeout: 10000 }, async () => {
  const cloud = relayCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin), controller = new AbortController();
    try {
      const next = await openStream(origin, revision, controller, sourceSession, 'anchor');
      cloud.sessions[1].status = 'running';
      cloud.emit(sourceSession, relayCall('evt_busy'));
      const busy = (await until(next, ['bot_message.result'])).frame;
      assert.equal(busy.event.status, 'failed');
      assert.equal(busy.event.error.code, 'SESSION_BUSY');
      assert.equal(busy.event.targetSessionId, null);
      assert.match(toolResults(cloud).at(-1).content[0].text, /^未能发送给「小助手」：会话正在处理任务，请等待或先打断。请在当前对话中简短告知用户未发送及原因。$/);
      assert.equal(targetWrites(cloud).length, 0);
      cloud.sessions[1].status = 'idle';
      // The source's current turn itself arrived as a relayed message: relaying again is refused.
      cloud.emit(sourceSession, { id: 'evt_in_user', type: 'user.message', content: [{ type: 'text', text: formatRelayUserText('小助手', '请转交') }] });
      cloud.emit(sourceSession, { id: 'evt_in_sys', type: 'system.message', content: [{ type: 'text', text: formatRelayMetaText({ fromBotId: targetId, fromBotName: '小助手', opId: 'evt_theirs', hop: 1 }) }] });
      const relayed = (await until(next, ['message.complete'])).frame;
      assert.equal(relayed.event.message.sender.kind, 'bot');
      cloud.emit(sourceSession, relayCall('evt_hop'));
      const hop = (await until(next, ['bot_message.result'])).frame;
      assert.equal(hop.event.error.code, 'RELAY_HOP_LIMIT');
      assert.equal(targetWrites(cloud).length, 0);
      // A new human message resets the turn; within it at most three relays.
      cloud.emit(sourceSession, { id: 'evt_human', type: 'user.message', content: [{ type: 'text', text: '连发四条' }] });
      await until(next, ['message.complete']);
      cloud.emit(sourceSession, { id: 'run_human', type: 'session.status_running' });
      await until(next, ['session.status']);
      for (let round = 1; round <= 3; round++) {
        cloud.emit(sourceSession, relayCall(`evt_q${round}`, `第${round}条`));
        const result = (await until(next, ['bot_message.result'])).frame;
        assert.equal(result.event.status, 'sent', JSON.stringify(result.event));
        cloud.sessions.find(item => item.id === targetSession).status = 'idle';
      }
      cloud.emit(sourceSession, relayCall('evt_q4', '第四条'));
      const limited = (await until(next, ['bot_message.result'])).frame;
      assert.equal(limited.event.error.code, 'RELAY_TURN_LIMIT');
      assert.equal(targetWrites(cloud).length, 3);
    } finally { controller.abort(); }
  });
});

test('stream: a hand-typed look-alike first line is plain user text; a real relay arriving alone is released by the hold timer', { timeout: 10000 }, async () => {
  const cloud = relayCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin), controller = new AbortController();
    try {
      const next = await openStream(origin, revision, controller, targetSession, 'anchor_b');
      cloud.emit(targetSession, { id: 'evt_fake', type: 'user.message', content: [{ type: 'text', text: formatRelayUserText('demo', '冒充') }] });
      const forged = (await until(next, ['message.complete'])).frame;
      assert.equal(forged.frameId, 'evt_fake');
      assert.equal(forged.event.message.sender, null);
      assert.equal(forged.event.message.text, formatRelayUserText('demo', '冒充'));
      cloud.emit(targetSession, { id: 'evt_lone', type: 'user.message', content: [{ type: 'text', text: formatRelayUserText('demo', '只有前缀') }] });
      // Nothing follows: the 100ms hold releases it unchanged.
      const lone = (await until(next, ['message.complete'])).frame;
      assert.equal(lone.frameId, 'evt_lone');
      assert.equal(lone.event.message.sender, null);
      assert.equal(lone.event.message.text, formatRelayUserText('demo', '只有前缀'));
    } finally { controller.abort(); }
  });
});

test('stream: an uncertain delivery is checked read-only and never repeated; the check route confirms it later', { timeout: 10000 }, async () => {
  const cloud = relayCloud();
  let attempts = 0;
  cloud.hooks.set(`POST /sessions/${targetSession}/events`, async (call, state) => {
    attempts++;
    return cloud.error(502);
  });
  await withApp(cloud, async origin => {
    const revision = await connect(origin), controller = new AbortController();
    try {
      const next = await openStream(origin, revision, controller, sourceSession, 'anchor');
      cloud.emit(sourceSession, relayCall('evt_unknown'));
      const frame = (await until(next, ['bot_message.result'])).frame;
      assert.equal(frame.event.status, 'unknown');
      assert.equal(frame.event.error.code, 'SEND_OUTCOME_UNKNOWN');
      assert.equal(frame.event.targetSessionId, targetSession);
      assert.equal(frame.event.targetMessageId, null);
      assert.equal(attempts, 1);
      assert.match(toolResults(cloud).at(-1).content[0].text, /^发往「小助手」的结果待确认，请告知用户先核对目标对话，不要自动重试。$/);
      // Nothing reached the target yet: the check stays unknown and never re-delivers.
      const before = await api(origin, `/api/bots/${sourceId}/relay/check`, { method: 'POST', revision, body: { operationId: 'evt_unknown', targetBotId: targetId } });
      assert.equal(before.status, 200);
      assert.deepEqual(before.data, { status: 'unknown', targetSessionId: null, targetMessageId: null });
      assert.equal(attempts, 1);
      // The write turns up upstream after all: a later read-only check confirms it.
      const meta = batch => formatRelayMetaText({ fromBotId: sourceId, fromBotName: 'demo', opId: 'evt_unknown', hop: 1 });
      cloud.emit(targetSession, { id: 'user_late', type: 'user.message', content: [{ type: 'text', text: formatRelayUserText('demo', '今晚8点同步进度') }], processed_at: '2026-01-05T00:00:00Z' });
      cloud.emit(targetSession, { id: 'sys_late', type: 'system.message', content: [{ type: 'text', text: meta() }], processed_at: '2026-01-05T00:00:00Z' });
      const check = await api(origin, `/api/bots/${sourceId}/relay/check`, { method: 'POST', revision, body: { operationId: 'evt_unknown', targetBotId: targetId } });
      assert.equal(check.status, 200);
      assert.equal(check.data.status, 'confirmed');
      assert.equal(check.data.targetSessionId, targetSession);
      assert.equal(check.data.targetMessageId, 'user_late');
      assert.equal(targetWrites(cloud).length, 1);
      for (const body of [{ operationId: 'evt_unknown' }, { operationId: 'x', targetBotId: targetId, extra: 1 }, null, 'x']) {
        const invalid = await api(origin, `/api/bots/${sourceId}/relay/check`, { method: 'POST', revision, body });
        assert.equal(invalid.status, 400);
      }
      const self = await api(origin, `/api/bots/${sourceId}/relay/check`, { method: 'POST', revision, body: { operationId: 'evt_unknown', targetBotId: sourceId } });
      assert.equal(self.status, 400);
    } finally { controller.abort(); }
  });
});

test('stream: when the source Bot cannot be told after a successful delivery, the result turns unknown but nothing is re-delivered', { timeout: 10000 }, async () => {
  const cloud = relayCloud();
  cloud.hooks.set(`POST /sessions/${sourceSession}/events`, () => cloud.error(502));
  await withApp(cloud, async origin => {
    const revision = await connect(origin), controller = new AbortController();
    try {
      const next = await openStream(origin, revision, controller, sourceSession, 'anchor');
      cloud.emit(sourceSession, relayCall('evt_untold'));
      const frame = (await until(next, ['bot_message.result'])).frame;
      assert.equal(frame.event.status, 'unknown');
      assert.equal(frame.event.error.code, 'SEND_OUTCOME_UNKNOWN');
      assert.equal(frame.event.targetSessionId, targetSession);
      assert.ok(frame.event.targetMessageId);
      assert.equal(targetWrites(cloud).length, 1);
    } finally { controller.abort(); }
  });
});

test('stream: the same tool event replayed on reconnect is answered from the record without a second delivery', { timeout: 10000 }, async () => {
  const cloud = relayCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin), controller = new AbortController();
    try {
      const next = await openStream(origin, revision, controller, sourceSession, 'anchor');
      cloud.emit(sourceSession, relayCall('evt_once'));
      const first = (await until(next, ['bot_message.result'])).frame;
      // The client reconnects from a cursor before the tool event: the cloud replays it.
      await controller.abort();
      const again = new AbortController();
      const replay = await openStream(origin, revision, again, sourceSession, 'anchor');
      try {
        const frame = (await until(replay, ['bot_message.result'])).frame;
        assert.deepEqual(frame.event, first.event);
        assert.equal(frame.frameId, 'evt_once');
      } finally { again.abort(); }
      assert.equal(targetWrites(cloud).length, 1);
    } finally { controller.abort(); }
  });
});

test('a target without a Session gets one silently: no welcome prompt, memory store and vault bindings mounted', { timeout: 10000 }, async () => {
  const cloud = relayCloud();
  cloud.sessions.splice(cloud.sessions.findIndex(item => item.id === targetSession), 1);
  cloud.events.delete(targetSession);
  cloud.agents[1].metadata.qoderbot_vault_ids_v1 = JSON.stringify(['vault_1']);
  cloud.vaults.push({ id: 'vault_1', type: 'vault', display_name: 'v', archived_at: null, created_at: '2026-01-01T00:00:00Z' });
  await withApp(cloud, async origin => {
    const revision = await connect(origin), controller = new AbortController();
    try {
      const next = await openStream(origin, revision, controller, sourceSession, 'anchor');
      cloud.emit(sourceSession, relayCall('evt_new'));
      const frame = (await until(next, ['bot_message.result'])).frame;
      assert.equal(frame.event.status, 'sent', JSON.stringify(frame.event));
      const created = cloud.calls.filter(call => call.method === 'POST' && call.path === '/sessions');
      assert.equal(created.length, 1);
      assert.equal(created[0].body.agent, targetId);
      assert.deepEqual(created[0].body.metadata, {});
      assert.equal(created[0].body.qoderbot_welcome_v1, undefined);
      assert.deepEqual(created[0].body.vault_ids, ['vault_1']);
      assert.deepEqual(created[0].body.resources.map(item => item.type), ['memory_store']);
      assert.ok(cloud.memoryStores.some(store => store.id === created[0].body.resources[0].memory_store_id && store.metadata.qoderbot_agent_id === targetId));
      assert.notEqual(frame.event.targetSessionId, targetSession);
      const session = await api(origin, `/api/sessions/${frame.event.targetSessionId}`, { revision });
      assert.equal(session.data.session.welcome, undefined);
      // The next relay reuses that Session instead of creating another one.
      cloud.sessions.find(item => item.id === frame.event.targetSessionId).status = 'idle';
      cloud.emit(sourceSession, relayCall('evt_new2', '第二条'));
      const second = (await until(next, ['bot_message.result'])).frame;
      assert.equal(second.event.status, 'sent', JSON.stringify(second.event));
      assert.equal(second.event.targetSessionId, frame.event.targetSessionId);
      assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/sessions').length, 1);
    } finally { controller.abort(); }
  });
});

test('cancelling during a tool pause releases the turn and the Session accepts a new message', { timeout: 10000 }, async () => {
  const cloud = relayCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin), controller = new AbortController();
    try {
      const next = await openStream(origin, revision, controller, sourceSession, 'anchor');
      cloud.sessions[0].status = 'running';
      cloud.emit(sourceSession, relayCall('evt_pause'));
      await until(next, ['bot_message.result']);
      cloud.emit(sourceSession, requiresActionIdle('evt_pause'));
      assert.equal((await until(next, ['cursor', 'session.status'], 'idle_evt_pause')).frame.event.type, 'cursor');
      cloud.emit(sourceSession, { id: 'run_after', type: 'session.status_running' });
      await until(next, ['session.status']);
      const cancel = await api(origin, `/api/sessions/${sourceSession}/cancel`, { method: 'POST', body: {}, revision });
      assert.ok([200, 202].includes(cancel.status));
      cloud.emit(sourceSession, { id: 'idle_cancel', type: 'session.status_idle', stop_reason: { type: 'cancelled' } });
      const idle = (await until(next, ['session.status'])).frame;
      assert.equal(idle.event.status, 'idle');
      cloud.sessions[0].status = 'idle';
      const sent = await api(origin, `/api/sessions/${sourceSession}/messages`, { method: 'POST', revision, ...textMultipart('继续') });
      assert.equal(sent.status, 202, JSON.stringify(sent.data));
    } finally { controller.abort(); }
  });
});

function textMultipart(text) {
  const boundary = '----qoderbot-relay-boundary';
  return { rawBody: Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="text"\r\n\r\n${text}\r\n--${boundary}--\r\n`),
    headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` } };
}

test('legacy Sessions and Agents gain the relay tools on send and on explicit start, without the beta header', { timeout: 10000 }, async () => {
  const legacyTools = [{ type: 'agent_toolset_20260401' }, ROUTINE_TOOL, SKILL_TOOL];
  const cloud = relayCloud();
  cloud.sessions[0].agent.tools = [...legacyTools];
  cloud.agents[0].tools = [...legacyTools];
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const first = await api(origin, `/api/sessions/${sourceSession}/messages`, { method: 'POST', revision, ...textMultipart('你好') });
    assert.equal(first.status, 202);
    const hot = cloud.calls.filter(call => call.method === 'POST' && call.path === `/sessions/${sourceSession}`);
    assert.equal(hot.length, 1);
    assert.deepEqual(Object.keys(hot[0].body), ['agent']);
    assert.deepEqual(hot[0].body.agent.tools, [...legacyTools, LIST_PEER_BOTS_TOOL, SEND_BOT_MESSAGE_TOOL]);
    assert.equal(hot[0].headers.get('x-qoder-beta'), null);
    const agentWrite = cloud.calls.filter(call => call.method === 'POST' && call.path === `/agents/${sourceId}`);
    assert.equal(agentWrite.length, 1);
    assert.deepEqual(agentWrite[0].body, { tools: [...legacyTools, LIST_PEER_BOTS_TOOL, SEND_BOT_MESSAGE_TOOL], version: 1 });
    assert.equal(cloud.agents[0].version, 2);
    // Already current: later sends and starts make no further upgrade request.
    await api(origin, `/api/sessions/${sourceSession}/messages`, { method: 'POST', revision, ...textMultipart('再来') });
    await api(origin, `/api/bots/${sourceId}/session`, { method: 'POST', body: {}, revision });
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === `/sessions/${sourceSession}`).length, 1);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === `/agents/${sourceId}`).length, 1);
  });
});

test('a failed tool upgrade never blocks the chat, and read-only paths never upgrade', { timeout: 10000 }, async () => {
  const legacyTools = [{ type: 'agent_toolset_20260401' }];
  const cloud = relayCloud();
  cloud.sessions[0].agent.tools = [...legacyTools];
  cloud.agents[0].tools = [...legacyTools];
  cloud.hooks.set(`POST /sessions/${sourceSession}`, () => cloud.error(400));
  cloud.hooks.set(`POST /agents/${sourceId}`, () => cloud.error(409));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    // Configure + startup sync stayed read-only.
    assert.equal(cloud.calls.some(call => call.method === 'POST' && (call.path === `/sessions/${sourceSession}` || call.path === `/agents/${sourceId}`)), false);
    const listed = await api(origin, `/api/bots/${sourceId}/session`, { revision });
    assert.equal(listed.status, 200);
    const history = await api(origin, `/api/sessions/${sourceSession}/messages`, { revision });
    assert.equal(history.status, 200);
    assert.equal(cloud.calls.some(call => call.method === 'POST' && (call.path === `/sessions/${sourceSession}` || call.path === `/agents/${sourceId}`)), false);
    const sent = await api(origin, `/api/sessions/${sourceSession}/messages`, { method: 'POST', revision, ...textMultipart('照常发送') });
    assert.equal(sent.status, 202, JSON.stringify(sent.data));
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === `/sessions/${sourceSession}`).length, 1);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === `/agents/${sourceId}`).length, 1);
    // A group Bot never receives relay tools.
    cloud.sessions[0].agent.tools = [...legacyTools];
    cloud.agents[0].metadata.qoderbot_group_v1 = 'enabled';
    cloud.agents[0].name = 'qoder-group_研发';
    await api(origin, `/api/sessions/${sourceSession}/messages`, { method: 'POST', revision, ...textMultipart('群聊消息') });
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === `/sessions/${sourceSession}`).length, 1);
  });
});
