import { MCP_CATALOG } from './mcp-catalog.mjs';

// Issue #149: sanitized projection of QCA `agent.mcp_tool_use` / `agent.mcp_tool_result`.
// Tool inputs, result payloads, server URLs and raw error text never leave this module: the
// server classifies a failure here and emits one of three fixed categories.
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value, max = 120) => typeof value === 'string' && value && value.isWellFormed() && !/\p{Cc}/u.test(value)
  ? [...value].slice(0, max).join('') : null;
const isoOrNull = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;
const ERROR_CATEGORIES = Object.freeze(['auth_invalid', 'repo_forbidden', 'service_unavailable']);
const PENDING = 'pending_confirmation';

export const MCP_ERROR_CATEGORIES = ERROR_CATEGORIES;

const byName = new Map(MCP_CATALOG.map(service => [service.mcpServerName, service.id]));

// A server name is reported only when it is a catalog name; anything else stays unknown.
export function resolveServiceId(serverName) {
  return typeof serverName === 'string' && byName.has(serverName) ? byName.get(serverName) : null;
}

// Category only — computed in memory from the upstream error text, which is then discarded.
// Unknown failures fall back to `service_unavailable`; the original text is never returned.
export function classifyMcpError(raw) {
  const blocks = Array.isArray(raw?.content) ? raw.content.filter(block => object(block) && block.type === 'text').map(block => block.text) : [];
  const haystack = [raw?.error?.message, raw?.error?.type, raw?.error?.code, ...blocks]
    .filter(value => typeof value === 'string').join('\n').toLowerCase();
  const status = Number.isSafeInteger(raw?.error?.status) ? raw.error.status : Number(/\b(4\d\d|5\d\d)\b/.exec(haystack)?.[1]);
  if (status === 401 || /unauthori[sz]ed|bad credentials|invalid or expired token|authentication required/.test(haystack)) return 'auth_invalid';
  if (status === 403 || status === 404
    || /forbidden|not accessible|insufficient scope|repository not found|resource not accessible|permission denied/.test(haystack)) return 'repo_forbidden';
  return 'service_unavailable';
}

// `agent.mcp_tool_use` → `mcp.tool_use`. `raw.input` (arguments may hold private code) is dropped.
export function normalizeMcpToolUse(raw, sessionId) {
  if (!object(raw) || raw.type !== 'agent.mcp_tool_use' || typeof raw.id !== 'string' || !raw.id) return null;
  const serverName = raw.mcp_server_name;
  const pending = raw.evaluated_permission === 'ask';
  return {
    type: 'mcp.tool_use', sessionId, eventId: raw.id, callId: raw.id,
    serviceId: resolveServiceId(serverName), serverName: resolveServiceId(serverName) ? serverName : null,
    toolName: text(raw.name ?? raw.tool_name), status: pending ? PENDING : 'running',
    createdAt: isoOrNull(raw.created_at ?? raw.processed_at),
  };
}

// `agent.mcp_tool_result` → `mcp.tool_result`. `raw.content` is classified and then dropped.
export function normalizeMcpToolResult(raw, sessionId) {
  if (!object(raw) || raw.type !== 'agent.mcp_tool_result' || typeof raw.id !== 'string' || !raw.id) return null;
  const failed = raw.is_error === true;
  return {
    type: 'mcp.tool_result', sessionId, eventId: raw.id, callId: typeof raw.mcp_tool_use_id === 'string' ? raw.mcp_tool_use_id : null,
    serviceId: null, status: failed ? 'failed' : 'completed',
    errorCategory: failed ? classifyMcpError(raw) : null, createdAt: isoOrNull(raw.created_at ?? raw.processed_at),
  };
}

export function normalizeMcpEvent(raw, sessionId) {
  if (raw?.type === 'agent.mcp_tool_use') return normalizeMcpToolUse(raw, sessionId);
  if (raw?.type === 'agent.mcp_tool_result') return normalizeMcpToolResult(raw, sessionId);
  return null;
}

// One rule for the live stream and for history pages. A call enters only when its server is a
// catalog service; a result is emitted only when it matches a call already seen in the same
// stream or page. Everything else — an orphan result, a result whose link field is missing or
// named differently, a call to a server outside the catalog — is not an MCP frame at all: the
// caller treats it like any other internal event (cursor only). A frame with no call id can
// therefore never reach a client, which would otherwise reject it and replay it forever.
export function projectMcpCall(raw, sessionId, calls) {
  const frame = normalizeMcpEvent(raw, sessionId);
  if (!frame) return null;
  if (frame.type === 'mcp.tool_use') {
    if (frame.serviceId === null) return null;
    calls.add(frame.callId);
    return frame;
  }
  return frame.callId !== null && calls.has(frame.callId) ? frame : null;
}

// History pages arrive newest-first; pairing needs chronological order. Each activity is
// anchored to the closest preceding visible message so the UI can place it in its turn.
export function pairHistoryMcpActivities(rawEvents, sessionId, { isHidden = () => false } = {}) {
  if (!Array.isArray(rawEvents)) return [];
  const activities = new Map(), calls = new Set();
  let anchor = null;
  // History pages arrive newest-first; pairing needs chronological order.
  for (const raw of [...rawEvents].reverse()) {
    const frame = projectMcpCall(raw, sessionId, calls);
    if (frame?.type === 'mcp.tool_use') {
      if (activities.has(frame.callId)) continue;
      activities.set(frame.callId, { callId: frame.callId, serviceId: frame.serviceId, toolName: frame.toolName,
        status: frame.status, errorCategory: null, afterEventId: anchor, useEventId: frame.eventId, resultEventId: null });
      continue;
    }
    if (frame?.type === 'mcp.tool_result') {
      const activity = activities.get(frame.callId);
      if (!activity) continue;
      activity.status = frame.status;
      activity.errorCategory = frame.errorCategory;
      activity.resultEventId = frame.eventId;
      continue;
    }
    if (typeof raw?.id === 'string' && raw.id && !isHidden(raw.id) && isMessageEvent(raw)) anchor = raw.id;
  }
  return [...activities.values()];
}

// Mirrors which upstream events become visible messages (sync-service.normalizeMessage) without
// importing it: user and assistant messages, plus group member replies.
export function isMessageEvent(raw) {
  return raw?.type === 'user.message' || raw?.type === 'agent.message' || raw?.type === 'agent.thread_message_received';
}
