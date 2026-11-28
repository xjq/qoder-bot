import test from 'node:test';
import assert from 'node:assert/strict';
import { api, withApp, mockCloud, deferred } from './helpers.mjs';

const connect = async origin => (await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } })).data.revision;

test('cancel preflight pending blocks deletion before the cancel POST is submitted', async () => {
  const cloud = mockCloud(); const entered = deferred(), release = deferred();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    cloud.hooks.set('GET /sessions/sess_demo', async () => { entered.resolve(); await release.promise; });
    const cancel = api(origin, '/api/sessions/sess_demo/cancel', { method: 'POST', body: {}, revision });
    await entered.promise;
    try {
      assert.equal((await api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision })).data.error?.code, 'BOT_BUSY');
      assert.equal((await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', body: { text: 'blocked' }, revision })).status, 409);
    } finally { release.resolve(); await cancel; }
  });
});

test('idle GET begun before cancel acknowledgement cannot release the cancellation guard', async () => {
  const cloud = mockCloud();
  const getEntered = deferred(), getRelease = deferred(), cancelEntered = deferred(), cancelRelease = deferred();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const oldSession = structuredClone(cloud.sessions[0]);
    let delayed = true;
    cloud.hooks.set('GET /sessions/sess_demo', async () => {
      if (delayed) { delayed = false; getEntered.resolve(); await getRelease.promise; return cloud.json(oldSession); }
    });
    const oldGet = api(origin, '/api/sessions/sess_demo', { revision });
    await getEntered.promise;
    cloud.hooks.set('POST /sessions/sess_demo/cancel', async () => { cancelEntered.resolve(); await cancelRelease.promise; });
    const cancel = api(origin, '/api/sessions/sess_demo/cancel', { method: 'POST', body: {}, revision });
    await cancelEntered.promise;
    try {
      cancelRelease.resolve(); assert.equal((await cancel).status, 200);
      getRelease.resolve(); await oldGet;
      const blocked = await api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision });
      assert.equal(blocked.data.error.code, 'BOT_BUSY');
      await api(origin, '/api/sessions/sess_demo', { revision });
      assert.equal((await api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision })).status, 200);
    } finally { getRelease.resolve(); cancelRelease.resolve(); }
  });
});

test('cancel cannot overtake an unaccepted send', async () => {
  const cloud = mockCloud(); const entered = deferred(), release = deferred();
  cloud.hooks.set('POST /sessions/sess_demo/events', async () => { entered.resolve(); await release.promise; });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const sending = api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', body: { text: 'pending' }, revision });
    await entered.promise;
    try {
      const cancel = await api(origin, '/api/sessions/sess_demo/cancel', { method: 'POST', body: {}, revision });
      assert.equal(cancel.status, 409);
      assert.equal(cloud.calls.some(call => call.path.endsWith('/cancel')), false);
      assert.equal((await api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision })).data.error.code, 'BOT_BUSY');
    } finally { release.resolve(); await sending; }
  });
});

test('cancel returns cloud200/202 acknowledgement and resumes same Session only after fresh idle check', async () => {
  for (const [status, expected] of [['idle', 200], ['running', 202], ['rescheduling', 202]]) {
    const cloud = mockCloud(); cloud.sessions[0].status = status;
    await withApp(cloud, async origin => {
      const revision = await connect(origin);
      const result = await api(origin, '/api/sessions/sess_demo/cancel', { method: 'POST', body: {}, revision });
      assert.equal(result.status, expected);
      assert.deepEqual(result.data, { sessionId: 'sess_demo', status: 'canceling' });
      const call = cloud.calls.find(call => call.path.endsWith('/cancel'));
      assert.equal(call.body, undefined);
      const fresh = await api(origin, '/api/sessions/sess_demo', { revision });
      assert.equal(fresh.data.session.id, 'sess_demo');
      assert.equal(fresh.data.session.status, 'idle');
      assert.equal((await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', body: { text: 'continue' }, revision })).status, 202);
      assert.equal(cloud.calls.some(call => call.path.endsWith('/archive')), false);
    });
  }
});

test('duplicate cancellation is merged and pending cancel blocks sending and deleting', async () => {
  const cloud = mockCloud(); cloud.sessions[0].status = 'running';
  const entered = deferred(), release = deferred();
  cloud.hooks.set('POST /sessions/sess_demo/cancel', async () => { entered.resolve(); await release.promise; });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const first = api(origin, '/api/sessions/sess_demo/cancel', { method: 'POST', body: {}, revision });
    await entered.promise;
    const second = api(origin, '/api/sessions/sess_demo/cancel', { method: 'POST', body: {}, revision });
    const send = await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', body: { text: 'blocked' }, revision });
    assert.equal(send.status, 409);
    const remove = await api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision });
    assert.equal(remove.data.error.code, 'BOT_BUSY');
    release.resolve();
    assert.equal((await first).status, 202);
    assert.equal((await second).status, 202);
    assert.equal(cloud.calls.filter(call => call.path.endsWith('/cancel')).length, 1);
  });
});

test('repeated unknown cancel preserves its guard even when a new preflight would fail503', async () => {
  const cloud = mockCloud(); cloud.sessions[0].status = 'running';
  cloud.hooks.set('POST /sessions/sess_demo/cancel', () => { throw new TypeError('TEST ONLY lost cancel response'); });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const first = await api(origin, '/api/sessions/sess_demo/cancel', { method: 'POST', body: {}, revision });
    assert.equal(first.data.error.code, 'CANCEL_OUTCOME_UNKNOWN');
    cloud.hooks.set('GET /sessions/sess_demo', () => cloud.error(503));
    const repeat = await api(origin, '/api/sessions/sess_demo/cancel', { method: 'POST', body: {}, revision });
    cloud.hooks.delete('GET /sessions/sess_demo');
    cloud.sessions[0].status = 'idle';
    assert.equal((await api(origin, '/api/sessions/sess_demo', { revision })).data.session.status, 'idle');
    const blocked = await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', body: { text: 'still blocked' }, revision });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.data.error.code, 'SESSION_BUSY');
    assert.equal(repeat.data.error.code, 'CANCEL_OUTCOME_UNKNOWN');
    assert.equal(repeat.data.error.retryable, false);
    assert.equal((await api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision })).data.error.code, 'BOT_BUSY');
    assert.equal(cloud.calls.filter(call => call.path.endsWith('/cancel')).length, 1);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path.endsWith('/events')).length, 0);
  });
});

test('repeated acknowledged cancel reuses the ACK and awaits a fresh idle GET without another POST', async () => {
  const cloud = mockCloud(); cloud.sessions[0].status = 'running';
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const first = await api(origin, '/api/sessions/sess_demo/cancel', { method: 'POST', body: {}, revision });
    assert.equal(first.status, 202);
    const repeat = await api(origin, '/api/sessions/sess_demo/cancel', { method: 'POST', body: {}, revision });
    assert.equal(cloud.calls.filter(call => call.path.endsWith('/cancel')).length, 1);
    assert.equal(repeat.status, 202);
    assert.deepEqual(repeat.data, { sessionId: 'sess_demo', status: 'canceling' });
    assert.equal((await api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision })).data.error.code, 'BOT_BUSY');
    assert.equal((await api(origin, '/api/sessions/sess_demo', { revision })).data.session.status, 'idle');
    assert.equal((await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', body: { text: 'confirmed stop' }, revision })).status, 202);
    assert.equal(cloud.calls.filter(call => call.path.endsWith('/cancel')).length, 1);
  });
});

test('unknown cancel is never resent and cannot be confirmed using stale/instant idle alone', async () => {
  const cloud = mockCloud(); cloud.sessions[0].status = 'running';
  cloud.hooks.set('POST /sessions/sess_demo/cancel', () => { throw new TypeError('TEST ONLY lost cancel response'); });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const unknown = await api(origin, '/api/sessions/sess_demo/cancel', { method: 'POST', body: {}, revision });
    assert.equal(unknown.data.error.code, 'CANCEL_OUTCOME_UNKNOWN');
    assert.equal(unknown.data.error.retryable, false);
    cloud.sessions[0].status = 'idle';
    await api(origin, '/api/sessions/sess_demo', { revision });
    const blocked = await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', body: { text: 'must not race old cancel' }, revision });
    assert.equal(blocked.status, 409);
    assert.equal(cloud.calls.filter(call => call.path.endsWith('/cancel')).length, 1);
  });
});
