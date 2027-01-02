import { requestDesktop } from './desktop-transport.js';

const messages = {
  INVALID_INPUT: '请求参数无效',
  PAT_REQUIRED: '请先配置 PAT',
  PAT_INVALID: 'PAT 无效，请核对配置',
  FORBIDDEN_ORIGIN: '请求来源不允许',
  CLOUD_FORBIDDEN: '云端拒绝访问',
  BOT_NOT_FOUND: 'Bot 不存在',
  SESSION_NOT_FOUND: '会话不存在',
  ROUTINE_NOT_FOUND: '定时任务不存在',
  DEFAULT_ENVIRONMENT_UNAVAILABLE: '默认环境不可用',
  SESSION_UNAVAILABLE: '会话不可用',
  SESSION_BUSY: '会话正在运行，请稍后再试',
  BOT_BUSY: 'Bot 正在运行或取消中，不能归档',
  CONFIG_CHANGED: '配置已变化，请重新核对配置',
  MODEL_UNAVAILABLE: '所选模型不可用',
  CONTEXT_WINDOW_UNSUPPORTED: '所选模型不支持所需的上下文窗口',
  BOT_ARCHIVED: 'Bot 已归档',
  FILE_TOOLS_UNAVAILABLE: '该 Bot 不支持文件读取',
  FILE_TOO_LARGE: '附件超过大小限制',
  FILE_TYPE_UNSUPPORTED: '不支持的附件类型',
  BOT_UPDATE_CONFLICT: 'Bot 已被其他客户端更新，请核对 Bot 信息',
  BOT_DESCRIPTION_INVALID: 'Bot 描述无法安全合并，请先核对云端描述',
  GROUP_MEMBER_INVALID: '群成员无效：须为当前账号下存在且未归档的普通 Bot，1–10 个且不重复、不能嵌套群聊',
  GROUP_NO_MEMBER_REPLY: '本轮没有群成员发言，请确认 @ 的成员在当前会话名录内，或新建会话后重试',
  VAULT_UNAVAILABLE: 'Vault 不可用，请核对 Bot 的 Vault 绑定与云端状态',
  RELAY_TURN_LIMIT: '单轮最多向其他 Bot 发送 3 条消息',
  RELAY_HOP_LIMIT: '来自其他 Bot 的消息不可再次转发，防止循环调用',
  UPDATE_OUTCOME_UNKNOWN: 'Bot 信息更新结果待确认，请先核对云端信息',
  CLOUD_RATE_LIMIT: '请求过于频繁，请稍后再试',
  CLOUD_ERROR: '服务暂时不可用',
  SYNC_FAILED: '同步失败，请核对配置',
  ENVIRONMENT_CREATE_UNKNOWN: '环境创建结果待确认，请核对云端状态',
  CANCEL_OUTCOME_UNKNOWN: '取消结果待确认，请核对会话状态',
  CREATE_OUTCOME_UNKNOWN: '创建结果待确认，请核对 Bot 列表',
  DELETE_OUTCOME_UNKNOWN: '归档结果待确认，请核对 Bot 状态',
  SEND_OUTCOME_UNKNOWN: '发送结果待确认，请核对历史和会话状态',
  MEMORY_STORE_CREATE_UNKNOWN: 'Memory Store 创建结果待确认，请核对云端状态',
  MEMORY_STORE_BIND_UNKNOWN: 'Memory Store 绑定结果待确认，请核对云端 Bot 信息',
  CACHE_ERROR: '本地缓存异常',
  CLOUD_TIMEOUT: '云端请求超时',
  MCP_SERVICE_NOT_FOUND: 'MCP 市场中不存在该服务',
  MCP_NOT_CONNECTED: '请先在 MCP 市场连接 GitHub',
  MCP_AUTH_FAILED: 'GitHub PAT 无效、已过期或权限不足，请核对后重新输入',
  MCP_CHECK_TIMEOUT: 'GitHub 连接检查未在限定时间内完成，请稍后重试',
  UNSUPPORTED: '当前运行形态不支持应用更新',
};
const temporaryCodes = new Set(['CLOUD_RATE_LIMIT', 'CLOUD_ERROR', 'CLOUD_TIMEOUT', 'SYNC_FAILED', 'MCP_CHECK_TIMEOUT']);

export class ApiError extends Error {
  constructor(code, message, { status = 0, retryable = false } = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

function safeError(code, status, retryable = false) {
  const knownCode = Object.hasOwn(messages, code) ? code : 'CLOUD_ERROR';
  return new ApiError(knownCode, messages[knownCode], {
    status, retryable: temporaryCodes.has(knownCode) && retryable,
  });
}

function localUrl(path) {
  if (typeof path !== 'string' || !/^\/api(?:\/|\?|$)/.test(path)
    || /[\\#\s\u0000-\u001f]/.test(path)) {
    throw safeError('INVALID_INPUT', 400);
  }
  let url;
  try {
    url = new URL(path, globalThis.location.origin);
    const decoded = decodeURIComponent(url.pathname);
    if (!/^https?:$/.test(url.protocol) || url.origin !== globalThis.location.origin
      || !/^\/api(?:\/|$)/.test(url.pathname) || /[\\]/.test(decoded)
      || decoded.split('/').some((part) => part === '.' || part === '..')) {
      throw new Error();
    }
  } catch {
    throw safeError('INVALID_INPUT', 400);
  }
  return url;
}

export async function apiRequest(path, { method = 'GET', body, signal, revision } = {}) {
  const url = localUrl(path);
  if (globalThis.qoderbot !== undefined) {
    let result;
    try { result = await requestDesktop(url, { method, body, signal, revision }); }
    catch (error) {
      if (error?.name === 'AbortError') throw error;
      throw safeError(error?.code, error?.status ?? 502, error?.retryable === true);
    }
    if (!result || typeof result.ok !== 'boolean') throw safeError('CLOUD_ERROR', 502);
    if (!result.ok) throw safeError(result.error?.code, result.status, result.error?.retryable === true);
    if (revision !== undefined && result.revision !== revision) throw safeError('CONFIG_CHANGED', 409);
    if (result.cacheWarning === 'CACHE_ERROR' && result.data && typeof result.data === 'object') {
      return { ...result.data, cacheWarning: 'CACHE_ERROR' };
    }
    return result.data;
  }
  // App updates are a desktop-only capability (D204); the server BFF never serves this path.
  if (url.pathname === '/api/desktop/update' || url.pathname.startsWith('/api/desktop/update/')) {
    throw safeError('UNSUPPORTED', 404);
  }
  const headers = new Headers({ Accept: 'application/json' });
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  if (method.toUpperCase() !== 'GET' && method.toUpperCase() !== 'HEAD') {
    if (!isForm) headers.set('Content-Type', 'application/json');
    headers.set('X-QoderBot-Client', 'web');
  }
  if (revision !== undefined) headers.set('X-QoderBot-Revision', revision);
  let response;
  try {
    response = await fetch(url, {
      method, headers, body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
      signal, redirect: 'error', cache: 'no-store', credentials: 'same-origin',
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw safeError('CLOUD_ERROR', 0, true);
  }

  let json;
  if (response.status !== 204) {
    if (/\bapplication\/(?:[\w.-]+\+)?json\b/i.test(response.headers.get('Content-Type') || '')) {
      try {
        json = await response.json();
      } catch (error) {
        if (error?.name === 'AbortError') throw error;
        throw safeError('CLOUD_ERROR', response.status, response.status >= 500);
      }
    } else {
      const code = response.status === 401 ? 'PAT_REQUIRED' : response.status === 409
        ? 'CONFIG_CHANGED' : response.status === 429 ? 'CLOUD_RATE_LIMIT' : 'CLOUD_ERROR';
      throw safeError(code, response.status, response.status === 429 || response.status >= 500);
    }
  }
  if (!response.ok) {
    throw safeError(json?.error?.code, response.status, json?.error?.retryable === true);
  }
  const responseRevision = response.headers.get('X-QoderBot-Revision');
  if (revision !== undefined && responseRevision !== null && responseRevision !== revision) {
    throw safeError('CONFIG_CHANGED', 409);
  }
  if (response.status === 204) return undefined;
  if (response.headers.get('X-QoderBot-Cache-Status') === 'error' && json && typeof json === 'object') {
    return { ...json, cacheWarning: 'CACHE_ERROR' };
  }
  return json;
}
