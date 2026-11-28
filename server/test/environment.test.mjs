import test from 'node:test';
import assert from 'node:assert/strict';
import { api, withApp, mockCloud } from './helpers.mjs';

test('exported ensure merges same-PAT contexts with separately captured clients', async () => {
  const cloud = mockCloud(); cloud.environments.length = 0;
  const { createQcaClient } = await import('../qca-client.mjs');
  const { ensureDefaultEnvironment } = await import('../environment-service.mjs');
  const contexts = [1, 2].map(() => ({ pat: 'direct-test-pat', isCurrent: () => true,
    client: createQcaClient({ fetchImpl: cloud.fetch, pat: 'direct-test-pat' }) }));
  const environments = await Promise.all(contexts.map(context => ensureDefaultEnvironment(context)));
  assert.equal(environments[0].id, environments[1].id);
  assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/environments').length, 1);
});

test('current business401 during environment reconciliation disconnects the active PAT', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connected(origin);
    cloud.environments.length = 0;
    cloud.hooks.set('POST /environments', () => {
      cloud.hooks.set('GET /environments', () => cloud.error(401));
      throw new TypeError('TEST ONLY response lost');
    });
    const result = await api(origin, '/api/environment/default', { method: 'POST', body: {}, revision });
    assert.equal(result.status, 401);
    assert.equal((await api(origin, '/api/config')).data.configured, false);
  });
});

test('duplicate cloud environments reuse the earliest creation and unresolved creation is not replayed', async () => {
  const cloud = mockCloud();
  cloud.environments.unshift({ ...cloud.environments[0], id: 'env_later', created_at: '2026-02-01T00:00:00Z' });
  await withApp(cloud, async origin => {
    const revision = await connected(origin);
    assert.equal((await api(origin, '/api/environment/default', { method: 'POST', body: {}, revision })).data.environment.id, 'env_default');
    cloud.environments.length = 0;
    cloud.hooks.set('POST /environments', () => { throw new TypeError('TEST ONLY lost creation'); });
    const result = await api(origin, '/api/environment/default', { method: 'POST', body: {}, revision });
    assert.equal(result.data.error.code, 'ENVIRONMENT_CREATE_UNKNOWN');
    assert.equal(result.data.error.retryable, false);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/environments').length, 1);
  });
});

async function connected(origin) {
  const result = await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } });
  assert.equal(result.status, 200);
  return result.data.revision;
}

test('default environment is created once after validation and reused on subsequent checks', async () => {
  const cloud = mockCloud();
  cloud.environments.length = 0;
  await withApp(cloud, async origin => {
    const revision = await connected(origin);
    const results = await Promise.all([1, 2].map(() => api(origin, '/api/environment/default', { method: 'POST', body: {}, revision })));
    assert.ok(results.every(result => result.status === 200));
    const creates = cloud.calls.filter(call => call.method === 'POST' && call.path === '/environments');
    assert.equal(creates.length, 1);
    assert.deepEqual(creates[0].body, { name: 'qoder-bot-env', config: { type: 'cloud' } });
    assert.equal(results[0].data.environment.id, creates.length ? cloud.environments[0].id : null);
  });
});

test('environment lookup examines later pages instead of creating on first-page miss', async () => {
  const cloud = mockCloud();
  const existing = cloud.environments[0];
  cloud.environments.splice(0, 1, ...Array.from({ length: 100 }, (_, i) => ({ ...existing, id: `env_other_${i}`, name: `other_${i}` })), existing);
  await withApp(cloud, async origin => {
    const revision = await connected(origin);
    const result = await api(origin, '/api/environment/default', { method: 'POST', body: {}, revision });
    assert.equal(result.data.environment.id, 'env_default');
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/environments').length, 0);
  });
});

test('incompatible named environment fails without fallback creation or PAT activation', async () => {
  const cloud = mockCloud();
  cloud.environments[0].config = { type: 'self_hosted' };
  await withApp(cloud, async origin => {
    const result = await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } });
    assert.equal(result.status, 409);
    assert.equal(result.data.error.code, 'DEFAULT_ENVIRONMENT_UNAVAILABLE');
    assert.equal((await api(origin, '/api/config')).data.configured, false);
    assert.equal(cloud.calls.some(call => call.method === 'POST' && call.path === '/environments'), false);
  });
});

test('lost creation response rechecks exact environment name without blindly recreating', async () => {
  const cloud = mockCloud();
  cloud.environments.length = 0;
  cloud.hooks.set('POST /environments', () => {
    cloud.environments.push({ id: 'env_created', name: 'qoder-bot-env', config: { type: 'cloud' }, archived_at: null, created_at: '2026-01-01T00:00:00Z' });
    throw new TypeError('response lost TEST ONLY');
  });
  await withApp(cloud, async origin => {
    assert.equal((await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } })).status, 200);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/environments').length, 1);
  });
});
