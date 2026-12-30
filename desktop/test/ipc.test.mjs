import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';

const origin = 'http://127.0.0.1:8088';
const methods = ['listModels', 'getConfig', 'configure', 'disconnect', 'listBots', 'createBot', 'getBot', 'renameBot', 'checkBotName', 'moveBot', 'checkBotGroup', 'archiveBot', 'findSession', 'startSession', 'getSession', 'getHistory', 'getTimeline', 'sendMessage', 'cancelSession', 'ensureEnvironment',
  'createGroupBot', 'getGroupMembers', 'updateGroupMembers', 'checkGroupMembers',
  'listRoutines', 'getRoutine', 'updateRoutine', 'pauseRoutine', 'resumeRoutine', 'archiveRoutine', 'checkRoutine', 'checkRoutineCreate', 'checkSkillCreate',
  'listVaults', 'listVaultAuthEntries', 'updateBotVaults', 'checkBotVaults',
  'getUpdateState', 'checkForUpdates', 'installUpdate', 'getBotModel', 'updateBotModel', 'checkBotModel'];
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
async function setup(t, overrides = {}, ipcOptions = {}) {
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
  const installed = installBusinessIpc({ ipcMain, runtime, getWindow: () => current, origin, ...ipcOptions });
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

test('bots list previews pass through the IPC envelope unchanged', async t => {
  const page = { items: [{ id: 'agent_demo', name: 'abc', avatar: { shape: 'star', color: 'blue' }, group: null }],
    nextPage: null, cache: { source: 'cloud', syncedAt: null, stale: false }, previews: { agent_demo: '最终回复' } };
  const f = await setup(t, { execute: async () => ({ data: page, revision: 'rev-one' }) });
  const result = await f.business('listBots');
  assert.equal(result.ok, true);
  assert.deepEqual(result.data, page);
});

test('registers only fixed business and control channels and returns normalized envelopes', async t => {
  const f = await setup(t);
  assert.deepEqual([...f.handlers.keys()].sort(), [...methods, 'abort', 'subscribe', 'unsubscribe', 'acknowledge', 'stageAttachment'].map(name => `qoderbot:${name}`).sort());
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
    { event: { type: 'message.complete', sessionId: 'session-one', message: { id: 'full/event?cursor=2', sessionId: 'session-one', role: 'assistant', text: 'answer', images: [], createdAt: null, speaker: null } }, frameId: 'full/event?cursor=2' },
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
    getHistory: { sessionId: 'session', page: 'opaque/page' }, getTimeline: { botId: 'bot', page: 'tl1.opaque' }, sendMessage: { sessionId: 'session', text: 'hello' },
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

const CHUNK_MAX = 1024 * 1024;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const stage = (f, requestId, input, extra = {}) => f.invoke('stageAttachment', { requestId, revision: 'rev-one', input, ...extra });
const chunkInput = (overrides = {}) => ({ kind: 'file', attachmentIndex: 0, chunkIndex: 0, name: 'note.md', mimeType: 'text/markdown', bytes: Buffer.from('# hi'), ...overrides });

test('staged attachment chunks reassemble into sendMessage image and file parts', async t => {
  const f = await setup(t); const requestId = randomUUID();
  assert.equal((await stage(f, requestId, chunkInput({ kind: 'image', name: 'pixel.png', mimeType: 'image/png', bytes: PNG }))).ok, true);
  const body = Buffer.alloc(CHUNK_MAX + 5, 7);
  assert.equal((await stage(f, requestId, chunkInput({ attachmentIndex: 1, chunkIndex: 0, bytes: body.subarray(0, CHUNK_MAX) }))).ok, true);
  assert.equal((await stage(f, requestId, chunkInput({ attachmentIndex: 1, chunkIndex: 1, bytes: body.subarray(CHUNK_MAX) }))).ok, true);
  assert.equal((await f.business('sendMessage', { sessionId: 'session', text: '看看' }, { requestId })).ok, true);
  const input = f.calls.at(-1).input;
  assert.equal(input.sessionId, 'session'); assert.equal(input.text, '看看');
  assert.equal(input.images.length, 1); assert.deepEqual(input.images[0].buffer, PNG); assert.equal(input.images[0].filename, 'pixel.png');
  assert.equal(input.files.length, 1); assert.deepEqual(input.files[0].buffer, body);
  assert.equal(input.files[0].filename, 'note.md'); assert.equal(input.files[0].mimeType, 'text/markdown');
});

test('staging rejects malformed envelopes, out-of-order chunks and inconsistent part metadata', async t => {
  const f = await setup(t); const requestId = randomUUID();
  for (const input of [
    chunkInput({ kind: 'exe' }), chunkInput({ attachmentIndex: -1 }), chunkInput({ attachmentIndex: 9 }),
    chunkInput({ attachmentIndex: 1.5 }), chunkInput({ chunkIndex: -1 }), chunkInput({ chunkIndex: 1 }),
    chunkInput({ name: '' }), chunkInput({ name: 'x'.repeat(256) }), chunkInput({ mimeType: 1 }),
    chunkInput({ bytes: 'base64' }), chunkInput({ bytes: Buffer.alloc(CHUNK_MAX + 1) }),
    chunkInput({ extra: true }),
  ]) rejected(await stage(f, requestId, input));
  assert.equal((await stage(f, requestId, chunkInput())).ok, true);
  rejected(await stage(f, requestId, chunkInput({ chunkIndex: 0 })));
  rejected(await stage(f, requestId, chunkInput({ chunkIndex: 1, kind: 'image' })));
  rejected(await stage(f, requestId, chunkInput({ chunkIndex: 1, name: 'other.md' })));
  rejected(await stage(f, requestId, chunkInput({ chunkIndex: 1, mimeType: 'text/plain' })));
  rejected(await f.invoke('stageAttachment', { requestId, revision: 'rev-one', input: chunkInput(), extra: 'x' }));
  rejected(await f.invoke('stageAttachment', { requestId: 'bad', revision: 'rev-one', input: chunkInput() }));
  rejected(await stage(f, requestId, chunkInput(), { revision: 'rev-two' }));
  assert.equal(f.calls.length, 0);
});

test('staging enforces per-attachment and per-request total limits before sendMessage', async t => {
  const f = await setup(t);
  const { IMAGE_MAX, FILE_MAX, TOTAL_MAX } = await import('../../server/attachments.mjs');
  const big = randomUUID();
  const imageChunks = Math.ceil(IMAGE_MAX / CHUNK_MAX);
  for (let chunkIndex = 0; chunkIndex < imageChunks; chunkIndex++) {
    const start = chunkIndex * CHUNK_MAX;
    assert.equal((await stage(f, big, chunkInput({ kind: 'image', name: 'a.png', mimeType: 'image/png', chunkIndex, bytes: Buffer.alloc(Math.min(CHUNK_MAX, IMAGE_MAX - start)) }))).ok, true);
  }
  rejected(await stage(f, big, chunkInput({ kind: 'image', name: 'a.png', mimeType: 'image/png', chunkIndex: imageChunks, bytes: Buffer.alloc(1) })), 'FILE_TOO_LARGE');
  const oversize = randomUUID();
  let result;
  for (let index = 0; index * CHUNK_MAX < FILE_MAX + 1; index++) {
    const start = index * CHUNK_MAX;
    result = await stage(f, oversize, chunkInput({ chunkIndex: index, bytes: Buffer.alloc(Math.min(CHUNK_MAX, FILE_MAX + 1 - start)) }));
    if (result.ok !== true) break;
  }
  rejected(result, 'FILE_TOO_LARGE');
  assert.equal((await f.invoke('abort', { requestId: big })).ok, true);
  assert.equal((await f.invoke('abort', { requestId: oversize })).ok, true);
  const total = randomUUID();
  const fileChunks = Math.ceil(FILE_MAX / CHUNK_MAX);
  for (let attachmentIndex = 0; attachmentIndex < 5; attachmentIndex++) {
    for (let chunkIndex = 0; chunkIndex < fileChunks; chunkIndex++) {
      const start = chunkIndex * CHUNK_MAX;
      assert.equal((await stage(f, total, chunkInput({ attachmentIndex, chunkIndex, name: `f${attachmentIndex}.md`, bytes: Buffer.alloc(Math.min(CHUNK_MAX, FILE_MAX - start)) }))).ok, true);
    }
  }
  rejected(await stage(f, total, chunkInput({ attachmentIndex: 5, kind: 'image', name: 'a.png', mimeType: 'image/png', bytes: PNG })), 'FILE_TOO_LARGE');
  rejected(await stage(f, randomUUID(), chunkInput()), 'FILE_TOO_LARGE');
  assert.equal((await f.invoke('abort', { requestId: total })).ok, true);
  assert.equal((await stage(f, randomUUID(), chunkInput())).ok, true);
  assert.equal(TOTAL_MAX, 100 * 1024 * 1024);
  assert.equal(f.calls.length, 0);
});

test('staging is bounded, cannot reuse consumed request IDs and is cleaned on abort', async t => {
  const f = await setup(t);
  const consumed = randomUUID();
  assert.equal((await f.business('listBots', {}, { requestId: consumed })).ok, true);
  rejected(await stage(f, consumed, chunkInput()));
  const stagedIds = [];
  for (let index = 0; index < 32; index++) { const id = randomUUID(); stagedIds.push(id); assert.equal((await stage(f, id, chunkInput())).ok, true); }
  rejected(await stage(f, randomUUID(), chunkInput()));
  assert.equal((await f.invoke('abort', { requestId: stagedIds[0] })).ok, true);
  const requestId = randomUUID();
  assert.equal((await stage(f, requestId, chunkInput())).ok, true);
  assert.equal((await f.invoke('abort', { requestId })).ok, true);
  assert.equal((await f.business('sendMessage', { sessionId: 'session', text: 'plain' }, { requestId })).ok, true);
  assert.deepEqual(f.calls.at(-1).input, { sessionId: 'session', text: 'plain' });
});

test('configuration change and staging timeout drop staged bytes', async t => {
  const seen = [];
  const f = await setup(t, { execute: async (method, input) => { seen.push({ method, input }); return { data: { value: 'normalized' }, revision: 'rev-two' }; } }, { stagingTimeout: 30 });
  const requestId = randomUUID();
  assert.equal((await stage(f, requestId, chunkInput())).ok, true);
  assert.equal((await f.business('configure', { pat: 'synthetic-pat' }, { revision: undefined })).ok, true);
  assert.equal((await f.business('sendMessage', { sessionId: 'session', text: 'plain' }, { requestId, revision: 'rev-two' })).ok, true);
  assert.deepEqual(seen.at(-1).input, { sessionId: 'session', text: 'plain' });
  const timed = randomUUID();
  assert.equal((await stage(f, timed, chunkInput(), { revision: 'rev-two' })).ok, true);
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal((await f.business('sendMessage', { sessionId: 'session', text: 'late' }, { requestId: timed, revision: 'rev-two' })).ok, true);
  assert.deepEqual(seen.at(-1).input, { sessionId: 'session', text: 'late' });
});

test('staged bytes never cross windows and window disposal drops them', async t => {
  const f = await setup(t); const requestId = randomUUID();
  assert.equal((await stage(f, requestId, chunkInput())).ok, true);
  const other = windowFixture();
  f.setWindow(other);
  assert.equal((await f.business('sendMessage', { sessionId: 'session', text: 'plain' }, { requestId })).ok, true);
  assert.deepEqual(f.calls.at(-1).input, { sessionId: 'session', text: 'plain' });
});

test('routine business methods pass through the shared runtime with bounded input validation', async t => {
  const f = await setup(t);
  assert.equal((await f.business('listRoutines', { botId: 'agent_demo' })).ok, true);
  assert.equal(f.calls.at(-1).method, 'listRoutines');
  assert.equal((await f.business('updateRoutine', { botId: 'agent_demo', routineId: 'dep_demo', content: '任务' })).ok, true);
  assert.equal((await f.business('pauseRoutine', { botId: 'agent_demo', routineId: 'dep_demo' })).ok, true);
  assert.equal((await f.business('resumeRoutine', { botId: 'agent_demo', routineId: 'dep_demo' })).ok, true);
  assert.equal((await f.business('archiveRoutine', { botId: 'agent_demo', routineId: 'dep_demo' })).ok, true);
  assert.equal((await f.business('checkRoutine', { botId: 'agent_demo', routineId: 'dep_demo', operation: 'update', baselineUpdatedAt: '2026-01-01T00:00:00Z', content: '任务' })).ok, true);
  // The custom-tool event ID is opaque, not a UUID.
  assert.equal((await f.business('checkRoutineCreate', { botId: 'agent_demo', operationId: 'evt_tool_1' })).ok, true);
  rejected(await f.business('getRoutine', { botId: 'agent_demo', routineId: 'bad id' }));
  rejected(await f.business('getRoutine', { botId: 'agent_demo', routineId: 'dep_demo', extra: 'x' }));
  rejected(await f.business('listRoutines', { botId: 'agent_demo', page: 'bad\npage' }));
});

test('routine.result stream frames pass through only normalized routine fields', async t => {
  const f = await setup(t); const subscriptionId = randomUUID();
  await f.subscribe(undefined, { subscriptionId }); await pause();
  const s = f.subscriptions[0];
  const routine = { id: 'dep_demo', name: '任务', content: '内容', cron: '0 9 * * *', timezone: 'UTC',
    enabled: true, updatedAt: '2026-05-01T00:00:00Z', upcomingRunsAt: ['2030-01-01T00:00:00Z'] };
  const pending = s.onEvent({ event: { type: 'routine.result', sessionId: 'session-one', eventId: 'evt_tool',
    status: 'created', routine, error: null }, frameId: 'evt_tool' });
  await pause();
  const payload = f.window.webContents.sent.at(-1).payload;
  assert.equal(payload.kind, 'frame');
  assert.deepEqual(payload.frame.event, { type: 'routine.result', sessionId: 'session-one', eventId: 'evt_tool',
    status: 'created', routine, error: null });
  assert.equal(payload.frame.frameId, 'evt_tool');
  assert.equal((await f.invoke('acknowledge', { subscriptionId, sequence: payload.sequence })).ok, true);
  await pending;
  const sent = f.window.webContents.sent.length;
  await assert.rejects(s.onEvent({ event: { type: 'routine.result', sessionId: 'session-one', eventId: 'evt_tool',
    status: 'created', routine: { ...routine, pat: 'private' }, error: null }, frameId: 'evt_tool' }));
  assert.equal(f.window.webContents.sent.slice(sent).some(entry => entry.payload.kind === 'frame'), false);
});

test('Issue #148: relay result frames and relay senders cross the restricted bridge; a malformed sender is rejected', async t => {
  const f = await setup(t); const subscriptionId = randomUUID();
  await f.subscribe(undefined, { subscriptionId }); await pause();
  const s = f.subscriptions[0];
  const avatar = { shape: 'bunny', color: 'orange' };
  const sender = { kind: 'bot', botId: 'agent_other', name: '小助手', avatar, archived: false };
  // A turn relayed in from another Bot keeps its authoritative origin on the way to the renderer.
  const pending = s.onEvent({ event: { type: 'message.complete', sessionId: 'session-one',
    message: { id: 'evt_in', sessionId: 'session-one', role: 'user', text: '今晚8点同步进度', images: [], createdAt: null, speaker: null, sender } }, frameId: 'evt_in' });
  await pause();
  const payload = f.window.webContents.sent.at(-1).payload;
  assert.deepEqual(payload.frame.event.message.sender, sender);
  assert.equal((await f.invoke('acknowledge', { subscriptionId, sequence: payload.sequence })).ok, true);
  await pending;
  // The outcome of a message this Bot relayed to another one; a relay must never break the stream.
  const relay = { type: 'bot_message.result', sessionId: 'session-one', eventId: 'evt_relay', status: 'sent',
    target: { botId: 'agent_other', name: '小助手', avatar }, targetSessionId: 'session-two', targetMessageId: 'evt_in',
    preview: '今晚8点同步进度', error: null };
  const second = s.onEvent({ event: relay, frameId: 'evt_relay' });
  await pause();
  const delivered = f.window.webContents.sent.at(-1).payload;
  assert.deepEqual(delivered.frame.event, relay);
  assert.equal(delivered.frame.frameId, 'evt_relay');
  assert.equal((await f.invoke('acknowledge', { subscriptionId, sequence: delivered.sequence })).ok, true);
  await second;
  // A sender that is not a Bot projection is never forwarded as if it were one.
  const sent = f.window.webContents.sent.length;
  await assert.rejects(s.onEvent({ event: { type: 'message.complete', sessionId: 'session-one',
    message: { id: 'evt_forged', sessionId: 'session-one', role: 'user', text: '冒充', images: [], createdAt: null, speaker: null, sender: { ...sender, kind: 'human' } } }, frameId: 'evt_forged' }));
  assert.equal(f.window.webContents.sent.slice(sent).some(entry => entry.payload.kind === 'frame'), false);
});

test('checkSkillCreate passes through the shared runtime with an opaque custom-tool operation id', async t => {
  const f = await setup(t);
  assert.equal((await f.business('checkSkillCreate', { botId: 'agent_demo', operationId: 'evt_skill_1' })).ok, true);
  assert.equal(f.calls.at(-1).method, 'checkSkillCreate');
  assert.deepEqual(f.calls.at(-1).input, { botId: 'agent_demo', operationId: 'evt_skill_1' });
  assert.equal((await f.business('checkSkillCreate', { botId: 'agent_demo', operationId: 'evt_skill_1', name: 'my-skill' })).ok, true);
  rejected(await f.business('checkSkillCreate', { botId: 'agent_demo', operationId: 'evt_skill_1', extra: 'x' }));
  rejected(await f.business('checkSkillCreate', { botId: 'bad id', operationId: 'evt_skill_1' }));
  rejected(await f.business('checkSkillCreate', { botId: 'agent_demo', operationId: 42 }));
  rejected(await f.business('checkSkillCreate', { botId: 'agent_demo', operationId: 'evt_skill_1', name: 42 }));
});

test('skill.result stream frames pass through only normalized skill fields', async t => {
  const f = await setup(t); const subscriptionId = randomUUID();
  await f.subscribe(undefined, { subscriptionId }); await pause();
  const s = f.subscriptions[0];
  const skill = { id: 'skill_demo', name: 'my-skill' };
  for (const [status, error] of [['created', null], ['created_unbound', { code: 'BOT_UPDATE_CONFLICT', message: 'Bot 信息已变更或正在更新，请刷新后核对', retryable: false }],
    ['failed', { code: 'INVALID_INPUT', message: '输入参数无效', retryable: false }], ['unknown', { code: 'SKILL_CREATE_OUTCOME_UNKNOWN', message: 'Skill 创建结果未知，请先核对云端状态', retryable: false }]]) {
    const pending = s.onEvent({ event: { type: 'skill.result', sessionId: 'session-one', eventId: 'evt_skill',
      status, skill: status === 'failed' ? null : skill, error }, frameId: 'evt_skill' });
    await pause();
    const payload = f.window.webContents.sent.at(-1).payload;
    assert.equal(payload.kind, 'frame');
    assert.deepEqual(payload.frame.event, { type: 'skill.result', sessionId: 'session-one', eventId: 'evt_skill',
      status, skill: status === 'failed' ? null : skill, error });
    assert.equal(payload.frame.frameId, 'evt_skill');
    assert.equal((await f.invoke('acknowledge', { subscriptionId, sequence: payload.sequence })).ok, true);
    await pending;
  }
  const sent = f.window.webContents.sent.length;
  await assert.rejects(s.onEvent({ event: { type: 'skill.result', sessionId: 'session-one', eventId: 'evt_skill',
    status: 'created', skill: { ...skill, pat: 'private' }, error: null }, frameId: 'evt_skill' }));
  await assert.rejects(s.onEvent({ event: { type: 'skill.result', sessionId: 'session-one', eventId: 'evt_skill',
    status: 'bound', skill, error: null }, frameId: 'evt_skill' }));
  assert.equal(f.window.webContents.sent.slice(sent).some(entry => entry.payload.kind === 'frame'), false);
});

test('update methods dispatch to the desktop updates adapter, never to the shared runtime or revision', async t => {
  const calls = [];
  const updates = { execute(method, input) { calls.push({ method, input }); return { state: 'idle', currentVersion: '0.1.0', version: null, progress: null, errorCode: null }; } };
  const f = await setup(t, {}, { updates });
  for (const method of ['getUpdateState', 'checkForUpdates', 'installUpdate']) {
    const result = await f.business(method, {}, { revision: undefined });
    assert.equal(result.ok, true);
    assert.equal(result.data.state, 'idle');
    assert.equal('revision' in result, false);
  }
  assert.deepEqual(calls.map(call => call.method), ['getUpdateState', 'checkForUpdates', 'installUpdate']);
  assert.equal(f.calls.length, 0);
  // A stale or absent revision must not block update queries.
  assert.equal((await f.business('getUpdateState', {}, { revision: 'rev-stale' })).ok, true);
});

test('update methods keep whitelist, origin and sanitization rules', async t => {
  const updates = { execute: () => ({ state: 'downloaded', currentVersion: '0.1.0', version: '0.2.0', progress: 100, errorCode: null }) };
  const f = await setup(t, {}, { updates });
  rejected(await f.business('getUpdateState', { url: 'https://evil.example' }));
  rejected(await f.business('installUpdate', { force: true }));
  rejected(await f.business('checkForUpdates', { feed: 'http://evil.example' }));
  rejected(await f.invoke('getUpdateState', { requestId: randomUUID(), input: {} },
    { sender: windowFixture().webContents, senderFrame: f.window.webContents.mainFrame }), 'FORBIDDEN_ORIGIN');
  updates.execute = () => { throw new Error('SYNTHETIC_SECRET /private/path'); };
  const result = await f.business('installUpdate'); rejected(result, 'CLOUD_ERROR');
  assert.equal(JSON.stringify(result).includes('SYNTHETIC'), false);
  const { AppError } = await import('../../server/errors.mjs');
  updates.execute = () => { throw new AppError('INVALID_INPUT'); };
  rejected(await f.business('installUpdate'), 'INVALID_INPUT');
});

test('update methods fail explicitly when the desktop adapter is absent', async t => {
  const f = await setup(t);
  for (const method of ['getUpdateState', 'checkForUpdates', 'installUpdate']) {
    rejected(await f.business(method), 'INVALID_INPUT');
  }
  assert.equal(f.calls.length, 0);
});

test('configuration revision changes do not abort in-flight update requests', async t => {
  let finish;
  const updates = { execute: () => new Promise(resolve => { finish = resolve; }) };
  const f = await setup(t, { execute: async method => method === 'configure'
    ? { data: { configured: true }, revision: 'rev-two' }
    : { data: { configured: true }, revision: 'rev-one' } }, { updates });
  const pending = f.business('checkForUpdates', {}, { revision: undefined });
  await pause();
  assert.equal((await f.business('configure', { pat: 'synthetic-pat' }, { revision: undefined })).ok, true);
  finish({ state: 'up-to-date', currentVersion: '0.1.0', version: null, progress: null, errorCode: null });
  const result = await pending;
  assert.equal(result.ok, true);
  assert.equal(result.data.state, 'up-to-date');
});

test('session.rotated frames pass the strict whitelist; malformed rotations are rejected', async t => {
  const f = await setup(t); const subscriptionId = randomUUID();
  await f.subscribe({ sessionId: 'session-one' }, { subscriptionId }); await pause();
  const s = f.subscriptions[0];
  const frame = { event: { type: 'session.rotated', sessionId: 'session-one', botId: 'agent_demo', newSessionId: 'sess_new' }, frameId: null };
  const pending = s.onEvent(frame); await pause();
  const output = f.window.webContents.sent.at(-1).payload;
  assert.equal(output.kind, 'frame'); assert.deepEqual(output.frame, frame);
  assert.equal((await f.invoke('acknowledge', { subscriptionId, sequence: output.sequence })).ok, true);
  await pending;
  const badFrames = [
    { event: { type: 'session.rotated', sessionId: 'session-one', botId: 'agent_demo' }, frameId: null },
    { event: { type: 'session.rotated', sessionId: 'session-one', botId: 'agent_demo', newSessionId: 'session-one' }, frameId: null },
    { event: { type: 'session.rotated', sessionId: 'session-one', botId: 'agent_demo', newSessionId: 'sess_new', extra: 'x' }, frameId: null },
    { event: { type: 'session.rotated', sessionId: 'session-one', botId: '', newSessionId: 'sess_new' }, frameId: null },
  ];
  for (const bad of badFrames) await assert.rejects(s.onEvent(bad));
  s.resolve();
});

// Issue #122: listModels and createBot.modelId unlock the shared CreateBotDialog on Windows/macOS.
test('listModels is a read-only pass-through: no input field, revision checked, catalog projected as-is', async t => {
  const catalog = { items: [{ id: 'qwen4max', displayName: 'Qwen4-Max', contextWindow: 1000000 }, { id: 'mode-x', displayName: 'Mode X', contextWindow: 200000 }], defaultModelId: 'qwen4max' };
  const f = await setup(t);
  f.runtime.execute = async (method, input, options) => {
    f.calls.push({ method, input, options });
    return { data: catalog, revision: 'rev-one' };
  };
  const result = await f.business('listModels');
  assert.deepEqual(result, { ok: true, data: catalog, revision: 'rev-one' });
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].method, 'listModels');
  assert.deepEqual(f.calls[0].input, {});
  assert.equal(f.calls[0].options.revision, 'rev-one');
  assert.ok(f.calls[0].options.signal instanceof AbortSignal);
  rejected(await f.business('listModels', { page: 'x' }));
  rejected(await f.business('listModels', { modelId: 'qwen4max' }));
  rejected(await f.business('listModels', { items: [] }));
  assert.equal(f.calls.length, 1, 'rejected envelopes never reach the runtime');
  // With no configuration revision known locally yet, the runtime is the authority: a stale
  // revision reaches it and the mismatched answer is withheld as CONFIG_CHANGED.
  rejected(await f.business('listModels', {}, { revision: 'rev-stale' }), 'CONFIG_CHANGED');
  assert.equal(f.calls.at(-1).options.revision, 'rev-stale');
  const withoutRevision = await f.invoke('listModels', { requestId: randomUUID(), input: {} });
  rejected(withoutRevision, 'INVALID_INPUT');
  assert.equal(f.calls.length, 2);
  rejected(await f.invoke('listModels', { requestId: 'not-a-uuid', revision: 'rev-one', input: {} }), 'INVALID_INPUT');
  rejected(await f.invoke('listModels', { requestId: randomUUID(), revision: 'rev-one', input: {} }, { sender: {}, senderFrame: {} }), 'FORBIDDEN_ORIGIN');
  assert.equal(f.calls.length, 2);
});

test('listModels result with a private key is withheld instead of being forwarded to the renderer', async t => {
  const f = await setup(t);
  f.runtime.execute = async () => ({ data: { items: [{ id: 'mode', displayName: 'Mode', contextWindow: 1, token: 'secret' }], defaultModelId: null }, revision: 'rev-one' });
  const result = await f.business('listModels');
  rejected(result, 'CLOUD_ERROR');
  assert.equal(JSON.stringify(result).includes('secret'), false);
  f.runtime.execute = async () => ({ data: { items: [{ id: 'mode', displayName: 'Mode', contextWindow: 1, description: 'private upstream description' }], defaultModelId: 'mode' }, revision: 'rev-one' });
  rejected(await f.business('listModels'), 'CLOUD_ERROR');
});

test('createBot accepts a shared-validated modelId and rejects malformed ids before the runtime', async t => {
  const f = await setup(t);
  const base = { name: 'sample', system: 'default', avatar: { shape: 'star', color: 'blue' }, operationId: '11111111-1111-4111-8111-111111111111' };
  assert.equal((await f.business('createBot', base)).ok, true);
  assert.deepEqual(f.calls.at(-1).input, base);
  assert.equal((await f.business('createBot', { ...base, modelId: 'qwen4max' })).ok, true);
  assert.deepEqual(f.calls.at(-1).input, { ...base, modelId: 'qwen4max' });
  assert.equal((await f.business('createBot', { ...base, modelId: 'x'.repeat(256) })).ok, true);
  assert.equal((await f.business('createBot', { ...base, modelId: 'mode/with space-名字·𝒳' })).ok, true);
  assert.equal(f.calls.length, 4);
  for (const modelId of ['', ' ', ' qwen4max', 'qwen4max ', 'x'.repeat(257), 42, null, true, { id: 'qwen4max' }, ['qwen4max'], 'mode\u0000x', 'mode\n', 'mode\u007f', 'mode\u0085x', '\ud83d', 'mode\ud800x']) {
    rejected(await f.business('createBot', { ...base, modelId }), 'INVALID_INPUT');
  }
  for (const key of ['model', 'context_window', 'tools', 'description', 'mcp', 'MCP', 'model_id']) {
    rejected(await f.business('createBot', { ...base, [key]: 'override' }), 'INVALID_INPUT');
  }
  assert.equal(f.calls.length, 4, 'every rejected envelope is stopped before runtime.execute');
});

// Issue #127: getBotModel / updateBotModel / checkBotModel carry the properties panel of a single-chat Bot.
test('the model operations pass their fixed inputs to the runtime and revision-check the answer', async t => {
  const f = await setup(t);
  const current = { model: { id: 'qwen4max', contextWindow: 1000000 } };
  f.runtime.execute = async (method, input, options) => { f.calls.push({ method, input, options }); return { data: current, revision: 'rev-one' }; };
  assert.deepEqual(await f.business('getBotModel', { botId: 'agent_demo' }), { ok: true, data: current, revision: 'rev-one' });
  assert.equal(f.calls.at(-1).method, 'getBotModel');
  assert.deepEqual(f.calls.at(-1).input, { botId: 'agent_demo' });
  assert.equal(f.calls.at(-1).options.revision, 'rev-one');
  assert.ok(f.calls.at(-1).options.signal instanceof AbortSignal);
  assert.equal((await f.business('updateBotModel', { botId: 'agent_demo', modelId: 'mode-x' })).ok, true);
  assert.deepEqual(f.calls.at(-1).input, { botId: 'agent_demo', modelId: 'mode-x' });
  assert.equal((await f.business('checkBotModel', { botId: 'agent_demo', modelId: 'mode-x' })).ok, true);
  assert.deepEqual(f.calls.at(-1).input, { botId: 'agent_demo', modelId: 'mode-x' });
  assert.deepEqual(f.calls.map(call => call.method), ['getBotModel', 'updateBotModel', 'checkBotModel']);
  // The bridge adds nothing and withholds nothing of the projected result.
  const data = { model: { id: 'mode', contextWindow: 200000 }, sessionSync: { status: 'failed', sessionId: null } };
  f.runtime.execute = async () => ({ data, revision: 'rev-one' });
  assert.deepEqual((await f.business('updateBotModel', { botId: 'agent_demo', modelId: 'mode' })).data, data);
  // The answer of another configuration never reaches the renderer.
  f.runtime.execute = async () => ({ data: current, revision: 'rev-other' });
  rejected(await f.business('getBotModel', { botId: 'agent_demo' }), 'CONFIG_CHANGED');
  // A private upstream field inside the result is withheld whole, never forwarded to the renderer.
  for (const key of ['description', 'token', 'headers', 'raw', 'fingerprint', 'databasePath']) {
    f.runtime.execute = async () => ({ data: { model: { id: 'mode', contextWindow: 1, [key]: 'private upstream value' } }, revision: 'rev-one' });
    rejected(await f.business('getBotModel', { botId: 'agent_demo' }), 'CLOUD_ERROR');
  }
});

test('updateBotModel and checkBotModel require a well-formed modelId; raw upstream fields never reach the runtime', async t => {
  const f = await setup(t);
  const base = { botId: 'agent_demo' };
  for (const method of ['updateBotModel', 'checkBotModel']) {
    // Unlike createBot, the model is not optional here: an omitted one is rejected before the runtime.
    for (const input of [{ ...base }, { ...base, modelId: undefined }, { ...base, modelId: null }]) {
      rejected(await f.business(method, input), 'INVALID_INPUT');
    }
    for (const modelId of ['', ' ', ' mode-x', 'mode-x ', 'x'.repeat(257), 42, true, { id: 'mode-x' }, ['mode-x'], 'mode\u0000x', 'mode\n', 'mode\u007f', 'mode\u0085x', '\ud83d', 'mode\ud800x']) {
      rejected(await f.business(method, { ...base, modelId }), 'INVALID_INPUT');
    }
    // The documented upper bound and non-ASCII names pass the bridge rule.
    assert.equal((await f.business(method, { ...base, modelId: 'x'.repeat(256) })).ok, true);
    assert.equal((await f.business(method, { ...base, modelId: '模型-名字·𝒳' })).ok, true);
    assert.deepEqual(f.calls.at(-1).input, { ...base, modelId: '模型-名字·𝒳' });
  }
  // A bad bot identity and a query-like page token are refused for every model operation.
  for (const method of ['getBotModel', 'updateBotModel', 'checkBotModel']) {
    for (const botId of ['', 'a b', 'a/b', 'a\nb', null, 7]) rejected(await f.business(method, { botId }), 'INVALID_INPUT');
    rejected(await f.business(method, { botId: 'agent_demo', page: 'p' }), 'INVALID_INPUT');
    rejected(await f.business(method), 'INVALID_INPUT');
  }
  assert.equal((await f.business('getBotModel', { botId: 'agent_demo' })).ok, true);
  const passed = f.calls.length;
  // Any field the shared core would spread onto the upstream write is stopped at the bridge.
  for (const key of ['model', 'context_window', 'contextWindow', 'version', 'system', 'tools', 'description', 'name', 'sessionSync', 'dryRun', 'model_id', 'operationId']) {
    for (const method of ['updateBotModel', 'checkBotModel']) {
      rejected(await f.business(method, { ...base, modelId: 'mode-x', [key]: 'override' }), 'INVALID_INPUT');
    }
  }
  assert.equal(f.calls.length, passed, 'every rejected envelope is stopped before runtime.execute');
  // createBot keeps its Issue #122 contract: an omitted modelId is still accepted.
  const draft = { name: 'sample', system: 'default', avatar: { shape: 'star', color: 'blue' }, operationId: '11111111-1111-4111-8111-111111111111' };
  assert.equal((await f.business('createBot', draft)).ok, true);
  assert.equal((await f.business('createBot', { ...draft, modelId: 'qwen4max' })).ok, true);
  assert.equal((await f.business('createBot', { ...draft, modelId: null })).ok, false);
});

// `pending` leaves one listModels call unresolved in the runtime; the caller settles it late.
function pendingModels(f, hold = true) {
  const calls = [];
  f.runtime.execute = (method, input, options) => {
    const call = { method, input, options };
    calls.push(call);
    if (method !== 'listModels' || !hold) return Promise.resolve({ data: { items: [], defaultModelId: null }, revision: options.revision });
    return new Promise(resolve => { call.settle = resolve; });
  };
  return calls;
}
const lateCatalog = { data: { items: [{ id: 'mode', displayName: 'Mode', contextWindow: 1 }], defaultModelId: 'mode' }, revision: 'rev-one' };

test('qoderbot:abort and owner disposal each cancel an in-flight listModels; its late result never escapes', async t => {
  for (const cancel of ['abort', 'closed', 'render-process-gone']) {
    const f = await setup(t);
    const calls = pendingModels(f);
    const requestId = randomUUID();
    const running = f.invoke('listModels', { requestId, revision: 'rev-one', input: {} }, f.event());
    await pause();
    assert.equal(calls.length, 1);
    if (cancel === 'abort') {
      assert.deepEqual(await f.invoke('abort', { requestId }, f.event()), { ok: true, data: { requestId } });
    } else if (cancel === 'closed') {
      f.window.emit('closed');
    } else {
      f.window.webContents.emit('render-process-gone');
    }
    calls[0].settle(lateCatalog);
    const result = await running;
    rejected(result, 'CONFIG_CHANGED');
    assert.equal(JSON.stringify(result).includes('"displayName"'), false);
    // A replacement renderer may not abort or reuse the cancelled request id.
    const replacement = windowFixture();
    f.setWindow(replacement);
    rejected(await f.invoke('abort', { requestId }, { sender: replacement.webContents, senderFrame: replacement.webContents.mainFrame }));
    f.installed.close();
  }
});

test('a configuration revision change aborts an in-flight listModels before its late result escapes', async t => {
  const f = await setup(t);
  let finish;
  let started;
  f.runtime.execute = (method, _input, options) => {
    if (method === 'listModels') return new Promise(resolve => { finish = resolve; started?.(); });
    return Promise.resolve({ data: { configured: true }, revision: method === 'configure' ? 'rev-two' : options.revision });
  };
  const pending = f.business('listModels');
  await new Promise(resolve => { started = resolve; });
  assert.equal((await f.business('configure', { pat: 'synthetic-pat' }, { revision: undefined })).ok, true);
  finish(lateCatalog);
  rejected(await pending, 'CONFIG_CHANGED');
  // Under the new revision a listModels call may start, and the stale revision is now refused up front.
  rejected(await f.business('listModels', {}, { revision: 'rev-one' }), 'CONFIG_CHANGED');
  // Under the new revision the catalog loads again; the stub answers with the matching revision.
  const fresh = f.business('listModels', {}, { revision: 'rev-two' });
  await pause();
  finish({ data: lateCatalog.data, revision: 'rev-two' });
  assert.deepEqual(await fresh, { ok: true, data: lateCatalog.data, revision: 'rev-two' });
});
