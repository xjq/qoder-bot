import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { EventEmitter } from 'node:events';

const methods = ['listModels', 'getConfig', 'configure', 'disconnect', 'listBots', 'createBot', 'getBot', 'createGroupBot', 'getGroupMembers', 'updateGroupMembers', 'checkGroupMembers', 'renameBot', 'checkBotName', 'moveBot', 'checkBotGroup', 'archiveBot', 'findSession', 'startSession', 'getSession', 'getHistory', 'getTimeline', 'sendMessage', 'cancelSession', 'ensureEnvironment', 'stageAttachment',
  'listRoutines', 'getRoutine', 'updateRoutine', 'pauseRoutine', 'resumeRoutine', 'archiveRoutine', 'checkRoutine', 'checkRoutineCreate', 'checkSkillCreate',
  'listVaults', 'listVaultAuthEntries', 'updateBotVaults', 'checkBotVaults',
  'getUpdateState', 'checkForUpdates', 'installUpdate', 'getBotModel', 'updateBotModel', 'checkBotModel'];
const plain = value => JSON.parse(JSON.stringify(value));
function load(platform = 'win32') {
  const renderer = new EventEmitter();
  const invocations = [];
  renderer.invoke = async (channel, payload) => { invocations.push({ channel, payload: plain(payload) }); return { ok: true }; };
  let api;
  let ready;
  const document = { documentElement: { dataset: {} } };
  runInNewContext(readFileSync(new URL('../src/preload.cjs', import.meta.url), 'utf8'), {
    require(name) { assert.equal(name, 'electron'); return { ipcRenderer: renderer, contextBridge: { exposeInMainWorld(name, value) { assert.equal(name, 'qoderbot'); api = value; } } }; },
    window: { addEventListener(name, callback) { assert.equal(name, 'DOMContentLoaded'); ready = callback; } },
    document, process: { platform },
  });
  return { api, renderer, invocations, document, ready };
}

test('sandbox bridge exposes only frozen named capabilities and keeps platform marker', () => {
  const { api, ready, document } = load();
  assert.ok(api, 'qoderbot bridge must exist');
  assert.ok(Object.isFrozen(api));
  assert.deepEqual(Object.keys(api).sort(), [...methods, 'abort', 'subscribe', 'unsubscribe', 'acknowledge', 'onStream'].sort());
  ready(); assert.equal(document.documentElement.dataset.platform, 'win32');
});

test('darwin sets the data-mac marker activating the frozen frame.css branch; win32 never sets it', () => {
  const mac = load('darwin');
  mac.ready();
  assert.equal(mac.document.documentElement.dataset.platform, 'darwin');
  assert.equal(mac.document.documentElement.dataset.mac, '');
  const win = load('win32');
  win.ready();
  assert.equal('mac' in win.document.documentElement.dataset, false);
});

test('frame.css stays the frozen DS-Bot extraction output recorded in visual/source.json', async () => {
  const { createHash } = await import('node:crypto');
  const { readFile } = await import('node:fs/promises');
  const manifest = JSON.parse(await readFile(new URL('../../web/visual/source.json', import.meta.url), 'utf8'));
  const css = await readFile(new URL('../../web/src/dsbot-ui/frame.css', import.meta.url));
  const recorded = manifest.outputs['src/dsbot-ui/frame.css'];
  assert.ok(recorded, 'frame.css extraction hash must stay recorded');
  assert.equal(createHash('sha256').update(css).digest('hex'), recorded, 'generated frame.css must not be hand-edited');
  assert.match(css.toString('utf8'), /html\[data-mac\] \.dsb-frame \.dsb-side\{padding-top:var\(--dsb-band\)\}/);
});

test('each business method uses its own fixed channel and explicit request payload', async () => {
  const { api, invocations } = load();
  assert.ok(api);
  for (const method of methods) {
    await api[method]({ name: 'sample' }, { requestId: '11111111-1111-4111-8111-111111111111', revision: 'rev-one', channel: 'evil', signal: {} });
    assert.deepEqual(invocations.at(-1), { channel: `qoderbot:${method}`, payload: { requestId: '11111111-1111-4111-8111-111111111111', revision: 'rev-one', input: { name: 'sample' } } });
  }
  await api.getConfig();
  assert.deepEqual(invocations.at(-1).payload, { input: {} });
});

test('control methods cannot inject arbitrary channels or extra envelope fields', async () => {
  const { api, invocations } = load(); assert.ok(api);
  await api.abort({ requestId: 'req', extra: 'secret' });
  await api.subscribe({ sessionId: 'session', cursor: 'cursor' }, { subscriptionId: 'sub', revision: 'rev', channel: 'evil' });
  await api.unsubscribe({ subscriptionId: 'sub', extra: 'secret' });
  await api.acknowledge({ subscriptionId: 'sub', sequence: 1, extra: 'secret' });
  assert.deepEqual(invocations, [
    { channel: 'qoderbot:abort', payload: { requestId: 'req' } },
    { channel: 'qoderbot:subscribe', payload: { subscriptionId: 'sub', revision: 'rev', input: { sessionId: 'session', cursor: 'cursor' } } },
    { channel: 'qoderbot:unsubscribe', payload: { subscriptionId: 'sub' } },
    { channel: 'qoderbot:acknowledge', payload: { subscriptionId: 'sub', sequence: 1 } },
  ]);
});

test('onStream strips Electron event and returns idempotent listener disposal', () => {
  const { api, renderer } = load(); assert.ok(api);
  const frames = [];
  const stop = api.onStream(value => frames.push(value));
  const frame = { kind: 'frame', subscriptionId: 'sub' };
  renderer.emit('qoderbot:stream', { sender: 'private-electron-event' }, frame);
  assert.deepEqual(frames, [frame]);
  stop(); stop();
  renderer.emit('qoderbot:stream', {}, { kind: 'end' });
  assert.equal(frames.length, 1);
  assert.equal(renderer.listenerCount('qoderbot:stream'), 0);
  assert.throws(() => api.onStream(null));
});

// C162: the preload named table must never drift from the main-process channel whitelist again.
test('preload named methods stay in exact sync with registered business IPC channels', async t => {
  const { installBusinessIpc } = await import('../src/ipc.mjs');
  const window = new EventEmitter();
  window.isDestroyed = () => false;
  const wc = new EventEmitter();
  wc.isDestroyed = () => false;
  wc.mainFrame = { url: 'http://127.0.0.1:8088/index.html' };
  window.webContents = wc;
  const handlers = new Map();
  const ipcMain = { handle(channel, handler) { handlers.set(channel, handler); }, removeHandler(channel) { handlers.delete(channel); } };
  const runtime = { execute: async () => ({ data: {}, revision: 'rev-one' }), subscribe: () => Promise.resolve() };
  const installed = installBusinessIpc({ ipcMain, runtime, getWindow: () => window, origin: 'http://127.0.0.1:8088' });
  t.after(() => installed.close());
  const { api } = load(); assert.ok(api);
  const bridgeChannels = Object.keys(api).filter(name => name !== 'onStream').map(name => `qoderbot:${name}`).sort();
  assert.deepEqual(bridgeChannels, [...handlers.keys()].sort());
});
