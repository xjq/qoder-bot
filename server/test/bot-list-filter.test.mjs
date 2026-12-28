import test from 'node:test';
import assert from 'node:assert/strict';
import { api, withApp, mockCloud, cloudAgent } from './helpers.mjs';

const connect = async origin => (await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } })).data.revision;

test('list shows only qoderbot_-prefixed agents and keeps archive filtering', async () => {
  const cloud = mockCloud();
  cloud.agents.splice(0, cloud.agents.length,
    cloudAgent('agent_managed', { name: 'qoderbot_助手' }),
    cloudAgent('agent_plain', { name: '外来助手' }),
    cloudAgent('agent_infix', { name: 'abc_qoderbot_def' }),
    cloudAgent('agent_double', { name: 'qoderbot_qoderbot_abc' }),
    cloudAgent('agent_archived', { name: 'qoderbot_已归档', archived_at: '2026-02-01T00:00:00Z' }));
  cloud.hooks.set('GET /agents', () => cloud.json({ data: cloud.agents, has_more: false, next_page: null }));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const list = await api(origin, '/api/bots', { revision });
    assert.equal(list.status, 200);
    assert.deepEqual(list.data.items.map(bot => [bot.id, bot.name]),
      [['agent_managed', '助手'], ['agent_double', 'qoderbot_abc']]);
    assert.equal(list.data.nextPage, null);
    assert.equal(list.data.cache.source, 'cloud');
  });
});

test('prefix filtering keeps opaque pagination across mixed pages', async () => {
  const cloud = mockCloud();
  const agents = [];
  for (let i = 0; i < 60; i++) {
    agents.push(cloudAgent(`agent_m_${i}`, { name: `qoderbot_机器${i}` }));
    agents.push(cloudAgent(`agent_f_${i}`, { name: `外来${i}` }));
  }
  cloud.agents.splice(0, cloud.agents.length, ...agents);
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const first = await api(origin, '/api/bots', { revision });
    assert.equal(first.status, 200);
    assert.equal(first.data.items.length, 50);
    assert.equal(first.data.items.every(bot => bot.id.startsWith('agent_m_')), true);
    assert.equal(typeof first.data.nextPage, 'string');
    const second = await api(origin, `/api/bots?page=${encodeURIComponent(first.data.nextPage)}`, { revision });
    assert.equal(second.status, 200);
    assert.equal(second.data.items.length, 10);
    assert.equal(second.data.items.every(bot => bot.id.startsWith('agent_m_')), true);
    assert.equal(second.data.nextPage, null);
  });
});

test('a page of only foreign agents becomes an empty list, not an error', async () => {
  const cloud = mockCloud();
  cloud.agents.splice(0, cloud.agents.length,
    cloudAgent('agent_plain', { name: '外来助手' }), cloudAgent('agent_infix', { name: 'abc_qoderbot_def' }));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const list = await api(origin, '/api/bots', { revision });
    assert.equal(list.status, 200);
    assert.deepEqual(list.data.items, []);
    assert.equal(list.data.nextPage, null);
  });
});

test('stale cache fallback only replays managed bots', async () => {
  const cloud = mockCloud();
  cloud.agents.splice(0, cloud.agents.length,
    cloudAgent('agent_managed'), cloudAgent('agent_plain', { name: '外来助手' }));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const fresh = await api(origin, '/api/bots', { revision });
    assert.deepEqual(fresh.data.items.map(bot => bot.id), ['agent_managed']);
    cloud.hooks.set('GET /agents', () => cloud.error(503));
    const cached = await api(origin, '/api/bots', { revision });
    assert.equal(cached.status, 200);
    assert.equal(cached.data.cache.stale, true);
    assert.equal(cached.data.cache.source, 'cache');
    assert.deepEqual(cached.data.items.map(bot => bot.id), ['agent_managed']);
  });
});

test('malformed cloud agent still fails closed instead of being silently hidden', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    cloud.agents.push(cloudAgent('agent_bad', { name: 123 }));
    assert.equal((await api(origin, '/api/bots', { revision })).status, 502);
  });
});
// Issue #130: group Bots are `qoder-group_` in the cloud (historical ones `qoderbot_`); the
// prefix alone never makes a non-group `qoder-group_` Agent managed.
test('list shows qoder-group_ and historical qoderbot_ groups and hides foreign qoder-group_ agents', async () => {
  const cloud = mockCloud();
  const coordinator = () => ({ multiagent: { type: 'coordinator', agents: [] }, metadata: { qoderbot_group_v1: 'enabled' } });
  cloud.agents.splice(0, cloud.agents.length,
    cloudAgent('agent_chat', { name: 'qoderbot_助手' }),
    cloudAgent('agent_group_new', { name: 'qoder-group_研发群', ...coordinator() }),
    cloudAgent('agent_group_legacy', { name: 'qoderbot_旧群', ...coordinator() }),
    cloudAgent('agent_group_via_multiagent', { name: 'qoder-group_仅多智能体', multiagent: { type: 'coordinator', agents: [] } }),
    cloudAgent('agent_group_double', { name: 'qoder-group_qoder-group_嵌套', ...coordinator() }),
    cloudAgent('agent_group_mixed', { name: 'qoder-group_qoderbot_混合', ...coordinator() }),
    cloudAgent('agent_group_legacy_mixed', { name: 'qoderbot_qoder-group_历史混合', ...coordinator() }),
    cloudAgent('agent_group_archived', { name: 'qoder-group_已归档群', archived_at: '2026-02-01T00:00:00Z', ...coordinator() }),
    cloudAgent('agent_foreign_group', { name: 'qoder-group_外来' }),
    cloudAgent('agent_foreign_infix', { name: 'abc_qoder-group_def' }),
    cloudAgent('agent_chat_group_name', { name: 'qoderbot_qoder-group_abc' }));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const list = await api(origin, '/api/bots', { revision });
    assert.equal(list.status, 200);
    const items = Object.fromEntries(list.data.items.map(bot => [bot.id, [bot.name, bot.kind]]));
    assert.deepEqual(items, {
      agent_chat: ['助手', 'chat'],
      agent_group_new: ['研发群', 'group'],
      agent_group_legacy: ['旧群', 'group'],
      agent_group_via_multiagent: ['仅多智能体', 'group'],
      // Exactly one leading prefix is removed; the rest of the name is never rewritten.
      agent_group_double: ['qoder-group_嵌套', 'group'],
      agent_group_mixed: ['qoderbot_混合', 'group'],
      agent_group_legacy_mixed: ['qoder-group_历史混合', 'group'],
      agent_chat_group_name: ['qoder-group_abc', 'chat'],
    });
    // Listing is read-only: the historical cloud name is left as it is.
    assert.equal(cloud.agents.find(agent => agent.id === 'agent_group_legacy').name, 'qoderbot_旧群');
    assert.equal(cloud.calls.some(call => call.method === 'POST' && /^\/agents\/[^/]+$/.test(call.path)), false);
  });
});
