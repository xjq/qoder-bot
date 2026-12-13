import test from 'node:test';
import assert from 'node:assert/strict';
import { api, withApp, mockCloud, textBody, cloudSession } from './helpers.mjs';

// C025 synthetic-upstream rotation suite. Real-cloud Dream quality/cost is out of scope;
// endpoint shapes follow the 2026-12-14 probe (Issue #67 evidence directory).
const agentId = 'agent_demo';
const pointerKey = 'qoderbot_memory_store_v1';
const fastTiming = { pollStartMs: 5, pollMaxMs: 10, pollTotalMs: 2000, failureCooldownMs: 120, busyCooldownMs: 30 };
const withRotationApp = (cloud, fn) => withApp(cloud, fn, { rotationTiming: fastTiming });
const connect = async origin => (await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } })).data.revision;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const waitFor = async (predicate, label, timeoutMs = 5000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await sleep(10);
  }
  throw new Error(`Timed out waiting for ${label}`);
};
const dreamCreates = cloud => cloud.calls.filter(call => call.method === 'POST' && call.path === '/dreams');
const sessionCreates = cloud => cloud.calls.filter(call => call.method === 'POST' && call.path === '/sessions');
const archiveCalls = cloud => cloud.calls.filter(call => call.method === 'POST' && call.path === '/sessions/sess_demo/archive');
const agentWrites = cloud => cloud.calls.filter(call => call.method === 'POST' && call.path === `/agents/${agentId}`);
const pointerOf = cloud => cloud.agents.find(agent => agent.id === agentId)?.metadata?.[pointerKey];

function seedStore(cloud, id, overrides = {}) {
  const store = { id, type: 'memory_store', name: `qoderbot-memory-${agentId}`, description: '', status: 'active',
    entry_count: 0, total_size: 0, metadata: { qoderbot_agent_id: agentId }, archived_at: null,
    created_at: '2026-12-13T00:00:00Z', updated_at: '2026-12-13T00:00:00Z', ...overrides };
  cloud.memoryStores.push(store);
  return store;
}
const bindPointer = (cloud, storeId) => { cloud.agents[0].metadata[pointerKey] = JSON.stringify({ id: storeId }); };
// 2 × 220 KiB text ≈ 440 KiB ≥ 0.8 × 512 KiB local proxy budget.
function seedLargeHistory(cloud, sessionId = 'sess_demo') {
  const text = 'x'.repeat(220 * 1024);
  cloud.events.set(sessionId, [
    { id: 'evt_big_1', type: 'user.message', content: [{ type: 'text', text }], processed_at: '2026-01-03T00:00:01Z' },
    { id: 'evt_big_2', type: 'agent.message', content: [{ type: 'text', text }], processed_at: '2026-01-03T00:00:02Z' },
  ]);
}
function completeDream(cloud, dream, newStoreId = 'memstore_dream_out') {
  if (!cloud.memoryStores.some(store => store.id === newStoreId)) {
    seedStore(cloud, newStoreId, { name: 'Dream output', metadata: { dream_id: dream.id, kind: 'dream_output' } });
  }
  dream.status = 'completed';
  dream.outputs = [{ type: 'memory_store', memory_store_id: newStoreId }];
  dream.ended_at = '2026-12-14T00:01:00Z';
}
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
      if (result.done) return { ended: true };
      buffer += decoder.decode(result.value, { stream: true });
    }
  };
}
async function openStream(origin, revision, sessionId = 'sess_demo') {
  const response = await fetch(`${origin}/api/sessions/${sessionId}/stream`,
    { headers: { 'X-QoderBot-Revision': revision }, signal: AbortSignal.timeout(8000) });
  assert.equal(response.status, 200);
  const reader = response.body.getReader();
  const next = await frameReader(reader);
  return { response, reader, next };
}
const readUntil = async (next, type, limit = 40) => {
  for (let i = 0; i < limit; i++) {
    const frame = await next();
    if (frame.ended) throw new Error(`SSE ended before ${type}`);
    if (frame.event.type === type) return frame;
  }
  throw new Error(`frame ${type} not seen within ${limit} frames`);
};

test('AC-1 golden path: one dream, pointer switch, idle archive, welcome-free new session, rotated frame and continuous timeline', { timeout: 15000 }, async () => {
  const cloud = mockCloud();
  seedStore(cloud, 'memstore_old'); bindPointer(cloud, 'memstore_old');
  seedLargeHistory(cloud);
  await withRotationApp(cloud, async origin => {
    const revision = await connect(origin);
    const stream = await openStream(origin, revision);
    await readUntil(stream.next, 'ready');
    await waitFor(() => dreamCreates(cloud).length === 1, 'dream create');
    assert.deepEqual(dreamCreates(cloud)[0].body.inputs, [
      { type: 'memory_store', memory_store_id: 'memstore_old' },
      { type: 'sessions', session_ids: ['sess_demo'] },
    ]);
    assert.equal(typeof dreamCreates(cloud)[0].body.instructions, 'string');
    assert.ok(dreamCreates(cloud)[0].body.instructions.length > 0);
    completeDream(cloud, cloud.dreams[0], 'memstore_new');
    const rotated = await readUntil(stream.next, 'session.rotated');
    assert.equal(rotated.frameId, null);
    assert.equal(rotated.event.botId, agentId);
    assert.equal(rotated.event.sessionId, 'sess_demo');
    const newSessionId = rotated.event.newSessionId;
    assert.ok(newSessionId && newSessionId !== 'sess_demo');
    assert.equal((await stream.next()).ended, true);
    // Pointer switched via C024 OCC; old session archived; new session mounts the new store, no welcome.
    assert.equal(pointerOf(cloud), JSON.stringify({ id: 'memstore_new' }));
    assert.ok(cloud.sessions.find(session => session.id === 'sess_demo').archived_at);
    assert.equal(cloud.sessions.find(session => session.id === 'sess_demo').status, 'terminated');
    assert.equal(archiveCalls(cloud).length, 1);
    assert.equal(sessionCreates(cloud).length, 1);
    assert.deepEqual(sessionCreates(cloud)[0].body.resources, [{ type: 'memory_store', memory_store_id: 'memstore_new' }]);
    assert.deepEqual(sessionCreates(cloud)[0].body.metadata, {});
    assert.equal(dreamCreates(cloud).length, 1);
    // findSession now picks the rotated session; new messages land there; old history stays merged.
    const found = await api(origin, `/api/bots/${agentId}/session`, { revision });
    assert.equal(found.data.session.id, newSessionId);
    const sent = await api(origin, `/api/sessions/${newSessionId}/messages`, { method: 'POST', ...textBody('轮换后的新消息'), revision });
    assert.equal(sent.status, 202);
    assert.ok(cloud.events.get(newSessionId).some(event => event.type === 'user.message'));
    const timeline = await api(origin, `/api/bots/${agentId}/messages`, { revision });
    assert.ok(timeline.data.items.some(item => item.id === 'evt_big_1'));
    assert.ok(timeline.data.items.some(item => item.id === 'evt_big_2'));
    await stream.reader.cancel();
  });
});

test('AC-2 below threshold: zero dream calls and no watermark values leak into any frame', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  seedStore(cloud, 'memstore_old'); bindPointer(cloud, 'memstore_old');
  cloud.events.set('sess_demo', [
    { id: 'evt_small', type: 'agent.message', content: [{ type: 'text', text: '你好' }], processed_at: '2026-01-03T00:00:01Z' },
  ]);
  await withRotationApp(cloud, async origin => {
    const revision = await connect(origin);
    const stream = await openStream(origin, revision);
    const frames = [];
    for (;;) {
      const frame = await stream.next();
      if (frame.ended) break;
      frames.push(frame);
      if (frame.event.type === 'ready') break;
    }
    await sleep(80);
    assert.equal(dreamCreates(cloud).length, 0);
    assert.equal(archiveCalls(cloud).length, 0);
    assert.equal(sessionCreates(cloud).length, 0);
    for (;;) {
      const frame = await Promise.race([stream.next(), sleep(30).then(() => null)]);
      if (!frame || frame.ended) break;
      frames.push(frame);
    }
    const allowed = new Set(['ready', 'cursor', 'message.start', 'message.delta', 'message.complete', 'session.status', 'error', 'session.rotated']);
    assert.ok(frames.length >= 2);
    for (const frame of frames) {
      assert.ok(allowed.has(frame.event.type));
      assert.ok(!('ratio' in frame.event) && !('textBytes' in frame.event) && !('inputTokens' in frame.event));
    }
    await stream.reader.cancel();
  });
});

test('AC-3 busy deferral: dream completes while running, rotation waits for the next safe idle', { timeout: 15000 }, async () => {
  const cloud = mockCloud();
  seedStore(cloud, 'memstore_old'); bindPointer(cloud, 'memstore_old');
  seedLargeHistory(cloud);
  await withRotationApp(cloud, async origin => {
    const revision = await connect(origin);
    const stream = await openStream(origin, revision);
    await readUntil(stream.next, 'ready');
    await waitFor(() => dreamCreates(cloud).length === 1, 'dream create');
    cloud.sessions[0].status = 'running';
    completeDream(cloud, cloud.dreams[0], 'memstore_new');
    await waitFor(() => pointerOf(cloud) === JSON.stringify({ id: 'memstore_new' }), 'pointer switch');
    await sleep(60);
    assert.equal(archiveCalls(cloud).length, 0);
    assert.equal(sessionCreates(cloud).length, 0);
    cloud.sessions[0].status = 'idle';
    cloud.emit('sess_demo', { id: 'evt_idle_after_run', type: 'session.status_idle' });
    const rotated = await readUntil(stream.next, 'session.rotated');
    assert.ok(rotated.event.newSessionId);
    assert.equal(archiveCalls(cloud).length, 1);
    await stream.reader.cancel();
  });
});

test('AC-4 failed(no_output) is benign: no switch, no rotation, cooldown blocks retrigger then expires', { timeout: 15000 }, async () => {
  const cloud = mockCloud();
  seedStore(cloud, 'memstore_old'); bindPointer(cloud, 'memstore_old');
  seedLargeHistory(cloud);
  await withRotationApp(cloud, async origin => {
    const revision = await connect(origin);
    const stream = await openStream(origin, revision);
    await readUntil(stream.next, 'ready');
    await waitFor(() => dreamCreates(cloud).length === 1, 'dream create');
    const dream = cloud.dreams[0];
    seedStore(cloud, 'memstore_empty_out', { name: 'Dream output', metadata: { dream_id: dream.id, kind: 'dream_output' } });
    dream.status = 'failed';
    dream.error = { type: 'no_output', message: 'Dream session completed without touching any memory files.' };
    dream.outputs = [{ type: 'memory_store', memory_store_id: 'memstore_empty_out' }];
    dream.ended_at = '2026-12-14T00:01:00Z';
    await sleep(60);
    assert.equal(pointerOf(cloud), JSON.stringify({ id: 'memstore_old' }));
    assert.equal(archiveCalls(cloud).length, 0);
    assert.equal(sessionCreates(cloud).length, 0);
    // Chat is unaffected: sending still works on the old session.
    assert.equal((await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('继续聊天'), revision })).status, 202);
    cloud.sessions[0].status = 'idle';
    // Retrigger inside cooldown is suppressed; after cooldown a new high-watermark event may start one more dream.
    cloud.emit('sess_demo', { id: 'evt_more_1', type: 'agent.message', content: [{ type: 'text', text: 'y'.repeat(1024) }], processed_at: '2026-01-03T00:00:03Z' });
    await sleep(40);
    assert.equal(dreamCreates(cloud).length, 1);
    await sleep(fastTiming.failureCooldownMs + 40);
    cloud.emit('sess_demo', { id: 'evt_more_2', type: 'agent.message', content: [{ type: 'text', text: 'z'.repeat(1024) }], processed_at: '2026-01-03T00:00:04Z' });
    await waitFor(() => dreamCreates(cloud).length === 2, 'post-cooldown dream');
    await stream.reader.cancel();
  });
});

test('AC-4 lost dream create response: unique list readback adopts the dream without replaying the create', { timeout: 15000 }, async () => {
  const cloud = mockCloud();
  seedStore(cloud, 'memstore_old'); bindPointer(cloud, 'memstore_old');
  seedLargeHistory(cloud);
  cloud.hooks.set('POST /dreams', (call, state) => {
    const dream = { type: 'dream', id: 'drm_orphan', status: 'pending', inputs: structuredClone(call.body.inputs),
      outputs: [], model: { id: 'auto' }, instructions: call.body.instructions, session_id: null,
      created_at: '2026-12-14T00:00:00Z', ended_at: null, archived_at: null, usage: {}, error: null };
    state.dreams.push(dream);
    throw new TypeError('TEST ONLY lost dream create response');
  });
  await withRotationApp(cloud, async origin => {
    const revision = await connect(origin);
    const stream = await openStream(origin, revision);
    await readUntil(stream.next, 'ready');
    await waitFor(() => cloud.dreams.length === 1, 'orphan dream');
    completeDream(cloud, cloud.dreams[0], 'memstore_new');
    const rotated = await readUntil(stream.next, 'session.rotated');
    assert.ok(rotated.event.newSessionId);
    assert.equal(dreamCreates(cloud).length, 1);
    assert.ok(cloud.calls.some(call => call.method === 'GET' && call.path === '/dreams'));
    await stream.reader.cancel();
  });
});

test('AC-4 workspace-level 409 backs off without rotation and retries after the foreign dream finishes', { timeout: 15000 }, async () => {
  const cloud = mockCloud();
  seedStore(cloud, 'memstore_old'); bindPointer(cloud, 'memstore_old');
  seedLargeHistory(cloud);
  cloud.dreams.push({ type: 'dream', id: 'drm_foreign', status: 'running', inputs: [{ type: 'memory_store', memory_store_id: 'memstore_old' }],
    outputs: [], archived_at: null, error: null });
  await withRotationApp(cloud, async origin => {
    const revision = await connect(origin);
    const stream = await openStream(origin, revision);
    await readUntil(stream.next, 'ready');
    await waitFor(() => dreamCreates(cloud).length === 1, 'first dream attempt');
    await sleep(40);
    assert.equal(archiveCalls(cloud).length, 0);
    assert.equal(pointerOf(cloud), JSON.stringify({ id: 'memstore_old' }));
    cloud.dreams[0].status = 'completed';
    await sleep(fastTiming.busyCooldownMs + 30);
    cloud.emit('sess_demo', { id: 'evt_retry', type: 'agent.message', content: [{ type: 'text', text: 'q'.repeat(1024) }], processed_at: '2026-01-03T00:00:05Z' });
    await waitFor(() => dreamCreates(cloud).length === 2, 'retry dream');
    completeDream(cloud, cloud.dreams[1], 'memstore_new');
    const rotated = await readUntil(stream.next, 'session.rotated');
    assert.ok(rotated.event.newSessionId);
    await stream.reader.cancel();
  });
});

test('AC-5 reconfigure aborts the in-flight dream: no late pointer write, archive or rotation', { timeout: 15000 }, async () => {
  const cloud = mockCloud();
  seedStore(cloud, 'memstore_old'); bindPointer(cloud, 'memstore_old');
  seedLargeHistory(cloud);
  await withRotationApp(cloud, async origin => {
    const revision = await connect(origin);
    const stream = await openStream(origin, revision);
    await readUntil(stream.next, 'ready');
    await waitFor(() => dreamCreates(cloud).length === 1, 'dream create');
    const second = await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } });
    assert.notEqual(second.data.revision, revision);
    completeDream(cloud, cloud.dreams[0], 'memstore_new');
    await sleep(120);
    assert.equal(pointerOf(cloud), JSON.stringify({ id: 'memstore_old' }));
    assert.equal(archiveCalls(cloud).length, 0);
    assert.equal(sessionCreates(cloud).length, 0);
    assert.equal(agentWrites(cloud).length, 0);
    await stream.reader.cancel();
  });
});

test('AC-5 archiving the bot mid-dream aborts rotation with zero session writes', { timeout: 15000 }, async () => {
  const cloud = mockCloud();
  seedStore(cloud, 'memstore_old'); bindPointer(cloud, 'memstore_old');
  seedLargeHistory(cloud);
  await withRotationApp(cloud, async origin => {
    const revision = await connect(origin);
    const stream = await openStream(origin, revision);
    await readUntil(stream.next, 'ready');
    await waitFor(() => dreamCreates(cloud).length === 1, 'dream create');
    cloud.agents[0].archived_at = '2026-12-14T00:00:30Z';
    completeDream(cloud, cloud.dreams[0], 'memstore_new');
    await sleep(120);
    assert.equal(archiveCalls(cloud).length, 0);
    assert.equal(sessionCreates(cloud).length, 0);
    assert.equal(pointerOf(cloud), JSON.stringify({ id: 'memstore_old' }));
    await stream.reader.cancel();
  });
});

test('AC-6 half-success: lost rotated-session create response is reconciled read-only, never replayed', { timeout: 15000 }, async () => {
  const cloud = mockCloud();
  seedStore(cloud, 'memstore_old'); bindPointer(cloud, 'memstore_old');
  seedLargeHistory(cloud);
  cloud.hooks.set('POST /sessions', (call, state) => {
    // The create lands in the cloud, only the response is lost.
    const session = cloudSession(`sess_lost_${state.sessions.length + 1}`, call.body.agent, {
      environment_id: call.body.environment_id, metadata: structuredClone(call.body.metadata ?? {}),
      resources: call.body.resources ?? [], created_at: '2026-12-14T00:02:00Z',
    });
    state.sessions.push(session);
    state.events.set(session.id, []);
    throw new TypeError('TEST ONLY lost session create response');
  });
  await withRotationApp(cloud, async origin => {
    const revision = await connect(origin);
    const stream = await openStream(origin, revision);
    await readUntil(stream.next, 'ready');
    await waitFor(() => dreamCreates(cloud).length === 1, 'dream create');
    completeDream(cloud, cloud.dreams[0], 'memstore_new');
    const rotated = await readUntil(stream.next, 'session.rotated');
    assert.ok(rotated.event.newSessionId);
    assert.equal(sessionCreates(cloud).length, 1);
    assert.ok(cloud.sessions.find(session => session.id === 'sess_demo').archived_at);
    const found = await api(origin, `/api/bots/${agentId}/session`, { revision });
    assert.equal(found.data.session.id, rotated.event.newSessionId);
    await stream.reader.cancel();
  });
});

test('AC-6 archive outcome unknown: read-only confirmation proceeds without replaying the archive', { timeout: 15000 }, async () => {
  const cloud = mockCloud();
  seedStore(cloud, 'memstore_old'); bindPointer(cloud, 'memstore_old');
  seedLargeHistory(cloud);
  cloud.hooks.set('POST /sessions/sess_demo/archive', (call, state) => {
    const session = state.sessions.find(item => item.id === 'sess_demo');
    session.archived_at = '2026-12-14T00:00:00Z'; session.status = 'terminated';
    throw new TypeError('TEST ONLY lost archive response');
  });
  await withRotationApp(cloud, async origin => {
    const revision = await connect(origin);
    const stream = await openStream(origin, revision);
    await readUntil(stream.next, 'ready');
    await waitFor(() => dreamCreates(cloud).length === 1, 'dream create');
    completeDream(cloud, cloud.dreams[0], 'memstore_new');
    const rotated = await readUntil(stream.next, 'session.rotated');
    assert.ok(rotated.event.newSessionId);
    assert.equal(archiveCalls(cloud).length, 1);
    assert.equal(sessionCreates(cloud).length, 1);
    await stream.reader.cancel();
  });
});

test('AC-8 unbound bot: ensureBinding runs first, dream carries the new store, rotation mounts the dream output', { timeout: 15000 }, async () => {
  const cloud = mockCloud();
  seedLargeHistory(cloud);
  await withRotationApp(cloud, async origin => {
    const revision = await connect(origin);
    const stream = await openStream(origin, revision);
    await readUntil(stream.next, 'ready');
    await waitFor(() => dreamCreates(cloud).length === 1, 'dream create');
    const boundStoreId = cloud.memoryStores[0].id;
    assert.equal(pointerOf(cloud), JSON.stringify({ id: boundStoreId }));
    assert.deepEqual(dreamCreates(cloud)[0].body.inputs[0], { type: 'memory_store', memory_store_id: boundStoreId });
    completeDream(cloud, cloud.dreams[0], 'memstore_new');
    const rotated = await readUntil(stream.next, 'session.rotated');
    assert.ok(rotated.event.newSessionId);
    assert.equal(pointerOf(cloud), JSON.stringify({ id: 'memstore_new' }));
    assert.deepEqual(sessionCreates(cloud)[0].body.resources, [{ type: 'memory_store', memory_store_id: 'memstore_new' }]);
    await stream.reader.cancel();
  });
});

test('AC-4 dream polling 5xx cools down without rotation and never archives the session', { timeout: 15000 }, async () => {
  const cloud = mockCloud();
  seedStore(cloud, 'memstore_old'); bindPointer(cloud, 'memstore_old');
  seedLargeHistory(cloud);
  cloud.hooks.set('GET /dreams/drm_1', () => cloud.error(503));
  await withRotationApp(cloud, async origin => {
    const revision = await connect(origin);
    const stream = await openStream(origin, revision);
    await readUntil(stream.next, 'ready');
    await waitFor(() => dreamCreates(cloud).length === 1, 'dream create');
    await waitFor(() => cloud.calls.some(call => call.method === 'GET' && call.path === '/dreams/drm_1'), 'dream poll');
    await sleep(80);
    assert.equal(archiveCalls(cloud).length, 0);
    assert.equal(sessionCreates(cloud).length, 0);
    assert.equal(pointerOf(cloud), JSON.stringify({ id: 'memstore_old' }));
    assert.equal((await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('不受影响'), revision })).status, 202);
    await stream.reader.cancel();
  });
});

test('AC-4 dream poll total timeout cools down without rotation', { timeout: 15000 }, async () => {
  const cloud = mockCloud();
  seedStore(cloud, 'memstore_old'); bindPointer(cloud, 'memstore_old');
  seedLargeHistory(cloud);
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const stream = await openStream(origin, revision);
    await readUntil(stream.next, 'ready');
    await waitFor(() => dreamCreates(cloud).length === 1, 'dream create');
    // The dream stays pending forever; the 300ms total budget must expire into cooldown.
    await sleep(450);
    assert.equal(archiveCalls(cloud).length, 0);
    assert.equal(sessionCreates(cloud).length, 0);
    assert.equal(pointerOf(cloud), JSON.stringify({ id: 'memstore_old' }));
    await stream.reader.cancel();
  }, { rotationTiming: { ...fastTiming, pollTotalMs: 300 } });
});

test('edge: repeated high-watermark events never start a second concurrent dream for the same session', { timeout: 15000 }, async () => {
  const cloud = mockCloud();
  seedStore(cloud, 'memstore_old'); bindPointer(cloud, 'memstore_old');
  seedLargeHistory(cloud);
  await withRotationApp(cloud, async origin => {
    const revision = await connect(origin);
    const stream = await openStream(origin, revision);
    await readUntil(stream.next, 'ready');
    await waitFor(() => dreamCreates(cloud).length === 1, 'dream create');
    for (let i = 0; i < 3; i++) {
      cloud.emit('sess_demo', { id: `evt_extra_${i}`, type: 'agent.message', content: [{ type: 'text', text: 'a'.repeat(2048) }], processed_at: `2026-01-03T00:00:1${i}Z` });
    }
    await sleep(80);
    assert.equal(dreamCreates(cloud).length, 1);
    await stream.reader.cancel();
  });
});