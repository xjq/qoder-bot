import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';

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
  rejected(await f.business('updateGroupMembers', { botId: 'agent_group', members: ['agent_alice'], version: 9 }));
  rejected(await f.business('getGroupMembers', { botId: 'agent group' }));
  rejected(await f.business('getGroupMembers', {}));
  assert.equal(f.calls.length, 0);
});