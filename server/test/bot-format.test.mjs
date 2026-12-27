import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_AGENT_MODEL } from '../bot-defaults.mjs';
import { normalizeAgent, parseAvatarDescription, buildAgentBody, validateBotInput,
  validateDefaultModel, matchesAgentModel, SHAPES, COLORS, ROUTINE_TOOL, SKILL_TOOL } from '../bot-format.mjs';

const operationId = 'b936c5a0-5345-4a55-9d65-775466af1171';
const draft = { name: ' abc ', system: 'TEST ONLY: name=abc',
  avatar: { shape: 'star', color: 'blue' }, operationId };
const rejectsInput = (fn) => assert.throws(fn, { code: 'INVALID_INPUT', status: 400, retryable: false });

test('creation maps the trimmed name, fixed model and compact avatar without operation metadata', () => {
  assert.deepEqual(validateBotInput(draft), { ...draft, name: 'abc' });
  assert.deepEqual(buildAgentBody(draft), {
    name: 'qoderbot_abc', model: DEFAULT_AGENT_MODEL,
    system: 'TEST ONLY: name=abc', description: '{"shape":"star","color":"blue","group":null}', tools: [{ type: 'agent_toolset_20260401' }, ROUTINE_TOOL, SKILL_TOOL],
  });
  // Issue #114: the default is the qwen4max id with the 1M tier.
  assert.deepEqual(DEFAULT_AGENT_MODEL, { id: 'qwen4max', context_window: 1000000 });
  assert.ok(Object.isFrozen(DEFAULT_AGENT_MODEL));
  assert.deepEqual(buildAgentBody({ name: 'abc', system: 'TEST ONLY' }, DEFAULT_AGENT_MODEL), {
    name: 'qoderbot_abc', system: 'TEST ONLY', model: DEFAULT_AGENT_MODEL,
    description: '{"shape":"star","color":"blue","group":null}', tools: [{ type: 'agent_toolset_20260401' }, ROUTINE_TOOL, SKILL_TOOL],
  });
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
  const model = { id: DEFAULT_AGENT_MODEL.id, type: 'model', is_enabled: true, max_input_tokens: 200000,
    default_context_window: 200000, available_context_windows: [200000, 400000, 1000000] };
  assert.deepEqual(validateDefaultModel({ data: [model], has_more: false }), DEFAULT_AGENT_MODEL);
  const { is_enabled, ...implicitlyEnabled } = model;
  assert.deepEqual(validateDefaultModel({ data: [implicitlyEnabled] }), DEFAULT_AGENT_MODEL);
  const { max_input_tokens, ...tierOnly } = model;
  assert.deepEqual(validateDefaultModel({ data: [tierOnly] }), DEFAULT_AGENT_MODEL);
  assert.deepEqual(validateDefaultModel({ data: [{ ...model, max_input_tokens: 999999 }] }), DEFAULT_AGENT_MODEL);
  for (const catalog of [{ data: [] }, { data: [{ ...model, id: 'ultimate' }] },
    { data: [{ ...model, is_enabled: false }] }]) {
    assert.throws(() => validateDefaultModel(catalog), { code: 'MODEL_UNAVAILABLE', status: 409 });
  }
  for (const change of [{ available_context_windows: [200000, 400000] }, { available_context_windows: [1048576] },
    { available_context_windows: undefined }, { available_context_windows: '1000000' }]) {
    assert.throws(() => validateDefaultModel({ data: [{ ...model, ...change }] }),
      { code: 'CONTEXT_WINDOW_UNSUPPORTED', retryable: false });
  }
  assert.throws(() => validateDefaultModel({ error: { message: 'secret' } }), { code: 'CLOUD_ERROR' });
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
