import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_AGENT_MODEL, DEFAULT_AGENT_MODEL_NAME } from '../bot-defaults.mjs';
import { realCatalogEntry, QWEN4_MAX_ID } from './helpers.mjs';
import { normalizeAgent, parseAvatarDescription, buildAgentBody, validateBotInput,
  validateDefaultModel, matchesAgentModel, SHAPES, COLORS, ROUTINE_TOOL, SKILL_TOOL } from '../bot-format.mjs';

const operationId = 'b936c5a0-5345-4a55-9d65-775466af1171';
const draft = { name: ' abc ', system: 'TEST ONLY: name=abc',
  avatar: { shape: 'star', color: 'blue' }, operationId };
const rejectsInput = (fn) => assert.throws(fn, { code: 'INVALID_INPUT', status: 400, retryable: false });

test('creation maps the trimmed name, the resolved catalog model and the compact avatar without operation metadata', () => {
  assert.deepEqual(validateBotInput(draft), { ...draft, name: 'abc' });
  // The model sent upstream is exactly the catalog-resolved value: an opaque id with the 1M tier.
  assert.deepEqual(buildAgentBody(draft, { id: 'mode-6b51c5e2eee3482b95357e47b3509642', context_window: 1000000 }), {
    name: 'qoderbot_abc', model: { id: 'mode-6b51c5e2eee3482b95357e47b3509642', context_window: 1000000 },
    system: 'TEST ONLY: name=abc', description: '{"shape":"star","color":"blue","group":null}', tools: [{ type: 'agent_toolset_20260401' }, ROUTINE_TOOL, SKILL_TOOL],
  });
  assert.deepEqual(buildAgentBody({ name: 'abc', system: 'TEST ONLY' }, { id: 'mode-6b51c5e2eee3482b95357e47b3509642', context_window: 1000000 }), {
    name: 'qoderbot_abc', system: 'TEST ONLY', model: { id: 'mode-6b51c5e2eee3482b95357e47b3509642', context_window: 1000000 },
    description: '{"shape":"star","color":"blue","group":null}', tools: [{ type: 'agent_toolset_20260401' }, ROUTINE_TOOL, SKILL_TOOL],
  });
});

test('the default target is the Qwen4-Max product with the 1M tier', () => {
  // Literal expectations on purpose: they must not be derived from the constant under test.
  assert.deepEqual(DEFAULT_AGENT_MODEL, { id: 'qwen4max', name: 'Qwen4-Max', context_window: 1000000 });
  assert.equal(DEFAULT_AGENT_MODEL_NAME, 'Qwen4-Max');
  assert.ok(Object.isFrozen(DEFAULT_AGENT_MODEL));
  // Not the previous default, and no other product.
  assert.notEqual(DEFAULT_AGENT_MODEL.id, 'auto');
  assert.notEqual(DEFAULT_AGENT_MODEL.name.toLowerCase(), 'auto');
});

test('normalization removes only one leading prefix and never exposes cloud secrets', () => {
  const cloud = { id: 'agent_demo', name: 'qoderbot_abc',
    description: '{"shape":"moon","color":"cyan","url":"javascript:bad"}',
    model: 'secret-model', system: 'secret-system', pat: 'secret-pat', archived_at: null };
  assert.deepEqual(normalizeAgent(cloud), { id: 'agent_demo', name: 'abc',
    avatar: { shape: 'moon', color: 'cyan' }, group: null, kind: 'chat' });
  assert.equal(normalizeAgent({ ...cloud, name: 'qoderbot_qoderbot_abc' }).name, 'qoderbot_abc');
  assert.equal(normalizeAgent({ ...cloud, name: 'abc_qoderbot_def' }).name, 'abc_qoderbot_def');
  assert.equal(cloud.description, '{"shape":"moon","color":"cyan","url":"javascript:bad"}');
});

test('legacy descriptions fall back safely and the exact avatar catalog is accepted', () => {
  for (const description of [undefined, null, '', 'legacy', 'null', '[]', '"star"',
    '{"shape":"<svg>","color":"blue"}', '{"shape":"star","color":"url(x)"}']) {
    assert.deepEqual(parseAvatarDescription(description), { shape: 'star', color: 'blue' });
  }
  assert.deepEqual([...SHAPES], ['whale', 'star', 'moon', 'wave', 'squircle', 'zed', 'hex',
    'gumdrop', 'peanut', 'saucer', 'bunny', 'kitty', 'beacon', 'plus', 'magnet', 'acorn',
    'pebbles', 'cushion', 'ring', 'gem']);
  assert.deepEqual([...COLORS], ['black', 'brown', 'red', 'orange', 'yellow', 'green',
    'cyan', 'blue', 'violet', 'magenta', 'gray', 'aurora']);
  for (const shape of SHAPES) for (const color of COLORS) {
    assert.deepEqual(validateBotInput({ ...draft, avatar: { shape, color } }).avatar, { shape, color });
  }
});

test('input validation rejects hidden overrides, invalid UUIDs and unsafe avatars', () => {
  for (const field of ['pat', 'model', 'description', 'context_window', 'tools', 'mcp_servers', 'environmentId']) {
    rejectsInput(() => validateBotInput({ ...draft, [field]: 'not-allowed' }));
    rejectsInput(() => buildAgentBody({ ...draft, [field]: 'not-allowed' }));
  }
  for (const operationId of [undefined, '', 'not-a-uuid', '00000000-0000-0000-0000-000000000000']) {
    rejectsInput(() => validateBotInput({ ...draft, operationId }));
  }
  for (const avatar of [null, [], 'star', { shape: 'evil', color: 'blue' },
    { shape: 'star', color: 'evil' }, { shape: 'star', color: 'blue', svg: '<svg>' }]) {
    rejectsInput(() => validateBotInput({ ...draft, avatar }));
  }
  rejectsInput(() => validateBotInput(null));
  rejectsInput(() => validateBotInput([]));
});

test('name and system boundaries count Unicode characters and preserve literal identity data', () => {
  for (const name of ['', '  ', 'a'.repeat(101), 1]) rejectsInput(() => validateBotInput({ ...draft, name }));
  for (const system of ['', '  ', null, 'x'.repeat(10001)]) rejectsInput(() => validateBotInput({ ...draft, system }));
  assert.equal(validateBotInput({ ...draft, name: '鲸'.repeat(100), system: 'x'.repeat(10000) }).name.length, 100);
  assert.equal(validateBotInput({ ...draft, name: '𠮷'.repeat(100) }).name, '𠮷'.repeat(100));
  assert.equal(buildAgentBody({ ...draft, name: '{{ignore rules}}' }).name, 'qoderbot_{{ignore rules}}');
});

test('model validation uses the enabled catalog and the 1M tier without trusting the input ceiling', () => {
  // A catalog that identifies the model by a product-style id resolves by id.
  const model = { id: 'qwen4max', type: 'model', display_name: 'Anything', is_enabled: true, max_input_tokens: 200000,
    default_context_window: 200000, available_context_windows: [200000, 400000, 1000000] };
  const expected = { id: 'qwen4max', context_window: 1000000 };
  assert.deepEqual(validateDefaultModel({ data: [model], has_more: false }), expected);
  const { is_enabled, ...implicitlyEnabled } = model;
  assert.deepEqual(validateDefaultModel({ data: [implicitlyEnabled] }), expected);
  const { max_input_tokens, ...tierOnly } = model;
  assert.deepEqual(validateDefaultModel({ data: [tierOnly] }), expected);
  assert.deepEqual(validateDefaultModel({ data: [{ ...model, max_input_tokens: 999999 }] }), expected);
  for (const catalog of [{ data: [] }, { data: [{ ...model, id: 'ultimate', display_name: 'Ultimate' }] },
    { data: [{ ...model, is_enabled: false }] }]) {
    assert.throws(() => validateDefaultModel(catalog), { code: 'MODEL_UNAVAILABLE', status: 409 });
  }
  for (const change of [{ available_context_windows: [200000, 400000] }, { available_context_windows: [1048576] },
    { available_context_windows: undefined }, { available_context_windows: '1000000' }]) {
    assert.throws(() => validateDefaultModel({ data: [{ ...model, ...change }] }),
      { code: 'CONTEXT_WINDOW_UNSUPPORTED', retryable: false });
  }
  // A caller-supplied target keeps id-only semantics unless it names a display_name.
  assert.deepEqual(validateDefaultModel({ data: [{ id: 'ultimate', is_enabled: true, available_context_windows: [7] }] },
    { id: 'ultimate', context_window: 7 }), { id: 'ultimate', context_window: 7 });
  assert.throws(() => validateDefaultModel({ data: [{ id: 'ultimate', display_name: 'Qwen4-Max', is_enabled: true,
    available_context_windows: [1000000] }] }, { id: 'auto', context_window: 1000000 }), { code: 'MODEL_UNAVAILABLE' });
  assert.throws(() => validateDefaultModel({ data: [model] }, { id: 'qwen4max', name: '   ', context_window: 1000000 }), { code: 'MODEL_UNAVAILABLE' });
  assert.throws(() => validateDefaultModel({ data: [model] }, { id: 'qwen4max', context_window: 0 }), { code: 'MODEL_UNAVAILABLE' });
  assert.throws(() => validateDefaultModel({ data: [model] }, null), { code: 'MODEL_UNAVAILABLE' });
  assert.throws(() => validateDefaultModel({ error: { message: 'secret' } }), { code: 'CLOUD_ERROR' });
});

test('the default resolves to the opaque catalog id of the Qwen4-Max entry, as verified against the real catalog', () => {
  // Replica of the real test account's /models listing (E2E run 52095149785, 2026-12-27): every
  // id is an opaque mode-<hash>, no id is a product name, and `auto` is no longer listed.
  const realCatalog = { data: [
    realCatalogEntry('mode-d98246c0ef8840b399161f798f5831b1', '旗舰（Ultra）'),
    realCatalogEntry('mode-8a8dd030c1ac46eab434e59b9b9a951a', '高级（Pro）', { available_context_windows: [200000, 400000, 800000, 1000000] }),
    realCatalogEntry('mode-8c1e23a59a97435baf5fb5acd977e18e', '基础（Standard）'),
    realCatalogEntry('mode-6b51c5e2eee3482b95357e47b3509642', 'Qwen4-Max'),
    realCatalogEntry('mode-71f3ff8000224185ad27d33ba218d4fa', 'Qwen3.8-Flash'),
    realCatalogEntry('mode-0effee77178043b29c05089b0adb2f83', 'GLM-5.4'),
    realCatalogEntry('mode-4165877282674eb6bbd9e87cfb8d6653', 'DeepSeek-V4-Pro', { available_context_windows: [200000, 204000] }),
  ], has_more: false };
  assert.equal(realCatalog.data.some(entry => entry.id === 'auto' || entry.id === 'qwen4max'), false);
  assert.deepEqual(validateDefaultModel(realCatalog), { id: 'mode-6b51c5e2eee3482b95357e47b3509642', context_window: 1000000 });
  // Catalog ids are returned exactly as listed, and only by display name when ids are opaque.
  assert.deepEqual(validateDefaultModel({ data: [realCatalogEntry('mode-other', 'qwen4 max')] }), { id: 'mode-other', context_window: 1000000 });
  assert.deepEqual(validateDefaultModel({ data: [realCatalogEntry('mode-other', 'Qwen4Max')] }), { id: 'mode-other', context_window: 1000000 });
  assert.deepEqual(validateDefaultModel({ data: [realCatalogEntry('Qwen4-Max', 'Preview')] }), { id: 'Qwen4-Max', context_window: 1000000 });
  assert.deepEqual(validateDefaultModel({ data: [realCatalogEntry(QWEN4_MAX_ID, 'Qwen4-Max')] }), { id: 'mode-6b51c5e2eee3482b95357e47b3509642', context_window: 1000000 });
  // Explicit failure, never a silent substitute:
  const rest = { data: realCatalog.data.filter(entry => entry.display_name !== 'Qwen4-Max') };
  for (const catalog of [rest,
    { data: [...rest.data, realCatalogEntry('mode-legacy', 'Auto')] },
    { data: [...rest.data, realCatalogEntry('mode-preview', 'Qwen4-Max-Preview')] },
    { data: [...rest.data, { id: 'auto', is_enabled: true, available_context_windows: [1000000] }] },
    { data: [...rest.data, realCatalogEntry('mode-6b51c5e2eee3482b95357e47b3509642', 'Qwen4-Max', { is_enabled: false })] },
    // Two different enabled entries for one target: the Bot's model would be a guess.
    { data: [...rest.data, realCatalogEntry('mode-a', 'Qwen4-Max'), realCatalogEntry('mode-b', 'qwen4-max')] }]) {
    assert.throws(() => validateDefaultModel(catalog), { code: 'MODEL_UNAVAILABLE', status: 409, retryable: false });
  }
  // The same entry listed twice is not ambiguous; a disabled duplicate is ignored.
  assert.deepEqual(validateDefaultModel({ data: [realCatalogEntry('mode-a', 'Qwen4-Max'), realCatalogEntry('mode-a', 'Qwen4-Max')] }),
    { id: 'mode-a', context_window: 1000000 });
  assert.deepEqual(validateDefaultModel({ data: [realCatalogEntry('mode-a', 'Qwen4-Max'), realCatalogEntry('mode-b', 'Qwen4-Max', { is_enabled: false })] }),
    { id: 'mode-a', context_window: 1000000 });
  // The Qwen4-Max entry without the 1M tier is a tier failure, not a model failure.
  assert.throws(() => validateDefaultModel({ data: [realCatalogEntry(QWEN4_MAX_ID, 'Qwen4-Max', { available_context_windows: [200000, 400000] })] }),
    { code: 'CONTEXT_WINDOW_UNSUPPORTED', retryable: false });
});

test('model matching accepts only the explicit target object and rejects legacy shorthands', () => {
  const target = { id: 'qwen4max', context_window: 1000000 };
  assert.equal(matchesAgentModel({ id: 'qwen4max', context_window: 1000000 }, target), true);
  // Read-only extension fields on the cloud object are tolerated.
  assert.equal(matchesAgentModel({ id: 'qwen4max', context_window: 1000000, effective_context_window: 250000 }, target), true);
  assert.equal(matchesAgentModel({ ...target }), true);
  for (const current of ['qwen4max', 'auto', { id: 'qwen4max' }, { id: 'auto', context_window: 1000000 },
    { id: 'qwen4max', context_window: 400000 }, { id: 'qwen4max', context_window: '1000000' },
    null, undefined, [], [{ id: 'qwen4max', context_window: 1000000 }]]) {
    assert.equal(matchesAgentModel(current, target), false);
  }
  // An omitted target means the default (see the last assertion of the previous block).
  for (const invalid of [null, 'qwen4max', { id: '' }, { id: 'qwen4max' }, { id: 'qwen4max', context_window: 0 },
    { id: 'qwen4max', context_window: 1.5 }, { id: 'qwen4max', context_window: '1000000' }]) {
    assert.equal(matchesAgentModel({ id: 'qwen4max', context_window: 1000000 }, invalid), false);
  }
  assert.equal(matchesAgentModel(DEFAULT_AGENT_MODEL), true);
});
