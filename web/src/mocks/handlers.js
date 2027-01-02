import { http, HttpResponse, delay } from 'msw';
import { createIdentity, MOCK_TIME, WELCOME_GUIDANCE, WELCOME_REPLY, MOVIE_WELCOME_REPLY, botPreviews, previewText, RELAY_SCENARIOS } from './fixtures.js';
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
  MODEL_UNAVAILABLE: [409, '所选模型不可用', false],
  CONTEXT_WINDOW_UNSUPPORTED: [409, '所选模型不支持所需的上下文窗口', false],
  BOT_ARCHIVED: [410, 'Bot 已归档', false],
  GROUP_MEMBER_INVALID: [400, '群成员无效：须为当前账号下存在且未归档的普通 Bot，不能重复或嵌套群聊', false],
  BOT_UPDATE_CONFLICT: [409, 'Bot 已被其他客户端更新，请核对 Bot 信息', false],
  GROUP_NO_MEMBER_REPLY: [409, '本轮没有群成员发言，请确认 @ 的成员在当前会话名录内，或新建会话后重试', false],
  VAULT_UNAVAILABLE: [409, 'Vault 不可用，请核对 Bot 的 Vault 绑定与云端状态', false],
  UPDATE_OUTCOME_UNKNOWN: [502, 'Bot 信息更新结果待确认，请先核对云端信息', false],
  CLOUD_RATE_LIMIT: [429, '请求过于频繁', true],
  CLOUD_ERROR: [502, '服务暂时不可用', true],
  SYNC_FAILED: [502, '首次同步失败', true],
  ENVIRONMENT_CREATE_UNKNOWN: [502, '环境创建结果待确认', false],
  CREATE_OUTCOME_UNKNOWN: [502, '创建结果待确认', false],
  DELETE_OUTCOME_UNKNOWN: [502, '归档结果待确认', false],
  SEND_OUTCOME_UNKNOWN: [502, '发送结果待确认', false],
  CANCEL_OUTCOME_UNKNOWN: [502, '取消结果待确认', false],
  CACHE_ERROR: [503, '本地缓存异常', false],
  // Issue #149/v23
  MCP_SERVICE_NOT_FOUND: [404, 'MCP 市场中不存在该服务', false],
  MCP_NOT_CONNECTED: [409, '请先在 MCP 市场连接 GitHub', false],
  MCP_AUTH_FAILED: [409, 'GitHub 授权已失效或无权访问，请重新授权登录', false],
  MCP_OAUTH_UNAVAILABLE: [409, '当前服务暂无法发起网页授权登录，请确认已配置 OAuth 应用或稍后重试', false],
  MCP_CHECK_TIMEOUT: [504, 'GitHub 连接检查未在限定时间内完成，请稍后重试', true],
};
class MockFault extends Error {
  constructor(code) { super(code); this.code = code; }
}
function reject(code) { throw new MockFault(code); }
const opaque = (prefix) => `${prefix}_${crypto.randomUUID()}`;
const contextWindows = entry => (Array.isArray(entry.available_context_windows) ? entry.available_context_windows : [])
  .filter(window => Number.isSafeInteger(window) && window > 0);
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
// C161/v16: group roster helpers. The mock keeps an authoritative id list per group Bot and
// per group Session snapshot; names/avatars are joined from the current identity's Bots.
const isGroup = record => record?.bot?.kind === 'group';
const sameSet = (left, right) => left.length === right.length && left.every(id => right.includes(id));
function memberIds(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 10) reject('INVALID_INPUT');
  if (value.some(id => typeof id !== 'string' || !id)) reject('INVALID_INPUT');
  const ids = [...new Set(value)];
  if (ids.length !== value.length) reject('INVALID_INPUT');
  return ids;
}
function assertMembers(store, ids) {
  for (const id of ids) {
    const record = store.bots.get(id);
    if (!record || isGroup(record) || isArchived(record)) reject('GROUP_MEMBER_INVALID');
  }
}
// C028/v19: declarative full vault binding list — duplicates and over-limit are rejected,
// empty array clears the binding (idempotent no-write when already unbound).
function vaultIdsInput(value) {
  if (!Array.isArray(value) || value.length > 20) reject('INVALID_INPUT');
  if (value.some(id => typeof id !== 'string' || !id)) reject('INVALID_INPUT');
  if (new Set(value).size !== value.length) reject('INVALID_INPUT');
  if ([...JSON.stringify(value)].length > 512) reject('INVALID_INPUT');
  return [...value];
}
function rosterOf(store, record) {
  return (record.roster ?? []).map(botId => {
    const member = store.bots.get(botId);
    return { botId, name: member?.bot?.name ?? null, avatar: member?.bot?.avatar ?? null, archived: Boolean(member && isArchived(member)) };
  });
}
function summaryOf(store, ids) {
  return ids.map(botId => {
    const member = store.bots.get(botId);
    if (!member) return { botId, name: null, avatar: null, state: 'unknown' };
    const archived = isArchived(member);
    return { botId, name: archived ? null : member.bot.name, avatar: archived ? null : member.bot.avatar, state: archived ? 'archived' : 'active' };
  });
}
const AVATAR_SHAPES = ['whale', 'star', 'moon', 'wave', 'squircle', 'zed', 'hex', 'gumdrop', 'peanut', 'saucer', 'bunny', 'kitty', 'beacon', 'plus', 'magnet', 'acorn', 'pebbles', 'cushion', 'ring', 'gem'];
const AVATAR_COLORS = ['black', 'brown', 'red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'violet', 'magenta', 'gray', 'aurora'];
const validAvatar = value => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).every(key => ['shape', 'color'].includes(key))
  && AVATAR_SHAPES.includes(value.shape) && AVATAR_COLORS.includes(value.color);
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
function startGroupRun(store, session, run, mentions) {
  const factor = ['slow-reply', 'group-slow-reply'].includes(getScenario()) ? 10 : 1;
  const roster = session.roster ?? store.bots.get(session.botId)?.roster ?? [];
  const speakers = roster.map(botId => {
    const member = store.bots.get(botId);
    return member
      ? { botId, name: member.bot.name, avatar: member.bot.avatar, archived: isArchived(member) }
      : { botId, name: '', avatar: null, archived: false };
  });
  const active = speakers.filter(speaker => !speaker.archived);
  const picked = mentions?.length ? speakers.filter(speaker => mentions.includes(speaker.botId)) : active;
  const replies = getScenario() === 'group-no-reply' ? [] : (picked.length ? picked : active);
  run.group = true;
  // v17: member replies are complete events with authoritative speakers, never start/delta.
  replies.forEach((speaker, index) => {
    schedule((60 + index * 40) * factor, () => {
      const text = `${speaker.name} 的合成群聊回复${index > 0 ? '（接力）' : ''}。`;
      run.text = text;
      complete(store, session, { id: opaque('evt'), sessionId: session.id, role: 'assistant', text, images: [], createdAt: MOCK_TIME, speaker });
    }, run.timers);
  });
  schedule((80 + replies.length * 40) * factor, () => {
    run.complete = true;
    store.runs.delete(session.id);
    session.status = 'idle';
    emitStatus(store, session);
    if (!replies.length) {
      emit(store, session.id, { type: 'error', sessionId: session.id,
        error: { code: 'GROUP_NO_MEMBER_REPLY', message: faults.GROUP_NO_MEMBER_REPLY[1], retryable: false } });
    }
  }, run.timers);
}
// Issue #149/v22: the MCP market is a small state machine over the identity's Bots. The mock
// mirrors the BFF contract (token-free projections only); fault scenarios are selected by name.
const MCP_SERVICE_ID = 'github';
const MCP_SERVICE = Object.freeze({
  id: MCP_SERVICE_ID, name: 'GitHub', provider: 'GitHub 官方', accessMode: 'readwrite',
  description: '连接 GitHub 仓库、代码、Issue 与 PR，支持读写操作（具体权限由 PAT 决定）。',
  scopesSummary: ['读取与修改有权限访问的仓库元数据与文件', '搜索、创建与评论 Issue 与 Pull Request', '读取提交记录、评审评论并管理分支与 PR', '实际可执行范围受所填 PAT 的权限约束'],
  guidance: {
    steps: ['在 GitHub「Settings → Developer settings → Personal access tokens」创建一个按需授权的令牌。',
      '在下方直接填入该 PAT 并点击「连接 GitHub」，QoderBot 将自动创建专用 QCA Vault 写入凭据并完成连接检查。'],
    revokeUrl: 'https://github.com/settings/tokens',
  },
});
const chatBotsOf = store => [...store.bots.values()].map(record => record.bot).filter(bot => bot.kind !== 'group');
function mcpService(store) {
  const mcp = store.mcp;
  const scenario = getScenario();
  const pending = scenario === 'mcp-disable-pending';
  const enabledBots = chatBotsOf(store).filter(bot => mcp.enabled.has(bot.id)).map(bot => ({ botId: bot.id, name: bot.name, avatar: bot.avatar, enabled: true,
    sessionSync: mcp.unsynced.has(bot.id) || pending && bot === chatBotsOf(store)[0] ? 'unconfirmed' : 'effective' }));
  const pendingDisableBots = chatBotsOf(store).filter(bot => mcp.unsynced.has(bot.id) || pending && bot === chatBotsOf(store)[0])
    .filter(bot => !mcp.enabled.has(bot.id)).map(bot => bot.id);
  return { ...MCP_SERVICE,
    connection: { state: mcp.state, identity: mcp.identity, verifiedAt: mcp.state === 'connected' ? MOCK_TIME : null,
      vault: mcp.state === 'connected' && mcp.vaults[0] ? { id: mcp.vaults[0].vaultId, displayName: mcp.vaults[0].displayName, dedicated: mcp.vaults[0].dedicated } : null,
      pendingDisableBots },
    enabledBots, botCount: enabledBots.length, detectedVaults: mcp.vaults.map(vault => ({ ...vault })),
    unconfirmed: pendingDisableBots.length > 0 || enabledBots.some(bot => bot.sessionSync === 'unconfirmed') };
}
const MCP_DISCLOSURE = {
  botDisable: '停用 Bot：关闭 GitHub 服务后，该 Bot 的新会话不再能访问 GitHub；仍开启的 Bot 不受影响。',
  disconnect: '解除连接：QoderBot 忘记此 GitHub 身份，并停用所有正在使用它的 Bot。QCA Vault 与其中的凭据不会被删除。',
  revoke: '在 GitHub 撤销令牌：只有撤销令牌才会让已泄露或不再需要的凭据彻底失效。请前往 GitHub 的令牌设置页操作，QoderBot 不会代为撤销。',
};
const MCP_PATH = '/api/mcp/services/github';
const isMcpService = url => url.pathname === MCP_PATH || url.pathname.startsWith(`${MCP_PATH}/`);
function startRun(store, session, text, welcome = false, images = [], mentions = null) {
  const userMessage = { id: opaque('evt'), sessionId: session.id, role: 'user', text, images, createdAt: MOCK_TIME, speaker: null };
  if (welcome) {
    store.hiddenMessageIds.add(userMessage.id);
    session.welcome = { status: 'sent', messageId: userMessage.id };
  }
  const run = { timers: new Set(), canceling: false, messageId: opaque('evt'), text: '' };
  store.runs.set(session.id, run);
  session.status = 'running';
  complete(store, session, userMessage);
  emitStatus(store, session);
  if (isGroup(store.bots.get(session.botId))) { startGroupRun(store, session, run, mentions); return userMessage; }
  const factor = ['slow-reply', 'group-slow-reply'].includes(getScenario()) ? 10 : 1;
  // Issue #148: in a relay scenario the source Bot's reply is the short confirmation the
  // real tool result asks it for, in the same conversation. Like the real turn, the relay
  // frames (tool calls answered by the client) arrive before the reply starts streaming.
  const relayPeer = !welcome && RELAY_SCENARIOS.includes(getScenario()) ? relayTarget(store, session) : null;
  const replyDelay = relayPeer ? 70 : 0;
  schedule((30 + replyDelay) * factor, () => emit(store, session.id, { type: 'message.start', sessionId: session.id, messageId: run.messageId }), run.timers);
  const name = store.bots.get(session.botId).bot.name;
  // Issue #149: a Bot that uses GitHub answers a GitHub question with one sanitized call pair.
  if (store.mcp.enabled.has(session.botId) && /github|仓库|pull request|\bpr\b|issue/i.test(text) && !isGroup(store.bots.get(session.botId))) {
    const scenario = getScenario();
    const callId = opaque('mcp');
    emit(store, session.id, { type: 'mcp.tool_use', sessionId: session.id, eventId: callId, callId, serviceId: MCP_SERVICE_ID,
      serverName: 'qoderbot_github', toolName: 'search_issues', status: 'running', createdAt: MOCK_TIME }, callId);
    const outcome = ['mcp-repo-forbidden', 'mcp-service-unavailable'].includes(scenario);
    schedule(90 * factor, () => {
      const resultId = opaque('mcp');
      emit(store, session.id, { type: 'mcp.tool_result', sessionId: session.id, eventId: resultId, callId, serviceId: null,
        status: outcome ? 'failed' : 'completed',
        errorCategory: scenario === 'mcp-repo-forbidden' ? 'repo_forbidden' : scenario === 'mcp-service-unavailable' ? 'service_unavailable' : null,
        createdAt: MOCK_TIME }, resultId);
    }, run.timers);
  }
  const relayReply = relayPeer ? {
    'bot-relay': `已发送「${text}」给${relayPeer.bot.name}。`,
    'bot-relay-busy': `未能发送给${relayPeer.bot.name}：会话正在运行，请稍后再试。`,
    'bot-relay-unknown': `发往${relayPeer.bot.name}的消息结果待确认，请先核对目标对话，不要重复发送。`,
  }[getScenario()] : null;
  const chunks = welcome ? [name === '电影大师' ? MOVIE_WELCOME_REPLY : WELCOME_REPLY.replaceAll('{{name}}', () => name)]
    : relayReply ? [relayReply]
      : ['这是一条合成回复。', '不会调用任何', '云服务。'];
  chunks.forEach((chunk, index) => {
    schedule((60 + replyDelay + index * 30) * factor, () => {
      run.text += chunk;
      emit(store, session.id, { type: 'message.delta', sessionId: session.id, messageId: run.messageId, text: chunk });
    }, run.timers);
  });
  schedule((160 + replyDelay) * factor, () => {
    run.complete = true;
    complete(store, session, {
      id: run.messageId, sessionId: session.id, role: 'assistant', text: run.text, images: [], createdAt: MOCK_TIME, speaker: null,
    });
  }, run.timers);
  schedule((180 + replyDelay) * factor, () => { store.runs.delete(session.id); session.status = 'idle'; emitStatus(store, session); }, run.timers);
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
  const group = isGroup(record);
  let session = oldestAvailable(store, botId)[0] || null;
  try {
    if (!session) {
      if (getScenario() === 'welcome-no-session') reject('CLOUD_ERROR');
      const environment = ensureEnvironment(store);
      session = { id: opaque('sess'), botId, environmentId: environment.id, status: 'idle', archived: false, createdAt: MOCK_TIME,
        ...(group ? { roster: [...(record.roster ?? [])] } : { welcome: { status: 'pending', messageId: null } }) };
      store.sessions.set(session.id, session); store.history.set(session.id, []);
    }
    // C023: group Bots are routers, never speakers — no welcome prompt is seeded for them.
    if (group) { record.initializationError = null; return { session }; }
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
  const group = isGroup(store.bots.get(session.botId));
  schedule(80, () => {
    // Group members already delivered complete events; a cancel never invents a speaker-less reply.
    if (run.text && !group) complete(store, session, {
      id: run.messageId, sessionId: session.id, role: 'assistant', text: run.text, images: [], createdAt: MOCK_TIME, speaker: null,
    });
    store.runs.delete(session.id);
    session.status = 'idle';
    emitStatus(store, session);
  }, run.timers);
}
// Issue #148 (v22): the source Bot lists its peers, sends one message to the first other
// single-chat Bot and then confirms in the conversation — the same frames the BFF streams.
// One relayed turn (with its authoritative sender) and the target's own reply land in the
// target Bot's history, so both views can be checked in the browser.
function relayTarget(store, session) {
  const source = store.bots.get(session.botId);
  return [...store.bots.values()].find(record => record !== source && !isGroup(record) && !isArchived(record)) ?? null;
}
function deliverRelayed(store, target, source, text) {
  const targetSession = oldestAvailable(store, target.bot.id)[0];
  if (!targetSession) return null;
  const messageId = opaque('evt');
  complete(store, targetSession, { id: messageId, sessionId: targetSession.id, role: 'user', text, images: [], createdAt: new Date(MOCK_TIME).toISOString(),
    speaker: null, sender: { kind: 'bot', botId: source.bot.id, name: source.bot.name, avatar: source.bot.avatar, archived: false } });
  complete(store, targetSession, { id: opaque('evt'), sessionId: targetSession.id, role: 'assistant', text: `收到「${source.bot.name}」的消息，我稍后回复：${text}`, images: [], createdAt: new Date(MOCK_TIME).toISOString(), speaker: null });
  return { targetSessionId: targetSession.id, targetMessageId: messageId };
}
function simulateRelay(store, session, text) {
  const source = store.bots.get(session.botId);
  const target = relayTarget(store, session);
  if (!target) return;
  const scenario = getScenario();
  const eventId = opaque('evt');
  const outcome = scenario === 'bot-relay-busy'
    ? { status: 'failed', targetSessionId: null, targetMessageId: null, error: { code: 'SESSION_BUSY', message: faults.SESSION_BUSY[1], retryable: false } }
    : scenario === 'bot-relay-unknown'
      ? { status: 'unknown', targetSessionId: oldestAvailable(store, target.bot.id)[0]?.id ?? null, targetMessageId: null, error: { code: 'SEND_OUTCOME_UNKNOWN', message: faults.SEND_OUTCOME_UNKNOWN[1], retryable: false } }
      : { status: 'sent', ...deliverRelayed(store, target, source, text), error: null };
  if (scenario === 'bot-relay-unknown') store.relayUnknown = { eventId, targetBotId: target.bot.id, text };
  schedule(24, () => emit(store, session.id, { type: 'cursor', sessionId: session.id }, opaque('evt')));
  schedule(48, () => emit(store, session.id, { type: 'bot_message.result', sessionId: session.id, eventId, ...outcome,
    target: { botId: target.bot.id, name: target.bot.name, avatar: target.bot.avatar }, preview: previewText(text) }, eventId));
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
      if (run && !run.complete && !run.group && run.text) {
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
  // Shared model catalog for creation and properties, with separate context tiers.
  route('get', '/api/models', ({ url, store, revision }) => {
    if ([...url.searchParams.keys()].length > 0) reject('INVALID_INPUT');
    if (getScenario() === 'models-unavailable') reject('CLOUD_ERROR');
    const items = [];
    for (const entry of store.models) {
      if (!entry || typeof entry.id !== 'string' || !entry.id || entry.is_enabled === false) continue;
      if (items.some(item => item.id === entry.id)) continue;
      const windows = contextWindows(entry);
      if (!windows.length) continue;
      const maxContextWindow = Math.max(...windows);
      items.push({ id: entry.id, displayName: entry.display_name?.trim() || entry.id,
        contextWindow: windows.includes(1000000) ? 1000000 : maxContextWindow, maxContextWindow });
    }
    if (getScenario() === 'models-empty') return reply({ items: [], defaultModelId: null }, 200, revision);
    const defaultModelId = items.find(item => item.displayName.replace(/[^a-z0-9]/gi, '').toLowerCase() === 'qwen4max')?.id ?? null;
    return reply({ items, defaultModelId }, 200, revision);
  }),
  route('post', '/api/bots', async ({ request, store, revision }) => {
    const body = await jsonBody(request, ['name', 'system', 'avatar', 'operationId', 'modelId']);
    requireCurrent(revision);
    if (body.modelId !== undefined && (typeof body.modelId !== 'string' || !body.modelId || body.modelId.length > 256
      || !body.modelId.isWellFormed() || /\p{Cc}/u.test(body.modelId) || body.modelId.trim() !== body.modelId)) reject('INVALID_INPUT');
    if (typeof body.name !== 'string' || !body.name.trim() || body.name.length > 100
      || typeof body.system !== 'string' || !body.system.trim() || body.system.length > 100000
      || typeof body.operationId !== 'string' || !body.operationId.trim() || body.operationId.length > 200
      || !body.avatar || Object.keys(body.avatar).some((key) => !['shape', 'color'].includes(key))
      || !['whale', 'star', 'moon', 'wave', 'squircle', 'zed', 'hex', 'gumdrop', 'peanut', 'saucer', 'bunny', 'kitty', 'beacon', 'plus', 'magnet', 'acorn', 'pebbles', 'cushion', 'ring', 'gem'].includes(body.avatar.shape)
      || !['black', 'brown', 'red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'violet', 'magenta', 'gray', 'aurora'].includes(body.avatar.color)) reject('INVALID_INPUT');
    if (getScenario() === 'model-unavailable') reject('MODEL_UNAVAILABLE');
    if (getScenario() === 'context-window-unsupported') reject('CONTEXT_WINDOW_UNSUPPORTED');
    // A given model must be a currently selectable catalog entry: unknown or disabled ids are
    // never mapped to another model. An omitted model keeps the fixed default.
    const modelId = body.modelId ?? store.models.find(entry => entry.display_name === 'Qwen4-Max')?.id;
    const matches = store.models.filter(entry => entry.id === modelId && entry.is_enabled !== false);
    if (!matches.length) reject('MODEL_UNAVAILABLE');
    const windows = matches.map(entry => contextWindows(entry)).find(tiers => tiers.length) ?? [];
    if (!windows.length || (body.modelId === undefined && !windows.includes(1000000))) reject('CONTEXT_WINDOW_UNSUPPORTED');
    const contextWindow = windows.includes(1000000) ? 1000000 : Math.max(...windows);
    const existing = store.operations.get(body.operationId);
    if (existing) {
      if (existing.input !== JSON.stringify(body)) reject('INVALID_INPUT');
      const session = [...store.sessions.values()].find(item => item.botId === existing.bot.id) || null;
      const initializationError = store.bots.get(existing.bot.id).initializationError;
      return reply({ bot: existing.bot, session, ...(initializationError ? { initializationError } : {}) }, 201, revision, true);
    }
    const bot = { id: opaque('agent'), name: body.name.trim(), avatar: { shape: body.avatar.shape, color: body.avatar.color }, group: null, kind: 'chat', welcomeEnabled: true };
    store.bots.set(bot.id, { bot, archived: false });
    store.botModels.set(bot.id, { id: modelId, contextWindow });
    store.routines.set(bot.id, []);
    store.operations.set(body.operationId, { input: JSON.stringify(body), bot });
    if (getScenario() === 'create-unknown') reject('CREATE_OUTCOME_UNKNOWN');
    return reply({ bot, ...initializeBot(store, bot.id) }, 201, revision, true);
  }),
  route('post', '/api/bots/group', async ({ request, store, revision }) => {
    const body = await jsonBody(request, ['name', 'avatar', 'operationId', 'members']);
    requireCurrent(revision);
    if (typeof body.name !== 'string' || !body.name.trim() || [...body.name.trim()].length > 100
      || !body.name.isWellFormed() || /\p{Cc}/u.test(body.name)) reject('INVALID_INPUT');
    if (body.avatar !== undefined && !validAvatar(body.avatar)) reject('INVALID_INPUT');
    if (typeof body.operationId !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.operationId)) reject('INVALID_INPUT');
    const members = memberIds(body.members);
    assertMembers(store, members);
    const existing = store.operations.get(body.operationId);
    if (existing) {
      if (existing.input !== JSON.stringify(body)) reject('INVALID_INPUT');
      return reply({ bot: existing.bot }, 201, revision, true);
    }
    // #134: like the server, a group never adopts a sent avatar; an invalid one is rejected above.
    const bot = { id: opaque('agent'), name: body.name.trim(), avatar: { shape: 'star', color: 'blue' },
      group: null, kind: 'group', members: summaryOf(store, members) };
    store.bots.set(bot.id, { bot, archived: false, roster: members, version: 1 });
    store.operations.set(body.operationId, { input: JSON.stringify(body), bot });
    if (getScenario() === 'create-unknown') reject('CREATE_OUTCOME_UNKNOWN');
    // No Session and no welcome are initialized here (v16); the client starts one explicitly.
    return reply({ bot }, 201, revision, true);
  }),
  parameterRoute('get', '/api/bots/[^/?]+/members', ({ id, store, revision }) => {
    const record = findBot(store, id);
    if (!isGroup(record)) reject('INVALID_INPUT');
    return reply({ members: rosterOf(store, record) }, 200, revision);
  }),
  parameterRoute('post', '/api/bots/[^/?]+/members', async ({ request, id, store, revision }) => {
    const body = await jsonBody(request, ['members']);
    requireCurrent(revision);
    const record = findBot(store, id, true);
    if (!isGroup(record)) reject('INVALID_INPUT');
    const members = memberIds(body.members);
    if (getScenario() === 'group-member-conflict') reject('BOT_UPDATE_CONFLICT');
    const current = record.roster ?? [];
    // The noWrite decision precedes per-member cloud validation, so an unchanged roster that
    // still contains archived members is accepted without a write (C022/C001 snapshot rule).
    const noWrite = sameSet(current, members);
    const baseVersion = record.version ?? 1;
    if (!noWrite) assertMembers(store, members);
    record.membersObservation = { members, noWrite, baseVersion };
    if (!noWrite) {
      record.roster = members;
      record.version = baseVersion + 1;
      record.bot = { ...record.bot, members: summaryOf(store, members) };
    }
    if (getScenario() === 'group-member-unknown') reject('UPDATE_OUTCOME_UNKNOWN');
    return reply({ bot: record.bot }, 200, revision, true);
  }),
  parameterRoute('post', '/api/bots/[^/?]+/members/check', async ({ request, id, store, revision }) => {
    const body = await jsonBody(request, ['members']);
    requireCurrent(revision);
    const record = findBot(store, id);
    if (!isGroup(record)) reject('INVALID_INPUT');
    const members = memberIds(body.members);
    const archived = isArchived(record);
    const observation = record.membersObservation;
    const confirmed = !archived && observation !== undefined && sameSet(observation.members, members)
      && sameSet(record.roster ?? [], members)
      && (observation.noWrite || (record.version ?? 1) > observation.baseVersion);
    return reply({ bot: record.bot, archived, confirmed }, 200, revision);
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
  parameterRoute('post', '/api/bots/[^/?]+/vaults', async ({ request, id, store, revision }) => {
    const body = await jsonBody(request, ['vaultIds']);
    requireCurrent(revision);
    const vaultIds = vaultIdsInput(body.vaultIds);
    const record = findBot(store, id, true);
    const current = record.bot.vaultIds ?? [];
    const noWrite = JSON.stringify(current) === JSON.stringify(vaultIds);
    const baseVersion = record.version ?? 1;
    record.vaultsObservation = { vaultIds, noWrite, baseVersion };
    if (!noWrite) {
      record.version = baseVersion + 1;
      record.bot = { ...record.bot };
      if (vaultIds.length) record.bot.vaultIds = vaultIds; else delete record.bot.vaultIds;
    }
    return reply({ bot: record.bot }, 200, revision, true);
  }),
  parameterRoute('post', '/api/bots/[^/?]+/vaults/check', async ({ request, id, store, revision }) => {
    const body = await jsonBody(request, ['vaultIds']);
    requireCurrent(revision);
    const vaultIds = vaultIdsInput(body.vaultIds);
    const record = findBot(store, id);
    const archived = isArchived(record);
    const observation = record.vaultsObservation;
    const confirmed = !archived && observation !== undefined
      && JSON.stringify(observation.vaultIds) === JSON.stringify(vaultIds)
      && JSON.stringify(record.bot.vaultIds ?? []) === JSON.stringify(vaultIds)
      && (observation.noWrite || (record.version ?? 1) > observation.baseVersion);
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
    // v17 mentions: JSON-encoded botId array, validated against the Session's creation-time
    // roster snapshot (not the Bot's current roster), then disambiguated in the body.
    const mentionPart = parts.find(part => part.name === 'mentions');
    let mentions = null;
    if (mentionPart) {
      try { mentions = JSON.parse(new TextDecoder().decode(mentionPart.body)); } catch { reject('INVALID_INPUT'); }
      mentions = memberIds(mentions);
      const record = store.bots.get(session.botId);
      if (!isGroup(record)) reject('INVALID_INPUT');
      const allowed = session.roster ?? record.roster ?? [];
      if (mentions.some(botId => !allowed.includes(botId))) reject('GROUP_MEMBER_INVALID');
    }
    const images = imageParts.map(part => ({ mediaType: part.type, sizeBytes: part.body.length, data: bytesToBase64(part.body) }));
    const notes = fileParts.map(part => `\n\n[附件] ${part.filename} 已挂载到 /mnt/session/uploads/${part.filename}`);
    for (const botId of mentions ?? []) {
      const member = store.bots.get(botId);
      notes.push(`\n\n[群聊点名] ${member ? `@${member.bot.name}（botId: ${botId}）` : `botId: ${botId}`}`);
    }
    const userMessage = startRun(store, session, (text + notes.join('')).trim(), false, images, mentions);
    // Issue #148: a single-chat Bot in a relay scenario answers a relay-like request by relaying.
    if (RELAY_SCENARIOS.includes(getScenario()) && !isGroup(store.bots.get(session.botId))) simulateRelay(store, session, text);
    if (getScenario() === 'send-unknown') reject('SEND_OUTCOME_UNKNOWN');
    return reply({ sessionId: id, userMessage }, 202, revision, true);
  }),
  // Issue #148 (v22): read-only check of one relayed message; it never re-delivers.
  parameterRoute('post', '/api/bots/[^/?]+/relay/check', async ({ request, id, store, revision }) => {
    const body = await jsonBody(request, ['operationId', 'targetBotId']);
    requireCurrent(revision);
    findBot(store, id, true);
    if (typeof body.operationId !== 'string' || !body.operationId || body.targetBotId === id) reject('INVALID_INPUT');
    const target = findBot(store, body.targetBotId, true);
    const pending = store.relayUnknown;
    if (pending && pending.eventId === body.operationId && pending.targetBotId === body.targetBotId) {
      // The write did land after all: the read-only look finds it and the UI can show it as sent.
      store.relayUnknown = null;
      return reply({ status: 'confirmed', ...deliverRelayed(store, target, store.bots.get(id), pending.text) }, 200, revision);
    }
    return reply({ status: 'unknown', targetSessionId: null, targetMessageId: null }, 200, revision);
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
  // C028/v19: read-only vault discovery — cloud-authoritative whitelisted projections,
  // no local cache and no stale fallback at this layer.
  route('get', '/api/vaults', ({ store, revision }) => reply({ vaultItems: store.vaults.map(vault => ({ ...vault })), nextPage: null }, 200, revision)),
  parameterRoute('get', '/api/vaults/[^/?]+/entries', ({ id, store, revision }) => {
    if (!store.vaults.some(vault => vault.id === id)) reject('VAULT_UNAVAILABLE');
    return reply({ authEntries: (store.vaultEntries.get(id) ?? []).map(entry => ({ ...entry })), nextPage: null }, 200, revision);
  }),
  // Issue #149/v23: MCP market (GitHub read-only). Bodies are whitelisted to `vaultId`, `token`,
  // `botIds`, `targets`, `syncPinned` and `enabled`: a URL, header or tool list is an invalid
  // request, and any other service id is unknown.
  route('get', '/api/mcp/services', ({ url, store, revision }) => {
    if ([...url.searchParams.keys()].length) reject('INVALID_INPUT');
    return reply({ services: [mcpService(store)] }, 200, revision);
  }),
  route('post', '/api/mcp/services/github/connect', async ({ request, url, store, revision }) => {
    const body = await jsonBody(request, ['vaultId', 'token']);
    if (!isMcpService(url)) reject('MCP_SERVICE_NOT_FOUND');
    if (body.vaultId !== undefined && body.token !== undefined) reject('INVALID_INPUT');
    if (body.token !== undefined) {
      if (typeof body.token !== 'string' || !body.token.trim() || /[\r\n\0]/.test(body.token)) reject('INVALID_INPUT');
      if (getScenario() === 'mcp-auth-failed' || body.token.trim() === 'invalid-pat') reject('MCP_AUTH_FAILED');
      if (getScenario() === 'mcp-check-timeout') reject('MCP_CHECK_TIMEOUT');
      if (!store.mcp.vaults.length) {
        store.mcp.vaults = [{ vaultId: opaque('vault'), displayName: 'QoderBot · GitHub', authKind: 'static_bearer', dedicated: true }];
      }
      store.mcp.state = 'connected';
      store.mcp.identity = { login: 'octocat', displayName: 'The Octocat' };
      return reply({ status: 'connected', service: MCP_SERVICE, verification: { identity: store.mcp.identity, verifiedAt: MOCK_TIME },
        vault: { ...store.mcp.vaults[0] } }, 200, revision);
    }
    if (!store.mcp.vaults.length) reject('VAULT_UNAVAILABLE');
    if (body.vaultId !== undefined && !store.mcp.vaults.some(vault => vault.vaultId === body.vaultId)) reject('VAULT_UNAVAILABLE');
    if (getScenario() === 'mcp-auth-failed') reject('MCP_AUTH_FAILED');
    if (getScenario() === 'mcp-check-timeout') reject('MCP_CHECK_TIMEOUT');
    store.mcp.state = 'connected';
    store.mcp.identity = { login: 'octocat', displayName: 'The Octocat' };
    return reply({ status: 'connected', service: MCP_SERVICE, verification: { identity: store.mcp.identity, verifiedAt: MOCK_TIME },
      vault: { ...store.mcp.vaults[0] } }, 200, revision);
  }),
  route('post', '/api/mcp/services/github/bots', async ({ request, url, store, revision }) => {
    const body = await jsonBody(request, ['botIds']);
    if (!isMcpService(url)) reject('MCP_SERVICE_NOT_FOUND');
    if (!Array.isArray(body.botIds) || body.botIds.some(botId => !store.bots.has(botId) || isGroup(store.bots.get(botId)))) reject('INVALID_INPUT');
    for (const bot of chatBotsOf(store)) {
      if (body.botIds.includes(bot.id)) store.mcp.enabled.set(bot.id, true); else store.mcp.enabled.delete(bot.id);
    }
    return reply({ service: MCP_SERVICE, results: body.botIds.map(botId => ({ botId, status: 'updated', enabled: true, sessionSync: 'effective', code: null })) }, 200, revision);
  }),
  route('get', '/api/mcp/services/github/impact', ({ url, store, revision }) => {
    if (!isMcpService(url)) reject('MCP_SERVICE_NOT_FOUND');
    const scenario = getScenario();
    const pinned = scenario === 'mcp-disable-pending' && store.mcp.state === 'connected';
    return reply({ enabledBots: mcpService(store).enabledBots, openGroupSessions: [],
      pinnedGroups: pinned ? [{ groupId: 'group_mock', groupName: `研发群 ${store === stores.get('a') ? 'A' : 'B'}`, botId: chatBotsOf(store)[0].id, pinnedVersion: 1, latestVersion: 3 }] : [],
      pinnedRoutines: pinned ? [{ routineId: `dep_mock_${store === stores.get('a') ? 'a' : 'b'}_daily`, botId: chatBotsOf(store)[0].id, name: '每日早报', pinnedVersion: 1, latestVersion: 3, vaultBound: false }] : [],
      runningRuns: 0, runningRunsStatus: 'confirmed', disclosure: MCP_DISCLOSURE }, 200, revision);
  }),
  route('post', '/api/mcp/services/github/sync-pinned', async ({ request, url, store, revision }) => {
    const body = await jsonBody(request, ['targets']);
    if (!isMcpService(url)) reject('MCP_SERVICE_NOT_FOUND');
    if (!Array.isArray(body.targets)) reject('INVALID_INPUT');
    store.mcp.pinnedSynced = true;
    return reply({ results: body.targets.map(target => ({ ...target, status: 'confirmed', error: null })), service: MCP_SERVICE }, 200, revision);
  }),
  route('post', '/api/mcp/services/github/disconnect', async ({ request, url, store, revision }) => {
    const body = await jsonBody(request, ['syncPinned']);
    if (!isMcpService(url)) reject('MCP_SERVICE_NOT_FOUND');
    store.mcp.enabled.clear();
    store.mcp.state = 'disconnected';
    store.mcp.identity = null;
    return reply({ status: 'disconnected', results: [], pinnedObjects: body.syncPinned ? [] : null,
      impact: { enabledBots: [], openGroupSessions: [], pinnedGroups: [], pinnedRoutines: [] }, service: MCP_SERVICE }, 200, revision);
  }),
  // Issue #149/v22: single-Bot MCP switch and its read-only check.
  parameterRoute('post', '/api/bots/[^/?]+/mcp/[^/?]+', async ({ request, url, id, store, revision }) => {
    const body = await jsonBody(request, ['enabled']);
    const record = findBot(store, id);
    if (url.pathname.split('/')[5] !== MCP_SERVICE_ID) reject('MCP_SERVICE_NOT_FOUND');
    if (isGroup(record)) reject('INVALID_INPUT');
    if (body.enabled && store.mcp.state !== 'connected') reject('MCP_NOT_CONNECTED');
    if (getScenario() === 'mcp-update-unknown') reject('UPDATE_OUTCOME_UNKNOWN');
    if (body.enabled) store.mcp.enabled.set(record.bot.id, true); else store.mcp.enabled.delete(record.bot.id);
    store.mcp.unsynced.delete(record.bot.id);
    return reply({ bot: record.bot, serviceId: MCP_SERVICE_ID, enabled: body.enabled, sessionSync: 'effective',
      disableStatus: body.enabled ? null : 'disabled', pinnedObjects: { pinnedGroups: [], pinnedRoutines: [] } }, 200, revision, true);
  }),
  parameterRoute('post', '/api/bots/[^/?]+/mcp/[^/?]+/check', async ({ request, url, id, store, revision }) => {
    const body = await jsonBody(request, ['enabled']);
    const record = findBot(store, id);
    if (url.pathname.split('/')[5] !== MCP_SERVICE_ID) reject('MCP_SERVICE_NOT_FOUND');
    const enabled = store.mcp.enabled.has(record.bot.id);
    // `mcp-check-unconfirmed`: the Agent holds the requested state but an old session does not.
    if (getScenario() === 'mcp-check-unconfirmed') store.mcp.unsynced.add(record.bot.id);
    const unsynced = store.mcp.unsynced.has(record.bot.id);
    return reply({ bot: record.bot, archived: false, confirmed: enabled === body.enabled && !unsynced, enabled, sessionSync: unsynced ? 'unconfirmed' : 'effective',
      pinnedObjects: { pinnedGroups: [], pinnedRoutines: [] } }, 200, revision);
  }),
  parameterRoute('get', '/api/bots/[^/?]+/model', ({ id, store, revision }) => {
    const record = findBot(store, id, true);
    if (isGroup(record)) reject('INVALID_INPUT');
    return reply({ model: store.botModels.get(id) ?? null }, 200, revision);
  }),
  parameterRoute('post', '/api/bots/[^/?]+/model', async ({ request, id, store, revision }) => {
    const body = await jsonBody(request, ['modelId']);
    requireCurrent(revision);
    const { modelId } = body;
    if (typeof modelId !== 'string' || !modelId || modelId.length > 256 || !modelId.isWellFormed()
      || modelId.trim() !== modelId || /\p{Cc}/u.test(modelId)) reject('INVALID_INPUT');
    const record = findBot(store, id, true);
    if (isGroup(record)) reject('INVALID_INPUT');
    if (getScenario() === 'model-update-conflict') reject('BOT_UPDATE_CONFLICT');
    const matches = store.models.filter(entry => entry.id === modelId && entry.is_enabled !== false);
    if (!matches.length || getScenario() === 'model-unavailable') reject('MODEL_UNAVAILABLE');
    const windows = matches.map(entry => contextWindows(entry)).find(tiers => tiers.length) ?? [];
    if (!windows.length) reject('CONTEXT_WINDOW_UNSUPPORTED');
    const target = { id: modelId, contextWindow: Math.max(...windows) };
    const current = store.botModels.get(id) ?? null;
    const noWrite = JSON.stringify(current) === JSON.stringify(target);
    const baseVersion = record.version ?? 1;
    record.modelObservation = { modelId, target, baseVersion, noWrite };
    if (!noWrite) {
      record.version = baseVersion + 1;
      store.botModels.set(id, target);
    }
    if (getScenario() === 'model-update-unknown') reject('UPDATE_OUTCOME_UNKNOWN');
    const live = oldestAvailable(store, id)[0] || null;
    const sessionSync = !live
      ? { status: 'no_session', sessionId: null }
      : getScenario() === 'model-session-sync-failed'
        ? { status: 'failed', sessionId: live.id }
        : { status: 'updated', sessionId: live.id };
    return reply({ model: target, sessionSync }, 200, revision, true);
  }),
  parameterRoute('post', '/api/bots/[^/?]+/model/check', async ({ request, id, store, revision }) => {
    const body = await jsonBody(request, ['modelId']);
    requireCurrent(revision);
    const { modelId } = body;
    if (typeof modelId !== 'string' || !modelId || modelId.length > 256 || !modelId.isWellFormed()
      || modelId.trim() !== modelId || /\p{Cc}/u.test(modelId)) reject('INVALID_INPUT');
    const record = findBot(store, id);
    if (isGroup(record)) reject('INVALID_INPUT');
    const archived = isArchived(record);
    const model = store.botModels.get(id) ?? null;
    const obs = record.modelObservation;
    const confirmed = !archived && obs?.modelId === modelId
      && JSON.stringify(model) === JSON.stringify(obs.target)
      && (obs.noWrite || (record.version ?? 1) > obs.baseVersion);
    return reply({ model, archived, confirmed }, 200, revision);
  }),
  parameterRoute('get', '/api/bots/[^/?]+/routines', ({ id, store, revision }) => {
    findBot(store, id, true);
    const items = (store.routines.get(id) ?? []).map(item => ({ ...item, upcomingRunsAt: [...item.upcomingRunsAt] }));
    return reply({ items, nextPage: null, cache: cache(store) }, 200, revision);
  }),
  parameterRoute('post', '/api/bots/[^/?]+/routines/[^/?]+/pause', async ({ request, url, id, store, revision }) => {
    await jsonBody(request, []);
    requireCurrent(revision);
    findBot(store, id, true);
    const routineId = decodeURIComponent(url.pathname.split('/')[5]);
    const list = store.routines.get(id) ?? [];
    const target = list.find(item => item.id === routineId);
    if (!target) reject('ROUTINE_NOT_FOUND');
    target.enabled = false;
    target.upcomingRunsAt = [];
    target.updatedAt = new Date().toISOString();
    if (getScenario() === 'routine-toggle-unknown') reject('UPDATE_OUTCOME_UNKNOWN');
    return reply({ routine: { ...target, upcomingRunsAt: [...target.upcomingRunsAt] } }, 200, revision, true);
  }),
  parameterRoute('post', '/api/bots/[^/?]+/routines/[^/?]+/resume', async ({ request, url, id, store, revision }) => {
    await jsonBody(request, []);
    requireCurrent(revision);
    findBot(store, id, true);
    const routineId = decodeURIComponent(url.pathname.split('/')[5]);
    const list = store.routines.get(id) ?? [];
    const target = list.find(item => item.id === routineId);
    if (!target) reject('ROUTINE_NOT_FOUND');
    target.enabled = true;
    target.upcomingRunsAt = ['2026-01-03T01:00:00.000Z'];
    target.updatedAt = new Date().toISOString();
    if (getScenario() === 'routine-toggle-unknown') reject('UPDATE_OUTCOME_UNKNOWN');
    return reply({ routine: { ...target, upcomingRunsAt: [...target.upcomingRunsAt] } }, 200, revision, true);
  }),
  parameterRoute('post', '/api/bots/[^/?]+/routines/[^/?]+/check', async ({ request, url, id, store, revision }) => {
    const body = await jsonBody(request, ['operation', 'content', 'cron', 'timezone', 'baselineUpdatedAt']);
    requireCurrent(revision);
    findBot(store, id, true);
    const routineId = decodeURIComponent(url.pathname.split('/')[5]);
    const list = store.routines.get(id) ?? [];
    const target = list.find(item => item.id === routineId);
    if (!target) return reply({ status: 'unknown', routine: null }, 200, revision);
    const confirmed = (body.operation === 'pause' && !target.enabled) || (body.operation === 'resume' && target.enabled);
    return reply({ status: confirmed ? 'confirmed' : 'unknown', routine: { ...target, upcomingRunsAt: [...target.upcomingRunsAt] } }, 200, revision);
  }),
];
