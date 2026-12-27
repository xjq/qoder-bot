import type { ErrorPayload } from './types';

const messages: Record<string, string> = {
  INVALID_INPUT: '请求参数无效',
  PAT_REQUIRED: '请先配置 PAT',
  PAT_INVALID: 'PAT 无效，请核对配置',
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
  BOT_UPDATE_CONFLICT: 'Bot 已被其他客户端更新，请核对 Bot 信息',
  BOT_DESCRIPTION_INVALID: 'Bot 描述无法安全合并，请先核对云端描述',
  GROUP_MEMBER_INVALID: '群成员无效：须为存在且未归档的普通 Bot，不能重复或嵌套群聊',
  GROUP_NO_MEMBER_REPLY: '本轮没有群成员发言，请确认 @ 的成员在当前会话名录内，或新建会话后重试',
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
  FILE_TOOLS_UNAVAILABLE: '该 Bot 不支持文件读取',
  FILE_TOO_LARGE: '附件超过大小限制',
  FILE_TYPE_UNSUPPORTED: '不支持的附件类型',
};

const temporary = new Set(['CLOUD_RATE_LIMIT', 'CLOUD_ERROR', 'CLOUD_TIMEOUT', 'SYNC_FAILED']);

export function toUiError(error: unknown): ErrorPayload {
  const record = error as { code?: unknown; retryable?: unknown } | null | undefined;
  const code = typeof record?.code === 'string' && Object.hasOwn(messages, record.code) ? record.code : 'CLOUD_ERROR';
  return { code, message: messages[code], retryable: temporary.has(code) && record?.retryable === true };
}

export function unknownOutcome(code: string | undefined): boolean {
  return typeof code === 'string' && code.endsWith('OUTCOME_UNKNOWN');
}