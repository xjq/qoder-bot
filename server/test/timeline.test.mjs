import test from 'node:test';
import assert from 'node:assert/strict';
import { api, withApp, withServer, mockCloud, cloudSession, deferred } from './helpers.mjs';
import { createApp } from '../app.mjs';

const connect = async origin => (await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } })).data.revision;
const event = (id, role, text, processedAt) => ({ id, type: role === 'user' ? 'user.message' : 'agent.message', content: [{ type: 'text', text }], processed_at: processedAt });
const day = n => `2026-01-${String(n).padStart(2, '0')}T00:00:00Z`;
const welcomeMeta = (status, messageId) => ({ qoderbot_welcome_v1: JSON.stringify({ status, messageId }) });
const timelinePath = '/api/bots/agent_demo/messages';
const eventsCalls = (cloud, sessionId) => cloud.calls.filter(call => call.method === 'GET' && call.path === `/sessions/${sessionId}/events`);

test('merged snapshot is ascending, dedups real event IDs, filters each session welcome independently and stays cache-first', async () => {
  const cloud = mockCloud();
  cloud.sessions.splice(0, cloud.sessions.length,
    cloudSession('sess_a', 'agent_demo', { created_at: '2026-01-02T00:00:00Z', metadata: welcomeMeta('sent', 'evt_welcome_a') }),
    cloudSession('sess_b', 'agent_demo', { created_at: '2026-01-03T00:00:00Z' }));
  cloud.events.set('sess_a', [
    event('evt_welcome_a', 'user', '引导正文', day(5)),
    event('evt_a1', 'assistant', 'a1', day(6)),
    event('evt_shared', 'user', 'shared', day(8)),
    event('evt_a2', 'assistant', 'a2', day(9)),
    event('evt_a3', 'user', '引导正文', day(10)),
  ]);
  cloud.events.set('sess_b', [
    event('evt_b1', 'user', 'b1', day(4)),
    event('evt_b2', 'assistant', 'b2', day(7)),
    event('evt_shared', 'user', 'shared', day(8)),
  ]);
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const first = await api(origin, timelinePath, { revision });
    assert.equal(first.status, 200);
    assert.deepEqual(Object.keys(first.data).sort(), ['cache', 'items', 'nextPage']);
    assert.deepEqual(first.data.items.map(item => item.id), ['evt_b1', 'evt_a1', 'evt_b2', 'evt_shared', 'evt_a2', 'evt_a3']);
    assert.equal(first.data.items.find(item => item.id === 'evt_shared').sessionId, 'sess_a');
    assert.equal(first.data.items.every(item => item.id !== 'evt_welcome_a'), true);
    assert.equal(first.data.nextPage, null);
    assert.equal(first.data.cache.stale, false);
    const callsAfterFirst = eventsCalls(cloud, 'sess_a').length + eventsCalls(cloud, 'sess_b').length;
    assert.equal(callsAfterFirst, 2);
    const second = await api(origin, timelinePath, { revision });
    assert.deepEqual(second.data.items, first.data.items);
    assert.equal(eventsCalls(cloud, 'sess_a').length + eventsCalls(cloud, 'sess_b').length, callsAfterFirst);
  });
});

test('205-event scale backfills only first pages on entry and continues per-session cursors lazily without moving the live cursor', async () => {
  const cloud = mockCloud();
  cloud.sessions.splice(0, cloud.sessions.length,
    cloudSession('sess_a', 'agent_demo', { created_at: '2026-01-02T00:00:00Z' }),
    cloudSession('sess_b', 'agent_demo', { created_at: '2026-01-03T00:00:00Z' }));
  const many = Array.from({ length: 205 }, (_, i) => event(`evt_a_${String(i).padStart(3, '0')}`, i % 2 ? 'assistant' : 'user', `a${i}`, `2026-01-05T00:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}Z`));
  cloud.events.set('sess_a', many);
  cloud.events.set('sess_b', [event('evt_b1', 'user', 'b1', '2026-01-05T00:01:30Z')]);
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const first = await api(origin, timelinePath, { revision });
    assert.equal(first.status, 200);
    assert.equal(eventsCalls(cloud, 'sess_a').length, 1);
    assert.equal(eventsCalls(cloud, 'sess_b').length, 1);
    assert.equal(first.data.items.length, 101);
    assert.ok(first.data.nextPage);
    const seen = new Set(first.data.items.map(item => item.id));
    let token = first.data.nextPage, pages = 1;
    while (token) {
      const older = await api(origin, `${timelinePath}?page=${encodeURIComponent(token)}`, { revision });
      assert.equal(older.status, 200);
      assert.equal(older.data.latestEventId, undefined);
      for (const item of older.data.items) {
        assert.equal(seen.has(item.id), false);
        seen.add(item.id);
      }
      const times = older.data.items.map(item => Date.parse(item.createdAt));
      assert.deepEqual(times, [...times].sort((a, b) => a - b));
      token = older.data.nextPage;
      pages++;
    }
    assert.equal(pages, 3);
    assert.equal(seen.size, 206);
    assert.equal(eventsCalls(cloud, 'sess_a').length, 3);
    const cache = app.locals.configStore.snapshot().cache;
    assert.equal(cache.listMessages('sess_a').length, 205);
    const live = await api(origin, '/api/sessions/sess_a/messages', { revision });
    assert.equal(live.data.latestEventId, 'evt_a_204');
  });
});

test('null-time messages anchor after the previous known-time message of their session without inventing timestamps', async () => {
  const cloud = mockCloud();
  cloud.sessions.splice(0, cloud.sessions.length,
    cloudSession('sess_a', 'agent_demo', { created_at: '2026-01-02T00:00:00Z' }),
    cloudSession('sess_b', 'agent_demo', { created_at: '2026-01-03T00:00:00Z' }));
  cloud.events.set('sess_a', [event('evt_t1', 'user', 't1', day(5)), event('evt_null', 'assistant', 'null', null), event('evt_t2', 'user', 't2', day(6))]);
  cloud.events.set('sess_b', [event('evt_n1', 'user', 'n1', null), event('evt_n2', 'assistant', 'n2', null)]);
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await api(origin, timelinePath, { revision });
    assert.deepEqual(result.data.items.map(item => item.id), ['evt_n1', 'evt_n2', 'evt_t1', 'evt_null', 'evt_t2']);
    assert.equal(result.data.items.find(item => item.id === 'evt_null').createdAt, null);
  });
});

test('welcome pending/unknown sessions are hidden whole and never backfilled', async () => {
  const cloud = mockCloud();
  cloud.sessions.splice(0, cloud.sessions.length,
    cloudSession('sess_a', 'agent_demo', { created_at: '2026-01-02T00:00:00Z' }),
    cloudSession('sess_pending', 'agent_demo', { created_at: '2026-01-03T00:00:00Z', metadata: welcomeMeta('pending', null) }),
    cloudSession('sess_unknown', 'agent_demo', { created_at: '2026-01-04T00:00:00Z', metadata: welcomeMeta('sending', null) }));
  cloud.events.set('sess_a', [event('evt_a1', 'user', 'a1', day(5))]);
  cloud.events.set('sess_pending', [event('evt_p1', 'user', 'p1', day(6))]);
  cloud.events.set('sess_unknown', [event('evt_u1', 'user', 'u1', day(7))]);
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await api(origin, timelinePath, { revision });
    assert.deepEqual(result.data.items.map(item => item.id), ['evt_a1']);
    assert.equal(eventsCalls(cloud, 'sess_pending').length, 0);
    assert.equal(eventsCalls(cloud, 'sess_unknown').length, 0);
  });
});

test('archived sessions contribute read-only cache snapshots and failed archived backfills never clear the timeline', async () => {
  const cloud = mockCloud();
  cloud.sessions.splice(0, cloud.sessions.length, cloudSession('sess_a', 'agent_demo', { created_at: '2026-01-02T00:00:00Z' }));
  cloud.events.set('sess_a', [event('evt_a1', 'user', 'a1', day(5))]);
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const cache = app.locals.configStore.snapshot().cache;
    cache.upsertSession({ id: 'sess_arch', botId: 'agent_demo', environmentId: 'env_old', status: 'idle', archived: true, createdAt: '2025-12-01T00:00:00Z' });
    cache.upsertMessages('sess_arch', [{ id: 'evt_arch', sessionId: 'sess_arch', role: 'user', text: 'archived history', images: [], createdAt: day(4) }]);
    cache.upsertSession({ id: 'sess_arch_gone', botId: 'agent_demo', environmentId: 'env_old', status: 'unavailable', archived: true, createdAt: '2025-12-02T00:00:00Z' });
    cloud.hooks.set('GET /sessions/sess_arch_gone/events', () => cloud.error(404));
    const result = await api(origin, timelinePath, { revision });
    assert.equal(result.status, 200);
    assert.deepEqual(result.data.items.map(item => item.id), ['evt_arch', 'evt_a1']);
    assert.equal(eventsCalls(cloud, 'sess_arch').length, 0);
    assert.equal(eventsCalls(cloud, 'sess_arch_gone').length, 1);
  });
});

test('transient backfill failure marks stale without deleting history; permission failures propagate; failed older pages keep their cursor', async () => {
  const cloud = mockCloud();
  cloud.sessions.splice(0, cloud.sessions.length,
    cloudSession('sess_a', 'agent_demo', { created_at: '2026-01-02T00:00:00Z' }),
    cloudSession('sess_b', 'agent_demo', { created_at: '2026-01-03T00:00:00Z' }));
  cloud.events.set('sess_a', Array.from({ length: 105 }, (_, i) => event(`evt_a_${String(i).padStart(3, '0')}`, 'user', `a${i}`, `2026-01-05T00:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}Z`)));
  cloud.events.set('sess_b', [event('evt_b1', 'user', 'b1', day(6))]);
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    cloud.hooks.set('GET /sessions/sess_b/events', () => cloud.error(503));
    const partial = await api(origin, timelinePath, { revision });
    assert.equal(partial.status, 200);
    assert.equal(partial.data.cache.stale, true);
    assert.deepEqual(partial.data.items.map(item => item.id), Array.from({ length: 100 }, (_, k) => `evt_a_${String(k + 5).padStart(3, '0')}`));
    assert.equal((await api(origin, '/api/config')).data.sync.status, 'stale');
    cloud.hooks.set('GET /sessions/sess_b/events', () => cloud.error(403));
    assert.equal((await api(origin, timelinePath, { revision })).status, 403);
    cloud.hooks.delete('GET /sessions/sess_b/events');
    const full = await api(origin, timelinePath, { revision });
    assert.equal(full.data.cache.stale, false);
    assert.ok(full.data.nextPage);
    const cache = app.locals.configStore.snapshot().cache;
    const before = cache.listMessages('sess_a').length;
    cloud.hooks.set('GET /sessions/sess_a/events', call => new URL(call.url).searchParams.has('page') ? cloud.error(503) : undefined);
    const failedOlder = await api(origin, `${timelinePath}?page=${encodeURIComponent(full.data.nextPage)}`, { revision });
    assert.equal(failedOlder.status, 200);
    assert.deepEqual(failedOlder.data.items, []);
    assert.equal(failedOlder.data.cache.stale, true);
    assert.equal(failedOlder.data.nextPage, full.data.nextPage);
    assert.equal(cache.listMessages('sess_a').length, before);
  });
});

test('archived bot reports 410, unknown bot 404 and malformed local tokens 400 without cloud writes', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    assert.equal((await api(origin, `${timelinePath}?page=not-a-local-token`, { revision })).status, 400);
    assert.equal((await api(origin, `${timelinePath}?page=tl1.%7Bbroken`, { revision })).status, 400);
    assert.equal((await api(origin, '/api/bots/agent_missing/messages', { revision })).status, 404);
    cloud.agents[0].archived_at = '2026-02-01T00:00:00Z';
    assert.equal((await api(origin, timelinePath, { revision })).status, 410);
    assert.equal(cloud.calls.filter(call => call.method === 'POST').length, 0);
  });
});

test('backfill is sequential and interruptible: aborting during one session never starts the next', async () => {
  const cloud = mockCloud();
  cloud.sessions.splice(0, cloud.sessions.length,
    cloudSession('sess_a', 'agent_demo', { created_at: '2026-01-02T00:00:00Z' }),
    cloudSession('sess_b', 'agent_demo', { created_at: '2026-01-03T00:00:00Z' }));
  cloud.events.set('sess_a', [event('evt_a1', 'user', 'a1', day(5))]);
  cloud.events.set('sess_b', [event('evt_b1', 'user', 'b1', day(6))]);
  const entered = deferred(), release = deferred();
  cloud.hooks.set('GET /sessions/sess_a/events', async () => { entered.resolve(); await release.promise; });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const controller = new AbortController();
    const pending = api(origin, timelinePath, { revision, signal: controller.signal });
    await entered.promise;
    controller.abort();
    await assert.rejects(pending);
    release.resolve();
    assert.equal(eventsCalls(cloud, 'sess_b').length, 0);
  });
});

test('restart restores the same oldest session and merged snapshot from cache without refetching other sessions', async () => {
  const cloud = mockCloud();
  cloud.sessions.splice(0, cloud.sessions.length,
    cloudSession('sess_a', 'agent_demo', { created_at: '2026-01-02T00:00:00Z' }),
    cloudSession('sess_b', 'agent_demo', { created_at: '2026-01-03T00:00:00Z' }));
  cloud.events.set('sess_a', [event('evt_a1', 'user', 'a1', day(5)), event('evt_a2', 'assistant', 'a2', day(7))]);
  cloud.events.set('sess_b', [event('evt_b1', 'user', 'b1', day(6))]);
  await withApp(cloud, async (origin, firstApp, cacheDir) => {
    const first = await connect(origin);
    assert.equal((await api(origin, '/api/bots/agent_demo/session', { revision: first })).data.session.id, 'sess_a');
    const snapshot = await api(origin, timelinePath, { revision: first });
    assert.deepEqual(snapshot.data.items.map(item => item.id), ['evt_a1', 'evt_b1', 'evt_a2']);
    await firstApp.locals.shutdown();
    const secondApp = createApp({ fetchImpl: cloud.fetch, cacheDir });
    await withServer(secondApp, async secondOrigin => {
      const second = await api(secondOrigin, '/api/config');
      assert.equal(second.status, 200);
      assert.equal((await api(secondOrigin, '/api/bots/agent_demo/session', { revision: second.data.revision })).data.session.id, 'sess_a');
      const eventsBefore = cloud.calls.filter(call => call.method === 'GET' && call.path.endsWith('/events')).length;
      const restored = await api(secondOrigin, timelinePath, { revision: second.data.revision });
      assert.deepEqual(restored.data.items, snapshot.data.items);
      assert.equal(cloud.calls.filter(call => call.method === 'GET' && call.path.endsWith('/events')).length, eventsBefore);
    });
  });
});