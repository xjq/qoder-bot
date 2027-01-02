import { AppError, asAppError, errorEnvelope } from '../../server/errors.mjs';
import { IMAGE_MAX, FILE_MAX, TOTAL_MAX } from '../../server/attachments.mjs';
import { SHAPES, COLORS, VAULT_IDS_MAX, validateModelId } from '../../server/bot-format.mjs';

const BUSINESS = Object.freeze({
  // listModels (#122): read-only pass-through of the QCA model catalog; takes no input field.
  listModels: [],
  // Issue #127: single-chat Bot model read, switch and read-only confirmation for the properties panel.
  getBotModel: ['botId'], updateBotModel: ['botId', 'modelId'], checkBotModel: ['botId', 'modelId'],
  getConfig: [], configure: ['pat'], disconnect: [], listBots: ['page'],
  createBot: ['name', 'system', 'avatar', 'operationId', 'modelId'], getBot: ['botId'],
  createGroupBot: ['name', 'avatar', 'operationId', 'members'],
  getGroupMembers: ['botId'], updateGroupMembers: ['botId', 'members'], checkGroupMembers: ['botId', 'members'],
  renameBot: ['botId', 'name'], checkBotName: ['botId', 'name'],
  moveBot: ['botId', 'group'], checkBotGroup: ['botId', 'group'], archiveBot: ['botId'],
  findSession: ['botId'], startSession: ['botId'], getSession: ['sessionId'],
  getHistory: ['sessionId', 'page'], getTimeline: ['botId', 'page'], sendMessage: ['sessionId', 'text', 'mentions'],
  cancelSession: ['sessionId'], ensureEnvironment: [],
  listRoutines: ['botId', 'page'], getRoutine: ['botId', 'routineId'],
  updateRoutine: ['botId', 'routineId', 'content', 'cron', 'timezone'],
  pauseRoutine: ['botId', 'routineId'], resumeRoutine: ['botId', 'routineId'], archiveRoutine: ['botId', 'routineId'],
  checkRoutine: ['botId', 'routineId', 'operation', 'content', 'cron', 'timezone', 'baselineUpdatedAt'],
  checkRoutineCreate: ['botId', 'operationId', 'name'],
  checkSkillCreate: ['botId', 'operationId', 'name'],
  listVaults: ['page'], listVaultAuthEntries: ['vaultId', 'page'],
  updateBotVaults: ['botId', 'vaultIds'], checkBotVaults: ['botId', 'vaultIds'],
  getUpdateState: [], checkForUpdates: [], installUpdate: [],
});
const CONFIG = new Set(['getConfig', 'configure', 'disconnect']);
// Desktop-only main-process capability: dispatched to the updates adapter, never to the shared
// runtime, and deliberately independent from the PAT configuration revision (D204 design).
const UPDATE = new Set(['getUpdateState', 'checkForUpdates', 'installUpdate']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FRAME_LIMIT = 1024 * 1024;
const CHUNK_MAX = FRAME_LIMIT;
const STAGING_MAX = 32;
const STAGING_TIMEOUT = 120000;
const ACK_TIMEOUT = 30000;
const PRIVATE_KEYS = /^(?:pat|authorization|token|accessToken|refreshToken|fingerprint|credentials?|headers|raw|rawResponse|description|sql|databasePath|userData|__proto__|constructor|prototype)$/i;

function invalid() { throw new AppError('INVALID_INPUT'); }
function object(value, fields) {
  if (value === null || typeof value !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) invalid();
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || !fields.includes(key) || !Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), 'value')) invalid();
  }
  return value;
}
function uuid(value) { if (typeof value !== 'string' || !UUID.test(value)) invalid(); }
function revision(value) { if (typeof value !== 'string' || !value || value.length > 256 || /[\s\x00-\x1f\x7f]/u.test(value)) invalid(); }
function id(value) {
  if (typeof value !== 'string' || !value || value.length > 16000 || value === '.' || value === '..' || /[\s/\\?#\x00-\x1f\x7f]/u.test(value)) invalid();
}
function text(value) { if (typeof value !== 'string') invalid(); }
function cursor(value) {
  if (value !== undefined && value !== null && (typeof value !== 'string' || !value || value.length > 16000 || /[\x00-\x1f\x7f]/u.test(value))) invalid();
}
function size(value, limit) {
  if (Buffer.byteLength(JSON.stringify(value), 'utf8') > limit) invalid();
}
function inputFor(method, input) {
  object(input, BUSINESS[method]);
  for (const key of BUSINESS[method]) {
    const value = input[key];
    if (['botId', 'sessionId', 'routineId', 'vaultId'].includes(key)) id(value);
    else if (['pat', 'name', 'system', 'text', 'content', 'cron', 'timezone', 'operation', 'baselineUpdatedAt'].includes(key)) {
      if (value !== undefined) text(value);
    } else if (key === 'operationId') { if (method === 'checkRoutineCreate' || method === 'checkSkillCreate') { if (value !== undefined) text(value); } else uuid(value); }
    else if (key === 'page') cursor(value);
    else if (key === 'modelId') {
      // #122: optional for createBot; when present it must satisfy the shared rule source. Omitted
      // keeps the default model, and the catalog tier is chosen by the shared core, never here.
      if (method === 'createBot') { if (value !== undefined) validateModelId(value); }
      // #127: updateBotModel / checkBotModel always name the model they write or confirm.
      else validateModelId(value);
    }
    else if (key === 'avatar') {
      // #134: a group has no avatar of its own, so createGroupBot may omit it. An avatar that
      // is sent is still checked as a {shape, color} object (the shared core checks its values
      // against the catalog), and createBot still requires one.
      if (method === 'createGroupBot' && value === undefined) continue;
      object(value, ['shape', 'color']); text(value.shape); text(value.color);
    }
    else if (key === 'members') {
      if (!Array.isArray(value) || value.length < 1 || value.length > 10) invalid();
      for (const entry of value) id(entry);
    }
    else if (key === 'mentions') {
      if (value !== undefined) {
        if (!Array.isArray(value) || value.length > 10) invalid();
        for (const entry of value) id(entry);
      }
    }
    else if (key === 'vaultIds') {
      // C028: declarative full binding list; duplicates and over-limit are rejected here
      // exactly as in the shared core, never silently deduped at the bridge.
      if (!Array.isArray(value) || value.length > VAULT_IDS_MAX) invalid();
      const seen = new Set();
      for (const entry of value) { id(entry); if (seen.has(entry)) invalid(); seen.add(entry); }
    }
    else if (key === 'group' && value !== null) { object(value, ['id', 'name']); uuid(value.id); text(value.name); }
  }
}
function failure(error) {
  const safe = asAppError(error);
  return { ok: false, status: safe.status, ...errorEnvelope(safe) };
}

// Clone only JSON data. Reject private/raw capabilities instead of serializing them.
function publicData(value, secret, depth = 0) {
  if (depth > 32) throw new AppError('CLOUD_ERROR');
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    if (secret && value.includes(secret)) throw new AppError('CLOUD_ERROR');
    return value;
  }
  if (Array.isArray(value)) return value.map(item => publicData(item, secret, depth + 1));
  if (value === null || typeof value !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new AppError('CLOUD_ERROR');
  const keys = Reflect.ownKeys(value);
  if (keys.includes('code') && keys.includes('message') && keys.every(key => ['code', 'message', 'retryable'].includes(key))) {
    object(value, ['code', 'message', 'retryable']);
    return errorEnvelope(new AppError(value.code, { retryable: value.retryable })).error;
  }
  const result = {};
  for (const key of keys) {
    if (typeof key !== 'string' || PRIVATE_KEYS.test(key)) throw new AppError('CLOUD_ERROR');
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!Object.hasOwn(descriptor, 'value')) throw new AppError('CLOUD_ERROR');
    if (descriptor.value !== undefined) result[key] = publicData(descriptor.value, secret, depth + 1);
  }
  return result;
}
function response(result, secret) {
  if (!result || typeof result !== 'object') throw new AppError('CLOUD_ERROR');
  revision(result.revision);
  const safe = { ok: true, data: publicData(result.data, secret), revision: result.revision };
  if (result.cacheWarning === true) safe.cacheWarning = 'CACHE_ERROR';
  size(safe, 16 * FRAME_LIMIT);
  return safe;
}
function normalizedFrame(value, sessionId) {
  object(value, ['event', 'frameId']);
  const event = value.event;
  const fields = {
    ready: ['type', 'sessionId'], cursor: ['type', 'sessionId'],
    'message.start': ['type', 'sessionId', 'messageId'],
    'message.delta': ['type', 'sessionId', 'messageId', 'text'],
    'message.complete': ['type', 'sessionId', 'message'],
    'session.status': ['type', 'sessionId', 'status', 'archived'],
    'session.rotated': ['type', 'sessionId', 'botId', 'newSessionId'],
    'routine.result': ['type', 'sessionId', 'eventId', 'status', 'routine', 'error'],
    'skill.result': ['type', 'sessionId', 'eventId', 'status', 'skill', 'error'],
    // Issue #148 (v22): the cross-Bot relay result. Carried and validated so a relay never
    // breaks the desktop stream; no desktop UI is added for it in this issue.
    'bot_message.result': ['type', 'sessionId', 'eventId', 'status', 'target', 'targetSessionId', 'targetMessageId', 'preview', 'error'],
    // Issue #149 (v23): sanitized MCP call status (the same account's sessions may be used from Web).
    'mcp.tool_use': ['type', 'sessionId', 'eventId', 'callId', 'serviceId', 'serverName', 'toolName', 'status', 'createdAt'],
    'mcp.tool_result': ['type', 'sessionId', 'eventId', 'callId', 'serviceId', 'status', 'errorCategory', 'createdAt'],
    error: ['type', 'sessionId', 'error'],
  };
  if (!event || !Object.hasOwn(fields, event.type)) invalid();
  object(event, fields[event.type]);
  if (event.sessionId !== sessionId) invalid();
  cursor(value.frameId);
  if (event.type === 'message.start' || event.type === 'message.delta') { text(event.messageId); cursor(event.messageId); }
  if (event.type === 'message.delta') text(event.text);
  if (event.type === 'message.complete') {
    const message = object(event.message, ['id', 'sessionId', 'role', 'text', 'images', 'createdAt', 'speaker', 'sender']);
    text(message.id); cursor(message.id);
    if (message.sessionId !== sessionId || !['user', 'assistant'].includes(message.role)) invalid();
    text(message.text);
    if (!Array.isArray(message.images)) invalid();
    for (const image of message.images) {
      object(image, ['mediaType', 'sizeBytes', 'data']);
      if (image.mediaType !== null && !['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(image.mediaType)) invalid();
      if (image.sizeBytes !== null && !Number.isSafeInteger(image.sizeBytes)) invalid();
      if (image.data !== null) text(image.data);
    }
    if (message.createdAt !== null) text(message.createdAt);
    // Issue #148: optional, nullable relay sender; absent (older runtime) reads as none.
    // Strict whitelist, invalid → reject the frame.
    if (message.sender !== undefined && message.sender !== null) {
      const sender = object(message.sender, ['kind', 'botId', 'name', 'avatar', 'archived']);
      if (sender.kind !== 'bot') invalid();
      id(sender.botId);
      text(sender.name);
      if (typeof sender.archived !== 'boolean') invalid();
      if (sender.avatar !== null) {
        object(sender.avatar, ['shape', 'color']);
        if (!SHAPES.includes(sender.avatar.shape) || !COLORS.includes(sender.avatar.color)) invalid();
      }
    }
    // C023: nullable authoritative speaker; strict whitelist, invalid → reject the frame.
    if (message.speaker !== null) {
      const speaker = object(message.speaker, ['botId', 'name', 'avatar', 'archived']);
      if (speaker.botId !== null) { text(speaker.botId); id(speaker.botId); }
      text(speaker.name);
      if (typeof speaker.archived !== 'boolean') invalid();
      if (speaker.avatar !== null) {
        object(speaker.avatar, ['shape', 'color']);
        if (!SHAPES.includes(speaker.avatar.shape) || !COLORS.includes(speaker.avatar.color)) invalid();
      }
    }
  }
  // v22 MCP frames carry only a fixed status vocabulary: no tool input, payload or error text.
  if (event.type === 'mcp.tool_use') {
    text(event.eventId); cursor(event.eventId); text(event.callId); cursor(event.callId);
    if (!['running', 'pending_confirmation'].includes(event.status)
      || event.serviceId !== null && (typeof event.serviceId !== 'string' || !event.serviceId)
      || event.serverName !== null && (typeof event.serverName !== 'string' || !event.serverName)
      || event.toolName !== null && (typeof event.toolName !== 'string' || !event.toolName)) invalid();
    if (event.createdAt !== null) text(event.createdAt);
  }
  if (event.type === 'mcp.tool_result') {
    text(event.eventId); cursor(event.eventId); text(event.callId); cursor(event.callId);
    if (!['completed', 'failed'].includes(event.status) || event.serviceId !== null
      || event.errorCategory !== null && !['auth_invalid', 'repo_forbidden', 'service_unavailable'].includes(event.errorCategory)) invalid();
    if (event.createdAt !== null) text(event.createdAt);
  }
  if (event.type === 'session.status' && (!['idle', 'running', 'canceling', 'unavailable'].includes(event.status) || typeof event.archived !== 'boolean')) invalid();
  if (event.type === 'session.rotated') {
    text(event.botId); id(event.botId);
    text(event.newSessionId); cursor(event.newSessionId);
    if (event.newSessionId === sessionId) invalid();
  }
  if (event.type === 'routine.result') {
    text(event.eventId); cursor(event.eventId);
    if (!['created', 'failed', 'unknown'].includes(event.status)) invalid();
    if (event.routine !== null) {
      const routine = object(event.routine, ['id', 'name', 'content', 'cron', 'timezone', 'enabled', 'updatedAt', 'upcomingRunsAt']);
      for (const key of ['id', 'name', 'content', 'cron', 'timezone']) text(routine[key]);
      id(routine.id);
      if (typeof routine.enabled !== 'boolean') invalid();
      if (routine.updatedAt !== null) text(routine.updatedAt);
      if (!Array.isArray(routine.upcomingRunsAt) || routine.upcomingRunsAt.some(value => typeof value !== 'string')) invalid();
    }
    if (event.error !== null) {
      const error = object(event.error, ['code', 'message', 'retryable']);
      text(error.code); text(error.message);
      if (typeof error.retryable !== 'boolean') invalid();
    }
  }
  if (event.type === 'bot_message.result') {
    text(event.eventId); cursor(event.eventId);
    if (!['sent', 'failed', 'unknown'].includes(event.status)) invalid();
    // The target is unknown when the call was refused before it could be resolved.
    if (event.target !== null) {
      const target = object(event.target, ['botId', 'name', 'avatar']);
      id(target.botId);
      text(target.name);
      if (target.avatar !== null) {
        object(target.avatar, ['shape', 'color']);
        if (!SHAPES.includes(target.avatar.shape) || !COLORS.includes(target.avatar.color)) invalid();
      }
    }
    cursor(event.targetSessionId);
    cursor(event.targetMessageId);
    text(event.preview);
    if (event.error !== null) {
      const error = object(event.error, ['code', 'message', 'retryable']);
      text(error.code); text(error.message);
      if (typeof error.retryable !== 'boolean') invalid();
    }
  }
  if (event.type === 'skill.result') {
    text(event.eventId); cursor(event.eventId);
    if (!['created', 'created_unbound', 'failed', 'unknown'].includes(event.status)) invalid();
    if (event.skill !== null) {
      const skill = object(event.skill, ['id', 'name']);
      text(skill.id); id(skill.id); text(skill.name);
    }
    if (event.error !== null) {
      const error = object(event.error, ['code', 'message', 'retryable']);
      text(error.code); text(error.message);
      if (typeof error.retryable !== 'boolean') invalid();
    }
  }
  let frame = { event, frameId: value.frameId ?? null };
  if (event.type === 'error') {
    const error = object(event.error, ['code', 'message', 'retryable']);
    frame = { event: { type: 'error', sessionId, ...errorEnvelope(new AppError(error.code, { retryable: error.retryable })) }, frameId: value.frameId ?? null };
  }
  frame = publicData(frame);
  size(frame, FRAME_LIMIT);
  return frame;
}

function localWait(promise, signal) {
  if (signal.aborted) return Promise.reject(new AppError('CONFIG_CHANGED'));
  let cancel;
  const aborted = new Promise((_resolve, reject) => {
    cancel = () => reject(new AppError('CONFIG_CHANGED'));
    signal.addEventListener('abort', cancel, { once: true });
  });
  return Promise.race([promise, aborted]).finally(() => signal.removeEventListener('abort', cancel));
}

export function installBusinessIpc({ ipcMain, runtime, updates, getWindow, origin, stagingTimeout = STAGING_TIMEOUT }) {
  const parsed = new URL(origin);
  if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1' || !parsed.port || parsed.origin !== origin) throw new AppError('FORBIDDEN_ORIGIN');
  const requests = new Map();
  const subscriptions = new Map();
  const staging = new Map();
  const requestIds = new Set();
  const subscriptionIds = new Set();
  const channels = [];
  let owner;
  let closed = false;
  let currentRevision;
  let stagedBytes = 0;

  function dropStaging(requestId) {
    const entry = staging.get(requestId);
    if (!entry) return;
    clearTimeout(entry.timer);
    stagedBytes -= entry.total;
    staging.delete(requestId);
  }
  function takeStaging(candidate, requestId, input) {
    const entry = staging.get(requestId);
    if (!entry) return input;
    if (entry.owner !== candidate) invalid();
    dropStaging(requestId);
    const images = [], files = [];
    for (const [, part] of [...entry.parts.entries()].sort((a, b) => a[0] - b[0])) {
      const buffer = Buffer.concat(part.chunks);
      if (part.kind === 'image') images.push({ buffer, filename: part.name });
      else files.push({ buffer, filename: part.name, mimeType: part.mimeType });
    }
    return { ...input, images, files };
  }

  function usable(candidate) {
    try {
      return !closed && candidate?.active && getWindow() === candidate.window
        && !candidate.window.isDestroyed() && !candidate.wc.isDestroyed()
        && candidate.frame === candidate.wc.mainFrame && new URL(candidate.frame.url).origin === origin;
    } catch { return false; }
  }
  function endStream(stream, result, notify = true) {
    if (stream.ended) return;
    stream.ended = true;
    subscriptions.delete(stream.id);
    if (stream.ack) { clearTimeout(stream.ack.timer); stream.ack.reject(new AppError('CONFIG_CHANGED')); stream.ack = null; }
    stream.controller.abort();
    if (notify && usable(stream.owner)) {
      try { stream.owner.wc.send('qoderbot:stream', { kind: 'end', subscriptionId: stream.id, revision: stream.revision, sessionId: stream.sessionId, result }); } catch { /* No raw Electron error escapes. */ }
    }
  }
  function disposeOwner(candidate) {
    if (!candidate?.active) return;
    candidate.active = false;
    for (const request of requests.values()) if (request.owner === candidate) request.controller.abort();
    for (const [requestId, entry] of staging) if (entry.owner === candidate) dropStaging(requestId);
    for (const stream of subscriptions.values()) if (stream.owner === candidate) endStream(stream, failure(new AppError('CONFIG_CHANGED')), false);
    for (const [emitter, event, listener] of candidate.listeners) emitter.removeListener(event, listener);
    candidate.listeners.length = 0;
    if (owner === candidate) owner = undefined;
  }
  function bind(window) {
    if (owner?.window === window && owner.active) return owner;
    disposeOwner(owner);
    const candidate = { window, wc: window.webContents, frame: window.webContents.mainFrame, active: true, listeners: [] };
    const listen = (emitter, event, listener) => { emitter.on(event, listener); candidate.listeners.push([emitter, event, listener]); };
    const gone = () => disposeOwner(candidate);
    listen(window, 'closed', gone);
    for (const event of ['destroyed', 'render-process-gone', 'will-navigate']) listen(candidate.wc, event, gone);
    for (const event of ['will-frame-navigate', 'did-start-navigation']) {
      listen(candidate.wc, event, details => { if (details?.isMainFrame !== false) gone(); });
    }
    owner = candidate;
    return candidate;
  }
  function source(event) {
    const window = getWindow();
    let matchesOrigin = false;
    try { matchesOrigin = new URL(event?.senderFrame?.url).origin === origin; } catch { /* Invalid URLs are forbidden too. */ }
    if (closed || !window || window.isDestroyed() || window.webContents.isDestroyed()
      || event?.sender !== window.webContents || event?.senderFrame !== window.webContents.mainFrame
      || !matchesOrigin) throw new AppError('FORBIDDEN_ORIGIN');
    const candidate = bind(window);
    if (!usable(candidate)) throw new AppError('FORBIDDEN_ORIGIN');
    return candidate;
  }
  function checkRevision(value) {
    revision(value);
    if (currentRevision !== undefined && value !== currentRevision) throw new AppError('CONFIG_CHANGED');
  }
  function reserve(set, value) {
    uuid(value);
    if (set.has(value) || requests.has(value) || subscriptions.has(value)) invalid();
    set.add(value);
    if (set.size > 8192) {
      for (const previous of set) {
        if (previous !== value && !requests.has(previous) && !subscriptions.has(previous)) {
          set.delete(previous);
          break;
        }
      }
    }
  }
  function updateRevision(value, except, method) {
    const previous = currentRevision;
    currentRevision = value;
    if (previous === value) return;
    for (const request of requests.values()) {
      if (request !== except && !UPDATE.has(request.method) && request.revision !== value && !(method === 'getConfig' && CONFIG.has(request.method))) request.controller.abort();
    }
    for (const [requestId, entry] of staging) if (entry.revision !== value) dropStaging(requestId);
    for (const stream of subscriptions.values()) if (stream.revision !== value) endStream(stream, failure(new AppError('CONFIG_CHANGED')));
  }
  function register(method, handler) {
    const channel = `qoderbot:${method}`;
    ipcMain.handle(channel, async (event, payload, ...extra) => {
      try {
        const candidate = source(event);
        if (extra.length) invalid();
        return await handler(candidate, payload);
      } catch (error) { return failure(error); }
    });
    channels.push(channel);
  }
  function streamFor(candidate, subscriptionId) {
    uuid(subscriptionId);
    const stream = subscriptions.get(subscriptionId);
    if (!stream || stream.owner !== candidate || stream.ended) invalid();
    return stream;
  }
  function streamSend(stream, payload) {
    if (stream.ended || !usable(stream.owner)) throw new AppError('CONFIG_CHANGED');
    checkRevision(stream.revision);
    const envelope = { ...payload, subscriptionId: stream.id, revision: stream.revision, sessionId: stream.sessionId };
    size(envelope, FRAME_LIMIT);
    stream.owner.wc.send('qoderbot:stream', envelope);
  }
  function frameEvent(stream, value) {
    try {
      if (stream.ended || stream.controller.signal.aborted) throw new AppError('CONFIG_CHANGED');
      const frame = normalizedFrame(value, stream.sessionId);
      if (stream.queued >= 8) invalid();
      stream.queued++;
      const delivered = stream.tail.then(() => {
        if (stream.ended) throw new AppError('CONFIG_CHANGED');
        return new Promise((resolve, reject) => {
          const sequence = ++stream.sequence;
          const timer = setTimeout(() => endStream(stream, failure(new AppError('CLOUD_TIMEOUT'))), ACK_TIMEOUT);
          stream.ack = { sequence, timer, resolve, reject };
          try { streamSend(stream, { kind: 'frame', sequence, frame }); } catch (error) { endStream(stream, failure(error)); }
        });
      }).finally(() => { stream.queued--; });
      // Observe failures even if a runtime forgets to await its callback.
      stream.tail = delivered.catch(error => { endStream(stream, failure(error)); });
      return delivered;
    } catch (error) {
      endStream(stream, failure(error));
      const rejected = Promise.reject(asAppError(error));
      rejected.catch(() => {});
      return rejected;
    }
  }

  try {
    for (const method of Object.keys(BUSINESS)) register(method, async (candidate, payload) => {
      object(payload, ['requestId', 'revision', 'input']);
      uuid(payload.requestId);
      if (payload.revision !== undefined) revision(payload.revision);
      inputFor(method, payload.input);
      size(payload, CONFIG.has(method) ? 32 * 1024 : 96 * 1024);
      if (!CONFIG.has(method) && !UPDATE.has(method)) checkRevision(payload.revision);
      if (requests.size >= 32) invalid();
      reserve(requestIds, payload.requestId);
      const request = { owner: candidate, method, controller: new AbortController(), revision: payload.revision };
      requests.set(payload.requestId, request);
      try {
        const input = method === 'sendMessage' ? takeStaging(candidate, payload.requestId, payload.input) : payload.input;
        const result = await localWait(Promise.resolve().then(() => {
          if (UPDATE.has(method)) {
            if (!updates) throw new AppError('INVALID_INPUT');
            return updates.execute(method, input);
          }
          return runtime.execute(method, input, { revision: payload.revision, signal: request.controller.signal });
        }), request.controller.signal);
        if (!usable(candidate) || request.controller.signal.aborted) throw new AppError('CONFIG_CHANGED');
        if (UPDATE.has(method)) {
          const safe = { ok: true, data: publicData(result) };
          size(safe, FRAME_LIMIT);
          return safe;
        }
        const safe = response(result, method === 'configure' ? payload.input.pat.trim() : undefined);
        if (CONFIG.has(method)) updateRevision(safe.revision, request, method);
        else if (safe.revision !== request.revision || (currentRevision !== undefined && safe.revision !== currentRevision)) throw new AppError('CONFIG_CHANGED');
        return safe;
      } finally { requests.delete(payload.requestId); }
    });
    register('abort', (candidate, payload) => {
      object(payload, ['requestId']); uuid(payload.requestId); size(payload, 1024);
      const request = requests.get(payload.requestId);
      const staged = staging.get(payload.requestId);
      if ((!request && !staged) || (request && request.owner !== candidate) || (staged && staged.owner !== candidate)) invalid();
      request?.controller.abort();
      dropStaging(payload.requestId);
      return { ok: true, data: { requestId: payload.requestId } };
    });
    register('stageAttachment', (candidate, payload) => {
      object(payload, ['requestId', 'revision', 'input']);
      uuid(payload.requestId); revision(payload.revision); checkRevision(payload.revision);
      if (requestIds.has(payload.requestId) || requests.has(payload.requestId)) invalid();
      const input = object(payload.input, ['kind', 'attachmentIndex', 'chunkIndex', 'name', 'mimeType', 'bytes']);
      if (!['image', 'file'].includes(input.kind)) invalid();
      if (!Number.isSafeInteger(input.attachmentIndex) || input.attachmentIndex < 0 || input.attachmentIndex > 8) invalid();
      if (!Number.isSafeInteger(input.chunkIndex) || input.chunkIndex < 0) invalid();
      text(input.name); if (!input.name || input.name.length > 255) invalid();
      text(input.mimeType); if (input.mimeType.length > 255) invalid();
      if (!(input.bytes instanceof Uint8Array) || input.bytes.byteLength > CHUNK_MAX) invalid();
      let entry = staging.get(payload.requestId);
      if (!entry) {
        if (staging.size >= STAGING_MAX) invalid();
        entry = { owner: candidate, revision: payload.revision, parts: new Map(), total: 0, timer: null };
        entry.timer = setTimeout(() => dropStaging(payload.requestId), stagingTimeout);
        staging.set(payload.requestId, entry);
      }
      if (entry.owner !== candidate || entry.revision !== payload.revision) invalid();
      let part = entry.parts.get(input.attachmentIndex);
      if (!part) {
        if (entry.parts.size >= 9) invalid();
        part = { kind: input.kind, name: input.name, mimeType: input.mimeType, chunks: [], size: 0 };
        entry.parts.set(input.attachmentIndex, part);
      }
      if (part.kind !== input.kind || part.name !== input.name || part.mimeType !== input.mimeType) invalid();
      if (input.chunkIndex !== part.chunks.length) invalid();
      if (part.size + input.bytes.byteLength > (input.kind === 'image' ? IMAGE_MAX : FILE_MAX)
        || entry.total + input.bytes.byteLength > TOTAL_MAX
        || stagedBytes + input.bytes.byteLength > TOTAL_MAX) throw new AppError('FILE_TOO_LARGE');
      part.chunks.push(Buffer.from(input.bytes));
      part.size += input.bytes.byteLength;
      entry.total += input.bytes.byteLength;
      stagedBytes += input.bytes.byteLength;
      return { ok: true, data: { requestId: payload.requestId, attachmentIndex: input.attachmentIndex, chunkIndex: input.chunkIndex } };
    });
    register('subscribe', (candidate, payload) => {
      object(payload, ['subscriptionId', 'revision', 'input']);
      uuid(payload.subscriptionId); checkRevision(payload.revision);
      const input = object(payload.input, ['sessionId', 'cursor']); id(input.sessionId); cursor(input.cursor);
      size(payload, 96 * 1024);
      if (subscriptions.size >= 4) invalid();
      reserve(subscriptionIds, payload.subscriptionId);
      const stream = { id: payload.subscriptionId, owner: candidate, revision: payload.revision, sessionId: input.sessionId, controller: new AbortController(), sequence: 0, queued: 0, tail: Promise.resolve(), ack: null, ended: false };
      subscriptions.set(stream.id, stream);
      // Owner is visible to synchronous callbacks before starting the runtime.
      void Promise.resolve().then(() => {
        if (stream.ended) throw new AppError('CONFIG_CHANGED');
        return runtime.subscribe(stream.sessionId, {
          cursor: input.cursor, revision: stream.revision, signal: stream.controller.signal,
          onEvent: value => frameEvent(stream, value),
          onHeartbeat: () => {
            if (stream.ended) return;
            try { streamSend(stream, { kind: 'heartbeat' }); } catch (error) { endStream(stream, failure(error)); }
          },
        });
      }).then(async () => { await stream.tail; endStream(stream, { ok: true }); }, error => { endStream(stream, failure(error)); }).catch(error => { endStream(stream, failure(error)); });
      return { ok: true, data: { subscriptionId: stream.id } };
    });
    register('unsubscribe', (candidate, payload) => {
      object(payload, ['subscriptionId']); size(payload, 1024);
      endStream(streamFor(candidate, payload.subscriptionId), { ok: true });
      return { ok: true, data: { subscriptionId: payload.subscriptionId } };
    });
    register('acknowledge', (candidate, payload) => {
      object(payload, ['subscriptionId', 'sequence']); size(payload, 1024);
      const stream = streamFor(candidate, payload.subscriptionId);
      if (!Number.isSafeInteger(payload.sequence) || !stream.ack || payload.sequence !== stream.ack.sequence) invalid();
      clearTimeout(stream.ack.timer);
      const ack = stream.ack; stream.ack = null; ack.resolve();
      return { ok: true, data: { subscriptionId: stream.id, sequence: payload.sequence } };
    });
    const initial = getWindow();
    if (initial && !initial.isDestroyed() && !initial.webContents.isDestroyed()) bind(initial);
  } catch (error) {
    disposeOwner(owner);
    for (const channel of channels) ipcMain.removeHandler(channel);
    throw asAppError(error);
  }
  return {
    close() {
      if (closed) return;
      closed = true;
      disposeOwner(owner);
      for (const request of requests.values()) request.controller.abort();
      for (const stream of subscriptions.values()) endStream(stream, failure(new AppError('CONFIG_CHANGED')), false);
      for (const requestId of [...staging.keys()]) dropStaging(requestId);
      for (const channel of channels) ipcMain.removeHandler(channel);
      requests.clear(); subscriptions.clear(); requestIds.clear(); subscriptionIds.clear();
    },
  };
}
