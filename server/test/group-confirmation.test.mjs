import test from 'node:test';
import assert from 'node:assert/strict';
import { api, withApp, mockCloud, deferred } from './helpers.mjs';

const group = { id: '11111111-1111-4111-8111-111111111111', name: '工作' };
const check = (origin, revision, group) => api(origin, '/api/bots/agent_demo/group/check', { method: 'POST', revision, body: { group } });
const connect = async origin => (await api(origin, '/api/config', { method: 'POST', body: { pat: 'confirmation-test-only' } })).data.revision;

for (const invalid of ['bad', {}, { ...group, id: 'bad' }]) {
  test(`display-normalized null does not confirm removal of raw invalid group ${JSON.stringify(invalid)}`, async () => {
    const cloud = mockCloud();
    cloud.agents[0].description = JSON.stringify({ shape: 'star', color: 'blue', group });
    cloud.hooks.set('POST /agents/agent_demo', () => {
      cloud.agents[0].description = JSON.stringify({ shape: 'star', color: 'blue', group: invalid });
      cloud.agents[0].version++;
      throw new TypeError('TEST ONLY lost response');
    });
    await withApp(cloud, async origin => {
      const revision = await connect(origin);
      const moved = await api(origin, '/api/bots/agent_demo/group', { method: 'POST', revision, body: { group: null } });
      assert.equal(moved.data.error.code, 'UPDATE_OUTCOME_UNKNOWN');
      assert.equal((await api(origin, '/api/bots/agent_demo', { revision })).data.bot.group, null);
      const result = await check(origin, revision, null);
      assert.equal(result.status, 200);
      assert.equal(result.data.confirmed, false);
      assert.equal(JSON.stringify(result.data).includes('description'), false);
      assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/agents/agent_demo').length, 1);
    });
  });
}

test('confirmation requires the observed baseline version, not cached or normalized values', async () => {
  const cloud = mockCloud();
  cloud.agents[0].description = JSON.stringify({ shape: 'star', color: 'blue', group });
  cloud.hooks.set('POST /agents/agent_demo', () => { throw new TypeError('TEST ONLY lost response'); });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    await api(origin, '/api/bots/agent_demo/group', { method: 'POST', revision, body: { group: null } });
    cloud.agents[0].description = '{"shape":"star","color":"blue","group":null}';
    assert.equal((await check(origin, revision, null)).data.confirmed, false);
    cloud.agents[0].version++;
    assert.equal((await check(origin, revision, null)).data.confirmed, true);
    assert.equal((await check(origin, revision, group)).data.confirmed, false);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/agents/agent_demo').length, 1);
  });
});

test('a precise check without a local observation never invents update success', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    assert.equal((await check(origin, revision, null)).data.confirmed, false);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path.startsWith('/agents')).length, 0);
  });
});

test('a late group check cannot confirm or overwrite a more recently synchronized cloud group', async () => {
  const cloud = mockCloud(), entered = deferred(), release = deferred();
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    await api(origin, '/api/bots/agent_demo/group', { method: 'POST', revision, body: { group } });
    const old = structuredClone(cloud.agents[0]);
    cloud.hooks.set('GET /agents/agent_demo', async () => { entered.resolve(); await release.promise; return cloud.json(old); });
    const pending = check(origin, revision, group);
    try {
      await entered.promise;
      const latest = { id: '22222222-2222-4222-8222-222222222222', name: '学习' };
      cloud.agents[0].description = JSON.stringify({ shape: 'star', color: 'blue', group: latest });
      cloud.agents[0].version++;
      await api(origin, '/api/bots', { revision });
      release.resolve();
      const result = await pending;
      assert.equal(result.data.confirmed, false);
      assert.deepEqual(app.locals.configStore.snapshot().cache.readBot('agent_demo').group, latest);
    } finally { release.resolve(); await pending; }
  });
});

test('malformed legacy group is explicitly cleared rather than accepted as a no-op', async () => {
  const cloud = mockCloud();
  cloud.agents[0].description = '{"shape":"star","color":"blue","group":"bad"}';
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await api(origin, '/api/bots/agent_demo/group', { method: 'POST', revision, body: { group: null } });
    assert.equal(result.status, 200);
    assert.equal(JSON.parse(cloud.agents[0].description).group, null);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/agents/agent_demo').length, 1);
  });
});
