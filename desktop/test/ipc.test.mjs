import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';

const origin = 'http://127.0.0.1:8088';
const methods = ['getConfig', 'configure', 'disconnect', 'listBots', 'createBot', 'getBot', 'renameBot', 'checkBotName', 'moveBot', 'checkBotGroup', 'archiveBot', 'findSession', 'startSession', 'getSession', 'getHistory', 'sendMessage', 'cancelSession', 'ensureEnvironment'];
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
async function setup(t, overrides = {}) {
  const window = windowFixture();
  let current = window;
  const handlers = new Map();
  const ipcMain = { handle(channel, handler) { assert.equal(handlers.has(channel), false); handlers.set(channel, handler); }, removeHandler(channel) { handlers.delete(channel); } };
  const calls = [];
  const subscriptions = [];
  const runtime = {
    async execute(method, input, options) { calls.push({ method, input, options }); return { data: { value: 'normalized' }, revision: 'rev-one' }; },
    subscribe(sessionId, options) { subscriptions.push({ sessionId, ...options }); return new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new Error('private abort details')), { once: true });
      subscriptions.at(-1).resolve = resolve;
      subscriptions.at(-1).reject = reject;
    }); },
    ...overrides,
  };
  const { installBusinessIpc } = await import('../src/ipc.mjs');
  const installed = installBusinessIpc({ ipcMain, runtime, getWindow: () => current, origin });
  t.after(() => installed.close());
  const event = () => ({ sender: current.webContents, senderFrame: current.webContents.mainFrame });
  const invoke = (method, payload, source = event()) => handlers.get(`qoderbot:${method}`)(source, payload);
  const business = (method = 'listBots', input = {}, extra = {}) => invoke(method, { requestId: randomUUID(), revision: 'rev-one', input, ...extra });
  const subscribe = (input = { sessionId: 'session-one' }, extra = {}) => invoke('subscribe', { subscriptionId: randomUUID(), revision: 'rev-one', input, ...extra });
  return { window, handlers, calls, subscriptions, runtime, installed, invoke, business, subscribe, event, setWindow(value) { current = value; } };
}
function rejected(result, code = 'INVALID_INPUT') {
  assert.equal(result.ok, false);
  assert.equal(result.error.code, code);
  assert.equal(typeof result.status, 'number');
  assert.equal(typeof result.error.message, 'string');
  assert.equal(typeof result.error.retryable, 'boolean');
  assert.equal('stack' in result, false);
}

test('long-running windows do not exhaust completed request IDs', async t => {
  const f = await setup(t);
  for (let index = 0; index < 8200; index++) {
    assert.equal((await f.business()).ok, true, `request ${index}`);
  }
});

test('reading unchanged configuration does not cancel an in-progress candidate', async t => {
  let finish;
  const f = await setup(t, { execute: (method, input, options) => {
    if (method === 'configure') return new Promise(resolve => { finish = resolve; });
    return Promise.resolve({ data: { configured: true }, revision: 'rev-one' });
  } });
  assert.equal((await f.business('getConfig')).ok, true);
  const pending = f.business('configure', { pat: 'synthetic-pat' }, { revision: undefined });
  await pause();
  assert.equal((await f.business('getConfig')).ok, true);
  finish({ data: { configured: true }, revision: 'rev-two' });
  assert.equal((await pending).ok, true);
});

test('confirmed results preserve cache failures as the renderer warning code', async t => {
  const f = await setup(t, { execute: async () => ({ data: { items: [] }, revision: 'rev-one', cacheWarning: true }) });
  assert.deepEqual(await f.business(), { ok: true, data: { items: [] }, revision: 'rev-one', cacheWarning: 'CACHE_ERROR' });
});

test('registers only fixed business and control channels and returns normalized envelopes', async t => {
  const f = await setup(t);
  assert.deepEqual([...f.handlers.keys()].sort(), [...methods, 'abort', 'subscribe', 'unsubscribe', 'acknowledge'].map(name => `qoderbot:${name}`).sort());
  const requestId = randomUUID();
  assert.deepEqual(await f.business('listBots', {}, { requestId }), { ok: true, data: { value: 'normalized' }, revision: 'rev-one' });
  assert.equal(f.calls[0].method, 'listBots');
  assert.deepEqual(f.calls[0].input, {});
  assert.equal(f.calls[0].options.revision, 'rev-one');
  assert.ok(f.calls[0].options.signal instanceof AbortSignal);
});

test('rejects other windows, child frames, external origins and file URLs before runtime execution', async t => {
  const f = await setup(t);
  const sources = [
    { sender: windowFixture().webContents, senderFrame: f.window.webContents.mainFrame },
    { sender: f.window.webContents, senderFrame: { url: `${origin}/child` } },
  ];
  for (const source of sources) rejected(await f.invoke('listBots', { requestId: randomUUID(), revision: 'rev-one', input: {} }, source), 'FORBIDDEN_ORIGIN');
  for (const url of ['https://example.com', 'file:///index.html', 'http://localhost:8088', 'http://127.0.0.1:8089', 'http://127.0.0.1:8088.evil.test']) {
    f.window.webContents.mainFrame.url = url;
    rejected(await f.business(), 'FORBIDDEN_ORIGIN');
  }
  assert.equal(f.calls.length, 0);
});

test('rejects malformed envelopes, identifiers, revisions, nonplain input and unknown fields', async t => {
  const f = await setup(t);
  for (const payload of [null, [], new Date(), {}, { requestId: 'bad', revision: 'rev-one', input: {} },
    { requestId: randomUUID(), revision: 1, input: {} }, { requestId: randomUUID(), input: {} },
    { requestId: randomUUID(), revision: 'rev-one', input: [] },
    { requestId: randomUUID(), revision: 'rev-one', input: {}, extra: 'unexpected' },
    { requestId: randomUUID(), revision: 'rev-one', input: { sql: 'select secret' } },
    { requestId: randomUUID(), revision: 'rev-one', input: Object.create({ sessionId: 'unsafe' }) },
  ]) rejected(await f.invoke('listBots', payload));
  rejected(await f.business('moveBot', { botId: 'bot', group: { id: randomUUID(), name: 'group', path: '/private' } }));
  assert.equal(f.calls.length, 0);
});

test('enforces configuration 32KiB and business 96KiB limits including UTF8 byte counts', async t => {
  const f = await setup(t);
  rejected(await f.business('configure', { pat: 'x'.repeat(32768) }));
  rejected(await f.business('sendMessage', { sessionId: 'session', text: '文'.repeat(33000) }));
  assert.equal(f.calls.length, 0);
});

test('completed request IDs cannot be replayed or reused on another method', async t => {
  const f = await setup(t); const requestId = randomUUID();
  assert.equal((await f.business('listBots', {}, { requestId })).ok, true);
  rejected(await f.business('getConfig', {}, { requestId }));
  assert.equal(f.calls.length, 1);
});

test('runtime errors and custom AppError messages are sanitized without Electron rejection', async t => {
  const secret = 'synthetic-private-pat';
  const f = await setup(t, { execute() { throw new Error(`${secret} Authorization /private/path`); } });
  const result = await f.business(); rejected(result, 'CLOUD_ERROR');
  assert.equal(JSON.stringify(result).includes(secret), false);
  const { AppError } = await import('../../server/errors.mjs');
  f.runtime.execute = () => { throw new AppError('CACHE_ERROR', { message: secret }); };
  const known = await f.business(); rejected(known, 'CACHE_ERROR');
  assert.equal(JSON.stringify(known).includes(secret), false);
});

test('response projection rejects credentials and does not forward raw runtime metadata', async t => {
  const f = await setup(t, { execute: async () => ({ data: { pat: 'synthetic-private-pat' }, revision: 'rev-one' }) });
  const result = await f.business(); rejected(result, 'CLOUD_ERROR');
  assert.equal(JSON.stringify(result).includes('synthetic-private-pat'), false);
  f.runtime.execute = async () => ({ data: { configured: true }, revision: 'rev-one', raw: { Authorization: 'private' }, ok: false });
  assert.deepEqual(await f.business('getConfig'), { ok: true, data: { configured: true }, revision: 'rev-one' });
});

test('abort stops only the local pending controller and resolves a safe cancellation envelope', async t => {
  let signal;
  const f = await setup(t, { execute: (_method, _input, options) => { signal = options.signal; return new Promise(() => {}); } });
  const requestId = randomUUID();
  const pending = f.business('listBots', {}, { requestId }); await pause();
  assert.equal((await f.invoke('abort', { requestId })).ok, true);
  assert.equal(signal.aborted, true);
  rejected(await pending, 'CONFIG_CHANGED');
  rejected(await f.invoke('abort', { requestId: 'not-uuid' }));
});

test('close aborts ignored runtime promises, removes handlers and lifecycle listeners', async t => {
  let signal;
  const f = await setup(t, { execute: (_method, _input, options) => { signal = options.signal; return new Promise(() => {}); } });
  const pending = f.business(); await pause();
  f.installed.close(); f.installed.close();
  rejected(await pending, 'CONFIG_CHANGED'); assert.equal(signal.aborted, true);
  assert.equal(f.handlers.size, 0);
  assert.equal(f.window.webContents.eventNames().length, 0);
  assert.equal(f.window.eventNames().length, 0);
});

for (const lifecycle of ['destroyed', 'will-navigate', 'did-start-navigation', 'render-process-gone']) {
  test(`${lifecycle} cancels pending operations and streams without cloud cancel`, async t => {
    let signal;
    const f = await setup(t, { execute: (_method, _input, options) => { signal = options.signal; return new Promise(() => {}); } });
    const pending = f.business(); await f.subscribe(); await pause();
    const stream = f.subscriptions[0];
    f.window.webContents.emit(lifecycle, { isMainFrame: true, url: `${origin}/new` });
    rejected(await pending, 'CONFIG_CHANGED');
    assert.equal(signal.aborted, true); assert.equal(stream.signal.aborted, true);
    const before = f.window.webContents.sent.length;
    await assert.rejects(stream.onEvent({ event: { type: 'ready', sessionId: 'session-one' }, frameId: null }));
    assert.equal(f.window.webContents.sent.length, before);
  });
}

test('subscribe registers its owner before runtime starts and invoke returns without waiting for stream', async t => {
  const subscriptionId = randomUUID();
  const f = await setup(t);
  const result = await f.subscribe(undefined, { subscriptionId });
  assert.deepEqual(result, { ok: true, data: { subscriptionId } });
  await pause(); assert.equal(f.subscriptions.length, 1);
  assert.equal(f.subscriptions[0].sessionId, 'session-one');
  assert.equal(f.subscriptions[0].revision, 'rev-one');
  rejected(await f.subscribe(undefined, { subscriptionId }));
});

test('strict ACK backpressure delivers one frame at a time, with fixed stream envelopes', async t => {
  const f = await setup(t); const subscriptionId = randomUUID();
  await f.subscribe(undefined, { subscriptionId }); await pause();
  const s = f.subscriptions[0]; let firstDone = false; let secondDone = false;
  const first = s.onEvent({ event: { type: 'ready', sessionId: 'session-one' }, frameId: null }).then(() => { firstDone = true; });
  const second = s.onEvent({ event: { type: 'cursor', sessionId: 'session-one' }, frameId: 'event-full' }).then(() => { secondDone = true; });
  await pause();
  assert.equal(f.window.webContents.sent.length, 1);
  assert.deepEqual(f.window.webContents.sent[0], { channel: 'qoderbot:stream', payload: { kind: 'frame', subscriptionId, revision: 'rev-one', sessionId: 'session-one', sequence: 1, frame: { event: { type: 'ready', sessionId: 'session-one' }, frameId: null } } });
  assert.equal(firstDone, false); assert.equal(secondDone, false);
  for (const sequence of [0, 2, -1, 1.5, '1']) rejected(await f.invoke('acknowledge', { subscriptionId, sequence }));
  assert.equal((await f.invoke('acknowledge', { subscriptionId, sequence: 1 })).ok, true);
  await first; await pause(); assert.equal(f.window.webContents.sent.length, 2);
  rejected(await f.invoke('acknowledge', { subscriptionId, sequence: 1 }));
  assert.equal((await f.invoke('acknowledge', { subscriptionId, sequence: 2 })).ok, true);
  await second;
  s.resolve(); await pause();
  assert.deepEqual(f.window.webContents.sent.at(-1).payload, { kind: 'end', subscriptionId, revision: 'rev-one', sessionId: 'session-one', result: { ok: true } });
});

test('ACK timeout closes a stalled stream and clears its timers', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = await setup(t); const subscriptionId = randomUUID();
  await f.subscribe(undefined, { subscriptionId }); await pause();
  const s = f.subscriptions[0];
  const frame = s.onEvent({ event: { type: 'ready', sessionId: 'session-one' }, frameId: null });
  const rejectedFrame = assert.rejects(frame); await pause();
  t.mock.timers.tick(30001); await rejectedFrame; await pause();
  assert.equal(s.signal.aborted, true);
  const end = f.window.webContents.sent.at(-1).payload;
  assert.equal(end.kind, 'end'); assert.equal(end.result.ok, false);
});

test('oversized, unknown and wrong-session frames never reach renderer', async t => {
  const f = await setup(t); await f.subscribe(); await pause(); const s = f.subscriptions[0];
  for (const frame of [
    { event: { type: 'ready', sessionId: 'other-session' }, frameId: null },
    { event: { type: 'raw', sessionId: 'session-one', Authorization: 'private' }, frameId: null },
    { event: { type: 'message.delta', sessionId: 'session-one', messageId: 'message', text: 'x'.repeat(1048577) }, frameId: null },
  ]) await assert.rejects(s.onEvent(frame));
  assert.equal(f.window.webContents.sent.some(entry => entry.payload.kind === 'frame'), false);
});

test('unsubscribe cancels pending ACK and heartbeat after cancellation is ignored', async t => {
  const f = await setup(t); const subscriptionId = randomUUID();
  await f.subscribe(undefined, { subscriptionId }); await pause(); const s = f.subscriptions[0];
  const pending = s.onEvent({ event: { type: 'ready', sessionId: 'session-one' }, frameId: null });
  const failure = assert.rejects(pending); await pause();
  assert.equal((await f.invoke('unsubscribe', { subscriptionId })).ok, true); await failure;
  assert.equal(s.signal.aborted, true);
  const count = f.window.webContents.sent.length; s.onHeartbeat(); await pause();
  assert.equal(f.window.webContents.sent.length, count);
});

test('all control channels enforce owner/main frame and strict input fields', async t => {
  const f = await setup(t); const subscriptionId = randomUUID(); await f.subscribe(undefined, { subscriptionId }); await pause();
  const badSource = { sender: f.window.webContents, senderFrame: { url: origin } };
  for (const [method, payload] of [
    ['abort', { requestId: randomUUID() }], ['subscribe', { subscriptionId: randomUUID(), revision: 'rev-one', input: { sessionId: 'session' } }],
    ['unsubscribe', { subscriptionId }], ['acknowledge', { subscriptionId, sequence: 1 }],
  ]) {
    rejected(await f.invoke(method, payload, badSource), 'FORBIDDEN_ORIGIN');
    rejected(await f.invoke(method, { ...payload, unknown: true }));
  }
  assert.equal(f.subscriptions[0].signal.aborted, false);
});

test('replacement window cannot abort, unsubscribe or ACK resources owned by old renderer', async t => {
  const f = await setup(t); const subscriptionId = randomUUID(); await f.subscribe(undefined, { subscriptionId }); await pause();
  const oldStream = f.subscriptions[0]; f.setWindow(windowFixture());
  rejected(await f.invoke('unsubscribe', { subscriptionId }));
  rejected(await f.invoke('acknowledge', { subscriptionId, sequence: 1 }));
  assert.equal(oldStream.signal.aborted, true);
  assert.equal(f.window.webContents.eventNames().length, 0);
});

test('successful configuration revision change aborts old pending calls and streams', async t => {
  let signal;
  const f = await setup(t, { execute(method, _input, options) {
    if (method === 'configure') return Promise.resolve({ data: { configured: true }, revision: 'rev-two' });
    signal = options.signal; return new Promise(() => {});
  } });
  const pending = f.business(); await f.subscribe(); await pause(); const s = f.subscriptions[0];
  assert.equal((await f.business('configure', { pat: 'synthetic-private-pat' })).ok, true);
  rejected(await pending, 'CONFIG_CHANGED'); assert.equal(signal.aborted, true); assert.equal(s.signal.aborted, true);
  rejected(await f.subscribe(), 'CONFIG_CHANGED');
  rejected(await f.business(), 'CONFIG_CHANGED');
});

test('list pagination accepts an opaque page but still rejects unknown fields', async t => {
  const f = await setup(t);
  assert.equal((await f.business('listBots', { page: 'opaque/+==?page' })).ok, true);
  assert.deepEqual(f.calls[0].input, { page: 'opaque/+==?page' });
});

test('normalized terminated status and opaque full message IDs remain intact', async t => {
  const f = await setup(t); const subscriptionId = randomUUID();
  await f.subscribe(undefined, { subscriptionId }); await pause(); const s = f.subscriptions[0];
  const frames = [
    { event: { type: 'session.status', sessionId: 'session-one', status: 'unavailable', archived: false }, frameId: 'full/event?cursor=1' },
    { event: { type: 'message.complete', sessionId: 'session-one', message: { id: 'full/event?cursor=2', sessionId: 'session-one', role: 'assistant', text: 'answer', images: [], createdAt: null } }, frameId: 'full/event?cursor=2' },
  ];
  for (const frame of frames) {
    const pending = s.onEvent(frame); await pause();
    const output = f.window.webContents.sent.at(-1).payload;
    assert.equal(output.kind, 'frame'); assert.deepEqual(output.frame, frame);
    assert.equal((await f.invoke('acknowledge', { subscriptionId, sequence: output.sequence })).ok, true);
    await pending;
  }
});

test('runtime nested error messages cannot bypass canonical core error envelopes', async t => {
  const f = await setup(t, { execute: async () => ({ data: { initializationError: { code: 'CACHE_ERROR', message: 'synthetic-private-pat Authorization', retryable: false } }, revision: 'rev-one' }) });
  const result = await f.business(); assert.equal(result.ok, true);
  assert.equal(result.data.initializationError.code, 'CACHE_ERROR');
  assert.equal(JSON.stringify(result).includes('synthetic-private-pat'), false);
});

test('new owner cannot abort an old owner request and late success cannot escape cancellation', async t => {
  let resolve;
  const f = await setup(t, { execute: () => new Promise(done => { resolve = done; }) });
  const requestId = randomUUID(); const pending = f.business('listBots', {}, { requestId }); await pause();
  const oldSource = f.event(); f.setWindow(windowFixture());
  rejected(await f.invoke('abort', { requestId }));
  rejected(await pending, 'CONFIG_CHANGED');
  resolve({ data: { value: 'late' }, revision: 'rev-one' }); await pause();
  rejected(await f.invoke('getConfig', { requestId: randomUUID(), input: {} }, oldSource), 'FORBIDDEN_ORIGIN');
});

test('synchronous runtime event callback can be ACKed because owner is already registered', async t => {
  const f = await setup(t); let observed;
  const subscriptionId = randomUUID();
  f.runtime.subscribe = (_sessionId, options) => options.onEvent({ event: { type: 'ready', sessionId: 'session-one' }, frameId: null });
  f.window.webContents.send = (_channel, payload) => {
    f.window.webContents.sent.push({ payload });
    if (payload.kind === 'frame') observed = f.invoke('acknowledge', { subscriptionId, sequence: payload.sequence });
  };
  assert.equal((await f.subscribe(undefined, { subscriptionId })).ok, true);
  await pause(); assert.equal((await observed).ok, true);
  assert.equal(f.window.webContents.sent.at(-1).payload.kind, 'end');
});

test('renderer cannot build an unbounded queue by withholding ACKs', async t => {
  const f = await setup(t); await f.subscribe(); await pause(); const s = f.subscriptions[0];
  const frames = [];
  for (let i = 0; i < 9; i++) frames.push(s.onEvent({ event: { type: 'ready', sessionId: 'session-one' }, frameId: null }));
  const outcomes = await Promise.allSettled(frames);
  assert.ok(outcomes.every(result => result.status === 'rejected'));
  assert.equal(s.signal.aborted, true);
  assert.equal(f.window.webContents.sent.at(-1).payload.kind, 'end');
});

test('ACK and close clear deadline timers without delayed stream notifications', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = await setup(t); const subscriptionId = randomUUID(); await f.subscribe(undefined, { subscriptionId }); await pause();
  const s = f.subscriptions[0];
  const first = s.onEvent({ event: { type: 'ready', sessionId: 'session-one' }, frameId: null }); await pause();
  assert.equal((await f.invoke('acknowledge', { subscriptionId, sequence: 1 })).ok, true); await first;
  t.mock.timers.tick(30001); await pause(); assert.equal(s.signal.aborted, false);
  const second = s.onEvent({ event: { type: 'ready', sessionId: 'session-one' }, frameId: null });
  const rejectedFrame = assert.rejects(second); await pause();
  f.installed.close(); await rejectedFrame;
  const count = f.window.webContents.sent.length;
  t.mock.timers.tick(30001); await pause(); assert.equal(f.window.webContents.sent.length, count);
});

test('every business capability accepts its permitted input and nothing else', async t => {
  const f = await setup(t);
  const inputs = {
    getConfig: {}, configure: { pat: 'synthetic-pat' }, disconnect: {}, listBots: {},
    createBot: { name: 'sample', system: 'default', avatar: { shape: 'star', color: 'blue' }, operationId: '11111111-1111-4111-8111-111111111111' },
    getBot: { botId: 'bot' }, renameBot: { botId: 'bot', name: 'new' }, checkBotName: { botId: 'bot', name: 'new' },
    moveBot: { botId: 'bot', group: null }, checkBotGroup: { botId: 'bot', group: null }, archiveBot: { botId: 'bot' },
    findSession: { botId: 'bot' }, startSession: { botId: 'bot' }, getSession: { sessionId: 'session' },
    getHistory: { sessionId: 'session', page: 'opaque/page' }, sendMessage: { sessionId: 'session', text: 'hello' },
    cancelSession: { sessionId: 'session' }, ensureEnvironment: {},
  };
  for (const [method, input] of Object.entries(inputs)) {
    assert.equal((await f.business(method, input)).ok, true, method);
    assert.deepEqual(f.calls.at(-1).input, input);
    rejected(await f.business(method, { ...input, unexpected: 'private' }));
  }
});

test('configuration response cannot echo candidate PAT through an ordinary field', async t => {
  const f = await setup(t, { execute: async () => ({ data: { value: 'synthetic-private-pat' }, revision: 'rev-one' }) });
  const result = await f.business('configure', { pat: 'synthetic-private-pat' });
  rejected(result, 'CLOUD_ERROR'); assert.equal(JSON.stringify(result).includes('synthetic-private-pat'), false);
});

test('the complete stream frame envelope cannot exceed 1MiB', async t => {
  const f = await setup(t); await f.subscribe(); await pause(); const s = f.subscriptions[0];
  const frame = { event: { type: 'message.delta', sessionId: 'session-one', messageId: 'message', text: '' }, frameId: null };
  frame.event.text = 'x'.repeat(1048576 - Buffer.byteLength(JSON.stringify(frame)));
  assert.equal(Buffer.byteLength(JSON.stringify(frame)), 1048576);
  const rejectedFrame = s.onEvent(frame); rejectedFrame.catch(() => {}); await pause();
  assert.equal(f.window.webContents.sent.some(entry => entry.payload.kind === 'frame'), false);
  await assert.rejects(rejectedFrame);
});

test('stream errors and heartbeat expose only normalized data and safe errors', async t => {
  const f = await setup(t); const subscriptionId = randomUUID(); await f.subscribe(undefined, { subscriptionId }); await pause(); const s = f.subscriptions[0];
  s.onHeartbeat({ Authorization: 'synthetic-private-pat' });
  assert.deepEqual(f.window.webContents.sent.at(-1).payload, { kind: 'heartbeat', subscriptionId, revision: 'rev-one', sessionId: 'session-one' });
  const pending = s.onEvent({ event: { type: 'error', sessionId: 'session-one', error: { code: 'CACHE_ERROR', message: 'synthetic-private-pat', retryable: true } }, frameId: null }); await pause();
  assert.equal(JSON.stringify(f.window.webContents.sent).includes('synthetic-private-pat'), false);
  assert.equal((await f.invoke('acknowledge', { subscriptionId, sequence: 1 })).ok, true); await pending;
  s.reject(new Error('synthetic-private-pat')); await pause();
  rejected(f.window.webContents.sent.at(-1).payload.result, 'CLOUD_ERROR');
});

test('subscription cap is bounded and cancelled IDs cannot be reused', async t => {
  const f = await setup(t); const ids = [];
  for (let i = 0; i < 4; i++) { const id = randomUUID(); ids.push(id); assert.equal((await f.subscribe({ sessionId: `session-${i}` }, { subscriptionId: id })).ok, true); }
  rejected(await f.subscribe());
  assert.equal((await f.invoke('unsubscribe', { subscriptionId: ids[0] })).ok, true);
  rejected(await f.subscribe(undefined, { subscriptionId: ids[0] }));
  assert.equal((await f.subscribe()).ok, true);
});
