import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';

const origin = 'http://127.0.0.1:8088';
const pause = () => new Promise(resolve => setImmediate(resolve));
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
async function setup(t) {
  const window = windowFixture();
  const handlers = new Map();
  const ipcMain = { handle(channel, handler) { handlers.set(channel, handler); }, removeHandler(channel) { handlers.delete(channel); } };
  const calls = [], subscriptions = [];
  const runtime = {
    async execute(method, input, options) { calls.push({ method, input, options }); return { data: { value: 'normalized' }, revision: 'rev-one' }; },
    subscribe(sessionId, options) { subscriptions.push({ sessionId, ...options }); return new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new Error('private abort')), { once: true });
      subscriptions.at(-1).resolve = resolve; subscriptions.at(-1).reject = reject;
    }); },
  };
  const { installBusinessIpc } = await import('../src/ipc.mjs');
  const installed = installBusinessIpc({ ipcMain, runtime, getWindow: () => window, origin });
  t.after(() => installed.close());
  const event = () => ({ sender: window.webContents, senderFrame: window.webContents.mainFrame });
  const invoke = (method, payload) => handlers.get(`qoderbot:${method}`)(event(), payload);
  const business = (method, input) => invoke(method, { requestId: randomUUID(), revision: 'rev-one', input });
  const subscribe = (subscriptionId = randomUUID()) => invoke('subscribe', { subscriptionId, revision: 'rev-one', input: { sessionId: 'session-one' } });
  const acknowledge = (subscriptionId, sequence) => invoke('acknowledge', { subscriptionId, sequence });
  return { window, calls, subscriptions, business, subscribe, acknowledge };
}
const speaker = { botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, archived: false };
const completeFrame = sp => ({ event: { type: 'message.complete', sessionId: 'session-one',
  message: { id: 'evt_a', sessionId: 'session-one', role: 'assistant', text: 'hi', images: [], createdAt: null, speaker: sp } }, frameId: 'evt_a' });

test('message.complete delivers a strict valid speaker and null speaker unchanged', async t => {
  const f = await setup(t);
  const subscriptionId = randomUUID();
  await f.subscribe(subscriptionId); await pause();
  const s = f.subscriptions[0];
  const delivered = s.onEvent(completeFrame(speaker));
  await pause();
  const frame = f.window.webContents.sent.find(e => e.payload.kind === 'frame').payload.frame;
  assert.deepEqual(frame.event.message.speaker, speaker);
  f.acknowledge(subscriptionId, 1);
  await delivered;
  const nullDelivery = s.onEvent(completeFrame(null));
  await pause();
  const nullFrame = f.window.webContents.sent.filter(e => e.payload.kind === 'frame').at(-1).payload.frame;
  assert.equal(nullFrame.event.message.speaker, null);
  f.acknowledge(subscriptionId, 2);
  await nullDelivery;
  s.resolve();
});

test('message.complete rejects malformed speaker projections before reaching renderer', async t => {
  const badSpeakers = [
    { botId: 'agent_alice', name: 'alice', avatar: { shape: 'invalid', color: 'blue' }, archived: false },
    { botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'nope' }, archived: false },
    { botId: 'agent_alice', name: 'alice', avatar: null, archived: 'false' },
    { botId: 42, name: 'alice', avatar: null, archived: false },
    { botId: 'agent_alice', name: null, avatar: null, archived: false },
    { botId: 'agent_alice', name: 'alice', avatar: null, archived: false, extra: 'x' },
    { botId: 'agent_alice', name: 'alice', avatar: null },
    'alice',
  ];
  for (const sp of badSpeakers) {
    const f = await setup(t);
    await f.subscribe(); await pause();
    await assert.rejects(f.subscriptions[0].onEvent(completeFrame(sp)));
    assert.equal(f.window.webContents.sent.some(e => e.payload.kind === 'frame'), false);
  }
});

test('sendMessage forwards optional mentions and rejects malformed mention inputs', async t => {
  const f = await setup(t);
  const ok = await f.business('sendMessage', { sessionId: 'session-one', text: 'hi', mentions: ['agent_alice', 'agent_bob'] });
  assert.equal(ok.ok, true);
  assert.deepEqual(f.calls.at(-1).input, { sessionId: 'session-one', text: 'hi', mentions: ['agent_alice', 'agent_bob'] });
  await f.business('sendMessage', { sessionId: 'session-one', text: 'hi' });
  assert.deepEqual(f.calls.at(-1).input, { sessionId: 'session-one', text: 'hi' });
  const before = f.calls.length;
  for (const mentions of ['agent_alice', [42], [''], ['agent alice'], Array.from({ length: 11 }, (_, i) => `agent_${i}`), [null]]) {
    const result = await f.business('sendMessage', { sessionId: 'session-one', text: 'hi', mentions });
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'INVALID_INPUT');
  }
  assert.equal(f.calls.length, before);
});