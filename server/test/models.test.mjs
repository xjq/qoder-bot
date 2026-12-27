import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { api, withApp, mockCloud, realCatalogEntry, QWEN4_MAX_ID } from './helpers.mjs';
import { projectModelCatalog, resolveBotModel, validateModelId, validateBotInput } from '../bot-format.mjs';

// Issue #120: model selection for a new chat Bot. Synthetic upstream only; the catalog below
// replicates the real listing's shape (opaque `mode-<hash>` ids, display_name, extra fields).
const ULTRA = 'mode-d98246c0ef8840b399161f798f5831b1';
const GLM = 'mode-0effee77178043b29c05089b0adb2f83';
const DEEPSEEK = 'mode-4165877282674eb6bbd9e87cfb8d6653';
const realCatalog = () => [
  realCatalogEntry(ULTRA, '旗舰（Ultra）'),
  realCatalogEntry('mode-8a8dd030c1ac46eab434e59b9b9a951a', '高级（Pro）', { available_context_windows: [200000, 400000, 800000, 1000000] }),
  realCatalogEntry(QWEN4_MAX_ID, 'Qwen4-Max'),
  realCatalogEntry(GLM, 'GLM-5.4'),
  realCatalogEntry(DEEPSEEK, 'DeepSeek-V4-Pro', { available_context_windows: [200000, 204000] }),
];
const connect = async origin => (await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } })).data.revision;
const agentWrites = cloud => cloud.calls.filter(call => call.method === 'POST' && call.path === '/agents');
const create = (origin, revision, extra = {}) => api(origin, '/api/bots', { method: 'POST', revision,
  body: { name: '测试', system: 'TEST ONLY', avatar: { shape: 'star', color: 'blue' }, operationId: randomUUID(), ...extra } });

test('the catalog projection keeps order, whitelists fields and drops disabled, malformed and tier-less entries', () => {
  const catalog = { data: [
    realCatalogEntry(ULTRA, '旗舰（Ultra）'),
    null,
    { id: '', display_name: 'No id' },
    { display_name: 'Missing id', available_context_windows: [200000] },
    realCatalogEntry('mode-disabled', 'Retired', { is_enabled: false }),
    { id: 'mode-tierless', display_name: 'Tierless', is_enabled: true, max_input_tokens: 1000000, available_context_windows: [] },
    { id: 'mode-bad-tiers', display_name: 'Bad tiers', available_context_windows: [200000.5, 0, -1, '1000000', null, 400000] },
    realCatalogEntry('mode-dup', 'Duplicate', { display_name: '   ', is_new: true, secret: 'TEST ONLY private field' }),
    realCatalogEntry('mode-dup', 'Duplicate later'),
    realCatalogEntry(QWEN4_MAX_ID, 'Qwen4-Max', { efforts: ['low', 'high'], is_vl: true, default_effort: 'high' }),
    realCatalogEntry(DEEPSEEK, 'DeepSeek-V4-Pro', { available_context_windows: [200000, 204000] }),
  ], has_more: false };
  const result = projectModelCatalog(catalog);
  assert.deepEqual(result, { items: [
    { id: ULTRA, displayName: '旗舰（Ultra）', contextWindow: 1000000, maxContextWindow: 1000000 },
    // No usable tier at all: dropped. Only 400000 is a positive safe integer: kept, max tier.
    { id: 'mode-bad-tiers', displayName: 'Bad tiers', contextWindow: 400000, maxContextWindow: 400000 },
    // First usable entry per id wins; a blank display name falls back to the id.
    { id: 'mode-dup', displayName: 'mode-dup', contextWindow: 1000000, maxContextWindow: 1000000 },
    { id: QWEN4_MAX_ID, displayName: 'Qwen4-Max', contextWindow: 1000000, maxContextWindow: 1000000 },
    { id: DEEPSEEK, displayName: 'DeepSeek-V4-Pro', contextWindow: 204000, maxContextWindow: 204000 },
  ], defaultModelId: QWEN4_MAX_ID });
  for (const key of ['is_enabled', 'is_new', 'is_vl', 'efforts', 'default_effort', 'secret', 'max_input_tokens', 'default_context_window', 'available_context_windows']) {
    assert.equal(JSON.stringify(result).includes(`"${key}"`), false, `leaked upstream field: ${key}`);
  }
  assert.equal(JSON.stringify(result).includes('TEST ONLY'), false);
});

test('defaultModelId is null, not an error, when the default model is missing or lacks its tier', () => {
  const rest = [realCatalogEntry(ULTRA, '旗舰（Ultra）'), realCatalogEntry(GLM, 'GLM-5.4')];
  assert.deepEqual(projectModelCatalog({ data: rest }), { items: [
    { id: ULTRA, displayName: '旗舰（Ultra）', contextWindow: 1000000, maxContextWindow: 1000000 },
    { id: GLM, displayName: 'GLM-5.4', contextWindow: 1000000, maxContextWindow: 1000000 },
  ], defaultModelId: null });
  const qwenWithoutTier = realCatalogEntry(QWEN4_MAX_ID, 'Qwen4-Max', { available_context_windows: [200000, 400000] });
  assert.deepEqual(projectModelCatalog({ data: [...rest, qwenWithoutTier] }).defaultModelId, null);
  assert.deepEqual(projectModelCatalog({ data: [] }), { items: [], defaultModelId: null });
  // The default is matched by display name, so its listed id is the one the dialog selects.
  assert.equal(projectModelCatalog({ data: [realCatalogEntry('mode-any', 'Qwen4-Max')] }).defaultModelId, 'mode-any');
  for (const catalog of [null, 'data', { data: {} }, { data: null }, undefined]) {
    assert.throws(() => projectModelCatalog(catalog), { code: 'CLOUD_ERROR', status: 502 });
  }
});

test('a selected model resolves exactly, preferring the 1M tier and otherwise the largest offered tier', () => {
  const catalog = { data: realCatalog() };
  assert.deepEqual(resolveBotModel(catalog, GLM), { id: GLM, context_window: 1000000 });
  assert.deepEqual(resolveBotModel(catalog, ULTRA), { id: ULTRA, context_window: 1000000 });
  // 204000 is the largest offered tier; max_input_tokens is never consulted.
  assert.deepEqual(resolveBotModel(catalog, DEEPSEEK), { id: DEEPSEEK, context_window: 204000 });
  // An omitted modelId keeps the default-model semantics unchanged.
  assert.deepEqual(resolveBotModel(catalog, undefined), { id: QWEN4_MAX_ID, context_window: 1000000 });
  // Exact id match only: product names, display names, case and fuzzy variants never match.
  for (const modelId of ['qwen4max', 'Qwen4-Max', 'GLM-5.4', GLM.toUpperCase(), `${GLM} `, 'auto', '', 42, null]) {
    assert.throws(() => resolveBotModel(catalog, modelId), { code: 'MODEL_UNAVAILABLE', status: 409, retryable: false }, String(modelId));
  }
  assert.throws(() => resolveBotModel({ data: [...realCatalog(), realCatalogEntry('mode-off', 'Off', { is_enabled: false })] }, 'mode-off'),
    { code: 'MODEL_UNAVAILABLE', status: 409, retryable: false });
  // Known and enabled, but without any positive safe-integer tier.
  assert.throws(() => resolveBotModel({ data: [...realCatalog(), realCatalogEntry('mode-tierless', 'Tierless', { available_context_windows: [0, 1.5] })] }, 'mode-tierless'),
    { code: 'CONTEXT_WINDOW_UNSUPPORTED', status: 409, retryable: false });
  // A duplicate id resolves to its first usable entry, the same one the menu lists.
  assert.deepEqual(resolveBotModel({ data: [
    realCatalogEntry('mode-dup', 'Duplicate', { available_context_windows: [] }),
    realCatalogEntry('mode-dup', 'Duplicate', { available_context_windows: [200000] }),
  ] }, 'mode-dup'), { id: 'mode-dup', context_window: 200000 });
  for (const catalog of [null, { data: 'x' }]) assert.throws(() => resolveBotModel(catalog, GLM), { code: 'CLOUD_ERROR' });
});

test('modelId is optional and validated as an opaque string; raw upstream model overrides stay rejected', () => {
  const base = { name: 'abc', system: 'TEST ONLY', operationId: randomUUID() };
  assert.deepEqual(validateBotInput(base), { name: 'abc', system: 'TEST ONLY', avatar: { shape: 'star', color: 'blue' }, operationId: base.operationId });
  assert.equal(validateBotInput({ ...base, modelId: GLM }).modelId, GLM);
  assert.equal(validateModelId(`mode-${'a'.repeat(251)}`).length, 256);
  for (const modelId of ['', 'x'.repeat(257), ' glm', 'glm ', 'glm\n', 'glm\u0000', '\ud800', null, 42, {}, []]) {
    assert.throws(() => validateBotInput({ ...base, modelId }), { code: 'INVALID_INPUT', status: 400 });
    assert.throws(() => validateModelId(modelId), { code: 'INVALID_INPUT', status: 400 });
  }
  for (const key of ['model', 'context_window', 'tools', 'description', 'mcp_servers', 'pat', 'environmentId', 'efforts']) {
    assert.throws(() => validateBotInput({ ...base, [key]: 'x' }), { code: 'INVALID_INPUT' });
  }
});

test('GET /api/models is business-protected, returns a whitelisted no-store projection and reaches the cloud every time', async () => {
  const cloud = mockCloud();
  cloud.models.splice(0, cloud.models.length, ...realCatalog(),
    realCatalogEntry('mode-disabled', 'Retired', { is_enabled: false }),
    realCatalogEntry('mode-tierless', 'Tierless', { available_context_windows: [] }));
  await withApp(cloud, async origin => {
    // Unconfigured: no revision check answers first and nothing reaches the cloud.
    const anonymous = await api(origin, '/api/models');
    assert.equal(anonymous.status, 401);
    assert.equal(anonymous.data.error.code, 'PAT_REQUIRED');
    const revision = await connect(origin);
    const stale = await api(origin, '/api/models', { revision: `${revision}-stale` });
    assert.equal(stale.status, 409);
    assert.equal(stale.data.error.code, 'CONFIG_CHANGED');
    const before = cloud.calls.length;
    const result = await api(origin, '/api/models', { revision });
    assert.equal(result.status, 200);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.equal(result.headers.get('x-qoderbot-revision'), revision);
    assert.deepEqual(result.data, { items: [
      { id: ULTRA, displayName: '旗舰（Ultra）', contextWindow: 1000000, maxContextWindow: 1000000 },
      { id: 'mode-8a8dd030c1ac46eab434e59b9b9a951a', displayName: '高级（Pro）', contextWindow: 1000000, maxContextWindow: 1000000 },
      { id: QWEN4_MAX_ID, displayName: 'Qwen4-Max', contextWindow: 1000000, maxContextWindow: 1000000 },
      { id: GLM, displayName: 'GLM-5.4', contextWindow: 1000000, maxContextWindow: 1000000 },
      { id: DEEPSEEK, displayName: 'DeepSeek-V4-Pro', contextWindow: 204000, maxContextWindow: 204000 },
    ], defaultModelId: QWEN4_MAX_ID });
    assert.equal(Object.hasOwn(result.data, 'cache'), false);
    // The catalog read is the only cloud call since the revision check, and it carries no query.
    const reads = cloud.calls.slice(before).filter(call => call.path === '/models');
    assert.equal(reads.length, 1);
    assert.ok(reads.every(call => call.method === 'GET' && !call.url.includes('?')));
    // No local cache: a changed cloud catalog is visible on the next read.
    cloud.models.splice(0, cloud.models.length, realCatalogEntry(GLM, 'GLM-5.4'));
    assert.deepEqual((await api(origin, '/api/models', { revision })).data,
      { items: [{ id: GLM, displayName: 'GLM-5.4', contextWindow: 1000000, maxContextWindow: 1000000 }], defaultModelId: null });
    assert.equal(cloud.calls.filter(call => call.path === '/models').length, 2);
  });
});

test('GET /api/models rejects query parameters and never falls back to a stale catalog on upstream failure', async () => {
  for (const query of ['?page=', '?page=1', '?x=1', '?a=1&b=2']) {
    const cloud = mockCloud();
    await withApp(cloud, async origin => {
      const revision = await connect(origin);
      const result = await api(origin, `/api/models${query}`, { revision });
      assert.equal(result.status, 400);
      assert.equal(result.data.error.code, 'INVALID_INPUT');
      assert.equal(cloud.calls.some(call => call.path === '/models'), false);
    });
  }
  for (const [reply, status, code, retryable] of [
    [cloud => cloud.error(500), 502, 'CLOUD_ERROR', true],
    [cloud => cloud.error(503), 502, 'CLOUD_ERROR', true],
    [cloud => cloud.json({ data: 'TEST ONLY malformed' }), 502, 'CLOUD_ERROR', false],
    [() => { throw new TypeError('TEST ONLY network down'); }, 502, 'CLOUD_ERROR', true],
    [cloud => cloud.error(403), 403, 'CLOUD_FORBIDDEN', false],
    [cloud => cloud.json({ error: { message: 'TEST ONLY rate limited' } }, 429, { 'retry-after': '7' }), 429, 'CLOUD_RATE_LIMIT', true],
  ]) {
    const cloud = mockCloud();
    cloud.hooks.set('GET /models', () => reply(cloud));
    await withApp(cloud, async origin => {
      const revision = await connect(origin);
      const result = await api(origin, '/api/models', { revision });
      assert.equal(result.status, status);
      assert.deepEqual({ code: result.data.error.code, retryable: result.data.error.retryable }, { code, retryable });
      assert.equal(JSON.stringify(result.data).includes('TEST ONLY'), false);
      if (retryable && code === 'CLOUD_RATE_LIMIT') assert.equal(result.headers.get('retry-after'), '7');
    });
  }
});

test('an invalid PAT on the catalog read clears the saved credential like any other business call', async () => {
  const cloud = mockCloud();
  cloud.hooks.set('GET /models', () => cloud.error(401));
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const result = await api(origin, '/api/models', { revision });
    assert.equal(result.status, 401);
    assert.equal(result.data.error.code, 'PAT_INVALID');
    assert.equal(app.locals.configStore.snapshot().pat, null);
    assert.equal((await api(origin, '/api/models')).data.error.code, 'PAT_REQUIRED');
  });
});

test('creating a Bot with a modelId sends exactly that catalog entry, with its 1M or largest tier', async () => {
  const cloud = mockCloud();
  cloud.models.splice(0, cloud.models.length, ...realCatalog());
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    for (const [modelId, contextWindow, name] of [[GLM, 1000000, 'GLM 助手'], [DEEPSEEK, 204000, 'DeepSeek 助手'], [QWEN4_MAX_ID, 1000000, 'Qwen 助手']]) {
      const result = await create(origin, revision, { modelId, name });
      assert.equal(result.status, 201);
      const call = agentWrites(cloud).at(-1);
      assert.deepEqual(call.body.model, { id: modelId, context_window: contextWindow });
      assert.equal(call.body.name, `qoderbot_${name}`);
      assert.equal(call.headers.get('idempotency-key').length, 36);
      // The created Bot carries no model field: the Bot object is unchanged.
      assert.equal(Object.hasOwn(result.data.bot, 'model'), false);
    }
    assert.equal(agentWrites(cloud).length, 3);
  });
});

test('a selected model that is unknown, disabled or tier-less is an explicit 409 with zero Agent writes', async () => {
  const cloud = mockCloud();
  cloud.models.splice(0, cloud.models.length, ...realCatalog(),
    realCatalogEntry('mode-off', 'Retired', { is_enabled: false }),
    realCatalogEntry('mode-tierless', 'Tierless', { available_context_windows: [] }));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    for (const [modelId, code] of [['qwen4max', 'MODEL_UNAVAILABLE'], ['Qwen4-Max', 'MODEL_UNAVAILABLE'], ['mode-missing', 'MODEL_UNAVAILABLE'],
      ['mode-off', 'MODEL_UNAVAILABLE'], ['mode-tierless', 'CONTEXT_WINDOW_UNSUPPORTED']]) {
      const result = await create(origin, revision, { modelId });
      assert.equal(result.status, 409);
      assert.deepEqual({ code: result.data.error.code, retryable: result.data.error.retryable }, { code, retryable: false });
    }
    assert.equal(agentWrites(cloud).length, 0);
    assert.equal(cloud.agents.length, 1);
    // Omitting modelId still creates with the default model in the same catalog.
    const fallback = await create(origin, revision);
    assert.equal(fallback.status, 201);
    assert.deepEqual(agentWrites(cloud).at(-1).body.model, { id: QWEN4_MAX_ID, context_window: 1000000 });
  });
});

test('a malformed modelId or an upstream model override is rejected before any cloud call', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    for (const extra of [{ modelId: '' }, { modelId: ' glm' }, { modelId: 'glm ' }, { modelId: 'glm\n' }, { modelId: 'x'.repeat(257) }, { modelId: 42 }, { modelId: null },
      { modelId: GLM, model: { id: GLM, context_window: 1000000 } }, { modelId: GLM, context_window: 1 }, { modelId: GLM, tools: [] },
      { modelId: GLM, description: 'x' }, { modelId: GLM, mcp_servers: [] }]) {
      const before = cloud.calls.length;
      const result = await create(origin, revision, extra);
      assert.equal(result.status, 400);
      assert.equal(result.data.error.code, 'INVALID_INPUT');
      assert.equal(cloud.calls.length, before);
    }
  });
});

test('the model catalog is consulted live per creation and group creation keeps the default model', async () => {
  const cloud = mockCloud();
  cloud.models.splice(0, cloud.models.length, ...realCatalog());
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    assert.equal((await create(origin, revision, { modelId: GLM })).status, 201);
    // The entry is withdrawn after the menu was listed: the next creation with it fails.
    cloud.models.find(entry => entry.id === GLM).is_enabled = false;
    const withdrawn = await create(origin, revision, { modelId: GLM });
    assert.equal(withdrawn.status, 409);
    assert.equal(withdrawn.data.error.code, 'MODEL_UNAVAILABLE');
    // A group Bot has no model selection: it keeps the default-model semantics.
    cloud.hooks.set('POST /agents', call => { if (Object.hasOwn(call.body, 'multiagent')) cloud.calls.push({ path: '/agents', method: 'POST', body: call.body }); });
    const group = await api(origin, '/api/bots/group', { method: 'POST', revision,
      body: { name: '研发群', operationId: randomUUID(), members: ['agent_demo'], modelId: GLM } });
    assert.equal(group.status, 400);
    const groupCreated = await api(origin, '/api/bots/group', { method: 'POST', revision,
      body: { name: '研发群', operationId: randomUUID(), members: ['agent_demo'] } });
    assert.equal(groupCreated.status, 201);
    assert.deepEqual(agentWrites(cloud).at(-1).body.model, { id: QWEN4_MAX_ID, context_window: 1000000 });
  });
});
