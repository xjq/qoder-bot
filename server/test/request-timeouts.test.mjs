import test from 'node:test';
import assert from 'node:assert/strict';
import { api, withApp, mockCloud } from './helpers.mjs';

test('configuration keeps30second JSON request deadlines inside its120second overall sync budget', { timeout: 10000 }, async t => {
  const cloud = mockCloud();
  let entered, upstreamSignal;
  const started = new Promise(resolve => { entered = resolve; });
  cloud.hooks.set('GET /agents', call => {
    upstreamSignal = call.signal;
    entered();
    return new Promise(() => {});
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await withApp(cloud, async origin => {
    const result = api(origin, '/api/config', { method: 'POST', body: { pat: 'timeout-test-pat' } }).catch(error => ({ error }));
    await started;
    t.mock.timers.tick(30000);
    assert.equal(upstreamSignal.aborted, true);
    const response = await result;
    assert.equal(response.status, 504);
    assert.equal(response.data.error.code, 'CLOUD_TIMEOUT');
    assert.equal(cloud.calls.length, 1);
    assert.equal((await api(origin, '/api/config')).data.configured, false);
  });
});
