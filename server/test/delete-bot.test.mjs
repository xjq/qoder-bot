import test from 'node:test';
import assert from 'node:assert/strict';
import { api, withApp, mockCloud, cloudSession, deferred , textBody } from './helpers.mjs';

const connect = async origin => (await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } })).data.revision;

test('send preflight pending already blocks Bot deletion and session start', async () => {
  const cloud = mockCloud(); const entered = deferred(), release = deferred();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    cloud.hooks.set('GET /sessions/sess_demo', async () => { entered.resolve(); await release.promise; });
    const send = api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('preflight pending'), revision });
    await entered.promise;
    try {
      assert.equal((await api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision })).data.error?.code, 'BOT_BUSY');
      assert.equal((await api(origin, '/api/bots/agent_demo/session', { method: 'POST', body: {}, revision })).status, 409);
      assert.equal(cloud.calls.some(call => call.path.endsWith('/archive')), false);
    } finally { release.resolve(); await send; }
  });
});

test('unconfirmed archive blocks mutations; confirmed archive survives cache failure and stops only its streams', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    cloud.hooks.set('POST /agents/agent_demo/archive', () => { throw new TypeError('TEST ONLY unknown archive'); });
    const unknown = await api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision });
    assert.equal(unknown.data.error.code, 'DELETE_OUTCOME_UNKNOWN');
    assert.equal(unknown.data.error.retryable, false);
    assert.equal((await api(origin, '/api/bots/agent_demo/session', { method: 'POST', body: {}, revision })).status, 409);
    const snapshot = app.locals.configStore.snapshot();
    const context = { ...snapshot, isCurrent: () => true, assertCurrent() {}, cacheWarning() {} };
    let stopped = 0, otherStopped = 0;
    const cleanup = app.locals.botService.registerBotStream(context, 'agent_demo', error => { assert.equal(error.code, 'BOT_ARCHIVED'); stopped++; });
    const otherCleanup = app.locals.botService.registerBotStream(context, 'agent_other', () => { otherStopped++; });
    cloud.hooks.set('POST /agents/agent_demo/archive', () => { snapshot.cache.close(); });
    const archived = await api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision });
    assert.equal(archived.status, 200);
    assert.equal(archived.headers.get('x-qoderbot-cache-status'), 'error');
    assert.equal(stopped, 1); assert.equal(otherStopped, 0);
    cleanup(); otherCleanup();
    const list = await api(origin, '/api/bots', { revision });
    assert.equal(list.data.items.length, 0);
  });
});

test('confirmed archive suppression survives same-PAT reconnect after cache failure and stale unarchived cloud reads', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    cloud.hooks.set('POST /agents/agent_demo/archive', () => { app.locals.configStore.snapshot().cache.close(); });
    const archived = await api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision });
    assert.equal(archived.status, 200);
    assert.equal(archived.headers.get('x-qoderbot-cache-status'), 'error');
    cloud.hooks.delete('POST /agents/agent_demo/archive');
    cloud.agents[0].archived_at = null;
    const newer = await connect(origin);
    assert.notEqual(newer, revision);
    assert.equal((await api(origin, '/api/bots', { revision: newer })).data.items.length, 0);
    assert.equal((await api(origin, '/api/bots/agent_demo', { revision: newer })).data.archived, true);
    assert.equal((await api(origin, '/api/bots/agent_demo/session', { method: 'POST', body: {}, revision: newer })).data.error.code, 'BOT_ARCHIVED');
    assert.equal((await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('cannot revive'), revision: newer })).data.error.code, 'BOT_ARCHIVED');
    assert.equal((await api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision: newer })).status, 200);
    assert.equal(cloud.calls.filter(call => call.path.endsWith('/archive')).length, 1);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path.endsWith('/events')).length, 0);
  });
});

test('idle Bot deletion archives Agent once, preserves history and never cancels/archives Sessions', async () => {
  const cloud = mockCloud();
  cloud.events.set('sess_demo', [{ id: 'evt_existing', type: 'user.message', content: [{ type: 'text', text: 'keep me' }] }]);
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    await api(origin, '/api/sessions/sess_demo/messages', { revision });
    const result = await api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision });
    assert.equal(result.status, 200);
    assert.deepEqual(result.data, { botId: 'agent_demo', archived: true });
    assert.equal((await api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision })).status, 200);
    assert.equal(cloud.calls.filter(call => call.path === '/agents/agent_demo/archive').length, 1);
    assert.equal(cloud.calls.find(call => call.path === '/agents/agent_demo/archive').body, undefined);
    assert.equal(cloud.calls.some(call => /\/sessions\/.+\/(cancel|archive)$/.test(call.path)), false);
    assert.equal(cloud.events.get('sess_demo').length, 1);
    const list = await api(origin, '/api/bots', { revision });
    assert.equal(list.data.items.length, 0);
    const history = await api(origin, '/api/sessions/sess_demo/messages', { revision });
    assert.equal(history.status, 410);
    assert.equal((await api(origin, '/api/bots/agent_demo', { revision })).data.archived, true);
  });
});

test('all Session pages including archived running Sessions must be checked before Agent archive', async () => {
  const cloud = mockCloud();
  cloud.sessions.splice(0, cloud.sessions.length,
    ...Array.from({ length: 100 }, (_, i) => cloudSession(`sess_idle_${i}`)),
    cloudSession('sess_hidden_running', 'agent_demo', { status: 'running', archived_at: '2026-01-01T00:00:00Z' }));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision });
    assert.equal(result.status, 409);
    assert.equal(result.data.error.code, 'BOT_BUSY');
    assert.equal(cloud.calls.some(call => call.path.endsWith('/archive')), false);
    const pages = cloud.calls.filter(call => call.path === '/sessions' && new URL(call.url).searchParams.get('include_archived') === 'true');
    assert.ok(pages.length >= 2);
  });
});

test('unknown raw Session state or session-list failure never assumes Bot is idle', async () => {
  for (const rawStatus of ['rescheduling', 'future_status']) {
    const cloud = mockCloud(); cloud.sessions[0].status = rawStatus;
    await withApp(cloud, async origin => {
      const revision = await connect(origin);
      const result = await api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision });
      assert.equal(result.status, 409);
      assert.equal(cloud.calls.some(call => call.path.endsWith('/archive')), false);
    });
  }
});

test('archive response loss reconciles by exact getAgent, not list absence or blind retry', async () => {
  const cloud = mockCloud();
  cloud.hooks.set('POST /agents/agent_demo/archive', () => {
    cloud.agents[0].archived_at = '2026-02-01T00:00:00Z';
    throw new TypeError('TEST ONLY response lost');
  });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision });
    assert.equal(result.status, 200);
    assert.equal(result.data.archived, true);
    assert.equal(cloud.calls.filter(call => call.path.endsWith('/archive')).length, 1);
  });
});

test('a delayed old Bot list cannot resurrect a newly archived Bot', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const entered = deferred(), release = deferred();
    const snapshot = JSON.parse(JSON.stringify(cloud.agents));
    cloud.hooks.set('GET /agents', async () => { entered.resolve(); await release.promise; return cloud.json({ data: snapshot, next_page: null, has_more: false }); });
    const pending = api(origin, '/api/bots', { revision });
    await entered.promise;
    assert.equal((await api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision })).status, 200);
    release.resolve();
    assert.equal((await pending).data.items.length, 0);
    cloud.hooks.set('GET /agents', () => cloud.error(503));
    const cached = await api(origin, '/api/bots', { revision });
    assert.ok(cached.status !== 200 || cached.data.items.length === 0);
  });
});
