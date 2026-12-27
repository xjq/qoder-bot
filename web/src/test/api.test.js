import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { http, HttpResponse, delay } from 'msw';
import { setupServer } from 'msw/node';

const boundary = setupServer();
const origin = location.origin;
const loadApi = () => import('../api.js');
let mocks;
const streams = [];
beforeAll(() => boundary.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  boundary.resetHandlers();
  for (const controller of streams) controller.abort();
  streams.length = 0;
  mocks?.resetMockState();
});
afterAll(() => boundary.close());

// Echo the actual HTTP request, not fetch call arguments.
describe('apiRequest HTTP boundary', () => {
  it('sends JSON only to the current local origin without PAT authentication', async () => {
    boundary.use(http.post(`${origin}/api/config`, async ({ request }) => HttpResponse.json({
      url: request.url, body: await request.json(),
      client: request.headers.get('X-QoderBot-Client'),
      contentType: request.headers.get('Content-Type'),
      authorization: request.headers.get('Authorization'),
    })));
    const { apiRequest } = await loadApi();
    expect(await apiRequest('/api/config', { method: 'POST', body: { pat: 'demo-pat-a' } })).toEqual({
      url: `${origin}/api/config`, body: { pat: 'demo-pat-a' }, client: 'web',
      contentType: 'application/json', authorization: null,
    });
  });

  it('passes the revision and preserves v5 page JSON', async () => {
    boundary.use(http.get(`${origin}/api/bots`, ({ request }) => HttpResponse.json({
      items: [], nextPage: null, revision: request.headers.get('X-QoderBot-Revision'),
      cache: { source: 'cloud', syncedAt: null, stale: false },
    }, { headers: { 'X-QoderBot-Revision': 'opaque-current' } })));
    const { apiRequest } = await loadApi();
    expect(await apiRequest('/api/bots', { revision: 'opaque-current' })).toEqual({
      items: [], nextPage: null, revision: 'opaque-current',
      cache: { source: 'cloud', syncedAt: null, stale: false },
    });
  });

  it('returns undefined for 204 even with a cache warning', async () => {
    boundary.use(http.delete(`${origin}/api/config`, () => new HttpResponse(null, {
      status: 204, headers: { 'X-QoderBot-Cache-Status': 'error' },
    })));
    const { apiRequest } = await loadApi();
    expect(await apiRequest('/api/config', { method: 'DELETE' })).toBeUndefined();
  });

  it('adds CACHE_ERROR warning without converting confirmed success to failure', async () => {
    boundary.use(http.post(`${origin}/api/bots`, () => HttpResponse.json({ bot: { id: 'agent_new' } }, {
      status: 201, headers: { 'X-QoderBot-Cache-Status': 'error' },
    })));
    const { apiRequest } = await loadApi();
    expect(await apiRequest('/api/bots', { method: 'POST', body: {} })).toEqual({
      bot: { id: 'agent_new' }, cacheWarning: 'CACHE_ERROR',
    });
  });

  it.each([
    [401, 'PAT_REQUIRED', false], [401, 'PAT_INVALID', false],
    [409, 'CONFIG_CHANGED', false], [429, 'CLOUD_RATE_LIMIT', true],
    [502, 'SEND_OUTCOME_UNKNOWN', false],
    [502, 'MEMORY_STORE_CREATE_UNKNOWN', false], [502, 'MEMORY_STORE_BIND_UNKNOWN', false],
  ])('sanitizes JSON errors with status %s and code %s', async (status, code, retryable) => {
    boundary.use(http.get(`${origin}/api/bots`, () => HttpResponse.json({
      error: { code, message: 'SYNTHETIC_SECRET <html> internal stack', retryable: true },
    }, { status })));
    const { apiRequest, ApiError } = await loadApi();
    const error = await apiRequest('/api/bots').catch((value) => value);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ code, status, retryable });
    expect(`${error.message} ${error.stack}`).not.toContain('SYNTHETIC_SECRET');
  });

  it('rejects a successful response from an obsolete revision', async () => {
    boundary.use(http.get(`${origin}/api/bots`, () => HttpResponse.json({ items: [] }, {
      headers: { 'X-QoderBot-Revision': 'obsolete' },
    })));
    const { apiRequest } = await loadApi();
    await expect(apiRequest('/api/bots', { revision: 'current' })).rejects.toMatchObject({
      code: 'CONFIG_CHANGED', status: 409, retryable: false,
    });
  });

  it.each([200, 502])('never exposes an HTML body on status %s', async (status) => {
    boundary.use(http.get(`${origin}/api/bots`, () => new HttpResponse('<html>SYNTHETIC_SECRET</html>', {
      status, headers: { 'Content-Type': 'text/html' },
    })));
    const { apiRequest, ApiError } = await loadApi();
    const error = await apiRequest('/api/bots').catch((value) => value);
    expect(error).toBeInstanceOf(ApiError);
    expect(`${error.message} ${error.stack}`).not.toContain('SYNTHETIC_SECRET');
    expect(error.status).toBe(status);
  });

  it('sanitizes malformed JSON', async () => {
    boundary.use(http.get(`${origin}/api/bots`, () => new HttpResponse('{SYNTHETIC_SECRET', {
      headers: { 'Content-Type': 'application/json' },
    })));
    const { apiRequest } = await loadApi();
    const error = await apiRequest('/api/bots').catch((value) => value);
    expect(error).toMatchObject({ code: 'CLOUD_ERROR', status: 200 });
    expect(`${error.message} ${error.stack}`).not.toContain('SYNTHETIC_SECRET');
  });

  it.each(['https://example.invalid/api/config', '//example.invalid/api/config', '/other',
    '/api/../other', '/api/%2e%2e/other', '/api\\other', '/api/bots#fragment'])
  ('rejects unsafe target %s before HTTP', async (path) => {
    const { apiRequest } = await loadApi();
    await expect(apiRequest(path)).rejects.toMatchObject({ code: 'INVALID_INPUT', retryable: false });
  });

  it('preserves AbortError instead of wrapping it', async () => {
    boundary.use(http.get(`${origin}/api/bots`, async () => {
      await delay(50);
      return HttpResponse.json({ items: [] });
    }));
    const { apiRequest } = await loadApi();
    const controller = new AbortController();
    const reason = new DOMException('Synthetic canceled request', 'AbortError');
    const request = apiRequest('/api/bots', { signal: controller.signal });
    controller.abort(reason);
    await expect(request).rejects.toBe(reason);
  });

  it('sanitizes network errors', async () => {
    boundary.use(http.get(`${origin}/api/bots`, () => HttpResponse.error()));
    const { apiRequest } = await loadApi();
    await expect(apiRequest('/api/bots')).rejects.toMatchObject({ code: 'CLOUD_ERROR', status: 0, retryable: true });
  });
});

async function connect(pat = 'demo-pat-a') {
  const { apiRequest } = await loadApi();
  return apiRequest('/api/config', { method: 'POST', body: { pat } });
}

async function business(path, revision, options = {}) {
  const { apiRequest } = await loadApi();
  if (options.method === 'POST' && /\/messages$/.test(path) && options.body && typeof options.body.text === 'string') {
    const form = new FormData();
    form.append('text', options.body.text);
    return apiRequest(path, { ...options, body: form, revision });
  }
  return apiRequest(path, { ...options, revision });
}

async function openStream(sessionId, revision, cursor) {
  const controller = new AbortController();
  streams.push(controller);
  const headers = { 'X-QoderBot-Revision': revision };
  if (cursor) headers['Last-Event-ID'] = cursor;
  const response = await fetch(`${origin}/api/sessions/${sessionId}/stream`, { headers, signal: controller.signal });
  expect(response.status).toBe(200);
  expect(response.headers.get('Content-Type')).toContain('text/event-stream');
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  return {
    controller,
    async next() {
      while (!pending.includes('\n\n')) {
        const { value, done } = await reader.read();
        if (done) return null;
        pending += decoder.decode(value, { stream: true });
      }
      const end = pending.indexOf('\n\n');
      const frame = pending.slice(0, end);
      pending = pending.slice(end + 2);
      const data = frame.split('\n').find((line) => line.startsWith('data: '));
      return data ? { frame, data: JSON.parse(data.slice(6)) } : this.next();
    },
  };
}

describe('independent v5 mock over real HTTP', () => {
  beforeEach(async () => {
    // A variable import keeps the missing implementation failure in the tests, not collection.
    const modulePath = '../mocks/handlers.js';
    mocks = await import(/* @vite-ignore */ modulePath);
    mocks.resetMockState();
    boundary.use(...mocks.handlers);
  });

  it('starts unconfigured, health is local, and revision is mandatory only for business', async () => {
    const { apiRequest } = await loadApi();
    expect(await apiRequest('/api/health')).toEqual({ status: 'ok' });
    expect(await apiRequest('/api/config')).toEqual({
      configured: false, revision: expect.any(String), sync: { status: 'none', lastSyncedAt: null },
    });
    await expect(apiRequest('/api/bots')).rejects.toMatchObject({ code: 'PAT_REQUIRED', status: 401 });
    await connect();
    await expect(apiRequest('/api/bots')).rejects.toMatchObject({ code: 'CONFIG_CHANGED', status: 409 });
  });

  it('activates a new opaque revision on every validation including the A alias', async () => {
    const a = await connect();
    const alias = await connect('demo-pat');
    expect(a).toMatchObject({ configured: true, sync: { status: 'ready', lastSyncedAt: expect.any(String) } });
    expect(alias.revision).not.toBe(a.revision);
    expect(JSON.stringify(alias)).not.toMatch(/demo-pat|fingerprint|database/);
    await expect(business('/api/bots', a.revision)).rejects.toMatchObject({ code: 'CONFIG_CHANGED', retryable: false });
    const response = await fetch(`${origin}/api/bots`, { headers: { 'X-QoderBot-Revision': alias.revision } });
    expect(response.headers.get('X-QoderBot-Revision')).toBe(alias.revision);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect((await response.json()).items).toEqual([
      { id: 'agent_mock_a_star', name: '星星助手 A', avatar: { shape: 'star', color: 'blue' }, group: null, kind: 'chat' },
      { id: 'agent_mock_a_bunny', name: '灵感兔 A', avatar: { shape: 'bunny', color: 'orange' }, group: null, kind: 'chat' },
    ]);
  });

  it('accepts the UI whitelist avatars and rejects non-string PAT input', async () => {
    const { revision } = await connect();
    expect(await business('/api/bots', revision, { method: 'POST', body: {
      name: '合法头像', system: 'synthetic', avatar: { shape: 'whale', color: 'cyan' }, operationId: 'whale-op',
    } })).toMatchObject({ bot: { avatar: { shape: 'whale', color: 'cyan' } } });
    await expect(connect(123)).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
  });

  it('candidate 401 leaves the old working configuration untouched', async () => {
    const current = await connect();
    await expect(connect('synthetic-invalid')).rejects.toMatchObject({ code: 'PAT_INVALID', status: 401 });
    expect(await business('/api/config')).toEqual(current);
    expect((await business('/api/bots', current.revision)).items).toHaveLength(2);
  });

  it('disconnect retains A cache and never exposes it to B', async () => {
    const a = await connect();
    const { bot } = await business('/api/bots', a.revision, {
      method: 'POST', body: { name: '仅 A 可见', system: '合成指令', avatar: { shape: 'star', color: 'blue' }, operationId: 'op-a' },
    });
    expect(await business(`/api/bots/${bot.id}/session`, a.revision)).toMatchObject({ session: { botId: bot.id, welcome: { status: 'sent', messageId: expect.any(String) } } });
    expect(await business('/api/config', undefined, { method: 'DELETE' })).toBeUndefined();
    expect(await business('/api/config')).toMatchObject({ configured: false, sync: { status: 'none' } });
    const b = await connect('demo-pat-b');
    const bBots = await business('/api/bots', b.revision);
    expect(bBots.items.map((item) => item.name)).toEqual(['星星助手 B', '灵感兔 B']);
    await expect(business(`/api/bots/${bot.id}`, b.revision)).rejects.toMatchObject({ code: 'BOT_NOT_FOUND' });
    const again = await connect();
    expect(await business(`/api/bots/${bot.id}`, again.revision)).toEqual({ bot, archived: false });
  });

  it('returns chronological pages with a stable latest complete event cursor', async () => {
    const { revision } = await connect();
    const { session } = await business('/api/bots/agent_mock_a_star/session', revision);
    expect(session).toMatchObject({ id: 'sess_mock_a_star', environmentId: 'env_mock_a_original', status: 'idle', archived: false });
    const first = await business(`/api/sessions/${session.id}/messages`, revision);
    expect(first.items.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(first.items.map((message) => message.text)).toEqual(['再给一个建议', '从一个小目标开始。']);
    expect(first.latestEventId).toBe('evt_mock_a_recent_answer');
    const older = await business(`/api/sessions/${session.id}/messages?page=${first.nextPage}`, revision);
    expect(older.items.map((message) => message.text)).toEqual(['你好', '你好，我是合成的星星助手。']);
    expect(older.latestEventId).toBeNull();
    expect(older.nextPage).toBeNull();
    expect(first.cache).toEqual({ source: 'cloud', syncedAt: expect.any(String), stale: false });
  });

  it('creates default environment only when needed, reuses original sessions, and initializes new Bot welcome', async () => {
    mocks.resetMockState('no-environment');
    const { revision } = await connect();
    const env = await business('/api/environment/default', revision, { method: 'POST', body: {} });
    expect(env.environment).toEqual({ id: expect.any(String), name: 'qoder-bot-env' });
    expect(await business('/api/environment/default', revision, { method: 'POST', body: {} })).toEqual(env);
    const original = await business('/api/bots/agent_mock_a_star/session', revision);
    expect(await business('/api/bots/agent_mock_a_star/session', revision, { method: 'POST', body: {} })).toEqual({ session: original.session });
    const input = { name: '新助手', system: '合成系统', avatar: { shape: 'bunny', color: 'orange' }, operationId: 'create-unique' };
    const created = await business('/api/bots', revision, { method: 'POST', body: input });
    const { bot } = created;
    expect(created.session).toMatchObject({ botId: bot.id, environmentId: env.environment.id, welcome: { status: 'sent', messageId: expect.any(String) } });
    const duplicate = await business('/api/bots', revision, { method: 'POST', body: input });
    expect(duplicate.session.id).toBe(created.session.id);
    expect(duplicate.bot).toEqual(bot);
    const result = await business(`/api/bots/${bot.id}/session`, revision, { method: 'POST', body: {} });
    expect(result.session.id).toBe(created.session.id);
    expect((await business(`/api/sessions/${result.session.id}/messages`, revision)).items.every(message => message.id !== created.session.welcome.messageId)).toBe(true);
    expect(await business(`/api/bots/${bot.id}/session`, revision, { method: 'POST', body: {} })).toEqual(result);
  });

  it.each([
    { name: '', system: 'demo', avatar: { shape: 'star', color: 'blue' }, operationId: 'op' },
    { name: 'demo', system: 'demo', avatar: { shape: '<svg>', color: 'blue' }, operationId: 'op' },
    { name: 'demo', system: 'demo', avatar: { shape: 'star', color: 'blue' }, operationId: 'op', model: 'not-allowed' },
  ])('rejects invalid creation input without creating cloud-like resources %#', async (body) => {
    const { revision } = await connect();
    await expect(business('/api/bots', revision, { method: 'POST', body })).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
    expect((await business('/api/bots', revision)).items).toHaveLength(2);
  });

  it('streams ready/live status, user complete ID and assistant start/deltas/final then idle', async () => {
    const { revision } = await connect();
    const stream = await openStream('sess_mock_a_star', revision, 'evt_mock_a_recent_answer');
    expect((await stream.next()).data).toEqual({ type: 'ready', sessionId: 'sess_mock_a_star' });
    expect((await stream.next()).data).toMatchObject({ type: 'session.status', status: 'idle' });
    const acknowledgement = await business('/api/sessions/sess_mock_a_star/messages', revision, { method: 'POST', body: { text: '测试完整事件' } });
    expect(acknowledgement.userMessage).toMatchObject({ id: expect.any(String), role: 'user', text: '测试完整事件' });
    await expect(business('/api/sessions/sess_mock_a_star/messages', revision, { method: 'POST', body: { text: '禁止双发' } }))
      .rejects.toMatchObject({ code: 'SESSION_BUSY' });
    const frames = [];
    while (frames.length < 12) {
      const frame = await stream.next();
      frames.push(frame);
      if (frame.data.type === 'session.status' && frame.data.status === 'idle') break;
    }
    const user = frames.find(({ data }) => data.type === 'message.complete' && data.message.role === 'user');
    expect(user.data.message).toEqual(acknowledgement.userMessage);
    expect(user.frame).toContain(`id: ${acknowledgement.userMessage.id}\n`);
    const deltas = frames.filter(({ data }) => data.type === 'message.delta');
    expect(deltas.length).toBeGreaterThan(1);
    const final = frames.find(({ data }) => data.type === 'message.complete' && data.message.role === 'assistant');
    expect(final.data.message.text).toBe(deltas.map(({ data }) => data.text).join(''));
    expect(final.frame).toContain(`id: ${final.data.message.id}\n`);
    for (const { frame, data } of frames) {
      expect(frame).toContain('event: qoderbot');
      if (data.type !== 'message.complete' && data.type !== 'cursor') expect(frame).not.toMatch(/^id:/m);
    }
    expect(frames.at(-1).data).toMatchObject({ type: 'session.status', status: 'idle' });
    const history = await business('/api/sessions/sess_mock_a_star/messages', revision);
    expect(history.items).toEqual([acknowledgement.userMessage, final.data.message]);
    expect(history.latestEventId).toBe(final.data.message.id);
  });

  it('rebuilds an in-flight assistant from the complete-event anchor after reconnect', async () => {
    const { revision } = await connect();
    const first = await openStream('sess_mock_a_star', revision, 'evt_mock_a_recent_answer');
    await first.next();
    await first.next();
    const acknowledgement = await business('/api/sessions/sess_mock_a_star/messages', revision, { method: 'POST', body: { text: '合成断线续接' } });
    let partial;
    do { partial = await first.next(); } while (partial.data.type !== 'message.delta');
    first.controller.abort();
    const resumed = await openStream('sess_mock_a_star', revision, acknowledgement.userMessage.id);
    expect((await resumed.next()).data.type).toBe('ready');
    expect((await resumed.next()).data).toMatchObject({ type: 'session.status', status: 'running' });
    expect((await resumed.next()).data).toMatchObject({ type: 'message.start', messageId: partial.data.messageId });
    let text = '';
    let final;
    while (!final) {
      const { data } = await resumed.next();
      if (data.type === 'message.delta') text += data.text;
      if (data.type === 'message.complete') final = data.message;
    }
    expect(text).toBe('这是一条合成回复。不会调用任何云服务。');
    expect(final.text).toBe(text);
  });

  it('stream cache errors warn without dropping confirmed cloud-like messages', async () => {
    const { revision } = await connect();
    const stream = await openStream('sess_mock_a_star', revision, 'evt_mock_a_recent_answer');
    await stream.next();
    await stream.next();
    mocks.setScenario('cache-error');
    const ack = await business('/api/sessions/sess_mock_a_star/messages', revision, { method: 'POST', body: { text: '合成缓存失败' } });
    const complete = await stream.next();
    expect(complete.data.message.id).toBe(ack.userMessage.id);
    expect((await stream.next()).data).toMatchObject({ type: 'error', error: { code: 'CACHE_ERROR', retryable: false } });
    let final;
    while (!final) {
      const event = await stream.next();
      if (event.data.type === 'message.complete' && event.data.message.role === 'assistant') final = event.data.message;
    }
    expect(final.text).toBe('这是一条合成回复。不会调用任何云服务。');
  });

  it('cancellation acknowledges canceling while busy and confirms idle later over the stream', async () => {
    const { revision } = await connect();
    const stream = await openStream('sess_mock_a_star', revision, 'evt_mock_a_recent_answer');
    await stream.next();
    await stream.next();
    await business('/api/sessions/sess_mock_a_star/messages', revision, { method: 'POST', body: { text: '合成运行任务' } });
    await expect(business('/api/bots/agent_mock_a_star', revision, { method: 'DELETE', body: {} })).rejects.toMatchObject({ code: 'BOT_BUSY' });
    expect(await business('/api/sessions/sess_mock_a_star/cancel', revision, { method: 'POST', body: {} }))
      .toEqual({ sessionId: 'sess_mock_a_star', status: 'canceling' });
    expect(await business('/api/sessions/sess_mock_a_star', revision)).toMatchObject({ session: { status: 'running' } });
    await expect(business('/api/bots/agent_mock_a_star', revision, { method: 'DELETE', body: {} })).rejects.toMatchObject({ code: 'BOT_BUSY' });
    let event;
    do { event = await stream.next(); } while (event.data.type !== 'session.status' || event.data.status !== 'idle');
    expect(await business('/api/sessions/sess_mock_a_star', revision)).toMatchObject({ session: { status: 'idle' } });
    const archived = await business('/api/bots/agent_mock_a_star', revision, { method: 'DELETE', body: {} });
    expect(archived).toEqual({ botId: 'agent_mock_a_star', archived: true });
    expect((await business('/api/sessions/sess_mock_a_star/messages', revision)).items.some((message) => message.text === '合成运行任务')).toBe(true);
  });

  it('archive hides the Bot but preserves precise status and readable history; cannot reactivate', async () => {
    const { revision } = await connect();
    const before = await business('/api/sessions/sess_mock_a_star/messages', revision);
    await business('/api/bots/agent_mock_a_star', revision, { method: 'DELETE', body: {} });
    expect((await business('/api/bots', revision)).items.map((bot) => bot.id)).toEqual(['agent_mock_a_bunny']);
    expect(await business('/api/bots/agent_mock_a_star', revision)).toMatchObject({ archived: true });
    expect((await business('/api/sessions/sess_mock_a_star/messages', revision)).items).toEqual(before.items);
    await expect(business('/api/bots/agent_mock_a_star/session', revision, { method: 'POST', body: {} })).rejects.toMatchObject({ code: 'BOT_ARCHIVED' });
    await expect(business('/api/sessions/sess_mock_a_star/messages', revision, { method: 'POST', body: { text: '不应发送' } })).rejects.toMatchObject({ code: 'BOT_ARCHIVED' });
  });

  it('switches to archived fault injection without resetting the active PAT or its history', async () => {
    const { revision } = await connect();
    mocks.setScenario('archived');
    expect((await business('/api/bots', revision)).items.map((bot) => bot.id)).toEqual(['agent_mock_a_bunny']);
    expect(await business('/api/bots/agent_mock_a_star', revision)).toMatchObject({ archived: true });
    await expect(business('/api/bots/agent_mock_a_star/session', revision)).rejects.toMatchObject({ code: 'BOT_ARCHIVED' });
    mocks.setScenario('normal');
    expect(await business('/api/bots/agent_mock_a_star', revision)).toMatchObject({ archived: false });
  });

  it('marks stale reads explicitly without substituting cached status for live status', async () => {
    const { revision } = await connect();
    mocks.setScenario('cache-stale');
    expect(await business('/api/bots', revision)).toMatchObject({ cache: { source: 'cache', stale: true } });
    expect(await business('/api/sessions/sess_mock_a_star/messages', revision)).toMatchObject({ cache: { source: 'cache', stale: true } });
    expect(await business('/api/config')).toMatchObject({ sync: { status: 'stale' } });
    expect(await business('/api/sessions/sess_mock_a_star', revision)).toMatchObject({ session: { status: 'idle' } });
  });

  it.each([
    ['pat-invalid', '/api/bots', 'GET', undefined, 'PAT_INVALID', 401, false],
    ['rate-limit', '/api/bots', 'GET', undefined, 'CLOUD_RATE_LIMIT', 429, true],
    ['config-changed', '/api/bots', 'GET', undefined, 'CONFIG_CHANGED', 409, false],
    ['environment-unavailable', '/api/environment/default', 'POST', {}, 'DEFAULT_ENVIRONMENT_UNAVAILABLE', 409, false],
    ['model-unavailable', '/api/bots', 'POST', { name: 'demo', system: 'demo', avatar: { shape: 'star', color: 'blue' }, operationId: 'op' }, 'MODEL_UNAVAILABLE', 409, false],
    ['context-window-unsupported', '/api/bots', 'POST', { name: 'demo', system: 'demo', avatar: { shape: 'star', color: 'blue' }, operationId: 'op' }, 'CONTEXT_WINDOW_UNSUPPORTED', 409, false],
    ['create-unknown', '/api/bots', 'POST', { name: 'demo', system: 'demo', avatar: { shape: 'star', color: 'blue' }, operationId: 'op' }, 'CREATE_OUTCOME_UNKNOWN', 502, false],
    ['delete-unknown', '/api/bots/agent_mock_a_star', 'DELETE', {}, 'DELETE_OUTCOME_UNKNOWN', 502, false],
    ['cancel-unknown', '/api/sessions/sess_mock_a_star/cancel', 'POST', {}, 'CANCEL_OUTCOME_UNKNOWN', 502, false],
    ['send-unknown', '/api/sessions/sess_mock_a_star/messages', 'POST', { text: 'synthetic' }, 'SEND_OUTCOME_UNKNOWN', 502, false],
  ])('scenario %s exposes its actionable v5 error', async (scenario, path, method, body, code, status, retryable) => {
    const { revision } = await connect();
    mocks.setScenario(scenario);
    await expect(business(path, revision, { method, body })).rejects.toMatchObject({ code, status, retryable });
  });

  it('sync failure rejects the candidate without clearing the old configuration', async () => {
    const current = await connect();
    mocks.setScenario('sync-failed');
    await expect(connect('demo-pat-b')).rejects.toMatchObject({ code: 'SYNC_FAILED', status: 502 });
    expect(await business('/api/config')).toEqual(current);
  });

  it('empty and archived scenarios produce genuine empty/archived resources', async () => {
    mocks.resetMockState('empty');
    let config = await connect();
    expect(await business('/api/bots', config.revision)).toMatchObject({ items: [], nextPage: null });
    mocks.resetMockState('archived');
    config = await connect();
    expect((await business('/api/bots', config.revision)).items.map((bot) => bot.id)).toEqual(['agent_mock_a_bunny']);
    expect(await business('/api/bots/agent_mock_a_star', config.revision)).toMatchObject({ archived: true });
  });

  it('confirmed writes with failed caching remain successful', async () => {
    const { revision } = await connect();
    mocks.setScenario('cache-error');
    expect(await business('/api/bots', revision, { method: 'POST', body: {
      name: '缓存警告', system: 'synthetic', avatar: { shape: 'star', color: 'blue' }, operationId: 'cache-op',
    } })).toMatchObject({ bot: { id: expect.any(String) }, cacheWarning: 'CACHE_ERROR' });
  });

  it('delayed older candidates cannot activate after a newer request or disconnect', async () => {
    await connect();
    mocks.setScenario('config-delayed');
    const older = connect('demo-pat-a').catch((error) => error);
    const newer = await connect('demo-pat-b');
    expect(await older).toMatchObject({ code: 'CONFIG_CHANGED' });
    expect(await business('/api/config')).toEqual(newer);
    const pending = connect().catch((error) => error);
    await business('/api/config', undefined, { method: 'DELETE' });
    expect(await pending).toMatchObject({ code: 'CONFIG_CHANGED' });
    expect(await business('/api/config')).toMatchObject({ configured: false });
  });

  it('disconnect scenario closes a live stream and replay uses complete IDs only', async () => {
    const { revision } = await connect();
    mocks.setScenario('disconnect');
    const stream = await openStream('sess_mock_a_star', revision, 'evt_mock_a_recent_answer');
    expect((await stream.next()).data.type).toBe('ready');
    expect((await stream.next()).data.type).toBe('session.status');
    expect(await stream.next()).toBeNull();
    mocks.setScenario('normal');
    const resumed = await openStream('sess_mock_a_star', revision, 'evt_mock_a_old_answer');
    const replay = [await resumed.next(), await resumed.next()];
    expect(replay.map(({ data }) => data.message.id)).toEqual(['evt_mock_a_recent_user', 'evt_mock_a_recent_answer']);
    expect((await resumed.next()).data.type).toBe('ready');
    const invalid = await fetch(`${origin}/api/sessions/sess_mock_a_star/stream`, {
      headers: { 'X-QoderBot-Revision': revision, 'Last-Event-ID': 'missing-cursor' },
    });
    expect(invalid.status).toBe(400);
    expect((await invalid.json()).error.code).toBe('INVALID_INPUT');
  });
});

// Issue #120/v20: the dev:mock catalog and the optional creation modelId follow the BFF contract.
describe('mock model catalog and creation modelId', () => {
  beforeEach(async () => {
    const modulePath = '../mocks/handlers.js';
    mocks = await import(/* @vite-ignore */ modulePath);
    mocks.resetMockState();
    boundary.use(...mocks.handlers);
  });

  const newBot = (extra = {}) => ({ name: '模型助手', system: 'TEST ONLY', avatar: { shape: 'star', color: 'blue' }, operationId: crypto.randomUUID(), ...extra });

  it('lists the selectable catalog as a whitelisted projection with the default model marked', async () => {
    const { revision } = await connect();
    const catalog = await business('/api/models', revision);
    expect(catalog.items).toEqual([
      { id: 'mode_a_qwen4max', displayName: 'Qwen4-Max', contextWindow: 1000000, maxContextWindow: 1000000 },
      { id: 'mode_a_ultra', displayName: '旗舰（Ultra）', contextWindow: 1000000, maxContextWindow: 1000000 },
      { id: 'mode_a_glm54', displayName: 'GLM-5.4', contextWindow: 1000000, maxContextWindow: 1000000 },
      // No 1M tier: the largest offered tier is used, not max_input_tokens.
      { id: 'mode_a_deepseek', displayName: 'DeepSeek-V4-Pro', contextWindow: 204000, maxContextWindow: 204000 },
    ]);
    expect(catalog.defaultModelId).toBe('mode_a_qwen4max');
    // Disabled and tier-less entries are dropped; no other cloud field passes through.
    expect(Object.keys(catalog).sort()).toEqual(['defaultModelId', 'items']);
    for (const key of ['efforts', 'is_vl', 'is_enabled', 'max_input_tokens', 'default_context_window', 'available_context_windows', 'tierless', 'disabled']) {
      expect(JSON.stringify(catalog)).not.toContain(key);
    }
  });

  it('is business-protected, rejects query parameters and reports an empty or failing catalog', async () => {
    await expect(business('/api/models', undefined)).rejects.toMatchObject({ code: 'PAT_REQUIRED', status: 401 });
    const { revision } = await connect();
    await expect(business('/api/models', `${revision}-stale`)).rejects.toMatchObject({ code: 'CONFIG_CHANGED', status: 409 });
    await expect(business('/api/models?page=', revision)).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
    mocks.setScenario('models-empty');
    expect(await business('/api/models', revision)).toEqual({ items: [], defaultModelId: null });
    mocks.setScenario('models-unavailable');
    await expect(business('/api/models', revision)).rejects.toMatchObject({ code: 'CLOUD_ERROR', status: 502, retryable: true });
    mocks.setScenario('pat-invalid');
    await expect(business('/api/models', revision)).rejects.toMatchObject({ code: 'PAT_INVALID', status: 401 });
  });

  it('creates a Bot with a selectable modelId and never substitutes another model', async () => {
    const { revision } = await connect();
    const chosen = newBot({ modelId: 'mode_a_deepseek' });
    const created = await business('/api/bots', revision, { method: 'POST', body: chosen });
    expect(created.bot).toMatchObject({ name: '模型助手', kind: 'chat' });
    expect(created.bot).not.toHaveProperty('model');
    expect(await business(`/api/bots/${created.bot.id}/model`, revision))
      .toEqual({ model: { id: 'mode_a_deepseek', contextWindow: 204000 } });
    // A retry of the same draft replays the same Bot; a changed model is a different draft.
    expect((await business('/api/bots', revision, { method: 'POST', body: chosen })).bot.id).toBe(created.bot.id);
    await expect(business('/api/bots', revision, { method: 'POST', body: { ...chosen, modelId: 'mode_a_glm54' } }))
      .rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
    for (const modelId of ['mode_a_missing', 'qwen4max', 'Qwen4-Max', 'mode_a_disabled']) {
      await expect(business('/api/bots', revision, { method: 'POST', body: newBot({ modelId }) }))
        .rejects.toMatchObject({ code: 'MODEL_UNAVAILABLE', status: 409, retryable: false });
    }
    await expect(business('/api/bots', revision, { method: 'POST', body: newBot({ modelId: 'mode_a_tierless' }) }))
      .rejects.toMatchObject({ code: 'CONTEXT_WINDOW_UNSUPPORTED', status: 409, retryable: false });
  });

  it('rejects a malformed modelId and raw upstream model overrides before creating', async () => {
    const { revision } = await connect();
    for (const extra of [{ modelId: '' }, { modelId: ' mode_a_glm54' }, { modelId: 'mode_a_glm54\n' }, { modelId: 7 },
      { model: { id: 'mode_a_glm54', context_window: 1000000 } }, { context_window: 1000000 }, { modelId: 'mode_a_glm54', tools: [] }]) {
      await expect(business('/api/bots', revision, { method: 'POST', body: newBot(extra) }))
        .rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
    }
    expect((await business('/api/bots', revision)).items.some(bot => bot.name === '模型助手')).toBe(false);
    // Omitting modelId keeps the fixed default model.
    const { apiRequest } = await loadApi();
    expect((await apiRequest('/api/bots', { method: 'POST', revision, body: newBot() })).bot.name).toBe('模型助手');
  });
});
