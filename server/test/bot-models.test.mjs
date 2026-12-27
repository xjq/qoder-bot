import test from 'node:test';
import assert from 'node:assert/strict';
import { api, withApp, mockCloud, cloudAgent, cloudSession } from './helpers.mjs';
import { parseAgentModel, normalizeModelCatalog, validateBotModelInput, resolveModelChoice, sameAgentModel } from '../bot-format.mjs';
import { SESSION_AGENT_PATCH_BETA } from '../qca-client.mjs';

const configure = async origin => (await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } })).data.revision;

const catalogModels = () => [
  { id: 'auto', type: 'model', display_name: 'Auto', is_enabled: true, available_context_windows: [200000, 1000000], secret_leak: 'nope' },
  { id: 'mode-ultra', type: 'model', display_name: '旗舰（Ultra）', is_enabled: true, available_context_windows: [200000, 400000, 1000000] },
  { id: 'mode-deepseek-pro', type: 'model', display_name: 'DeepSeek-V4-Pro', is_enabled: true, available_context_windows: [200000, 204000] },
  { id: 'mode-no-tiers', type: 'model', display_name: 'LegacyModel', is_enabled: true },
  { id: 'mode-disabled', type: 'model', display_name: 'Disabled', is_enabled: false, available_context_windows: [1000000] },
];

test('pure model helpers parse string/object models, whitelist catalog and pick max context window', () => {
  assert.deepEqual(parseAgentModel('mode-abc'), { id: 'mode-abc', contextWindow: null });
  assert.deepEqual(parseAgentModel({ id: 'mode-abc', context_window: 204000, effort: 'high' }), { id: 'mode-abc', contextWindow: 204000 });
  assert.equal(parseAgentModel(null), null);
  assert.equal(parseAgentModel({ id: '' }), null);

  const normalized = normalizeModelCatalog({ data: catalogModels() });
  assert.deepEqual(normalized, [
    { id: 'auto', displayName: 'Auto', maxContextWindow: 1000000 },
    { id: 'mode-ultra', displayName: '旗舰（Ultra）', maxContextWindow: 1000000 },
    { id: 'mode-deepseek-pro', displayName: 'DeepSeek-V4-Pro', maxContextWindow: 204000 },
    { id: 'mode-no-tiers', displayName: 'LegacyModel', maxContextWindow: null },
  ]);
  assert.equal(Object.hasOwn(normalized[0], 'secret_leak'), false);

  assert.deepEqual(resolveModelChoice({ data: catalogModels() }, 'mode-deepseek-pro'), {
    cloud: { id: 'mode-deepseek-pro', context_window: 204000 },
    model: { id: 'mode-deepseek-pro', contextWindow: 204000 },
  });
  assert.deepEqual(resolveModelChoice({ data: catalogModels() }, 'mode-no-tiers'), {
    cloud: { id: 'mode-no-tiers' },
    model: { id: 'mode-no-tiers', contextWindow: null },
  });
  assert.throws(() => resolveModelChoice({ data: catalogModels() }, 'mode-disabled'), { code: 'MODEL_UNAVAILABLE', status: 409 });
  assert.throws(() => resolveModelChoice({ data: catalogModels() }, 'missing'), { code: 'MODEL_UNAVAILABLE', status: 409 });

  for (const bad of [null, {}, { modelId: '' }, { modelId: '   ' }, { modelId: 'a', extra: 1 }, { modelId: 'x'.repeat(257) }, { modelId: 'bad\nline' }]) {
    assert.throws(() => validateBotModelInput(bad), { code: 'INVALID_INPUT', status: 400 });
  }
  assert.equal(sameAgentModel('mode-ultra', { id: 'mode-ultra', contextWindow: 1000000 }), false);
  assert.equal(sameAgentModel({ id: 'mode-ultra', context_window: 1000000 }, { id: 'mode-ultra', contextWindow: 1000000 }), true);
  assert.equal(sameAgentModel('mode-no-tiers', { id: 'mode-no-tiers', contextWindow: null }), true);
});

test('GET /api/models returns whitelisted enabled models and GET/POST /api/bots/:botId/model updates Agent with max context and hot-patches active Session', async () => {
  const cloud = mockCloud();
  cloud.models.splice(0, cloud.models.length, ...catalogModels());
  cloud.agents.splice(0, cloud.agents.length, cloudAgent('agent_chat', { name: 'qoderbot_chat', model: 'auto', version: 2 }));
  cloud.sessions.splice(0, cloud.sessions.length, cloudSession('sess_active', 'agent_chat', { agent: cloudAgent('agent_chat', { model: { id: 'auto', context_window: 1000000 } }) }));

  await withApp(cloud, async origin => {
    const rev = await configure(origin);
    const listRes = await api(origin, '/api/models', { revision: rev });
    assert.equal(listRes.status, 200);
    assert.equal(listRes.data.models.length, 4);
    assert.equal(listRes.data.models[2].maxContextWindow, 204000);

    const before = await api(origin, '/api/bots/agent_chat/model', { revision: rev });
    assert.equal(before.status, 200);
    assert.deepEqual(before.data, { model: { id: 'auto', contextWindow: null } });

    const updated = await api(origin, '/api/bots/agent_chat/model', {
      method: 'POST', revision: rev, body: { modelId: 'mode-deepseek-pro' },
    });
    assert.equal(updated.status, 200);
    assert.deepEqual(updated.data, {
      model: { id: 'mode-deepseek-pro', contextWindow: 204000 },
      sessionSync: { status: 'updated', sessionId: 'sess_active' },
    });

    const agentPatch = cloud.calls.find(call => call.method === 'POST' && call.path === '/agents/agent_chat');
    assert.deepEqual(agentPatch.body, { model: { id: 'mode-deepseek-pro', context_window: 204000 }, version: 2 });

    const sessionPatch = cloud.calls.find(call => call.method === 'POST' && call.path === '/sessions/sess_active');
    assert.equal(sessionPatch.headers.get('x-qoder-beta'), SESSION_AGENT_PATCH_BETA);
    assert.deepEqual(sessionPatch.body, { agent: { model: { id: 'mode-deepseek-pro', context_window: 204000 } } });
    assert.deepEqual(cloud.sessions[0].agent.model, { id: 'mode-deepseek-pro', context_window: 204000 });

    const after = await api(origin, '/api/bots/agent_chat/model', { revision: rev });
    assert.deepEqual(after.data, { model: { id: 'mode-deepseek-pro', contextWindow: 204000 } });
  });
});

test('active Session patch failure preserves confirmed Agent update and reports sessionSync.status = failed; retry heals Session without rewriting Agent', async () => {
  const cloud = mockCloud();
  cloud.models.splice(0, cloud.models.length, ...catalogModels());
  cloud.agents.splice(0, cloud.agents.length, cloudAgent('agent_chat', { name: 'qoderbot_chat', model: { id: 'auto', context_window: 1000000 }, version: 1 }));
  cloud.sessions.splice(0, cloud.sessions.length, cloudSession('sess_active', 'agent_chat'));
  let failOnce = true;
  cloud.hooks.set('POST /sessions/sess_active', () => {
    if (failOnce) { failOnce = false; return Response.json({ error: { message: 'busy' } }, { status: 409 }); }
    return undefined;
  });

  await withApp(cloud, async origin => {
    const rev = await configure(origin);
    const first = await api(origin, '/api/bots/agent_chat/model', {
      method: 'POST', revision: rev, body: { modelId: 'mode-ultra' },
    });
    assert.equal(first.status, 200);
    assert.deepEqual(first.data, {
      model: { id: 'mode-ultra', contextWindow: 1000000 },
      sessionSync: { status: 'failed', sessionId: 'sess_active' },
    });
    assert.equal(cloud.agents[0].version, 2);

    // Retry same model: Agent stays no-write (version stays 2), Session gets patched!
    const retry = await api(origin, '/api/bots/agent_chat/model', {
      method: 'POST', revision: rev, body: { modelId: 'mode-ultra' },
    });
    assert.equal(retry.status, 200);
    assert.deepEqual(retry.data, {
      model: { id: 'mode-ultra', contextWindow: 1000000 },
      sessionSync: { status: 'updated', sessionId: 'sess_active' },
    });
    assert.equal(cloud.agents[0].version, 2);
  });
});

test('model update without any active Session returns sessionSync.status = no_session', async () => {
  const cloud = mockCloud();
  cloud.models.splice(0, cloud.models.length, ...catalogModels());
  cloud.agents.splice(0, cloud.agents.length, cloudAgent('agent_chat', { name: 'qoderbot_chat', model: 'auto', version: 1 }));
  cloud.sessions.splice(0, cloud.sessions.length);

  await withApp(cloud, async origin => {
    const rev = await configure(origin);
    const res = await api(origin, '/api/bots/agent_chat/model', {
      method: 'POST', revision: rev, body: { modelId: 'mode-ultra' },
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.data, {
      model: { id: 'mode-ultra', contextWindow: 1000000 },
      sessionSync: { status: 'no_session', sessionId: null },
    });
  });
});

test('group Bots reject GET/POST/check model endpoints with INVALID_INPUT and zero cloud writes', async () => {
  const cloud = mockCloud();
  cloud.models.splice(0, cloud.models.length, ...catalogModels());
  cloud.agents.splice(0, cloud.agents.length,
    cloudAgent('agent_m1', { name: 'qoderbot_m1' }),
    cloudAgent('agent_group', { name: 'qoderbot_group', metadata: { qoderbot_group_v1: 'enabled' }, multiagent: { type: 'coordinator', agents: [{ type: 'agent', id: 'agent_m1' }] } }),
  );

  await withApp(cloud, async origin => {
    const rev = await configure(origin);
    const getRes = await api(origin, '/api/bots/agent_group/model', { revision: rev });
    assert.equal(getRes.status, 400);
    assert.equal(getRes.data.error.code, 'INVALID_INPUT');

    const postRes = await api(origin, '/api/bots/agent_group/model', { method: 'POST', revision: rev, body: { modelId: 'mode-ultra' } });
    assert.equal(postRes.status, 400);
    assert.equal(postRes.data.error.code, 'INVALID_INPUT');

    const checkRes = await api(origin, '/api/bots/agent_group/model/check', { method: 'POST', revision: rev, body: { modelId: 'mode-ultra' } });
    assert.equal(checkRes.status, 400);
    assert.equal(checkRes.data.error.code, 'INVALID_INPUT');
    assert.equal(cloud.calls.filter(c => c.method === 'POST' && c.path === '/agents/agent_group').length, 0);
  });
});

test('OCC 409 surfaces BOT_UPDATE_CONFLICT, 5xx surfaces UPDATE_OUTCOME_UNKNOWN, and read-only check verifies without writing', async () => {
  const cloud = mockCloud();
  cloud.models.splice(0, cloud.models.length, ...catalogModels());
  cloud.agents.splice(0, cloud.agents.length, cloudAgent('agent_chat', { name: 'qoderbot_chat', model: { id: 'auto', context_window: 1000000 }, version: 1 }));
  cloud.sessions.splice(0, cloud.sessions.length);

  await withApp(cloud, async origin => {
    const rev = await configure(origin);
    // Check before any local observation is never confirmed.
    const unobs = await api(origin, '/api/bots/agent_chat/model/check', { method: 'POST', revision: rev, body: { modelId: 'auto' } });
    assert.equal(unobs.status, 200);
    assert.equal(unobs.data.confirmed, false);

    // 409 conflict
    cloud.hooks.set('POST /agents/agent_chat', () => Response.json({ error: { message: 'conflict' } }, { status: 409 }));
    const conflict = await api(origin, '/api/bots/agent_chat/model', { method: 'POST', revision: rev, body: { modelId: 'mode-ultra' } });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.data.error.code, 'BOT_UPDATE_CONFLICT');

    // 500 unknown (cloud did not apply)
    cloud.hooks.set('POST /agents/agent_chat', () => Response.json({ error: { message: 'boom' } }, { status: 500 }));
    const unknown = await api(origin, '/api/bots/agent_chat/model', { method: 'POST', revision: rev, body: { modelId: 'mode-ultra' } });
    assert.equal(unknown.status, 502);
    assert.equal(unknown.data.error.code, 'UPDATE_OUTCOME_UNKNOWN');
    assert.equal(unknown.data.error.retryable, false);

    const checkUnapplied = await api(origin, '/api/bots/agent_chat/model/check', { method: 'POST', revision: rev, body: { modelId: 'mode-ultra' } });
    assert.equal(checkUnapplied.status, 200);
    assert.equal(checkUnapplied.data.confirmed, false);

    // Simulate cloud actually applied with version++: check now confirms read-only!
    cloud.agents[0].model = { id: 'mode-ultra', context_window: 1000000 };
    cloud.agents[0].version = 2;
    const writesBeforeCheck = cloud.calls.filter(c => c.method === 'POST' && c.path === '/agents/agent_chat').length;
    const checkApplied = await api(origin, '/api/bots/agent_chat/model/check', { method: 'POST', revision: rev, body: { modelId: 'mode-ultra' } });
    assert.equal(checkApplied.status, 200);
    assert.equal(checkApplied.data.confirmed, true);
    assert.deepEqual(checkApplied.data.model, { id: 'mode-ultra', contextWindow: 1000000 });
    assert.equal(cloud.calls.filter(c => c.method === 'POST' && c.path === '/agents/agent_chat').length, writesBeforeCheck);
  });
});

test('extra body fields or unknown models are rejected cleanly before cloud writes', async () => {
  const cloud = mockCloud();
  cloud.models.splice(0, cloud.models.length, ...catalogModels());
  cloud.agents.splice(0, cloud.agents.length, cloudAgent('agent_chat', { name: 'qoderbot_chat', model: 'auto', version: 1 }));

  await withApp(cloud, async origin => {
    const rev = await configure(origin);
    const badExtra = await api(origin, '/api/bots/agent_chat/model', {
      method: 'POST', revision: rev, body: { modelId: 'mode-ultra', context_window: 200000 },
    });
    assert.equal(badExtra.status, 400);
    assert.equal(badExtra.data.error.code, 'INVALID_INPUT');

    const badModel = await api(origin, '/api/bots/agent_chat/model', {
      method: 'POST', revision: rev, body: { modelId: 'mode-disabled' },
    });
    assert.equal(badModel.status, 409);
    assert.equal(badModel.data.error.code, 'MODEL_UNAVAILABLE');
    assert.equal(cloud.calls.filter(c => c.method === 'POST' && c.path === '/agents/agent_chat').length, 0);
  });
});
