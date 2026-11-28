import test from 'node:test';
import assert from 'node:assert/strict';
import { api, withApp, mockCloud } from './helpers.mjs';

const connect = async origin => (await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } })).data.revision;
const full = (id, text = 'visible') => ({ id, type: 'agent.message', content: [{ type: 'text', text }] });
const start = id => ({ type: 'event_start', event: { id, type: 'agent.thinking' } });
const delta = (id, text = 'private-thinking') => ({ type: 'event_delta', event_id: id, delta: { type: 'content_delta', index: 0, content: { type: 'text', text } } });
const frames = text => text.split('\n\n').filter(part => part.includes('data: ')).map(part => ({
  id: part.match(/^id: (.+)$/m)?.[1] ?? null,
  event: JSON.parse(part.split('\n').find(line => line.startsWith('data: ')).slice(6)),
}));
function finiteStream(cloud, events) {
  cloud.hooks.set('GET /sessions/sess_demo/events/stream', () => {
    const iterator = events[Symbol.iterator]();
    return new Response(new ReadableStream({
      pull(controller) {
        const item = iterator.next();
        if (item.done) controller.close();
        else controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(item.value)}\n\n`));
      },
    }, { highWaterMark: 0 }), { headers: { 'Content-Type': 'text/event-stream' } });
  });
}

for (const [label, events] of [
  ['normalized historical bytes', Array.from({ length: 205 }, (_, i) => full(`old_${i}`, '中'.repeat(2000)))],
  ['historical event count', Array.from({ length: 4097 }, (_, i) => ({ id: `old_${i}`, type: 'future.event' }))],
]) {
  test(`empty new stream bounds ${label} before ready without committing partial recovery`, async () => {
    const cloud = mockCloud();
    cloud.events.set('sess_demo', events);
    finiteStream(cloud, []);
    await withApp(cloud, async (origin, app) => {
      const revision = await connect(origin);
      const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision }, signal: AbortSignal.timeout(5000) });
      assert.equal(response.status, 502);
      assert.deepEqual(await response.json(), { error: { code: 'SYNC_FAILED', message: '云端同步失败', retryable: false } });
      assert.deepEqual(app.locals.configStore.snapshot().cache.listMessages('sess_demo'), []);
      assert.equal(cloud.calls.find(call => call.path.endsWith('/events/stream')).signal.aborted, true);
      // A full cursor from a refreshed cloud history bypasses initial catchup.
      const history = await api(origin, '/api/sessions/sess_demo/messages', { revision });
      assert.equal(history.status, 200);
      const again = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision, 'Last-Event-ID': history.data.latestEventId }, signal: AbortSignal.timeout(5000) });
      assert.deepEqual(frames(await again.text()).map(frame => frame.event.type), ['ready']);
    });
  });
}

test('empty paginated recovery bounds opaque page tokens too', async () => {
  const cloud = mockCloud();
  finiteStream(cloud, []);
  let pages = 0;
  cloud.hooks.set('GET /sessions/sess_demo/events', () => cloud.json({ data: [], has_more: pages < 300, next_page: `page_${pages++}_${'p'.repeat(4096)}` }));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision }, signal: AbortSignal.timeout(5000) });
    assert.equal(response.status, 502);
    assert.equal((await response.json()).error.code, 'SYNC_FAILED');
    assert.ok(pages < 300);
  });
});

for (const [label, count, makeId, accepted] of [
  ['count', 4097, i => `evt_${i}`, 4096],
  ['bytes', 257, i => `${String(i).padStart(6, '0')}${'x'.repeat(4090)}`, 256],
]) {
  test(`connection complete-ID ${label} limit closes safely with last forwarded full cursor even when cache fails`, async () => {
    const cloud = mockCloud();
    const events = Array.from({ length: count }, (_, i) => full(makeId(i)));
    events.unshift({ type: 'event_start', event: { id: 'pending_answer', type: 'agent.message' } }, delta('pending_answer', 'draft'));
    events.splice(3, 0, full(makeId(0)),
      { type: 'event_start', event: { id: makeId(0), type: 'agent.message' } }, delta(makeId(0), 'suppressed-late'));
    finiteStream(cloud, events);
    await withApp(cloud, async (origin, app) => {
      const revision = await connect(origin);
      cloud.hooks.set('GET /sessions/sess_demo/events/stream', ((original) => call => {
        app.locals.configStore.snapshot().cache.close();
        return original(call);
      })(cloud.hooks.get('GET /sessions/sess_demo/events/stream')));
      const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision, 'Last-Event-ID': 'anchor' }, signal: AbortSignal.timeout(5000) });
      const result = frames(await response.text());
      assert.equal(result[0].event.type, 'ready');
      const temporary = result.filter(frame => ['message.start', 'message.delta'].includes(frame.event.type));
      assert.deepEqual(temporary.map(frame => [frame.event.messageId, frame.id]), [['pending_answer', null], ['pending_answer', null]]);
      assert.equal(temporary[1].event.text, 'draft');
      assert.equal(JSON.stringify(result).includes('suppressed-late'), false);
      const complete = result.filter(frame => frame.event.type === 'message.complete');
      assert.equal(complete.length, accepted);
      assert.equal(complete.at(-1).id, makeId(accepted - 1));
      assert.deepEqual(result.at(-1).event.error, { code: 'SYNC_FAILED', message: '云端同步失败', retryable: false });
      assert.equal(result.at(-1).id, null);
      assert.ok(result.some(frame => frame.event.error?.code === 'CACHE_ERROR'));
      assert.equal(cloud.calls.find(call => call.path.endsWith('/events/stream')).signal.aborted, true);
      assert.equal(cloud.calls.some(call => call.method === 'POST'), false);
    });
  });

  test(`unfinished hidden-ID ${label} limit closes without leaking thinking or advancing delta cursor`, async () => {
    const cloud = mockCloud();
    const events = [{ id: 'confirmed_anchor', type: 'future.event' }];
    for (let i = 0; i < count; i++) events.push(start(makeId(i)), delta(makeId(i)));
    finiteStream(cloud, events);
    await withApp(cloud, async origin => {
      const revision = await connect(origin);
      const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision, 'Last-Event-ID': 'anchor' }, signal: AbortSignal.timeout(5000) });
      const text = await response.text(), result = frames(text);
      assert.deepEqual(result.map(frame => frame.event.type), ['ready', 'cursor', 'error']);
      assert.equal(result[1].id, 'confirmed_anchor');
      assert.equal(result[2].id, null);
      assert.equal(result[2].event.error.code, 'SYNC_FAILED');
      assert.equal(result[2].event.error.retryable, false);
      assert.equal(text.includes('private-thinking'), false);
      assert.equal(cloud.calls.find(call => call.path.endsWith('/events/stream')).signal.aborted, true);
    });
  });
}

test('ended hidden IDs release active bytes while final IDs still suppress late start and delta', async () => {
  const cloud = mockCloud(), events = [];
  for (let i = 0; i < 200; i++) {
    const id = `${i}_${'h'.repeat(3000)}`;
    events.push(start(id), delta(id), { id, type: 'agent.thinking' }, start(id), delta(id));
  }
  events.push({ id: 'marker', type: 'future.event' });
  finiteStream(cloud, events);
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers: { 'X-QoderBot-Revision': revision, 'Last-Event-ID': 'anchor' }, signal: AbortSignal.timeout(5000) });
    const text = await response.text(), result = frames(text);
    assert.equal(result.filter(frame => frame.event.type === 'cursor').length, 201);
    assert.equal(result.at(-1).id, 'marker');
    assert.equal(result.some(frame => frame.event.type === 'error'), false);
    assert.equal(text.includes('private-thinking'), false);
  });
});
