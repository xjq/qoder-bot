import { subscribeDesktop } from './desktop-transport.js';
import { AVATAR_COLORS, AVATAR_SHAPES } from './avatar.js';

const MAX_FRAME_SIZE = 1024 * 1024;
const failure = (message, code = 'CLOUD_ERROR', status = 502, retryable = true) => Object.assign(new Error(message), { code, status, retryable });

export function createSseParser(onFrame) {
  let buffer = '';
  let data = [];
  let event = '';
  let id = '';
  let size = 0;
  let beginning = true;
  const line = text => {
    if (text === '') {
      if (data.length) onFrame({ id, event: event || 'message', data: data.join('\n') });
      data = []; event = ''; id = ''; size = 0;
      return;
    }
    if (text.length > MAX_FRAME_SIZE) throw failure('事件流数据过大，请重新同步');
    if (text.startsWith(':')) return;
    const separator = text.indexOf(':');
    const field = separator < 0 ? text : text.slice(0, separator);
    let value = separator < 0 ? '' : text.slice(separator + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    size += text.length;
    if (size > MAX_FRAME_SIZE) throw failure('事件流数据过大，请重新同步');
    if (field === 'data') data.push(value);
    if (field === 'event') event = value;
    if (field === 'id' && !value.includes('\0')) id = value;
  };
  return {
    push(text) {
      if (beginning && text.length) { text = text.replace(/^\uFEFF/, ''); beginning = false; }
      buffer += text;
      let offset = 0;
      for (let index = 0; index < buffer.length; index++) {
        if (buffer[index] !== '\n' && buffer[index] !== '\r') continue;
        if (buffer[index] === '\r' && index === buffer.length - 1) break;
        line(buffer.slice(offset, index));
        if (buffer[index] === '\r' && buffer[index + 1] === '\n') index++;
        offset = index + 1;
      }
      buffer = buffer.slice(offset);
      if (size + buffer.length > MAX_FRAME_SIZE) throw failure('事件流数据过大，请重新同步');
    },
    finish() { buffer = ''; data = []; event = ''; id = ''; size = 0; },
  };
}

export function checkedEvent(value, sessionId) {
  if (!value || typeof value !== 'object' || value.sessionId !== sessionId || typeof value.type !== 'string') throw failure('事件流格式错误');
  const string = text => typeof text === 'string';
  switch (value.type) {
    case 'ready': case 'cursor': return value;
    case 'message.start':
      if (string(value.messageId) && value.messageId.length) return value;
      break;
    case 'message.delta':
      if (string(value.messageId) && value.messageId.length && string(value.text)) return value;
      break;
    case 'message.complete': {
      const message = value.message;
      const imagesOk = Array.isArray(message?.images) && message.images.every(image => image && typeof image === 'object'
        && (image.mediaType === null || ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(image.mediaType))
        && (image.sizeBytes === null || Number.isSafeInteger(image.sizeBytes))
        && (image.data === null || string(image.data)));
      // v17 speaker is authoritative attribution: null, or a strict whitelist shape. Absent
      // (legacy fixtures/cache rows) reads as null; a malformed speaker is never rendered.
      const speaker = message?.speaker;
      const speakerOk = speaker === undefined || speaker === null || (speaker && typeof speaker === 'object' && !Array.isArray(speaker)
        && (speaker.botId === null || string(speaker.botId)) && string(speaker.name)
        && typeof speaker.archived === 'boolean'
        && (speaker.avatar === null || (speaker.avatar && typeof speaker.avatar === 'object'
          && AVATAR_SHAPES.includes(speaker.avatar.shape) && AVATAR_COLORS.includes(speaker.avatar.color))));
      // v22 sender: the Bot that relayed a user turn, or null. Same strictness as speaker.
      const sender = message?.sender;
      const senderOk = sender === undefined || sender === null || (sender && typeof sender === 'object' && !Array.isArray(sender)
        && sender.kind === 'bot' && string(sender.botId) && sender.botId.length && string(sender.name)
        && typeof sender.archived === 'boolean'
        && (sender.avatar === null || (sender.avatar && typeof sender.avatar === 'object'
          && AVATAR_SHAPES.includes(sender.avatar.shape) && AVATAR_COLORS.includes(sender.avatar.color))));
      if (message && string(message.id) && message.id.length && message.sessionId === sessionId && ['user', 'assistant'].includes(message.role) && string(message.text) && (message.createdAt === null || string(message.createdAt)) && imagesOk && speakerOk && senderOk) return value;
      break;
    }
    case 'session.status':
      if (['idle', 'running', 'unavailable'].includes(value.status) && typeof value.archived === 'boolean') return value;
      break;
    case 'session.rotated':
      if (string(value.botId) && value.botId.length && string(value.newSessionId) && value.newSessionId.length
        && value.newSessionId !== sessionId) return value;
      break;
    case 'routine.result':
      if (string(value.eventId) && value.eventId.length && ['created', 'failed', 'unknown'].includes(value.status)) return value;
      break;
    case 'bot_message.result': {
      // v22: outcome of one cross-Bot message. `target` is null when the call was refused
      // before the target could be resolved; the ids are null when nothing was delivered (yet).
      const avatarOk = avatar => avatar === null || (avatar && typeof avatar === 'object' && !Array.isArray(avatar)
        && AVATAR_SHAPES.includes(avatar.shape) && AVATAR_COLORS.includes(avatar.color));
      const target = value.target;
      const targetOk = target === null || (target && typeof target === 'object' && !Array.isArray(target)
        && string(target.botId) && target.botId.length && string(target.name) && avatarOk(target.avatar));
      const error = value.error;
      if (string(value.eventId) && value.eventId.length && ['sent', 'failed', 'unknown'].includes(value.status) && targetOk
        && (value.targetSessionId === null || string(value.targetSessionId) && value.targetSessionId.length > 0)
        && (value.targetMessageId === null || string(value.targetMessageId) && value.targetMessageId.length > 0)
        && string(value.preview)
        && (error === null || (error && typeof error === 'object' && !Array.isArray(error)
          && string(error.code) && error.code.length && string(error.message) && typeof error.retryable === 'boolean'))) return value;
      break;
    }
    // v23 MCP activity: a sanitized per-call status. The server never sends tool input, result
    // payloads or raw error text; a frame carrying anything but this shape is rejected.
    case 'mcp.tool_use':
      if (string(value.eventId) && value.eventId.length && string(value.callId) && value.callId.length
        && ['running', 'pending_confirmation'].includes(value.status)
        && (value.serviceId === null || string(value.serviceId))
        && (value.serverName === null || string(value.serverName))
        && (value.toolName === null || string(value.toolName))) return value;
      break;
    case 'mcp.tool_result':
      if (string(value.eventId) && value.eventId.length && string(value.callId) && value.callId.length
        && ['completed', 'failed'].includes(value.status)
        && (value.errorCategory === null || ['auth_invalid', 'repo_forbidden', 'service_unavailable'].includes(value.errorCategory))) return value;
      break;
    case 'error':
      if (value.error && string(value.error.code) && string(value.error.message) && typeof value.error.retryable === 'boolean') return value;
      break;
    default: return { type: 'cursor', sessionId };
  }
  throw failure('事件流格式错误');
}

export async function subscribeSession(sessionId, { cursor, signal, revision, onEvent }) {
  if (globalThis.qoderbot !== undefined) {
    return subscribeDesktop(sessionId, { cursor, signal, revision, onEvent: frame => {
      const event = checkedEvent(frame.event, sessionId);
      const frameId = ['message.start', 'message.delta', 'ready', 'error', 'session.rotated'].includes(event.type) ? '' : (frame.frameId ?? '');
      if (event.type === 'message.complete' && frameId !== event.message.id) throw failure('消息事件ID不匹配');
      onEvent({ event, frameId });
    } }).catch(error => {
      if (error?.name === 'AbortError') throw error;
      throw failure('桌面事件流连接失败，请重新核对连接', error?.code ?? 'CLOUD_ERROR', error?.status ?? 502, error?.retryable === true);
    });
  }
  const headers = new Headers({ Accept: 'text/event-stream' });
  if (cursor) headers.set('Last-Event-ID', cursor);
  if (revision) headers.set('X-QoderBot-Revision', revision);
  const response = await fetch(new URL(`/api/sessions/${encodeURIComponent(sessionId)}/stream`, globalThis.location?.origin || 'http://localhost'), { headers, signal, redirect: 'error', cache: 'no-store', credentials: 'same-origin' });
  if (!response.ok) {
    let error;
    try { error = (await response.json()).error; } catch { /* Only the local error envelope is shown. */ }
    throw failure(error?.message || '事件流连接失败，请检查后端服务', error?.code || 'CLOUD_ERROR', response.status, error?.retryable ?? response.status >= 500);
  }
  if (!response.headers.get('Content-Type')?.startsWith('text/event-stream') || !response.body) throw failure('后端未返回事件流，请检查 /api 代理');
  const returnedRevision = response.headers.get('X-QoderBot-Revision');
  if (returnedRevision && revision && returnedRevision !== revision) throw failure('连接配置已改变，请重新同步', 'CONFIG_CHANGED', 409, false);
  const reader = response.body.getReader();
  let cancelled = signal?.aborted === true;
  const abort = () => { cancelled = true; void reader.cancel().catch(() => {}); };
  signal?.addEventListener('abort', abort, { once: true });
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const parser = createSseParser(frame => {
    if (cancelled || frame.event !== 'qoderbot') return;
    let value;
    try { value = JSON.parse(frame.data); } catch { throw failure('事件流JSON损坏，请重新同步'); }
    const event = checkedEvent(value, sessionId);
    const frameId = ['message.start', 'message.delta', 'ready', 'error', 'session.rotated'].includes(event.type) ? '' : frame.id;
    if (event.type === 'message.complete' && frameId !== event.message.id) throw failure('消息事件ID不匹配');
    onEvent({ event, frameId });
  });
  try {
    if (cancelled) abort();
    while (!cancelled) {
      const { done, value } = await reader.read();
      if (done) break;
      parser.push(decoder.decode(value, { stream: true }));
    }
    if (!cancelled) parser.push(decoder.decode());
    parser.finish();
  } finally {
    signal?.removeEventListener('abort', abort);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
