import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { api, withApp, mockCloud, cloudAgent, deferred, textBody } from './helpers.mjs';
import { DEFAULT_AGENT_MODEL } from '../bot-defaults.mjs';
import { normalizeAgent, validateGroupBotInput, validateGroupMembersInput, buildGroupAgentBody } from '../bot-format.mjs';
import { buildGroupSystemPrompt, groupPromptMemberIds } from '../group-prompt.mjs';
import { projectBot } from '../cache-shape.mjs';

const connect = async origin => (await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } })).data.revision;
const groupInput = (members = ['agent_alice', 'agent_bob'], overrides = {}) => ({ name: '研发群', operationId: randomUUID(), members, ...overrides });
const pause = () => new Promise(resolve => setImmediate(resolve));
const expectError = (result, status, code) => {
  assert.equal(result.status, status);
  assert.equal(result.data.error.code, code);
  assert.equal(result.data.error.retryable, false);
};
const membersCloud = (extra = []) => {
  const cloud = mockCloud();
  cloud.agents.push(cloudAgent('agent_alice', { name: 'qoderbot_alice' }), cloudAgent('agent_bob', { name: 'qoderbot_bob' }), ...extra);
  return cloud;
};
const coordinator = () => ({ multiagent: { type: 'coordinator', agents: [] }, metadata: { qoderbot_group_v1: 'enabled' } });
const updatesOf = (cloud, groupId) => cloud.calls.filter(call => call.method === 'POST' && call.path === `/agents/${groupId}`);

test('group prompt and input validation are pure and enforce the roster contract', () => {
  const roster = [{ botId: 'agent_alice', name: 'alice' }, { botId: 'agent_bob', name: 'bob' }];
  const system = buildGroupSystemPrompt(roster);
  assert.match(system, /send_to_agent/);
  assert.match(system, /严禁只输出「@成员」文本敷衍结束回合/);
  assert.match(system, /严禁以群聊 Bot 自身身份直接回答用户问题/);
  assert.match(system, /严禁复述、补充、点评或总结成员发言/);
  assert.match(system, /最大接力轮次上限 8 轮/);
  assert.deepEqual(groupPromptMemberIds(system), ['agent_alice', 'agent_bob']);
  assert.deepEqual(groupPromptMemberIds('free text botId: agent_fake'), []);
  assert.deepEqual(groupPromptMemberIds(null), []);
  assert.throws(() => buildGroupSystemPrompt([]), { code: 'INVALID_INPUT' });
  assert.throws(() => buildGroupSystemPrompt([{ botId: 'agent_alice', name: '' }]), { code: 'INVALID_INPUT' });
  const operationId = 'b936c5a0-5345-4a55-9d65-775466af1171';
  const validated = validateGroupBotInput({ name: ' 研发群 ', operationId, members: ['agent_alice', 'agent_bob'] });
  assert.deepEqual(validated, { name: '研发群', avatar: { shape: 'star', color: 'blue' }, operationId, members: ['agent_alice', 'agent_bob'] });
  assert.throws(() => validateGroupBotInput({ ...validated, system: 'x' }), { code: 'INVALID_INPUT' });
  assert.throws(() => validateGroupMembersInput({ members: ['agent_alice', 'agent_alice'] }), { code: 'GROUP_MEMBER_INVALID' });
  assert.throws(() => validateGroupMembersInput({ members: [] }), { code: 'GROUP_MEMBER_INVALID' });
  const body = buildGroupAgentBody(validated, DEFAULT_AGENT_MODEL, roster);
  assert.deepEqual(body.multiagent, { type: 'coordinator', agents: [{ type: 'agent', id: 'agent_alice' }, { type: 'agent', id: 'agent_bob' }] });
  assert.deepEqual(body.metadata, { qoderbot_group_v1: 'enabled' });
  assert.throws(() => buildGroupAgentBody(validated, DEFAULT_AGENT_MODEL, [roster[0]]), { code: 'INVALID_INPUT' });
});

test('normalizeAgent and projectBot distinguish groups from chats and tolerate legacy rows', () => {
  const viaMetadata = normalizeAgent(cloudAgent('agent_g', { name: 'qoderbot_g', metadata: { qoderbot_group_v1: 'enabled' } }));
  assert.equal(viaMetadata.kind, 'group');
  assert.deepEqual(viaMetadata.members, []);
  const viaMultiagent = normalizeAgent(cloudAgent('agent_g', { name: 'qoderbot_g',
    multiagent: { type: 'coordinator', agents: [{ type: 'agent', id: 'agent_alice', version: 1 }] } }));
  assert.equal(viaMultiagent.kind, 'group');
  assert.deepEqual(viaMultiagent.members, [{ botId: 'agent_alice', name: null, avatar: null, state: 'unknown' }]);
  assert.equal(normalizeAgent(cloudAgent()).kind, 'chat');
  assert.equal('members' in normalizeAgent(cloudAgent()), false);
  const legacy = projectBot({ id: 'agent_demo', name: 'abc', avatar: { shape: 'star', color: 'blue' }, group: null });
  assert.equal(legacy.kind, 'chat');
  const projected = projectBot({ ...viaMultiagent, members: [{ botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, state: 'active' }] });
  assert.equal(projected.kind, 'group');
  assert.deepEqual(projected.members, [{ botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, state: 'active' }]);
  assert.throws(() => projectBot({ ...viaMultiagent, members: [{ botId: 'agent_alice', name: null, avatar: null, state: 'gone' }] }), { code: 'CACHE_ERROR' });
});

test('group creation sends the exact coordinator body without beta header and never initializes a Session', async () => {
  const cloud = membersCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const body = groupInput();
    const result = await api(origin, '/api/bots/group', { method: 'POST', body, revision });
    assert.equal(result.status, 201);
    const bot = result.data.bot;
    assert.equal(bot.kind, 'group');
    assert.equal(bot.name, '研发群');
    assert.equal('welcomeEnabled' in bot, false);
    assert.deepEqual(bot.members, [
      { botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, state: 'active' },
      { botId: 'agent_bob', name: 'bob', avatar: { shape: 'star', color: 'blue' }, state: 'active' }]);
    assert.equal('session' in result.data, false);
    const call = cloud.calls.find(call => call.path === '/agents' && call.method === 'POST');
    assert.equal(call.headers.get('idempotency-key'), body.operationId);
    assert.equal(call.headers.get('x-qoder-beta'), null);
    // The catalog-resolved id of the Qwen4-Max entry, as listed in the real account.
    assert.deepEqual(call.body.model, { id: 'mode-6b51c5e2eee3482b95357e47b3509642', context_window: 1000000 });
    assert.deepEqual(call.body.tools, [{ type: 'agent_toolset_20260401' }]);
    assert.deepEqual(call.body.multiagent, { type: 'coordinator', agents: [{ type: 'agent', id: 'agent_alice' }, { type: 'agent', id: 'agent_bob' }] });
    assert.deepEqual(call.body.metadata, { qoderbot_group_v1: 'enabled' });
    assert.equal(call.body.name, 'qoder-group_研发群');
    assert.deepEqual(JSON.parse(call.body.description), { shape: 'star', color: 'blue', group: null });
    assert.match(call.body.system, /send_to_agent/);
    assert.match(call.body.system, /严禁以群聊 Bot 自身身份直接回答用户问题/);
    assert.match(call.body.system, /严禁复述、补充、点评或总结成员发言/);
    assert.match(call.body.system, /- alice（botId: agent_alice）/);
    assert.match(call.body.system, /- bob（botId: agent_bob）/);
    assert.equal(call.body.system.includes('研发群'), false);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/sessions').length, 0);
    const repeated = await api(origin, '/api/bots/group', { method: 'POST', body, revision });
    assert.equal(repeated.data.bot.id, bot.id);
    assert.equal(cloud.agents.length, 4);
    // Issue #134: a group has no avatar of its own. Omitting `avatar` creates the group; a
    // legacy client's valid avatar is accepted but never written to the cloud description.
    const legacy = await api(origin, '/api/bots/group', { method: 'POST', body: groupInput(['agent_alice'], { avatar: { shape: 'gem', color: 'violet' } }), revision });
    assert.equal(legacy.status, 201);
    assert.deepEqual(legacy.data.bot.avatar, { shape: 'star', color: 'blue' });
    assert.deepEqual(JSON.parse(cloud.calls.filter(call => call.path === '/agents' && call.method === 'POST').at(-1).body.description),
      { shape: 'star', color: 'blue', group: null });
    for (const override of [{ system: 'x' }, { model: 'other' }, { tools: [] }, { description: 'x' }, { mcp_servers: [] }]) {
      expectError(await api(origin, '/api/bots/group', { method: 'POST', body: { ...groupInput(), ...override }, revision }), 400, 'INVALID_INPUT');
    }
  });
});

test('list projects kind and member summaries; sidebar groups stay chat and unknown members are never asserted archived', async () => {
  const cloud = membersCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    cloud.agents[0].description = JSON.stringify({ shape: 'star', color: 'blue', group: { id: 'b936c5a0-5345-4a55-9d65-775466af1171', name: '工作' } });
    const created = await api(origin, '/api/bots/group', { method: 'POST', body: groupInput(), revision });
    const groupId = created.data.bot.id;
    // carol exists in the cloud but was never synced into the local cache.
    cloud.agents.push(cloudAgent('agent_carol', { name: 'qoderbot_carol' }));
    const updated = await api(origin, `/api/bots/${groupId}/members`, { method: 'POST', body: { members: ['agent_alice', 'agent_carol'] }, revision });
    assert.equal(updated.status, 200);
    const list = await api(origin, '/api/bots', { revision });
    const group = list.data.items.find(item => item.id === groupId);
    assert.equal(group.kind, 'group');
    assert.deepEqual(group.members, [
      { botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, state: 'active' },
      { botId: 'agent_carol', name: null, avatar: null, state: 'unknown' }]);
    const demo = list.data.items.find(item => item.id === 'agent_demo');
    assert.equal(demo.kind, 'chat');
    assert.equal('members' in demo, false);
    assert.deepEqual(demo.group, { id: 'b936c5a0-5345-4a55-9d65-775466af1171', name: '工作' });
    cloud.hooks.set('GET /agents', () => cloud.error(503));
    const stale = await api(origin, '/api/bots', { revision });
    assert.equal(stale.data.cache.stale, true);
    const staleGroup = stale.data.items.find(item => item.id === groupId);
    assert.equal(staleGroup.kind, 'group');
    // The fresh cloud list already cached carol, so the stale projection resolves it as active.
    assert.deepEqual(staleGroup.members.map(member => member.state), ['active', 'active']);
  });
});

test('members endpoint reads the authoritative roster including archived members and never asserts absence as archived', async () => {
  const cloud = membersCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const created = await api(origin, '/api/bots/group', { method: 'POST', body: groupInput(), revision });
    const groupId = created.data.bot.id;
    const before = await api(origin, `/api/bots/${groupId}/members`, { revision });
    assert.deepEqual(before.data, { members: [
      { botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, archived: false },
      { botId: 'agent_bob', name: 'bob', avatar: { shape: 'star', color: 'blue' }, archived: false }] });
    cloud.agents.find(agent => agent.id === 'agent_bob').archived_at = '2026-02-01T00:00:00Z';
    const archived = await api(origin, `/api/bots/${groupId}/members`, { revision });
    assert.deepEqual(archived.data.members[1], { botId: 'agent_bob', name: 'bob', avatar: { shape: 'star', color: 'blue' }, archived: true });
    const list = await api(origin, '/api/bots', { revision });
    assert.deepEqual(list.data.items.find(item => item.id === groupId).members[1],
      { botId: 'agent_bob', name: null, avatar: null, state: 'archived' });
    cloud.agents.splice(cloud.agents.findIndex(agent => agent.id === 'agent_alice'), 1);
    const deleted = await api(origin, `/api/bots/${groupId}/members`, { revision });
    assert.deepEqual(deleted.data.members[0], { botId: 'agent_alice', name: null, avatar: null, archived: false });
    expectError(await api(origin, '/api/bots/agent_demo/members', { revision }), 400, 'INVALID_INPUT');
  });
});

test('member updates replace only multiagent and system with OCC version and preserve all other fields', async () => {
  const cloud = membersCloud([cloudAgent('agent_carol', { name: 'qoderbot_carol' })]);
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const created = await api(origin, '/api/bots/group', { method: 'POST', body: groupInput(), revision });
    const groupId = created.data.bot.id;
    const agent = cloud.agents.find(item => item.id === groupId);
    agent.metadata = { qoderbot_group_v1: 'enabled', keep: 'yes' };
    agent.description = JSON.stringify({ shape: 'moon', color: 'cyan', group: { id: 'b936c5a0-5345-4a55-9d65-775466af1171', name: '工作' } });
    agent.skills = [{ type: 'custom', skill_id: 'skill_keep' }];
    cloud.skills.push({ id: 'skill_keep' });
    const before = structuredClone(agent);
    const result = await api(origin, `/api/bots/${groupId}/members`, { method: 'POST', body: { members: ['agent_alice', 'agent_carol'] }, revision });
    assert.equal(result.status, 200);
    assert.deepEqual(result.data.bot.members.map(member => [member.botId, member.state]), [['agent_alice', 'active'], ['agent_carol', 'active']]);
    const call = updatesOf(cloud, groupId).at(-1);
    assert.deepEqual(Object.keys(call.body).sort(), ['multiagent', 'system', 'version']);
    assert.equal(call.body.version, before.version);
    assert.deepEqual(call.body.multiagent, { type: 'coordinator', agents: [{ type: 'agent', id: 'agent_alice' }, { type: 'agent', id: 'agent_carol' }] });
    assert.match(call.body.system, /- carol（botId: agent_carol）/);
    assert.equal(call.body.system.includes('bob'), false);
    assert.equal(agent.version, before.version + 1);
    assert.equal(agent.description, before.description);
    assert.deepEqual(agent.skills, before.skills);
    assert.deepEqual(agent.metadata, before.metadata);
    assert.deepEqual(agent.tools, before.tools);
    const updatesBefore = updatesOf(cloud, groupId).length;
    const same = await api(origin, `/api/bots/${groupId}/members`, { method: 'POST', body: { members: ['agent_carol', 'agent_alice'] }, revision });
    assert.equal(same.status, 200);
    assert.equal(updatesOf(cloud, groupId).length, updatesBefore);
    const check = await api(origin, `/api/bots/${groupId}/members/check`, { method: 'POST', body: { members: ['agent_alice', 'agent_carol'] }, revision });
    assert.equal(check.data.confirmed, true);
    const wrong = await api(origin, `/api/bots/${groupId}/members/check`, { method: 'POST', body: { members: ['agent_alice'] }, revision });
    assert.equal(wrong.data.confirmed, false);
  });
});

test('OCC conflicts and missing members are definite rejections with zero automatic retries', async () => {
  const cloud = membersCloud([cloudAgent('agent_carol', { name: 'qoderbot_carol' })]);
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const created = await api(origin, '/api/bots/group', { method: 'POST', body: groupInput(), revision });
    const groupId = created.data.bot.id;
    cloud.hooks.set(`POST /agents/${groupId}`, () => cloud.error(409));
    expectError(await api(origin, `/api/bots/${groupId}/members`, { method: 'POST', body: { members: ['agent_alice'] }, revision }), 409, 'BOT_UPDATE_CONFLICT');
    assert.equal(updatesOf(cloud, groupId).length, 1);
    cloud.hooks.set(`POST /agents/${groupId}`, () => cloud.error(404));
    expectError(await api(origin, `/api/bots/${groupId}/members`, { method: 'POST', body: { members: ['agent_alice'] }, revision }), 400, 'GROUP_MEMBER_INVALID');
    assert.equal(updatesOf(cloud, groupId).length, 2);
    cloud.hooks.delete(`POST /agents/${groupId}`);
    cloud.agents.find(item => item.id === 'agent_bob').archived_at = '2026-02-01T00:00:00Z';
    expectError(await api(origin, `/api/bots/${groupId}/members`, { method: 'POST', body: { members: ['agent_alice', 'agent_bob', 'agent_carol'] }, revision }), 400, 'GROUP_MEMBER_INVALID');
    assert.equal(updatesOf(cloud, groupId).length, 2);
  });
});

test('lost update responses stay unknown until the read-only check confirms the exact roster and version', async () => {
  const cloud = membersCloud();
  let submitted = false, readsAfterSubmit = 0;
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const created = await api(origin, '/api/bots/group', { method: 'POST', body: groupInput(), revision });
    const groupId = created.data.bot.id;
    const agent = cloud.agents.find(item => item.id === groupId);
    cloud.hooks.set(`POST /agents/${groupId}`, call => {
      submitted = true;
      agent.multiagent = call.body.multiagent; agent.system = call.body.system; agent.version++;
      throw new TypeError('TEST ONLY lost response');
    });
    cloud.hooks.set(`GET /agents/${groupId}`, () => {
      if (!submitted) return;
      readsAfterSubmit++;
      if (readsAfterSubmit === 1) return cloud.error(503);
    });
    expectError(await api(origin, `/api/bots/${groupId}/members`, { method: 'POST', body: { members: ['agent_alice'] }, revision }), 502, 'UPDATE_OUTCOME_UNKNOWN');
    const cache = app.locals.configStore.snapshot().cache;
    assert.equal(cache.readBot(groupId).members.length, 2);
    const check = await api(origin, `/api/bots/${groupId}/members/check`, { method: 'POST', body: { members: ['agent_alice'] }, revision });
    assert.equal(check.data.confirmed, true);
    assert.deepEqual(check.data.bot.members.map(member => member.botId), ['agent_alice']);
    assert.equal(cache.readBot(groupId).members.length, 1);
  });
});

test('member updates share the metadata mutex with rename/archive but never block chat', async () => {
  const cloud = membersCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const created = await api(origin, '/api/bots/group', { method: 'POST', body: groupInput(), revision });
    const groupId = created.data.bot.id;
    const session = await api(origin, `/api/bots/${groupId}/session`, { method: 'POST', body: {}, revision });
    assert.equal(session.status, 200);
    const sessionId = session.data.session.id;
    // The welcome turn finished upstream; the session is idle and ready for chat.
    cloud.sessions.find(item => item.id === sessionId).status = 'idle';
    let release;
    cloud.hooks.set(`POST /agents/${groupId}`, () => new Promise(resolve => { release = resolve; }));
    const rename = api(origin, `/api/bots/${groupId}/name`, { method: 'POST', body: { name: '新群名' }, revision });
    for (let index = 0; index < 200 && !release; index++) await pause();
    assert.ok(release, 'rename reached the cloud write');
    expectError(await api(origin, `/api/bots/${groupId}/members`, { method: 'POST', body: { members: ['agent_alice'] }, revision }), 409, 'BOT_UPDATE_CONFLICT');
    expectError(await api(origin, `/api/bots/${groupId}`, { method: 'DELETE', body: {}, revision }), 409, 'BOT_BUSY');
    const sent = await api(origin, `/api/sessions/${sessionId}/messages`, { method: 'POST', ...textBody('群聊元数据写不阻断聊天'), revision });
    assert.equal(sent.status, 202);
    const agent = cloud.agents.find(item => item.id === groupId);
    agent.name = 'qoder-group_新群名'; agent.version += 1;
    release(cloud.json({ ...agent }));
    assert.equal((await rename).status, 200);
  });
});

// Issue #130: a group Bot is named `qoder-group_<display name>` in the cloud, a chat Bot stays
// `qoderbot_<display name>`. The BFF still exposes the display name only.
test('a group Bot is created, read and listed under the qoder-group_ prefix while chats keep qoderbot_', async () => {
  const cloud = membersCloud();
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const created = await api(origin, '/api/bots/group', { method: 'POST', body: groupInput(), revision });
    const groupId = created.data.bot.id;
    const agent = cloud.agents.find(item => item.id === groupId);
    assert.equal(agent.name, 'qoder-group_研发群');
    assert.equal(created.data.bot.name, '研发群');
    assert.equal(created.data.bot.kind, 'group');
    assert.equal(app.locals.configStore.snapshot().cache.readBot(groupId).name, '研发群');
    const list = await api(origin, '/api/bots', { revision });
    const listed = list.data.items.find(bot => bot.id === groupId);
    assert.deepEqual([listed.name, listed.kind], ['研发群', 'group']);
    assert.deepEqual(list.data.items.filter(bot => bot.kind === 'group').map(bot => bot.name), ['研发群']);
    assert.deepEqual(list.data.items.filter(bot => bot.kind === 'chat').map(bot => bot.name).sort(), ['alice', 'bob', 'demo']);
    const chat = await api(origin, '/api/bots', { method: 'POST', body: { name: '普通机器人', system: 'TEST ONLY', operationId: randomUUID() }, revision });
    assert.equal(chat.status, 201);
    assert.equal(cloud.agents.find(item => item.id === chat.data.bot.id).name, 'qoderbot_普通机器人');
    assert.equal(chat.data.bot.name, '普通机器人');
  });
});

test('group rename writes exactly [name, version] with the qoder-group_ prefix and never touches system', async () => {
  const cloud = membersCloud();
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const created = await api(origin, '/api/bots/group', { method: 'POST', body: groupInput(), revision });
    const groupId = created.data.bot.id;
    // A group system prompt that happens to equal a chat default prompt must still survive.
    cloud.agents.find(item => item.id === groupId).system = '你是研发群，可以完成各种各样的任务。';
    const before = structuredClone(cloud.agents.find(item => item.id === groupId));
    const result = await api(origin, `/api/bots/${groupId}/name`, { method: 'POST', body: { name: ' 新群名 ' }, revision });
    assert.equal(result.status, 200);
    assert.deepEqual(result.data, { bot: { ...created.data.bot, name: '新群名' } });
    assert.deepEqual(updatesOf(cloud, groupId).at(-1).body, { name: 'qoder-group_新群名', version: before.version });
    assert.deepEqual(cloud.agents.find(item => item.id === groupId), { ...before, name: 'qoder-group_新群名', version: before.version + 1 });
    assert.equal(app.locals.configStore.snapshot().cache.readBot(groupId).name, '新群名');
    // Renaming a group to its current display name is confirmed without any cloud write.
    const writes = updatesOf(cloud, groupId).length;
    const same = await api(origin, `/api/bots/${groupId}/name`, { method: 'POST', body: { name: '新群名' }, revision });
    assert.equal(same.status, 200);
    assert.equal(same.data.bot.name, '新群名');
    assert.equal(updatesOf(cloud, groupId).length, writes);
    // The read-only check confirms against the exact prefixed cloud name.
    const confirmed = await api(origin, `/api/bots/${groupId}/name/check`, { method: 'POST', body: { name: '新群名' }, revision });
    assert.equal(confirmed.data.confirmed, true);
    assert.equal(confirmed.data.bot.name, '新群名');
    const mismatch = await api(origin, `/api/bots/${groupId}/name/check`, { method: 'POST', body: { name: '研发群' }, revision });
    assert.equal(mismatch.data.confirmed, false);
    assert.equal(updatesOf(cloud, groupId).length, writes);
  });
});

test('renaming a group created before Issue #130 moves its historical qoderbot_ name to qoder-group_', async () => {
  const cloud = membersCloud();
  const historical = (id, name) => cloudAgent(id, { name: `qoderbot_${name}`, system: 'TEST ONLY coordinator prompt',
    tools: [{ type: 'agent_toolset_20260401' }],
    multiagent: { type: 'coordinator', agents: [{ type: 'agent', id: 'agent_alice' }] },
    metadata: { qoderbot_group_v1: 'enabled' } });
  cloud.agents.push(historical('agent_legacy_group', '旧群'), historical('agent_via_multiagent_only', '仅多智能体'));
  cloud.agents.find(item => item.id === 'agent_via_multiagent_only').metadata = {};
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    // Recovery and listing stay read-only: historical names are shown as is, none is rewritten.
    const list = await api(origin, '/api/bots', { revision });
    const shown = Object.fromEntries(list.data.items.map(bot => [bot.id, [bot.name, bot.kind]]));
    assert.deepEqual(shown.agent_legacy_group, ['旧群', 'group']);
    assert.deepEqual(shown.agent_via_multiagent_only, ['仅多智能体', 'group']);
    assert.equal(cloud.agents.find(item => item.id === 'agent_legacy_group').name, 'qoderbot_旧群');
    assert.equal(cloud.calls.some(call => call.method === 'POST' && /^\/agents\/[^/]+$/.test(call.path)), false);
    const result = await api(origin, '/api/bots/agent_legacy_group/name', { method: 'POST', body: { name: '新群名' }, revision });
    assert.equal(result.status, 200);
    assert.deepEqual([result.data.bot.name, result.data.bot.kind], ['新群名', 'group']);
    assert.deepEqual(updatesOf(cloud, 'agent_legacy_group').at(-1).body, { name: 'qoder-group_新群名', version: 1 });
    assert.equal(cloud.agents.find(item => item.id === 'agent_legacy_group').name, 'qoder-group_新群名');
    // The same display name as the historical one is not a no-op for a different cloud name.
    const sameDisplay = await api(origin, '/api/bots/agent_via_multiagent_only/name', { method: 'POST', body: { name: '仅多智能体' }, revision });
    assert.equal(sameDisplay.status, 200);
    assert.equal(sameDisplay.data.bot.name, '仅多智能体');
    assert.deepEqual(updatesOf(cloud, 'agent_via_multiagent_only').at(-1).body, { name: 'qoder-group_仅多智能体', version: 1 });
    const check = await api(origin, '/api/bots/agent_legacy_group/name/check', { method: 'POST', body: { name: '新群名' }, revision });
    assert.equal(check.data.confirmed, true);
    assert.equal(cloud.calls.some(call => call.method === 'POST' && call.path === '/sessions'), false);
  });
});

test('an unknown group rename is confirmed only by a cloud name that matches the exact qoder-group_ prefix', async () => {
  const cloud = membersCloud();
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const cache = app.locals.configStore.snapshot().cache;
    const created = await api(origin, '/api/bots/group', { method: 'POST', body: groupInput(), revision });
    const groupId = created.data.bot.id;
    // The write never reached the cloud: the precise re-read still shows the old name.
    cloud.hooks.set(`POST /agents/${groupId}`, () => { throw new TypeError('TEST ONLY unknown'); });
    expectError(await api(origin, `/api/bots/${groupId}/name`, { method: 'POST', body: { name: '新群名' }, revision }), 502, 'UPDATE_OUTCOME_UNKNOWN');
    assert.equal(cache.readBot(groupId).name, '研发群');
    assert.equal(updatesOf(cloud, groupId).length, 1);
    // A same-display-name cloud value under the historical chat prefix is not the write that was sent.
    cloud.hooks.set(`GET /agents/${groupId}`, () => cloud.json({ ...cloud.agents.find(item => item.id === groupId),
      name: 'qoderbot_新群名', version: 2 }));
    const chatPrefixed = await api(origin, `/api/bots/${groupId}/name/check`, { method: 'POST', body: { name: '新群名' }, revision });
    assert.equal(chatPrefixed.status, 200);
    assert.equal(chatPrefixed.data.confirmed, false);
    // Neither is a bare or doubly prefixed name.
    cloud.hooks.set(`GET /agents/${groupId}`, () => cloud.json({ ...cloud.agents.find(item => item.id === groupId),
      name: 'qoder-group_qoder-group_新群名', version: 2 }));
    assert.equal((await api(origin, `/api/bots/${groupId}/name/check`, { method: 'POST', body: { name: '新群名' }, revision })).data.confirmed, false);
    cloud.hooks.set(`GET /agents/${groupId}`, () => cloud.json({ ...cloud.agents.find(item => item.id === groupId), name: '新群名', version: 2 }));
    assert.equal((await api(origin, `/api/bots/${groupId}/name/check`, { method: 'POST', body: { name: '新群名' }, revision })).data.confirmed, false);
    assert.equal(cache.readBot(groupId).name, '研发群');
    // Only the exact sent name confirms; the check itself never writes.
    cloud.agents.find(item => item.id === groupId).name = 'qoder-group_新群名';
    cloud.agents.find(item => item.id === groupId).version = 2;
    cloud.hooks.delete(`GET /agents/${groupId}`);
    const confirmed = await api(origin, `/api/bots/${groupId}/name/check`, { method: 'POST', body: { name: '新群名' }, revision });
    assert.equal(confirmed.data.confirmed, true);
    assert.equal(confirmed.data.bot.name, '新群名');
    assert.equal(cache.readBot(groupId).name, '新群名');
    assert.equal(updatesOf(cloud, groupId).length, 1);
    // A lost acknowledgement whose write did land is confirmed by one fresh read, with no second write.
    const agent = cloud.agents.find(item => item.id === groupId);
    cloud.hooks.set(`POST /agents/${groupId}`, call => {
      agent.name = call.body.name; agent.system = call.body.system ?? agent.system; agent.version++;
      throw new TypeError('TEST ONLY lost response');
    });
    const lost = await api(origin, `/api/bots/${groupId}/name`, { method: 'POST', body: { name: '最终群名' }, revision });
    assert.equal(lost.status, 200);
    assert.equal(lost.data.bot.name, '最终群名');
    assert.equal(agent.name, 'qoder-group_最终群名');
    assert.equal(updatesOf(cloud, groupId).length, 2);
  });
});

test('archiving a group archives only the coordinator and keeps every member bot intact', async () => {
  const cloud = membersCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const created = await api(origin, '/api/bots/group', { method: 'POST', body: groupInput(), revision });
    const groupId = created.data.bot.id;
    const archived = await api(origin, `/api/bots/${groupId}`, { method: 'DELETE', body: {}, revision });
    assert.deepEqual(archived.data, { botId: groupId, archived: true });
    assert.equal(cloud.agents.find(item => item.id === 'agent_alice').archived_at, null);
    assert.equal(cloud.agents.find(item => item.id === 'agent_bob').archived_at, null);
    const list = await api(origin, '/api/bots', { revision });
    assert.deepEqual(list.data.items.map(item => item.id).sort(), ['agent_alice', 'agent_bob', 'agent_demo']);
    expectError(await api(origin, `/api/bots/${groupId}/members`, { method: 'POST', body: { members: ['agent_alice'] }, revision }), 410, 'BOT_ARCHIVED');
  });
});

test('group creation and member updates reject invalid rosters, names and operation IDs', async () => {
  const cloud = membersCloud();
  cloud.agents.push(cloudAgent('agent_foreign', { name: 'foreign-bot' }),
    // Issue #130: a qoder-group_ Agent that is not a group by its structured signals.
    cloudAgent('agent_foreign_group_name', { name: 'qoder-group_外来' }),
    cloudAgent('agent_infix_group_name', { name: 'abc_qoder-group_def' }),
    cloudAgent('agent_unflagged_group_name', { name: 'qoderbot_非群聊' }),
    cloudAgent('agent_new_group', { name: 'qoder-group_新群', ...coordinator() }),
    cloudAgent('agent_legacy_group', { name: 'qoderbot_旧群', ...coordinator() }));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const created = await api(origin, '/api/bots/group', { method: 'POST', body: groupInput(), revision });
    const groupId = created.data.bot.id;
    const invalidRosters = [[], ['agent_alice', 'agent_alice'], Array.from({ length: 11 }, (_, index) => `agent_m${index}`),
      [42], ['agent_missing'], ['agent_foreign'], ['agent_alice', groupId],
      ['agent_new_group'], ['agent_legacy_group'], ['agent_foreign_group_name'], ['agent_infix_group_name'],
      ['agent_alice', 'agent_foreign_group_name']];
    const agentWrites = () => cloud.calls.filter(call => call.method === 'POST' && /^\/agents\/[^/]+$/.test(call.path)).length;
    const beforeInvalid = agentWrites();
    for (const members of invalidRosters) {
      expectError(await api(origin, '/api/bots/group', { method: 'POST', body: groupInput(members), revision }), 400, 'GROUP_MEMBER_INVALID');
    }
    // A rejected roster never reaches a cloud write, and no name is rewritten to "fix" a prefix.
    assert.equal(agentWrites(), beforeInvalid);
    assert.equal(cloud.agents.find(item => item.id === 'agent_legacy_group').name, 'qoderbot_旧群');
    assert.equal(cloud.agents.find(item => item.id === 'agent_foreign_group_name').name, 'qoder-group_外来');
    cloud.agents.find(item => item.id === 'agent_bob').archived_at = '2026-02-01T00:00:00Z';
    expectError(await api(origin, '/api/bots/group', { method: 'POST', body: groupInput(['agent_alice', 'agent_bob']), revision }), 400, 'GROUP_MEMBER_INVALID');
    for (const override of [{ name: '' }, { name: 'x'.repeat(101) }, { name: 'bad\u0000name' }, { operationId: 'not-uuid' }, { avatar: { shape: 'evil', color: 'blue' } },
      // #134: a legacy avatar is optional but still whitelist-checked when sent.
      { avatar: null }, { avatar: { shape: 'star', color: 'nope' } }, { avatar: { shape: 'star' } }, { avatar: { shape: 'star', color: 'blue', group: 'x' } }]) {
      expectError(await api(origin, '/api/bots/group', { method: 'POST', body: { ...groupInput(), ...override }, revision }), 400, 'INVALID_INPUT');
    }
    expectError(await api(origin, '/api/bots/group', { method: 'POST', body: { name: 'x', members: ['agent_alice'] }, revision }), 400, 'INVALID_INPUT');
    expectError(await api(origin, '/api/bots/agent_demo/members', { method: 'POST', body: { members: ['agent_alice'] }, revision }), 400, 'INVALID_INPUT');
    expectError(await api(origin, `/api/bots/${groupId}/members`, { method: 'POST', body: { members: ['agent_alice'], version: 9 }, revision }), 400, 'INVALID_INPUT');
    const check = await api(origin, `/api/bots/${groupId}/members/check`, { method: 'POST', body: { members: ['agent_alice', 'agent_bob'] }, revision });
    assert.equal(check.data.confirmed, false);
  });
});

test('late member-update callbacks cannot write across a PAT switch', async () => {
  const cloud = membersCloud();
  let release;
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const created = await api(origin, '/api/bots/group', { method: 'POST', body: groupInput(), revision });
    const groupId = created.data.bot.id;
    cloud.hooks.set('GET /agents', call => call.headers.get('authorization') === 'Bearer test-only-pat-b'
      ? cloud.json({ data: [], has_more: false, next_page: null }) : undefined);
    cloud.hooks.set(`POST /agents/${groupId}`, () => new Promise(resolve => { release = resolve; }));
    const pending = api(origin, `/api/bots/${groupId}/members`, { method: 'POST', body: { members: ['agent_alice'] }, revision });
    for (let index = 0; index < 200 && !release; index++) await pause();
    assert.ok(release, 'update reached the cloud write');
    const switched = await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat-b' } });
    assert.equal(switched.status, 200);
    release(cloud.json({ ...cloud.agents.find(item => item.id === groupId), version: 2 }));
    const result = await pending;
    assert.equal(result.data.error.code, 'CONFIG_CHANGED');
    const cache = app.locals.configStore.snapshot().cache;
    assert.equal(cache.readBot(groupId), null);
  });
});

test('createGroupBot unknown creation outcome keeps the operation discipline without auto resend', async () => {
  const cloud = membersCloud();
  cloud.hooks.set('POST /agents', () => cloud.json({ type: 'agent' }));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await api(origin, '/api/bots/group', { method: 'POST', body: groupInput(), revision });
    expectError(result, 502, 'CREATE_OUTCOME_UNKNOWN');
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/agents').length, 1);
  });
});

test('a corrupted upstream roster with duplicate IDs never passes as a no-write or confirmed set', async () => {
  const cloud = membersCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const created = await api(origin, '/api/bots/group', { method: 'POST', body: groupInput(), revision });
    const groupId = created.data.bot.id;
    const agent = cloud.agents.find(item => item.id === groupId);
    agent.multiagent = { type: 'coordinator', agents: [{ type: 'agent', id: 'agent_alice' }, { type: 'agent', id: 'agent_alice' }] };
    const updated = await api(origin, `/api/bots/${groupId}/members`, { method: 'POST', body: { members: ['agent_alice', 'agent_bob'] }, revision });
    assert.equal(updated.status, 200);
    assert.equal(updatesOf(cloud, groupId).length, 1);
    assert.deepEqual(updated.data.bot.members.map(member => member.botId), ['agent_alice', 'agent_bob']);
    // A later external corruption with duplicate IDs and a higher version must not confirm.
    agent.multiagent = { type: 'coordinator', agents: [{ type: 'agent', id: 'agent_alice' }, { type: 'agent', id: 'agent_alice' }] };
    agent.version++;
    const check = await api(origin, `/api/bots/${groupId}/members/check`, { method: 'POST', body: { members: ['agent_alice', 'agent_bob'] }, revision });
    assert.equal(check.data.confirmed, false);
  });
});