import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { api, withApp, mockCloud, cloudAgent, deferred, textBody } from './helpers.mjs';
import { validateGroupBotInput, validateGroupMembersUpdate, buildGroupAgentBody, normalizeAgent,
  isGroupAgent, groupMemberIds, resolveGroupMembers, GROUP_MEMBER_MAX } from '../bot-format.mjs';
import { buildGroupPrompt, GROUP_MAX_RELAY_ROUNDS } from '../group-prompt.mjs';
import { projectBot } from '../cache-shape.mjs';

const operationId = () => randomUUID();
const connect = async (origin, pat = 'test-only-pat') => (await api(origin, '/api/config', { method: 'POST', body: { pat } })).data.revision;
const alice = () => cloudAgent('agent_alice', { name: 'qoderbot_alice' });
const bob = () => cloudAgent('agent_bob', { name: 'qoderbot_bob' });
const carol = () => cloudAgent('agent_carol', { name: 'qoderbot_carol' });
const seedMembers = cloud => { cloud.agents.push(alice(), bob(), carol()); };
const groupInput = (members = ['agent_alice', 'agent_bob'], overrides = {}) =>
  ({ name: '测试群', avatar: { shape: 'moon', color: 'cyan' }, operationId: operationId(), members, ...overrides });
const createGroup = (origin, revision, input = groupInput()) => api(origin, '/api/bots/group', { method: 'POST', body: input, revision });
const groupAgent = (id = 'agent_group', members = ['agent_alice', 'agent_bob'], overrides = {}) => cloudAgent(id, {
  name: 'qoderbot_测试群', description: '{"shape":"moon","color":"cyan","group":null}',
  tools: [{ type: 'agent_toolset_20260401' }],
  multiagent: { type: 'coordinator', agents: members.map(botId => ({ type: 'agent', id: botId, version: 1 })) },
  metadata: { qoderbot_group_v1: 'enabled' },
  system: buildGroupPrompt(members.map(botId => ({ botId, name: botId.replace('agent_', '') }))),
  ...overrides,
});
const memberNames = ids => ids.map(botId => ({ botId, name: botId.replace('agent_', '') }));
const updates = cloud => cloud.calls.filter(call => call.method === 'POST' && /^\/agents\/[^/]+$/.test(call.path));
const creates = cloud => cloud.calls.filter(call => call.method === 'POST' && call.path === '/agents');
const expectError = (result, status, code) => {
  assert.equal(result.status, status);
  assert.equal(result.data.error.code, code);
  assert.equal(result.data.error.retryable, false);
};

test('group input validation enforces name/avatar/operationId and a bounded duplicate-free member list', () => {
  const input = groupInput();
  assert.deepEqual(validateGroupBotInput(input), { ...input, name: '测试群' });
  assert.deepEqual(validateGroupBotInput({ ...input, name: ' 测试群 ' }).name, '测试群');
  assert.deepEqual(validateGroupBotInput({ name: '群', operationId: input.operationId, members: ['agent_alice'] }).avatar, { shape: 'star', color: 'blue' });
  for (const bad of [null, [], 'x', { ...input, system: 'override' }, { ...input, tools: [] }, { ...input, description: '{}' },
    { ...input, model: 'auto' }, { name: '群', operationId: input.operationId }, { ...input, operationId: undefined },
    { ...input, operationId: 'not-a-uuid' }, { ...input, name: '' }, { ...input, name: 'x'.repeat(101) },
    { ...input, name: 'bad\u0000name' }, { ...input, avatar: { shape: 'evil', color: 'blue' } }]) {
    assert.throws(() => validateGroupBotInput(bad), { code: 'INVALID_INPUT' });
  }
  for (const members of [[], ['agent_alice', 'agent_alice'], Array.from({ length: GROUP_MEMBER_MAX + 1 }, (_, i) => `agent_${i}`),
    [42], [''], ['bad id'], ['.', '..'], ['x\ny'], ['x/y'], [null]]) {
    assert.throws(() => validateGroupBotInput({ ...input, members }), { code: 'GROUP_MEMBER_INVALID', status: 400 });
  }
  assert.equal(validateGroupBotInput({ ...input, members: Array.from({ length: GROUP_MEMBER_MAX }, (_, i) => `agent_${i}`) }).members.length, GROUP_MEMBER_MAX);
  assert.deepEqual(validateGroupMembersUpdate({ members: ['agent_alice'] }), { members: ['agent_alice'] });
  for (const bad of [null, {}, { members: ['agent_alice'], extra: 1 }, { members: [] }]) {
    assert.throws(() => validateGroupMembersUpdate(bad), { code: bad?.members?.length === 0 ? 'GROUP_MEMBER_INVALID' : 'INVALID_INPUT' });
  }
});

test('group agent body carries the coordinator roster, toolset-only tools and the explicit send_to_agent prompt', () => {
  const input = validateGroupBotInput(groupInput());
  const body = buildGroupAgentBody(input, memberNames(input.members));
  assert.equal(body.name, 'qoderbot_测试群');
  assert.deepEqual(body.model, { id: 'auto', context_window: 1000000 });
  assert.equal(body.description, '{"shape":"moon","color":"cyan","group":null}');
  assert.deepEqual(body.tools, [{ type: 'agent_toolset_20260401' }]);
  assert.deepEqual(body.multiagent, { type: 'coordinator', agents: [{ type: 'agent', id: 'agent_alice' }, { type: 'agent', id: 'agent_bob' }] });
  assert.match(body.system, /send_to_agent/);
  assert.match(body.system, /alice（botId: agent_alice）/);
  assert.match(body.system, /bob（botId: agent_bob）/);
  assert.match(body.system, new RegExp(`最多 ${GROUP_MAX_RELAY_ROUNDS} 轮`));
  assert.equal(body.system.includes('测试群'), false);
  assert.equal(Object.hasOwn(body, 'metadata'), false);
  assert.throws(() => buildGroupPrompt([]), { code: 'INVALID_INPUT' });
  assert.throws(() => buildGroupPrompt([{ botId: 'agent_a', name: '' }]), { code: 'INVALID_INPUT' });
});

test('the coordinator prompt enforces the hard silence rules: router-only identity, no self answers and no member-reply summaries', () => {
  const system = buildGroupPrompt(memberNames(['agent_alice', 'agent_bob']));
  assert.match(system, /后台路由器/);
  assert.match(system, /不是群聊发言成员/);
  assert.match(system, /严禁以自己身份直接回答用户问题/);
  assert.match(system, /严禁复述、补充、点评或总结成员发言/);
  assert.match(system, /直接结束本回合/);
  assert.match(system, /严禁只输出“@成员”文本而不调用工具/);
  assert.match(system, new RegExp(`接力最多 ${GROUP_MAX_RELAY_ROUNDS} 轮`));
  assert.match(system, /达到上限后停止委派并直接结束本轮/);
  assert.equal(system.includes('由你汇总'), false);
  assert.match(system, /同一轮次.*重复发送相同任务/);
  assert.equal(system.includes('测试群'), false);
});

test('normalization distinguishes group bots by metadata marker or coordinator config without confusing sidebar groups', () => {
  const marker = normalizeAgent(cloudAgent('agent_g', { metadata: { qoderbot_group_v1: 'enabled' } }));
  assert.equal(marker.kind, 'group');
  assert.deepEqual(marker.members, []);
  const coordinator = normalizeAgent(groupAgent());
  assert.equal(coordinator.kind, 'group');
  assert.deepEqual(coordinator.members.map(member => member.botId), ['agent_alice', 'agent_bob']);
  assert.deepEqual(coordinator.members[0], { botId: 'agent_alice', name: null, avatar: null, state: 'unknown' });
  const chat = normalizeAgent(cloudAgent('agent_c', { description: '{"shape":"star","color":"blue","group":{"id":"b936c5a0-5345-4a55-9d65-775466af1171","name":"工作"}}' }));
  assert.equal(chat.kind, 'chat');
  assert.equal(Object.hasOwn(chat, 'members'), false);
  assert.equal(chat.group.name, '工作');
  assert.equal(isGroupAgent(cloudAgent()), false);
  assert.deepEqual(groupMemberIds({ multiagent: { agents: [null, { id: 42 }, { id: 'agent_ok' }] } }), ['agent_ok']);
  assert.deepEqual(groupMemberIds({}), []);
});

test('member projection joins the PAT cache, keeps last known archived names and never asserts unknown as archived', () => {
  const bot = normalizeAgent(groupAgent());
  const rows = new Map([['agent_alice', { id: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' } }]]);
  const archivedIds = new Set(['agent_bob']);
  const previous = { members: [{ botId: 'agent_bob', name: 'bob', avatar: { shape: 'moon', color: 'cyan' }, state: 'active' }] };
  const lookup = { readBot: id => id === 'agent_group' ? previous : rows.get(id) ?? null, isBotArchived: id => archivedIds.has(id) };
  const resolved = resolveGroupMembers(bot, lookup);
  assert.deepEqual(resolved.members, [
    { botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, state: 'active' },
    { botId: 'agent_bob', name: 'bob', avatar: { shape: 'moon', color: 'cyan' }, state: 'archived' },
  ]);
  const stranger = resolveGroupMembers(normalizeAgent(groupAgent('agent_group', ['agent_stranger'])), lookup);
  assert.deepEqual(stranger.members, [{ botId: 'agent_stranger', name: null, avatar: null, state: 'unknown' }]);
  const broken = resolveGroupMembers(bot, { readBot: () => { throw new Error('cache down'); }, isBotArchived: () => { throw new Error('cache down'); } });
  assert.deepEqual(broken.members.map(member => member.state), ['unknown', 'unknown']);
  assert.deepEqual(resolveGroupMembers(normalizeAgent(cloudAgent()), lookup).kind, 'chat');
});

test('cache projection defaults legacy rows to chat and strictly validates group member summaries', () => {
  const legacy = { id: 'agent_demo', name: 'abc', avatar: { shape: 'star', color: 'blue' }, group: null };
  assert.deepEqual(projectBot(legacy), { ...legacy, kind: 'chat' });
  const group = { ...legacy, kind: 'group', members: [{ botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, state: 'active' },
    { botId: 'agent_bob', name: null, avatar: null, state: 'archived' }] };
  assert.deepEqual(projectBot(group), group);
  assert.deepEqual(projectBot({ ...legacy, kind: 'group' }), { ...legacy, kind: 'group', members: [] });
  for (const members of [[{ botId: 'agent_a', name: 'a', avatar: null, state: 'deleted' }],
    [{ botId: '', name: null, avatar: null, state: 'unknown' }], [{ botId: 'agent_a', name: 42, avatar: null, state: 'active' }],
    [{ botId: 'agent_a', name: null, avatar: { shape: 'evil', color: 'blue' }, state: 'active' }]]) {
    assert.throws(() => projectBot({ ...legacy, kind: 'group', members }), { code: 'CACHE_ERROR' });
  }
  assert.deepEqual(projectBot({ ...legacy, kind: 'group', members: 'not-an-array' }).members, []);
});

test('golden path creates a coordinator with idempotency key, verified members and no automatic session', async () => {
  const cloud = mockCloud();
  seedMembers(cloud);
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const input = groupInput();
    const result = await createGroup(origin, revision, input);
    assert.equal(result.status, 201);
    const bot = result.data.bot;
    assert.equal(bot.kind, 'group');
    assert.equal(bot.name, '测试群');
    assert.deepEqual(bot.avatar, { shape: 'moon', color: 'cyan' });
    assert.deepEqual(bot.members, [
      { botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, state: 'active' },
      { botId: 'agent_bob', name: 'bob', avatar: { shape: 'star', color: 'blue' }, state: 'active' },
    ]);
    assert.equal(Object.hasOwn(bot, 'welcomeEnabled'), false);
    assert.equal(Object.hasOwn(result.data, 'session'), false);
    const call = creates(cloud).at(-1);
    assert.equal(call.headers.get('idempotency-key'), input.operationId);
    assert.deepEqual(call.body.multiagent, { type: 'coordinator', agents: [{ type: 'agent', id: 'agent_alice' }, { type: 'agent', id: 'agent_bob' }] });
    assert.deepEqual(call.body.tools, [{ type: 'agent_toolset_20260401' }]);
    assert.deepEqual(call.body.metadata, { qoderbot_group_v1: 'enabled' });
    assert.equal(call.body.system, buildGroupPrompt(memberNames(input.members)));
    assert.equal(cloud.calls.some(call => call.method === 'POST' && call.path === '/sessions'), false);
    const cached = app.locals.configStore.snapshot().cache.readBot(bot.id);
    assert.deepEqual(cached, bot);
    const repeated = await createGroup(origin, revision, input);
    assert.equal(repeated.data.bot.id, bot.id);
    assert.equal(cloud.agents.length, 5);
    const listed = await api(origin, '/api/bots', { revision });
    const listedGroup = listed.data.items.find(item => item.id === bot.id);
    assert.deepEqual(listedGroup, bot);
    assert.ok(listed.data.items.filter(item => item.id !== bot.id).every(item => item.kind === 'chat'));
  });
});

test('invalid, duplicate, missing, archived and nested members are definite rejections without cloud writes', async () => {
  const cloud = mockCloud();
  seedMembers(cloud);
  cloud.agents.find(agent => agent.id === 'agent_carol').archived_at = '2026-12-01T00:00:00Z';
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    for (const members of [[], ['agent_alice', 'agent_alice'], ['agent_missing'], ['agent_carol'],
      Array.from({ length: GROUP_MEMBER_MAX + 1 }, (_, i) => `agent_${i}`)]) {
      expectError(await createGroup(origin, revision, groupInput(members)), 400, 'GROUP_MEMBER_INVALID');
    }
    expectError(await createGroup(origin, revision, { ...groupInput(), operationId: 'bad' }), 400, 'INVALID_INPUT');
    expectError(await createGroup(origin, revision, { ...groupInput(), system: 'override' }), 400, 'INVALID_INPUT');
    assert.equal(creates(cloud).length, 0);
    const first = await createGroup(origin, revision);
    assert.equal(first.status, 201);
    expectError(await createGroup(origin, revision, groupInput([first.data.bot.id])), 400, 'GROUP_MEMBER_INVALID');
    assert.equal(creates(cloud).length, 1);
  });
});

test('a damaged group success body is an unknown creation outcome, never a chat bot', async () => {
  const cloud = mockCloud();
  seedMembers(cloud);
  cloud.hooks.set('POST /agents', call => {
    const { multiagent, metadata, ...rest } = call.body;
    return cloud.json(cloudAgent('agent_damaged', rest));
  });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    expectError(await createGroup(origin, revision), 502, 'CREATE_OUTCOME_UNKNOWN');
    assert.equal(creates(cloud).length, 1);
  });
});

// C001 real-cloud semantics: a member archived/deleted between verification and the create write
// makes POST /agents answer 404 not_found_error; that is a member input error, not a missing group bot.
const memberNotFound = cloud => cloud.json({ error: { type: 'not_found_error', message: 'TEST ONLY referenced member missing' } }, 404);

test('an upstream 404 on the create write is GROUP_MEMBER_INVALID, never BOT_NOT_FOUND, and writes no cache', async () => {
  const cloud = mockCloud();
  seedMembers(cloud);
  cloud.hooks.set('POST /agents', () => memberNotFound(cloud));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    expectError(await createGroup(origin, revision), 400, 'GROUP_MEMBER_INVALID');
    assert.equal(creates(cloud).length, 1);
    const listed = await api(origin, '/api/bots', { revision });
    assert.ok(listed.data.items.every(item => item.kind === 'chat'));
  });
});

test('an upstream 404 on the member update write is GROUP_MEMBER_INVALID with zero retries while read 404s stay BOT_NOT_FOUND', async () => {
  const cloud = mockCloud();
  seedMembers(cloud);
  cloud.agents.push(groupAgent());
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const cache = app.locals.configStore.snapshot().cache;
    const before = cache.readBot('agent_group');
    cloud.hooks.set('POST /agents/agent_group', () => memberNotFound(cloud));
    expectError(await api(origin, '/api/bots/agent_group/members', { method: 'POST', body: { members: ['agent_alice', 'agent_carol'] }, revision }), 400, 'GROUP_MEMBER_INVALID');
    assert.equal(updates(cloud).length, 1);
    assert.deepEqual(cache.readBot('agent_group'), before);
    assert.equal((await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('member 404 does not block chat'), revision })).status, 202);
    expectError(await api(origin, '/api/bots/agent_missing', { revision }), 404, 'BOT_NOT_FOUND');
    expectError(await api(origin, '/api/bots/agent_missing/members', { method: 'POST', body: { members: ['agent_alice'] }, revision }), 404, 'BOT_NOT_FOUND');
  });
});

test('list projection keeps kind and member summaries on stale cache pages and never asserts unknown members as archived', async () => {
  const cloud = mockCloud();
  seedMembers(cloud);
  cloud.agents.push(groupAgent('agent_group', ['agent_alice', 'agent_bob', 'agent_stranger']));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const listed = await api(origin, '/api/bots', { revision });
    const group = listed.data.items.find(item => item.id === 'agent_group');
    assert.equal(group.kind, 'group');
    assert.deepEqual(group.members, [
      { botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, state: 'active' },
      { botId: 'agent_bob', name: 'bob', avatar: { shape: 'star', color: 'blue' }, state: 'active' },
      { botId: 'agent_stranger', name: null, avatar: null, state: 'unknown' },
    ]);
    cloud.hooks.set('GET /agents', () => cloud.error(429));
    const stale = await api(origin, '/api/bots', { revision });
    assert.equal(stale.data.cache.source, 'cache');
    assert.equal(stale.data.cache.stale, true);
    const staleGroup = stale.data.items.find(item => item.id === 'agent_group');
    assert.deepEqual(staleGroup, group);
    const detail = await api(origin, '/api/bots/agent_group', { revision });
    assert.equal(detail.data.bot.kind, 'group');
    assert.equal(detail.data.bot.members.find(member => member.botId === 'agent_stranger').state, 'unknown');
  });
});

test('a locally archived member keeps its last known name in the group projection and reads archived from the cloud roster', async () => {
  const cloud = mockCloud();
  seedMembers(cloud);
  cloud.agents.push(groupAgent());
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const before = await api(origin, '/api/bots', { revision });
    assert.equal(before.data.items.find(item => item.id === 'agent_group').members
      .find(member => member.botId === 'agent_bob').state, 'active');
    const archived = await api(origin, '/api/bots/agent_bob', { method: 'DELETE', body: {}, revision });
    assert.equal(archived.status, 200);
    const listed = await api(origin, '/api/bots', { revision });
    const group = listed.data.items.find(item => item.id === 'agent_group');
    assert.deepEqual(group.members.find(member => member.botId === 'agent_bob'),
      { botId: 'agent_bob', name: 'bob', avatar: { shape: 'star', color: 'blue' }, state: 'archived' });
    const roster = await api(origin, '/api/bots/agent_group/members', { revision });
    assert.deepEqual(roster.data.members.find(member => member.botId === 'agent_bob'),
      { botId: 'agent_bob', name: 'bob', avatar: { shape: 'star', color: 'blue' }, archived: true });
    expectError(await api(origin, '/api/bots/agent_group/members', { method: 'POST', body: { members: ['agent_alice', 'agent_bob'] }, revision }), 400, 'GROUP_MEMBER_INVALID');
  });
});

test('authoritative member reads include archived members with their last known cloud identity', async () => {
  const cloud = mockCloud();
  seedMembers(cloud);
  cloud.agents.push(groupAgent());
  cloud.agents.find(agent => agent.id === 'agent_bob').archived_at = '2026-12-13T00:00:00Z';
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await api(origin, '/api/bots/agent_group/members', { revision });
    assert.equal(result.status, 200);
    assert.deepEqual(result.data.members, [
      { botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, archived: false },
      { botId: 'agent_bob', name: 'bob', avatar: { shape: 'star', color: 'blue' }, archived: true },
    ]);
    expectError(await api(origin, '/api/bots/agent_demo/members', { revision }), 400, 'INVALID_INPUT');
    expectError(await api(origin, '/api/bots/agent_demo/members', { method: 'POST', body: { members: ['agent_alice'] }, revision }), 400, 'INVALID_INPUT');
  });
});

test('member updates replace the roster declaratively, preserve other fields and regenerate the prompt roster', async () => {
  const cloud = mockCloud();
  seedMembers(cloud);
  cloud.agents.push(groupAgent());
  cloud.agents.find(agent => agent.id === 'agent_group').skills = [{ type: 'custom', skill_id: 'skill_seed' }];
  cloud.skills.push({ id: 'skill_seed', type: 'skill', display_title: 'seed', metadata: {} });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const before = cloud.agents.find(agent => agent.id === 'agent_group');
    const description = before.description, tools = before.tools, skills = before.skills;
    const result = await api(origin, '/api/bots/agent_group/members', { method: 'POST', body: { members: ['agent_alice', 'agent_carol'] }, revision });
    assert.equal(result.status, 200);
    assert.deepEqual(result.data.bot.members.map(member => member.botId), ['agent_alice', 'agent_carol']);
    assert.ok(result.data.bot.members.every(member => member.state === 'active'));
    const write = updates(cloud).at(-1);
    assert.deepEqual(Object.keys(write.body).sort(), ['multiagent', 'system', 'version']);
    assert.equal(write.body.version, 1);
    assert.deepEqual(write.body.multiagent, { type: 'coordinator', agents: [{ type: 'agent', id: 'agent_alice' }, { type: 'agent', id: 'agent_carol' }] });
    assert.equal(write.body.system, buildGroupPrompt(memberNames(['agent_alice', 'agent_carol'])));
    const after = cloud.agents.find(agent => agent.id === 'agent_group');
    assert.equal(after.version, 2);
    assert.equal(after.description, description);
    assert.deepEqual(after.tools, tools);
    assert.deepEqual(after.skills, skills);
    assert.deepEqual(after.metadata, { qoderbot_group_v1: 'enabled' });
    const writesBefore = updates(cloud).length;
    const noWrite = await api(origin, '/api/bots/agent_group/members', { method: 'POST', body: { members: ['agent_carol', 'agent_alice'] }, revision });
    assert.equal(noWrite.status, 200);
    assert.equal(updates(cloud).length, writesBefore);
    assert.equal(cloud.agents.find(agent => agent.id === 'agent_group').version, 2);
    expectError(await api(origin, '/api/bots/agent_group/members', { method: 'POST', body: { members: ['agent_alice', 'agent_bob', 'agent_carol'], extra: 1 }, revision }), 400, 'INVALID_INPUT');
    expectError(await api(origin, '/api/bots/agent_group/members', { method: 'POST', body: { members: ['agent_missing'] }, revision }), 400, 'GROUP_MEMBER_INVALID');
  });
});

test('OCC conflicts are explicit with zero automatic retries and never write the original cache', async () => {
  const cloud = mockCloud();
  seedMembers(cloud);
  cloud.agents.push(groupAgent());
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const cache = app.locals.configStore.snapshot().cache;
    const before = cache.readBot('agent_group');
    cloud.hooks.set('POST /agents/agent_group', () => { cloud.agents.find(agent => agent.id === 'agent_group').version++; return cloud.error(409); });
    expectError(await api(origin, '/api/bots/agent_group/members', { method: 'POST', body: { members: ['agent_alice', 'agent_carol'] }, revision }), 409, 'BOT_UPDATE_CONFLICT');
    assert.equal(updates(cloud).length, 1);
    assert.deepEqual(cache.readBot('agent_group'), before);
    assert.equal((await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('conflict does not block chat'), revision })).status, 202);
  });
});

test('a lost update response is resolved by read-only reread; an unapplied write stays unknown and check never confirms it', async () => {
  const cloud = mockCloud();
  seedMembers(cloud);
  cloud.agents.push(groupAgent());
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    cloud.hooks.set('POST /agents/agent_group', call => {
      const agent = cloud.agents.find(item => item.id === 'agent_group');
      agent.multiagent = { type: 'coordinator', agents: call.body.multiagent.agents.map(entry => ({ ...entry, version: 1 })) };
      agent.system = call.body.system;
      agent.version++;
      return cloud.error(500);
    });
    const applied = await api(origin, '/api/bots/agent_group/members', { method: 'POST', body: { members: ['agent_alice', 'agent_carol'] }, revision });
    assert.equal(applied.status, 200);
    assert.deepEqual(applied.data.bot.members.map(member => member.botId), ['agent_alice', 'agent_carol']);
    cloud.hooks.set('POST /agents/agent_group', () => cloud.error(500));
    expectError(await api(origin, '/api/bots/agent_group/members', { method: 'POST', body: { members: ['agent_bob', 'agent_carol'] }, revision }), 502, 'UPDATE_OUTCOME_UNKNOWN');
    const unknownCheck = await api(origin, '/api/bots/agent_group/members/check', { method: 'POST', body: { members: ['agent_bob', 'agent_carol'] }, revision });
    assert.equal(unknownCheck.status, 200);
    assert.equal(unknownCheck.data.confirmed, false);
    cloud.hooks.delete('POST /agents/agent_group');
    const retry = await api(origin, '/api/bots/agent_group/members', { method: 'POST', body: { members: ['agent_bob', 'agent_carol'] }, revision });
    assert.equal(retry.status, 200);
    const confirmed = await api(origin, '/api/bots/agent_group/members/check', { method: 'POST', body: { members: ['agent_carol', 'agent_bob'] }, revision });
    assert.equal(confirmed.data.confirmed, true);
    assert.equal(confirmed.data.archived, false);
    const wrongTarget = await api(origin, '/api/bots/agent_group/members/check', { method: 'POST', body: { members: ['agent_alice'] }, revision });
    assert.equal(wrongTarget.data.confirmed, false);
  });
});

test('member check without a local observation or on an archived group never confirms', async () => {
  const cloud = mockCloud();
  seedMembers(cloud);
  cloud.agents.push(groupAgent());
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const noObservation = await api(origin, '/api/bots/agent_group/members/check', { method: 'POST', body: { members: ['agent_alice', 'agent_bob'] }, revision });
    assert.equal(noObservation.status, 200);
    assert.equal(noObservation.data.confirmed, false);
    cloud.agents.find(agent => agent.id === 'agent_group').archived_at = '2026-12-13T00:00:00Z';
    const archived = await api(origin, '/api/bots/agent_group/members/check', { method: 'POST', body: { members: ['agent_alice', 'agent_bob'] }, revision });
    assert.equal(archived.data.archived, true);
    assert.equal(archived.data.confirmed, false);
    expectError(await api(origin, '/api/bots/agent_group/members', { method: 'POST', body: { members: ['agent_alice'] }, revision }), 410, 'BOT_ARCHIVED');
  });
});

test('member updates share the metadata mutex with rename but never block chat', async () => {
  const cloud = mockCloud();
  seedMembers(cloud);
  cloud.agents.push(groupAgent());
  const entered = deferred(), gate = deferred();
  cloud.hooks.set('POST /agents/agent_group', async () => { entered.resolve(); await gate.promise; });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const pending = api(origin, '/api/bots/agent_group/members', { method: 'POST', body: { members: ['agent_alice', 'agent_carol'] }, revision });
    await entered.promise;
    expectError(await api(origin, '/api/bots/agent_group/name', { method: 'POST', body: { name: '新群名' }, revision }), 409, 'BOT_UPDATE_CONFLICT');
    assert.equal((await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('chat stays live'), revision })).status, 202);
    gate.resolve();
    assert.equal((await pending).status, 200);
  });
});

test('archiving a group never archives its members and keeps their history reachable', async () => {
  const cloud = mockCloud();
  seedMembers(cloud);
  cloud.agents.push(groupAgent());
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await api(origin, '/api/bots/agent_group', { method: 'DELETE', body: {}, revision });
    assert.equal(result.status, 200);
    assert.deepEqual(result.data, { botId: 'agent_group', archived: true });
    for (const id of ['agent_alice', 'agent_bob', 'agent_carol']) {
      assert.equal(cloud.agents.find(agent => agent.id === id).archived_at, null);
    }
    const listed = await api(origin, '/api/bots', { revision });
    assert.equal(listed.data.items.some(item => item.id === 'agent_group'), false);
    assert.ok(['agent_alice', 'agent_bob', 'agent_carol'].every(id => listed.data.items.some(item => item.id === id)));
  });
});

test('PAT switches and late callbacks never cross-write group caches or member rosters', async () => {
  const cloud = mockCloud();
  seedMembers(cloud);
  cloud.hooks.set('GET /agents', call => {
    if (call.headers.get('authorization') === 'Bearer pat-b') {
      return cloud.json({ data: [cloudAgent('agent_b_only', { name: 'qoderbot_bonly' })], has_more: false });
    }
  });
  await withApp(cloud, async (origin, app) => {
    const revisionA = await connect(origin, 'test-only-pat');
    const created = await createGroup(origin, revisionA);
    assert.equal(created.status, 201);
    const cacheA = app.locals.configStore.snapshot().cache;
    const cachedGroupA = cacheA.readBot(created.data.bot.id);
    assert.equal(cachedGroupA.kind, 'group');
    const revisionB = await connect(origin, 'pat-b');
    assert.notEqual(revisionB, revisionA);
    expectError(await createGroup(origin, revisionA), 409, 'CONFIG_CHANGED');
    expectError(await api(origin, '/api/bots/agent_group/members', { method: 'POST', body: { members: ['agent_alice'] }, revision: revisionA }), 409, 'CONFIG_CHANGED');
    const listedB = await api(origin, '/api/bots', { revision: revisionB });
    assert.deepEqual(listedB.data.items.map(item => item.id), ['agent_b_only']);
    assert.equal(listedB.data.items[0].kind, 'chat');
    const cacheB = app.locals.configStore.snapshot().cache;
    assert.notEqual(cacheB.id, cacheA.id);
    assert.equal(cacheB.readBot(created.data.bot.id), null);
    assert.equal(cachedGroupA.members.length, 2);
  });
});