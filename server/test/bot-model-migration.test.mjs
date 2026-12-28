import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createQcaClient } from '../qca-client.mjs';
import { createBotService } from '../bot-service.mjs';
import { DEFAULT_AGENT_MODEL } from '../bot-defaults.mjs';
import { realCatalogEntry, QWEN4_MAX_ID } from './helpers.mjs';
import { api, withApp, mockCloud, cloudAgent, cloudSession, deferred } from './helpers.mjs';

// Issue #114: synthetic upstream only. These tests prove the adaptation logic (default model
// for new Bots, partial model update, batch migration and error isolation); they do not prove
// that any real account catalog lists the default model id or tier.
// The value the cloud must receive: the opaque catalog id of "Qwen4-Max" in the real account
// (E2E run 52095149785), written as a literal rather than derived from the default under test.
const TARGET = { id: 'mode-6b51c5e2eee3482b95357e47b3509642', context_window: 1000000 };
const LEGACY = 'auto';
const PAT = 'test-only-migration-pat';
const SECRET = 'TEST ONLY upstream secret must not escape';
const agentPosts = cloud => cloud.calls.filter(call => call.method === 'POST' && /^\/agents\/[^/]+$/.test(call.path));
const sessionWrites = cloud => cloud.calls.filter(call => call.method === 'POST' && call.path.startsWith('/sessions'));
const byId = (cloud, id) => cloud.agents.find(agent => agent.id === id);

function setup(cloud = mockCloud(), { locallyArchived = [], pat = PAT } = {}) {
  const service = createBotService();
  const archived = new Set(locallyArchived);
  const cache = { id: 'cli-migration', generation: 1, upsertBot() {},
    isBotArchived: id => archived.has(id), readBot: () => null, markBotArchived: id => archived.add(id) };
  const client = createQcaClient({ pat, fetchImpl: cloud.fetch });
  return { cloud, service, context: { cache, client }, cache, archived };
}

function legacyGroupBot(id, { model = LEGACY, memberIds = ['agent_alice', 'agent_bob'], ...rest } = {}) {
  return cloudAgent(id, { name: `qoderbot_${id}`, model, system: 'TEST ONLY coordinator prompt',
    description: '{"shape":"wave","color":"cyan","group":null}',
    tools: [{ type: 'agent_toolset_20260401' }],
    multiagent: { type: 'coordinator', agents: memberIds.map(botId => ({ type: 'agent', id: botId })) },
    metadata: { qoderbot_group_v1: 'enabled', qoderbot_vault_ids_v1: '["vault_keep"]' }, ...rest });
}

const groupSignals = () => ({ system: 'TEST ONLY coordinator prompt',
  tools: [{ type: 'agent_toolset_20260401' }], multiagent: { type: 'coordinator', agents: [] } });
const chatInput = () => ({ name: ' abc ', system: 'TEST ONLY', avatar: { shape: 'star', color: 'blue' }, operationId: randomUUID() });

test('new chat and group Bots are created with the default model after a strict catalog check', async () => {
  const cloud = mockCloud();
  cloud.agents.push(cloudAgent('agent_alice', { name: 'qoderbot_alice' }), cloudAgent('agent_bob', { name: 'qoderbot_bob' }));
  const { service, context } = setup(cloud);
  await service.createBot(context, chatInput());
  await service.createGroupBot(context, { name: '研发群', operationId: randomUUID(), members: ['agent_alice', 'agent_bob'] });
  const created = cloud.calls.filter(call => call.method === 'POST' && call.path === '/agents');
  assert.equal(created.length, 2);
  // The default names the product; the catalog supplies its id.
  assert.deepEqual(DEFAULT_AGENT_MODEL, { id: 'qwen4max', name: 'Qwen4-Max', context_window: 1000000 });
  for (const call of created) {
    assert.deepEqual(call.body.model, TARGET);
    assert.deepEqual(Object.keys(call.body).sort(), ['description', 'metadata', 'model', 'name', 'system', 'tools', ...('multiagent' in call.body ? ['multiagent'] : [])].sort());
  }

  for (const [models, expected] of [
    [[realCatalogEntry(QWEN4_MAX_ID, 'Qwen4-Max', { is_enabled: false, available_context_windows: [1000000] })], 'MODEL_UNAVAILABLE'],
    [[{ id: LEGACY, is_enabled: true, available_context_windows: [200000, 1000000] }], 'MODEL_UNAVAILABLE'],
    [[realCatalogEntry(QWEN4_MAX_ID, 'Qwen4-Max', { is_enabled: true, available_context_windows: [200000, 400000] })], 'CONTEXT_WINDOW_UNSUPPORTED'],
    [[realCatalogEntry(QWEN4_MAX_ID, 'Qwen4-Max', { is_enabled: true, available_context_windows: [1048576] })], 'CONTEXT_WINDOW_UNSUPPORTED'],
  ]) {
    const missing = mockCloud();
    missing.models.splice(0, missing.models.length, ...models);
    const unit = setup(missing);
    // auto in the catalog is never a fallback: both creations fail before any Agent read or write.
    await assert.rejects(unit.service.createBot(unit.context, chatInput()), { code: expected, retryable: false });
    await assert.rejects(unit.service.createGroupBot(unit.context, { name: '研发群', operationId: randomUUID(), members: ['agent_alice'] }),
      { code: expected, retryable: false });
    assert.deepEqual(missing.calls.map(call => `${call.method} ${call.path}`), ['GET /models', 'GET /models']);
  }
});

test('a legacy Bot moves to the default model with a model-only write and every other field preserved', async () => {
  const cloud = mockCloud();
  Object.assign(cloud.agents[0], {
    model: 'auto', name: 'qoderbot_abc', system: 'TEST ONLY custom prompt',
    description: JSON.stringify({ shape: 'moon', color: 'cyan', group: { id: 'b936c5a0-5345-4a55-9d65-775466af1171', name: '工作' }, extra: { keep: true } }),
    tools: [{ type: 'agent_toolset_20260401' }, { type: 'custom', name: 'create_deployment' }],
    skills: [{ type: 'custom', skill_id: 'skill_1' }, { type: 'custom', skill_id: 'skill_2' }],
    metadata: { qoderbot_welcome_v1: 'enabled', qoderbot_memory_store_v1: '{"id":"memstore_keep"}',
      qoderbot_vault_ids_v1: '["vault_keep"]', unknown_key: 'keep' },
  });
  const before = structuredClone(cloud.agents[0]);
  const session = structuredClone(cloud.sessions[0]);
  const { service, context } = setup(cloud);
  const result = await service.updateBotModel(context, 'agent_demo');
  assert.equal(result.status, 'updated');
  assert.equal(result.previousVersion, 1);
  assert.equal(result.version, 2);
  assert.equal(result.confirmedViaRead, false);
  assert.deepEqual(result.model, TARGET);
  assert.deepEqual(agentPosts(cloud).map(call => ({ path: call.path, body: call.body })),
    [{ path: '/agents/agent_demo', body: { model: TARGET, version: 1 } }]);
  assert.deepEqual(cloud.agents[0], { ...before, model: TARGET, version: 2 });
  // Existing sessions keep their creation-time snapshot: no cancel, archive or rebuild.
  assert.deepEqual(cloud.sessions[0], session);
  assert.equal(sessionWrites(cloud).length, 0);
  assert.equal('model' in result.bot, false);
  assert.deepEqual(result.bot, { id: 'agent_demo', name: 'abc', kind: 'chat',
    avatar: { shape: 'moon', color: 'cyan' }, group: { id: 'b936c5a0-5345-4a55-9d65-775466af1171', name: '工作' },
    vaultIds: ['vault_keep'], welcomeEnabled: true });
});

test('a group Bot whose roster still lists an archived member is updated without resending its roster', async () => {
  const cloud = mockCloud();
  cloud.agents.push(cloudAgent('agent_alice', { name: 'qoderbot_alice' }),
    cloudAgent('agent_gone', { name: 'qoderbot_gone', archived_at: '2026-02-01T00:00:00Z' }),
    legacyGroupBot('agent_group', { memberIds: ['agent_alice', 'agent_gone'], version: 7 }));
  const before = structuredClone(byId(cloud, 'agent_group'));
  const { service, context } = setup(cloud);
  const result = await service.updateBotModel(context, 'agent_group', { model: TARGET });
  assert.equal(result.status, 'updated');
  assert.equal(result.version, 8);
  assert.equal(result.previousVersion, 7);
  assert.equal(result.bot.kind, 'group');
  // Upstream semantics (C001 evidence): resending multiagent with the archived member returns 404.
  assert.deepEqual(agentPosts(cloud).map(call => [call.path, call.body]), [['/agents/agent_group', { model: TARGET, version: 7 }]]);
  assert.deepEqual(byId(cloud, 'agent_group'), { ...before, model: TARGET, version: 8 });
  assert.deepEqual(byId(cloud, 'agent_gone').version, 1);
});

test('Bots already on the exact target configuration are skipped without a cloud write; shorthands are normalized', async () => {
  const cloud = mockCloud();
  cloud.agents.push(cloudAgent('agent_object', { name: 'qoderbot_object', model: TARGET }),
    cloudAgent('agent_shorthand', { name: 'qoderbot_shorthand', model: TARGET.id }),
    cloudAgent('agent_other_tier', { name: 'qoderbot_tier', model: { id: TARGET.id, context_window: 400000 } }),
    cloudAgent('agent_extended', { name: 'qoderbot_extended', model: { ...TARGET, effective_context_window: 250000 } }));
  const { service, context } = setup(cloud);
  for (const id of ['agent_demo', 'agent_object', 'agent_extended']) {
    const result = await service.updateBotModel(context, id, { model: TARGET });
    assert.deepEqual({ status: result.status, reason: result.reason, version: result.version },
      { status: 'skipped', reason: 'already_target_model', version: 1 });
  }
  assert.equal(agentPosts(cloud).length, 0);
  for (const id of ['agent_shorthand', 'agent_other_tier']) {
    const result = await service.updateBotModel(context, id, { model: TARGET });
    assert.equal(result.status, 'updated');
    assert.deepEqual(byId(cloud, id).model, TARGET);
  }
  assert.equal(agentPosts(cloud).length, 2);
});

test('dry run reports the planned change and makes zero cloud writes', async () => {
  const cloud = mockCloud();
  cloud.agents[0].model = 'auto';
  const before = structuredClone(cloud.agents[0]);
  const { service, context } = setup(cloud);
  const result = await service.updateBotModel(context, 'agent_demo', { model: TARGET, dryRun: true });
  assert.equal(result.status, 'planned');
  assert.deepEqual(result.previousModel, 'auto');
  assert.deepEqual(result.model, TARGET);
  assert.equal(result.version, 1);
  assert.deepEqual(cloud.agents[0], before);
  assert.equal(agentPosts(cloud).length, 0);
});

test('a version conflict surfaces as BOT_UPDATE_CONFLICT with no retry and no read-back', async () => {
  const cloud = mockCloud();
  cloud.agents[0].model = 'auto';
  cloud.hooks.set('POST /agents/agent_demo', () => cloud.error(409, SECRET));
  const { service, context } = setup(cloud);
  const before = cloud.calls.length;
  await assert.rejects(service.updateBotModel(context, 'agent_demo', { model: TARGET }), { code: 'BOT_UPDATE_CONFLICT', retryable: false });
  // One fresh read, exactly one POST, nothing else.
  assert.deepEqual(cloud.calls.slice(before).map(call => `${call.method} ${call.path}`), ['GET /agents/agent_demo', 'POST /agents/agent_demo']);
  assert.deepEqual(agentPosts(cloud)[0].body, { model: TARGET, version: 1 });
  assert.equal(byId(cloud, 'agent_demo').model, 'auto');
});

test('an unknown outcome is confirmed by one read-only check and the POST is never replayed', async () => {
  const cloud = mockCloud();
  cloud.agents[0].model = 'auto';
  // The upstream applied the write, then the response was lost.
  cloud.hooks.set('POST /agents/agent_demo', (call, state) => {
    const agent = state.agents.find(item => item.id === 'agent_demo');
    agent.model = structuredClone(call.body.model);
    agent.version++;
    throw new TypeError(SECRET, { cause: { code: 'UND_ERR_SOCKET' } });
  });
  const { service, context } = setup(cloud);
  const result = await service.updateBotModel(context, 'agent_demo', { model: TARGET });
  assert.equal(result.status, 'updated');
  assert.equal(result.confirmedViaRead, true);
  assert.equal(result.previousVersion, 1);
  assert.equal(result.version, 2);
  assert.equal(agentPosts(cloud).length, 1);
  assert.deepEqual(byId(cloud, 'agent_demo').model, TARGET);
});

test('an unconfirmed write stays UPDATE_OUTCOME_UNKNOWN after a single read and is never replayed', async () => {
  const cases = {
    // The write never landed.
    notApplied: (call, state) => { throw new TypeError(SECRET, { cause: { code: 'ECONNRESET' } }); },
    // The write landed together with an unrelated change: not the model-only update we sent.
    tampered: (call, state) => {
      const agent = state.agents.find(item => item.id === 'agent_demo');
      agent.model = structuredClone(call.body.model);
      agent.name = 'qoderbot_renamed_elsewhere';
      agent.version++;
      throw new TypeError(SECRET, { cause: { code: 'ETIMEDOUT' } });
    },
    // A success body that does not carry the new model cannot confirm the write.
    unconfirmableBody: (call, state) => {
      const agent = state.agents.find(item => item.id === 'agent_demo');
      agent.version++;
      return state.json(agent);
    },
    droppedMetadata: (call, state) => {
      const agent = state.agents.find(item => item.id === 'agent_demo');
      agent.model = structuredClone(call.body.model);
      delete agent.metadata.qoderbot_welcome_v1;
      agent.version++;
      return state.json(agent);
    },
  };
  for (const [name, hook] of Object.entries(cases)) {
    const cloud = mockCloud();
    Object.assign(cloud.agents[0], { model: 'auto', metadata: { qoderbot_welcome_v1: 'enabled', qoderbot_vault_ids_v1: '["vault_keep"]' } });
    cloud.hooks.set('POST /agents/agent_demo', hook);
    const { service, context } = setup(cloud);
    const before = cloud.calls.length;
    await assert.rejects(service.updateBotModel(context, 'agent_demo', { model: TARGET }),
      error => error.code === 'UPDATE_OUTCOME_UNKNOWN' && error.retryable === false && !error.message.includes('upstream secret'), name);
    assert.equal(agentPosts(cloud).length, 1, name);
    // Fresh read before the write, then exactly one read-only confirmation.
    assert.equal(cloud.calls.slice(before).filter(call => call.method === 'GET').length, 2, name);
  }
});

test('the metadata mutex rejects a concurrent model update before any cloud call and releases afterwards', async () => {
  const cloud = mockCloud();
  cloud.agents[0].model = 'auto';
  const entered = deferred(), release = deferred();
  cloud.hooks.set('POST /agents/agent_demo', async () => { entered.resolve(); await release.promise; });
  const { service, context } = setup(cloud);
  const first = service.updateBotModel(context, 'agent_demo', { model: TARGET });
  await entered.promise;
  const before = cloud.calls.length;
  await assert.rejects(service.updateBotModel(context, 'agent_demo', { model: TARGET }), { code: 'BOT_UPDATE_CONFLICT', retryable: false });
  assert.equal(cloud.calls.length, before);
  release.resolve();
  assert.equal((await first).status, 'updated');
  assert.equal(agentPosts(cloud).length, 1);
  // The mutex is released: a repeated call is now an idempotent skip.
  assert.equal((await service.updateBotModel(context, 'agent_demo', { model: TARGET })).status, 'skipped');
});

test('archived Bots, invalid targets and a catalog without the model never reach a cloud write', async () => {
  const locallyArchived = mockCloud();
  locallyArchived.agents[0].model = 'auto';
  const local = setup(locallyArchived, { locallyArchived: ['agent_demo'] });
  await assert.rejects(local.service.updateBotModel(local.context, 'agent_demo', { model: TARGET }), { code: 'BOT_ARCHIVED', retryable: false });
  assert.equal(locallyArchived.calls.length, 0);

  const cloudArchived = mockCloud();
  cloudArchived.agents[0].model = 'auto';
  cloudArchived.agents[0].archived_at = '2026-02-01T00:00:00Z';
  const remote = setup(cloudArchived);
  await assert.rejects(remote.service.updateBotModel(remote.context, 'agent_demo', { model: TARGET }), { code: 'BOT_ARCHIVED' });
  assert.equal(agentPosts(cloudArchived).length, 0);
  assert.equal(remote.archived.has('agent_demo'), true);

  const cloud = mockCloud();
  cloud.agents[0].model = 'auto';
  const unit = setup(cloud);
  for (const model of ['qwen4max', null, [], {}, { id: '' , context_window: 1000000 }, { id: 'qwen4max' },
    { id: 'qwen4max', context_window: 0 }, { id: 'qwen4max', context_window: 1.5 }]) {
    await assert.rejects(unit.service.updateBotModel(unit.context, 'agent_demo', { model }), { code: 'MODEL_UNAVAILABLE' });
  }
  assert.equal(cloud.calls.length, 0);
  for (const models of [[], [realCatalogEntry(QWEN4_MAX_ID, 'Qwen4-Max', { is_enabled: false, available_context_windows: [1000000] })],
    [realCatalogEntry(QWEN4_MAX_ID, 'Qwen4-Max', { is_enabled: true, available_context_windows: [400000] })]]) {
    const missing = mockCloud();
    missing.models.splice(0, missing.models.length, ...models);
    const gated = setup(missing);
    const expected = missing.models.some(model => model.id === TARGET.id && model.is_enabled !== false)
      ? 'CONTEXT_WINDOW_UNSUPPORTED' : 'MODEL_UNAVAILABLE';
    await assert.rejects(gated.service.updateBotModel(gated.context, 'agent_demo'), { code: expected, retryable: false });
    assert.deepEqual(missing.calls.map(call => call.path), ['/models']);
  }
});

test('running sessions do not block a model update and are never cancelled, archived or rebuilt', async () => {
  const cloud = mockCloud();
  cloud.agents[0].model = 'auto';
  cloud.sessions.push(cloudSession('sess_busy', 'agent_demo', { status: 'running' }));
  const sessions = structuredClone(cloud.sessions);
  const { service, context } = setup(cloud);
  const release = service.reserveSession(context, 'sess_pending', 'agent_demo');
  const result = await service.updateBotModel(context, 'agent_demo', { model: TARGET });
  release();
  assert.equal(result.status, 'updated');
  assert.equal(cloud.calls.some(call => call.path.startsWith('/sessions')), false);
  assert.deepEqual(cloud.sessions, sessions);
});

test('batch migration covers every unarchived managed Bot across pages and isolates per-Bot failures', async () => {
  const cloud = mockCloud();
  cloud.agents[0].model = 'auto';
  cloud.agents.push(
    cloudAgent('user_agent', { name: 'User Agent', model: 'auto' }),
    cloudAgent('agent_done', { name: 'qoderbot_done', model: TARGET }),
    legacyGroupBot('agent_group'),
    cloudAgent('agent_local', { name: 'qoderbot_local', model: 'auto' }),
    cloudAgent('agent_cloud_archived', { name: 'qoderbot_gone', model: 'auto', archived_at: '2026-02-01T00:00:00Z' }),
    cloudAgent('agent_conflict', { name: 'qoderbot_conflict', model: 'auto' }),
    cloudAgent('agent_missing', { name: 'qoderbot_missing', model: 'auto' }),
    cloudAgent('agent_rejected', { name: 'qoderbot_rejected', model: 'auto' }));
  for (let index = 0; index < 120; index++) cloud.agents.push(cloudAgent(`agent_bulk_${index}`, { name: `qoderbot_bulk_${index}`, model: 'auto' }));
  cloud.hooks.set('POST /agents/agent_conflict', () => cloud.error(409, SECRET));
  cloud.hooks.set('POST /agents/agent_missing', () => cloud.error(404, SECRET));
  cloud.hooks.set('POST /agents/agent_rejected', () => cloud.error(400, SECRET));
  const { service, context } = setup(cloud, { locallyArchived: ['agent_local'] });
  const summary = await service.migrateBotModels(context, { modelConfig: TARGET });
  // The cloud listing omits the archived Agent; the local archive is skipped without a read.
  assert.deepEqual(summary.totals, { scanned: 128, eligible: 127, updated: 122, planned: 0, skipped: 2, failed: 3 });
  assert.equal(summary.dryRun, false);
  assert.deepEqual(summary.targetModel, TARGET);
  assert.deepEqual(summary.updated.map(entry => [entry.botId, entry.kind, entry.previousVersion, entry.version, entry.confirmedViaRead]).slice(0, 2),
    [['agent_demo', 'chat', 1, 2, false], ['agent_group', 'group', 1, 2, false]]);
  assert.equal(summary.updated.length, 122);
  assert.deepEqual(summary.skipped, [{ botId: 'agent_done', name: 'done', kind: 'chat', reason: 'already_target_model' },
    { botId: 'agent_local', name: 'local', kind: 'chat', reason: 'BOT_ARCHIVED' }]);
  assert.deepEqual(summary.failed, [
    { botId: 'agent_conflict', name: 'conflict', kind: 'chat', code: 'BOT_UPDATE_CONFLICT', retryable: false },
    { botId: 'agent_missing', name: 'missing', kind: 'chat', code: 'BOT_NOT_FOUND', retryable: false },
    { botId: 'agent_rejected', name: 'rejected', kind: 'chat', code: 'INVALID_INPUT', retryable: false }]);
  // Non-managed, archived and locally archived Agents are untouched.
  assert.deepEqual([byId(cloud, 'user_agent').model, byId(cloud, 'user_agent').version], ['auto', 1]);
  assert.deepEqual([byId(cloud, 'agent_cloud_archived').model, byId(cloud, 'agent_local').version], ['auto', 1]);
  assert.equal(agentPosts(cloud).length, 125);
  for (const call of agentPosts(cloud)) assert.deepEqual(Object.keys(call.body).sort(), ['model', 'version'], call.path);
  assert.equal(cloud.calls.some(call => call.path === '/agents/agent_local'), false);
  assert.equal(cloud.calls.some(call => call.path.startsWith('/sessions')), false);
  // The summary carries codes only: no upstream bodies and no credential.
  const text = JSON.stringify(summary);
  assert.equal(text.includes('upstream secret'), false);
  assert.equal(text.includes(PAT), false);
  assert.equal(summary.totals.eligible, summary.totals.updated + summary.totals.planned + summary.totals.skipped + summary.totals.failed);
});

// Issue #130: `qoder-group_` group Bots and historical `qoderbot_` group Bots are migrated like
// any managed Bot, under their exact cloud name; a non-group `qoder-group_` Agent is foreign.
test('batch migration covers qoder-group_ and historical groups and leaves foreign qoder-group_ agents untouched', async () => {
  const cloud = mockCloud();
  cloud.agents.splice(0, cloud.agents.length,
    cloudAgent('agent_group_new', { name: 'qoder-group_研发群', model: LEGACY, ...groupSignals(),
      metadata: { qoderbot_group_v1: 'enabled', keep: 'yes' } }),
    cloudAgent('agent_group_legacy', { name: 'qoderbot_旧群', model: LEGACY, ...groupSignals() }),
    cloudAgent('agent_group_via_multiagent', { name: 'qoder-group_仅多智能体', model: LEGACY, multiagent: { type: 'coordinator', agents: [] } }),
    cloudAgent('agent_foreign_group', { name: 'qoder-group_外来', model: LEGACY }),
    cloudAgent('agent_foreign_infix', { name: 'abc_qoder-group_def', model: LEGACY }),
    cloudAgent('agent_foreign_archived_group', { name: 'qoder-group_已归档', model: LEGACY, archived_at: '2026-02-01T00:00:00Z', ...groupSignals() }),
    cloudAgent('agent_demo', { name: 'qoderbot_demo', model: LEGACY }));
  const namesBefore = Object.fromEntries(cloud.agents.map(agent => [agent.id, agent.name]));
  const { service, context } = setup(cloud);
  const summary = await service.migrateBotModels(context, { modelConfig: TARGET });
  // The cloud listing omits the archived Agent, so six are scanned and four are managed.
  assert.deepEqual(summary.totals, { scanned: 6, eligible: 4, updated: 4, planned: 0, skipped: 0, failed: 0 });
  assert.deepEqual(summary.updated.map(entry => [entry.botId, entry.name, entry.kind]), [
    ['agent_group_new', '研发群', 'group'], ['agent_group_legacy', '旧群', 'group'],
    ['agent_group_via_multiagent', '仅多智能体', 'group'], ['agent_demo', 'demo', 'chat']]);
  assert.deepEqual(agentPosts(cloud).map(call => call.path).sort(),
    ['/agents/agent_demo', '/agents/agent_group_legacy', '/agents/agent_group_new', '/agents/agent_group_via_multiagent']);
  for (const call of agentPosts(cloud)) assert.deepEqual(Object.keys(call.body).sort(), ['model', 'version'], call.path);
  // Every cloud name is preserved verbatim: migration never rewrites a prefix.
  assert.deepEqual(Object.fromEntries(cloud.agents.map(agent => [agent.id, agent.name])), namesBefore);
  assert.deepEqual(byId(cloud, 'agent_foreign_group').model, LEGACY);
  assert.deepEqual([byId(cloud, 'agent_foreign_group').version, byId(cloud, 'agent_foreign_infix').version,
    byId(cloud, 'agent_foreign_archived_group').version], [1, 1, 1]);
  assert.deepEqual(byId(cloud, 'agent_group_new').metadata, { qoderbot_group_v1: 'enabled', keep: 'yes' });
});

test('batch migration defaults to a dry run plan, applies once and re-runs as idempotent skips', async () => {
  const cloud = mockCloud();
  cloud.agents[0].model = 'auto';
  cloud.agents.push(legacyGroupBot('agent_group'), cloudAgent('agent_done', { name: 'qoderbot_done', model: TARGET }));
  const { service, context } = setup(cloud);
  const plan = await service.migrateBotModels(context, { modelConfig: TARGET, dryRun: true });
  assert.equal(plan.dryRun, true);
  assert.deepEqual(plan.totals, { scanned: 3, eligible: 3, updated: 0, planned: 2, skipped: 1, failed: 0 });
  assert.deepEqual(plan.planned.map(entry => [entry.botId, entry.kind, entry.version, entry.previousModel]),
    [['agent_demo', 'chat', 1, 'auto'], ['agent_group', 'group', 1, 'auto']]);
  assert.equal(agentPosts(cloud).length, 0);
  assert.deepEqual(byId(cloud, 'agent_demo').model, 'auto');

  const applied = await service.migrateBotModels(context, { modelConfig: TARGET, dryRun: false });
  assert.deepEqual(applied.totals, { scanned: 3, eligible: 3, updated: 2, planned: 0, skipped: 1, failed: 0 });
  assert.equal(applied.dryRun, false);
  assert.equal(agentPosts(cloud).length, 2);

  const rerun = await service.migrateBotModels(context, { modelConfig: TARGET });
  assert.deepEqual(rerun.totals, { scanned: 3, eligible: 3, updated: 0, planned: 0, skipped: 3, failed: 0 });
  assert.equal(agentPosts(cloud).length, 2);
});

test('skip-running leaves Bots with live or locally pending sessions untouched', async () => {
  const cloud = mockCloud();
  cloud.agents[0].model = 'auto';
  cloud.agents.push(cloudAgent('agent_idle', { name: 'qoderbot_idle', model: 'auto' }), legacyGroupBot('agent_group'));
  cloud.sessions.push(cloudSession('sess_busy', 'agent_demo', { status: 'running' }), cloudSession('sess_ended', 'agent_demo', { status: 'terminated' }),
    cloudSession('sess_idle', 'agent_idle', { status: 'idle' }));
  const { service, context } = setup(cloud);
  const release = service.reserveSession(context, 'sess_idle', 'agent_idle');
  const skipped = await service.migrateBotModels(context, { modelConfig: TARGET, skipRunning: true });
  release();
  assert.deepEqual(skipped.totals, { scanned: 3, eligible: 3, updated: 1, planned: 0, skipped: 2, failed: 0 });
  assert.deepEqual(skipped.skipped, [{ botId: 'agent_demo', name: 'demo', kind: 'chat', reason: 'BOT_BUSY' },
    { botId: 'agent_idle', name: 'idle', kind: 'chat', reason: 'BOT_BUSY' }]);
  assert.deepEqual(skipped.updated.map(entry => entry.botId), ['agent_group']);
  assert.equal(byId(cloud, 'agent_demo').model, 'auto');
  // Session listings are read-only and include archived sessions; nothing is cancelled.
  assert.deepEqual(cloud.calls.filter(call => call.path === '/sessions').map(call => call.method + ' ' + new URL(call.url).searchParams.get('include_archived')),
    ['GET true', 'GET true', 'GET true']);
  assert.equal(sessionWrites(cloud).length, 0);
});

test('account-level failures abort the batch and a failing catalog gate lists nothing', async () => {
  const cloud = mockCloud();
  cloud.agents[0].model = 'auto';
  cloud.agents.push(cloudAgent('agent_b', { name: 'qoderbot_b', model: 'auto' }), cloudAgent('agent_c', { name: 'qoderbot_c', model: 'auto' }));
  cloud.hooks.set('POST /agents/agent_b', () => cloud.error(403, SECRET));
  const { service, context } = setup(cloud);
  await assert.rejects(service.migrateBotModels(context, { modelConfig: TARGET }), { code: 'CLOUD_FORBIDDEN', retryable: false });
  // Agents before the failure are done; the failing one and everything after it are untouched.
  assert.deepEqual(agentPosts(cloud).map(call => call.path), ['/agents/agent_demo', '/agents/agent_b']);
  assert.equal(byId(cloud, 'agent_c').version, 1);

  const invalid = setup(mockCloud(), { pat: 'invalid-test-pat' });
  await assert.rejects(invalid.service.migrateBotModels(invalid.context, { modelConfig: TARGET }), { code: 'PAT_INVALID' });
  assert.deepEqual(invalid.cloud.calls.map(call => call.path), ['/models']);

  for (const models of [[], [realCatalogEntry(QWEN4_MAX_ID, 'Qwen4-Max', { is_enabled: false, available_context_windows: [1000000] })],
    [realCatalogEntry(QWEN4_MAX_ID, 'Qwen4-Max', { is_enabled: true, available_context_windows: [400000] })]]) {
    const missing = mockCloud();
    missing.models.splice(0, missing.models.length, ...models);
    missing.agents[0].model = 'auto';
    const gated = setup(missing);
    const expected = missing.models.some(model => model.id === TARGET.id && model.is_enabled !== false)
      ? 'CONTEXT_WINDOW_UNSUPPORTED' : 'MODEL_UNAVAILABLE';
    await assert.rejects(gated.service.migrateBotModels(gated.context, { modelConfig: TARGET }), { code: expected, retryable: false });
    assert.deepEqual(missing.calls.map(call => call.path), ['/models']);
  }
});

test('the real-account scenario: default resolution moves Bots carrying the legacy auto id to the Qwen4-Max catalog id', async () => {
  // Replica of the test account (E2E run 52095149785): the catalog lists no `auto` and no
  // product-name id, while nine managed chat Bots still carry {id:'auto',context_window:1000000}.
  const cloud = mockCloud();
  cloud.models.splice(0, cloud.models.length,
    realCatalogEntry('mode-d98246c0ef8840b399161f798f5831b1', '旗舰（Ultra）'),
    realCatalogEntry('mode-71f3ff8000224185ad27d33ba218d4fa', 'Qwen3.8-Flash'),
    realCatalogEntry(QWEN4_MAX_ID, 'Qwen4-Max'));
  cloud.agents[0].model = { id: 'auto', context_window: 1000000 };
  for (let index = 1; index < 9; index++) cloud.agents.push(cloudAgent(`agent_legacy_${index}`, { name: `qoderbot_legacy_${index}`, model: { id: 'auto', context_window: 1000000 } }));
  cloud.agents.push(cloudAgent('agent_other', { name: 'User Agent', model: 'mode-71f3ff8000224185ad27d33ba218d4fa' }),
    cloudAgent('agent_other2', { name: 'User Agent 2', model: { id: 'gfmodel', context_window: 200000 } }));
  const { service, context } = setup(cloud);
  // Creation uses the resolved catalog id by default.
  await service.createBot(context, chatInput());
  const created = cloud.calls.find(call => call.method === 'POST' && call.path === '/agents');
  assert.deepEqual(created.body.model, { id: 'mode-6b51c5e2eee3482b95357e47b3509642', context_window: 1000000 });
  const summary = await service.migrateBotModels(context);
  // Ten managed Bots (two unmanaged Agents are only scanned): nine migrated, the one just
  // created already on the target.
  assert.deepEqual(summary.totals, { scanned: 12, eligible: 10, updated: 9, planned: 0, skipped: 1, failed: 0 });
  assert.deepEqual(summary.targetModel, { id: 'mode-6b51c5e2eee3482b95357e47b3509642', context_window: 1000000 });
  for (const agent of cloud.agents.filter(item => item.name.startsWith('qoderbot_'))) {
    assert.deepEqual(agent.model, { id: 'mode-6b51c5e2eee3482b95357e47b3509642', context_window: 1000000 }, agent.id);
  }
  assert.deepEqual([byId(cloud, 'agent_other').model, byId(cloud, 'agent_other2').model],
    ['mode-71f3ff8000224185ad27d33ba218d4fa', { id: 'gfmodel', context_window: 200000 }]);
  for (const call of agentPosts(cloud)) assert.deepEqual(call.body.model, { id: 'mode-6b51c5e2eee3482b95357e47b3509642', context_window: 1000000 }, call.path);
  // Without the Qwen4-Max entry the same account is not migrated at all.
  const missing = mockCloud();
  missing.models.splice(0, missing.models.length, realCatalogEntry('mode-d98246c0ef8840b399161f798f5831b1', '旗舰（Ultra）'), realCatalogEntry('mode-legacy', 'Auto'));
  missing.agents[0].model = { id: 'auto', context_window: 1000000 };
  const unit = setup(missing);
  await assert.rejects(unit.service.migrateBotModels(unit.context), { code: 'MODEL_UNAVAILABLE', retryable: false });
  await assert.rejects(unit.service.updateBotModel(unit.context, 'agent_demo'), { code: 'MODEL_UNAVAILABLE', retryable: false });
  assert.deepEqual(missing.calls.map(call => call.path), ['/models', '/models']);
});

test('batch model migration stays internal and the per-Bot model endpoint rejects raw models', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = (await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-migration-pat' } })).data.revision;
    const path = '/api/bots/agent_demo/model';
    assert.equal((await api(origin, '/api/bots/migrate-models', { method: 'POST', body: {}, revision })).status, 404);
    assert.equal((await api(origin, path, { method: 'PATCH', body: { model: 'auto' }, revision })).status, 404);
    const rejected = await api(origin, path, { method: 'POST', body: { model: 'auto' }, revision });
    assert.equal(rejected.status, 400);
    assert.equal(rejected.data.error.code, 'INVALID_INPUT');
    assert.equal((await api(origin, path, { revision })).status, 200);
    assert.equal(cloud.calls.some(call => call.method === 'POST'), false);
  });
});
