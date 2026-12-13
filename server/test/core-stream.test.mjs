import test from 'node:test';
import assert from 'node:assert/strict';
import { runSessionStream, createSseParser, normalizeCloudFrame } from '../stream.mjs';
import { AppError } from '../errors.mjs';
import { deferred } from './helpers.mjs';

function fixture({ frames = [], pages = [[]], cursor = null, warning = false } = {}) {
  const controller = new AbortController(), calls = [], output = [];
  let canceled = 0, unlocked = 0, reads = 0, pageIndex = 0;
  const session = { id: 'session', botId: 'bot', archived: false, status: 'running' };
  const reader = { async read() { reads++; return frames.length ? { value: new TextEncoder().encode(frames.shift()), done: false } : { done: true }; },
    async cancel() { canceled++; }, releaseLock() { unlocked++; } };
  const context = { controller, signal: controller.signal, isCurrent: () => true, assertCurrent() {},
    cache: { upsertMessages() { if (warning) throw new AppError('CACHE_ERROR'); } }, cacheWarning() {} };
  const client = { async openStream() { calls.push('stream'); return { status: 200, headers: new Headers({ 'content-type': 'text/event-stream' }), body: { getReader: () => reader } }; },
    async listEvents() { calls.push('history'); const data = pages[pageIndex++]; return { data, has_more: pageIndex < pages.length, next_page: pageIndex < pages.length ? `page${pageIndex}` : null }; } };
  const botService = { async assertLive() { return { id: 'bot', kind: 'chat' }; }, registerBotStream() { return () => calls.push('release'); } };
  const sessionService = { async getSessionState() { calls.push('session'); return { session: { ...session } }; }, isCanceling() { return false; } };
  const run = (options = {}) => runSessionStream(client, 'session', cursor, { context, botService, sessionService,
    onEvent: frame => { output.push(frame); }, onHeartbeat() {}, ...options });
  return { run, controller, context, session, client, calls, output, reader, stats: () => ({ canceled, unlocked, reads }) };
}
const frame = event => `id: wire-id\ndata: ${JSON.stringify(event)}\n\n`;
const message = (id, text = id) => ({ id, type: 'agent.message', content: [{ type: 'text', text }] });

test('transport-free runner opens stream before paginated history, preserves complete IDs and deduplicates', async () => {
  const f = fixture({ pages: [[message('new')], [message('old')]], frames: [frame(message('new')), frame(message('live'))] });
  await f.run();
  assert.ok(f.calls.indexOf('stream') < f.calls.indexOf('history'));
  assert.deepEqual(f.output.filter(x => x.event.type === 'message.complete').map(x => x.frameId), ['old', 'new', 'live']);
  assert.equal(f.output.some(x => x.frameId === 'wire-id'), false);
  assert.deepEqual(f.stats().canceled, 1); assert.deepEqual(f.stats().unlocked, 1);
});

test('transport-free callbacks provide backpressure and local abort cancels/releases reader', async () => {
  const f = fixture({ cursor: 'anchor', frames: [frame(message('live'))] });
  const entered = deferred(), release = deferred();
  const task = f.run({ onEvent: async ({ event }) => { if (event.type === 'ready') { entered.resolve(); await release.promise; } } });
  const rejected = assert.rejects(task, { code: 'CONFIG_CHANGED' });
  await entered.promise;
  assert.equal(f.stats().reads, 0);
  f.controller.abort(); await rejected; release.resolve();
  assert.equal(f.stats().canceled, 1); assert.equal(f.stats().unlocked, 1);
});

test('transport-free runner hides welcome, refreshes idle and reports cache warning', async () => {
  const welcome = { id: 'welcome', type: 'user.message', content: [{ type: 'text', text: 'hidden' }] };
  const f = fixture({ warning: true, pages: [[message('reply'), welcome]], frames: [frame({ id: 'idle', type: 'session.status_idle' })] });
  f.session.welcome = { status: 'sent', messageId: 'welcome' };
  await f.run();
  assert.equal(f.output.find(x => x.frameId === 'welcome').event.type, 'cursor');
  assert.equal(f.output.find(x => x.frameId === 'idle').event.status, 'running');
  assert.ok(f.calls.filter(x => x === 'session').length >= 2);
  assert.equal(f.output.find(x => x.event.type === 'error').event.error.code, 'CACHE_ERROR');
});

test('transport-free heartbeat awaits the transport callback without creating an event', async t => {
  const f = fixture({ cursor: 'anchor' }), reading = deferred(), ready = deferred();
  const pending = deferred();
  f.reader.read = () => { reading.resolve(); return pending.promise; };
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let beats = 0;
  const task = f.run({ onEvent({ event }) { if (event.type === 'ready') ready.resolve(); }, onHeartbeat() { beats++; f.controller.abort(); } });
  const rejected = assert.rejects(task, { code: 'CONFIG_CHANGED' });
  await ready.promise; await reading.promise;
  t.mock.timers.tick(15000);
  await rejected;
  assert.equal(beats, 1);
  assert.equal(f.stats().canceled, 1); assert.equal(f.stats().unlocked, 1);
  pending.resolve({ done: true });
});

test('transport-free runner disposes invalid bodies and late stream responses after local abort', async () => {
  for (const late of [false, true]) {
    const f = fixture({ cursor: 'anchor' }), entered = deferred(), release = deferred();
    let canceled = 0;
    f.client.openStream = async () => {
      entered.resolve(); if (late) await release.promise;
      return { status: 200, headers: new Headers({ 'content-type': late ? 'text/event-stream' : 'application/json' }),
        body: { cancel() { canceled++; } } };
    };
    const task = f.run();
    const rejected = assert.rejects(task, { code: late ? 'CONFIG_CHANGED' : 'CLOUD_ERROR' });
    await entered.promise;
    if (late) f.controller.abort();
    await rejected; release.resolve(); await new Promise(resolve => setImmediate(resolve));
    assert.equal(canceled, 1);
  }
});

test('transport-free parser and normalization reject invalid IDs and incomplete frames', async () => {
  const frames = [], parser = createSseParser(x => frames.push(x));
  parser.push('data: {"id":"complete","type":"session.updated"}\n\n');
  parser.push('data: {"id":"incomplete","type":"session.updated"}'); parser.finish();
  assert.equal(frames.length, 1);
  assert.equal(normalizeCloudFrame(frames[0], 'session').frameId, 'complete');
  assert.throws(() => normalizeCloudFrame({ data: '{"id":"bad\\u0000id","type":"session.updated"}' }, 'session'), { code: 'CLOUD_ERROR' });
  const f = fixture({ cursor: 'anchor', frames: ['data: ' + 'x'.repeat(1024 * 1024) + '\n\n'] });
  await assert.rejects(f.run(), { code: 'CLOUD_ERROR' });
  assert.equal(f.stats().canceled, 1);
});
