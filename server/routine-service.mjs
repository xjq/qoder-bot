import { AppError, asAppError, isTransient } from './errors.mjs';
import { ROUTINE_TOOL_NAME } from './bot-format.mjs';
import { ensureDefaultEnvironment as defaultEnsure } from './environment-service.mjs';
import { assertCurrent, cloudPage, collectPages, cacheGeneration, writeCache } from './sync-service.mjs';

const CRON_FIELD = /^[0-9*/,\-]+$/;
const INPUT_FIELDS = new Set(['name', 'content', 'cron', 'timezone']);
const UPDATE_FIELDS = new Set(['content', 'cron', 'timezone']);
const OPERATIONS = new Set(['update', 'pause', 'resume', 'archive']);
const EXPLICIT_CODES = new Set(['INVALID_INPUT', 'CLOUD_FORBIDDEN', 'ROUTINE_NOT_FOUND', 'PAT_INVALID',
  'PAT_REQUIRED', 'CONFIG_CHANGED', 'BOT_ARCHIVED']);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const cloudError = () => new AppError('CLOUD_ERROR');
const characterCount = value => [...value].length;

function routineInput(value, fields) {
  if (!object(value) || Reflect.ownKeys(value).some(key => typeof key !== 'string' || !fields.has(key))) {
    throw new AppError('INVALID_INPUT');
  }
  return value;
}

function routineName(value) {
  if (typeof value !== 'string' || !value.isWellFormed() || /\p{Cc}/u.test(value)) throw new AppError('INVALID_INPUT');
  const name = value.trim();
  if (!name || characterCount(name) > 256) throw new AppError('INVALID_INPUT');
  return name;
}

function routineContent(value) {
  if (typeof value !== 'string' || !value.isWellFormed() || value.includes('\0') || !value.trim()
    || characterCount(value) > 20000) throw new AppError('INVALID_INPUT');
  return value;
}

function routineCron(value) {
  if (typeof value !== 'string') throw new AppError('INVALID_INPUT');
  const cron = value.trim().split(/\s+/).join(' ');
  const parts = cron.split(' ');
  if (cron.length > 64 || parts.length !== 5 || parts.some(part => !part || part.length > 32 || !CRON_FIELD.test(part))) {
    throw new AppError('INVALID_INPUT');
  }
  return cron;
}

function routineTimezone(value) {
  if (typeof value !== 'string' || !value.isWellFormed() || /\p{Cc}/u.test(value)) throw new AppError('INVALID_INPUT');
  const timezone = value.trim();
  if (!timezone || timezone.length > 100) throw new AppError('INVALID_INPUT');
  try { new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(0); } catch { throw new AppError('INVALID_INPUT'); }
  return timezone;
}

function validateCreateInput(value) {
  routineInput(value, INPUT_FIELDS);
  for (const key of INPUT_FIELDS) if (!Object.hasOwn(value, key)) throw new AppError('INVALID_INPUT');
  return { name: routineName(value.name), content: routineContent(value.content),
    cron: routineCron(value.cron), timezone: routineTimezone(value.timezone) };
}

function validateUpdateInput(value) {
  routineInput(value, UPDATE_FIELDS);
  if (!Reflect.ownKeys(value).length) throw new AppError('INVALID_INPUT');
  const fields = {};
  if (Object.hasOwn(value, 'content')) fields.content = routineContent(value.content);
  if (Object.hasOwn(value, 'cron')) fields.cron = routineCron(value.cron);
  if (Object.hasOwn(value, 'timezone')) fields.timezone = routineTimezone(value.timezone);
  return fields;
}

function toolEventId(value) {
  if (typeof value !== 'string' || !value || value.length > 512 || /[\r\n\0]/.test(value)) throw new AppError('INVALID_INPUT');
  return value;
}

function deploymentContent(raw) {
  if (!Array.isArray(raw.initial_events)) throw cloudError();
  const blocks = [];
  for (const event of raw.initial_events) {
    if (!object(event) || event.type !== 'user.message' || !Array.isArray(event.content)) continue;
    for (const block of event.content) {
      if (object(block) && block.type === 'text' && typeof block.text === 'string') blocks.push(block.text);
    }
  }
  return blocks.join('');
}

// The only upstream object the shared core trusts: exact Agent ownership plus
// the proven schedule/projection fields; unknown fields stay out of the projection.
function normalizeDeployment(raw) {
  if (!object(raw) || typeof raw.id !== 'string' || !raw.id || typeof raw.name !== 'string') throw cloudError();
  const agentId = typeof raw.agent === 'string' ? raw.agent : raw.agent?.id;
  if (typeof agentId !== 'string' || !agentId) throw cloudError();
  const archivedAt = raw.archived_at ?? null;
  if (archivedAt !== null && (typeof archivedAt !== 'string' || !archivedAt)) throw cloudError();
  if (!['active', 'paused'].includes(raw.status)) throw cloudError();
  if (typeof raw.updated_at !== 'string' || !raw.updated_at) throw cloudError();
  const schedule = raw.schedule;
  if (!object(schedule) || schedule.type !== 'cron' || typeof schedule.expression !== 'string'
    || typeof schedule.timezone !== 'string' || !Array.isArray(schedule.upcoming_runs_at)
    || schedule.upcoming_runs_at.some(value => typeof value !== 'string')) throw cloudError();
  const enabled = raw.status === 'active';
  return {
    id: raw.id, agentId, archivedAt, enabled,
    metadata: object(raw.metadata) && Object.values(raw.metadata).every(value => typeof value === 'string') ? raw.metadata : {},
    routine: { id: raw.id, name: raw.name, content: deploymentContent(raw),
      cron: schedule.expression, timezone: schedule.timezone, enabled,
      updatedAt: raw.updated_at, upcomingRunsAt: schedule.upcoming_runs_at.slice(0, 20) },
  };
}

export function createRoutineService({ botService, ensureDefaultEnvironment = defaultEnsure } = {}) {
  const locks = new Map(), creating = new Map(), dirtyBots = new Set(), archivedIds = new Set();
  const botKey = (context, botId) => JSON.stringify([context.cache.id, botId]);
  const routineKey = (context, routineId) => JSON.stringify([context.cache.id, routineId]);
  const explicit = error => EXPLICIT_CODES.has(asAppError(error).code);
  const readClient = (context, action) => context.withFreshClient ? context.withFreshClient(action) : action(context.client);
  // Same-client writes to one routine are serialized; cross-client overwrite detection is not claimed.
  const serialize = (context, routineId, action) => {
    const key = JSON.stringify([context.cache.id, routineId]);
    const previous = locks.get(key) ?? Promise.resolve();
    const run = previous.catch(() => {}).then(action);
    locks.set(key, run);
    const clear = () => { if (locks.get(key) === run) locks.delete(key); };
    run.then(clear, clear);
    return run;
  };
  const getRaw = async (context, routineId, client = context.client) => {
    assertCurrent(context);
    const raw = await client.getDeployment(routineId);
    assertCurrent(context);
    const normalized = normalizeDeployment(raw);
    if (normalized.id !== routineId) throw cloudError();
    return normalized;
  };
  const readOwned = async (context, botId, routineId) => {
    const normalized = await getRaw(context, routineId);
    if (normalized.agentId !== botId || normalized.archivedAt) throw new AppError('ROUTINE_NOT_FOUND');
    return normalized;
  };
  const readFresh = async (context, routineId) => {
    try { return await readClient(context, client => getRaw(context, routineId, client)); }
    catch (error) {
      assertCurrent(context);
      if (explicit(error)) throw asAppError(error);
      return null;
    }
  };
  const listDefaultIds = async (context, botId) => {
    const pages = await readClient(context, client => collectPages(page => client.listDeployments(botId, page), context));
    const ids = new Set();
    for (const raw of pages) {
      let normalized;
      try { normalized = normalizeDeployment(raw); } catch { continue; }
      if (normalized.agentId === botId && !normalized.archivedAt) ids.add(normalized.id);
    }
    return ids;
  };
  const readbackCreate = async (context, botId, operationId, name) => {
    try {
      return await readClient(context, async client => {
        const pages = await collectPages(page => client.listDeployments(botId, page, { includeArchived: true }), context);
        const normalizedPages = [];
        for (const raw of pages) {
          try { normalizedPages.push(normalizeDeployment(raw)); } catch { /* Unrelated malformed rows are not evidence. */ }
        }
        const owned = normalizedPages.filter(item => item.agentId === botId);
        const matches = owned.filter(item => item.metadata.qoderbot_routine_op === operationId);
        if (matches.length === 1) return matches[0];
        if (matches.length > 1) return null;
        // Only fall back to a unique name when the cloud exposes no association metadata at all;
        // otherwise a pre-existing same-name deployment could be mistaken for this create.
        if (!name || owned.some(item => Object.hasOwn(item.metadata, 'qoderbot_routine_op'))) return null;
        const byName = owned.filter(item => item.routine.name === name);
        return byName.length === 1 ? byName[0] : null;
      });
    } catch (error) {
      assertCurrent(context);
      if (explicit(error)) throw asAppError(error);
      return null;
    }
  };
  const listRoutines = async (context, botId, page = null) => {
    await botService.assertLive(context, botId);
    const scope = JSON.stringify(['routines', botId, page]);
    const generation = cacheGeneration(context);
    const key = botKey(context, botId);
    try {
      const raw = cloudPage(await context.client.listDeployments(botId, page));
      assertCurrent(context);
      const items = [];
      for (const value of raw.data) {
        const normalized = normalizeDeployment(value);
        if (normalized.agentId !== botId || normalized.archivedAt) continue;
        if (archivedIds.has(routineKey(context, normalized.id))) continue;
        items.push(normalized.routine);
      }
      const result = { items, nextPage: raw.nextPage,
        cache: { source: 'cloud', syncedAt: new Date().toISOString(), stale: false } };
      writeCache(context, generation, cache => cache.savePage(scope, result));
      dirtyBots.delete(key);
      return result;
    } catch (error) {
      assertCurrent(context);
      if (!isTransient(error)) throw error;
      context.markStale?.();
      if (botService.archivedLocally(context, botId)) throw new AppError('BOT_ARCHIVED');
      // A confirmed write invalidates fallback pages; stale data must not resurrect old fields.
      if (dirtyBots.has(key)) throw error;
      const cached = context.cache.readPage(scope);
      if (!cached) throw error;
      return {
        ...cached,
        items: (cached.items ?? []).filter(routine => !archivedIds.has(routineKey(context, routine.id))),
        cache: { source: 'cache', syncedAt: cached.cache?.syncedAt ?? null, stale: true },
      };
    }
  };
  const getRoutine = async (context, botId, routineId) => {
    const normalized = await readOwned(context, botId, routineId);
    return { routine: normalized.routine };
  };
  const createFromToolCall = async (context, botId, call) => {
    if (!object(call) || call.name !== ROUTINE_TOOL_NAME) throw new AppError('INVALID_INPUT');
    const operationId = toolEventId(call.id);
    const fields = validateCreateInput(call.input);
    const key = JSON.stringify([context.cache.id, context.revision, botId, operationId]);
    const existing = creating.get(key);
    if (existing) { const result = await existing; assertCurrent(context); return result; }
    const promise = (async () => {
      await botService.assertLive(context, botId);
      const environment = await ensureDefaultEnvironment(context);
      assertCurrent(context);
      let normalized;
      try {
        const raw = await context.client.createDeployment({
          name: fields.name, agent: botId, environment_id: environment.id,
          schedule: { type: 'cron', expression: fields.cron, timezone: fields.timezone },
          initial_events: [{ type: 'user.message', content: [{ type: 'text', text: fields.content }] }],
          metadata: { qoderbot_routine_op: operationId },
        });
        assertCurrent(context);
        try { normalized = normalizeDeployment(raw); } catch { throw new AppError('CREATE_OUTCOME_UNKNOWN'); }
        if (normalized.agentId !== botId || normalized.archivedAt || normalized.routine.name !== fields.name
          || normalized.routine.content !== fields.content || normalized.routine.cron !== fields.cron
          || normalized.routine.timezone !== fields.timezone) throw new AppError('CREATE_OUTCOME_UNKNOWN');
      } catch (error) {
        assertCurrent(context);
        if (explicit(error)) throw asAppError(error);
        // QCA has no create idempotency: read back once, never replay the create.
        normalized = await readbackCreate(context, botId, operationId, fields.name);
        if (!normalized) throw new AppError('CREATE_OUTCOME_UNKNOWN');
      }
      dirtyBots.add(botKey(context, botId));
      return normalized.routine;
    })();
    creating.set(key, promise);
    try { const result = await promise; assertCurrent(context); return result; }
    finally { if (creating.get(key) === promise) creating.delete(key); }
  };
  const updateRoutine = async (context, botId, routineId, input) => {
    const fields = validateUpdateInput(input);
    await botService.assertLive(context, botId);
    return serialize(context, routineId, async () => {
      const current = await readOwned(context, botId, routineId);
      const content = fields.content ?? current.routine.content;
      const cron = fields.cron ?? current.routine.cron;
      const timezone = fields.timezone ?? current.routine.timezone;
      if (content === current.routine.content && cron === current.routine.cron && timezone === current.routine.timezone) {
        return current.routine;
      }
      const patch = {};
      if (content !== current.routine.content) {
        patch.initial_events = [{ type: 'user.message', content: [{ type: 'text', text: content }] }];
      }
      if (cron !== current.routine.cron || timezone !== current.routine.timezone) {
        patch.schedule = { type: 'cron', expression: cron, timezone };
      }
      try { await context.client.updateDeployment(routineId, patch); assertCurrent(context); }
      catch (error) {
        assertCurrent(context);
        if (explicit(error)) throw asAppError(error);
      }
      // QCA has no deployment version: the only authority is a fresh read of target fields and updated_at.
      const confirmed = await readFresh(context, routineId);
      if (!confirmed || confirmed.agentId !== botId || confirmed.archivedAt
        || confirmed.routine.content !== content || confirmed.routine.cron !== cron
        || confirmed.routine.timezone !== timezone || confirmed.routine.updatedAt === current.routine.updatedAt) {
        throw new AppError('UPDATE_OUTCOME_UNKNOWN');
      }
      dirtyBots.add(botKey(context, botId));
      return confirmed.routine;
    });
  };
  const setEnabled = (context, botId, routineId, enabled) => {
    return botService.assertLive(context, botId).then(() => serialize(context, routineId, async () => {
      const current = await readOwned(context, botId, routineId);
      if (current.routine.enabled === enabled) return current.routine;
      try {
        await (enabled ? context.client.unpauseDeployment(routineId) : context.client.pauseDeployment(routineId));
        assertCurrent(context);
      } catch (error) {
        assertCurrent(context);
        if (explicit(error)) throw asAppError(error);
      }
      // Resume is scheduled by the cloud from the current time; no local back-fill of paused runs.
      const confirmed = await readFresh(context, routineId);
      if (!confirmed || confirmed.agentId !== botId || confirmed.archivedAt || confirmed.routine.enabled !== enabled) {
        throw new AppError('UPDATE_OUTCOME_UNKNOWN');
      }
      dirtyBots.add(botKey(context, botId));
      return confirmed.routine;
    }));
  };
  const archiveRoutine = async (context, botId, routineId) => {
    await botService.assertLive(context, botId);
    return serialize(context, routineId, async () => {
      let current;
      try { current = await getRaw(context, routineId); }
      catch (error) { assertCurrent(context); throw asAppError(error); }
      if (current.agentId !== botId) throw new AppError('ROUTINE_NOT_FOUND');
      if (!current.archivedAt) {
        let archived = null;
        try {
          const raw = await context.client.archiveDeployment(routineId);
          assertCurrent(context);
          try { archived = normalizeDeployment(raw); } catch { archived = null; }
          if (archived && (archived.id !== routineId || archived.agentId !== botId)) archived = null;
        } catch (error) {
          assertCurrent(context);
          if (explicit(error) && error.code !== 'ROUTINE_NOT_FOUND') throw asAppError(error);
        }
        if (!archived || !archived.archivedAt) archived = await readFresh(context, routineId);
        // Only archived_at plus an empty future schedule plus default-list hiding prove deletion.
        if (!archived || archived.id !== routineId || archived.agentId !== botId
          || !archived.archivedAt || archived.routine.upcomingRunsAt.length) throw new AppError('DELETE_OUTCOME_UNKNOWN');
      }
      let visible;
      try { visible = await listDefaultIds(context, botId); }
      catch (error) {
        assertCurrent(context);
        if (explicit(error)) throw asAppError(error);
        throw new AppError('DELETE_OUTCOME_UNKNOWN');
      }
      if (visible.has(routineId)) throw new AppError('DELETE_OUTCOME_UNKNOWN');
      archivedIds.add(routineKey(context, routineId));
      dirtyBots.add(botKey(context, botId));
      return { routineId, archived: true };
    });
  };
  const checkRoutineCreate = async (context, botId, operationId, name) => {
    toolEventId(operationId);
    const found = await readbackCreate(context, botId, operationId, name === undefined ? undefined : routineName(name));
    return found ? { status: 'confirmed', routine: found.routine } : { status: 'unknown', routine: null };
  };
  const checkRoutine = async (context, botId, routineId, input) => {
    if (!object(input) || typeof input.operation !== 'string' || !OPERATIONS.has(input.operation)) throw new AppError('INVALID_INPUT');
    const targets = {};
    if (Object.hasOwn(input, 'content')) targets.content = routineContent(input.content);
    if (Object.hasOwn(input, 'cron')) targets.cron = routineCron(input.cron);
    if (Object.hasOwn(input, 'timezone')) targets.timezone = routineTimezone(input.timezone);
    if (input.baselineUpdatedAt !== undefined && (typeof input.baselineUpdatedAt !== 'string' || !input.baselineUpdatedAt
      || input.baselineUpdatedAt.length > 100)) throw new AppError('INVALID_INPUT');
    if (input.operation === 'update' && !Reflect.ownKeys(targets).length) throw new AppError('INVALID_INPUT');
    const confirmed = await readFresh(context, routineId);
    if (!confirmed || confirmed.agentId !== botId) return { status: 'unknown', routine: null };
    if (input.operation === 'archive') return { status: confirmed.archivedAt ? 'confirmed' : 'unknown', routine: null };
    if (confirmed.archivedAt) return { status: 'unknown', routine: null };
    if (input.operation === 'pause' || input.operation === 'resume') {
      const expected = input.operation === 'resume';
      return { status: confirmed.routine.enabled === expected ? 'confirmed' : 'unknown', routine: confirmed.routine };
    }
    const fieldsMatch = (targets.content === undefined || targets.content === confirmed.routine.content)
      && (targets.cron === undefined || targets.cron === confirmed.routine.cron)
      && (targets.timezone === undefined || targets.timezone === confirmed.routine.timezone);
    const advanced = typeof input.baselineUpdatedAt === 'string' && confirmed.routine.updatedAt !== input.baselineUpdatedAt;
    return { status: fieldsMatch && advanced ? 'confirmed' : 'unknown', routine: confirmed.routine };
  };
  return { toolName: ROUTINE_TOOL_NAME, listRoutines, getRoutine, createFromToolCall, updateRoutine,
    pauseRoutine: (context, botId, routineId) => setEnabled(context, botId, routineId, false),
    resumeRoutine: (context, botId, routineId) => setEnabled(context, botId, routineId, true),
    archiveRoutine, checkRoutineCreate, checkRoutine,
    shutdown() { locks.clear(); creating.clear(); dirtyBots.clear(); archivedIds.clear(); } };
}