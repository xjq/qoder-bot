import test from 'node:test';
import assert from 'node:assert/strict';
import { api, withApp, mockCloud, deferred , textBody } from './helpers.mjs';

for (const operation of ['cancel', 'archive']) {
  test(`same-PAT reconfiguration cannot bypass an unresolved in-flight ${operation}`, { timeout: 10000 }, async () => {
    const cloud = mockCloud();
    if (operation === 'cancel') cloud.sessions[0].status = 'running';
    const entered = deferred(), release = deferred();
    const upstreamPath = operation === 'cancel' ? '/sessions/sess_demo/cancel' : '/agents/agent_demo/archive';
    cloud.hooks.set(`POST ${upstreamPath}`, async () => { entered.resolve(); await release.promise; });
    await withApp(cloud, async origin => {
      const connected = await api(origin, '/api/config', { method: 'POST', body: { pat: 'inflight-test-pat' } });
      assert.equal(connected.status, 200);
      const localPath = operation === 'cancel' ? '/api/sessions/sess_demo/cancel' : '/api/bots/agent_demo';
      const pending = api(origin, localPath, { method: operation === 'cancel' ? 'POST' : 'DELETE', body: {}, revision: connected.data.revision }).catch(error => ({ error }));
      try {
        await entered.promise;
        const reconnected = await api(origin, '/api/config', { method: 'POST', body: { pat: 'inflight-test-pat' } });
        assert.equal(reconnected.status, 200);
        cloud.sessions[0].status = 'idle';
        const send = await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('must not race old control'), revision: reconnected.data.revision });
        assert.equal(send.status, 409);
        assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/sessions/sess_demo/events').length, 0);
        assert.equal(cloud.calls.filter(call => call.path === upstreamPath).length, 1);
      } finally { release.resolve(); await pending; }
    });
  });
}
