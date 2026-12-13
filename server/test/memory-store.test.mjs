import test from 'node:test';
import assert from 'node:assert/strict';
import { api, withApp, mockCloud, deferred, cloudAgent } from './helpers.mjs';
import { createQcaClient } from '../qca-client.mjs';
import { AppError } from '../errors.mjs';

const connect = async origin => (await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } })).data.revision;
const agentId = 'agent_demo';
const pointerKey = 'qoderbot_memory_store_v1';
const storeCreates = cloud => cloud.calls.filter(call => call.method === 'POST' && call.path === '/memory_stores');
const sessionCreates = cloud => cloud.calls.filter(call => call.method === 'POST' && call.path === '/sessions');
const agentWrites = cloud => cloud.calls.filter(call => call.method === 'POST' && call.path === `/agents/${agentId}`);
const pointerOf = cloud => cloud.agents.find(agent => agent.id === agentId)?.metadata?.[pointerKey];

function seedStore(cloud, id, owner = agentId, overrides = {}) {
  const store = { id, type: 'memory_store', name: `qoderbot-memory-${owner}`, description: '', status: 'active',
    entry_count: 0, total_size: 0, metadata: { qoderbot_agent_id: owner }, archived_at: null,
    created_at: '2026-12-13T00:00:00Z', updated_at: '2026-12-13T00:00:00Z', ...overrides };
  cloud.memoryStores.push(store);
  return store;
}
const bindPointer = (cloud, storeId) => { cloud.agents[0].metadata[pointerKey] = JSON.stringify({ id: storeId }); };

test('AC-1 golden path: first session creates exactly one store, writes the pointer and mounts resources', { timeout: 10000 }, async () => {
  const cloud = mockCloud(); cloud.sessions.length = 0;
  cloud.agents[0].metadata = { qoderbot_welcome_v1: 'enabled', custom_key: '保留值' };
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await api(origin, `/api/bots/${agentId}/session`, { method: 'POST', body: {}, revision });
    assert.equal(result.status, 200);
    assert.equal(storeCreates(cloud).length, 1);
    assert.equal(storeCreates(cloud)[0].body.name, `qoderbot-memory-${agentId}`);
    assert.deepEqual(storeCreates(cloud)[0].body.metadata, { qoderbot_agent_id: agentId });
    const storeId = cloud.memoryStores[0].id;
    assert.equal(pointerOf(cloud), JSON.stringify({ id: storeId }));
    assert.deepEqual(sessionCreates(cloud)[0].body.resources, [{ type: 'memory_store', memory_store_id: storeId }]);
    // The welcome marker and any other metadata keys survive the pointer write.
    assert.equal(cloud.agents[0].metadata.qoderbot_welcome_v1, 'enabled');
    assert.equal(cloud.agents[0].metadata.custom_key, '保留值');
    assert.equal(result.data.session.id, cloud.sessions[0].id);
  });
});

test('AC-1 reuse: a second new session mounts the same store with zero re-creation; existing-session reuse never touches stores', { timeout: 10000 }, async () => {
  const cloud = mockCloud(); cloud.sessions.length = 0;
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    assert.equal((await api(origin, `/api/bots/${agentId}/session`, { method: 'POST', body: {}, revision })).status, 200);
    const storeId = cloud.memoryStores[0].id;
    // Retire the first session directly in the cloud so the next start must create a new one.
    cloud.sessions[0].archived_at = '2026-12-14T00:00:00Z';
    const second = await api(origin, `/api/bots/${agentId}/session`, { method: 'POST', body: {}, revision });
    assert.equal(second.status, 200);
    assert.equal(storeCreates(cloud).length, 1);
    assert.deepEqual(sessionCreates(cloud)[1].body.resources, [{ type: 'memory_store', memory_store_id: storeId }]);
    assert.equal(agentWrites(cloud).length, 1);
  });
});

test('AC-1 existing-session branch: reuse performs zero memory-store calls and zero agent writes', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await api(origin, `/api/bots/${agentId}/session`, { method: 'POST', body: {}, revision });
    assert.equal(result.status, 200);
    assert.equal(result.data.session.id, 'sess_demo');
    assert.equal(cloud.calls.filter(call => call.path.startsWith('/memory_stores')).length, 0);
    assert.equal(agentWrites(cloud).length, 0);
  });
});

test('AC-1 pointer trust: an existing pointer is reused without any store read or write', { timeout: 10000 }, async () => {
  const cloud = mockCloud(); cloud.sessions.length = 0;
  seedStore(cloud, 'memstore_bound'); bindPointer(cloud, 'memstore_bound');
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    assert.equal((await api(origin, `/api/bots/${agentId}/session`, { method: 'POST', body: {}, revision })).status, 200);
    assert.equal(cloud.calls.filter(call => call.path.startsWith('/memory_stores')).length, 0);
    assert.deepEqual(sessionCreates(cloud)[0].body.resources, [{ type: 'memory_store', memory_store_id: 'memstore_bound' }]);
  });
});

test('AC-1 invalid pointer JSON is treated as unbound and safely replaced', { timeout: 10000 }, async () => {
  const cloud = mockCloud(); cloud.sessions.length = 0;
  cloud.agents[0].metadata[pointerKey] = 'not-json';
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    assert.equal((await api(origin, `/api/bots/${agentId}/session`, { method: 'POST', body: {}, revision })).status, 200);
    assert.equal(storeCreates(cloud).length, 1);
    assert.equal(pointerOf(cloud), JSON.stringify({ id: cloud.memoryStores[0].id }));
  });
});

test('AC-2 switchBinding: OCC version bump, full metadata/name/description preservation, new sessions mount the new store', { timeout: 10000 }, async () => {
  const cloud = mockCloud(); cloud.sessions.length = 0;
  seedStore(cloud, 'memstore_old'); seedStore(cloud, 'memstore_new');
  bindPointer(cloud, 'memstore_old');
  cloud.agents[0].metadata.qoderbot_welcome_v1 = 'enabled';
  cloud.agents[0].metadata.custom_key = '保留值';
  cloud.agents[0].description = '{"shape":"moon","color":"cyan","group":{"id":"11111111-1111-4111-8111-111111111111","name":"工作"}}';
  const before = structuredClone(cloud.agents[0]);
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const context = app.locals.runtime.createContext({ revision });
    try {
      const result = await app.locals.runtime.memoryStoreService.switchBinding(context, agentId, 'memstore_new', { expectedCurrentId: 'memstore_old' });
      assert.deepEqual(result, { storeId: 'memstore_new' });
    } finally { context.release(); }
    const agent = cloud.agents[0];
    assert.equal(agent.version, before.version + 1);
    assert.equal(agent.metadata[pointerKey], JSON.stringify({ id: 'memstore_new' }));
    assert.equal(agent.metadata.custom_key, '保留值');
    assert.equal(agent.metadata.qoderbot_welcome_v1, 'enabled');
    assert.equal(agent.name, before.name);
    assert.equal(agent.system, before.system);
    assert.equal(agent.description, before.description);
    assert.deepEqual(agent.tools, before.tools);
    const started = await api(origin, `/api/bots/${agentId}/session`, { method: 'POST', body: {}, revision });
    assert.equal(started.status, 200);
    assert.deepEqual(sessionCreates(cloud)[0].body.resources, [{ type: 'memory_store', memory_store_id: 'memstore_new' }]);
    assert.equal(storeCreates(cloud).length, 0);
  });
});

test('AC-2 switchBinding guards: expectedCurrentId mismatch is BOT_UPDATE_CONFLICT; missing/archived target store is rejected with zero writes', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  seedStore(cloud, 'memstore_old'); seedStore(cloud, 'memstore_new');
  seedStore(cloud, 'memstore_archived', agentId, { archived_at: '2026-12-14T00:00:00Z', status: 'archived' });
  bindPointer(cloud, 'memstore_old');
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const context = app.locals.runtime.createContext({ revision });
    try {
      const service = app.locals.runtime.memoryStoreService;
      await assert.rejects(service.switchBinding(context, agentId, 'memstore_new', { expectedCurrentId: 'memstore_other' }),
        error => error.code === 'BOT_UPDATE_CONFLICT');
      await assert.rejects(service.switchBinding(context, agentId, 'memstore_missing'), error => error.code === 'CLOUD_ERROR');
      await assert.rejects(service.switchBinding(context, agentId, 'memstore_archived'), error => error.code === 'CLOUD_ERROR');
      await assert.rejects(service.switchBinding(context, agentId, 'skill_not_a_store'), error => error.code === 'INVALID_INPUT');
    } finally { context.release(); }
    assert.equal(pointerOf(cloud), JSON.stringify({ id: 'memstore_old' }));
    assert.equal(agentWrites(cloud).length, 0);
  });
});

test('AC-3 half-success: store created but pointer write 5xx -> MEMORY_STORE_BIND_UNKNOWN, retry reuses the same store', { timeout: 10000 }, async () => {
  const cloud = mockCloud(); cloud.sessions.length = 0;
  let failed = false;
  cloud.hooks.set('POST /agents/agent_demo', () => {
    if (!failed) { failed = true; return cloud.error(500); }
  });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const first = await api(origin, `/api/bots/${agentId}/session`, { method: 'POST', body: {}, revision });
    assert.equal(first.status, 502);
    assert.equal(first.data.error.code, 'MEMORY_STORE_BIND_UNKNOWN');
    assert.equal(first.data.error.retryable, false);
    assert.equal(sessionCreates(cloud).length, 0);
    assert.equal(storeCreates(cloud).length, 1);
    const retry = await api(origin, `/api/bots/${agentId}/session`, { method: 'POST', body: {}, revision });
    assert.equal(retry.status, 200);
    assert.equal(storeCreates(cloud).length, 1);
    assert.equal(cloud.memoryStores.length, 1);
    assert.deepEqual(sessionCreates(cloud)[0].body.resources, [{ type: 'memory_store', memory_store_id: cloud.memoryStores[0].id }]);
  });
});

test('AC-3 half-success: pointer write 409 surfaces BOT_UPDATE_CONFLICT and the retry reuses the store', { timeout: 10000 }, async () => {
  const cloud = mockCloud(); cloud.sessions.length = 0;
  let failed = false;
  cloud.hooks.set('POST /agents/agent_demo', () => {
    if (!failed) { failed = true; return cloud.error(409); }
  });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const first = await api(origin, `/api/bots/${agentId}/session`, { method: 'POST', body: {}, revision });
    assert.equal(first.data.error.code, 'BOT_UPDATE_CONFLICT');
    assert.equal((await api(origin, `/api/bots/${agentId}/session`, { method: 'POST', body: {}, revision })).status, 200);
    assert.equal(cloud.memoryStores.length, 1);
  });
});

test('AC-3 lost create response: unique marker readback reuses the store without replaying the create', { timeout: 10000 }, async () => {
  const cloud = mockCloud(); cloud.sessions.length = 0;
  cloud.hooks.set('POST /memory_stores', (call, state) => {
    seedStore({ memoryStores: state.memoryStores }, 'memstore_orphan');
    throw new TypeError('TEST ONLY lost create response');
  });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await api(origin, `/api/bots/${agentId}/session`, { method: 'POST', body: {}, revision });
    assert.equal(result.status, 200);
    assert.equal(storeCreates(cloud).length, 1);
    assert.equal(cloud.memoryStores.length, 1);
    assert.equal(pointerOf(cloud), JSON.stringify({ id: 'memstore_orphan' }));
    assert.deepEqual(sessionCreates(cloud)[0].body.resources, [{ type: 'memory_store', memory_store_id: 'memstore_orphan' }]);
  });
});

test('AC-3 ambiguous readback stays MEMORY_STORE_CREATE_UNKNOWN and never creates another store', { timeout: 10000 }, async () => {
  const cloud = mockCloud(); cloud.sessions.length = 0;
  seedStore(cloud, 'memstore_a'); seedStore(cloud, 'memstore_b');
  cloud.hooks.set('POST /memory_stores', () => { throw new TypeError('TEST ONLY lost create response'); });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await api(origin, `/api/bots/${agentId}/session`, { method: 'POST', body: {}, revision });
    assert.equal(result.status, 502);
    assert.equal(result.data.error.code, 'MEMORY_STORE_CREATE_UNKNOWN');
    assert.equal(result.data.error.retryable, false);
    assert.equal(cloud.memoryStores.length, 2);
    assert.equal(sessionCreates(cloud).length, 0);
    assert.equal(pointerOf(cloud), undefined);
  });
});

test('AC-4 permission failures surface explicitly with no local memory fallback', { timeout: 10000 }, async () => {
  for (const [status, code] of [[403, 'CLOUD_FORBIDDEN'], [401, 'PAT_INVALID']]) {
    const cloud = mockCloud(); cloud.sessions.length = 0;
    cloud.hooks.set('POST /memory_stores', () => cloud.error(status));
    await withApp(cloud, async origin => {
      const revision = await connect(origin);
      const result = await api(origin, `/api/bots/${agentId}/session`, { method: 'POST', body: {}, revision });
      assert.equal(result.data.error.code, code);
      assert.equal(cloud.memoryStores.length, 0);
      assert.equal(sessionCreates(cloud).length, 0);
    });
  }
});

test('AC-4 archived bot: ensureBinding and startSession refuse with zero cloud writes', { timeout: 10000 }, async () => {
  const cloud = mockCloud(); cloud.sessions.length = 0;
  cloud.agents[0].archived_at = '2026-12-14T00:00:00Z';
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const result = await api(origin, `/api/bots/${agentId}/session`, { method: 'POST', body: {}, revision });
    assert.equal(result.data.error.code, 'BOT_ARCHIVED');
    assert.equal(storeCreates(cloud).length, 0);
    assert.equal(agentWrites(cloud).length, 0);
    const context = app.locals.runtime.createContext({ revision });
    try {
      await assert.rejects(app.locals.runtime.memoryStoreService.ensureBinding(context, agentId), error => error.code === 'BOT_ARCHIVED');
    } finally { context.release(); }
    assert.equal(storeCreates(cloud).length, 0);
  });
});

test('AC-4 CONFIG_CHANGED aborts the in-flight binding; no late pointer write lands after reconfigure', { timeout: 10000 }, async () => {
  const cloud = mockCloud(); cloud.sessions.length = 0;
  const entered = deferred(), release = deferred();
  cloud.hooks.set('POST /memory_stores', async () => { entered.resolve(); await release.promise; });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const pending = api(origin, `/api/bots/${agentId}/session`, { method: 'POST', body: {}, revision });
    try {
      await entered.promise;
      const second = await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } });
      assert.notEqual(second.data.revision, revision);
      release.resolve();
      const result = await pending;
      assert.equal(result.status, 409);
      assert.equal(result.data.error.code, 'CONFIG_CHANGED');
      assert.equal(pointerOf(cloud), undefined);
      assert.equal(sessionCreates(cloud).length, 0);
    } finally { release.resolve(); await pending.catch(() => {}); }
  });
});

test('edge: a pointer to an upstream-archived store surfaces an explicit error and never rebuilds a second store', { timeout: 10000 }, async () => {
  const cloud = mockCloud(); cloud.sessions.length = 0;
  seedStore(cloud, 'memstore_gone', agentId, { archived_at: '2026-12-14T00:00:00Z', status: 'archived' });
  bindPointer(cloud, 'memstore_gone');
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await api(origin, `/api/bots/${agentId}/session`, { method: 'POST', body: {}, revision });
    assert.equal(result.status, 400);
    assert.equal(storeCreates(cloud).length, 0);
    assert.equal(cloud.memoryStores.length, 1);
    assert.equal(pointerOf(cloud), JSON.stringify({ id: 'memstore_gone' }));
  });
});

test('AC-5 qca-client createSession without resources keeps the exact legacy request body', async () => {
  const bodies = [];
  const client = createQcaClient({
    pat: 'test-only-pat',
    fetchImpl: async (url, init) => { bodies.push(JSON.parse(init.body)); return Response.json({ id: 'sess_x', type: 'session' }); },
  });
  await client.createSession('agent_demo', 'env_default', { qoderbot_welcome_v1: 'x' });
  assert.deepEqual(bodies[0], { agent: 'agent_demo', environment_id: 'env_default', metadata: { qoderbot_welcome_v1: 'x' } });
  await client.createSession('agent_demo', 'env_default', { qoderbot_welcome_v1: 'x' }, [{ type: 'memory_store', memory_store_id: 'memstore_1' }]);
  assert.deepEqual(bodies[1].resources, [{ type: 'memory_store', memory_store_id: 'memstore_1' }]);
});

test('AC-5 new error codes keep the fixed 502 non-retryable envelope', () => {
  for (const code of ['MEMORY_STORE_CREATE_UNKNOWN', 'MEMORY_STORE_BIND_UNKNOWN']) {
    const error = new AppError(code);
    assert.equal(error.status, 502);
    assert.equal(error.retryable, false);
  }
});

test('AC-3 concurrent ensureBinding under the bot guard creates one store (service level)', { timeout: 10000 }, async () => {
  const cloud = mockCloud(); cloud.sessions.length = 0;
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const results = await Promise.all([1, 2].map(() => api(origin, `/api/bots/${agentId}/session`, { method: 'POST', body: {}, revision })));
    assert.ok(results.every(result => result.status === 200));
    assert.equal(results[0].data.session.id, results[1].data.session.id);
    assert.equal(storeCreates(cloud).length, 1);
    assert.equal(cloud.memoryStores.length, 1);
    assert.equal(agentWrites(cloud).length, 1);
  });
});