import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { api, withApp, mockCloud } from './helpers.mjs';

const input = () => ({ name: ' abc ', system: 'TEST ONLY: name=abc', avatar: { shape: 'star', color: 'blue' }, operationId: randomUUID() });
const connect = async origin => (await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } })).data.revision;

test('damaged Agent success is an unknown creation outcome, not a retryable read error', async () => {
  const cloud = mockCloud();
  cloud.hooks.set('POST /agents', () => cloud.json({ type: 'agent' }));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await api(origin, '/api/bots', { method: 'POST', body: input(), revision });
    assert.equal(result.data.error.code, 'CREATE_OUTCOME_UNKNOWN');
    assert.equal(result.data.error.retryable, false);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/agents').length, 1);
  });
});

test('cloud-confirmed creation remains201 with cache warning if SQLite fails afterwards', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    cloud.hooks.set('POST /agents', () => { app.locals.configStore.snapshot().cache.close(); });
    const result = await api(origin, '/api/bots', { method: 'POST', body: input(), revision });
    assert.equal(result.status, 201);
    assert.equal(result.data.bot.id, 'agent_2');
    assert.equal(result.headers.get('x-qoderbot-cache-status'), 'error');
    assert.equal(cloud.agents.length, 2);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/agents').length, 1);
  });
});

test('creating Bot uses fixed model, prefixed name, JSON avatar and no Session or files', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const body = input();
    const result = await api(origin, '/api/bots', { method: 'POST', body, revision });
    assert.equal(result.status, 201);
    assert.deepEqual(result.data.bot, { id: 'agent_2', name: 'abc', avatar: { shape: 'star', color: 'blue' }, group: null });
    const call = cloud.calls.find(call => call.path === '/agents' && call.method === 'POST');
    assert.deepEqual(call.body, { name: 'qoderbot_abc', model: { id: 'auto', context_window: 1000000 }, system: body.system, description: '{"shape":"star","color":"blue","group":null}', tools: [] });
    assert.equal(call.headers.get('idempotency-key'), body.operationId);
    assert.equal(cloud.calls.some(call => call.method === 'POST' && call.path === '/sessions'), false);
    assert.equal(cloud.calls.some(call => call.path.startsWith('/files')), false);
    const repeated = await api(origin, '/api/bots', { method: 'POST', body, revision });
    assert.equal(repeated.data.bot.id, result.data.bot.id);
    assert.equal(cloud.agents.length, 2);
  });
});

test('invalid Bot input cannot override tools/model/description or make cloud writes', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    for (const override of [{ model: 'other' }, { tools: ['Bash'] }, { description: 'arbitrary' }, { name: '' }, { system: '' }, { avatar: { shape: '<svg>', color: 'blue' } }, { operationId: 'not-uuid' }]) {
      const result = await api(origin, '/api/bots', { method: 'POST', body: { ...input(), ...override }, revision });
      assert.equal(result.status, 400);
    }
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/agents').length, 0);
  });
});

test('unavailable auto or unsupported 1M context is explicit instead of silently downgraded', async () => {
  for (const [models, code] of [
    [[{ id: 'other', is_enabled: true, max_input_tokens: 1000000, available_context_windows: [1000000] }], 'MODEL_UNAVAILABLE'],
    [[{ id: 'auto', is_enabled: true, max_input_tokens: 200000, available_context_windows: [200000] }], 'CONTEXT_WINDOW_UNSUPPORTED'],
  ]) {
    const cloud = mockCloud(); cloud.models.splice(0, cloud.models.length, ...models);
    await withApp(cloud, async origin => {
      const revision = await connect(origin);
      const result = await api(origin, '/api/bots', { method: 'POST', body: input(), revision });
      assert.equal(result.status, 409);
      assert.equal(result.data.error.code, code);
      assert.equal(cloud.calls.some(call => call.method === 'POST' && call.path === '/agents'), false);
    });
  }
});

test('lost Agent creation response is unknown and never automatically resent', async () => {
  const cloud = mockCloud();
  cloud.hooks.set('POST /agents', () => { throw new TypeError('TEST ONLY unknown outcome'); });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await api(origin, '/api/bots', { method: 'POST', body: input(), revision });
    assert.equal(result.status, 502);
    assert.equal(result.data.error.code, 'CREATE_OUTCOME_UNKNOWN');
    assert.equal(result.data.error.retryable, false);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/agents').length, 1);
  });
});

test('temporary list failure returns explicit cache but 403 never bypasses permissions', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const fresh = await api(origin, '/api/bots', { revision });
    assert.equal(fresh.data.cache.source, 'cloud');
    cloud.hooks.set('GET /agents', () => cloud.error(503));
    const cached = await api(origin, '/api/bots', { revision });
    assert.equal(cached.status, 200);
    assert.deepEqual(cached.data.items, fresh.data.items);
    assert.equal(cached.data.cache.stale, true);
    assert.equal(cached.data.cache.source, 'cache');
    cloud.hooks.set('GET /agents', () => cloud.error(403));
    assert.equal((await api(origin, '/api/bots', { revision })).status, 403);
  });
});
