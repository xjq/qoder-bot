import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const origin = 'http://127.0.0.1:8088';
function windowFixture() {
  const window = new EventEmitter();
  window.isDestroyed = () => false;
  const wc = new EventEmitter();
  wc.isDestroyed = () => false;
  wc.mainFrame = { url: `${origin}/index.html` };
  wc.sent = [];
  wc.send = (channel, payload) => wc.sent.push({ channel, payload });
  window.webContents = wc;
  return window;
}
async function setup(t, overrides = {}) {
  const window = windowFixture();
  const handlers = new Map();
  const ipcMain = { handle(channel, handler) { handlers.set(channel, handler); }, removeHandler(channel) { handlers.delete(channel); } };
  const calls = [];
  const runtime = {
    async execute(method, input, options) { calls.push({ method, input, options }); return { data: { value: 'normalized' }, revision: 'rev-one' }; },
    subscribe() { return Promise.resolve(); },
    ...overrides,
  };
  const { installBusinessIpc } = await import('../src/ipc.mjs');
  const installed = installBusinessIpc({ ipcMain, runtime, getWindow: () => window, origin });
  t.after(() => installed.close());
  const event = () => ({ sender: window.webContents, senderFrame: window.webContents.mainFrame });
  const business = (method, input, extra = {}) => handlers.get(`qoderbot:${method}`)(event(), { requestId: randomUUID(), revision: 'rev-one', input, ...extra });
  return { handlers, calls, business };
}
function rejected(result, code = 'INVALID_INPUT') {
  assert.equal(result.ok, false);
  assert.equal(result.error.code, code);
}
const groupBot = { id: 'agent_group', name: '研发群', avatar: { shape: 'star', color: 'blue' }, group: null, kind: 'group',
  members: [{ botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, state: 'active' }] };

test('group channels are registered and forward exact inputs to the shared runtime', async t => {
  const f = await setup(t);
  for (const method of ['createGroupBot', 'getGroupMembers', 'updateGroupMembers', 'checkGroupMembers']) {
    assert.ok(f.handlers.has(`qoderbot:${method}`), method);
  }
  const operationId = randomUUID();
  const created = await f.business('createGroupBot', { name: '研发群', avatar: { shape: 'star', color: 'blue' }, operationId, members: ['agent_alice', 'agent_bob'] });
  assert.equal(created.ok, true);
  assert.equal(f.calls.at(-1).method, 'createGroupBot');
  assert.deepEqual(f.calls.at(-1).input, { name: '研发群', avatar: { shape: 'star', color: 'blue' }, operationId, members: ['agent_alice', 'agent_bob'] });
  assert.equal(f.calls.at(-1).options.revision, 'rev-one');
  await f.business('getGroupMembers', { botId: 'agent_group' });
  assert.equal(f.calls.at(-1).method, 'getGroupMembers');
  await f.business('updateGroupMembers', { botId: 'agent_group', members: ['agent_alice'] });
  assert.deepEqual(f.calls.at(-1).input, { botId: 'agent_group', members: ['agent_alice'] });
  await f.business('checkGroupMembers', { botId: 'agent_group', members: ['agent_alice'] });
  assert.equal(f.calls.at(-1).method, 'checkGroupMembers');
});

test('group bot projections and member rosters pass through the IPC envelope unchanged', async t => {
  const f = await setup(t, { execute: async method => ({ data: method === 'getGroupMembers'
    ? { members: [{ botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, archived: false }] }
    : { bot: groupBot }, revision: 'rev-one' }) });
  const created = await f.business('createGroupBot', { name: '研发群', avatar: { shape: 'star', color: 'blue' }, operationId: randomUUID(), members: ['agent_alice'] });
  assert.deepEqual(created.data, { bot: groupBot });
  const roster = await f.business('getGroupMembers', { botId: 'agent_group' });
  assert.deepEqual(roster.data, { members: [{ botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, archived: false }] });
});

test('group inputs reject malformed rosters, identifiers and overrides before reaching the runtime', async t => {
  const f = await setup(t);
  const operationId = randomUUID();
  const valid = { name: '研发群', operationId, members: ['agent_alice'] };
  const badRosters = [undefined, null, 'agent_alice', [],
    Array.from({ length: 11 }, (_, index) => `agent_${index}`), [42], [null], [''], ['agent alice'], ['agent/alice'], ['agent\\alice'], ['a'.repeat(16001)]];
  for (const members of badRosters) {
    rejected(await f.business('createGroupBot', { ...valid, members }));
    rejected(await f.business('updateGroupMembers', { botId: 'agent_group', members }));
    rejected(await f.business('checkGroupMembers', { botId: 'agent_group', members }));
  }
  rejected(await f.business('createGroupBot', { ...valid, operationId: 'not-uuid' }));
  rejected(await f.business('createGroupBot', { ...valid, system: 'override' }));
  rejected(await f.business('createGroupBot', { ...valid, model: 'override' }));
  // #134: a group has no avatar of its own, so createGroupBot accepts an input without one;
  // an avatar that is sent is still checked as a {shape, color} object (its values are
  // checked against the catalog by the shared core, as for a chat Bot).
  const withoutAvatar = { name: '研发群', operationId: randomUUID(), members: ['agent_alice'] };
  const omitted = await f.business('createGroupBot', withoutAvatar);
  assert.equal(omitted.ok, true);
  assert.equal(f.calls.at(-1).method, 'createGroupBot');
  assert.equal(f.calls.at(-1).input, withoutAvatar);
  // A chat Bot is unchanged: its avatar is still required.
  rejected(await f.business('createBot', { name: '甲', system: '你是甲。', operationId: randomUUID() }));
  const legacy = await f.business('createGroupBot', { ...withoutAvatar, operationId: randomUUID(), avatar: { shape: 'gem', color: 'violet' } });
  assert.equal(legacy.ok, true);
  assert.equal(f.calls.at(-1).input.avatar.shape, 'gem');
  const rejectedAt = f.calls.length;
  for (const avatar of [null, 'star', [], { shape: 'star' }, { shape: 'star', color: 'blue', extra: 'x' }]) {
    rejected(await f.business('createGroupBot', { ...withoutAvatar, operationId: randomUUID(), avatar }));
  }
  assert.equal(f.calls.length, rejectedAt);
  rejected(await f.business('updateGroupMembers', { botId: 'agent_group', members: ['agent_alice'], version: 9 }));
  rejected(await f.business('getGroupMembers', { botId: 'agent group' }));
  rejected(await f.business('getGroupMembers', {}));
  assert.equal(f.calls.length, rejectedAt, 'invalid group inputs must never reach the runtime');
});

// C162: full desktop chain — real preload bridge → real IPC whitelist → shared runtime stub.
test('group operations and speaker frames traverse the real preload bridge end to end', async t => {
  const pause = () => new Promise(resolve => setImmediate(resolve));
  const window = windowFixture();
  const handlers = new Map();
  const ipcMain = { handle(channel, handler) { handlers.set(channel, handler); }, removeHandler(channel) { handlers.delete(channel); } };
  const calls = [], subscriptions = [];
  const runtime = {
    async execute(method, input, options) { calls.push({ method, input, options }); return { data: { bot: groupBot }, revision: 'rev-one' }; },
    subscribe(sessionId, options) { subscriptions.push({ sessionId, ...options }); return new Promise(resolve => { subscriptions.at(-1).resolve = resolve; }); },
  };
  const { installBusinessIpc } = await import('../src/ipc.mjs');
  const installed = installBusinessIpc({ ipcMain, runtime, getWindow: () => window, origin });
  t.after(() => installed.close());
  const event = () => ({ sender: window.webContents, senderFrame: window.webContents.mainFrame });
  let api;
  runInNewContext(readFileSync(new URL('../src/preload.cjs', import.meta.url), 'utf8'), {
    require(name) {
      assert.equal(name, 'electron');
      return {
        ipcRenderer: {
          // contextBridge structured-clones across worlds; mirror that serialization boundary here.
          invoke: (channel, payload) => handlers.get(channel)(event(), JSON.parse(JSON.stringify(payload))),
          on() {}, removeListener() {},
        },
        contextBridge: { exposeInMainWorld(name, value) { assert.equal(name, 'qoderbot'); api = value; } },
      };
    },
    window: { addEventListener() {} },
    document: { documentElement: { dataset: {} } },
    process: { platform: 'win32' },
  });
  assert.ok(api, 'preload bridge must load against the real IPC surface');
  const options = () => ({ requestId: randomUUID(), revision: 'rev-one' });
  const operationId = randomUUID();
  const createInput = { name: '研发群', avatar: { shape: 'star', color: 'blue' }, operationId, members: ['agent_alice', 'agent_bob'] };
  const created = await api.createGroupBot(createInput, options());
  assert.equal(created.ok, true);
  assert.deepEqual(created.data, { bot: groupBot });
  assert.equal(calls.at(-1).method, 'createGroupBot');
  assert.deepEqual(calls.at(-1).input, createInput);
  assert.equal(calls.at(-1).options.revision, 'rev-one');
  await api.getGroupMembers({ botId: 'agent_group' }, options());
  assert.equal(calls.at(-1).method, 'getGroupMembers');
  await api.updateGroupMembers({ botId: 'agent_group', members: ['agent_alice'] }, options());
  assert.deepEqual(calls.at(-1).input, { botId: 'agent_group', members: ['agent_alice'] });
  await api.checkGroupMembers({ botId: 'agent_group', members: ['agent_alice'] }, options());
  assert.equal(calls.at(-1).method, 'checkGroupMembers');
  const callCount = calls.length;
  rejected(await api.updateGroupMembers({ botId: 'agent_group', members: [] }, options()));
  rejected(await api.createGroupBot({ ...createInput, system: 'override' }, options()));
  assert.equal(calls.length, callCount, 'invalid group inputs must never reach the runtime');

  const subscriptionId = randomUUID();
  const subscribed = await api.subscribe({ sessionId: 'session-one' }, { subscriptionId, revision: 'rev-one' });
  assert.equal(subscribed.ok, true);
  await pause();
  const stream = subscriptions[0];
  const speaker = { botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, archived: false };
  const delivered = stream.onEvent({ event: { type: 'message.complete', sessionId: 'session-one',
    message: { id: 'evt_a', sessionId: 'session-one', role: 'assistant', text: 'hi', images: [], createdAt: null, speaker } }, frameId: 'evt_a' });
  await pause();
  const packet = window.webContents.sent.find(entry => entry.payload.kind === 'frame').payload;
  assert.equal(packet.subscriptionId, subscriptionId);
  assert.equal(packet.sessionId, 'session-one');
  assert.deepEqual(packet.frame.event.message.speaker, speaker);
  const acked = await api.acknowledge({ subscriptionId, sequence: packet.sequence });
  assert.equal(acked.ok, true);
  await delivered;
  stream.resolve();
  await pause();
  const end = window.webContents.sent.find(entry => entry.payload.kind === 'end').payload;
  assert.equal(end.result.ok, true);

  const badSubscription = randomUUID();
  await api.subscribe({ sessionId: 'session-one' }, { subscriptionId: badSubscription, revision: 'rev-one' });
  await pause();
  const badStream = subscriptions[1];
  const rejectedDelivery = badStream.onEvent({ event: { type: 'message.complete', sessionId: 'session-one',
    message: { id: 'evt_b', sessionId: 'session-one', role: 'assistant', text: 'hi', images: [], createdAt: null,
      speaker: { botId: 'agent_alice', name: 'alice', avatar: null } } }, frameId: 'evt_b' });
  await rejectedDelivery.catch(() => {});
  await pause();
  const badEnd = window.webContents.sent.filter(entry => entry.payload.kind === 'end').at(-1).payload;
  assert.equal(badEnd.subscriptionId, badSubscription);
  assert.equal(badEnd.result.ok, false);
  assert.equal(badEnd.result.error.code, 'INVALID_INPUT');
});

// Issue #136: the full desktop chain for the group collage — the real preload.cjs → the real
// restricted IPC → the real shared runtime → a simulated QCA, under both platform markers. Nothing
// between the renderer bridge and the upstream write is stubbed, so this is where "a group is
// created without an avatar of its own and its members' avatars reach the renderer" is asserted.
async function groupChain(t, platform) {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createBusinessRuntime } = await import('../../server/runtime.mjs');
  const { openPatCache } = await import('../../server/cache-store.mjs');
  const { createQcaClient } = await import('../../server/qca-client.mjs');
  const { installBusinessIpc } = await import('../src/ipc.mjs');
  const { mockCloud, cloudAgent } = await import('../../server/test/helpers.mjs');

  const cloud = mockCloud();
  // Two chat Bots to build a group from, each with a self-chosen avatar. 阿甲 keeps a gem/violet
  // pair: the value the cloud description of a group created before Issue #134 still holds.
  cloud.state.agents.push(
    cloudAgent('agent_alice', { name: 'qoderbot_阿甲', description: '{"shape":"gem","color":"violet"}' }),
    cloudAgent('agent_bob', { name: 'qoderbot_阿乙', description: '{"shape":"bunny","color":"orange"}' }),
  );
  const directory = await mkdtemp(join(tmpdir(), 'qoderbot-desktop-group-avatar-'));
  let storedPat = null;
  let cache = null;
  let installed = null;
  const runtime = createBusinessRuntime({
    credentials: { read: async () => storedPat, save: async pat => { storedPat = pat; }, remove: async () => { storedPat = null; } },
    openCache: pat => { cache = openPatCache({ cacheDir: join(directory, pat.slice(-6)), pat }); return cache; },
    clientFor: (pat, signal) => createQcaClient({ fetchImpl: cloud.fetch, baseUrl: 'https://api.qoder.com/api/v1/cloud', pat, signal, timeoutMs: 5000 }),
    randomUUID,
    hashPrompt: text => 'hash-' + String(text).length,
  });
  const window = windowFixture();
  window.addEventListener = window.addListener.bind(window);
  const handlers = new Map();
  const ipcMain = { handle: (channel, handler) => handlers.set(channel, handler), removeHandler: channel => handlers.delete(channel) };
  installed = installBusinessIpc({ ipcMain, runtime, getWindow: () => window, origin });
  const document = { documentElement: { dataset: {} } };
  const exposed = {};
  runInNewContext(readFileSync(new URL('../src/preload.cjs', import.meta.url), 'utf8'), {
    require(name) {
      assert.equal(name, 'electron');
      return {
        contextBridge: { exposeInMainWorld: (key, value) => { exposed.name = key; exposed.value = value; } },
        ipcRenderer: {
          // contextBridge structured-clones across worlds; mirror that serialization boundary here.
          invoke: (channel, payload) => handlers.get(channel)(event(), JSON.parse(JSON.stringify(payload))),
          on() {}, removeListener() {},
        },
      };
    },
    window, document, process: { platform },
  });
  // DOMContentLoaded is where the preload writes its platform markers.
  window.emit('DOMContentLoaded');
  assert.equal(exposed.name, 'qoderbot');
  assert.ok(Object.isFrozen(exposed.value), `${platform}: the bridge stays frozen`);
  for (const method of ['createGroupBot', 'getGroupMembers', 'updateGroupMembers', 'checkGroupMembers']) {
    assert.equal(typeof exposed.value[method], 'function', `${platform}: ${method} missing`);
  }
  const configured = async () => {
    const result = await exposed.value.configure({ pat: 'synthetic-pat-1234567890' }, { requestId: randomUUID() });
    assert.equal(result.ok, true, JSON.stringify(result));
    return result.revision;
  };
  const agentWrites = () => cloud.state.calls.filter(call => call.method === 'POST' && call.path === '/agents');
  const groupWrites = groupId => cloud.state.calls.filter(call => call.method === 'POST' && call.path === `/agents/${groupId}`);
  return { bridge: exposed.value, cloud, document, configured, agentWrites, groupWrites };
  function event() { return { sender: window.webContents, senderFrame: window.webContents.mainFrame }; }
}

const DEFAULT_DESCRIPTION = { shape: 'star', color: 'blue', group: null };

test('#136 full chain on win32 and darwin: a group is created without an avatar and its cloud description is always the default', async t => {
  for (const platform of ['win32', 'darwin']) {
    const f = await groupChain(t, platform);
    assert.equal(f.document.documentElement.dataset.platform, platform);
    assert.equal('mac' in f.document.documentElement.dataset, platform === 'darwin', `${platform}: data-mac marker`);
    const revision = await f.configured();
    const options = () => ({ requestId: randomUUID(), revision });
    const input = () => ({ name: '研发群', operationId: randomUUID(), members: ['agent_alice', 'agent_bob'] });

    // The renderer since Issue #134 sends no avatar at all.
    const draft = input();
    const created = await f.bridge.createGroupBot(draft, options());
    assert.equal(created.ok, true, JSON.stringify(created));
    assert.equal(created.data.bot.kind, 'group');
    assert.equal(created.data.bot.name, '研发群');
    assert.equal('session' in created.data, false);
    assert.deepEqual(created.data.bot.members.map(member => member.botId), ['agent_alice', 'agent_bob']);
    assert.deepEqual(f.agentWrites().at(-1).body.description, JSON.stringify(DEFAULT_DESCRIPTION));
    assert.equal(f.agentWrites().at(-1).headers.get('idempotency-key'), draft.operationId);
    assert.equal(f.agentWrites().at(-1).body.name, 'qoder-group_研发群');

    // A legacy client's valid avatar is ignored: the description written upstream stays the default.
    const legacy = await f.bridge.createGroupBot({ ...input(), avatar: { shape: 'gem', color: 'violet' } }, options());
    assert.equal(legacy.ok, true, JSON.stringify(legacy));
    assert.equal(legacy.data.bot.kind, 'group');
    assert.equal(JSON.stringify(legacy.data.bot.avatar).includes('gem'), false);
    assert.deepEqual(JSON.parse(f.agentWrites().at(-1).body.description), DEFAULT_DESCRIPTION);
    assert.equal(f.agentWrites().length, 2, 'one Agent per creation');

    // A malformed or non-whitelisted avatar never reaches the cloud.
    const writes = f.agentWrites().length;
    const calls = f.cloud.state.calls.length;
    for (const avatar of [null, 'star', [], { shape: 'star' }, { shape: 'gem', color: 'violet', extra: 'x' },
      { shape: '<script>alert(1)</script>', color: 'blue' }, { shape: 'star', color: 'not-a-color' }]) {
      rejected(await f.bridge.createGroupBot({ ...input(), avatar }, options()));
    }
    assert.equal(f.cloud.state.calls.length, calls, 'an invalid avatar must never reach the cloud');
    assert.equal(f.agentWrites().length, writes);
    // A chat Bot is unchanged: its avatar is still required at the bridge.
    rejected(await f.bridge.createBot({ name: '甲', system: '你是甲。', operationId: randomUUID() }, options()));
    rejected(await f.bridge.createGroupBot({ ...input(), operationId: 'not-a-uuid' }, options()));
    rejected(await f.bridge.createGroupBot({ ...input(), members: [] }, options()));
    assert.equal(f.cloud.state.calls.length, calls, 'a rejected input must never reach the cloud');

    // A chat Bot keeps its own avatar: what the dialog picks is what the cloud receives.
    const chat = await f.bridge.createBot({ name: '丙', system: '你是丙。', operationId: randomUUID(), avatar: { shape: 'gem', color: 'violet' } }, options());
    assert.equal(chat.ok, true, JSON.stringify(chat));
    assert.equal(chat.data.bot.kind, 'chat');
    assert.deepEqual(JSON.parse(f.agentWrites().at(-1).body.description), { shape: 'gem', color: 'violet', group: null });
  }
});

test('#136 member avatars cross the IPC envelope unchanged, and a member write keeps the group free of an avatar', async t => {
  for (const platform of ['win32', 'darwin']) {
    const f = await groupChain(t, platform);
    const revision = await f.configured();
    const options = () => ({ requestId: randomUUID(), revision });
    const created = await f.bridge.createGroupBot({ name: '研发群', operationId: randomUUID(), members: ['agent_alice', 'agent_bob'] }, options());
    assert.equal(created.ok, true, JSON.stringify(created));
    const groupId = created.data.bot.id;

    const roster = await f.bridge.getGroupMembers({ botId: groupId }, options());
    assert.equal(roster.ok, true, JSON.stringify(roster));
    assert.deepEqual(roster.data, { members: [
      { botId: 'agent_alice', name: '阿甲', avatar: { shape: 'gem', color: 'violet' }, archived: false },
      { botId: 'agent_bob', name: '阿乙', avatar: { shape: 'bunny', color: 'orange' }, archived: false },
    ] });

    // 阿乙 is archived afterwards: the roster still reports it, with its real avatar and state.
    f.cloud.state.agents.find(agent => agent.id === 'agent_bob').archived_at = '2026-03-01T00:00:00Z';
    const withArchived = await f.bridge.getGroupMembers({ botId: groupId }, options());
    assert.deepEqual(withArchived.data, { members: [
      { botId: 'agent_alice', name: '阿甲', avatar: { shape: 'gem', color: 'violet' }, archived: false },
      { botId: 'agent_bob', name: '阿乙', avatar: { shape: 'bunny', color: 'orange' }, archived: true },
    ] });

    // Removing 阿乙 writes the roster only: no avatar or description travels upstream or back.
    const writesBefore = f.groupWrites(groupId).length;
    const updated = await f.bridge.updateGroupMembers({ botId: groupId, members: ['agent_alice'] }, options());
    assert.equal(updated.ok, true, JSON.stringify(updated));
    assert.deepEqual(Object.keys(updated.data), ['bot']);
    assert.deepEqual(updated.data.bot.members, [{ botId: 'agent_alice', name: '阿甲', avatar: { shape: 'gem', color: 'violet' }, state: 'active' }]);
    assert.deepEqual(updated.data.bot.avatar, { shape: 'star', color: 'blue' });
    const write = f.groupWrites(groupId).at(-1);
    assert.equal(f.groupWrites(groupId).length, writesBefore + 1);
    assert.equal(Object.hasOwn(write.body, 'description'), false, 'a member write never rewrites the description');
    assert.deepEqual(write.body.multiagent, { type: 'coordinator', agents: [{ type: 'agent', id: 'agent_alice' }] });
    assert.equal(JSON.stringify(write.body).includes('gem'), false);
    assert.deepEqual(JSON.parse(f.cloud.state.agents.find(agent => agent.id === groupId).description), DEFAULT_DESCRIPTION);
  }
});
