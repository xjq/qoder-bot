import { AppError } from './errors.mjs';

const PREFIX = 'qoderbot_';
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export const stripMemberPrefix = name => typeof name === 'string' && name.startsWith(PREFIX) ? name.slice(PREFIX.length) : name;

// C001 real-cloud threads carry superset fields (role/agent_name/stats/usage) and a full agent
// version snapshot; only id → {botId, agentName} is authoritative for speaker attribution.
export function normalizeThreads(raw) {
  if (!Array.isArray(raw)) throw new AppError('CLOUD_ERROR');
  const map = new Map();
  for (const thread of raw) {
    if (!object(thread) || typeof thread.id !== 'string' || !thread.id) throw new AppError('CLOUD_ERROR');
    const botId = object(thread.agent) && typeof thread.agent.id === 'string' && thread.agent.id ? thread.agent.id : null;
    const agentName = typeof thread.agent_name === 'string' && thread.agent_name ? thread.agent_name
      : object(thread.agent) && typeof thread.agent.name === 'string' && thread.agent.name ? thread.agent.name : null;
    map.set(thread.id, { botId, agentName });
  }
  return map;
}

// Authoritative speaker projection. Returning null is the defensive red line: the resolved
// member is the group Bot itself, which must never speak (caller drops the event to a cursor).
export function resolveSpeaker({ groupBotId, threadId, fromAgentName, threads, cache, cacheWarning }) {
  const entry = typeof threadId === 'string' ? threads.get(threadId) : undefined;
  const botId = entry?.botId ?? null;
  if (botId !== null && botId === groupBotId) return null;
  let name = null, avatar = null, archived = false;
  if (botId !== null && cache) {
    try {
      const cached = cache.readBot(botId);
      if (cached) { name = cached.name; avatar = cached.avatar; }
      else if (cache.isBotArchived(botId)) archived = true;
    } catch { cacheWarning?.(); }
  }
  if (name === null) {
    const fallback = entry?.agentName ?? fromAgentName;
    name = typeof fallback === 'string' ? stripMemberPrefix(fallback) : '';
  }
  return { botId, name, avatar: avatar ?? null, archived };
}

// Sync closure consumed by normalizeMessage; the stream/history orchestrator owns refreshing
// the shared threads Map before each projection so attribution never guesses from body text.
export function groupMessageContext({ groupBotId, threads, cache, cacheWarning }) {
  return {
    groupBotId,
    speakerFor(event) {
      return resolveSpeaker({ groupBotId, threadId: event.from_session_thread_id,
        fromAgentName: event.from_agent_name, threads, cache, cacheWarning });
    },
  };
}