import test from 'node:test';
import assert from 'node:assert/strict';
import { api, withApp, mockCloud, deferred, cloudAgent, cloudSession , textBody } from './helpers.mjs';
import { createSessionService } from '../session-service.mjs';
import { createMemoryStoreService } from '../memory-store-service.mjs';

test('same-PAT reconnect retains unknown cancel guards while a different PAT with identical IDs is independent', async () => {
  const cloud = mockCloud(); cloud.sessions[0].status = 'running';
  cloud.hooks.set('POST /sessions/sess_demo/cancel', () => { throw new TypeError('TEST ONLY lost cancel response'); });
  await withApp(cloud, async (origin, app) => {
    const first = await api(origin, '/api/config', { method: 'POST', body: { pat: 'guard-scope-a' } });
    const oldCache = app.locals.configStore.snapshot().cache;
    assert.equal((await api(origin, '/api/sessions/sess_demo/cancel', { method: 'POST', body: {}, revision: first.data.revision })).data.error.code, 'CANCEL_OUTCOME_UNKNOWN');
    cloud.sessions[0].status = 'idle';
    const same = await api(origin, '/api/config', { method: 'POST', body: { pat: 'guard-scope-a' } });
    assert.equal(same.status, 200);
    assert.notEqual(same.data.revision, first.data.revision);
    assert.equal(app.locals.configStore.snapshot().cache.id, oldCache.id);
    assert.equal((await api(origin, '/api/sessions/sess_demo', { revision: same.data.revision })).data.session.status, 'idle');
    assert.equal((await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('blocked in same scope'), revision: same.data.revision })).data.error?.code, 'SESSION_BUSY');
    assert.equal((await api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision: same.data.revision })).data.error?.code, 'BOT_BUSY');
    assert.equal((await api(origin, '/api/sessions/sess_demo/cancel', { method: 'POST', body: {}, revision: same.data.revision })).data.error.code, 'CANCEL_OUTCOME_UNKNOWN');
    const different = await api(origin, '/api/config', { method: 'POST', body: { pat: 'guard-scope-b' } });
    assert.equal(different.status, 200);
    assert.notEqual(app.locals.configStore.snapshot().cache.id, oldCache.id);
    assert.equal((await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('independent scope'), revision: different.data.revision })).status, 202);
    assert.equal(cloud.calls.filter(call => call.path.endsWith('/cancel')).length, 1);
    assert.equal(cloud.calls.filter(call => call.path.endsWith('/archive')).length, 0);
    assert.equal((await api(origin, '/api/sessions/sess_demo', { revision: first.data.revision })).data.error.code, 'CONFIG_CHANGED');
  });
});

test('same-PAT reconnect retains unconfirmed archive blockers without transferring them to another PAT', async () => {
  const cloud = mockCloud();
  cloud.hooks.set('POST /agents/agent_demo/archive', () => { throw new TypeError('TEST ONLY lost archive response'); });
  await withApp(cloud, async origin => {
    const first = await api(origin, '/api/config', { method: 'POST', body: { pat: 'archive-scope-a' } });
    assert.equal((await api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision: first.data.revision })).data.error.code, 'DELETE_OUTCOME_UNKNOWN');
    const same = await api(origin, '/api/config', { method: 'POST', body: { pat: 'archive-scope-a' } });
    assert.equal(same.status, 200);
    assert.equal((await api(origin, '/api/bots/agent_demo', { revision: same.data.revision })).data.archived, false);
    assert.equal((await api(origin, '/api/bots/agent_demo/session', { method: 'POST', body: {}, revision: same.data.revision })).data.error?.code, 'BOT_BUSY');
    assert.equal((await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('blocked archive'), revision: same.data.revision })).data.error?.code, 'BOT_BUSY');
    const different = await api(origin, '/api/config', { method: 'POST', body: { pat: 'archive-scope-b' } });
    assert.equal((await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('other PAT'), revision: different.data.revision })).status, 202);
    assert.equal(cloud.calls.filter(call => call.path.endsWith('/archive')).length, 1);
  });
});

test('late cancel completion after same-PAT reconnect cannot drop the unconfirmed control or write the new cache', async () => {
  const cloud = mockCloud(), entered = deferred(), release = deferred();
  cloud.hooks.set('POST /sessions/sess_demo/cancel', async () => {
    entered.resolve(); await release.promise;
    return cloud.json({ id: 'sess_demo', type: 'session', status: 'canceling' }, 200);
  });
  await withApp(cloud, async (origin, app) => {
    const first = await api(origin, '/api/config', { method: 'POST', body: { pat: 'late-cancel-scope' } });
    const pending = api(origin, '/api/sessions/sess_demo/cancel', { method: 'POST', body: {}, revision: first.data.revision });
    try {
      await entered.promise;
      const same = await api(origin, '/api/config', { method: 'POST', body: { pat: 'late-cancel-scope' } });
      const cache = app.locals.configStore.snapshot().cache;
      const generation = cache.generation;
      release.resolve();
      assert.equal((await pending).data.error.code, 'CONFIG_CHANGED');
      assert.equal(cache.generation, generation);
      assert.equal((await api(origin, '/api/sessions/sess_demo', { revision: same.data.revision })).data.session.status, 'idle');
      assert.equal((await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('late ACK is not fresh confirmation'), revision: same.data.revision })).data.error?.code, 'SESSION_BUSY');
      assert.equal((await api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision: same.data.revision })).data.error?.code, 'BOT_BUSY');
      assert.equal((await api(origin, '/api/sessions/sess_demo/cancel', { method: 'POST', body: {}, revision: same.data.revision })).data.error.code, 'CANCEL_OUTCOME_UNKNOWN');
      assert.equal(cloud.calls.filter(call => call.path.endsWith('/cancel')).length, 1);
    } finally { release.resolve(); await pending; }
  });
});

test('late archive completion after same-PAT reconnect leaves writes blocked without marking the new cache', async () => {
  const cloud = mockCloud(), entered = deferred(), release = deferred();
  cloud.hooks.set('POST /agents/agent_demo/archive', async () => {
    entered.resolve(); await release.promise;
    return cloud.json(cloudAgent('agent_demo', { archived_at: '2026-02-01T00:00:00Z' }));
  });
  await withApp(cloud, async (origin, app) => {
    const first = await api(origin, '/api/config', { method: 'POST', body: { pat: 'late-archive-scope' } });
    const pending = api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision: first.data.revision });
    try {
      await entered.promise;
      const same = await api(origin, '/api/config', { method: 'POST', body: { pat: 'late-archive-scope' } });
      const cache = app.locals.configStore.snapshot().cache;
      const generation = cache.generation;
      release.resolve();
      assert.equal((await pending).data.error.code, 'CONFIG_CHANGED');
      assert.equal(cache.generation, generation);
      assert.equal(cache.isBotArchived('agent_demo'), false);
      assert.equal((await api(origin, '/api/bots/agent_demo', { revision: same.data.revision })).data.archived, false);
      assert.equal((await api(origin, '/api/bots/agent_demo/session', { method: 'POST', body: {}, revision: same.data.revision })).data.error?.code, 'BOT_BUSY');
      assert.equal((await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('cannot bypass late archive'), revision: same.data.revision })).data.error?.code, 'BOT_BUSY');
      assert.equal(cloud.calls.filter(call => call.path.endsWith('/archive')).length, 1);
    } finally { release.resolve(); await pending; }
  });
});

test('same-PAT reconnect during archive reconciliation cannot erase its already unknown outcome', async () => {
  const cloud = mockCloud(), entered = deferred(), release = deferred();
  let reconciling = false;
  cloud.hooks.set('POST /agents/agent_demo/archive', () => { reconciling = true; throw new TypeError('TEST ONLY lost archive response'); });
  cloud.hooks.set('GET /agents/agent_demo', async () => {
    if (reconciling) { entered.resolve(); await release.promise; }
  });
  await withApp(cloud, async origin => {
    const first = await api(origin, '/api/config', { method: 'POST', body: { pat: 'reconcile-scope' } });
    const pending = api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision: first.data.revision });
    try {
      await entered.promise;
      const same = await api(origin, '/api/config', { method: 'POST', body: { pat: 'reconcile-scope' } });
      release.resolve();
      assert.equal((await pending).data.error.code, 'CONFIG_CHANGED');
      assert.equal((await api(origin, '/api/bots/agent_demo/session', { method: 'POST', body: {}, revision: same.data.revision })).data.error?.code, 'BOT_BUSY');
      assert.equal((await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('unknown stays unknown'), revision: same.data.revision })).data.error?.code, 'BOT_BUSY');
      assert.equal(cloud.calls.filter(call => call.path.endsWith('/archive')).length, 1);
    } finally { release.resolve(); await pending; }
  });
});

test('start coalescing never reuses an old-revision promise after same-PAT reconnect', async () => {
  const cloud = mockCloud(), entered = deferred(), release = deferred();
  await withApp(cloud, async (origin, app) => {
    await api(origin, '/api/config', { method: 'POST', body: { pat: 'start-revision-scope' } });
    const service = createSessionService({ botService: app.locals.botService,
      memoryStoreService: createMemoryStoreService({ botService: app.locals.botService }),
      ensureDefaultEnvironment: async () => ({ id: 'env_default', name: 'qoder-bot-env' }) });
    let creates = 0;
    const client = {
      getAgent: async () => cloudAgent('agent_demo', { metadata: { qoderbot_memory_store_v1: '{"id":"memstore_bound"}' } }),
      listSessions: async () => ({ data: [], has_more: false }),
      createSession: async () => { creates++; entered.resolve(); await release.promise; return cloudSession('sess_new', 'agent_demo', { environment_id: 'env_default' }); },
    };
    const contextFor = () => {
      const snapshot = app.locals.configStore.snapshot();
      return { ...snapshot, client, isCurrent: () => app.locals.configStore.snapshot().revision === snapshot.revision };
    };
    const pending = service.startSession(contextFor(), 'agent_demo');
    const rejected = assert.rejects(pending, error => error.code === 'CONFIG_CHANGED');
    try {
      await entered.promise;
      await api(origin, '/api/config', { method: 'POST', body: { pat: 'start-revision-scope' } });
      await assert.rejects(service.startSession(contextFor(), 'agent_demo'), error => error.code === 'BOT_BUSY');
      release.resolve(); await rejected;
      assert.equal(creates, 1);
    } finally { release.resolve(); await rejected; service.shutdown(); }
  });
});

test('late PAT-A results never enter PAT-B cache, even with identical cloud IDs', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  cloud.hooks.set('GET /agents', call => cloud.json({ data: [cloudAgent('agent_demo', {
    name: call.headers.get('authorization') === 'Bearer scope-test-a' ? 'qoderbot_from_a' : 'qoderbot_from_b',
  })], next_page: null, has_more: false }));
  await withApp(cloud, async origin => {
    const first = await api(origin, '/api/config', { method: 'POST', body: { pat: 'scope-test-a' } });
    assert.equal(first.status, 200);
    assert.equal((await api(origin, '/api/bots', { revision: first.data.revision })).data.items[0].name, 'from_a');
    const entered = deferred(), release = deferred();
    cloud.hooks.set('GET /agents', async call => {
      if (call.headers.get('authorization') === 'Bearer scope-test-a') { entered.resolve(); await release.promise; }
      return cloud.json({ data: [cloudAgent('agent_demo', {
        name: call.headers.get('authorization') === 'Bearer scope-test-a' ? 'qoderbot_from_a' : 'qoderbot_from_b',
      })], next_page: null, has_more: false });
    });
    const oldRead = api(origin, '/api/bots', { revision: first.data.revision });
    try {
      await entered.promise;
      const second = await api(origin, '/api/config', { method: 'POST', body: { pat: 'scope-test-b' } });
      assert.equal(second.status, 200);
      assert.notEqual(second.data.revision, first.data.revision);
      release.resolve();
      assert.equal((await oldRead).status, 409);
      const fresh = await api(origin, '/api/bots', { revision: second.data.revision });
      assert.equal(fresh.data.items[0].name, 'from_b');
      cloud.hooks.set('GET /agents', () => cloud.error(503));
      const stale = await api(origin, '/api/bots', { revision: second.data.revision });
      assert.equal(stale.status, 200);
      assert.equal(stale.data.items[0].name, 'from_b');
      assert.equal(stale.data.cache.stale, true);
      assert.equal((await api(origin, '/api/bots', { revision: first.data.revision })).status, 409);
    } finally { release.resolve(); await oldRead; }
  });
});
