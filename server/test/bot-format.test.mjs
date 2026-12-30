import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_AGENT_MODEL, DEFAULT_AGENT_MODEL_NAME } from '../bot-defaults.mjs';
import { realCatalogEntry, QWEN4_MAX_ID } from './helpers.mjs';
import { normalizeAgent, parseAvatarDescription, buildAgentBody, validateBotInput,
  validateDefaultModel, matchesAgentModel, SHAPES, COLORS, ROUTINE_TOOL, SKILL_TOOL,
  isManagedAgent, isGroupAgent, assertGroupMemberEligible, buildAgentNameUpdate, buildGroupAgentBody,
  validateGroupBotInput, CHAT_NAME_PREFIX, GROUP_NAME_PREFIX, LIST_PEER_BOTS_TOOL, SEND_BOT_MESSAGE_TOOL } from '../bot-format.mjs';

const operationId = 'b936c5a0-5345-4a55-9d65-775466af1171';
const draft = { name: ' abc ', system: 'TEST ONLY: name=abc',
  avatar: { shape: 'star', color: 'blue' }, operationId };
const rejectsInput = (fn) => assert.throws(fn, { code: 'INVALID_INPUT', status: 400, retryable: false });

test('creation maps the trimmed name, the resolved catalog model and the compact avatar without operation metadata', () => {
  assert.deepEqual(validateBotInput(draft), { ...draft, name: 'abc' });
  // The model sent upstream is exactly the catalog-resolved value: an opaque id with the 1M tier.
  assert.deepEqual(buildAgentBody(draft, { id: 'mode-6b51c5e2eee3482b95357e47b3509642', context_window: 1000000 }), {
    name: 'qoderbot_abc', model: { id: 'mode-6b51c5e2eee3482b95357e47b3509642', context_window: 1000000 },
    system: 'TEST ONLY: name=abc', description: '{"shape":"star","color":"blue","group":null}', tools: [{ type: 'agent_toolset_20260401' }, ROUTINE_TOOL, SKILL_TOOL, LIST_PEER_BOTS_TOOL, SEND_BOT_MESSAGE_TOOL],
  });
  assert.deepEqual(buildAgentBody({ name: 'abc', system: 'TEST ONLY' }, { id: 'mode-6b51c5e2eee3482b95357e47b3509642', context_window: 1000000 }), {
    name: 'qoderbot_abc', system: 'TEST ONLY', model: { id: 'mode-6b51c5e2eee3482b95357e47b3509642', context_window: 1000000 },
    description: '{"shape":"star","color":"blue","group":null}', tools: [{ type: 'agent_toolset_20260401' }, ROUTINE_TOOL, SKILL_TOOL, LIST_PEER_BOTS_TOOL, SEND_BOT_MESSAGE_TOOL],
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

// Issue #130: chat Bots are `qoderbot_<name>`, group Bots `qoder-group_<name>` (historical
// groups `qoderbot_<name>`). Exactly one leading prefix of the matching kind is removed.
test('normalization strips one leading prefix by kind and never cascades', () => {
  const chat = { id: 'agent_chat', description: '{"shape":"star","color":"blue"}' };
  const group = { ...chat, id: 'agent_group', metadata: { qoderbot_group_v1: 'enabled' } };
  const viaMultiagent = { ...group, metadata: {}, multiagent: { type: 'coordinator', agents: [] } };
  const nameOf = (agent, name) => normalizeAgent({ ...agent, name }).name;
  for (const kind of [group, viaMultiagent]) {
    assert.equal(nameOf(kind, 'qoder-group_研发群'), '研发群');
    assert.equal(nameOf(kind, 'qoder-group_qoder-group_研发群'), 'qoder-group_研发群');
    assert.equal(nameOf(kind, 'qoder-group_qoderbot_研发群'), 'qoderbot_研发群');
    assert.equal(nameOf(kind, 'qoderbot_旧群'), '旧群');
    assert.equal(nameOf(kind, 'qoderbot_qoderbot_旧群'), 'qoderbot_旧群');
    assert.equal(nameOf(kind, 'qoderbot_qoder-group_旧群'), 'qoder-group_旧群');
    assert.equal(nameOf(kind, '无前缀'), '无前缀');
    assert.equal(nameOf(kind, 'abc_qoder-group_def'), 'abc_qoder-group_def');
    assert.equal(nameOf(kind, 'qoder-group'), 'qoder-group');
    assert.equal(nameOf(kind, 'qoder-group_qoder-group'), 'qoder-group');
  }
  assert.equal(nameOf(chat, 'qoderbot_abc'), 'abc');
  assert.equal(nameOf(chat, 'qoderbot_qoderbot_abc'), 'qoderbot_abc');
  assert.equal(nameOf(chat, 'qoderbot_qoder-group_abc'), 'qoder-group_abc');
  // A chat never loses the group prefix.
  assert.equal(nameOf(chat, 'qoder-group_abc'), 'qoder-group_abc');
  assert.equal(nameOf(chat, 'qoder-group_qoderbot_abc'), 'qoder-group_qoderbot_abc');
  assert.equal(nameOf(chat, 'abc_qoderbot_def'), 'abc_qoderbot_def');
  assert.equal(nameOf(chat, '无前缀'), '无前缀');
});

test('only qoderbot_ agents and real qoder-group_ groups are managed', () => {
  const group = { metadata: { qoderbot_group_v1: 'enabled' } };
  const viaMultiagent = { multiagent: { type: 'coordinator', agents: [] } };
  assert.equal(isManagedAgent({ name: 'qoderbot_abc' }), true);
  assert.equal(isManagedAgent({ name: 'qoderbot_qoder-group_abc' }), true);
  assert.equal(isManagedAgent({ ...group, name: 'qoder-group_研发群' }), true);
  assert.equal(isManagedAgent({ ...viaMultiagent, name: 'qoder-group_研发群' }), true);
  assert.equal(isManagedAgent({ ...group, name: 'qoderbot_旧群' }), true);
  assert.equal(isManagedAgent({ name: 'qoder-group_外来' }), false);
  assert.equal(isManagedAgent({ name: 'qoder-group_qoderbot_abc' }), false);
  assert.equal(isManagedAgent({ name: 'abc_qoder-group_def' }), false);
  assert.equal(isManagedAgent({ name: '外来助手' }), false);
  assert.equal(isManagedAgent({ name: 'Qoderbot_abc' }), false);
  assert.equal(isManagedAgent({ ...group }), false);
  assert.equal(isManagedAgent({ ...group, name: 123 }), false);
  assert.equal(isManagedAgent(null), false);
  assert.equal(isManagedAgent([]), false);
});

test('creation and rename bodies carry the prefix of their kind', () => {
  const roster = [{ botId: 'agent_alice', name: 'alice' }];
  const validated = validateGroupBotInput({ name: ' 研发群 ', operationId, members: ['agent_alice'] });
  assert.equal(buildGroupAgentBody(validated, DEFAULT_AGENT_MODEL, roster).name, 'qoder-group_研发群');
  assert.equal(buildGroupAgentBody({ ...validated, name: 'qoderbot_研发群' }, DEFAULT_AGENT_MODEL, roster).name, 'qoder-group_qoderbot_研发群');
  assert.equal(buildGroupAgentBody({ ...validated, name: 'x'.repeat(100) }, DEFAULT_AGENT_MODEL, roster).name, 'qoder-group_' + 'x'.repeat(100));
  assert.equal(buildAgentBody({ ...draft, name: '研发群' }).name, 'qoderbot_研发群');
  assert.equal(buildAgentBody({ ...draft, name: 'qoder-group_研发群' }).name, 'qoderbot_qoder-group_研发群');
  const group = { id: 'agent_group', name: 'qoder-group_研发群', system: '你是研发群，可以完成各种各样的任务。', metadata: { qoderbot_group_v1: 'enabled' } };
  // A group rename never sends or derives a system prompt.
  assert.deepEqual(buildAgentNameUpdate(group, '新群名'), { name: 'qoder-group_新群名' });
  assert.deepEqual(buildAgentNameUpdate({ ...group, name: 'qoderbot_旧群' }, '旧群'), { name: 'qoder-group_旧群' });
  assert.deepEqual(buildAgentNameUpdate({ ...group, metadata: {}, multiagent: { type: 'coordinator', agents: [] } }, 'qoderbot_新群名'),
    { name: 'qoder-group_qoderbot_新群名' });
  // A chat rename keeps the qoderbot_ prefix and still refreshes an exact default system prompt.
  assert.deepEqual(buildAgentNameUpdate({ id: 'agent_chat', name: 'qoderbot_研发群', system: '你是研发群，可以完成各种各样的任务。' }, '新名字'),
    { name: 'qoderbot_新名字', system: '你是新名字，可以完成各种各样的任务。' });
  assert.deepEqual(buildAgentNameUpdate({ id: 'agent_chat', name: 'qoderbot_研发群', system: 'Custom prompt' }, '新名字'), { name: 'qoderbot_新名字' });
  // An unflagged qoder-group_ Agent is not a group: it keeps the chat prefix rule.
  assert.deepEqual(buildAgentNameUpdate({ id: 'agent_chat', name: 'qoder-group_研发群', system: '你是qoder-group_研发群，可以完成各种各样的任务。' }, '新名字'),
    { name: 'qoderbot_新名字', system: '你是新名字，可以完成各种各样的任务。' });
});

test('group member eligibility accepts only unarchived qoderbot_ chat Bots', () => {
  const chat = { name: 'qoderbot_abc' };
  const group = { name: 'qoder-group_研发群', metadata: { qoderbot_group_v1: 'enabled' } };
  assert.doesNotThrow(() => assertGroupMemberEligible(chat));
  assert.doesNotThrow(() => assertGroupMemberEligible({ ...chat, name: 'qoderbot_qoder-group_abc' }));
  for (const member of [group, { ...group, name: 'qoderbot_旧群' },
    { ...group, metadata: {}, multiagent: { type: 'coordinator', agents: [] } },
    { name: 'qoder-group_外来' }, { name: 'abc_qoder-group_def' }, { name: '外来助手' },
    { ...chat, archived_at: '2026-02-01T00:00:00Z' }, null, {}]) {
    assert.throws(() => assertGroupMemberEligible(member), { code: 'GROUP_MEMBER_INVALID' });
  }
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
