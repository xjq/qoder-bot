import { AppError, isTransient } from './errors.mjs';
import { normalizeAgent, validateBotInput, validateDefaultModel, buildAgentBody } from './bot-format.mjs';
import { assertCurrent, collectPages, cloudPage, cacheGeneration, writeCache } from './sync-service.mjs';

export function createBotService() {
  const guards = new Map(), pendingSessions = new Map();
  const keyFor = (context, id) => JSON.stringify([context.cache.id, id]);
  const guardFor = (context, id) => {
    assertCurrent(context);
    const key = keyFor(context, id);
    if (!guards.has(key)) guards.set(key, { mutation: false, blockers: new Set(), archived: false, unknown: false, streams: new Set() });
    return guards.get(key);
  };
  const archivedLocally = (context, id) => {
    const guard = guardFor(context, id);
    if (guard.archived) return true;
    try { return context.cache.isBotArchived(id); } catch { context.cacheWarning?.(); return false; }
  };
  const assertAvailable = (context, id) => {
    if (archivedLocally(context, id)) throw new AppError('BOT_ARCHIVED');
    const guard = guardFor(context, id);
    if (guard.mutation || guard.blockers.size || guard.unknown) throw new AppError('BOT_BUSY');
  };
  const markArchived = (context, id, archivedAt) => {
    assertCurrent(context);
    const guard = guardFor(context, id);
    guard.archived = true;
    guard.unknown = false;
    try { context.cache.markBotArchived(id, archivedAt); } catch { context.cacheWarning?.(); }
    for (const stop of guard.streams) {
      try { stop(new AppError('BOT_ARCHIVED')); } catch { /* One closed stream must not interfere with another. */ }
    }
    guard.streams.clear();
  };
  const getRawAgent = async (context, id, client = context.client) => {
    assertCurrent(context);
    const raw = await client.getAgent(id);
    assertCurrent(context);
    if (raw?.id !== id) throw new AppError('CLOUD_ERROR');
    normalizeAgent(raw);
    return raw;
  };
  const getBotState = async (context, id) => {
    const raw = await getRawAgent(context, id);
    const archived = Boolean(raw.archived_at) || archivedLocally(context, id);
    if (raw.archived_at && !guardFor(context, id).archived) markArchived(context, id, raw.archived_at);
    return { bot: normalizeAgent(raw), archived };
  };
  const assertLive = async (context, id) => {
    if (archivedLocally(context, id)) throw new AppError('BOT_ARCHIVED');
    const result = await getBotState(context, id);
    if (result.archived) throw new AppError('BOT_ARCHIVED');
    return result.bot;
  };
  const withBotMutation = async (context, id, action) => {
    assertAvailable(context, id);
    const guard = guardFor(context, id);
    const mutation = {};
    guard.mutation = mutation;
    try { const result = await action(); assertCurrent(context); return result; }
    finally { if (guard.mutation === mutation) guard.mutation = false; }
  };
  const holdBot = (context, id) => {
    const guard = guardFor(context, id);
    const token = {};
    guard.blockers.add(token);
    return () => guard.blockers.delete(token);
  };
  const isSessionPending = (context, id) => pendingSessions.has(keyFor(context, id));
  const reserveSession = (context, id, botId) => {
    assertCurrent(context);
    if (botId) assertAvailable(context, botId);
    const key = keyFor(context, id);
    const token = {};
    if (!pendingSessions.has(key)) pendingSessions.set(key, new Set());
    const entries = pendingSessions.get(key);
    entries.add(token);
    const releaseBot = botId ? holdBot(context, botId) : null;
    return () => {
      releaseBot?.();
      entries.delete(token);
      if (!entries.size && pendingSessions.get(key) === entries) pendingSessions.delete(key);
    };
  };
  const checkSessionsIdle = async (context, id) => {
    const sessions = await collectPages(page => context.client.listSessions(id, page, { includeArchived: true }), context);
    if (sessions.some(session => (typeof session?.agent === 'string' ? session.agent : session?.agent?.id) !== id
      || !['idle', 'terminated'].includes(session.status) || isSessionPending(context, session.id))) throw new AppError('BOT_BUSY');
  };
  const deleteBot = async (context, id) => {
    const guard = guardFor(context, id);
    if (guard.mutation || guard.blockers.size) throw new AppError('BOT_BUSY');
    const mutation = {};
    guard.mutation = mutation;
    try {
      const raw = await getRawAgent(context, id);
      if (raw.archived_at || archivedLocally(context, id)) {
        if (raw.archived_at) markArchived(context, id, raw.archived_at);
        return { botId: id, archived: true };
      }
      await checkSessionsIdle(context, id);
      await checkSessionsIdle(context, id);
      assertCurrent(context);
      let archived;
      try {
        archived = await context.client.archiveAgent(id);
        assertCurrent(context);
        if (archived?.id !== id || typeof archived.archived_at !== 'string' || !archived.archived_at) {
          throw new AppError('DELETE_OUTCOME_UNKNOWN');
        }
      } catch (error) {
        if (context.isCurrent && !context.isCurrent() && guard.mutation === mutation) guard.unknown = true;
        assertCurrent(context);
        if (error.code !== 'DELETE_OUTCOME_UNKNOWN') throw error;
        guard.unknown = true;
        try {
          archived = context.withFreshClient
            ? await context.withFreshClient(client => getRawAgent(context, id, client)) : await getRawAgent(context, id);
        } catch (confirmationError) {
          assertCurrent(context);
          if (confirmationError.code === 'PAT_INVALID') throw confirmationError;
          archived = null;
        }
        if (archived?.id !== id || typeof archived.archived_at !== 'string' || !archived.archived_at) {
          guard.unknown = true;
          throw new AppError('DELETE_OUTCOME_UNKNOWN');
        }
      }
      markArchived(context, id, archived.archived_at);
      return { botId: id, archived: true };
    } finally { if (guard.mutation === mutation) guard.mutation = false; }
  };
  const listBots = async (context, page = null) => {
    const scope = JSON.stringify(['bots', page]);
    const generation = cacheGeneration(context);
    try {
      const raw = cloudPage(await context.client.listAgents(page));
      assertCurrent(context);
      const items = raw.data.filter(agent => !agent.archived_at).map(normalizeAgent)
        .filter(bot => !archivedLocally(context, bot.id));
      const result = { items, nextPage: raw.nextPage,
        cache: { source: 'cloud', syncedAt: new Date().toISOString(), stale: false } };
      writeCache(context, generation, cache => {
        for (const bot of items) {
          if (JSON.stringify(cache.readBot(bot.id)) !== JSON.stringify(bot)) cache.upsertBot(bot);
        }
        cache.savePage(scope, result);
      });
      return result;
    } catch (error) {
      assertCurrent(context);
      if (!isTransient(error)) throw error;
      context.markStale?.();
      const cached = context.cache.readPage(scope);
      if (!cached) throw error;
      return { ...cached, items: cached.items.filter(bot => !archivedLocally(context, bot.id)),
        cache: { source: 'cache', syncedAt: cached.cache?.syncedAt ?? null, stale: true } };
    }
  };
  const createBot = async (context, input) => {
    const validated = validateBotInput(input);
    const model = validateDefaultModel(await context.client.listModels());
    assertCurrent(context);
    const raw = await context.client.createAgent(buildAgentBody(validated, model), { operationId: validated.operationId });
    assertCurrent(context);
    let bot;
    try { bot = normalizeAgent(raw); } catch { throw new AppError('CREATE_OUTCOME_UNKNOWN'); }
    try { context.cache.upsertBot(bot); } catch { context.cacheWarning?.(); }
    return { bot };
  };
  return {
    deleteBot, getBotState, withBotMutation, assertAvailable, assertLive, holdBot, archivedLocally, listBots, createBot,
    reserveSession, isSessionPending,
    registerBotStream(context, id, stop) {
      if (archivedLocally(context, id)) throw new AppError('BOT_ARCHIVED');
      const guard = guardFor(context, id);
      guard.streams.add(stop);
      return () => guard.streams.delete(stop);
    },
    shutdown() { guards.clear(); pendingSessions.clear(); },
  };
}
