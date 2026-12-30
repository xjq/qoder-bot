import { AppError } from './errors.mjs';
import { normalizeAgent, isManagedAgent, hasRelayUserPrefix, stripRelayUserPrefix, parseRelayMetaEvent, resolveRelaySender } from './bot-format.mjs';

export function assertCurrent(context) {
  if (context.signal?.aborted || context.isCurrent && !context.isCurrent()) throw new AppError('CONFIG_CHANGED');
}

export function cloudPage(response) {
  if (!response || !Array.isArray(response.data) || typeof response.has_more !== 'boolean'
    || (response.has_more && (typeof response.next_page !== 'string' || !response.next_page))) throw new AppError('CLOUD_ERROR');
  return { data: response.data, nextPage: response.has_more ? response.next_page : null };
}

export async function collectPages(load, context = {}) {
  const items = [], seen = new Set();
  let page = null;
  do {
    assertCurrent(context);
    const response = cloudPage(await load(page));
    assertCurrent(context);
    items.push(...response.data);
    page = response.nextPage;
    if (page && seen.has(page)) throw new AppError('CLOUD_ERROR');
    if (page) seen.add(page);
  } while (page);
  return items;
}

export function normalizeSession(raw) {
  const botId = typeof raw?.agent === 'string' ? raw.agent : raw?.agent?.id;
  if (typeof raw?.id !== 'string' || !raw.id || typeof botId !== 'string' || !botId
    || typeof raw.environment_id !== 'string' || !raw.environment_id) throw new AppError('CLOUD_ERROR');
  let welcome;
  if (raw.metadata?.qoderbot_welcome_v1 !== undefined) {
    try { welcome = JSON.parse(raw.metadata.qoderbot_welcome_v1); } catch { throw new AppError('CLOUD_ERROR'); }
  }
  const welcomeName = raw.metadata?.qoderbot_welcome_name;
  if (welcomeName !== undefined && (typeof welcomeName !== 'string' || !welcomeName.trim() || [...welcomeName].length > 100)) throw new AppError('CLOUD_ERROR');
  if (welcome !== undefined && (!welcome || !['pending', 'sending', 'sent'].includes(welcome.status)
    || (welcome.promptHash !== undefined && (typeof welcome.promptHash !== 'string' || !/^[a-f0-9]{64}$/.test(welcome.promptHash)))
    || (welcome.status === 'sent' ? typeof welcome.messageId !== 'string' || !welcome.messageId : welcome.messageId !== null))) {
    throw new AppError('CLOUD_ERROR');
  }
  return { id: raw.id, botId, environmentId: raw.environment_id,
    status: raw.status === 'idle' ? 'idle' : ['running', 'rescheduling'].includes(raw.status) ? 'running' : 'unavailable',
    archived: Boolean(raw.archived_at),
    createdAt: typeof raw.created_at === 'string' && Number.isFinite(Date.parse(raw.created_at)) ? raw.created_at : null,
    ...(welcome ? { welcome: { status: welcome.status === 'sending' ? 'unknown' : welcome.status, messageId: welcome.messageId } } : {}) };
}

export function normalizeMessage(event, sessionId, group = null) {
  const type = event?.type;
  // C023 group red line: only member thread_message_received becomes an assistant message;
  // Coordinator agent.message / thread_message_sent / every other internal event stays a cursor.
  if (group && type === 'agent.thread_message_received') {
    if (typeof event.id !== 'string' || !event.id || !Array.isArray(event.content)) throw new AppError('CLOUD_ERROR');
    if (event.content.some(block => block === null || typeof block !== 'object' || Array.isArray(block)
      || typeof block.type !== 'string' || !block.type.trim())) throw new AppError('CLOUD_ERROR');
    const speaker = group.speakerFor(event);
    if (speaker === null) return null;
    const blocks = event.content.filter(block => block.type === 'text');
    if (blocks.some(block => typeof block.text !== 'string')) throw new AppError('CLOUD_ERROR');
    const text = blocks.map(block => block.text).join('');
    if (!text) return null;
    return { id: event.id, sessionId, role: 'assistant', text, images: [], speaker, sender: null,
      createdAt: typeof event.processed_at === 'string' && Number.isFinite(Date.parse(event.processed_at)) ? event.processed_at : null };
  }
  if (group ? type !== 'user.message' : !['user.message', 'agent.message'].includes(type)) return null;
  if (typeof event.id !== 'string' || !event.id || !Array.isArray(event.content)) throw new AppError('CLOUD_ERROR');
  if (event.content.some(block => block === null || typeof block !== 'object' || Array.isArray(block)
    || typeof block.type !== 'string' || !block.type.trim())) throw new AppError('CLOUD_ERROR');
  const role = type === 'user.message' ? 'user' : 'assistant';
  const blocks = event.content.filter(block => block.type === 'text');
  if (blocks.some(block => typeof block.text !== 'string')) throw new AppError('CLOUD_ERROR');
  const images = [];
  if (role === 'user') for (const block of event.content) {
    if (block.type !== 'image') continue;
    const source = block.source;
    if (source === null || typeof source !== 'object' || Array.isArray(source)) throw new AppError('CLOUD_ERROR');
    if (source.type === 'base64') {
      if (typeof source.data !== 'string' || typeof source.media_type !== 'string') throw new AppError('CLOUD_ERROR');
      images.push({ mediaType: source.media_type, sizeBytes: Math.floor(source.data.length * 3 / 4), data: source.data });
    } else if (source.type === 'url' || source.type === 'file') {
      images.push({ mediaType: null, sizeBytes: null, data: null });
    } else throw new AppError('CLOUD_ERROR');
  }
  if (!blocks.length && !images.length) return null;
  return { id: event.id, sessionId, role, text: blocks.map(block => block.text).join(''), images,
    createdAt: typeof event.processed_at === 'string' && Number.isFinite(Date.parse(event.processed_at)) ? event.processed_at : null,
    speaker: null, sender: null };
}

// Issue #148: batch pairing in chronological order. A user.message is a relayed message only
// when the very next event is a valid QODERBOT_RELAY_META system.message; a system.message is
// never a bubble by itself. A look-alike first line without that record stays plain user text
// with sender null, so nobody can claim a Bot origin by typing the prefix.
export function normalizeEventMessages(events, sessionId, { group = null, cache = null, cacheWarning = null } = {}) {
  const items = [];
  for (let index = 0; index < events.length; index++) {
    const message = normalizeMessage(events[index], sessionId, group);
    if (!message) continue;
    if (message.role === 'user' && hasRelayUserPrefix(message.text)) {
      const meta = parseRelayMetaEvent(events[index + 1]);
      if (meta) {
        items.push({ ...message, text: stripRelayUserPrefix(message.text), sender: resolveRelaySender(meta, cache, cacheWarning) });
        continue;
      }
    }
    items.push(message);
  }
  return items;
}

export function cacheGeneration(context) {
  assertCurrent(context);
  try { return context.cache.generation; } catch { context.cacheWarning?.(); return null; }
}

export function writeCache(context, generation, action) {
  assertCurrent(context);
  try {
    if (generation !== null && context.cache.generation === generation) action(context.cache);
  } catch { context.cacheWarning?.(); }
}

export async function syncMetadata(client, cache, { signal, isCurrent = () => true } = {}) {
  const context = { isCurrent: () => isCurrent() && !signal?.aborted };
  const agents = await collectPages(page => client.listAgents(page), context);
  const bots = [], sessions = [];
  for (const agent of agents) {
    const bot = normalizeAgent(agent);
    if (agent.archived_at || !isManagedAgent(agent)) continue;
    bots.push(bot);
    const rawSessions = await collectPages(page => client.listSessions(bot.id, page), context);
    for (const raw of rawSessions) {
      const session = normalizeSession(raw);
      if (session.botId !== bot.id) throw new AppError('CLOUD_ERROR');
      sessions.push(session);
    }
  }
  assertCurrent(context);
  const lastSyncedAt = new Date().toISOString();
  cache.applyMetadata(bots, sessions, lastSyncedAt);
  return { status: 'ready', lastSyncedAt };
}
