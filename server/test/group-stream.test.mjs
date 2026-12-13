import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { api, withApp, mockCloud, cloudAgent, cloudThread, buildMultipart } from './helpers.mjs';
import { normalizeThreads, resolveSpeaker, groupMessageContext } from '../group-speakers.mjs';
import { normalizeMessage } from '../sync-service.mjs';
import { projectMessage } from '../cache-shape.mjs';

const connect = async origin => (await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } })).data.revision;
const pause = () => new Promise(resolve => setImmediate(resolve));

async function frameReader(reader) {
  const decoder = new TextDecoder();
  let buffer = '';
  return async () => {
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
}

const groupCloud = (extra = []) => {
  const cloud = mockCloud();
  cloud.agents.push(cloudAgent('agent_alice', { name: 'qoderbot_alice' }), cloudAgent('agent_bob', { name: 'qoderbot_bob' }), ...extra);
  return cloud;
};

const setupGroup = async (origin, revision, cloud, members = ['agent_alice', 'agent_bob']) => {
  const created = await api(origin, '/api/bots/group', { method: 'POST', body: { name: '研发群', operationId: randomUUID(), members }, revision });
  assert.equal(created.status, 201);
  const groupId = created.data.bot.id;
  const started = await api(origin, `/api/bots/${groupId}/session`, { method: 'POST', body: {}, revision });
  assert.equal(started.status, 200);
  const sessionId = started.data.session.id;
  cloud.threads.set(sessionId, members.map(botId => {
    const name = cloud.agents.find(agent => agent.id === botId).name;
    return cloudThread(`sthr_${botId}`, botId, name);
  }));
  return { groupId, sessionId };
};

const memberReply = (id, botId, text, processedAt = '2026-01-03T00:00:00Z') => ({
  id, type: 'agent.thread_message_received', from_session_thread_id: `sthr_${botId}`,
  from_agent_name: `qoderbot_${botId.replace('agent_', '')}`, content: [{ type: 'text', text }], processed_at: processedAt });
const coordinatorMessage = (id, text) => ({ id, type: 'agent.message', content: [{ type: 'text', text }] });
const sendBody = (text, mentions) => {
  const parts = [{ field: 'text', value: text }];
  if (mentions !== undefined) parts.push({ field: 'mentions', value: JSON.stringify(mentions) });
  const { body, contentType } = buildMultipart(parts);
  return { rawBody: body, headers: { 'Content-Type': contentType } };
};

test('group-speakers pure projection resolves authoritative attribution and blocks the group Bot itself', () => {
  const threads = normalizeThreads([
    cloudThread('sthr_alice', 'agent_alice', 'qoderbot_alice'),
    { id: 'sthr_bob', agent: { id: 'agent_bob' }, role: 'child', stats: {}, usage: {} },
  ]);
  assert.deepEqual(threads.get('sthr_alice'), { botId: 'agent_alice', agentName: 'qoderbot_alice' });
  assert.deepEqual(threads.get('sthr_bob'), { botId: 'agent_bob', agentName: null });
  assert.throws(() => normalizeThreads([{ agent: { id: 'x' } }]), { code: 'CLOUD_ERROR' });
  const cache = { readBot: id => id === 'agent_alice' ? { name: 'alice', avatar: { shape: 'star', color: 'blue' } } : null,
    isBotArchived: id => id === 'agent_bob' };
  const alice = resolveSpeaker({ groupBotId: 'agent_group', threadId: 'sthr_alice', threads, cache });
  assert.deepEqual(alice, { botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, archived: false });
  const bob = resolveSpeaker({ groupBotId: 'agent_group', threadId: 'sthr_bob', fromAgentName: 'qoderbot_bob', threads, cache });
  assert.deepEqual(bob, { botId: 'agent_bob', name: 'bob', avatar: null, archived: true });
  // Defensive red line: a thread whose agent is the group Bot itself must be blocked (null).
  const self = normalizeThreads([cloudThread('sthr_self', 'agent_group', 'qoderbot_group')]);
  assert.equal(resolveSpeaker({ groupBotId: 'agent_group', threadId: 'sthr_self', threads: self, cache }), null);
  // Unknown thread falls back to stripped from_agent_name with botId null, never the group Bot.
  const fallback = resolveSpeaker({ groupBotId: 'agent_group', threadId: 'sthr_missing', fromAgentName: 'qoderbot_carol', threads, cache });
  assert.deepEqual(fallback, { botId: null, name: 'carol', avatar: null, archived: false });
});

test('normalizeMessage group branch projects only member replies and drops Coordinator output to null', () => {
  const threads = normalizeThreads([cloudThread('sthr_agent_alice', 'agent_alice', 'qoderbot_alice')]);
  const cache = { readBot: () => ({ name: 'alice', avatar: { shape: 'star', color: 'blue' } }), isBotArchived: () => false };
  const group = groupMessageContext({ groupBotId: 'agent_group', threads, cache });
  const reply = normalizeMessage(memberReply('evt_a', 'agent_alice', '成员发言'), 'sess_g', group);
  assert.equal(reply.role, 'assistant');
  assert.equal(reply.text, '成员发言');
  assert.deepEqual(reply.speaker, { botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, archived: false });
  assert.equal(normalizeMessage(coordinatorMessage('evt_c', 'Coordinator 原文'), 'sess_g', group), null);
  assert.equal(normalizeMessage({ id: 'evt_s', type: 'agent.thread_message_sent', content: [{ type: 'text', text: '委派' }] }, 'sess_g', group), null);
  const user = normalizeMessage({ id: 'evt_u', type: 'user.message', content: [{ type: 'text', text: '用户' }] }, 'sess_g', group);
  assert.equal(user.role, 'user');
  assert.equal(user.speaker, null);
  // Single-chat path unchanged: assistant speaker null, member events not projected.
  const chat = normalizeMessage(coordinatorMessage('evt_c', '单聊回复'), 'sess_g');
  assert.equal(chat.role, 'assistant');
  assert.equal(chat.speaker, null);
  assert.equal(normalizeMessage(memberReply('evt_a', 'agent_alice', 'x'), 'sess_g'), null);
  // Legacy cache rows without speaker read null; invalid speaker rejected.
  assert.equal(projectMessage({ id: 'e', sessionId: 's', role: 'user', text: 't' }).speaker, null);
  assert.throws(() => projectMessage({ id: 'e', sessionId: 's', role: 'assistant', text: 't', speaker: { botId: 'a', name: 'n', avatar: null, archived: 'yes' } }), { code: 'CACHE_ERROR' });
});

test('group SSE blocks Coordinator start/delta/message and delegation, projects member speaker, advances cursors', async () => {
  const cloud = groupCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const { sessionId } = await setupGroup(origin, revision, cloud);
    const response = await fetch(`${origin}/api/sessions/${sessionId}/stream`, { headers: { 'X-QoderBot-Revision': revision }, signal: AbortSignal.timeout(5000) });
    const reader = response.body.getReader(), next = await frameReader(reader);
    assert.equal((await next()).event.type, 'ready');
    cloud.emit(sessionId, { id: 'evt_run', type: 'session.status_running' });
    cloud.emit(sessionId, { type: 'event_start', event: { id: 'evt_coord', type: 'agent.message' } });
    cloud.emit(sessionId, { type: 'event_delta', event_id: 'evt_coord', delta: { type: 'content_delta', index: 0, content: { type: 'text', text: 'Coordinator' } } });
    cloud.emit(sessionId, coordinatorMessage('evt_coord', 'Coordinator 原文绝不外泄'));
    cloud.emit(sessionId, { id: 'evt_sent', type: 'agent.thread_message_sent', to_session_thread_id: 'sthr_agent_alice', to_agent_name: 'qoderbot_alice', content: [{ type: 'text', text: '委派正文' }] });
    cloud.emit(sessionId, { id: 'evt_thr', type: 'session.thread_created', session_thread_id: 'sthr_agent_alice', agent_name: 'qoderbot_alice' });
    cloud.emit(sessionId, memberReply('evt_alice', 'agent_alice', 'alice 的回答'));
    cloud.emit(sessionId, { id: 'evt_idle', type: 'session.status_idle' });
    const frames = [];
    for (let i = 0; i < 6; i++) frames.push(await next());
    await reader.cancel();
    assert.equal(frames.some(f => ['message.start', 'message.delta'].includes(f.event.type)), false);
    const completes = frames.filter(f => f.event.type === 'message.complete');
    assert.equal(completes.length, 1);
    assert.equal(completes[0].event.message.text, 'alice 的回答');
    assert.deepEqual(completes[0].event.message.speaker, { botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, archived: false });
    assert.equal(completes[0].frameId, 'evt_alice');
    // Coordinator complete message and delegation指令 become cursors (cursor advances, no body).
    for (const id of ['evt_coord', 'evt_sent', 'evt_thr']) {
      const frame = frames.find(f => f.frameId === id);
      assert.equal(frame.event.type, 'cursor');
    }
    assert.equal(frames.at(-1).event.type, 'session.status');
    assert.equal(frames.at(-1).event.status, 'idle');
    // History and previews never contain Coordinator text.
    const history = await api(origin, `/api/sessions/${sessionId}/messages`, { revision });
    assert.deepEqual(history.data.items.map(m => m.text), ['alice 的回答']);
    assert.deepEqual(history.data.items[0].speaker, { botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, archived: false });
    const bots = await api(origin, '/api/bots', { revision });
    const group = bots.data.items.find(b => b.kind === 'group');
    assert.equal(bots.data.previews[group.id], 'alice 的回答');
  });
});

test('group history dedups relay replies, keeps order, and marks archived/removed members archived:true', async () => {
  const cloud = groupCloud([cloudAgent('agent_carol', { name: 'qoderbot_carol' })]);
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const { groupId, sessionId } = await setupGroup(origin, revision, cloud, ['agent_alice', 'agent_bob', 'agent_carol']);
    // Archive carol after the session snapshot is pinned (C001: archived members still delegate).
    assert.equal((await api(origin, '/api/bots/agent_carol', { method: 'DELETE', body: {}, revision })).status, 200);
    cloud.emit(sessionId, memberReply('evt_a1', 'agent_alice', 'alice 第一轮', '2026-01-03T00:00:01Z'));
    cloud.emit(sessionId, memberReply('evt_b1', 'agent_bob', 'bob 接力', '2026-01-03T00:00:02Z'));
    cloud.emit(sessionId, memberReply('evt_a1', 'agent_alice', 'alice 第一轮', '2026-01-03T00:00:01Z'));
    cloud.emit(sessionId, memberReply('evt_c1', 'agent_carol', 'carol 归档后仍发言', '2026-01-03T00:00:03Z'));
    await pause();
    const history = await api(origin, `/api/sessions/${sessionId}/messages`, { revision });
    assert.deepEqual(history.data.items.map(m => m.id), ['evt_a1', 'evt_b1', 'evt_c1']);
    const carol = history.data.items.find(m => m.id === 'evt_c1');
    assert.deepEqual(carol.speaker, { botId: 'agent_carol', name: 'carol', avatar: null, archived: true });
    // Bot-level merged timeline carries speaker through cache-first read.
    const timeline = await api(origin, `/api/bots/${groupId}/messages`, { revision });
    assert.deepEqual(timeline.data.items.map(m => m.id), ['evt_a1', 'evt_b1', 'evt_c1']);
    assert.equal(timeline.data.items.find(m => m.id === 'evt_c1').speaker.archived, true);
    assert.equal(timeline.data.items.find(m => m.id === 'evt_a1').speaker.botId, 'agent_alice');
  });
});

test('zero-member-reply turn emits sanitized GROUP_NO_MEMBER_REPLY; cancelled stop does not false-fire', async () => {
  const cloud = groupCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const { sessionId } = await setupGroup(origin, revision, cloud);
    const response = await fetch(`${origin}/api/sessions/${sessionId}/stream`, { headers: { 'X-QoderBot-Revision': revision }, signal: AbortSignal.timeout(5000) });
    const reader = response.body.getReader(), next = await frameReader(reader);
    assert.equal((await next()).event.type, 'ready');
    cloud.emit(sessionId, { id: 'evt_u', type: 'user.message', content: [{ type: 'text', text: '@newbie 你好' }] });
    cloud.emit(sessionId, { id: 'evt_run', type: 'session.status_running' });
    cloud.emit(sessionId, coordinatorMessage('evt_coord', '群里没有这个成员'));
    cloud.emit(sessionId, { id: 'evt_idle', type: 'session.status_idle' });
    const frames = [];
    for (let i = 0; i < 5; i++) frames.push(await next());
    await reader.cancel();
    assert.equal(frames.some(f => f.event.type === 'message.complete' && f.event.message.role === 'assistant'), false);
    const hint = frames.find(f => f.event.type === 'error');
    assert.equal(hint.event.error.code, 'GROUP_NO_MEMBER_REPLY');
    assert.equal(hint.event.error.retryable, false);
    assert.equal(JSON.stringify(frames).includes('群里没有这个成员'), false);
  });
});

test('cancelled sub-thread stop suppresses the zero-reply hint', async () => {
  const cloud = groupCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const { sessionId } = await setupGroup(origin, revision, cloud);
    const response = await fetch(`${origin}/api/sessions/${sessionId}/stream`, { headers: { 'X-QoderBot-Revision': revision }, signal: AbortSignal.timeout(5000) });
    const reader = response.body.getReader(), next = await frameReader(reader);
    assert.equal((await next()).event.type, 'ready');
    cloud.emit(sessionId, { id: 'evt_run', type: 'session.status_running' });
    cloud.emit(sessionId, { id: 'evt_tstop', type: 'session.thread_status_idle', session_thread_id: 'sthr_agent_alice', stop_reason: { type: 'cancelled' } });
    cloud.emit(sessionId, { id: 'evt_idle', type: 'session.status_idle' });
    const frames = [];
    for (let i = 0; i < 3; i++) frames.push(await next());
    await reader.cancel();
    assert.equal(frames.some(f => f.event.type === 'error' && f.event.error.code === 'GROUP_NO_MEMBER_REPLY'), false);
  });
});

test('group mentions validate against the roster and append deterministic botId disambiguation', async () => {
  const cloud = groupCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const { sessionId } = await setupGroup(origin, revision, cloud);
    const ok = await api(origin, `/api/sessions/${sessionId}/messages`, { method: 'POST', ...sendBody('请回答', ['agent_alice']), revision });
    assert.equal(ok.status, 202);
    assert.match(ok.data.userMessage.text, /\[群聊点名\] @alice（botId: agent_alice）/);
    assert.equal(ok.data.userMessage.speaker, null);
    const sent = cloud.calls.filter(c => c.method === 'POST' && c.path === `/sessions/${sessionId}/events`).at(-1);
    assert.match(sent.body.events[0].content[0].text, /botId: agent_alice/);
    // Non-member mention rejected (reset cloud status: the prior send left it running).
    cloud.sessions.find(s => s.id === sessionId).status = 'idle';
    const bad = await api(origin, `/api/sessions/${sessionId}/messages`, { method: 'POST', ...sendBody('hi', ['agent_nobody']), revision });
    assert.equal(bad.status, 400);
    assert.equal(bad.data.error.code, 'GROUP_MEMBER_INVALID');
    // Malformed mentions field rejected.
    cloud.sessions.find(s => s.id === sessionId).status = 'idle';
    const malformed = await api(origin, `/api/sessions/${sessionId}/messages`, { method: 'POST',
      rawBody: buildMultipart([{ field: 'text', value: 'hi' }, { field: 'mentions', value: 'not-json' }]).body,
      headers: { 'Content-Type': buildMultipart([]).contentType }, revision });
    assert.equal(malformed.status, 400);
    assert.equal(malformed.data.error.code, 'INVALID_INPUT');
  });
});

test('single-chat bot rejects non-empty mentions and keeps speaker null (zero regression)', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const rejected = await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...sendBody('hi', ['agent_alice']), revision });
    assert.equal(rejected.status, 400);
    assert.equal(rejected.data.error.code, 'INVALID_INPUT');
    const ok = await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...sendBody('普通单聊'), revision });
    assert.equal(ok.status, 202);
    assert.equal(ok.data.userMessage.speaker, null);
    assert.equal(ok.data.userMessage.text, '普通单聊');
  });
});