import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { api, withApp, mockCloud, deferred , textBody } from './helpers.mjs';
import { AppError } from '../errors.mjs';
import { createQcaClient } from '../qca-client.mjs';

async function frameReader(reader) {
  const decoder = new TextDecoder();
  let buffer = '';
  const next = async () => {
    for (;;) {
      const separator = buffer.indexOf('\n\n');
      if (separator >= 0) {
        const text = buffer.slice(0, separator); buffer = buffer.slice(separator + 2);
        if (!text.includes('data:')) continue;
        const data = text.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
        return { event: JSON.parse(data), frameId: text.match(/^id: (.+)$/m)?.[1] ?? null };
      }
      const result = await reader.read();
      if (result.done) throw new Error('SSE ended before expected frame');
      buffer += decoder.decode(result.value, { stream: true });
    }
  };
  next.remaining = () => buffer;
  return next;
}

const connect = async origin => (await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } })).data.revision;

for (const [label, failure, retryable] of [
  ...['UND_ERR_SOCKET', 'UND_ERR_BODY_TIMEOUT', 'ECONNRESET', 'ETIMEDOUT'].map(code =>
    [code, new TypeError('private network details', { cause: { code } }), true]),
  ['unknown TypeError', new TypeError('private usage details'), false],
  ['decoder cause', new TypeError('private decoding details', { cause: { code: 'Z_DATA_ERROR' } }), false],
  ['SyntaxError with network cause', new SyntaxError('private JSON', { cause: { code: 'UND_ERR_SOCKET' } }), false],
]) {
  test(`SSE reader ${label} has precise retryability and permits explicit same-Session resubscription`, async () => {
    const cloud = mockCloud();
    let source;
    cloud.hooks.set('GET /sessions/sess_demo/events/stream', () => new Response(new ReadableStream({
      start(controller) { source = controller; },
    }), { headers: { 'Content-Type': 'Text/Event-Stream; charset=UTF-8' } }));
    await withApp(cloud, async origin => {
      const revision = await connect(origin);
      const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision, 'Last-Event-ID': 'evt_anchor' }, signal: AbortSignal.timeout(5000) });
      const reader = response.body.getReader(), next = await frameReader(reader);
      assert.equal((await next()).event.type, 'ready');
      source.error(failure);
      assert.deepEqual((await next()).event.error, { code: 'CLOUD_ERROR', message: '云端请求失败', retryable });
      assert.equal((await reader.read()).done, true);
      assert.equal(cloud.calls.find(call => call.path.endsWith('/events/stream')).signal.aborted, true);
      if (retryable) {
        const again = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision, 'Last-Event-ID': 'evt_anchor' }, signal: AbortSignal.timeout(5000) });
        const againReader = again.body.getReader();
        assert.equal((await (await frameReader(againReader))()).event.type, 'ready');
        await againReader.cancel();
      }
      assert.equal(cloud.calls.filter(call => call.method === 'POST' && (call.path === '/sessions' || call.path.endsWith('/events'))).length, 0);
    });
  });
}

test('startup reader network cause survives pump failure sanitization without ready', async () => {
  const cloud = mockCloud(), read = deferred();
  cloud.hooks.set('GET /sessions/sess_demo/events/stream', () => new Response(new ReadableStream({
    pull(controller) { read.resolve(); controller.error(new TypeError('private socket', { cause: { code: 'UND_ERR_SOCKET' } })); },
  }, { highWaterMark: 0 }), { headers: { 'Content-Type': 'text/event-stream' } }));
  cloud.hooks.set('GET /sessions/sess_demo/events', async () => { await read.promise; return new Promise(() => {}); });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision }, signal: AbortSignal.timeout(5000) });
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: { code: 'CLOUD_ERROR', message: '云端请求失败', retryable: true } });
    assert.equal(cloud.calls.find(call => call.path.endsWith('/events/stream')).signal.aborted, true);
  });
});

test('unofficial status alias and archived metadata are not treated as cloud facts', async () => {
  const { normalizeCloudFrame } = await import('../stream.mjs');
  const normalize = raw => normalizeCloudFrame({ id: null, data: JSON.stringify(raw) }, 'sess_demo');
  assert.deepEqual(normalize({ id: 'alias', type: 'session.status_rescheduling', archived: true }),
    { event: { type: 'cursor', sessionId: 'sess_demo' }, frameId: 'alias' });
  for (const extra of [{ archived: true }, { archived_at: '2026-01-01' }, { archived_at: { private: 'secret' } }]) {
    assert.deepEqual(normalize({ id: 'official', type: 'session.status_running', ...extra }),
      { event: { type: 'session.status', status: 'running', archived: false, sessionId: 'sess_demo' }, frameId: 'official' });
  }
});

test('HTTP anchor recovery replays offline deltas with start reset then only final after completion', async () => {
  const cloud = mockCloud();
  cloud.emit('sess_demo', { id: 'full_anchor', type: 'future.event' });
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const open = async cursor => {
      const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision, 'Last-Event-ID': cursor }, signal: AbortSignal.timeout(5000) });
      assert.equal(response.status, 200);
      const reader = response.body.getReader(), next = await frameReader(reader);
      assert.equal((await next()).event.type, 'ready');
      return { reader, next };
    };
    const emitDelta = text => cloud.emit('sess_demo', { type: 'event_delta', event_id: 'answer', delta: { type: 'content_delta', index: 0, content: { type: 'text', text } } });
    let latestCursor = 'full_anchor', recoveryAnchor = null;
    const first = await open(latestCursor);
    cloud.emit('sess_demo', { type: 'event_start', event: { id: 'answer', type: 'agent.message' } });
    emitDelta('one');
    const start = await first.next();
    assert.equal(start.event.type, 'message.start');
    assert.equal(start.frameId, null);
    recoveryAnchor ??= latestCursor;
    assert.equal(recoveryAnchor, 'full_anchor');
    assert.equal((await first.next()).event.text, 'one');
    cloud.emit('sess_demo', { id: 'interleaved_complete', type: 'future.event' });
    const interleaved = await first.next();
    assert.deepEqual(interleaved.event, { type: 'cursor', sessionId: 'sess_demo' });
    assert.equal(interleaved.frameId, 'interleaved_complete');
    latestCursor = interleaved.frameId;
    assert.equal(latestCursor, 'interleaved_complete');
    assert.equal(recoveryAnchor, 'full_anchor');
    assert.notEqual(latestCursor, recoveryAnchor);
    const stopped = deferred();
    cloud.calls.find(call => call.path.endsWith('/events/stream')).signal.addEventListener('abort', () => stopped.resolve(), { once: true });
    await first.reader.cancel();
    await stopped.promise;
    emitDelta('two');
    emitDelta('three');
    assert.deepEqual(app.locals.configStore.snapshot().cache.listMessages('sess_demo'), []);
    assert.deepEqual(cloud.events.get('sess_demo').map(event => event.id), ['full_anchor', 'interleaved_complete']);
    const recovered = await open(recoveryAnchor ?? latestCursor);
    const recoveryCall = cloud.calls.filter(call => call.method === 'GET' && call.path === '/sessions/sess_demo/events/stream').at(-1);
    assert.equal(recoveryCall.headers.get('Last-Event-ID'), 'full_anchor');
    assert.notEqual(recoveryCall.headers.get('Last-Event-ID'), 'interleaved_complete');
    let draft = 'stale temporary text';
    const reset = await recovered.next();
    assert.equal(reset.event.type, 'message.start');
    assert.equal(reset.frameId, null);
    recoveryAnchor ??= latestCursor;
    assert.equal(recoveryAnchor, 'full_anchor');
    assert.equal(latestCursor, 'interleaved_complete');
    assert.notEqual(latestCursor, recoveryAnchor);
    draft = '';
    for (const text of ['one', 'two', 'three']) {
      // The mock replays each retained fragment after its complete anchor.
      if (text === 'two') {
        const replayCursor = await recovered.next();
        assert.deepEqual(replayCursor.event, { type: 'cursor', sessionId: 'sess_demo' });
        assert.equal(replayCursor.frameId, 'interleaved_complete');
        latestCursor = replayCursor.frameId;
        assert.equal(latestCursor, 'interleaved_complete');
        assert.equal(recoveryAnchor, 'full_anchor');
        assert.notEqual(latestCursor, recoveryAnchor);
      }
      const frame = await recovered.next();
      assert.equal(frame.event.type, 'message.delta');
      assert.equal(frame.event.text, text);
      assert.equal(frame.frameId, null);
      draft += frame.event.text;
    }
    assert.equal(draft, 'onetwothree');
    // Delta-ID cursors do not replay retained fragments; only new frames follow.
    const deltaCursor = await open('answer');
    emitDelta('four');
    assert.equal((await deltaCursor.next()).event.text, 'four');
    assert.equal((await recovered.next()).event.text, 'four');
    cloud.emit('sess_demo', { id: 'answer', type: 'agent.message', content: [{ type: 'text', text: 'authoritative final' }] });
    for (const subscription of [recovered, deltaCursor]) {
      const frame = await subscription.next();
      assert.equal(frame.event.type, 'message.complete');
      assert.equal(frame.frameId, 'answer');
      assert.equal(frame.event.message.text, 'authoritative final');
      if (subscription === recovered) {
        draft = frame.event.message.text;
        latestCursor = frame.frameId;
        recoveryAnchor = null;
        assert.equal(draft, 'authoritative final');
        assert.equal(latestCursor, 'answer');
        assert.equal(recoveryAnchor, null);
      }
      await subscription.reader.cancel();
    }
    const finalReplay = await open('full_anchor');
    const finalReplayCursor = await finalReplay.next();
    assert.deepEqual(finalReplayCursor.event, { type: 'cursor', sessionId: 'sess_demo' });
    assert.equal(finalReplayCursor.frameId, 'interleaved_complete');
    const final = await finalReplay.next();
    assert.equal(final.event.type, 'message.complete');
    assert.equal(final.frameId, 'answer');
    assert.equal(final.event.message.text, 'authoritative final');
    cloud.emit('sess_demo', { id: 'end_marker', type: 'future.event' });
    const end = await finalReplay.next();
    assert.deepEqual(end.event, { type: 'cursor', sessionId: 'sess_demo' });
    assert.equal(end.frameId, 'end_marker');
    await finalReplay.reader.cancel();
    assert.deepEqual(app.locals.configStore.snapshot().cache.listMessages('sess_demo'), [
      { id: 'answer', sessionId: 'sess_demo', role: 'assistant', text: 'authoritative final', images: [], createdAt: null, speaker: null, sender: null },
    ]);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && (call.path === '/sessions' || call.path.endsWith('/events'))).length, 0);
  });
});

test('unknown provider cursor returns JSON404 rather than a fake successful subscription', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision, 'Last-Event-ID': 'does_not_exist' }, signal: AbortSignal.timeout(5000) });
    assert.equal(response.status, 404);
    assert.equal((await response.json()).error.code, 'SESSION_NOT_FOUND');
  });
});

test('upstream200 JSON is not accepted as an established SSE subscription', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    cloud.hooks.set('GET /sessions/sess_demo/events/stream', () => cloud.json({ error: { message: 'private upstream data' } }));
    const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, {
      headers: { 'X-QoderBot-Revision': revision, 'Last-Event-ID': 'evt_anchor' }, signal: AbortSignal.timeout(5000),
    });
    try {
      assert.equal(response.status, 502);
      assert.match(response.headers.get('content-type'), /application\/json/);
      const error = await response.json();
      assert.equal(error.error.code, 'CLOUD_ERROR');
      assert.equal(JSON.stringify(error).includes('private upstream data'), false);
    } finally { await response.body?.cancel().catch(() => {}); }
  });
});

test('initial catchup aborts its upstream stream when buffered events exceed1MiB', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const entered = deferred(), release = deferred();
    cloud.hooks.set('GET /sessions/sess_demo/events', async () => { entered.resolve(); await release.promise; });
    const controller = new AbortController();
    const responsePromise = fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) }).catch(() => null);
    try {
      await entered.promise;
      const call = cloud.calls.find(call => call.path.endsWith('/events/stream'));
      const aborted = deferred();
      call.signal.addEventListener('abort', () => aborted.resolve(), { once: true });
      for (let i = 0; i < 6; i++) cloud.emit('sess_demo', { id: `evt_buffer_${i}`, type: 'agent.message', content: [{ type: 'text', text: 'x'.repeat(200000) }] });
      await aborted.promise;
      assert.equal(call.signal.aborted, true);
      release.resolve();
      const response = await responsePromise;
      if (response) {
        const body = await response.text();
        assert.equal(body.includes('"type":"ready"'), false);
      }
    } finally { release.resolve(); controller.abort(); await responsePromise; }
  });
});

test('HTTP upstream SSE decoding preserves Chinese split into individual UTF8 bytes', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  const data = { id: 'evt_utf8', type: 'agent.message', content: [{ type: 'text', text: '中文回复' }] };
  const bytes = new TextEncoder().encode(`id: evt_utf8\nevent: agent.message\ndata: ${JSON.stringify(data)}\n\n`);
  cloud.hooks.set('GET /sessions/sess_demo/events/stream', () => new Response(new ReadableStream({
    start(controller) { for (const byte of bytes) controller.enqueue(Uint8Array.of(byte)); controller.close(); },
  }), { headers: { 'Content-Type': 'text/event-stream' } }));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision, 'Last-Event-ID': 'evt_anchor' } });
    const next = await frameReader(response.body.getReader());
    assert.equal((await next()).event.type, 'ready');
    assert.equal((await next()).event.message.text, '中文回复');
  });
});

test('SQLite SSE write failures warn but do not discard complete replies or close the live stream', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const controller = new AbortController();
    try {
      const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) });
      const next = await frameReader(response.body.getReader());
      assert.equal((await next()).event.type, 'ready');
      app.locals.configStore.snapshot().cache.close();
      cloud.emit('sess_demo', { id: 'evt_after_cache_error', type: 'agent.message', content: [{ type: 'text', text: 'must survive' }] });
      const frames = [await next(), await next()];
      assert.ok(frames.some(frame => frame.event.type === 'message.complete' && frame.event.message.text === 'must survive'));
      assert.ok(frames.some(frame => frame.event.type === 'error' && frame.event.error.code === 'CACHE_ERROR'));
      cloud.emit('sess_demo', { id: 'evt_still_live', type: 'agent.message', content: [{ type: 'text', text: 'still live' }] });
      let later = await next();
      if (later.event.type === 'error') later = await next();
      assert.equal(later.event.type, 'message.complete');
      assert.equal(later.event.message.text, 'still live');
    } finally { controller.abort(); }
  });
});

test('archiving the current idle Bot ends its SSE with BOT_ARCHIVED but never cancels the Session', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const controller = new AbortController();
    try {
      const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) });
      const reader = response.body.getReader();
      const next = await frameReader(reader);
      assert.equal((await next()).event.type, 'ready');
      assert.equal((await api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision })).status, 200);
      const ended = await next();
      assert.equal(ended.event.error.code, 'BOT_ARCHIVED');
      assert.equal(next.remaining().trim(), '');
      assert.equal((await reader.read()).done, true);
      assert.equal(cloud.calls.some(call => call.path.endsWith('/cancel')), false);
    } finally { controller.abort(); }
  });
});

test('idle subscription emits a comment heartbeat after15seconds without making a UI message', { timeout: 25000 }, async () => {
  const cloud = mockCloud();
  cloud.emit('sess_demo', { id: 'evt_anchor', type: 'fixture.anchor' });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const controller = new AbortController();
    try {
      const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision, 'Last-Event-ID': 'evt_anchor' }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(23000)]) });
      assert.equal(response.status, 200);
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const rawFrame = async () => {
        while (!buffer.includes('\n\n')) {
          const chunk = await reader.read();
          if (chunk.done) throw new Error('Stream ended before heartbeat');
          buffer += decoder.decode(chunk.value, { stream: true });
        }
        const end = buffer.indexOf('\n\n');
        const frame = buffer.slice(0, end); buffer = buffer.slice(end + 2);
        return frame;
      };
      assert.match(await rawFrame(), /"type":"ready"/);
      const start = performance.now();
      const text = await rawFrame();
      assert.match(text, /^:.*$/);
      assert.equal(text.includes('data:'), false);
      assert.ok(performance.now() - start >= 14000);
    } finally { controller.abort(); }
  });
});

test('parser handles fragmented CRLF, multiline data, comments and multiple events in a chunk', async () => {
  const { createSseParser } = await import('../stream.mjs');
  const frames = [];
  const parser = createSseParser(frame => frames.push(frame));
  const source = ': heartbeat\r\n\r\nid: evt_1\r\nevent: agent.message\r\ndata: {"type":"agent.message",\r\ndata: "content":[]}\r\n\r\nid: evt_2\nevent: session.status_idle\ndata: {"type":"session.status_idle"}\n\n';
  for (const character of source) parser.push(character);
  parser.finish();
  assert.equal(frames.length, 2);
  assert.equal(frames[0].id, 'evt_1');
  assert.equal(frames[0].event, 'agent.message');
  assert.equal(JSON.parse(frames[0].data).type, 'agent.message');
  assert.equal(frames[1].id, 'evt_2');
});

test('malformed upstream JSON and newline-bearing event IDs cannot become public SSE frames', async () => {
  const { normalizeCloudFrame } = await import('../stream.mjs');
  assert.throws(() => normalizeCloudFrame({ id: 'evt_bad', event: 'agent.message', data: '{"private":"secret"' }, 'sess_demo'));
  assert.throws(() => normalizeCloudFrame({ id: 'evt_bad', event: 'agent.message', data: JSON.stringify({
    id: 'evt_bad\nevent: injected', type: 'agent.message', content: [{ type: 'text', text: 'safe text' }],
  }) }, 'sess_demo'));
});

test('normalization keeps authoritative complete event IDs but never delta IDs or thinking text', async () => {
  const { normalizeCloudFrame } = await import('../stream.mjs');
  const normalize = data => normalizeCloudFrame({ id: 'evt_answer', event: data.type, data: JSON.stringify(data) }, 'sess_demo');
  const start = normalize({ type: 'event_start', event: { id: 'evt_answer', type: 'agent.message' } });
  assert.equal(start.event.type, 'message.start');
  assert.equal(start.frameId, null);
  const delta = normalize({ type: 'event_delta', event_id: 'evt_answer', delta: { type: 'content_delta', index: 0, content: { type: 'text', text: '中文' } } });
  assert.equal(delta.event.text, '中文');
  assert.equal(delta.frameId, null);
  const complete = normalize({ id: 'evt_answer', type: 'agent.message', content: [{ type: 'thinking', thinking: 'secret-thinking' }, { type: 'text', text: '全文' }] });
  assert.equal(complete.frameId, 'evt_answer');
  assert.equal(complete.event.message.text, '全文');
  const hidden = normalize({ id: 'evt_answer', type: 'agent.thinking', content: [{ type: 'text', text: 'secret-thinking' }] });
  assert.equal(hidden.event.type, 'cursor');
  assert.equal(JSON.stringify(hidden).includes('secret-thinking'), false);
});

test('SSE writer waits for drain and exits on close instead of accumulating writes', async () => {
  const { writeSse } = await import('../sse.mjs');
  const res = new EventEmitter(); res.destroyed = false; res.writableEnded = false;
  const writes = [];
  res.write = value => { writes.push(value); return false; };
  let finished = false;
  const pending = writeSse(res, { type: 'cursor', sessionId: 'sess_demo' }, 'evt_complete').then(() => { finished = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(finished, false);
  assert.equal(res.listenerCount('drain'), 1);
  assert.match(writes[0], /^id: evt_complete\nevent: qoderbot\ndata:/);
  res.emit('drain'); await pending;
  const closed = writeSse(res, { type: 'ready', sessionId: 'sess_demo' }, null);
  res.destroyed = true; res.emit('close');
  await closed;
  assert.equal(res.listenerCount('drain'), 0);
});

test('HTTP stream establishes ready before send, forwards UTF8 complete reply and keeps idle stream open', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const controller = new AbortController();
    try {
      const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) });
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type'), /text\/event-stream/);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const next = await frameReader(response.body.getReader());
      assert.equal((await next()).event.type, 'ready');
      const sent = await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('你好'), revision });
      assert.equal(sent.status, 202);
      assert.equal((await next()).event.message.id, sent.data.userMessage.id);
      assert.equal((await next()).event.status, 'running');
      cloud.emit('sess_demo', { type: 'event_start', event: { id: 'evt_answer', type: 'agent.message' } }, { persist: false });
      cloud.emit('sess_demo', { type: 'event_delta', event_id: 'evt_answer', delta: { type: 'content_delta', index: 0, content: { type: 'text', text: '你' } } }, { persist: false });
      cloud.emit('sess_demo', { id: 'evt_answer', type: 'agent.message', content: [{ type: 'text', text: '你好，完整答案' }] });
      cloud.sessions[0].status = 'idle';
      cloud.emit('sess_demo', { id: 'evt_idle', type: 'session.status_idle' });
      assert.equal((await next()).frameId, null);
      assert.equal((await next()).frameId, null);
      const complete = await next();
      assert.equal(complete.event.message.text, '你好，完整答案');
      assert.equal(complete.frameId, 'evt_answer');
      assert.equal((await next()).event.status, 'idle');
      cloud.emit('sess_demo', { id: 'evt_after_idle', type: 'agent.message', content: [{ type: 'text', text: 'still connected' }] });
      assert.equal((await next()).event.message.text, 'still connected');
    } finally { controller.abort(); }
  });
});

test('upstream stream rejection returns JSON error without ready or SSE headers', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    cloud.hooks.set('GET /sessions/sess_demo/events/stream', () => cloud.error(404));
    const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision } });
    assert.equal(response.status, 404);
    assert.match(response.headers.get('content-type'), /application\/json/);
    assert.equal((await response.json()).error.code, 'SESSION_NOT_FOUND');
  });
});

test('no-cursor stream buffers while history catches messages in the initial connection window', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    cloud.hooks.set('GET /sessions/sess_demo/events', () => {
      assert.ok(cloud.state.subscribers.get('sess_demo')?.size > 0);
      cloud.emit('sess_demo', { id: 'evt_window', type: 'agent.message', content: [{ type: 'text', text: 'window reply' }] });
    });
    const controller = new AbortController();
    try {
      const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) });
      const next = await frameReader(response.body.getReader());
      const complete = await next();
      assert.equal(complete.event.type, 'message.complete');
      assert.equal(complete.event.message.id, 'evt_window');
      assert.equal((await next()).event.type, 'ready');
    } finally { controller.abort(); }
  });
});

test('disconnecting local stream aborts only the upstream subscription, not cloud execution', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  cloud.emit('sess_demo', { id: 'evt_anchor', type: 'fixture.anchor' });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const controller = new AbortController();
    const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision, 'Last-Event-ID': 'evt_anchor' }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) });
    const next = await frameReader(response.body.getReader());
    assert.equal((await next()).event.type, 'ready');
    const call = cloud.calls.find(call => call.path.endsWith('/events/stream'));
    assert.equal(call.headers.get('last-event-id'), 'evt_anchor');
    assert.equal(new URL(call.url).searchParams.get('event_deltas[]'), 'agent.message');
    const aborted = deferred();
    call.signal.addEventListener('abort', () => aborted.resolve(), { once: true });
    controller.abort(); await aborted.promise;
    assert.equal(cloud.calls.some(call => call.path.endsWith('/cancel')), false);
  });
});

test('unknown event types including inherited object keys remain body-free cursors', async () => {
  const { normalizeCloudFrame } = await import('../stream.mjs');
  for (const type of ['constructor', '__proto__', 'toString', 'unknown.event']) {
    assert.deepEqual(normalizeCloudFrame({ id: 'transport_id', data: JSON.stringify({ id: 'cloud_id', type, content: [{ type: 'text', text: 'private' }] }) }, 'sess_demo'),
      { event: { type: 'cursor', sessionId: 'sess_demo' }, frameId: 'cloud_id' });
  }
  for (const [type, status] of [['session.status_rescheduled', 'running'], ['session.status_terminated', 'unavailable']]) {
    assert.deepEqual(normalizeCloudFrame({ id: null, data: JSON.stringify({ id: 'cloud_status', type, archived: true }) }, 'sess_demo'),
      { event: { type: 'session.status', status, archived: false, sessionId: 'sess_demo' }, frameId: 'cloud_status' });
  }
});

test('empty supplied cursor is rejected rather than silently falling back to new history catchup', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin), controller = new AbortController();
    try {
      const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision, 'Last-Event-ID': '' }, signal: controller.signal });
      assert.equal(response.status, 400);
      assert.match(response.headers.get('content-type'), /application\/json/);
      assert.equal((await response.json()).error.code, 'INVALID_INPUT');
      assert.equal(cloud.calls.some(call => call.path.endsWith('/events')), false);
    } finally { controller.abort(); }
  });
});

test('corrupted UTF8 cannot be forwarded as a successful complete cloud message', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  const prefix = new TextEncoder().encode('data: {"id":"bad_utf8","type":"agent.message","content":[{"type":"text","text":"');
  const suffix = new TextEncoder().encode('"}]}\n\n');
  const bytes = new Uint8Array([...prefix, 0xff, ...suffix]);
  cloud.hooks.set('GET /sessions/sess_demo/events/stream', () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(bytes); controller.close(); },
  }), { headers: { 'Content-Type': 'text/event-stream' } }));
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision, 'Last-Event-ID': 'anchor' } });
    const reader = response.body.getReader(), next = await frameReader(reader);
    assert.equal((await next()).event.type, 'ready');
    assert.deepEqual((await next()).event.error, { code: 'CLOUD_ERROR', message: '云端请求失败', retryable: false });
    assert.equal((await reader.read()).done, true);
    assert.deepEqual(app.locals.configStore.snapshot().cache.listMessages('sess_demo'), []);
  });
});

// Dropping content validation would silently accept corrupted cloud message structures.
test('normalizer rejects broken content blocks and malformed status metadata canonically', async () => {
  const { normalizeCloudFrame } = await import('../stream.mjs');
  for (const raw of [
    { id: 'evt_bad', type: 'agent.message', content: [null, { type: 'text', text: 'visible' }] },
    { id: 'evt_bad', type: 'user.message', content: [{ text: 'missing block type' }] },
    { id: 42, type: 'session.status_idle' },
    null, [], 123, { id: 'evt_bad', type: 123 },
    { id: 'evt_bad\0', type: 'agent.message', content: [{ type: 'text', text: 'visible' }] },
    { type: 'event_delta', event_id: 'evt_delta', delta: { type: 'content_delta', index: -1, content: { type: 'text', text: 'secret' } } },
  ]) {
    assert.throws(() => normalizeCloudFrame({ id: null, data: JSON.stringify(raw) }, 'sess_demo'),
      error => error.code === 'CLOUD_ERROR' && error.message === '云端请求失败' && !error.retryable);
  }
});

test('parser discards unterminated events and bounds partial-frame memory', async () => {
  const { createSseParser } = await import('../stream.mjs');
  const frames = [];
  const parser = createSseParser(frame => frames.push(frame));
  parser.push('id: evt_incomplete\ndata: {"id":"evt_incomplete"}\n');
  parser.finish();
  assert.deepEqual(frames, []);
  const partial = createSseParser(() => assert.fail('An incomplete frame must not be dispatched'));
  partial.push('data: ');
  assert.throws(() => partial.push('x'.repeat(1024 * 1024)), error => error.code === 'CLOUD_ERROR');
});

test('thinking start followed by text delta never leaks private temporary output', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  cloud.emit('sess_demo', { id: 'anchor', type: 'fixture.anchor' });
  await withApp(cloud, async origin => {
    const revision = await connect(origin), controller = new AbortController();
    try {
      const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision, 'Last-Event-ID': 'anchor' }, signal: controller.signal });
      const next = await frameReader(response.body.getReader());
      assert.equal((await next()).event.type, 'ready');
      cloud.emit('sess_demo', { type: 'event_start', event: { id: 'hidden', type: 'agent.thinking' } }, { persist: false });
      cloud.emit('sess_demo', { type: 'event_delta', event_id: 'hidden', delta: { type: 'content_delta', index: 0, content: { type: 'text', text: 'private-thinking' } } }, { persist: false });
      cloud.emit('sess_demo', { id: 'hidden', type: 'agent.thinking', content: [{ type: 'text', text: 'private-thinking' }] });
      const hidden = await next();
      assert.equal(hidden.event.type, 'cursor');
      assert.equal(hidden.frameId, 'hidden');
      assert.equal(JSON.stringify(hidden).includes('private-thinking'), false);
    } finally { controller.abort(); }
  });
});

test('invalid first buffered frame before ready still returns canonical JSON headers', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  const pulled = deferred();
  cloud.hooks.set('GET /sessions/sess_demo/events/stream', () => new Response(new ReadableStream({
    pull(controller) { controller.enqueue(new TextEncoder().encode('id: broken\ndata: {private-secret\n\n')); pulled.resolve(); controller.close(); },
  }, { highWaterMark: 0 }), { headers: { 'Content-Type': 'text/event-stream' } }));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    cloud.hooks.set('GET /sessions/sess_demo/events', async () => { await pulled.promise; });
    const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision } });
    assert.equal(response.status, 502);
    assert.match(response.headers.get('content-type'), /application\/json/);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { error: { code: 'CLOUD_ERROR', message: '云端请求失败', retryable: false } });
  });
});

test('multiple deltas stay out of SQLite and final dedupe suppresses late temporary frames', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  cloud.emit('sess_demo', { id: 'anchor', type: 'fixture.anchor' });
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin), controller = new AbortController();
    try {
      const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision, 'Last-Event-ID': 'anchor' }, signal: controller.signal });
      const next = await frameReader(response.body.getReader());
      await next();
      cloud.emit('sess_demo', { type: 'event_start', event: { id: 'answer', type: 'agent.message' } }, { persist: false });
      for (const text of ['one', 'two']) cloud.emit('sess_demo', { type: 'event_delta', event_id: 'answer', delta: { type: 'content_delta', index: 0, content: { type: 'text', text } } }, { persist: false });
      assert.equal((await next()).event.type, 'message.start');
      for (const text of ['one', 'two']) {
        const delta = await next();
        assert.equal(delta.event.text, text);
        assert.equal(delta.frameId, null);
      }
      assert.deepEqual(app.locals.configStore.snapshot().cache.listMessages('sess_demo'), []);
      const final = { id: 'answer', type: 'agent.message', content: [{ type: 'text', text: 'authoritative full text' }] };
      cloud.emit('sess_demo', final);
      assert.equal((await next()).event.message.text, 'authoritative full text');
      assert.equal(app.locals.configStore.snapshot().cache.listMessages('sess_demo')[0].text, 'authoritative full text');
      cloud.emit('sess_demo', final);
      cloud.emit('sess_demo', { type: 'event_start', event: { id: 'answer', type: 'agent.message' } }, { persist: false });
      cloud.emit('sess_demo', { type: 'event_delta', event_id: 'answer', delta: { type: 'content_delta', index: 0, content: { type: 'text', text: 'late' } } }, { persist: false });
      cloud.emit('sess_demo', { id: 'marker', type: 'agent.thinking', content: [] });
      assert.equal((await next()).frameId, 'marker');
    } finally { controller.abort(); }
  });
});

test('terminated status stops upstream, retains final cloud reply and ends without ready again', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  cloud.emit('sess_demo', { id: 'anchor', type: 'fixture.anchor' });
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision, 'Last-Event-ID': 'anchor' } });
    const reader = response.body.getReader(), next = await frameReader(reader);
    await next();
    cloud.emit('sess_demo', { id: 'last_answer', type: 'agent.message', content: [{ type: 'text', text: 'saved before EOF' }] });
    cloud.emit('sess_demo', { id: 'terminated', type: 'session.status_terminated' });
    cloud.emit('sess_demo', { id: 'must_not_forward', type: 'agent.message', content: [{ type: 'text', text: 'after permanent stop' }] });
    assert.equal((await next()).frameId, 'last_answer');
    const status = await next();
    assert.equal(status.event.status, 'unavailable');
    assert.equal(status.event.archived, false);
    assert.equal(status.frameId, 'terminated');
    assert.equal((await next()).event.error.code, 'SESSION_UNAVAILABLE');
    assert.equal(next.remaining(), '');
    assert.equal((await reader.read()).done, true);
    assert.deepEqual(app.locals.configStore.snapshot().cache.listMessages('sess_demo').map(message => message.id), ['last_answer']);
    assert.equal(cloud.calls.find(call => call.path.endsWith('/events/stream')).signal.aborted, true);
    assert.equal(cloud.calls.some(call => call.path.endsWith('/cancel')), false);
  });
});

test('current stream401 emits canonical error and clears only its current configuration', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  cloud.emit('sess_demo', { id: 'anchor', type: 'fixture.anchor' });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision, 'Last-Event-ID': 'anchor' } });
    const reader = response.body.getReader(), next = await frameReader(reader);
    await next();
    cloud.hooks.set('GET /sessions/sess_demo', () => cloud.error(401));
    cloud.emit('sess_demo', { id: 'idle_check', type: 'session.status_idle' });
    assert.deepEqual((await next()).event.error, { code: 'PAT_INVALID', message: 'PAT 无效或已过期', retryable: false });
    assert.equal((await reader.read()).done, true);
    assert.equal((await api(origin, '/api/config')).data.configured, false);
  });
});

test('stream401 credential deletion failure reports CACHE_ERROR and still clears the in-memory PAT', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  cloud.emit('sess_demo', { id: 'anchor', type: 'fixture.anchor' });
  await withApp(cloud, async (origin, app, cacheDir) => {
    const revision = await connect(origin);
    const database = new DatabaseSync(join(cacheDir, 'config.sqlite'));
    try { database.exec("CREATE TRIGGER reject_forget BEFORE DELETE ON credentials BEGIN SELECT RAISE(ABORT, 'TEST ONLY private failure'); END;"); }
    finally { database.close(); }
    const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision, 'Last-Event-ID': 'anchor' }, signal: AbortSignal.timeout(5000) });
    const reader = response.body.getReader(), next = await frameReader(reader);
    await next();
    cloud.hooks.set('GET /sessions/sess_demo', () => cloud.error(401));
    cloud.emit('sess_demo', { id: 'idle_check', type: 'session.status_idle' });
    assert.deepEqual((await next()).event.error, { code: 'CACHE_ERROR', message: '本地缓存不可用', retryable: false });
    assert.equal((await reader.read()).done, true);
    assert.equal(app.locals.configStore.snapshot().pat, null);
  });
});

test('PAT replacement aborts pending old stream RPC and late401 cannot clear new PAT', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  cloud.emit('sess_demo', { id: 'anchor', type: 'fixture.anchor' });
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision, 'Last-Event-ID': 'anchor' } });
    const reader = response.body.getReader(), next = await frameReader(reader);
    await next();
    const entered = deferred(), release = deferred(), aborted = deferred();
    const call = cloud.calls.find(call => call.path.endsWith('/events/stream'));
    call.signal.addEventListener('abort', () => aborted.resolve(), { once: true });
    cloud.hooks.set('GET /sessions/sess_demo', async () => { entered.resolve(); await release.promise; return cloud.error(401); });
    try {
      cloud.emit('sess_demo', { id: 'replayed_idle', type: 'session.status_idle' });
      await entered.promise;
      const configured = await api(origin, '/api/config', { method: 'POST', body: { pat: 'replacement-test-pat' } });
      assert.equal(configured.status, 200);
      await aborted.promise;
      assert.equal((await reader.read()).done, true);
      release.resolve();
      await new Promise(resolve => setImmediate(resolve));
      const current = await api(origin, '/api/config');
      assert.equal(current.data.configured, true);
      assert.equal(current.data.revision, configured.data.revision);
      assert.deepEqual(app.locals.configStore.snapshot().cache.listMessages('sess_demo'), []);
      assert.equal(cloud.state.subscribers.get('sess_demo').size, 0);
    } finally { release.resolve(); }
  });
});

test('buffered idle requires fresh cloud GET before acknowledged cancel can release Bot guard', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  cloud.emit('sess_demo', { id: 'anchor', type: 'fixture.anchor' });
  await withApp(cloud, async origin => {
    const revision = await connect(origin), controller = new AbortController();
    try {
      const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision, 'Last-Event-ID': 'anchor' }, signal: controller.signal });
      const next = await frameReader(response.body.getReader());
      await next();
      cloud.sessions[0].status = 'running';
      cloud.hooks.set('POST /sessions/sess_demo/cancel', () => cloud.json({ id: 'sess_demo', type: 'session', status: 'canceling' }, 202));
      assert.equal((await api(origin, '/api/sessions/sess_demo/cancel', { method: 'POST', body: {}, revision })).status, 202);
      cloud.emit('sess_demo', { id: 'old_idle', type: 'session.status_idle' });
      assert.equal((await next()).event.status, 'running');
      cloud.sessions[0].status = 'idle';
      assert.equal((await api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision })).data.error.code, 'BOT_BUSY');
      cloud.emit('sess_demo', { id: 'fresh_idle', type: 'session.status_idle' });
      assert.equal((await next()).event.status, 'idle');
      assert.equal((await api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision })).status, 200);
      assert.equal((await next()).event.error.code, 'BOT_ARCHIVED');
      assert.equal(cloud.calls.filter(call => call.path.endsWith('/cancel')).length, 1);
    } finally { controller.abort(); }
  });
});

test('fresh SSE idle cannot release an unknown cancel outcome guard', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  cloud.emit('sess_demo', { id: 'anchor', type: 'fixture.anchor' });
  await withApp(cloud, async origin => {
    const revision = await connect(origin), controller = new AbortController();
    try {
      const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision, 'Last-Event-ID': 'anchor' }, signal: controller.signal });
      const next = await frameReader(response.body.getReader());
      await next();
      cloud.sessions[0].status = 'running';
      cloud.hooks.set('POST /sessions/sess_demo/cancel', () => cloud.error(500));
      assert.equal((await api(origin, '/api/sessions/sess_demo/cancel', { method: 'POST', body: {}, revision })).data.error.code, 'CANCEL_OUTCOME_UNKNOWN');
      cloud.sessions[0].status = 'idle';
      cloud.emit('sess_demo', { id: 'idle_after_unknown', type: 'session.status_idle' });
      assert.equal((await next()).event.status, 'idle');
      assert.equal((await api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision })).data.error.code, 'BOT_BUSY');
      assert.equal((await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('not safe'), revision })).data.error.code, 'SESSION_BUSY');
    } finally { controller.abort(); }
  });
});

test('no cursor catchup paginates cloud history in chronological opaque-ID order', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  for (let i = 0; i < 105; i++) cloud.emit('sess_demo', { id: `${i % 2 ? 'a' : 'z'}_${i}`, type: 'agent.message', content: [{ type: 'text', text: `reply ${i}` }] });
  await withApp(cloud, async origin => {
    const revision = await connect(origin), controller = new AbortController();
    try {
      const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision }, signal: controller.signal });
      const next = await frameReader(response.body.getReader());
      for (let i = 0; i < 105; i++) {
        const frame = await next();
        assert.equal(frame.event.type, 'message.complete');
        assert.equal(frame.event.message.text, `reply ${i}`);
        assert.equal(frame.frameId, `${i % 2 ? 'a' : 'z'}_${i}`);
      }
      assert.equal((await next()).event.type, 'ready');
      assert.ok(cloud.calls.some(call => call.path.endsWith('/events') && new URL(call.url).searchParams.get('page') === 'offset:100'));
    } finally { controller.abort(); }
  });
});

test('proxy does not read next upstream chunk during downstream backpressure and removes listeners on close', { timeout: 10000 }, async () => {
  const { proxySessionStream } = await import('../sse.mjs');
  const cloud = mockCloud();
  let pulls = 0;
  cloud.hooks.set('GET /sessions/sess_demo/events/stream', () => new Response(new ReadableStream({
    pull(controller) {
      pulls++;
      const event = { id: `evt_${pulls}`, type: 'agent.message', content: [{ type: 'text', text: 'reply' }] };
      controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
    },
  }, { highWaterMark: 0 }), { headers: { 'Content-Type': 'text/event-stream' } }));
  await withApp(cloud, async (origin, app) => {
    await connect(origin);
    const snapshot = app.locals.configStore.snapshot(), controller = new AbortController();
    const context = { ...snapshot, controller, signal: controller.signal,
      isCurrent: () => app.locals.configStore.snapshot().revision === snapshot.revision,
      assertCurrent() { if (!this.isCurrent()) throw new AppError('CONFIG_CHANGED'); }, cacheWarning() {},
      client: createQcaClient({ fetchImpl: cloud.fetch, pat: snapshot.pat, signal: controller.signal }) };
    const res = new EventEmitter(), writes = [];
    res.status = () => res; res.set = () => res;
    res.destroyed = false; res.writableEnded = false; res.headersSent = false;
    res.write = text => { res.headersSent = true; writes.push(text); return false; };
    res.end = () => { res.writableEnded = true; res.emit('close'); };
    const task = proxySessionStream({ app }, res, context.client, 'sess_demo', 'anchor', { context, botService: app.locals.botService, sessionService: app.locals.sessionService });
    try {
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(writes.length, 1);
      assert.match(writes[0], /"type":"ready"/);
      assert.equal(pulls, 0);
      res.emit('drain');
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(writes.length, 2);
      assert.equal(pulls, 1);
      assert.equal(res.listenerCount('drain'), 1);
      res.destroyed = true; res.emit('close');
      await task;
      assert.equal(pulls, 1);
      assert.equal(controller.signal.aborted, true);
      for (const name of ['close', 'drain', 'error']) assert.equal(res.listenerCount(name), 0);
      assert.equal(cloud.calls.some(call => call.path.endsWith('/cancel')), false);
    } finally { res.destroyed = true; res.emit('close'); controller.abort(); await task; }
  });
});
