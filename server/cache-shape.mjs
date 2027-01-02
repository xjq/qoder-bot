import { AppError } from './errors.mjs';
import { SHAPES, COLORS, normalizeBotGroup, VAULT_IDS_MAX } from './bot-format.mjs';

export const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
export function string(value) {
  if (typeof value !== 'string' || !value) throw new AppError('CACHE_ERROR');
  return value;
}
const MEMBER_STATES = ['active', 'archived', 'unknown'];
function projectMembers(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new AppError('CACHE_ERROR');
  return value.map(entry => {
    if (!object(entry) || typeof entry.botId !== 'string' || !entry.botId
      || entry.name !== null && typeof entry.name !== 'string'
      || !MEMBER_STATES.includes(entry.state)) throw new AppError('CACHE_ERROR');
    const avatar = entry.avatar;
    if (avatar !== null && (!object(avatar) || !SHAPES.includes(avatar.shape) || !COLORS.includes(avatar.color))) {
      throw new AppError('CACHE_ERROR');
    }
    return { botId: entry.botId, name: entry.name,
      avatar: avatar === null ? null : { shape: avatar.shape, color: avatar.color }, state: entry.state };
  });
}
// C028: legacy rows without vaultIds read as unbound; no forced cache rebuild.
function projectVaultIds(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > VAULT_IDS_MAX
    || value.some(id => typeof id !== 'string' || !id) || new Set(value).size !== value.length) throw new AppError('CACHE_ERROR');
  return [...value];
}
// Issue #149: the MCP connection record is a token-free projection (service id, state, vault
// reference, public GitHub identity and bookkeeping). Any other field — in particular a token,
// secret or raw credential — fails the projection and is never persisted.
const MCP_STATES = ['connected', 'disconnected', 'credential_missing'];
const SESSION_SYNC = ['effective', 'rotated', 'rotation_pending', 'rotation_required', 'rotation_failed', 'no_session', 'not_effective', 'unconfirmed'];
function projectMcpIdentity(value) {
  if (value === null || value === undefined) return null;
  if (!object(value) || Object.keys(value).some(key => key !== 'login' && key !== 'displayName')
    || typeof value.login !== 'string' || !value.login || value.login.length > 100
    || value.displayName !== null && typeof value.displayName !== 'string') throw new AppError('CACHE_ERROR');
  return { login: value.login, displayName: value.displayName };
}
export function projectMcpConnection(value) {
  if (!object(value) || Object.keys(value).some(key => !['serviceId', 'state', 'vaultId', 'vaultDisplayName', 'dedicated',
    'identity', 'verifiedAt', 'updatedAt', 'pendingDisableBots', 'pendingSessionSync', 'pendingDisconnectBots'].includes(key))
    || typeof value.serviceId !== 'string' || !value.serviceId || !MCP_STATES.includes(value.state)) throw new AppError('CACHE_ERROR');
  if (value.vaultId !== null && value.vaultId !== undefined && (typeof value.vaultId !== 'string' || !value.vaultId)) throw new AppError('CACHE_ERROR');
  const pending = value.pendingDisableBots ?? [];
  if (!Array.isArray(pending) || pending.length > 500 || pending.some(id => typeof id !== 'string' || !id)) throw new AppError('CACHE_ERROR');
  const disconnecting = value.pendingDisconnectBots ?? [];
  if (!Array.isArray(disconnecting) || disconnecting.length > 500 || disconnecting.some(id => typeof id !== 'string' || !id)) throw new AppError('CACHE_ERROR');
  const sync = value.pendingSessionSync ?? {};
  if (!object(sync) || Object.values(sync).some(status => !SESSION_SYNC.includes(status))) throw new AppError('CACHE_ERROR');
  return { serviceId: value.serviceId, state: value.state, vaultId: value.vaultId ?? null,
    vaultDisplayName: value.vaultDisplayName === null || value.vaultDisplayName === undefined ? null : string(value.vaultDisplayName),
    dedicated: value.dedicated === true, identity: projectMcpIdentity(value.identity),
    verifiedAt: nullableString(value.verifiedAt ?? null), updatedAt: nullableString(value.updatedAt ?? null),
    pendingDisableBots: [...pending], pendingSessionSync: { ...sync }, pendingDisconnectBots: [...new Set(disconnecting)] };
}
export function projectBot(value) {
  if (!object(value) || typeof value.name !== 'string') throw new AppError('CACHE_ERROR');
  const avatar = value.avatar;
  // Legacy rows without kind read as single chats; no forced cache rebuild.
  const kind = value.kind === 'group' ? 'group' : 'chat';
  const vaultIds = projectVaultIds(value.vaultIds);
  return { id: string(value.id), name: value.name,
    avatar: object(avatar) && SHAPES.includes(avatar.shape) && COLORS.includes(avatar.color)
      ? { shape: avatar.shape, color: avatar.color } : { shape: 'star', color: 'blue' },
    group: normalizeBotGroup(value.group), kind,
    ...(kind === 'group' ? { members: projectMembers(value.members) } : {}),
    ...(vaultIds.length ? { vaultIds } : {}),
    ...(value.welcomeEnabled === true ? { welcomeEnabled: true } : {}) };
}
export function projectSession(value) {
  if (!object(value)) throw new AppError('CACHE_ERROR');
  const status = value.status === 'idle' ? 'idle'
    : ['running', 'rescheduling'].includes(value.status) ? 'running' : 'unavailable';
  const welcome = value.welcome;
  if (welcome !== undefined && (!object(welcome) || !['pending', 'unknown', 'sent'].includes(welcome.status)
    || (welcome.status === 'sent' ? typeof welcome.messageId !== 'string' || !welcome.messageId : welcome.messageId !== null))) {
    throw new AppError('CACHE_ERROR');
  }
  return { id: string(value.id), botId: string(value.botId), environmentId: string(value.environmentId),
    status, archived: value.archived === true,
    createdAt: typeof value.createdAt === 'string' && Number.isFinite(Date.parse(value.createdAt)) ? value.createdAt : null,
    ...(welcome ? { welcome: { status: welcome.status, messageId: welcome.messageId } } : {}) };
}
// C023: nullable authoritative speaker; legacy rows without it read null (no forced rebuild).
function projectSpeaker(value) {
  if (value === null || value === undefined) return null;
  if (!object(value) || Object.keys(value).some(key => !['botId', 'name', 'avatar', 'archived'].includes(key))
    || (value.botId !== null && (typeof value.botId !== 'string' || !value.botId))
    || typeof value.name !== 'string' || typeof value.archived !== 'boolean') throw new AppError('CACHE_ERROR');
  const avatar = value.avatar;
  if (avatar !== null && (!object(avatar) || !SHAPES.includes(avatar.shape) || !COLORS.includes(avatar.color))) {
    throw new AppError('CACHE_ERROR');
  }
  return { botId: value.botId, name: value.name,
    avatar: avatar === null ? null : { shape: avatar.shape, color: avatar.color }, archived: value.archived };
}
// Issue #148: nullable relay sender; legacy rows without it read null (no forced rebuild).
// `kind` is always 'bot' for now and is part of the strict shape, so a later sender kind never
// reads back as this one.
function projectSender(value) {
  if (value === null || value === undefined) return null;
  if (!object(value) || value.kind !== 'bot' || Object.keys(value).some(key => !['kind', 'botId', 'name', 'avatar', 'archived'].includes(key))
    || typeof value.botId !== 'string' || !value.botId
    || typeof value.name !== 'string' || typeof value.archived !== 'boolean') throw new AppError('CACHE_ERROR');
  const avatar = value.avatar;
  if (avatar !== null && (!object(avatar) || !SHAPES.includes(avatar.shape) || !COLORS.includes(avatar.color))) {
    throw new AppError('CACHE_ERROR');
  }
  return { kind: 'bot', botId: value.botId, name: value.name,
    avatar: avatar === null ? null : { shape: avatar.shape, color: avatar.color }, archived: value.archived };
}
export function projectMessage(value) {
  if (!object(value) || !['user', 'assistant'].includes(value.role) || typeof value.text !== 'string') {
    throw new AppError('CACHE_ERROR');
  }
  return { id: string(value.id), sessionId: string(value.sessionId), role: value.role, text: value.text,
    images: Array.isArray(value.images) ? value.images.map(image => ({
      mediaType: typeof image?.mediaType === 'string' ? image.mediaType : null,
      sizeBytes: Number.isSafeInteger(image?.sizeBytes) ? image.sizeBytes : null,
      data: null,
    })) : [],
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : null,
    speaker: projectSpeaker(value.speaker), sender: projectSender(value.sender) };
}
function nullableString(value) {
  if (value !== null && typeof value !== 'string') throw new AppError('CACHE_ERROR');
  return value;
}
function boolean(value) {
  if (typeof value !== 'boolean') throw new AppError('CACHE_ERROR');
  return value;
}
// Pages accept normalized resources, never raw objects repaired into a different shape.
function projectPageBot(value) {
  if (!object(value) || !object(value.avatar)
    || !SHAPES.includes(value.avatar.shape) || !COLORS.includes(value.avatar.color)) {
    throw new AppError('CACHE_ERROR');
  }
  return projectBot(value);
}
function projectPageSession(value) {
  if (!object(value) || !['idle', 'running', 'unavailable'].includes(value.status)) {
    throw new AppError('CACHE_ERROR');
  }
  boolean(value.archived);
  return projectSession(value);
}
function projectPageMessage(value) {
  if (!object(value)) throw new AppError('CACHE_ERROR');
  nullableString(value.createdAt);
  return projectMessage(value);
}
function projectPageRoutine(value) {
  if (!object(value) || typeof value.name !== 'string' || typeof value.content !== 'string'
    || typeof value.cron !== 'string' || typeof value.timezone !== 'string'
    || !Array.isArray(value.upcomingRunsAt) || value.upcomingRunsAt.some(entry => typeof entry !== 'string')) {
    throw new AppError('CACHE_ERROR');
  }
  return { id: string(value.id), name: value.name, content: value.content, cron: value.cron,
    timezone: value.timezone, enabled: boolean(value.enabled), updatedAt: nullableString(value.updatedAt),
    upcomingRunsAt: [...value.upcomingRunsAt] };
}
function projectItems(value) {
  if (!Array.isArray(value)) throw new AppError('CACHE_ERROR');
  return Array.from(value, (item) => {
    if (!object(item)) throw new AppError('CACHE_ERROR');
    if (Object.hasOwn(item, 'sessionId') && Object.hasOwn(item, 'role')) return projectPageMessage(item);
    if (Object.hasOwn(item, 'botId') && Object.hasOwn(item, 'environmentId')) return projectPageSession(item);
    if (Object.hasOwn(item, 'avatar')) return projectPageBot(item);
    if (Object.hasOwn(item, 'cron') && Object.hasOwn(item, 'timezone')) return projectPageRoutine(item);
    throw new AppError('CACHE_ERROR');
  });
}
function projectEnvironment(value) {
  if (!object(value)) throw new AppError('CACHE_ERROR');
  return { id: string(value.id), name: string(value.name) };
}
function projectCache(value) {
  if (!object(value) || !['cloud', 'cache'].includes(value.source)) throw new AppError('CACHE_ERROR');
  return { source: value.source, syncedAt: nullableString(value.syncedAt), stale: boolean(value.stale) };
}
function projectCursor(value) {
  if (typeof value === 'string') return value;
  if (!object(value) || typeof value.eventId !== 'string') throw new AppError('CACHE_ERROR');
  return { eventId: value.eventId };
}
const PAGE_PROJECTORS = {
  items: projectItems,
  nextPage: nullableString,
  latestEventId: nullableString,
  session: (value) => value === null ? null : projectPageSession(value),
  bot: projectPageBot,
  environment: projectEnvironment,
  cache: projectCache,
  cursor: projectCursor,
  sessionId: string,
  botId: string,
  archived: boolean,
  status: (value) => {
    if (value !== 'canceling') throw new AppError('CACHE_ERROR');
    return value;
  },
  userMessage: projectPageMessage,
  // Issue #149: sanitized per-call MCP activity anchors alongside a history page.
  mcpActivities: (value) => {
    if (!Array.isArray(value) || value.length > 2000) throw new AppError('CACHE_ERROR');
    return value.map((item) => {
      if (!object(item) || Object.keys(item).some(key => !['callId', 'serviceId', 'toolName', 'status', 'errorCategory', 'afterEventId', 'useEventId', 'resultEventId'].includes(key))
        || typeof item.callId !== 'string' || !item.callId
        || !['running', 'pending_confirmation', 'completed', 'failed'].includes(item.status)) throw new AppError('CACHE_ERROR');
      nullableString(item.afterEventId); nullableString(item.toolName); nullableString(item.resultEventId);
      return { callId: item.callId, serviceId: item.serviceId ?? null, toolName: item.toolName ?? null, status: item.status,
        errorCategory: item.errorCategory ?? null, afterEventId: item.afterEventId ?? null, useEventId: item.useEventId ?? null, resultEventId: item.resultEventId ?? null };
    });
  },
};
export function projectPage(value) {
  if (!object(value)) throw new AppError('CACHE_ERROR');
  const result = {};
  for (const [field, project] of Object.entries(PAGE_PROJECTORS)) {
    if (Object.hasOwn(value, field)) result[field] = project(value[field]);
  }
  return result;
}