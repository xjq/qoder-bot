import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';

// C163: macOS keeps the app alive after the last window closes (main.mjs window-all-closed
// darwin guard) and recreates the window on Dock activate. The IPC owner disposal driven by
// the window-level 'closed' event and the replacement-window rebinding are the group-chat
// cleanup path for that lifecycle; they had no behavioral coverage before this slice.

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
  let current = windowFixture();
  const handlers = new Map();
  const ipcMain = { handle(channel, handler) { handlers.set(channel, handler); }, removeHandler(channel) { handlers.delete(channel); } };
  const calls = [], subscriptions = [], pending = [];
  const runtime = {
    execute(method, input, options) {
      calls.push({ method, input });
      if (method === 'getGroupMembers') {
        return new Promise((resolve, reject) => {
          options.signal.addEventListener('abort', () => reject(new Error('private abort')), { once: true });
          pending.push({ resolve });
        });
      }
      return { data: { value: 'normalized' }, revision: 'rev-one' };
    },
    subscribe(sessionId, options) {
      subscriptions.push({ sessionId, ...options });
      return new Promise((resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(new Error('private abort')), { once: true });
        subscriptions.at(-1).resolve = resolve; subscriptions.at(-1).reject = reject;
      });
    },
  };
  const { installBusinessIpc } = await import('../src/ipc.mjs');
  const installed = installBusinessIpc({ ipcMain, runtime, getWindow: () => current, origin });
  t.after(() => installed.close());
  const eventFor = window => ({ sender: window.webContents, senderFrame: window.webContents.mainFrame });
  const invoke = (window, method, payload) => handlers.get(`qoderbot:${method}`)(eventFor(window), payload);
  const business = (window, method, input) => invoke(window, method, { requestId: randomUUID(), revision: 'rev-one', input });
  const subscribe = (window, subscriptionId = randomUUID()) => invoke(window, 'subscribe', { subscriptionId, revision: 'rev-one', input: { sessionId: 'session-one' } });
  const replaceWindow = () => { current = windowFixture(); return current; };
  return { get window() { return current; }, calls, subscriptions, pending, invoke, business, subscribe, replaceWindow };
}
const speaker = { botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, archived: false };
const completeFrame = () => ({ event: { type: 'message.complete', sessionId: 'session-one',
  message: { id: 'evt_a', sessionId: 'session-one', role: 'assistant', text: 'hi', images: [], createdAt: null, speaker } }, frameId: 'evt_a' });

test('window closed aborts pending group requests and ends group streams without notifying the closed renderer', async t => {
  const f = await setup(t);
  const first = f.window;
  const subscriptionId = randomUUID();
  await f.subscribe(first, subscriptionId); await pause();
  const stream = f.subscriptions[0];
  const pendingCall = f.business(first, 'getGroupMembers', { botId: 'agent_group' });
  await pause();
  assert.equal(f.pending.length, 1);
  first.emit('closed');
  const result = await pendingCall;
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'CONFIG_CHANGED');
  assert.equal(stream.signal.aborted, true);
  // No 'end' or any other frame may be pushed into the closed renderer.
  assert.deepEqual(first.webContents.sent, []);
  // A late speaker frame from the disposed subscription is rejected, never delivered.
  await assert.rejects(stream.onEvent(completeFrame()));
  assert.deepEqual(first.webContents.sent, []);
  const ack = await f.invoke(first, 'acknowledge', { subscriptionId, sequence: 1 });
  assert.equal(ack.ok, false);
});

test('Dock-activate replacement window cannot touch old group streams and new subscriptions deliver speakers', async t => {
  const f = await setup(t);
  const first = f.window;
  const oldSubscription = randomUUID();
  await f.subscribe(first, oldSubscription); await pause();
  const oldStream = f.subscriptions[0];
  first.emit('closed');
  const second = f.replaceWindow();
  // The recreated renderer must not acknowledge or unsubscribe the disposed stream.
  const ack = await f.invoke(second, 'acknowledge', { subscriptionId: oldSubscription, sequence: 1 });
  assert.equal(ack.ok, false);
  const unsubscribe = await f.invoke(second, 'unsubscribe', { subscriptionId: oldSubscription });
  assert.equal(unsubscribe.ok, false);
  await assert.rejects(oldStream.onEvent(completeFrame()));
  assert.deepEqual(second.webContents.sent, []);
  // A fresh group subscription on the recreated window works and keeps the authoritative speaker.
  const newSubscription = randomUUID();
  const started = await f.subscribe(second, newSubscription);
  assert.equal(started.ok, true);
  await pause();
  const stream = f.subscriptions[1];
  const delivered = stream.onEvent(completeFrame());
  await pause();
  const frame = second.webContents.sent.find(entry => entry.payload.kind === 'frame').payload.frame;
  assert.deepEqual(frame.event.message.speaker, speaker);
  await f.invoke(second, 'acknowledge', { subscriptionId: newSubscription, sequence: 1 });
  await delivered;
  assert.deepEqual(first.webContents.sent, []);
});

test('main.mjs keeps the darwin lifecycle wiring: close-last-window stays alive, activate recreates, quit closes resources first', () => {
  const main = readFileSync(new URL('../src/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /app\.on\('window-all-closed', \(\) => \{ if \(process\.platform !== 'darwin'\) app\.quit\(\); \}\)/);
  assert.match(main, /app\.on\('activate', \(\) => \{ if \(!window && frontend && !quitting\) void createWindow\(\); \}\)/);
  assert.match(main, /window\.once\('closed', \(\) => \{ window = null; \}\)/);
  assert.match(main, /if \(window\.isMinimized\(\)\) window\.restore\(\); window\.show\(\); window\.focus\(\);/);
  assert.match(main, /event\.preventDefault\(\); quitting = true;/);
  assert.match(main, /void closeResources\(\)\.finally\(\(\) => app\.quit\(\)\)/);
});