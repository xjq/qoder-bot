const DEFINITIONS = Object.freeze({
  INVALID_INPUT: [400, '输入参数无效'],
  PAT_REQUIRED: [401, '请先配置 PAT'],
  PAT_INVALID: [401, 'PAT 无效或已过期'],
  FORBIDDEN_ORIGIN: [403, '不允许此来源访问'],
  CLOUD_FORBIDDEN: [403, '没有访问云端资源的权限'],
  BOT_NOT_FOUND: [404, 'Bot 不存在或不可访问'],
  SESSION_NOT_FOUND: [404, '会话不存在或不可访问'],
  ROUTINE_NOT_FOUND: [404, '定时任务不存在或不可访问'],
  DEFAULT_ENVIRONMENT_UNAVAILABLE: [409, '默认环境不可用，请核对云端状态'],
  SESSION_UNAVAILABLE: [409, '会话当前不可用'],
  SESSION_BUSY: [409, '会话正在处理任务，请等待或先打断'],
  BOT_BUSY: [409, 'Bot 有在途任务，暂时不能归档'],
  BOT_UPDATE_CONFLICT: [409, 'Bot 信息已变更或正在更新，请刷新后核对'],
  BOT_DESCRIPTION_INVALID: [409, 'Bot 描述格式不可安全更新，请先核对云端描述'],
  CONFIG_CHANGED: [409, '配置已变更，请核对当前连接'],
  MODEL_UNAVAILABLE: [409, '所选模型不可用'],
  CONTEXT_WINDOW_UNSUPPORTED: [409, '所选模型不支持所需的上下文窗口'],
  BOT_ARCHIVED: [410, 'Bot 已归档'],
  GROUP_MEMBER_INVALID: [400, '群成员无效：须为当前账号下存在且未归档的普通 Bot，不能重复或嵌套群聊'],
  RELAY_TURN_LIMIT: [409, '单轮最多向其他 Bot 发送 3 条消息'],
  RELAY_HOP_LIMIT: [409, '来自其他 Bot 的消息不可再次转发，防止循环调用'],
  GROUP_NO_MEMBER_REPLY: [409, '本轮没有群成员发言，请确认 @ 的成员在当前会话名录内，或新建会话后重试'],
  FILE_TOOLS_UNAVAILABLE: [409, '该 Bot 不支持文件读取'],
  VAULT_UNAVAILABLE: [409, 'Vault 不可用，请核对 Bot 的 Vault 绑定与云端状态'],
  MCP_SERVICE_NOT_FOUND: [404, 'MCP 市场中不存在该服务'],
  MCP_NOT_CONNECTED: [409, '请先在 MCP 市场连接 GitHub'],
  MCP_AUTH_FAILED: [409, 'GitHub PAT 无效、已过期或权限不足，请核对后重新输入'],
  MCP_CHECK_TIMEOUT: [504, 'GitHub 连接检查未在限定时间内完成，请稍后重试'],
  FILE_TOO_LARGE: [413, '附件超过大小限制'],
  FILE_TYPE_UNSUPPORTED: [415, '不支持的附件类型'],
  CLOUD_RATE_LIMIT: [429, '云端请求过于频繁，请稍后再试'],
  CLOUD_ERROR: [502, '云端请求失败'],
  SYNC_FAILED: [502, '云端同步失败'],
  ENVIRONMENT_CREATE_UNKNOWN: [502, '环境创建结果未知，请先核对云端状态'],
  CANCEL_OUTCOME_UNKNOWN: [502, '打断结果未知，请先核对会话状态'],
  CREATE_OUTCOME_UNKNOWN: [502, '创建结果未知，请先同步并核对云端状态'],
  SKILL_CREATE_OUTCOME_UNKNOWN: [502, 'Skill 创建结果未知，请先核对云端状态'],
  MEMORY_STORE_CREATE_UNKNOWN: [502, 'Memory Store 创建结果未知，请先核对云端状态'],
  MEMORY_STORE_BIND_UNKNOWN: [502, 'Memory Store 绑定结果未知，请先核对云端 Bot 信息'],
  DREAM_BUSY: [409, '云端已有记忆整理任务在途，请稍后再试'],
  DREAM_CREATE_OUTCOME_UNKNOWN: [502, '记忆整理任务创建结果未知，请先核对云端状态'],
  SESSION_ARCHIVE_OUTCOME_UNKNOWN: [502, '会话归档结果未知，请先核对云端会话状态'],
  DELETE_OUTCOME_UNKNOWN: [502, '归档结果未知，请先核对 Bot 状态'],
  UPDATE_OUTCOME_UNKNOWN: [502, '更新结果未知，请核对云端 Bot 信息'],
  SEND_OUTCOME_UNKNOWN: [502, '发送结果未知，请先核对会话历史与状态'],
  CACHE_ERROR: [503, '本地缓存不可用'],
  CLOUD_TIMEOUT: [504, '云端请求超时，请稍后再试'],
});
const TRANSIENT_CODES = new Set(['CLOUD_ERROR', 'SYNC_FAILED', 'CLOUD_RATE_LIMIT', 'CLOUD_TIMEOUT', 'MCP_CHECK_TIMEOUT']);
const DEFAULT_TRANSIENT = new Set(['CLOUD_RATE_LIMIT', 'CLOUD_TIMEOUT', 'MCP_CHECK_TIMEOUT']);

function safeRetryAfter(value) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value);
  if (typeof value !== 'string') return undefined;
  if (/^\d{1,10}$/.test(value)) return value;
  if (/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(value)
    && Number.isFinite(Date.parse(value))) return value;
  return undefined;
}

export class AppError extends Error {
  constructor(code, { status, message, retryable, retryAfter } = {}) {
    const known = Object.hasOwn(DEFINITIONS, code);
    const safeCode = known ? code : 'CLOUD_ERROR';
    const [mappedStatus, defaultMessage] = DEFINITIONS[safeCode];
    // Custom messages are local-only; public envelopes always use canonical messages.
    super(known && typeof message === 'string' && message ? message : defaultMessage);
    this.name = 'AppError';
    this.code = safeCode;
    // An override cannot change the v5 HTTP contract.
    this.status = status === mappedStatus ? status : mappedStatus;
    this.retryable = known && TRANSIENT_CODES.has(safeCode)
      && (retryable === undefined ? DEFAULT_TRANSIENT.has(safeCode) : retryable === true);
    this.retryAfter = safeRetryAfter(retryAfter);
  }
}

export function asAppError(error) {
  if (!(error instanceof AppError)) return new AppError('CLOUD_ERROR');
  return new AppError(error.code, { retryable: error.retryable, retryAfter: error.retryAfter });
}

export function errorEnvelope(error) {
  const safe = asAppError(error);
  return { error: { code: safe.code, message: safe.message, retryable: safe.retryable } };
}

export function isTransient(error) {
  return asAppError(error).retryable;
}
