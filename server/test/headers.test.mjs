import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { api, withApp, mockCloud , textBody } from './helpers.mjs';

test('all JSON endpoints prohibit caching and business responses retain the captured revision', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const checked = async (path, options = {}, expected = 200) => {
      const result = await api(origin, path, options);
      assert.equal(result.status, expected, path);
      assert.equal(result.headers.get('cache-control'), 'no-store', path);
      if (expected !== 204) assert.match(result.headers.get('content-type'), /application\/json/, path);
      if (options.revision) assert.equal(result.headers.get('x-qoderbot-revision'), options.revision, path);
      return result;
    };
    await checked('/api/health');
    await checked('/api/config');
    await checked('/api/config', { method: 'POST', body: { pat: '' } }, 400);
    const configured = await checked('/api/config', { method: 'POST', body: { pat: 'headers-test-pat' } });
    const revision = configured.data.revision;
    await checked('/api/environment/default', { method: 'POST', body: {}, revision });
    await checked('/api/bots', { revision });
    const created = await checked('/api/bots', { method: 'POST', revision, body: {
      name: 'headers', system: 'TEST ONLY headers prompt', avatar: { shape: 'star', color: 'blue' }, operationId: randomUUID(),
    } }, 201);
    await checked(`/api/bots/${created.data.bot.id}`, { revision });
    await checked('/api/bots/agent_demo/session', { revision });
    await checked('/api/bots/agent_demo/session', { method: 'POST', body: {}, revision });
    await checked('/api/sessions/sess_demo/messages', { revision });
    await checked('/api/sessions/sess_demo', { revision });
    await checked('/api/sessions/sess_demo/cancel', { method: 'POST', body: {}, revision });
    await checked('/api/sessions/sess_demo', { revision });
    await checked('/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('headers'), revision }, 202);
    cloud.sessions.find(session => session.id === created.data.session.id).status = 'idle';
    await checked(`/api/bots/${created.data.bot.id}`, { method: 'DELETE', body: {}, revision });
    const disconnected = await checked('/api/config', { method: 'DELETE' }, 204);
    assert.equal(typeof disconnected.headers.get('x-qoderbot-revision'), 'string');
    assert.notEqual(disconnected.headers.get('x-qoderbot-revision'), revision);
    await checked('/api/bots', {}, 401);
  });
});
