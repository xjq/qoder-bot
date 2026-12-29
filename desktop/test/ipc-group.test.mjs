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
