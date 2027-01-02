import { AppError, isTransient } from './errors.mjs';
import { DEFAULT_AGENT_MODEL } from './bot-defaults.mjs';
import { normalizeAgent, isManagedAgent, validateBotInput, validateDefaultModel, buildAgentBody,
  validateBotGroupInput, mergeGroupDescription, normalizeBotGroup, validateBotNameInput, buildAgentNameUpdate,
  isGroupAgent, groupRosterIds, assertGroupMemberEligible, validateGroupBotInput, validateGroupMembersInput, buildGroupAgentBody,
  parseMemoryStorePointer, mergeMemoryStorePointer, validateMemoryStoreId, MEMORY_STORE_POINTER_KEY,
  parseVaultIds, mergeVaultIds, validateVaultIdsInput, VAULT_IDS_KEY, matchesAgentModel,
  projectModelCatalog, resolveBotModel,
  parseAgentModel, validateBotModelInput, resolveModelChoice, sameAgentModel,
  missingRelayTools, mergeRelayTools } from './bot-format.mjs';
import { buildGroupSystemPrompt, groupPromptMemberIds } from './group-prompt.mjs';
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
  // Group member summaries join the authoritative cloud roster with the current PAT cache:
  // cached unarchived bots are active, archived_bots rows are archived, anything else stays
  // unknown (an incomplete list pagination must never assert a member archived).
  const resolveMembers = (context, bot) => {
    if (bot.kind !== 'group' || !bot.members.length) return bot;
    const members = bot.members.map(member => {
      try {
        const cached = context.cache.readBot(member.botId);
        if (cached) return { botId: member.botId, name: cached.name, avatar: cached.avatar, state: 'active' };
        if (context.cache.isBotArchived(member.botId)) return { botId: member.botId, name: null, avatar: null, state: 'archived' };
      } catch { context.cacheWarning?.(); }
      return { botId: member.botId, name: null, avatar: null, state: 'unknown' };
    });
    return { ...bot, members };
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
    return { bot: resolveMembers(context, normalizeAgent(raw)), archived };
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
    const bot = resolveMembers(context, normalizeAgent(raw));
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
      const bot = resolveMembers(context, normalizeAgent(updated));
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
    const bot = resolveMembers(context, normalizeAgent(raw));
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
        const bot = resolveMembers(context, normalizeAgent(confirmed));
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
  // C028: authoritative per-bot vault binding write. Same metadata mutex as rename/group/skill/
  // memory-store: never blocks Session creation, sending or live streams. Existing Sessions keep
  // their creation-time snapshot; only sessions created afterwards receive vault_ids.
  const sameVaultIds = (left, right) => JSON.stringify(left) === JSON.stringify(right);
  const matchesVaultsObservation = (agent, id, observation) => {
    if (!observation || agent?.id !== id || agent.archived_at || !Number.isSafeInteger(agent.version)
      || agent.version < observation.version || !observation.noWrite && agent.version === observation.version) return false;
    try { normalizeAgent(agent); } catch { return false; }
    return sameVaultIds(parseVaultIds(agent.metadata), observation.vaultIds);
  };
  const updateBotVaults = async (context, id, input) => {
    const vaultIds = validateVaultIdsInput(input);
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
      const persist = confirmed => {
        assertCurrent(context);
        const bot = resolveMembers(context, normalizeAgent(confirmed));
        try { context.cache.upsertBot(bot); } catch { context.cacheWarning?.(); }
        return { bot };
      };
      const observation = { version: raw.version, vaultIds, noWrite: sameVaultIds(parseVaultIds(raw.metadata), vaultIds) };
      guard.vaultsObservation = observation;
      // Already bound to the exact ordered list (including the empty unbound state): no-write success.
      if (observation.noWrite) return persist(raw);
      const metadata = mergeVaultIds(raw.metadata, vaultIds);
      const projectionFields = ['description', 'metadata', 'archived_at'].filter(key => Object.hasOwn(raw, key));
      const confirmed = agent => agent?.id === id && !agent.archived_at
        && sameVaultIds(parseVaultIds(agent.metadata), vaultIds)
        && Object.entries(raw.metadata ?? {}).every(([key, value]) => key === VAULT_IDS_KEY || agent.metadata?.[key] === value)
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
      return persist(updated);
    } finally { if (guard.metadataMutation === mutation) guard.metadataMutation = false; }
  };
  // Issue #149: the shared per-Bot metadata mutex for full-merge Agent writes (MCP catalog).
  // Same guarantees as rename/group/vault: never blocks Session creation, sending or live streams.
  const withMetadataMutation = async (context, id, action) => {
    assertCurrent(context);
    const guard = guardFor(context, id);
    if (archivedLocally(context, id)) throw new AppError('BOT_ARCHIVED');
    if (guard.metadataMutation || guard.archiveMutation || guard.unknown) throw new AppError('BOT_UPDATE_CONFLICT');
    const mutation = {};
    guard.metadataMutation = mutation;
    try { return await action(); }
    finally { if (guard.metadataMutation === mutation) guard.metadataMutation = false; }
  };
  const checkBotVaults = async (context, id, input) => {
    const vaultIds = validateVaultIdsInput(input);
    const guard = guardFor(context, id);
    const observation = guard.vaultsObservation;
    const generation = cacheGeneration(context);
    const raw = await getRawAgent(context, id);
    if (raw.archived_at && !guard.archived) markArchived(context, id, raw.archived_at);
    const archived = Boolean(raw.archived_at) || archivedLocally(context, id);
    const confirmed = !archived && guard.vaultsObservation === observation && observation !== undefined
      && sameVaultIds(observation.vaultIds, vaultIds)
      && (generation === null || cacheGeneration(context) === generation)
      && matchesVaultsObservation(raw, id, observation);
    const bot = resolveMembers(context, normalizeAgent(raw));
    if (confirmed) {
      try { context.cache.upsertBot(bot); } catch { context.cacheWarning?.(); }
    }
    return { bot, archived, confirmed };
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
        const bot = resolveMembers(context, normalizeAgent(agent));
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
      const items = cached.items.filter(bot => !archivedLocally(context, bot.id)).map(bot => resolveMembers(context, bot));
      return { ...cached, items, previews: previewsFor(context, items),
        cache: { source: 'cache', syncedAt: cached.cache?.syncedAt ?? null, stale: true } };
    }
  };
  // Like vault discovery, the model catalog has no stale fallback.
  const listModels = async context => {
    assertCurrent(context);
    const raw = await context.client.listModels();
    assertCurrent(context);
    return projectModelCatalog(raw);
  };
  const createBot = async (context, input) => {
    const validated = validateBotInput(input);
    // An omitted modelId keeps the default-model semantics; a given one is resolved exactly.
    const model = resolveBotModel(await context.client.listModels(), validated.modelId);
    assertCurrent(context);
    const raw = await context.client.createAgent({ ...buildAgentBody(validated, model), metadata: { qoderbot_welcome_v1: 'enabled' } }, { operationId: validated.operationId });
    assertCurrent(context);
    let bot;
    try { bot = normalizeAgent(raw); } catch { throw new AppError('CREATE_OUTCOME_UNKNOWN'); }
    try { context.cache.upsertBot(bot); } catch { context.cacheWarning?.(); }
    return { bot };
  };
  // Targets are validated unique; requiring uniqueness on both sides keeps a corrupted
  // upstream roster with duplicate IDs from falsely matching a different target set.
  const sameIdSet = (left, right) => left.length === right.length
    && new Set(left).size === left.length && left.every(id => right.includes(id));
  const promptRosterSynced = (system, ids) => sameIdSet(groupPromptMemberIds(system), ids);
  // Each member is precisely read from the cloud (never inferred from the local list):
  // it must exist, be unarchived, carry the qoderbot_ prefix and not be a group itself
  // (a qoder-group_ coordinator, a historical qoderbot_ group or a foreign qoder-group_
  // Agent are all rejected).
  const readGroupRoster = async (context, ids) => {
    const roster = [];
    for (const botId of ids) {
      let raw;
      try { raw = await getRawAgent(context, botId); } catch (error) {
        if (error.code === 'BOT_NOT_FOUND') throw new AppError('GROUP_MEMBER_INVALID');
        throw error;
      }
      assertGroupMemberEligible(raw);
      const normalized = normalizeAgent(raw);
      roster.push({ botId, name: normalized.name, avatar: normalized.avatar });
    }
    return roster;
  };
  const createGroupBot = async (context, input) => {
    const validated = validateGroupBotInput(input);
    const model = validateDefaultModel(await context.client.listModels());
    assertCurrent(context);
    const roster = await readGroupRoster(context, validated.members);
    assertCurrent(context);
    const raw = await context.client.createGroupAgent(buildGroupAgentBody(validated, model, roster), { operationId: validated.operationId });
    assertCurrent(context);
    let bot;
    try {
      bot = normalizeAgent(raw);
      if (bot.kind !== 'group' || !sameIdSet(groupRosterIds(raw), validated.members)) throw new Error('roster mismatch');
    } catch { throw new AppError('CREATE_OUTCOME_UNKNOWN'); }
    bot = { ...bot, members: roster.map(entry => ({ botId: entry.botId, name: entry.name, avatar: entry.avatar, state: 'active' })) };
    try { context.cache.upsertBot(bot); } catch { context.cacheWarning?.(); }
    return { bot };
  };
  const getGroupMembers = async (context, id) => {
    const raw = await getRawAgent(context, id);
    if (!isGroupAgent(raw)) throw new AppError('INVALID_INPUT');
    const members = [];
    for (const botId of groupRosterIds(raw)) {
      let member = null;
      try { member = await getRawAgent(context, botId); } catch (error) {
        if (error.code !== 'BOT_NOT_FOUND') throw error;
      }
      if (member) {
        if (member.archived_at && !guardFor(context, botId).archived) markArchived(context, botId, member.archived_at);
        const normalized = normalizeAgent(member);
        members.push({ botId, name: normalized.name, avatar: normalized.avatar, archived: Boolean(member.archived_at) });
      } else {
        // Deleted or unreadable members stay unconfirmed; never assert archived from absence.
        members.push({ botId, name: null, avatar: null, archived: false });
      }
    }
    return { members };
  };
  const matchesMembersObservation = (agent, id, observation) => {
    if (!observation || agent?.id !== id || agent.archived_at || !Number.isSafeInteger(agent.version)
      || agent.version < observation.version || !observation.noWrite && agent.version === observation.version) return false;
    if (!isGroupAgent(agent)) return false;
    const ids = groupRosterIds(agent);
    if (!sameIdSet(ids, observation.members)) return false;
    return observation.noWrite ? promptRosterSynced(agent.system, ids)
      : typeof observation.system === 'string' && agent.system === observation.system;
  };
  const updateGroupMembers = async (context, id, input) => {
    const members = validateGroupMembersInput(input);
    assertCurrent(context);
    const guard = guardFor(context, id);
    if (archivedLocally(context, id)) throw new AppError('BOT_ARCHIVED');
    // Same metadata mutex as rename/group/skill binding: never blocks Session creation, sending or live streams.
    if (guard.metadataMutation || guard.archiveMutation || guard.unknown) throw new AppError('BOT_UPDATE_CONFLICT');
    const mutation = {};
    guard.metadataMutation = mutation;
    try {
      const raw = await getRawAgent(context, id);
      assertCurrent(context);
      if (raw.archived_at) { markArchived(context, id, raw.archived_at); throw new AppError('BOT_ARCHIVED'); }
      if (archivedLocally(context, id)) throw new AppError('BOT_ARCHIVED');
      if (!isGroupAgent(raw)) throw new AppError('INVALID_INPUT');
      if (!Number.isSafeInteger(raw.version) || raw.version <= 0) throw new AppError('CLOUD_ERROR');
      const currentIds = groupRosterIds(raw);
      const persist = confirmed => {
        assertCurrent(context);
        const bot = resolveMembers(context, normalizeAgent(confirmed));
        try { context.cache.upsertBot(bot); } catch { context.cacheWarning?.(); }
        return { bot };
      };
      const noWrite = sameIdSet(currentIds, members) && promptRosterSynced(raw.system, currentIds);
      const observation = { version: raw.version, members, noWrite, system: null };
      guard.membersObservation = observation;
      if (noWrite) return persist(raw);
      const roster = await readGroupRoster(context, members);
      assertCurrent(context);
      observation.system = buildGroupSystemPrompt(roster);
      const multiagent = { type: 'coordinator', agents: members.map(botId => ({ type: 'agent', id: botId })) };
      const confirmedUpdate = candidate => matchesMembersObservation(candidate, id, observation);
      let updated;
      try {
        assertCurrent(context);
        // Partial update keeps description/tools/skills/metadata; existing Sessions keep their
        // creation-time snapshot (C001): never rebuilt or silently destroyed here.
        updated = await context.client.updateAgentMultiagent(id, { multiagent, system: observation.system }, raw.version);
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
  const checkGroupMembers = async (context, id, input) => {
    const members = validateGroupMembersInput(input);
    const guard = guardFor(context, id);
    const observation = guard.membersObservation;
    const generation = cacheGeneration(context);
    const raw = await getRawAgent(context, id);
    if (raw.archived_at && !guard.archived) markArchived(context, id, raw.archived_at);
    const archived = Boolean(raw.archived_at) || archivedLocally(context, id);
    const confirmed = !archived && guard.membersObservation === observation && observation !== undefined
      && sameIdSet(observation.members, members)
      && (generation === null || cacheGeneration(context) === generation)
      && matchesMembersObservation(raw, id, observation);
    const bot = resolveMembers(context, normalizeAgent(raw));
    if (confirmed) {
      try { context.cache.upsertBot(bot); } catch { context.cacheWarning?.(); }
    }
    return { bot, archived, confirmed };
  };
  const getBotModel = async (context, id) => {
    if (archivedLocally(context, id)) throw new AppError('BOT_ARCHIVED');
    const raw = await getRawAgent(context, id);
    if (raw.archived_at) { markArchived(context, id, raw.archived_at); throw new AppError('BOT_ARCHIVED'); }
    if (archivedLocally(context, id)) throw new AppError('BOT_ARCHIVED');
    if (isGroupAgent(raw)) throw new AppError('INVALID_INPUT');
    return { model: parseAgentModel(raw.model) };
  };
  const matchesModelObservation = (agent, id, observation) => {
    if (!observation || agent?.id !== id || agent.archived_at || !Number.isSafeInteger(agent.version)
      || agent.version < observation.version || !observation.noWrite && agent.version === observation.version) return false;
    if (isGroupAgent(agent)) return false;
    return sameAgentModel(agent.model, observation.target);
  };
  // User-facing single-chat Bot model switcher (v21): validates exact catalog modelId, selects
  // the largest context window tier, updates Agent with OCC version, and returns cloudModel so
  // runtime can hot-patch the active Session. Group Bots are rejected with INVALID_INPUT.
  const setBotModel = async (context, id, input) => {
    const modelId = validateBotModelInput(input);
    assertCurrent(context);
    const guard = guardFor(context, id);
    if (archivedLocally(context, id)) throw new AppError('BOT_ARCHIVED');
    // Same metadata mutex as rename/group/members/vaults: never blocks Session creation, sending or SSE.
    if (guard.metadataMutation || guard.archiveMutation || guard.unknown) throw new AppError('BOT_UPDATE_CONFLICT');
    const mutation = {};
    guard.metadataMutation = mutation;
    try {
      const raw = await getRawAgent(context, id);
      assertCurrent(context);
      if (raw.archived_at) { markArchived(context, id, raw.archived_at); throw new AppError('BOT_ARCHIVED'); }
      if (archivedLocally(context, id)) throw new AppError('BOT_ARCHIVED');
      if (isGroupAgent(raw)) throw new AppError('INVALID_INPUT');
      if (!Number.isSafeInteger(raw.version) || raw.version <= 0) throw new AppError('CLOUD_ERROR');
      const catalog = await context.client.listModels();
      assertCurrent(context);
      const choice = resolveModelChoice(catalog, modelId);
      const noWrite = sameAgentModel(raw.model, choice.model);
      const observation = { modelId, target: choice.model, version: raw.version, noWrite };
      guard.modelObservation = observation;
      let updated = raw;
      if (!noWrite) {
        const confirmedUpdate = candidate => matchesModelObservation(candidate, id, observation);
        try {
          updated = await context.client.updateAgentModel(id, choice.cloud, raw.version);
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
      }
      return { model: parseAgentModel(updated.model) ?? choice.model, cloudModel: choice.cloud };
    } finally { if (guard.metadataMutation === mutation) guard.metadataMutation = false; }
  };
  const checkBotModel = async (context, id, input) => {
    const modelId = validateBotModelInput(input);
    const guard = guardFor(context, id);
    const observation = guard.modelObservation;
    const raw = await getRawAgent(context, id);
    if (isGroupAgent(raw)) throw new AppError('INVALID_INPUT');
    if (raw.archived_at && !guard.archived) markArchived(context, id, raw.archived_at);
    const archived = Boolean(raw.archived_at) || archivedLocally(context, id);
    const confirmed = !archived && guard.modelObservation === observation && observation?.modelId === modelId
      && matchesModelObservation(raw, id, observation);
    return { model: parseAgentModel(raw.model), archived, confirmed };
  };
  // Issue #114: move one existing Bot to a model. Internal core only (no HTTP route, not in
  // the runtime operation table): used by batch model migration. It shares the metadata
  // mutex with rename/group/skills/memory/vault and, like them, never takes withBotMutation, so
  // Session creation, sending and live streams are not blocked. QCA Sessions keep their
  // creation-time Agent snapshot: the new Agent version only applies to Sessions created later.
  const modelShape = model => model !== null && typeof model === 'object' && !Array.isArray(model)
    && typeof model.id === 'string' && model.id.length > 0
    && Number.isSafeInteger(model.context_window) && model.context_window > 0;
  const updateBotModel = async (context, id, { model, dryRun = false } = {}) => {
    assertCurrent(context);
    if (model !== undefined && !modelShape(model)) throw new AppError('MODEL_UNAVAILABLE');
    const guard = guardFor(context, id);
    if (archivedLocally(context, id)) throw new AppError('BOT_ARCHIVED');
    if (guard.metadataMutation || guard.archiveMutation || guard.unknown) throw new AppError('BOT_UPDATE_CONFLICT');
    const mutation = {};
    guard.metadataMutation = mutation;
    try {
      // Without a pre-validated model the current PAT catalog decides: a missing or disabled
      // model, or an unsupported tier, fails here with zero Agent writes.
      const target = model === undefined
        ? validateDefaultModel(await context.client.listModels())
        : { id: model.id, context_window: model.context_window };
      assertCurrent(context);
      const raw = await getRawAgent(context, id);
      assertCurrent(context);
      if (raw.archived_at) { markArchived(context, id, raw.archived_at); throw new AppError('BOT_ARCHIVED'); }
      if (archivedLocally(context, id)) throw new AppError('BOT_ARCHIVED');
      if (!Number.isSafeInteger(raw.version) || raw.version <= 0) throw new AppError('CLOUD_ERROR');
      const persist = agent => {
        assertCurrent(context);
        const bot = resolveMembers(context, normalizeAgent(agent));
        try { context.cache.upsertBot(bot); } catch { context.cacheWarning?.(); }
        return bot;
      };
      const base = { bot: null, version: raw.version };
      // Already on the exact target configuration: no cloud write.
      if (matchesAgentModel(raw.model, target)) {
        return { ...base, bot: persist(raw), status: 'skipped', reason: 'already_target_model' };
      }
      if (dryRun) return { ...base, bot: persist(raw), status: 'planned', previousModel: raw.model ?? null, model: target };
      // The model write must leave every other Agent field exactly as read before it.
      const sameEntries = (left, right, keyOf) => Array.isArray(left) && Array.isArray(right)
        && left.length === right.length && left.every((entry, index) => keyOf(entry) === keyOf(right[index]));
      const toolKey = tool => tool !== null && typeof tool === 'object' ? JSON.stringify([tool.type ?? null, tool.name ?? null]) : JSON.stringify(tool) ?? String(tool);
      const skillKey = skill => skill !== null && typeof skill === 'object' ? JSON.stringify([skill.type ?? null, skill.skill_id ?? null]) : JSON.stringify(skill) ?? String(skill);
      const sameMetadata = (left, right) => {
        if (!left || typeof left !== 'object' || Array.isArray(left) || !right || typeof right !== 'object' || Array.isArray(right)) return false;
        const keys = Object.keys(left);
        return keys.length === Object.keys(right).length && keys.every(key => Object.hasOwn(right, key) && right[key] === left[key]);
      };
      const preserved = agent => agent.name === raw.name
        && (!Object.hasOwn(raw, 'description') || agent.description === raw.description)
        && (!Object.hasOwn(raw, 'system') || agent.system === raw.system)
        && (!Object.hasOwn(raw, 'metadata') || sameMetadata(raw.metadata, agent.metadata))
        && (!Object.hasOwn(raw, 'tools') || sameEntries(raw.tools, agent.tools, toolKey))
        && (!Object.hasOwn(raw, 'skills') || sameEntries(raw.skills, agent.skills, skillKey))
        && isGroupAgent(agent) === isGroupAgent(raw)
        && (!isGroupAgent(raw) || sameIdSet(groupRosterIds(agent), groupRosterIds(raw)))
        && ['description', 'metadata', 'archived_at'].every(key => !Object.hasOwn(raw, key) || Object.hasOwn(agent, key));
      const confirmed = agent => agent?.id === id && !agent.archived_at
        && Number.isSafeInteger(agent.version) && agent.version > raw.version
        && matchesAgentModel(agent.model, target) && preserved(agent);
      let updated, confirmedViaRead = false;
      try {
        assertCurrent(context);
        updated = await context.client.updateAgentModel(id, target, raw.version);
        assertCurrent(context);
        if (!confirmed(updated)) throw new AppError('UPDATE_OUTCOME_UNKNOWN');
      } catch (error) {
        assertCurrent(context);
        // Definite upstream answers (409 conflict, 404, 429, ...) surface as they are; never retried.
        if (error.code !== 'UPDATE_OUTCOME_UNKNOWN') throw error;
        // Unknown outcome: one read-only check, never a replay of the POST.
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
        confirmedViaRead = true;
      }
      return { bot: persist(updated), status: 'updated', previousVersion: raw.version, version: updated.version,
        model: target, confirmedViaRead };
    } finally { if (guard.metadataMutation === mutation) guard.metadataMutation = false; }
  };
  // Issue #114: batch model migration over every unarchived managed Bot (chat and group).
  // Agents without the qoderbot_ (chat) / qoder-group_ (group, Issue #130) prefix and archived
  // Bots are never touched. Runs only on an
  // explicit operator invocation (scripts/migrate-bot-model.mjs); startup recovery and
  // configuration sync stay strictly read-only and never call this.
  const migrateBotModels = async (context, { modelConfig = DEFAULT_AGENT_MODEL, dryRun = false, skipRunning = false } = {}) => {
    assertCurrent(context);
    // Catalog gate first: on failure nothing is listed, read or written.
    const target = validateDefaultModel(await context.client.listModels(), modelConfig);
    assertCurrent(context);
    const agents = await collectPages(page => context.client.listAgents(page), context);
    const summary = { dryRun: dryRun === true, targetModel: target,
      totals: { scanned: agents.length, eligible: 0, updated: 0, planned: 0, skipped: 0, failed: 0 },
      updated: [], planned: [], skipped: [], failed: [] };
    const label = agent => {
      let bot = null;
      try { bot = normalizeAgent(agent); } catch { /* A malformed entry is reported below by its error code. */ }
      return { botId: agent.id, name: bot?.name ?? null, kind: isGroupAgent(agent) ? 'group' : 'chat' };
    };
    const running = async agent => {
      if (!skipRunning) return false;
      const sessions = await collectPages(page => context.client.listSessions(agent.id, page, { includeArchived: true }), context);
      return sessions.some(session => !['idle', 'terminated'].includes(session.status) || isSessionPending(context, session.id));
    };
    for (const agent of agents) {
      if (!isManagedAgent(agent) || typeof agent.id !== 'string' || !agent.id || agent.archived_at) continue;
      const entry = label(agent);
      if (archivedLocally(context, agent.id)) { summary.totals.eligible++; summary.skipped.push({ ...entry, reason: 'BOT_ARCHIVED' }); summary.totals.skipped++; continue; }
      summary.totals.eligible++;
      try {
        if (await running(agent)) throw new AppError('BOT_BUSY');
        const result = await updateBotModel(context, agent.id, { model: target, dryRun: dryRun === true });
        if (result.status === 'updated') { summary.totals.updated++; summary.updated.push({ ...entry, previousVersion: result.previousVersion, version: result.version, confirmedViaRead: result.confirmedViaRead }); }
        else if (result.status === 'planned') { summary.totals.planned++; summary.planned.push({ ...entry, version: result.version, previousModel: result.previousModel }); }
        else { summary.totals.skipped++; summary.skipped.push({ ...entry, reason: result.reason }); }
      } catch (error) {
        // Account or configuration level failures stop the whole batch; everything else is
        // isolated per Bot. Only the error code is retained: no bodies, no credentials.
        if (['PAT_INVALID', 'PAT_REQUIRED', 'CLOUD_FORBIDDEN', 'CONFIG_CHANGED'].includes(error?.code)) throw error;
        // A live session under skipRunning is a deliberate pass, not a failure.
        if (skipRunning && error?.code === 'BOT_BUSY') {
          summary.totals.skipped++;
          summary.skipped.push({ ...entry, reason: 'BOT_BUSY' });
          continue;
        }
        summary.totals.failed++;
        summary.failed.push({ ...entry, code: error?.code ?? 'CLOUD_ERROR', retryable: error?.retryable === true });
      }
    }
    return summary;
  };
  // Issue #148: bring an existing single-chat Bot's cloud Agent up to the relay tools so
  // Sessions created afterwards inherit them. Called only from the send / explicit-start paths;
  // configure, startup recovery and metadata sync stay read-only. Shares the metadata mutex
  // (never blocks Session creation, sending or live streams) and the OCC version.
  const ensureBotRelayTools = async (context, id) => {
    assertCurrent(context);
    if (archivedLocally(context, id)) return { status: 'skipped' };
    const guard = guardFor(context, id);
    if (guard.metadataMutation || guard.archiveMutation || guard.unknown) return { status: 'skipped' };
    const mutation = {};
    guard.metadataMutation = mutation;
    try {
      const raw = await getRawAgent(context, id);
      assertCurrent(context);
      if (raw.archived_at) { markArchived(context, id, raw.archived_at); return { status: 'skipped' }; }
      if (archivedLocally(context, id) || isGroupAgent(raw) || !isManagedAgent(raw)) return { status: 'skipped' };
      const missing = missingRelayTools(raw.tools);
      if (!missing.length) return { status: 'skipped' };
      if (!Number.isSafeInteger(raw.version) || raw.version <= 0) throw new AppError('CLOUD_ERROR');
      const tools = mergeRelayTools(raw.tools);
      const before = Array.isArray(raw.tools) ? raw.tools : [];
      // The write may only add the missing tools: every earlier entry stays identical and in
      // place, and the version moves exactly once.
      const confirmed = agent => agent?.id === id && !agent.archived_at && Array.isArray(agent.tools)
        && agent.tools.length === tools.length
        && agent.tools.every((entry, index) => JSON.stringify(entry) === JSON.stringify(tools[index]))
        && before.every((entry, index) => JSON.stringify(agent.tools[index]) === JSON.stringify(entry))
        && Number.isSafeInteger(agent.version) && agent.version > raw.version;
      let updated;
      try {
        updated = await context.client.updateAgentTools(id, tools, raw.version);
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
      try { context.cache.upsertBot(resolveMembers(context, normalizeAgent(updated))); } catch { context.cacheWarning?.(); }
      return { status: 'updated', missing: missing.map(tool => tool.name) };
    } finally { if (guard.metadataMutation === mutation) guard.metadataMutation = false; }
  };
  return {
    deleteBot, updateBotName, checkBotName, updateBotGroup, checkBotGroup, bindBotSkill, bindBotMemoryStore, updateBotVaults, checkBotVaults, getBotState, withBotMutation, assertAvailable, assertLive, holdBot, archivedLocally, listBots, listModels, getBotModel, setBotModel, checkBotModel, createBot,
    createGroupBot, getGroupMembers, updateGroupMembers, checkGroupMembers,
    reserveSession, isSessionPending, ensureBotRelayTools, updateBotModel, migrateBotModels, withMetadataMutation,
    registerBotStream(context, id, stop) {
      if (archivedLocally(context, id)) throw new AppError('BOT_ARCHIVED');
      const guard = guardFor(context, id);
      guard.streams.add(stop);
      return () => guard.streams.delete(stop);
    },
    shutdown() { guards.clear(); pendingSessions.clear(); },
  };
}
