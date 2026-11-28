import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../app.mjs';
import { api, withApp, withServer, mockCloud } from './helpers.mjs';

const configure = origin => api(origin, '/api/config', { method: 'POST', body: { pat: 'restart-test-pat' } });

test('a new backend instance automatically revalidates saved PAT and restores the same cloud Session/history', async () => {
  const cloud = mockCloud();
  cloud.events.set('sess_demo', [
    { id: 'evt_before_restart_user', type: 'user.message', content: [{ type: 'text', text: 'restart question' }] },
    { id: 'evt_before_restart_reply', type: 'agent.message', content: [{ type: 'text', text: 'restart reply' }] },
  ]);
  await withApp(cloud, async (origin, firstApp, cacheDir) => {
    const first = await configure(origin);
    assert.equal(first.status, 200);
    const history = await api(origin, '/api/sessions/sess_demo/messages', { revision: first.data.revision });
    assert.equal(history.data.items.length, 2);
    await firstApp.locals.shutdown();
    const secondApp = createApp({ fetchImpl: cloud.fetch, cacheDir });
    await withServer(secondApp, async secondOrigin => {
      const second = await api(secondOrigin, '/api/config');
      assert.equal(second.data.configured, true);
      assert.equal((await api(secondOrigin, '/api/sessions/sess_demo/messages', { revision: first.data.revision })).status, 409);
      assert.equal(second.status, 200);
      assert.notEqual(second.data.revision, first.data.revision);
      const restored = await api(secondOrigin, '/api/bots/agent_demo/session', { revision: second.data.revision });
      assert.equal(restored.data.session.id, 'sess_demo');
      assert.equal(restored.data.session.environmentId, 'env_old');
      const recovered = await api(secondOrigin, '/api/sessions/sess_demo/messages', { revision: second.data.revision });
      assert.deepEqual(recovered.data.items.map(item => item.id), ['evt_before_restart_user', 'evt_before_restart_reply']);
      cloud.hooks.set('GET /sessions/sess_demo/events', () => cloud.error(503));
      const offline = await api(secondOrigin, '/api/sessions/sess_demo/messages', { revision: second.data.revision });
      assert.equal(offline.status, 200);
      assert.equal(offline.data.cache.stale, true);
      assert.deepEqual(offline.data.items, recovered.data.items);
      assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/sessions').length, 0);
    });
  });
});
