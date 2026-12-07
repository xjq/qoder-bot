import test from 'node:test';
import assert from 'node:assert/strict';
import { api, withApp, mockCloud, cloudSession } from './helpers.mjs';

const connect = async origin => (await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } })).data.revision;

// Cloud pages whose order deliberately disagrees with created_at, including archived and
// terminated objects on later pages. The service must paginate fully and judge by time only.
const shuffledPages = sessions => {
  const pages = [sessions.slice(0, 2), sessions.slice(2)];
  return call => {
    const token = new URL(call.url).searchParams.get('page');
    const index = token === null ? 0 : token === 'opaque-page-2' ? 1 : -1;
    if (index < 0) return undefined;
    const data = pages[index];
    return Response.json({ data, has_more: index === 0, next_page: index === 0 ? 'opaque-page-2' : null });
  };
};

test('connection picks the oldest available session by created_at across shuffled pages, not by ID or page order', async () => {
  const cloud = mockCloud();
  cloud.sessions.splice(0, cloud.sessions.length,
    cloudSession('sess_z_new', 'agent_demo', { created_at: '2026-03-03T00:00:00Z' }),
    cloudSession('sess_a_dead', 'agent_demo', { status: 'terminated', created_at: '2026-01-01T00:00:00Z' }),
    cloudSession('sess_m_oldest', 'agent_demo', { created_at: '2026-01-02T00:00:00Z' }),
    cloudSession('sess_a_archived', 'agent_demo', { archived_at: '2026-02-01T00:00:00Z', created_at: '2025-12-01T00:00:00Z' }));
  cloud.hooks.set('GET /sessions', shuffledPages(cloud.sessions));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await api(origin, '/api/bots/agent_demo/session', { revision });
    assert.equal(result.status, 200);
    assert.equal(result.data.session.id, 'sess_m_oldest');
    assert.equal(result.data.session.createdAt, '2026-01-02T00:00:00Z');
    const listCalls = cloud.calls.filter(call => call.path === '/sessions' && call.method === 'GET');
    assert.ok(listCalls.some(call => new URL(call.url).searchParams.get('page') === 'opaque-page-2'));
    const start = await api(origin, '/api/bots/agent_demo/session', { method: 'POST', body: {}, revision });
    assert.equal(start.data.session.id, 'sess_m_oldest');
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/sessions').length, 0);
  });
});

test('unavailable oldest falls through to the next oldest; running and rescheduling stay available', async () => {
  const cloud = mockCloud();
  cloud.sessions.splice(0, cloud.sessions.length,
    cloudSession('sess_oldest_dead', 'agent_demo', { status: 'terminated', created_at: '2026-01-01T00:00:00Z' }),
    cloudSession('sess_oldest_archived', 'agent_demo', { archived_at: '2026-02-01T00:00:00Z', created_at: '2026-01-01T00:00:00Z' }),
    cloudSession('sess_running', 'agent_demo', { status: 'running', created_at: '2026-01-02T00:00:00Z' }),
    cloudSession('sess_rescheduling', 'agent_demo', { status: 'rescheduling', created_at: '2026-01-03T00:00:00Z' }),
    cloudSession('sess_idle_new', 'agent_demo', { created_at: '2026-01-04T00:00:00Z' }));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await api(origin, '/api/bots/agent_demo/session', { revision });
    assert.equal(result.data.session.id, 'sess_running');
    assert.equal(result.data.session.status, 'running');
  });
});

test('equal created_at resolves to the later desc position; null created_at sorts after every known time', async () => {
  const cloud = mockCloud();
  cloud.sessions.splice(0, cloud.sessions.length,
    cloudSession('sess_tie_first', 'agent_demo', { created_at: '2026-01-02T00:00:00Z' }),
    cloudSession('sess_null_time', 'agent_demo', { created_at: null }),
    cloudSession('sess_tie_second', 'agent_demo', { created_at: '2026-01-02T00:00:00Z' }));
  cloud.hooks.set('GET /sessions', shuffledPages(cloud.sessions));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    assert.equal((await api(origin, '/api/bots/agent_demo/session', { revision })).data.session.id, 'sess_tie_second');
    cloud.sessions.splice(0, cloud.sessions.length,
      cloudSession('sess_null_a', 'agent_demo', { created_at: null }),
      cloudSession('sess_null_b', 'agent_demo', { created_at: 'not-a-date' }));
    cloud.hooks.set('GET /sessions', call => Response.json({ data: cloud.sessions, has_more: false, next_page: null }));
    const second = await api(origin, '/api/bots/agent_demo/session', { revision });
    assert.equal(second.data.session.id, 'sess_null_b');
    assert.equal(second.data.session.createdAt, null);
  });
});

test('all sessions unavailable keeps GET side-effect free and explicit start creates exactly one session', async () => {
  const cloud = mockCloud();
  cloud.sessions.splice(0, cloud.sessions.length,
    cloudSession('sess_dead_a', 'agent_demo', { status: 'terminated', created_at: '2026-01-01T00:00:00Z' }),
    cloudSession('sess_dead_b', 'agent_demo', { archived_at: '2026-02-01T00:00:00Z', created_at: '2026-01-02T00:00:00Z' }));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const empty = await api(origin, '/api/bots/agent_demo/session', { revision });
    assert.equal(empty.status, 200);
    assert.equal(empty.data.session, null);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/sessions').length, 0);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path.endsWith('/events')).length, 0);
    const start = await api(origin, '/api/bots/agent_demo/session', { method: 'POST', body: {}, revision });
    assert.equal(start.status, 200);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/sessions').length, 1);
  });
});

test('a failed later page is not treated as "no session" and never falls back for permission errors', async () => {
  const cloud = mockCloud();
  cloud.sessions.splice(0, cloud.sessions.length,
    ...Array.from({ length: 100 }, (_, i) => cloudSession(`sess_new_${i}`, 'agent_demo', { created_at: '2026-03-01T00:00:00Z' })),
    cloudSession('sess_oldest', 'agent_demo', { created_at: '2026-01-01T00:00:00Z' }));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    cloud.hooks.set('GET /sessions', call => new URL(call.url).searchParams.has('page') ? cloud.error(503) : undefined);
    const failed = await api(origin, '/api/bots/agent_demo/session', { revision });
    assert.equal(failed.status, 502);
    assert.notEqual(failed.data.session, null);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/sessions').length, 0);
    cloud.hooks.set('GET /sessions', call => new URL(call.url).searchParams.has('page') ? cloud.error(403) : undefined);
    assert.equal((await api(origin, '/api/bots/agent_demo/session', { revision })).status, 403);
  });
});