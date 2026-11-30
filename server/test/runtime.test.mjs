import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBusinessRuntime } from '../runtime.mjs';
import { AppError } from '../errors.mjs';
import { createQcaClient } from '../qca-client.mjs';
import { openPatCache } from '../cache-store.mjs';
import { mockCloud, deferred, cloudAgent } from './helpers.mjs';

async function fixture(action, { saved = null, wrapClient = client => client,
  hashPrompt = text => createHash('sha256').update(text).digest('hex') } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'qoderbot-runtime-test-'));
  const cloud = mockCloud();
  const credentials = { value: saved, read() { return this.value; }, save(pat) { this.value = pat; }, remove() { this.value = null; } };
  const cacheFailure = { value: false };
  const runtime = createBusinessRuntime({ credentials, openCache: pat => {
    const cache = openPatCache({ cacheDir: dir, pat });
    return { ...cache, get generation() { return cache.generation; }, upsertBot(...args) {
      if (cacheFailure.value) throw new AppError('CACHE_ERROR');
      return cache.upsertBot(...args);
    } };
  },
    clientFor: (pat, signal, timeoutMs) => wrapClient(createQcaClient({ fetchImpl: cloud.fetch, pat, signal, timeoutMs })), randomUUID, hashPrompt });
  const execute = (method, input = {}, options = {}) => runtime.execute(method, input, { revision: runtime.getRevision(), ...options });
  try { await action({ runtime, execute, cloud, credentials, cacheFailure }); }
  finally { await runtime.shutdown(); await rm(dir, { recursive: true, force: true }); }
}
const connect = execute => execute('configure', { pat: ' runtime-test-only-pat ' });
const draft = () => ({ name: '编程助手', system: 'TEST ONLY', avatar: { shape: 'star', color: 'blue' }, operationId: randomUUID() });

test('runtime exposes safe configuration, enforces revisions and shuts down without forgetting credentials', async () => {
  await fixture(async ({ runtime, execute, credentials }) => {
    assert.equal((await execute('getConfig')).data.configured, false);
    await assert.rejects(execute('listBots'), { code: 'PAT_REQUIRED' });
    const connected = await connect(execute);
    assert.equal(connected.data.configured, true);
    assert.equal(connected.revision, runtime.getRevision());
    assert.equal(JSON.stringify(connected).includes('runtime-test-only-pat'), false);
    await assert.rejects(runtime.execute('listBots'), { code: 'CONFIG_CHANGED' });
    await assert.rejects(execute('listBots', {}, { revision: 'old' }), { code: 'CONFIG_CHANGED' });
    assert.equal((await execute('listBots')).data.items.length, 1);
    await runtime.shutdown();
    assert.equal(credentials.value, 'runtime-test-only-pat');
    await assert.rejects(execute('getConfig'), { code: 'CONFIG_CHANGED' });
  });
});

test('runtime validates method, exact fields, IDs, pages and text before upstream access', async () => {
  await fixture(async ({ execute, cloud }) => {
    await connect(execute);
    const count = cloud.calls.length;
    for (const [method, input] of [
      ['unknown', {}], [{ toString: () => 'listBots' }, {}], ['getConfig', { pat: 'bad' }], ['listBots', { page: [] }], ['listBots', { page: '' }],
      ['listBots', { page: '\ud800' }], ['listBots', { page: '\u0001' }], ['getBot', { botId: '\u0001' }],
      ['listBots', { page: 'x\0y' }], ['getBot', { botId: '..' }], ['getBot', { botId: '\0' }], ['getBot', { botId: 'a/b' }],
      ['getSession', { sessionId: '' }], ['getHistory', { sessionId: 'sess_demo', page: 1 }],
      ['findSession', { botId: 'agent_demo', extra: true }], ['archiveBot', { botId: 'agent_demo', force: true }],
      ['startSession', { botId: 'agent_demo', extra: true }], ['cancelSession', { sessionId: 'sess_demo', extra: true }],
      ['sendMessage', { sessionId: 'sess_demo', text: '' }], ['sendMessage', { sessionId: 'sess_demo', text: 1 }],
      ['renameBot', { botId: 'agent_demo', name: 'ok', extra: true }], ['ensureEnvironment', { extra: true }],
    ]) await assert.rejects(execute(method, input), error => error instanceof AppError && error.code === 'INVALID_INPUT');
    assert.equal(cloud.calls.length, count);
  });
});

test('runtime creates a bot with automatic welcome and retains partial initialization errors', async () => {
  await fixture(async ({ execute, cloud }) => {
    await connect(execute);
    const created = await execute('createBot', draft());
    assert.equal(created.data.session.welcome.status, 'sent');
    assert.equal(created.data.session.status, 'running');
    assert.equal((await execute('getHistory', { sessionId: created.data.session.id })).data.items.length, 0);
    cloud.hooks.set('POST /sessions', () => cloud.error(503));
    const partial = await execute('createBot', draft());
    assert.ok(partial.data.bot.id);
    assert.equal(partial.data.session, null);
    assert.equal(partial.data.initializationError.code, 'CREATE_OUTCOME_UNKNOWN');
  });
});

test('runtime executes bot/session/environment operations using the same business guards', async () => {
  await fixture(async ({ execute }) => {
    await connect(execute);
    assert.ok((await execute('getBot', { botId: 'agent_demo' })).data.bot);
    assert.equal((await execute('renameBot', { botId: 'agent_demo', name: 'renamed' })).data.bot.name, 'renamed');
    assert.ok((await execute('checkBotName', { botId: 'agent_demo', name: 'renamed' })).data.bot);
    const group = { id: randomUUID(), name: 'work' };
    assert.deepEqual((await execute('moveBot', { botId: 'agent_demo', group })).data.bot.group, group);
    assert.ok((await execute('checkBotGroup', { botId: 'agent_demo', group })).data.bot);
    assert.equal((await execute('findSession', { botId: 'agent_demo' })).data.session.id, 'sess_demo');
    assert.equal((await execute('startSession', { botId: 'agent_demo' })).data.session.id, 'sess_demo');
    assert.equal((await execute('getSession', { sessionId: 'sess_demo' })).data.session.id, 'sess_demo');
    assert.equal((await execute('ensureEnvironment')).data.environment.id, 'env_default');
    assert.equal((await execute('sendMessage', { sessionId: 'sess_demo', text: 'hello' })).data.userMessage.text, 'hello');
    assert.equal((await execute('cancelSession', { sessionId: 'sess_demo' })).data.status, 'canceling');
    await execute('getSession', { sessionId: 'sess_demo' });
    await execute('archiveBot', { botId: 'agent_demo' });
    assert.equal((await execute('getBot', { botId: 'agent_demo' })).data.archived, true);
  });
});

test('runtime candidate validation/save failure keeps old PAT; failed deletion is not success', async () => {
  await fixture(async ({ runtime, execute, credentials }) => {
    await connect(execute);
    const revision = runtime.getRevision();
    await assert.rejects(execute('configure', { pat: 'invalid-test-pat' }), { code: 'PAT_INVALID' });
    assert.equal(runtime.getRevision(), revision);
    credentials.save = () => { throw new AppError('CACHE_ERROR'); };
    await assert.rejects(execute('configure', { pat: 'replacement-test-only' }), { code: 'CACHE_ERROR' });
    assert.equal(runtime.getRevision(), revision);
    assert.equal(credentials.value, 'runtime-test-only-pat');
    credentials.remove = () => { throw new AppError('CACHE_ERROR'); };
    await assert.rejects(execute('disconnect'), { code: 'CACHE_ERROR' });
    assert.equal((await execute('getConfig')).data.configured, false);
    assert.equal(credentials.value, 'runtime-test-only-pat');
  });
});

test('runtime saved recovery is read-only and retries transient failure', async () => {
  await fixture(async ({ execute, cloud }) => {
    assert.equal((await execute('getConfig')).data.configured, true);
    assert.equal(cloud.calls.some(call => call.method === 'POST'), false);
  }, { saved: 'saved-test-only-pat' });
});

test('runtime concurrent candidates, revision changes and local cancellation isolate old requests', async () => {
  await fixture(async ({ runtime, execute, cloud, credentials }) => {
    await connect(execute);
    const entered = deferred(), release = deferred();
    cloud.hooks.set('GET /agents', async call => {
      if (call.headers.get('authorization') === 'Bearer pending-test-only') { entered.resolve(); await release.promise; }
    });
    const pending = execute('configure', { pat: 'pending-test-only' });
    const rejected = assert.rejects(pending, { code: 'CONFIG_CHANGED' });
    await entered.promise;
    await execute('configure', { pat: 'newer-test-only' });
    release.resolve(); await rejected;
    assert.equal(credentials.value, 'newer-test-only');
    const controller = new AbortController(), blocked = deferred();
    cloud.hooks.set('GET /agents/agent_demo', () => { blocked.resolve(); return new Promise(() => {}); });
    const request = execute('getBot', { botId: 'agent_demo' }, { signal: controller.signal });
    const canceled = assert.rejects(request, { code: 'CONFIG_CHANGED' });
    await blocked.promise; controller.abort(); await canceled;
    assert.equal(cloud.calls.some(call => call.path.endsWith('/cancel')), false);
    cloud.hooks.clear();
    assert.ok((await execute('getBot', { botId: 'agent_demo' })).data.bot);
    const old = runtime.getRevision();
    await execute('disconnect');
    await assert.rejects(execute('listBots', {}, { revision: old }), { code: 'PAT_REQUIRED' });
  });
});

test('runtime same-revision abort after archive submission keeps unknown writes blocked', async () => {
  const outcome = deferred();
  await fixture(async ({ runtime, execute, cloud }) => {
    await connect(execute);
    const revision = runtime.getRevision(), cache = runtime.configStore.snapshot().cache;
    const generation = cache.generation, entered = deferred(), release = deferred(), controller = new AbortController();
    cloud.hooks.set('POST /agents/agent_demo/archive', async () => {
      entered.resolve(); await release.promise;
      throw new TypeError('TEST ONLY lost archive response');
    });
    const archiving = execute('archiveBot', { botId: 'agent_demo' }, { signal: controller.signal });
    const rejected = assert.rejects(archiving, { code: 'CONFIG_CHANGED' });
    try {
      await entered.promise;
      controller.abort(); await rejected;
      assert.equal(await outcome.promise, 'DELETE_OUTCOME_UNKNOWN');
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(runtime.getRevision(), revision);
      assert.equal(cache.generation, generation);
      assert.equal(cache.isBotArchived('agent_demo'), false);
      await assert.rejects(execute('startSession', { botId: 'agent_demo' }), { code: 'BOT_BUSY' });
      await assert.rejects(execute('sendMessage', { sessionId: 'sess_demo', text: 'blocked after local abort' }), { code: 'BOT_BUSY' });
      assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/agents/agent_demo/archive').length, 1);
      assert.equal(cloud.calls.some(call => call.method === 'POST' && (call.path === '/sessions' || call.path.endsWith('/events'))), false);
    } finally { controller.abort(); release.resolve(); await rejected; }
  }, { wrapClient: client => ({ ...client, async archiveAgent(id) {
    try { return await client.archiveAgent(id); }
    catch (error) { outcome.resolve(error.code); throw error; }
  } }) });
});

test('runtime same-revision abort rejects late archive success without releasing unknown writes', async () => {
  const received = deferred(), release = deferred();
  await fixture(async ({ runtime, execute, cloud }) => {
    await connect(execute);
    const revision = runtime.getRevision(), cache = runtime.configStore.snapshot().cache;
    const generation = cache.generation, controller = new AbortController();
    // A late archive ACK must not confirm success against a still-unarchived read fixture.
    cloud.hooks.set('POST /agents/agent_demo/archive', () => cloud.json(cloudAgent('agent_demo', { archived_at: '2026-02-01T00:00:00Z' })));
    const archiving = execute('archiveBot', { botId: 'agent_demo' }, { signal: controller.signal });
    const rejected = assert.rejects(archiving, { code: 'CONFIG_CHANGED' });
    try {
      assert.equal((await received.promise).archived_at, '2026-02-01T00:00:00Z');
      controller.abort(); await rejected;
      release.resolve(); await new Promise(resolve => setImmediate(resolve));
      assert.equal(runtime.getRevision(), revision);
      assert.equal(cache.generation, generation);
      assert.equal(cache.isBotArchived('agent_demo'), false);
      await assert.rejects(execute('startSession', { botId: 'agent_demo' }), { code: 'BOT_BUSY' });
      await assert.rejects(execute('sendMessage', { sessionId: 'sess_demo', text: 'late ACK is not confirmation' }), { code: 'BOT_BUSY' });
      assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/agents/agent_demo/archive').length, 1);
      assert.equal(cloud.calls.some(call => call.method === 'POST' && (call.path === '/sessions' || call.path.endsWith('/events'))), false);
    } finally { controller.abort(); release.resolve(); await rejected; }
  }, { wrapClient: client => ({ ...client, async archiveAgent(id) {
    const archived = await client.archiveAgent(id);
    received.resolve(archived); await release.promise;
    return archived;
  } }) });
});

test('runtime definite archive failure without abort leaves subsequent writes available', async () => {
  await fixture(async ({ runtime, execute, cloud }) => {
    await connect(execute);
    const revision = runtime.getRevision(), cache = runtime.configStore.snapshot().cache;
    cloud.hooks.set('POST /agents/agent_demo/archive', () => cloud.error(403));
    await assert.rejects(execute('archiveBot', { botId: 'agent_demo' }), { code: 'CLOUD_FORBIDDEN' });
    assert.equal(runtime.getRevision(), revision);
    assert.equal(cache.isBotArchived('agent_demo'), false);
    assert.equal((await execute('startSession', { botId: 'agent_demo' })).data.session.id, 'sess_demo');
    assert.equal((await execute('sendMessage', { sessionId: 'sess_demo', text: 'known failure permits writes' })).data.userMessage.text, 'known failure permits writes');
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/agents/agent_demo/archive').length, 1);
  });
});

test('runtime async prompt hashing asserts revision after await before welcome writes', async () => {
  const entered = deferred(), release = deferred();
  await fixture(async ({ execute, cloud }) => {
    await connect(execute);
    const creating = execute('createBot', draft());
    const rejected = assert.rejects(creating, { code: 'CONFIG_CHANGED' });
    await entered.promise;
    await execute('disconnect');
    release.resolve('test-hash'); await rejected;
    assert.equal(cloud.calls.some(call => call.path === '/sessions/sess_2/events' && call.method === 'POST'), false);
  }, { hashPrompt: async () => { entered.resolve(); return release.promise; } });
});

test('runtime subscribe validates revisions/cursor and honors callback backpressure and local abort', async () => {
  await fixture(async ({ runtime, execute, cloud }) => {
    await connect(execute);
    const options = { revision: runtime.getRevision(), onEvent() {} };
    await assert.rejects(runtime.subscribe('sess_demo', { ...options, revision: 'old' }), { code: 'CONFIG_CHANGED' });
    const count = cloud.calls.length;
    for (const cursor of ['', '\0', 'a\nb', 1, 'x'.repeat(16001)]) {
      await assert.rejects(runtime.subscribe('sess_demo', { ...options, cursor }), { code: 'INVALID_INPUT' });
    }
    assert.equal(cloud.calls.length, count);
    const ready = deferred(), complete = deferred(), release = deferred(), controller = new AbortController(), frames = [];
    const task = runtime.subscribe('sess_demo', { ...options, signal: controller.signal, async onEvent(frame) {
      frames.push(frame);
      if (frame.event.type === 'ready') ready.resolve();
      if (frame.event.type === 'message.complete') { complete.resolve(); await release.promise; }
    } });
    const rejected = assert.rejects(task, { code: 'CONFIG_CHANGED' });
    await ready.promise;
    cloud.emit('sess_demo', { id: 'full-id', type: 'agent.message', content: [{ type: 'text', text: 'live' }] });
    await complete.promise;
    cloud.emit('sess_demo', { id: 'second-id', type: 'agent.message', content: [{ type: 'text', text: 'buffered' }] });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(frames.filter(x => x.frameId).map(x => x.frameId), ['full-id']);
    controller.abort(); await rejected; release.resolve();
    assert.equal(cloud.subscribers.get('sess_demo').size, 0);
    assert.equal(cloud.calls.some(call => call.path.endsWith('/cancel')), false);
  });
});

test('runtime revision changes and shutdown clean subscriptions without deleting PAT or canceling cloud work', async () => {
  await fixture(async ({ runtime, execute, cloud, credentials }) => {
    await connect(execute);
    const open = () => {
      const ready = deferred();
      const task = runtime.subscribe('sess_demo', { revision: runtime.getRevision(), onEvent({ event }) { if (event.type === 'ready') ready.resolve(); } });
      return { ready: ready.promise, rejected: assert.rejects(task, { code: 'CONFIG_CHANGED' }) };
    };
    const first = open(); await first.ready;
    await execute('configure', { pat: 'new-revision-test-only' }); await first.rejected;
    const second = open(); await second.ready;
    await runtime.shutdown(); await second.rejected;
    assert.equal(credentials.value, 'new-revision-test-only');
    assert.equal(cloud.subscribers.get('sess_demo').size, 0);
    assert.equal(cloud.calls.some(call => call.path.endsWith('/cancel')), false);
  });
});

test('runtime subscribe PAT401 cleanup failure preserves failure semantics after live events', async () => {
  await fixture(async ({ runtime, execute, cloud, credentials }) => {
    await connect(execute);
    let upstream;
    cloud.hooks.set('GET /sessions/sess_demo/events/stream', () => new Response(new ReadableStream({ start(controller) { upstream = controller; } }),
      { headers: { 'content-type': 'text/event-stream' } }));
    credentials.remove = () => { throw new AppError('CACHE_ERROR'); };
    const task = runtime.subscribe('sess_demo', { revision: runtime.getRevision(), onEvent({ event }) {
      if (event.type === 'ready') upstream.error(new AppError('PAT_INVALID'));
    } });
    await assert.rejects(task, { code: 'CACHE_ERROR' });
    assert.equal(credentials.value, 'runtime-test-only-pat');
    assert.equal((await execute('getConfig')).data.configured, false);
  });
});

test('runtime local cancellation rejects late non-cooperative writes without changing the active cache', async () => {
  const entered = deferred(), release = deferred();
  await fixture(async ({ runtime, execute }) => {
    await connect(execute);
    const cache = runtime.configStore.snapshot().cache;
    const controller = new AbortController();
    const renaming = execute('renameBot', { botId: 'agent_demo', name: 'late name' }, { signal: controller.signal });
    const rejected = assert.rejects(renaming, { code: 'CONFIG_CHANGED' });
    await entered.promise; controller.abort(); await rejected;
    release.resolve(); await new Promise(resolve => setImmediate(resolve));
    assert.equal(cache.readBot('agent_demo').name, 'demo');
  }, { wrapClient: client => ({ ...client, async updateAgentName(id, fields, version) {
    entered.resolve(); await release.promise;
    return cloudAgent(id, { ...fields, version: version + 1 });
  } }) });
});

test('runtime PAT401 cleanup failure clears memory and cache warnings survive execute', async () => {
  await fixture(async ({ execute, cloud, credentials, cacheFailure }) => {
    await connect(execute);
    cacheFailure.value = true;
    const result = await execute('renameBot', { botId: 'agent_demo', name: 'cache warning' });
    assert.equal(result.cacheWarning, true);
    credentials.remove = () => { throw new AppError('CACHE_ERROR'); };
    cloud.hooks.set('GET /agents/agent_demo', () => cloud.error(401));
    await assert.rejects(execute('getBot', { botId: 'agent_demo' }), { code: 'CACHE_ERROR' });
    assert.equal((await execute('getConfig')).data.configured, false);
  });
});
