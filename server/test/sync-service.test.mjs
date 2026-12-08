import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mockCloud, cloudAgent, cloudSession } from './helpers.mjs';

async function withCache(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'qoderbot-sync-test-'));
  let cache;
  try {
    const { openPatCache } = await import('../cache-store.mjs');
    cache = openPatCache({ cacheDir: dir, pat: 'sync-test-pat' });
    return await fn(cache);
  } finally { cache?.close(); await rm(dir, { recursive: true, force: true }); }
}

async function sync(cloud, cache, isCurrent = () => true) {
  const { createQcaClient } = await import('../qca-client.mjs');
  const { syncMetadata } = await import('../sync-service.mjs');
  return syncMetadata(createQcaClient({ fetchImpl: cloud.fetch, pat: 'sync-test-pat' }), cache, { isCurrent });
}

test('metadata sync gathers every Agent page before commit and never downloads message history', async () => {
  const cloud = mockCloud();
  cloud.agents.splice(0, cloud.agents.length, ...Array.from({ length: 101 }, (_, i) => cloudAgent(`agent_${i}`)));
  await withCache(async cache => {
    const result = await sync(cloud, cache);
    assert.equal(result.status, 'ready');
    assert.equal(cache.listBots().length, 101);
    assert.equal(cloud.calls.filter(call => call.path === '/agents').length, 2);
    assert.equal(cloud.calls.some(call => call.path.endsWith('/events')), false);
  });
});

test('later pagination failure does not delete or partially replace committed metadata', async () => {
  const cloud = mockCloud();
  await withCache(async cache => {
    cache.applyMetadata([{ id: 'agent_old', name: 'old', avatar: { shape: 'star', color: 'blue' } }], [], '2026-01-01T00:00:00Z');
    cloud.agents.splice(0, cloud.agents.length, ...Array.from({ length: 101 }, (_, i) => cloudAgent(`agent_${i}`)));
    cloud.hooks.set('GET /agents', call => new URL(call.url).searchParams.has('page') ? cloud.error(503) : undefined);
    await assert.rejects(sync(cloud, cache));
    assert.deepEqual(cache.listBots().map(item => item.id), ['agent_old']);
  });
});

test('obsolete candidate cannot commit metadata into a cache after configuration changed', async () => {
  const cloud = mockCloud();
  await withCache(async cache => {
    await assert.rejects(sync(cloud, cache, () => false), error => error.code === 'CONFIG_CHANGED');
    assert.equal(cache.listBots().length, 0);
  });
});

test('metadata sync hides non-managed agents and never fetches their sessions', async () => {
  const cloud = mockCloud();
  cloud.agents.splice(0, cloud.agents.length,
    cloudAgent('agent_managed', { name: 'qoderbot_助手' }),
    cloudAgent('agent_plain', { name: '外来助手' }),
    cloudAgent('agent_infix', { name: 'abc_qoderbot_def' }));
  cloud.sessions.splice(0, cloud.sessions.length,
    cloudSession('sess_managed', 'agent_managed'), cloudSession('sess_plain', 'agent_plain'));
  await withCache(async cache => {
    const result = await sync(cloud, cache);
    assert.equal(result.status, 'ready');
    assert.deepEqual(cache.listBots().map(bot => bot.id), ['agent_managed']);
    assert.deepEqual(cache.listSessions('agent_managed').map(session => session.id), ['sess_managed']);
    assert.equal(cloud.calls.some(call => call.path === '/sessions'
      && new URL(call.url).searchParams.get('agent_id') === 'agent_plain'), false);
    assert.equal(cloud.calls.some(call => call.path === '/sessions'
      && new URL(call.url).searchParams.get('agent_id') === 'agent_infix'), false);
  });
});

test('metadata sync still fails closed on malformed agents', async () => {
  const cloud = mockCloud();
  cloud.agents.push(cloudAgent('agent_bad', { name: 123 }));
  await withCache(async cache => {
    await assert.rejects(sync(cloud, cache), error => error.code === 'CLOUD_ERROR');
    assert.equal(cache.listBots().length, 0);
  });
});

test('normalizeSession projects cloud created_at without inventing times', async () => {
  const { normalizeSession } = await import('../sync-service.mjs');
  const base = cloudSession();
  assert.equal(normalizeSession(base).createdAt, '2026-01-02T00:00:00Z');
  assert.equal(normalizeSession({ ...base, created_at: '2026-02-03T04:05:06.789Z' }).createdAt, '2026-02-03T04:05:06.789Z');
  for (const created_at of [undefined, null, 42, '', 'not-a-date', {}]) {
    assert.equal(normalizeSession({ ...base, created_at }).createdAt, null);
  }
});

test('metadata sync caches session createdAt for oldest-first selection', async () => {
  const cloud = mockCloud();
  cloud.sessions.splice(0, cloud.sessions.length,
    cloudSession('sess_old', 'agent_demo', { created_at: '2026-01-01T00:00:00Z' }),
    cloudSession('sess_new', 'agent_demo', { created_at: '2026-02-01T00:00:00Z' }));
  await withCache(async cache => {
    await sync(cloud, cache);
    const sessions = cache.listSessions('agent_demo');
    assert.deepEqual(sessions.map(session => [session.id, session.createdAt]),
      [['sess_new', '2026-02-01T00:00:00Z'], ['sess_old', '2026-01-01T00:00:00Z']]);
  });
});
