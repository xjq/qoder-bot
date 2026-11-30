import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { api, withApp, mockCloud , textBody } from './helpers.mjs';

async function nextEvent(reader, state) {
  for (;;) {
    const end = state.buffer.indexOf('\n\n');
    if (end >= 0) {
      const frame = state.buffer.slice(0, end); state.buffer = state.buffer.slice(end + 2);
      const data = frame.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
      if (data) return JSON.parse(data);
      continue;
    }
    const result = await reader.read();
    if (result.done) throw new Error('Stream ended before the expected event');
    state.buffer += state.decoder.decode(result.value, { stream: true });
  }
}

async function expectType(reader, state, type) {
  for (let i = 0; i < 10; i++) {
    const event = await nextEvent(reader, state);
    if (event.type === type) return event;
  }
  throw new Error(`Did not receive expected ${type} event`);
}

test('mock HTTP lifecycle: configure/default env/create/start/two turns/cancel/history/disconnect/reconnect/archive', { timeout: 15000 }, async () => {
  const cloud = mockCloud();
  cloud.environments.length = 0;
  await withApp(cloud, async (origin, app, cacheDir) => {
    const connected = await api(origin, '/api/config', { method: 'POST', body: { pat: 'integration-test-pat' } });
    assert.equal(connected.status, 200);
    const revision = connected.data.revision;
    const readyEnvironment = await api(origin, '/api/environment/default', { method: 'POST', body: {}, revision });
    assert.equal(readyEnvironment.status, 200);
    assert.equal(readyEnvironment.data.environment.name, 'qoder-bot-env');
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/environments').length, 1);
    const created = await api(origin, '/api/bots', { method: 'POST', revision, body: {
      name: 'integration', system: 'TEST ONLY integration prompt', avatar: { shape: 'whale', color: 'cyan' }, operationId: randomUUID(),
    } });
    assert.equal(created.status, 201);
    assert.equal(created.data.bot.name, 'integration');
    assert.deepEqual(created.data.bot.avatar, { shape: 'whale', color: 'cyan' });
    const botId = created.data.bot.id;
    const beforeStart = await api(origin, `/api/bots/${botId}/session`, { revision });
    assert.equal(beforeStart.data.session.id, created.data.session.id);
    assert.equal(beforeStart.data.session.welcome.status, 'sent');
    cloud.emit(created.data.session.id, { id: 'evt_welcome', type: 'agent.message', content: [{ type: 'text', text: '你好，我是integration！请说明目标、背景和输出格式。' }] });
    cloud.sessions.find(item => item.id === created.data.session.id).status = 'idle';
    cloud.emit(created.data.session.id, { id: 'evt_welcome_idle', type: 'session.status_idle' });
    const started = await api(origin, `/api/bots/${botId}/session`, { method: 'POST', body: {}, revision });
    assert.equal(started.status, 200);
    const sessionId = started.data.session.id;
    assert.equal(started.data.session.environmentId, readyEnvironment.data.environment.id);
    const controller = new AbortController();
    try {
      const response = await fetch(`${origin}/api/sessions/${sessionId}/stream`, { headers: { 'X-QoderBot-Revision': revision }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]) });
      assert.equal(response.status, 200);
      const reader = response.body.getReader();
      const stream = { buffer: '', decoder: new TextDecoder() };
      await expectType(reader, stream, 'ready');
      for (let turn = 1; turn <= 2; turn++) {
        const sent = await api(origin, `/api/sessions/${sessionId}/messages`, { method: 'POST', ...textBody(`测试第${turn}轮`), revision });
        assert.equal(sent.status, 202);
        const user = await expectType(reader, stream, 'message.complete');
        assert.equal(user.message.id, sent.data.userMessage.id);
        cloud.emit(sessionId, { type: 'event_start', event: { id: `evt_answer_${turn}`, type: 'agent.message' } }, { persist: false });
        cloud.emit(sessionId, { type: 'event_delta', event_id: `evt_answer_${turn}`, delta: { type: 'content_delta', index: 0, content: { type: 'text', text: '临时' } } }, { persist: false });
        cloud.emit(sessionId, { id: `evt_answer_${turn}`, type: 'agent.message', content: [{ type: 'text', text: `第${turn}轮完整回复` }] });
        const assistant = await expectType(reader, stream, 'message.complete');
        assert.equal(assistant.message.text, `第${turn}轮完整回复`);
        cloud.sessions.find(item => item.id === sessionId).status = 'idle';
        cloud.emit(sessionId, { id: `evt_idle_${turn}`, type: 'session.status_idle' });
        const idle = await expectType(reader, stream, 'session.status');
        assert.equal(idle.status, 'idle');
      }
      const pending = await api(origin, `/api/sessions/${sessionId}/messages`, { method: 'POST', ...textBody('打断测试'), revision });
      assert.equal(pending.status, 202);
      assert.equal((await expectType(reader, stream, 'message.complete')).message.id, pending.data.userMessage.id);
      assert.equal((await expectType(reader, stream, 'session.status')).status, 'running');
      const cancellation = await api(origin, `/api/sessions/${sessionId}/cancel`, { method: 'POST', body: {}, revision });
      assert.equal(cancellation.status, 202);
      assert.equal(cancellation.data.status, 'canceling');
      const confirmed = await api(origin, `/api/sessions/${sessionId}`, { revision });
      assert.equal(confirmed.data.session.status, 'idle');
      const resumed = await api(origin, `/api/sessions/${sessionId}/messages`, { method: 'POST', ...textBody('打断后继续'), revision });
      assert.equal(resumed.status, 202);
      assert.equal(resumed.data.sessionId, sessionId);
      assert.equal((await expectType(reader, stream, 'message.complete')).message.id, resumed.data.userMessage.id);
      cloud.emit(sessionId, { id: 'evt_resumed_reply', type: 'agent.message', content: [{ type: 'text', text: '打断后完整回复' }] });
      assert.equal((await expectType(reader, stream, 'message.complete')).message.text, '打断后完整回复');
      cloud.sessions.find(item => item.id === sessionId).status = 'idle';
      cloud.emit(sessionId, { id: 'evt_idle_resumed', type: 'session.status_idle' });
      assert.equal((await expectType(reader, stream, 'session.status')).status, 'idle');
      const history = await api(origin, `/api/sessions/${sessionId}/messages`, { revision });
      assert.equal(history.status, 200);
      assert.equal(history.data.items.length, 8);
      assert.deepEqual(history.data.items.filter(item => item.role === 'assistant').map(item => item.text), ['你好，我是integration！请说明目标、背景和输出格式。', '第1轮完整回复', '第2轮完整回复', '打断后完整回复']);
      assert.equal(history.data.items.some(item => item.text === '临时'), false);
    } finally { controller.abort(); }
    const files = (await readdir(cacheDir)).filter(name => /^[a-f0-9]{64}\.sqlite$/.test(name));
    assert.equal(files.length, 1);
    const disconnected = await api(origin, '/api/config', { method: 'DELETE' });
    assert.equal(disconnected.status, 204);
    assert.equal((await api(origin, '/api/config')).data.configured, false);
    assert.deepEqual((await readdir(cacheDir)).filter(name => /^[a-f0-9]{64}\.sqlite$/.test(name)), files);
    assert.equal((await api(origin, `/api/sessions/${sessionId}/messages`, { revision })).status, 401);
    const reconnected = await api(origin, '/api/config', { method: 'POST', body: { pat: 'integration-test-pat' } });
    assert.equal(reconnected.status, 200);
    const nextRevision = reconnected.data.revision;
    assert.notEqual(nextRevision, revision);
    const recovered = await api(origin, `/api/bots/${botId}/session`, { revision: nextRevision });
    assert.equal(recovered.data.session.id, sessionId);
    assert.equal((await api(origin, `/api/sessions/${sessionId}/messages`, { revision: nextRevision })).data.items.length, 8);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/sessions').length, 1);
    const archived = await api(origin, `/api/bots/${botId}`, { method: 'DELETE', body: {}, revision: nextRevision });
    assert.equal(archived.status, 200);
    assert.equal(archived.data.archived, true);
    assert.ok(cloud.agents.find(item => item.id === botId).archived_at);
    assert.equal(cloud.calls.filter(call => call.path === `/agents/${botId}/archive`).length, 1);
    assert.equal((await api(origin, `/api/bots/${botId}`, { revision: nextRevision })).data.archived, true);
    const remaining = await api(origin, '/api/bots', { revision: nextRevision });
    assert.equal(remaining.data.items.some(item => item.id === botId), false);
    assert.equal(cloud.events.get(sessionId).filter(event => event.type.endsWith('.message')).length, 9);
    assert.equal(cloud.calls.filter(call => call.path.endsWith('/cancel')).length, 1);
  });
});
