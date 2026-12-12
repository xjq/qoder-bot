import { http, HttpResponse, delay } from 'msw';
import { createIdentity, MOCK_TIME, WELCOME_GUIDANCE, WELCOME_REPLY, MOVIE_WELCOME_REPLY, botPreviews } from './fixtures.js';
import { getScenario, setScenario, SCENARIOS } from './scenarios.js';

export { setScenario, SCENARIOS };

const faults = {
  INVALID_INPUT: [400, '请求参数无效', false],
  PAT_REQUIRED: [401, '请先配置 PAT', false],
  PAT_INVALID: [401, 'PAT 无效，请核对配置', false],
  FORBIDDEN_ORIGIN: [403, '请求来源不允许', false],
  BOT_NOT_FOUND: [404, 'Bot 不存在', false],
  SESSION_NOT_FOUND: [404, '会话不存在', false],
  ROUTINE_NOT_FOUND: [404, '定时任务不存在', false],
  CONFIG_CHANGED: [409, '配置已变化，请重新核对配置', false],
  DEFAULT_ENVIRONMENT_UNAVAILABLE: [409, '默认环境不可用', false],
  SESSION_UNAVAILABLE: [409, '会话不可用', false],
  SESSION_BUSY: [409, '会话正在运行', false],
  BOT_BUSY: [409, 'Bot 正在运行或取消中，不能归档', false],
  MODEL_UNAVAILABLE: [409, '默认模型不可用', false],
  CONTEXT_WINDOW_UNSUPPORTED: [409, '默认上下文窗口不受支持', false],
  BOT_ARCHIVED: [410, 'Bot 已归档', false],
  CLOUD_RATE_LIMIT: [429, '请求过于频繁', true],
  CLOUD_ERROR: [502, '服务暂时不可用', true],
  SYNC_FAILED: [502, '首次同步失败', true],
  ENVIRONMENT_CREATE_UNKNOWN: [502, '环境创建结果待确认', false],
  CREATE_OUTCOME_UNKNOWN: [502, '创建结果待确认', false],
  DELETE_OUTCOME_UNKNOWN: [502, '归档结果待确认', false],
  SEND_OUTCOME_UNKNOWN: [502, '发送结果待确认', false],
  CANCEL_OUTCOME_UNKNOWN: [502, '取消结果待确认', false],
  CACHE_ERROR: [503, '本地缓存异常', false],
};
class MockFault extends Error {
  constructor(code) { super(code); this.code = code; }
}
function reject(code) { throw new MockFault(code); }
const opaque = (prefix) => `${prefix}_${crypto.randomUUID()}`;
let stores;
let config;
let candidateGeneration = 0;
let changedOnce = false;
const timers = new Set();
const subscribers = new Set();

function schedule(ms, callback, owner) {
  const timer = setTimeout(() => {
    timers.delete(timer);
    owner?.delete(timer);
    callback();
  }, ms);
  timers.add(timer);
  owner?.add(timer);
  return timer;
}
function clearTimers(owner) {
  for (const timer of owner) { clearTimeout(timer); timers.delete(timer); }
  owner.clear();
}
function closeStreams() {
  for (const subscriber of [...subscribers]) subscriber.close();
}
function disconnectedConfig() {
  return { configured: false, revision: opaque('revision'), sync: { status: 'none', lastSyncedAt: null }, identity: null };
}
export function resetMockState(scenario = 'normal') {
  setScenario(scenario);
  closeStreams();
  clearTimers(timers);
  candidateGeneration += 1;
  changedOnce = false;
  stores = new Map([['a', createIdentity('a', scenario)], ['b', createIdentity('b', scenario)]]);
  config = disconnectedConfig();
}
resetMockState();

function publicConfig() {
  return { configured: config.configured, revision: config.revision, sync: { ...config.sync } };
}
function responseHeaders(revision = config.revision) {
  return { 'Cache-Control': 'no-store', 'X-QoderBot-Revision': revision };
}
function reply(data, status = 200, revision = config.revision, write = false) {
  const headers = responseHeaders(revision);
  if (write && getScenario() === 'cache-error') headers['X-QoderBot-Cache-Status'] = 'error';
  return HttpResponse.json(data, { status, headers });
}
function failure(code, revision = config.revision) {
  const [status, message, retryable] = faults[code] || faults.CLOUD_ERROR;
  return reply({ error: { code: faults[code] ? code : 'CLOUD_ERROR', message, retryable } }, status, revision);
}
function guard(request) {
  if (!config.configured) reject('PAT_REQUIRED');
  if (getScenario() !== 'config-changed') changedOnce = false;
  if (getScenario() === 'config-changed' && !changedOnce) {
    changedOnce = true;
    candidateGeneration += 1;
    config.revision = opaque('revision');
    closeStreams();
  }
  if (request.headers.get('X-QoderBot-Revision') !== config.revision) reject('CONFIG_CHANGED');
  if (getScenario() === 'pat-invalid') {
    candidateGeneration += 1;
    closeStreams();
    config = disconnectedConfig();
    reject('PAT_INVALID');
  }
  if (getScenario() === 'rate-limit') reject('CLOUD_RATE_LIMIT');
  return { store: stores.get(config.identity), revision: config.revision };
}
async function jsonBody(request, keys) {
  if (request.headers.get('X-QoderBot-Client') !== 'web'
    || !/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') || '')) reject('INVALID_INPUT');
  let body;
  try { body = await request.json(); } catch { reject('INVALID_INPUT'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || Object.keys(body).some((key) => !keys.includes(key))) reject('INVALID_INPUT');
  return body;
}
// MSW/undici request.formData() is broken in the Vitest stack; parse the buffered
// body directly. Browser-safe (no Node Buffer): runs in both worker and node.
function parseMultipart(arrayBuffer, contentType) {
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType || '');
  const boundary = (match?.[1] || match?.[2] || '').trim();
  if (!boundary) throw new Error('missing boundary');
  const raw = new Uint8Array(arrayBuffer);
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const find = (haystack, needle, from) => {
    outer: for (let i = from; i <= haystack.length - needle.length; i++) {
      for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer;
      return i;
    }
    return -1;
  };
  const delimiter = enc.encode(`--${boundary}`);
  const separator = enc.encode('\r\n\r\n');
  const parts = [];
  let start = find(raw, delimiter, 0);
  while (start >= 0) {
    const next = find(raw, delimiter, start + delimiter.length);
    if (next < 0) break;
    let segment = raw.subarray(start + delimiter.length, next);
    if (segment[0] === 13 && segment[1] === 10) segment = segment.subarray(2);
    if (segment[segment.length - 2] === 13 && segment[segment.length - 1] === 10) segment = segment.subarray(0, segment.length - 2);
    const headerEnd = find(segment, separator, 0);
    if (headerEnd >= 0) {
      const headers = dec.decode(segment.subarray(0, headerEnd));
      parts.push({
        name: /name="([^"]*)"/.exec(headers)?.[1],
        filename: /filename="([^"]*)"/.exec(headers)?.[1],
        type: /Content-Type:\s*([^\r\n]+)/i.exec(headers)?.[1],
        body: segment.subarray(headerEnd + 4),
      });
    }
    start = next;
  }
  return parts;
}
function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}
function requireCurrent(revision) {
  if (!config.configured || config.revision !== revision) reject('CONFIG_CHANGED');
}
function route(method, path, resolver, business = true) {
  const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return http[method](new RegExp(`^https?://[^/]+${escaped}(?:\\?.*)?$`), async ({ request }) => {
    let revision = config.revision;
    try {
      const url = new URL(request.url);
      if (url.origin !== (globalThis.location?.origin || 'http://localhost')) reject('FORBIDDEN_ORIGIN');
      const snapshot = business ? guard(request) : {};
      revision = snapshot.revision || config.revision;
      return await resolver({ request, url, ...snapshot });
    } catch (error) {
      return failure(error instanceof MockFault ? error.code : 'CLOUD_ERROR', revision);
    }
  });
}
// Parameterized routes stay local and use URL segments, never cloud IDs as targets.
function parameterRoute(method, expression, resolver) {
  return http[method](new RegExp(`^https?://[^/]+${expression}(?:\\?.*)?$`), async ({ request }) => {
    let revision = config.revision;
    try {
      const url = new URL(request.url);
      if (url.origin !== (globalThis.location?.origin || 'http://localhost')) reject('FORBIDDEN_ORIGIN');
      const snapshot = guard(request);
      revision = snapshot.revision;
      const id = decodeURIComponent(url.pathname.split('/')[3]);
      return await resolver({ request, url, id, ...snapshot });
    } catch (error) {
      return failure(error instanceof MockFault ? error.code : 'CLOUD_ERROR', revision);
    }
  });
}
function isArchived(record) {
  return record.archived || (getScenario() === 'archived' && record.bot.id.endsWith('_star'));
}
// v12: connection reuse is oldest-created-first; null createdAt sorts after known times.
function oldestAvailable(store, botId) {
  return [...store.sessions.values()]
    .filter(item => item.botId === botId && !item.archived && item.status !== 'unavailable')
    .sort((a, b) => (Date.parse(a.createdAt) || Infinity) - (Date.parse(b.createdAt) || Infinity));
}
function findBot(store, id, active = false) {
  const record = store.bots.get(id);
  if (!record) reject('BOT_NOT_FOUND');
  if (active && isArchived(record)) reject('BOT_ARCHIVED');
  return record;
}
function findSession(store, id, active = false) {
  const session = store.sessions.get(id);
  if (!session) reject('SESSION_NOT_FOUND');
  if (active) {
    findBot(store, session.botId, true);
    if (session.archived || session.status === 'unavailable' || getScenario() === 'session-unavailable') reject('SESSION_UNAVAILABLE');
  }
  return session;
}
function cache(store) {
  const stale = getScenario() === 'cache-stale';
  if (stale) config.sync = { ...config.sync, status: 'stale' };
  return { source: stale ? 'cache' : 'cloud', syncedAt: store.syncedAt, stale };
}
function page(store, key, items, token, size = 2) {
  let end = items.length;
  if (token !== null) {
    const saved = store.pages.get(token);
    if (!saved || saved.key !== key) reject('INVALID_INPUT');
    end = Math.min(saved.end, items.length);
  }
  const start = Math.max(0, end - size);
  const nextPage = start > 0 ? opaque('page') : null;
  if (nextPage) store.pages.set(nextPage, { key, end: start });
  return { items: items.slice(start, end), nextPage };
}
function ensureEnvironment(store) {
  if (getScenario() === 'environment-unavailable') reject('DEFAULT_ENVIRONMENT_UNAVAILABLE');
  if (!store.environment) store.environment = { id: opaque('env'), name: 'qoder-bot-env' };
  if (getScenario() === 'environment-create-unknown') reject('ENVIRONMENT_CREATE_UNKNOWN');
  return store.environment;
}
function emit(store, sessionId, data, id) {
  for (const subscriber of subscribers) {
    if (subscriber.store === store && subscriber.sessionId === sessionId) subscriber.push(data, id);
  }
}
function emitStatus(store, session) {
  emit(store, session.id, { type: 'session.status', sessionId: session.id, status: session.status, archived: session.archived });
}
function complete(store, session, message) {
  const messages = store.history.get(session.id);
  const index = messages.findIndex((item) => item.id === message.id);
  if (index < 0) messages.push(message); else messages[index] = message;
  if (!store.hiddenMessageIds.has(message.id)) emit(store, session.id, { type: 'message.complete', sessionId: session.id, message: { ...message, images: (message.images ?? []).map(image => ({ ...image, data: null })) } }, message.id);
  if (getScenario() === 'cache-error') emit(store, session.id, {
    type: 'error', sessionId: session.id, error: { code: 'CACHE_ERROR', message: '本地缓存异常', retryable: false },
  });
}
function startRun(store, session, text, welcome = false, images = []) {
  const userMessage = { id: opaque('evt'), sessionId: session.id, role: 'user', text, images, createdAt: MOCK_TIME };
  if (welcome) {
    store.hiddenMessageIds.add(userMessage.id);
    session.welcome = { status: 'sent', messageId: userMessage.id };
  }
  const run = { timers: new Set(), canceling: false, messageId: opaque('evt'), text: '' };
  store.runs.set(session.id, run);
  session.status = 'running';
  complete(store, session, userMessage);
  emitStatus(store, session);
  const factor = getScenario() === 'slow-reply' ? 10 : 1;
  schedule(30 * factor, () => emit(store, session.id, { type: 'message.start', sessionId: session.id, messageId: run.messageId }), run.timers);
  const name = store.bots.get(session.botId).bot.name;
  const chunks = welcome ? [name === '电影大师' ? MOVIE_WELCOME_REPLY : WELCOME_REPLY.replaceAll('{{name}}', () => name)]
    : ['这是一条合成回复。', '不会调用任何', '云服务。'];
  chunks.forEach((chunk, index) => {
    schedule((60 + index * 30) * factor, () => {
      run.text += chunk;
      emit(store, session.id, { type: 'message.delta', sessionId: session.id, messageId: run.messageId, text: chunk });
    }, run.timers);
  });
  schedule(160 * factor, () => {
    run.complete = true;
    complete(store, session, {
      id: run.messageId, sessionId: session.id, role: 'assistant', text: run.text, images: [], createdAt: MOCK_TIME,
    });
  }, run.timers);
  schedule(180 * factor, () => { store.runs.delete(session.id); session.status = 'idle'; emitStatus(store, session); }, run.timers);
  return userMessage;
}
function reconcileWelcome(store, session) {
  const trigger = session && store.history.get(session.id)?.find(message => store.hiddenMessageIds.has(message.id));
  if (session?.welcome?.status === 'unknown' && getScenario() !== 'welcome-unknown' && trigger) {
    session.welcome = { status: 'sent', messageId: trigger.id };
    store.bots.get(session.botId).initializationError = null;
  }
  return session;
}
function initializeBot(store, botId) {
  const record = findBot(store, botId, true);
  let session = oldestAvailable(store, botId)[0] || null;
  try {
    if (!session) {
      if (getScenario() === 'welcome-no-session') reject('CLOUD_ERROR');
      const environment = ensureEnvironment(store);
      session = { id: opaque('sess'), botId, environmentId: environment.id, status: 'idle', archived: false, createdAt: MOCK_TIME, welcome: { status: 'pending', messageId: null } };
      store.sessions.set(session.id, session); store.history.set(session.id, []);
    }
    if (session.welcome?.status === 'pending') {
      if (getScenario() === 'welcome-pending') reject('CLOUD_ERROR');
      if (getScenario() === 'welcome-rejected') reject('MODEL_UNAVAILABLE');
      startRun(store, session, WELCOME_GUIDANCE, true);
      if (getScenario() === 'welcome-unknown') {
        session.welcome = { status: 'unknown', messageId: null };
        reject('SEND_OUTCOME_UNKNOWN');
      }
      record.initializationError = null;
    } else reconcileWelcome(store, session);
  } catch (error) {
    const code = error instanceof MockFault ? error.code : 'CLOUD_ERROR';
    const [, message, retryable] = faults[code];
    record.initializationError = { code, message, retryable };
  }
  return { session, ...(record.initializationError ? { initializationError: record.initializationError } : {}) };
}

function cancelRun(store, session) {
  let run = store.runs.get(session.id);
  if (run?.canceling) return;
  if (run) clearTimers(run.timers);
  else { run = { timers: new Set(), text: '', messageId: opaque('evt') }; store.runs.set(session.id, run); }
  run.canceling = true;
  schedule(80, () => {
    if (run.text) complete(store, session, {
      id: run.messageId, sessionId: session.id, role: 'assistant', text: run.text, images: [], createdAt: MOCK_TIME,
    });
    store.runs.delete(session.id);
    session.status = 'idle';
    emitStatus(store, session);
  }, run.timers);
}
function streamResponse(request, store, session, revision) {
  const cursor = request.headers.get('Last-Event-ID');
  const messages = store.history.get(session.id);
  const cursorIndex = cursor ? messages.findIndex((message) => message.id === cursor) : -1;
  if (cursor && cursorIndex === -1) reject('INVALID_INPUT');
  const encoder = new TextEncoder();
  let subscriber;
  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      const ownedTimers = new Set();
      const cleanup = () => {
        clearTimers(ownedTimers);
        subscribers.delete(subscriber);
        request.signal.removeEventListener('abort', close);
      };
      const close = () => {
        if (closed) return;
        closed = true;
        cleanup();
        try { controller.close(); } catch { /* The reader may already have canceled. */ }
      };
      subscriber = {
        store, sessionId: session.id, revision, close,
        push(data, id) {
          if (closed) return;
          const frame = `${id ? `id: ${id}\n` : ''}event: qoderbot\ndata: ${JSON.stringify(data)}\n\n`;
          try { controller.enqueue(encoder.encode(frame)); } catch { close(); }
        },
        cancel() { closed = true; cleanup(); },
      };
      subscribers.add(subscriber);
      request.signal.addEventListener('abort', close, { once: true });
      if (request.signal.aborted) { close(); return; }
      // With no cursor, history is the initial catch-up; the UI upserts complete IDs.
      for (const message of messages.slice(cursorIndex + 1).filter(item => !store.hiddenMessageIds.has(item.id))) {
        subscriber.push({ type: 'message.complete', sessionId: session.id, message }, message.id);
      }
      subscriber.push({ type: 'ready', sessionId: session.id });
      subscriber.push({ type: 'session.status', sessionId: session.id, status: session.status, archived: session.archived });
      const run = store.runs.get(session.id);
      if (run && !run.complete && run.text) {
        subscriber.push({ type: 'message.start', sessionId: session.id, messageId: run.messageId });
        subscriber.push({ type: 'message.delta', sessionId: session.id, messageId: run.messageId, text: run.text });
      }
      if (getScenario() === 'disconnect') schedule(40, close, ownedTimers);
      else {
        // One live heartbeat timer per subscriber, always disposed with the stream.
        const heartbeat = () => {
          if (closed) return;
          try { controller.enqueue(encoder.encode(': heartbeat\n\n')); } catch { close(); return; }
          schedule(15000, heartbeat, ownedTimers);
        };
        schedule(15000, heartbeat, ownedTimers);
      }
    },
    cancel() { subscriber?.cancel(); },
  });
  return new HttpResponse(stream, {
    headers: { ...responseHeaders(revision), 'Content-Type': 'text/event-stream; charset=utf-8' },
  });
}

export const handlers = [
  route('get', '/api/health', () => reply({ status: 'ok' }), false),
  route('get', '/api/config', () => reply(publicConfig()), false),
  route('post', '/api/config', async ({ request }) => {
    const generation = ++candidateGeneration;
    const { pat } = await jsonBody(request, ['pat']);
    if (typeof pat !== 'string' || !pat.trim()) reject('INVALID_INPUT');
    const identity = pat === 'demo-pat-b' ? 'b' : pat === 'demo-pat-a' || pat === 'demo-pat' ? 'a' : null;
    if (!identity || ['candidate-invalid', 'pat-invalid'].includes(getScenario())) reject('PAT_INVALID');
    if (getScenario() === 'config-delayed') await delay(120);
    if (generation !== candidateGeneration) reject('CONFIG_CHANGED');
    if (getScenario() === 'sync-failed') reject('SYNC_FAILED');
    if (getScenario() === 'cache-unavailable') reject('CACHE_ERROR');
    closeStreams();
    config = { configured: true, revision: opaque('revision'), identity, sync: { status: 'ready', lastSyncedAt: MOCK_TIME } };
    changedOnce = false;
    return reply(publicConfig());
  }, false),
  route('delete', '/api/config', () => {
    candidateGeneration += 1;
    closeStreams();
    config = disconnectedConfig();
    return new HttpResponse(null, { status: 204, headers: responseHeaders() });
  }, false),
  route('post', '/api/environment/default', async ({ request, store, revision }) => {
    await jsonBody(request, []);
    requireCurrent(revision);
    return reply({ environment: ensureEnvironment(store) }, 200, revision, true);
  }),
  route('get', '/api/bots', ({ url, store, revision }) => {
    const bots = getScenario() === 'empty' ? [] : [...store.bots.values()].filter((record) => !isArchived(record)).map((record) => record.bot);
    // Bot list is oldest-first, while history pages below are newest-page-first.
    const token = url.searchParams.get('page');
    let start = 0;
    if (token) {
      const saved = store.pages.get(token);
      if (!saved || saved.key !== 'bots') reject('INVALID_INPUT');
      start = saved.start;
    }
    const nextPage = start + 2 < bots.length ? opaque('page') : null;
    if (nextPage) store.pages.set(nextPage, { key: 'bots', start: start + 2 });
    const items = bots.slice(start, start + 2);
    return reply({ items, nextPage, cache: cache(store), previews: botPreviews(store, items) }, 200, revision);
  }),
  route('post', '/api/bots', async ({ request, store, revision }) => {
    const body = await jsonBody(request, ['name', 'system', 'avatar', 'operationId']);
    requireCurrent(revision);
    if (typeof body.name !== 'string' || !body.name.trim() || body.name.length > 100
      || typeof body.system !== 'string' || !body.system.trim() || body.system.length > 100000
      || typeof body.operationId !== 'string' || !body.operationId.trim() || body.operationId.length > 200
      || !body.avatar || Object.keys(body.avatar).some((key) => !['shape', 'color'].includes(key))
      || !['whale', 'star', 'moon', 'wave', 'squircle', 'zed', 'hex', 'gumdrop', 'peanut', 'saucer', 'bunny', 'kitty', 'beacon', 'plus', 'magnet', 'acorn', 'pebbles', 'cushion', 'ring', 'gem'].includes(body.avatar.shape)
      || !['black', 'brown', 'red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'violet', 'magenta', 'gray', 'aurora'].includes(body.avatar.color)) reject('INVALID_INPUT');
    if (getScenario() === 'model-unavailable') reject('MODEL_UNAVAILABLE');
    if (getScenario() === 'context-window-unsupported') reject('CONTEXT_WINDOW_UNSUPPORTED');
    const existing = store.operations.get(body.operationId);
    if (existing) {
      if (existing.input !== JSON.stringify(body)) reject('INVALID_INPUT');
      const session = [...store.sessions.values()].find(item => item.botId === existing.bot.id) || null;
      const initializationError = store.bots.get(existing.bot.id).initializationError;
      return reply({ bot: existing.bot, session, ...(initializationError ? { initializationError } : {}) }, 201, revision, true);
    }
    const bot = { id: opaque('agent'), name: body.name.trim(), avatar: { shape: body.avatar.shape, color: body.avatar.color }, group: null, welcomeEnabled: true };
    store.bots.set(bot.id, { bot, archived: false });
    store.operations.set(body.operationId, { input: JSON.stringify(body), bot });
    if (getScenario() === 'create-unknown') reject('CREATE_OUTCOME_UNKNOWN');
    return reply({ bot, ...initializeBot(store, bot.id) }, 201, revision, true);
  }),
  parameterRoute('post', '/api/bots/[^/?]+/name', async ({ request, id, store, revision }) => {
    const body = await jsonBody(request, ['name']);
    requireCurrent(revision);
    if (typeof body.name !== 'string' || !body.name.trim() || [...body.name.trim()].length > 100
      || !body.name.isWellFormed() || /\p{Cc}/u.test(body.name)) reject('INVALID_INPUT');
    const record = findBot(store, id, true);
    record.bot = { ...record.bot, name: body.name.trim() };
    record.nameObservation = record.bot.name;
    return reply({ bot: record.bot }, 200, revision, true);
  }),
  parameterRoute('post', '/api/bots/[^/?]+/name/check', async ({ request, id, store, revision }) => {
    const body = await jsonBody(request, ['name']);
    requireCurrent(revision);
    if (typeof body.name !== 'string' || !body.name.trim() || [...body.name.trim()].length > 100
      || !body.name.isWellFormed() || /\p{Cc}/u.test(body.name)) reject('INVALID_INPUT');
    const record = findBot(store, id);
    const name = body.name.trim();
    const archived = isArchived(record);
    const confirmed = !archived && record.nameObservation === name && record.bot.name === name;
    return reply({ bot: record.bot, archived, confirmed }, 200, revision);
  }),
  parameterRoute('post', '/api/bots/[^/?]+/group', async ({ request, id, store, revision }) => {
    const body = await jsonBody(request, ['group']);
    requireCurrent(revision);
    if (!Object.hasOwn(body, 'group')) reject('INVALID_INPUT');
    const group = body.group;
    if (group !== null && (!group || typeof group !== 'object' || Array.isArray(group)
      || Object.keys(group).some(key => !['id', 'name'].includes(key))
      || typeof group.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(group.id)
      || typeof group.name !== 'string' || !group.name.trim() || [...group.name.trim()].length > 50
      || !group.name.isWellFormed() || /\p{Cc}/u.test(group.name) || group.name.trim() === '未分组')) reject('INVALID_INPUT');
    const record = findBot(store, id, true);
    record.bot = { ...record.bot, group: group === null ? null : { id: group.id, name: group.name.trim() } };
    record.groupObservation = record.bot.group;
    return reply({ bot: record.bot }, 200, revision, true);
  }),
  parameterRoute('post', '/api/bots/[^/?]+/group/check', async ({ request, id, store, revision }) => {
    const body = await jsonBody(request, ['group']);
    requireCurrent(revision);
    if (!Object.hasOwn(body, 'group')) reject('INVALID_INPUT');
    const group = body.group;
    if (group !== null && (!group || typeof group !== 'object' || Array.isArray(group)
      || Object.keys(group).some(key => !['id', 'name'].includes(key))
      || typeof group.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(group.id)
      || typeof group.name !== 'string' || !group.name.trim() || [...group.name.trim()].length > 50
      || !group.name.isWellFormed() || /\p{Cc}/u.test(group.name) || group.name.trim() === '未分组')) reject('INVALID_INPUT');
    const record = findBot(store, id);
    const target = group === null ? null : { id: group.id, name: group.name.trim() };
    const archived = isArchived(record);
    const confirmed = !archived && Object.hasOwn(record, 'groupObservation')
      && JSON.stringify(record.groupObservation) === JSON.stringify(target) && JSON.stringify(record.bot.group) === JSON.stringify(target);
    return reply({ bot: record.bot, archived, confirmed }, 200, revision);
  }),
  parameterRoute('get', '/api/bots/[^/?]+', ({ id, store, revision }) => {
    const record = findBot(store, id);
    return reply({ bot: record.bot, archived: isArchived(record) }, 200, revision);
  }),
  parameterRoute('delete', '/api/bots/[^/?]+', async ({ request, id, store, revision }) => {
    await jsonBody(request, []);
    requireCurrent(revision);
    const record = findBot(store, id);
    if ([...store.sessions.values()].some((session) => session.botId === id
      && (session.status === 'running' || store.runs.has(session.id)))) reject('BOT_BUSY');
    record.archived = true;
    for (const subscriber of [...subscribers]) {
      if (subscriber.store === store && store.sessions.get(subscriber.sessionId)?.botId === id) {
        subscriber.push({ type: 'error', sessionId: subscriber.sessionId,
          error: { code: 'BOT_ARCHIVED', message: 'Bot 已归档', retryable: false } });
        subscriber.close();
      }
    }
    if (getScenario() === 'delete-unknown') reject('DELETE_OUTCOME_UNKNOWN');
    return reply({ botId: id, archived: true }, 200, revision, true);
  }),
  parameterRoute('get', '/api/bots/[^/?]+/session', ({ id, store, revision }) => {
    findBot(store, id, true);
    const session = oldestAvailable(store, id)[0] || null;
    return reply({ session: reconcileWelcome(store, session), cache: cache(store) }, 200, revision);
  }),
  parameterRoute('get', '/api/bots/[^/?]+/messages', ({ url, id, store, revision }) => {
    findBot(store, id, true);
    const merged = [], seen = new Set();
    for (const session of store.sessions.values()) {
      if (session.botId !== id || ['pending', 'unknown'].includes(session.welcome?.status)) continue;
      for (const message of store.history.get(session.id) ?? []) {
        if (store.hiddenMessageIds.has(message.id) || seen.has(message.id)) continue;
        seen.add(message.id);
        merged.push(message);
      }
    }
    merged.sort((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0));
    const token = url.searchParams.get('page');
    return reply({ ...page(store, `timeline:${id}`, merged, token), cache: cache(store) }, 200, revision);
  }),
  parameterRoute('post', '/api/bots/[^/?]+/session', async ({ request, id, store, revision }) => {
    await jsonBody(request, []);
    requireCurrent(revision);
    return reply(initializeBot(store, id), 200, revision, true);
  }),
  parameterRoute('get', '/api/sessions/[^/?]+/messages', ({ url, id, store, revision }) => {
    const session = reconcileWelcome(store, findSession(store, id));
    const messages = store.history.get(id).filter(message => !store.hiddenMessageIds.has(message.id));
    const token = url.searchParams.get('page');
    return reply({ ...page(store, `history:${id}`, messages, token),
      latestEventId: token === null ? messages.at(-1)?.id || null : null,
      session, cache: cache(store) }, 200, revision);
  }),
  parameterRoute('get', '/api/sessions/[^/?]+/stream', ({ request, id, store, revision }) => {
    const session = findSession(store, id, true);
    return streamResponse(request, store, session, revision);
  }),
  parameterRoute('post', '/api/sessions/[^/?]+/messages', async ({ request, id, store, revision }) => {
    if (request.headers.get('X-QoderBot-Client') !== 'web'
      || !/^multipart\/form-data/i.test(request.headers.get('Content-Type') || '')) reject('INVALID_INPUT');
    let parts;
    try { parts = parseMultipart(await request.clone().arrayBuffer(), request.headers.get('Content-Type')); } catch { reject('INVALID_INPUT'); }
    requireCurrent(revision);
    const text = (parts.find(part => part.name === 'text') ? new TextDecoder().decode(parts.find(part => part.name === 'text').body) : '').trim();
    const imageParts = parts.filter(part => part.name === 'image');
    const fileParts = parts.filter(part => part.name === 'file');
    if ((!text && !imageParts.length && !fileParts.length) || text.length > 100000 || imageParts.length > 4 || fileParts.length > 5) reject('INVALID_INPUT');
    const session = findSession(store, id, true);
    if (session.status !== 'idle' || store.runs.has(id) || ['pending', 'unknown'].includes(session.welcome?.status)) reject('SESSION_BUSY');
    const images = imageParts.map(part => ({ mediaType: part.type, sizeBytes: part.body.length, data: bytesToBase64(part.body) }));
    const notes = fileParts.map(part => `\n\n[附件] ${part.filename} 已挂载到 /mnt/session/uploads/${part.filename}`);
    const userMessage = startRun(store, session, (text + notes.join('')).trim(), false, images);
    if (getScenario() === 'send-unknown') reject('SEND_OUTCOME_UNKNOWN');
    return reply({ sessionId: id, userMessage }, 202, revision, true);
  }),
  parameterRoute('get', '/api/sessions/[^/?]+', ({ id, store, revision }) => reply({ session: reconcileWelcome(store, findSession(store, id)) }, 200, revision)),
  parameterRoute('post', '/api/sessions/[^/?]+/cancel', async ({ request, id, store, revision }) => {
    await jsonBody(request, []);
    requireCurrent(revision);
    const session = findSession(store, id, true);
    cancelRun(store, session);
    if (getScenario() === 'cancel-unknown') reject('CANCEL_OUTCOME_UNKNOWN');
    return reply({ sessionId: id, status: 'canceling' }, 202, revision, true);
  }),
];
