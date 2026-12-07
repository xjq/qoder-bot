import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { EventEmitter } from 'node:events';

const methods = ['getConfig', 'configure', 'disconnect', 'listBots', 'createBot', 'getBot', 'renameBot', 'checkBotName', 'moveBot', 'checkBotGroup', 'archiveBot', 'findSession', 'startSession', 'getSession', 'getHistory', 'getTimeline', 'sendMessage', 'cancelSession', 'ensureEnvironment', 'stageAttachment',
  'listRoutines', 'getRoutine', 'updateRoutine', 'pauseRoutine', 'resumeRoutine', 'archiveRoutine', 'checkRoutine', 'checkRoutineCreate',
  'getUpdateState', 'checkForUpdates', 'installUpdate'];
const plain = value => JSON.parse(JSON.stringify(value));
function load() {
  const renderer = new EventEmitter();
  const invocations = [];
  renderer.invoke = async (channel, payload) => { invocations.push({ channel, payload: plain(payload) }); return { ok: true }; };
  let api;
  let ready;
  const document = { documentElement: { dataset: {} } };
  runInNewContext(readFileSync(new URL('../src/preload.cjs', import.meta.url), 'utf8'), {
    require(name) { assert.equal(name, 'electron'); return { ipcRenderer: renderer, contextBridge: { exposeInMainWorld(name, value) { assert.equal(name, 'qoderbot'); api = value; } } }; },
    window: { addEventListener(name, callback) { assert.equal(name, 'DOMContentLoaded'); ready = callback; } },
    document, process: { platform: 'win32' },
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
