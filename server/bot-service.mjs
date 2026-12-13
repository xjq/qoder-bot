import { AppError, isTransient } from './errors.mjs';
import { normalizeAgent, isManagedAgent, validateBotInput, validateDefaultModel, buildAgentBody,
  validateBotGroupInput, mergeGroupDescription, normalizeBotGroup, validateBotNameInput, buildAgentNameUpdate,
  parseMemoryStorePointer, mergeMemoryStorePointer, validateMemoryStoreId, MEMORY_STORE_POINTER_KEY } from './bot-format.mjs';
import { assertCurrent, collectPages, cloudPage, cacheGeneration, writeCache } from './sync-service.mjs';
import { botPreviews } from './bot-preview.mjs';

export function createBotService() {
  const guards = new Map(), pendingSessions = new Map();
  const keyFor = (context, id) => JSON.stringify([context.cache.id, id]);
  const guardFor = (context, id) => {
    assertCurrent(context);
    const key = keyFor(context, id);
    if (!guards.has(key)) guards.set(key, { mutation: false, archiveMutation: false, metadataMutation: false,
      blockers: new Set(), archived: false, unknown: false, streams: new Set() });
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
  const matchesNameObservation = (agent, id, observation) => {
    if (!observation || agent?.id !== id || agent.archived_at || !Number.isSafeInteger(agent.version)
      || agent.version < observation.version || !observation.noWrite && agent.version === observation.version) return false;
    if (observation.projectionFields.some(key => !Object.hasOwn(agent, key))) return false;
    if (Object.hasOwn(agent, 'description') && agent.description !== null && typeof agent.description !== 'string'
      || Object.hasOwn(agent, 'metadata') && (!agent.metadata || typeof agent.metadata !== 'object' || Array.isArray(agent.metadata)
        || Object.values(agent.metadata).some(value => typeof value !== 'string'))
      || Object.hasOwn(agent, 'archived_at') && agent.archived_at !== null && typeof agent.archived_at !== 'string') return false;
    return agent.name === observation.fields.name
      && (!Object.hasOwn(observation.fields, 'system') || agent.system === observation.fields.system);
  };
  const checkBotName = async (context, id, input) => {
    const name = validateBotNameInput(input);
    const guard = guardFor(context, id), observation = guard.nameObservation;
    const generation = cacheGeneration(context);
    const raw = await getRawAgent(context, id);
    if (raw.archived_at && !guard.archived) markArchived(context, id, raw.archived_at);
    const archived = Boolean(raw.archived_at) || archivedLocally(context, id);
    const confirmed = !archived && guard.nameObservation === observation && observation?.name === name
      && (generation === null || cacheGeneration(context) === generation) && matchesNameObservation(raw, id, observation);
    const bot = normalizeAgent(raw);
    if (confirmed) {
      try { context.cache.upsertBot(bot); } catch { context.cacheWarning?.(); }
    }
    return { bot, archived, confirmed };
  };
  const updateBotName = async (context, id, input) => {
    const name = validateBotNameInput(input);
    const guard = guardFor(context, id);
    if (archivedLocally(context, id)) throw new AppError('BOT_ARCHIVED');
    if (guard.metadataMutation || guard.archiveMutation || guard.unknown) throw new AppError('BOT_UPDATE_CONFLICT');
    const mutation = {};
    guard.metadataMutation = mutation;
    let generation = cacheGeneration(context);
    try {
      const raw = await getRawAgent(context, id);
      if (raw.archived_at) { markArchived(context, id, raw.archived_at); throw new AppError('BOT_ARCHIVED'); }
      if (archivedLocally(context, id)) throw new AppError('BOT_ARCHIVED');
      if (!Number.isSafeInteger(raw.version) || raw.version <= 0) throw new AppError('CLOUD_ERROR');
      const fields = buildAgentNameUpdate(raw, name);
      const observation = { name, fields, version: raw.version, noWrite: raw.name === fields.name,
        projectionFields: ['description', 'metadata', 'archived_at'].filter(key => Object.hasOwn(raw, key)) };
      guard.nameObservation = observation;
      let updated = raw;
      if (!observation.noWrite) {
        try {
          updated = await context.client.updateAgentName(id, fields, raw.version);
          assertCurrent(context);
          if (!matchesNameObservation(updated, id, observation)) throw new AppError('UPDATE_OUTCOME_UNKNOWN');
        } catch (error) {
          assertCurrent(context);
          if (error.code !== 'UPDATE_OUTCOME_UNKNOWN') throw error;
          try {
            updated = context.withFreshClient
              ? await context.withFreshClient(client => getRawAgent(context, id, client)) : await getRawAgent(context, id);
          } catch (confirmationError) {
            assertCurrent(context);
            if (confirmationError.code === 'PAT_INVALID') throw confirmationError;
            updated = null;
          }
          assertCurrent(context);
          if (!matchesNameObservation(updated, id, observation)) throw new AppError('UPDATE_OUTCOME_UNKNOWN');
        }
      }
      assertCurrent(context);
      if (generation !== null && cacheGeneration(context) !== generation) {
        generation = cacheGeneration(context);
        try {
          updated = context.withFreshClient
            ? await context.withFreshClient(client => getRawAgent(context, id, client)) : await getRawAgent(context, id);
        } catch (error) {
          assertCurrent(context);
          if (error.code === 'PAT_INVALID') throw error;
          throw new AppError('UPDATE_OUTCOME_UNKNOWN');
        }
        assertCurrent(context);
        if (!matchesNameObservation(updated, id, observation)
          || generation !== null && cacheGeneration(context) !== generation) throw new AppError('UPDATE_OUTCOME_UNKNOWN');
      }
      const bot = normalizeAgent(updated);
      try { context.cache.upsertBot(bot); } catch { context.cacheWarning?.(); }
      return { bot };
    } finally { if (guard.metadataMutation === mutation) guard.metadataMutation = false; }
  };
  const sameGroup = (left, right) => JSON.stringify(left) === JSON.stringify(right);
  const matchesStoredGroup = (agent, group, allowMissing = false) => {
    if (agent.description === undefined || agent.description === null || typeof agent.description === 'string' && !agent.description.trim()) {
      return allowMissing && group === null;
    }
    let fields;
    try { fields = JSON.parse(agent.description); } catch { return false; }
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return false;
    if (!Object.hasOwn(fields, 'group')) return allowMissing && group === null;
    return group === null ? fields.group === null : sameGroup(normalizeBotGroup(fields.group), group);
  };
  const matchesGroupObservation = (agent, id, observation) => {
    if (!observation || agent?.id !== id || agent.archived_at || !Number.isSafeInteger(agent.version)
      || agent.version < observation.version || !observation.noWrite && agent.version === observation.version) return false;
    try { normalizeAgent(agent); } catch { return false; }
    return matchesStoredGroup(agent, observation.group, observation.noWrite);
  };
  const checkBotGroup = async (context, id, input) => {
    const group = validateBotGroupInput(input);
    const generation = cacheGeneration(context);
    const raw = await getRawAgent(context, id);
    const guard = guardFor(context, id);
    if (raw.archived_at && !guard.archived) markArchived(context, id, raw.archived_at);
    const archived = Boolean(raw.archived_at) || archivedLocally(context, id);
    const unchanged = generation === null || cacheGeneration(context) === generation;
    const confirmed = unchanged && !archived && sameGroup(guard.groupObservation?.group, group)
      && matchesGroupObservation(raw, id, guard.groupObservation);
    const bot = normalizeAgent(raw);
    if (confirmed) {
      try { context.cache.upsertBot(bot); } catch { context.cacheWarning?.(); }
    }
    return { bot, archived, confirmed };
  };
  const updateBotGroup = async (context, id, input) => {
    const group = validateBotGroupInput(input);
    assertCurrent(context);
    const guard = guardFor(context, id);
    if (archivedLocally(context, id)) throw new AppError('BOT_ARCHIVED');
    // Metadata must not block Session creation, sending or live streams.
    if (guard.metadataMutation || guard.archiveMutation || guard.unknown) throw new AppError('BOT_UPDATE_CONFLICT');
    const mutation = {};
    guard.metadataMutation = mutation;
    try {
      const raw = await getRawAgent(context, id);
      assertCurrent(context);
      if (raw.archived_at) { markArchived(context, id, raw.archived_at); throw new AppError('BOT_ARCHIVED'); }
      if (archivedLocally(context, id)) throw new AppError('BOT_ARCHIVED');
      if (!Number.isSafeInteger(raw.version) || raw.version <= 0) throw new AppError('CLOUD_ERROR');
      const description = mergeGroupDescription(raw.description, group);
      const persist = confirmed => {
        assertCurrent(context);
        const bot = normalizeAgent(confirmed);
        try { context.cache.upsertBot(bot); } catch { context.cacheWarning?.(); }
        return { bot };
      };
      const observation = { version: raw.version, group, noWrite: matchesStoredGroup(raw, group, true) };
      guard.groupObservation = observation;
      if (observation.noWrite) return persist(raw);
      const confirmedUpdate = candidate => matchesGroupObservation(candidate, id, observation);
      let updated;
      try {
        assertCurrent(context);
        updated = await context.client.updateAgentDescription(id, description, raw.version);
        assertCurrent(context);
        if (!confirmedUpdate(updated)) throw new AppError('UPDATE_OUTCOME_UNKNOWN');
      } catch (error) {
        assertCurrent(context);
        if (error.code !== 'UPDATE_OUTCOME_UNKNOWN') throw error;
        try {
          updated = context.withFreshClient
            ? await context.withFreshClient(client => getRawAgent(context, id, client)) : await getRawAgent(context, id);
          assertCurrent(context);
        } catch (confirmationError) {
          assertCurrent(context);
          if (confirmationError.code === 'PAT_INVALID') throw confirmationError;
          updated = null;
        }
        if (!confirmedUpdate(updated)) throw new AppError('UPDATE_OUTCOME_UNKNOWN');
      }
      return persist(updated);
    } finally { if (guard.metadataMutation === mutation) guard.metadataMutation = false; }
  };
  const bindBotSkill = async (context, id, skillId) => {
    if (typeof skillId !== 'string' || !skillId) throw new AppError('INVALID_INPUT');
    assertCurrent(context);
    const guard = guardFor(context, id);
    if (archivedLocally(context, id)) throw new AppError('BOT_ARCHIVED');
    // Same metadata mutex as rename/group: never blocks Session creation, sending or live streams.
    if (guard.metadataMutation || guard.archiveMutation || guard.unknown) throw new AppError('BOT_UPDATE_CONFLICT');
    const mutation = {};
    guard.metadataMutation = mutation;
    try {
      const raw = await getRawAgent(context, id);
      assertCurrent(context);
      if (raw.archived_at) { markArchived(context, id, raw.archived_at); throw new AppError('BOT_ARCHIVED'); }
      if (archivedLocally(context, id)) throw new AppError('BOT_ARCHIVED');
      if (!Number.isSafeInteger(raw.version) || raw.version <= 0) throw new AppError('CLOUD_ERROR');
      const existing = raw.skills ?? [];
      if (!Array.isArray(existing)) throw new AppError('CLOUD_ERROR');
      const bound = agent => agent?.id === id && !agent.archived_at && Array.isArray(agent.skills)
        && agent.skills.some(entry => entry !== null && typeof entry === 'object' && entry.skill_id === skillId);
      // Already bound: idempotent no-write success.
      if (bound(raw)) return raw;
      const skills = [...existing, { type: 'custom', skill_id: skillId }];
      const confirmed = agent => bound(agent) && Number.isSafeInteger(agent.version) && agent.version > raw.version;
      let updated;
      try {
        assertCurrent(context);
        updated = await context.client.updateAgentSkills(id, skills, raw.version);
        assertCurrent(context);
        if (!confirmed(updated)) throw new AppError('UPDATE_OUTCOME_UNKNOWN');
      } catch (error) {
        assertCurrent(context);
        if (error.code !== 'UPDATE_OUTCOME_UNKNOWN') throw error;
        try {
          updated = context.withFreshClient
            ? await context.withFreshClient(client => getRawAgent(context, id, client)) : await getRawAgent(context, id);
          assertCurrent(context);
        } catch (confirmationError) {
          assertCurrent(context);
          if (confirmationError.code === 'PAT_INVALID') throw confirmationError;
          updated = null;
        }
        if (!confirmed(updated)) throw new AppError('UPDATE_OUTCOME_UNKNOWN');
      }
      return updated;
    } finally { if (guard.metadataMutation === mutation) guard.metadataMutation = false; }
  };
  // C024: authoritative memory-store pointer write. Same metadata mutex as rename/group/skill:
  // never blocks Session creation, sending or live streams (withBotMutation does not take it).
  const bindBotMemoryStore = async (context, id, storeId, { expectedCurrentId } = {}) => {
    validateMemoryStoreId(storeId);
    if (expectedCurrentId !== undefined) validateMemoryStoreId(expectedCurrentId);
    assertCurrent(context);
    const guard = guardFor(context, id);
    if (archivedLocally(context, id)) throw new AppError('BOT_ARCHIVED');
    if (guard.metadataMutation || guard.archiveMutation || guard.unknown) throw new AppError('BOT_UPDATE_CONFLICT');
    const mutation = {};
    guard.metadataMutation = mutation;
    try {
      const raw = await getRawAgent(context, id);
      assertCurrent(context);
      if (raw.archived_at) { markArchived(context, id, raw.archived_at); throw new AppError('BOT_ARCHIVED'); }
      if (archivedLocally(context, id)) throw new AppError('BOT_ARCHIVED');
      if (!Number.isSafeInteger(raw.version) || raw.version <= 0) throw new AppError('CLOUD_ERROR');
      const current = parseMemoryStorePointer(raw.metadata);
      if (expectedCurrentId !== undefined && current !== expectedCurrentId) throw new AppError('BOT_UPDATE_CONFLICT');
      // Already bound: idempotent no-write success.
      if (current === storeId) return raw;
      const metadata = mergeMemoryStorePointer(raw.metadata, storeId);
      const projectionFields = ['description', 'metadata', 'archived_at'].filter(key => Object.hasOwn(raw, key));
      const confirmed = agent => agent?.id === id && !agent.archived_at
        && parseMemoryStorePointer(agent.metadata) === storeId
        && Object.entries(raw.metadata ?? {}).every(([key, value]) => key === MEMORY_STORE_POINTER_KEY || agent.metadata?.[key] === value)
        && projectionFields.every(key => Object.hasOwn(agent, key))
        && Number.isSafeInteger(agent.version) && agent.version > raw.version;
      let updated;
      try {
        assertCurrent(context);
        updated = await context.client.updateAgentMetadata(id, metadata, raw.version);
        assertCurrent(context);
        if (!confirmed(updated)) throw new AppError('UPDATE_OUTCOME_UNKNOWN');
      } catch (error) {
        assertCurrent(context);
        if (error.code !== 'UPDATE_OUTCOME_UNKNOWN') throw error;
        try {
          updated = context.withFreshClient
            ? await context.withFreshClient(client => getRawAgent(context, id, client)) : await getRawAgent(context, id);
          assertCurrent(context);
        } catch (confirmationError) {
          assertCurrent(context);
          if (confirmationError.code === 'PAT_INVALID') throw confirmationError;
          updated = null;
        }
        if (!confirmed(updated)) throw new AppError('UPDATE_OUTCOME_UNKNOWN');
      }
      return updated;
    } finally { if (guard.metadataMutation === mutation) guard.metadataMutation = false; }
  };
  const deleteBot = async (context, id) => {
    const guard = guardFor(context, id);
    if (guard.mutation || guard.metadataMutation || guard.blockers.size) throw new AppError('BOT_BUSY');
    const mutation = {};
    guard.mutation = mutation;
    guard.archiveMutation = mutation;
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
        if (guard.mutation === mutation && (error.code === 'DELETE_OUTCOME_UNKNOWN' || context.signal?.aborted
          || context.isCurrent && !context.isCurrent())) guard.unknown = true;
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
    } finally {
      if (guard.mutation === mutation) guard.mutation = false;
      if (guard.archiveMutation === mutation) guard.archiveMutation = false;
    }
  };
  // Previews are derived per response from the local message cache only; a cache read failure
  // degrades to an empty map with the existing cache warning, never failing the list itself.
  const previewsFor = (context, items) => {
    try { return botPreviews(context.cache, items); } catch { context.cacheWarning?.(); return {}; }
  };
  const listBots = async (context, page = null) => {
    const scope = JSON.stringify(['bots', page]);
    const generation = cacheGeneration(context);
    try {
      const raw = cloudPage(await context.client.listAgents(page));
      assertCurrent(context);
      const items = [];
      for (const agent of raw.data) {
        if (agent.archived_at) continue;
        const bot = normalizeAgent(agent);
        if (isManagedAgent(agent) && !archivedLocally(context, bot.id)) items.push(bot);
      }
      const result = { items, nextPage: raw.nextPage,
        cache: { source: 'cloud', syncedAt: new Date().toISOString(), stale: false } };
      writeCache(context, generation, cache => {
        for (const bot of items) {
          if (JSON.stringify(cache.readBot(bot.id)) !== JSON.stringify(bot)) cache.upsertBot(bot);
        }
        cache.savePage(scope, result);
      });
      return { ...result, previews: previewsFor(context, items) };
    } catch (error) {
      assertCurrent(context);
      if (!isTransient(error)) throw error;
      context.markStale?.();
      const cached = context.cache.readPage(scope);
      if (!cached) throw error;
      const items = cached.items.filter(bot => !archivedLocally(context, bot.id));
      return { ...cached, items, previews: previewsFor(context, items),
        cache: { source: 'cache', syncedAt: cached.cache?.syncedAt ?? null, stale: true } };
    }
  };
  const createBot = async (context, input) => {
    const validated = validateBotInput(input);
    const model = validateDefaultModel(await context.client.listModels());
    assertCurrent(context);
    const raw = await context.client.createAgent({ ...buildAgentBody(validated, model), metadata: { qoderbot_welcome_v1: 'enabled' } }, { operationId: validated.operationId });
    assertCurrent(context);
    let bot;
    try { bot = normalizeAgent(raw); } catch { throw new AppError('CREATE_OUTCOME_UNKNOWN'); }
    try { context.cache.upsertBot(bot); } catch { context.cacheWarning?.(); }
    return { bot };
  };
  return {
    deleteBot, updateBotName, checkBotName, updateBotGroup, checkBotGroup, bindBotSkill, bindBotMemoryStore, getBotState, withBotMutation, assertAvailable, assertLive, holdBot, archivedLocally, listBots, createBot,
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
