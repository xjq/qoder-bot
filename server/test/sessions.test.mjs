import test from 'node:test';
import assert from 'node:assert/strict';
import { api, withApp, mockCloud, cloudSession, deferred , textBody } from './helpers.mjs';

const connect = async origin => (await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } })).data.revision;

const damagedMessages = [
  ['missing id', { id: undefined }],
  ['empty id', { id: '' }],
  ['non-string id', { id: 42 }],
  ['missing content', { content: undefined }],
  ['non-array content', { content: 'TEST ONLY malformed body' }],
  ['null block', { content: [null] }],
  ['missing block type', { content: [{ text: 'TEST ONLY private block' }] }],
  ['empty block type', { content: [{ type: '', text: 'TEST ONLY private block' }] }],
  ['non-string block type', { content: [{ type: 7 }] }],
  ['primitive block', { content: [42] }],
  ['array block', { content: [[]] }],
  ['missing text', { content: [{ type: 'text' }] }],
  ['non-string text', { content: [{ type: 'text', text: 42 }] }],
  ['mixed valid and damaged text', { content: [{ type: 'text', text: 'valid fragment' }, { type: 'text', text: { secret: 'TEST ONLY malformed body' } }] }],
];
for (const type of ['user.message', 'agent.message']) {
  for (const [fault, overrides] of damagedMessages) {
    test(`history rejects ${type} with ${fault} without committing its page or cursor`, async () => {
      const cloud = mockCloud();
      cloud.events.set('sess_demo', [{ id: 'evt_old', type: 'user.message', content: [{ type: 'text', text: 'keep old page' }] }]);
      await withApp(cloud, async (origin, app) => {
        const revision = await connect(origin);
        const first = await api(origin, '/api/sessions/sess_demo/messages', { revision });
        assert.equal(first.status, 200);
        assert.equal(first.data.latestEventId, 'evt_old');
        const cache = app.locals.configStore.snapshot().cache;
        const scope = JSON.stringify(['messages', 'sess_demo', null]);
        const previous = cache.readPage(scope), generation = cache.generation;
        cloud.events.set('sess_demo', [
          { id: 'evt_new_valid', type: 'user.message', content: [{ type: 'text', text: 'must not commit partial page' }] },
          { id: 'evt_broken', type, content: [{ type: 'text', text: 'body' }], ...overrides },
        ]);
        const failed = await api(origin, '/api/sessions/sess_demo/messages', { revision });
        assert.equal(failed.status, 502);
        assert.equal(failed.data.error.code, 'CLOUD_ERROR');
        assert.equal(failed.data.error.retryable, false);
        assert.equal(JSON.stringify(failed.data).includes('TEST ONLY'), false);
        assert.deepEqual(cache.readPage(scope), previous);
        assert.equal(cache.generation, generation);
        assert.deepEqual(cache.listMessages('sess_demo').map(message => message.id), ['evt_old']);
        cloud.hooks.set('GET /sessions/sess_demo/events', () => cloud.error(503));
        const fallback = await api(origin, '/api/sessions/sess_demo/messages', { revision });
        assert.equal(fallback.status, 200);
        assert.equal(fallback.data.latestEventId, 'evt_old');
        assert.equal(fallback.data.cache.stale, true);
      });
    });

    test(`accepted send with ${type} containing ${fault} is unknown and never retried`, async () => {
      const cloud = mockCloud();
      cloud.hooks.set('POST /sessions/sess_demo/events', () => cloud.json({ data: [
        { id: 'evt_accepted', type: 'user.message', content: [{ type: 'text', text: 'accepted' }] },
        { id: 'evt_broken', type, content: [{ type: 'text', text: 'body' }], ...overrides },
      ] }));
      await withApp(cloud, async (origin, app) => {
        const revision = await connect(origin);
        const result = await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('accepted'), revision });
        assert.equal(result.status, 502);
        assert.equal(result.data.error.code, 'SEND_OUTCOME_UNKNOWN');
        assert.equal(result.data.error.retryable, false);
        assert.equal(JSON.stringify(result.data).includes('TEST ONLY'), false);
        assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path.endsWith('/events')).length, 1);
        assert.deepEqual(app.locals.configStore.snapshot().cache.listMessages('sess_demo'), []);
      });
    });
  }
}

test('history keeps url-source image messages as placeholders, filters unknown events and advances their complete cursor', async () => {
  const cloud = mockCloud();
  cloud.events.set('sess_demo', [
    { id: 'evt_visible', type: 'user.message', content: [{ type: 'text', text: 'visible' }] },
    { id: 'evt_image', type: 'user.message', content: [{ type: 'image', source: { type: 'url', url: 'https://example.invalid/test.png' } }] },
    { id: 'evt_nontext', type: 'agent.message', content: [{ type: 'thinking', text: 'TEST ONLY private thinking' }] },
    { id: 'evt_empty_content', type: 'agent.message', content: [] },
    { id: 'evt_unknown_latest', type: 'future.event', content: { text: 'TEST ONLY unknown body' } },
  ]);
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const result = await api(origin, '/api/sessions/sess_demo/messages', { revision });
    assert.equal(result.status, 200);
    assert.deepEqual(result.data.items, [
      { id: 'evt_visible', sessionId: 'sess_demo', role: 'user', text: 'visible', images: [], createdAt: null, speaker: null, sender: null },
      { id: 'evt_image', sessionId: 'sess_demo', role: 'user', text: '', images: [{ mediaType: null, sizeBytes: null, data: null }], createdAt: null, speaker: null, sender: null },
    ]);
    assert.equal(result.data.latestEventId, 'evt_unknown_latest');
    assert.equal(JSON.stringify(result.data).includes('TEST ONLY'), false);
    assert.equal(app.locals.configStore.snapshot().cache.readPage(JSON.stringify(['messages', 'sess_demo', null])).latestEventId, 'evt_unknown_latest');
    cloud.events.get('sess_demo').pop();
    assert.equal((await api(origin, '/api/sessions/sess_demo/messages', { revision })).data.latestEventId, 'evt_empty_content');
  });
});

test('damaged send/create success envelopes remain unknown without replay', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    cloud.hooks.set('POST /sessions/sess_demo/events', () => cloud.json({ data: {} }));
    const send = await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('unknown'), revision });
    assert.equal(send.data.error.code, 'SEND_OUTCOME_UNKNOWN');
    assert.equal(send.data.error.retryable, false);
    cloud.sessions.length = 0;
    cloud.hooks.set('POST /sessions', () => cloud.json({ type: 'session' }));
    const start = await api(origin, '/api/bots/agent_demo/session', { method: 'POST', body: {}, revision });
    assert.equal(start.data.error.code, 'CREATE_OUTCOME_UNKNOWN');
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/sessions').length, 1);
  });
});

test('history transient fallback stays scoped and permission failures never use it', async () => {
  const cloud = mockCloud();
  cloud.events.set('sess_demo', [{ id: 'evt_safe', type: 'agent.message', processed_at: null, content: [
    { type: 'thinking', text: 'secret thinking' }, { type: 'text', text: 'visible' }, { type: 'tool', text: 'secret tool' },
  ] }]);
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const fresh = await api(origin, '/api/sessions/sess_demo/messages', { revision });
    assert.deepEqual(fresh.data.items, [{ id: 'evt_safe', sessionId: 'sess_demo', role: 'assistant', text: 'visible', images: [], createdAt: null, speaker: null, sender: null }]);
    cloud.hooks.set('GET /sessions/sess_demo/events', () => cloud.error(503));
    const cached = await api(origin, '/api/sessions/sess_demo/messages', { revision });
    assert.equal(cached.status, 200); assert.equal(cached.data.cache.source, 'cache'); assert.equal(cached.data.cache.stale, true);
    assert.equal((await api(origin, '/api/config')).data.sync.status, 'stale');
    assert.notEqual((await api(origin, '/api/sessions/sess_demo/messages?page=missing', { revision })).status, 200);
    cloud.hooks.set('GET /sessions/sess_demo/events', () => cloud.error(403));
    assert.equal((await api(origin, '/api/sessions/sess_demo/messages', { revision })).status, 403);
  });
});

test('accepted send stays202 with the real event and cache warning after cache failure', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    cloud.hooks.set('POST /sessions/sess_demo/events', () => { app.locals.configStore.snapshot().cache.close(); });
    const result = await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('confirmed'), revision });
    assert.equal(result.status, 202);
    assert.equal(result.data.userMessage.id, 'evt_user_1');
    assert.equal(result.headers.get('x-qoderbot-cache-status'), 'error');
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path.endsWith('/events')).length, 1);
  });
});

test('message body size supports the full20000 Chinese character contract', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('中'.repeat(20000)), revision });
    assert.equal(result.status, 202);
    assert.equal(result.data.userMessage.text.length, 20000);
  });
});

test('Session creation refuses frontend environment overrides', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await api(origin, '/api/bots/agent_demo/session', { method: 'POST', body: { environmentId: 'env_attacker' }, revision });
    assert.equal(result.status, 400);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/sessions').length, 0);
  });
});

test('GET no session does not create; concurrent start requests create one default-env Session', async () => {
  const cloud = mockCloud(); cloud.sessions.length = 0;
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const empty = await api(origin, '/api/bots/agent_demo/session', { revision });
    assert.equal(empty.data.session, null);
    assert.equal(cloud.calls.filter(call => call.path === '/sessions' && call.method === 'POST').length, 0);
    const results = await Promise.all([1, 2].map(() => api(origin, '/api/bots/agent_demo/session', { method: 'POST', body: {}, revision })));
    assert.ok(results.every(result => result.status === 200));
    assert.equal(results[0].data.session.id, results[1].data.session.id);
    const creates = cloud.calls.filter(call => call.path === '/sessions' && call.method === 'POST');
    assert.equal(creates.length, 1);
    assert.deepEqual(creates[0].body, { agent: 'agent_demo', environment_id: 'env_default', metadata: { qoderbot_welcome_v1: '{"status":"pending","messageId":null}', qoderbot_welcome_name: 'demo' },
      resources: [{ type: 'memory_store', memory_store_id: 'memstore_1' }] });
    // C024: concurrent starts create exactly one dedicated memory store for the bot.
    assert.equal(cloud.calls.filter(call => call.path === '/memory_stores' && call.method === 'POST').length, 1);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path.endsWith('/events')).length, 1);
  });
});

test('existing Session preserves its original environment, reuses the oldest available and skips unavailable/archived later pages', async () => {
  const cloud = mockCloud();
  cloud.sessions.splice(0, cloud.sessions.length,
    ...Array.from({ length: 100 }, (_, i) => cloudSession(`sess_dead_${i}`, 'agent_demo', { status: 'terminated', created_at: '2026-03-01T00:00:00Z' })),
    cloudSession(),
    cloudSession('sess_newer', 'agent_demo', { created_at: '2026-04-01T00:00:00Z' }));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await api(origin, '/api/bots/agent_demo/session', { revision });
    assert.equal(result.data.session.id, 'sess_demo');
    assert.equal(result.data.session.environmentId, 'env_old');
    assert.equal(result.data.session.createdAt, '2026-01-02T00:00:00Z');
    const start = await api(origin, '/api/bots/agent_demo/session', { method: 'POST', body: {}, revision });
    assert.equal(start.data.session.id, 'sess_demo');
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/sessions').length, 0);
  });
});

test('205 raw events use desc cloud paging and page-local asc messages with complete-event cursor', async () => {
  const cloud = mockCloud();
  const events = Array.from({ length: 204 }, (_, i) => ({ id: `evt_random_${204 - i}`, type: i % 2 ? 'agent.message' : 'user.message', content: [{ type: 'text', text: `message_${i}` }], processed_at: null }));
  events.push({ id: 'evt_latest_status', type: 'session.status_idle' });
  cloud.events.set('sess_demo', events);
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    let nextPage = null, count = 0, cursor;
    do {
      const result = await api(origin, `/api/sessions/sess_demo/messages${nextPage ? `?page=${encodeURIComponent(nextPage)}` : ''}`, { revision });
      assert.equal(result.status, 200);
      assert.equal(result.data.session.id, 'sess_demo');
      if (!nextPage) { cursor = result.data.latestEventId; assert.equal(cursor, 'evt_latest_status'); }
      else assert.ok(result.data.latestEventId == null || result.data.latestEventId === cursor);
      assert.ok(result.data.items.every(item => item.createdAt === null));
      count += result.data.items.length; nextPage = result.data.nextPage;
    } while (nextPage);
    assert.equal(count, 204);
    const calls = cloud.calls.filter(call => call.path === '/sessions/sess_demo/events');
    assert.equal(calls.length, 3);
    assert.ok(calls.every(call => new URL(call.url).searchParams.get('limit') === '100' && new URL(call.url).searchParams.get('order') === 'desc'));
  });
});

test('concurrent sends use one cloud submission and return its real user message ID', async () => {
  const cloud = mockCloud(); const entered = deferred(), release = deferred();
  cloud.hooks.set('POST /sessions/sess_demo/events', async () => { entered.resolve(); await release.promise; });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const first = api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody(' hello '), revision });
    await entered.promise;
    const second = await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('second'), revision });
    assert.equal(second.status, 409);
    release.resolve();
    const accepted = await first;
    assert.equal(accepted.status, 202);
    assert.equal(accepted.data.userMessage.id, 'evt_user_1');
    assert.equal(accepted.data.userMessage.text, 'hello');
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path.endsWith('/events')).length, 1);
  });
});

test('send outcome loss is not retried and invalid text never triggers cloud POST', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    for (const text of ['', '   ', 'x'.repeat(20001)]) {
      assert.equal((await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody(text), revision })).status, 400);
    }
    cloud.hooks.set('POST /sessions/sess_demo/events', () => { throw new TypeError('TEST ONLY lost response'); });
    const unknown = await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('hello'), revision });
    assert.equal(unknown.status, 502);
    assert.equal(unknown.data.error.code, 'SEND_OUTCOME_UNKNOWN');
    assert.equal(unknown.data.error.retryable, false);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path.endsWith('/events')).length, 1);
  });
});
