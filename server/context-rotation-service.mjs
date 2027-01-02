import { AppError, asAppError } from './errors.mjs';
import { assertCurrent, cloudPage, normalizeSession } from './sync-service.mjs';
import { parseMemoryStorePointer, parseVaultIds } from './bot-format.mjs';
import { computeWatermark, measureMessages, WATERMARK_THRESHOLD } from './context-watermark.mjs';
import { ensureDefaultEnvironment as defaultEnsure } from './environment-service.mjs';

// C025: silent context watermark → async QCA Dream → copy-on-write pointer switch (C024)
// → safe idle session rotation. Internal capability only — no HTTP route, no context UI.
const DREAM_INSTRUCTIONS = '保留用户偏好、长期事实与长期上下文，剔除寒暄与一次性任务状态。';
const POLL_START_MS = 5000, POLL_MAX_MS = 60000, POLL_TOTAL_MS = 10 * 60000;
const FAILURE_COOLDOWN_MS = 30 * 60000, BUSY_COOLDOWN_MS = 60000;
const ABORT_CODES = new Set(['CONFIG_CHANGED', 'PAT_INVALID', 'PAT_REQUIRED', 'BOT_ARCHIVED']);
const DEFER_CODES = new Set(['SESSION_BUSY', 'BOT_BUSY']);

export function createContextRotationService({ botService, sessionService, memoryStoreService,
  createContext, ensureDefaultEnvironment = defaultEnsure, timing = {} } = {}) {
  const pollStartMs = timing.pollStartMs ?? POLL_START_MS;
  const pollMaxMs = timing.pollMaxMs ?? POLL_MAX_MS;
  const pollTotalMs = timing.pollTotalMs ?? POLL_TOTAL_MS;
  const failureCooldownMs = timing.failureCooldownMs ?? FAILURE_COOLDOWN_MS;
  const busyCooldownMs = timing.busyCooldownMs ?? BUSY_COOLDOWN_MS;
  const records = new Map(), notifiers = new Map(), tasks = new Set();
  let closed = false;
  const keyFor = (context, botId, sessionId) => JSON.stringify([context.cache.id, botId, sessionId]);
  const streamKeyFor = (context, sessionId) => JSON.stringify([context.cache.id, sessionId]);
  const delay = (ms, signal) => new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new AppError('CONFIG_CHANGED')); return; }
    const onAbort = () => { clearTimeout(timer); reject(new AppError('CONFIG_CHANGED')); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
  const track = promise => {
    const task = Promise.resolve(promise).catch(() => {});
    tasks.add(task);
    task.then(() => tasks.delete(task));
    return task;
  };
  const cooldown = (key, record, ms) => {
    if (closed) return;
    // Keep awaiting_idle/rotating across the cooldown so a half-done rotation stays recoverable.
    if (record.phase !== 'awaiting_idle' && record.phase !== 'rotating') record.phase = 'cooldown';
    record.cooldownUntil = Date.now() + ms;
    records.set(key, record);
  };

  // Read-only reconciliation after an unknown dream create: adopt only a unique dream whose
  // inputs reference this session. Never replay the create.
  const reconcileDream = async (context, sessionId) => {
    try {
      let page = null;
      const seen = new Set();
      const matches = [];
      do {
        const raw = cloudPage(await context.client.listDreams(page));
        assertCurrent(context);
        for (const item of raw.data) {
          if (item?.type !== 'dream' || typeof item.id !== 'string') continue;
          const sessions = Array.isArray(item.inputs)
            ? item.inputs.find(input => input?.type === 'sessions') : null;
          if (Array.isArray(sessions?.session_ids) && sessions.session_ids.includes(sessionId)) matches.push(item);
        }
        page = raw.nextPage;
        if (page && seen.has(page)) throw new AppError('CLOUD_ERROR');
        if (page) seen.add(page);
      } while (page);
      return matches.length === 1 ? matches[0] : null;
    } catch (error) {
      assertCurrent(context);
      if (ABORT_CODES.has(asAppError(error).code)) throw error;
      return null;
    }
  };
  // Read-only reconciliation after an unknown rotated-session create: the old session is
  // already archived, so a unique unarchived candidate is the adopted new session.
  const reconcileRotatedSession = async (context, botId) => {
    try {
      let page = null;
      const seen = new Set();
      const candidates = [];
      do {
        const raw = cloudPage(await context.client.listSessions(botId, page));
        assertCurrent(context);
        for (const item of raw.data) {
          let session;
          try { session = normalizeSession(item); } catch { continue; }
          if (session.botId !== botId) throw new AppError('CLOUD_ERROR');
          if (!session.archived && ['idle', 'running'].includes(session.status)) candidates.push(session);
        }
        page = raw.nextPage;
        if (page && seen.has(page)) throw new AppError('CLOUD_ERROR');
        if (page) seen.add(page);
      } while (page);
      return candidates.length === 1 ? candidates[0] : null;
    } catch (error) {
      assertCurrent(context);
      if (ABORT_CODES.has(asAppError(error).code)) throw error;
      return null;
    }
  };
  const notifyRotated = (context, botId, sessionId, newSessionId) => {
    const listeners = notifiers.get(streamKeyFor(context, sessionId));
    if (!listeners) return;
    for (const notify of [...listeners]) {
      try { notify({ botId, sessionId, newSessionId }); } catch { /* One closed stream must not block another. */ }
    }
  };
  const persistRotation = (context, botId, oldSessionId, newSession) => {
    try {
      context.cache.upsertSession(newSession);
      const old = context.cache.readSession(oldSessionId);
      if (old && !old.archived) context.cache.upsertSession({ ...old, archived: true, status: 'unavailable' });
    } catch { context.cacheWarning?.(); }
    notifyRotated(context, botId, oldSessionId, newSession.id);
  };
  const rotate = async (context, botId, sessionId, key, record) => {
    if (sessionService.isSessionBusy(context, sessionId) || botService.isSessionPending(context, sessionId)) return;
    const { session } = await sessionService.getSessionState(context, sessionId);
    if (session.archived) record.oldArchived = true;
    else if (session.status !== 'idle') return;
    record.phase = 'rotating';
    await botService.withBotMutation(context, botId, async () => {
      if (sessionService.isSessionBusy(context, sessionId) || botService.isSessionPending(context, sessionId)) {
        throw new AppError('SESSION_BUSY');
      }
      if (!record.oldArchived) {
        const fresh = await sessionService.getSessionState(context, sessionId);
        if (fresh.session.archived) record.oldArchived = true;
        else if (fresh.session.status !== 'idle') throw new AppError('SESSION_BUSY');
      }
      if (!record.oldArchived) {
        let archived;
        try {
          archived = await context.client.archiveSession(sessionId);
          assertCurrent(context);
          if (archived?.id !== sessionId || typeof archived.archived_at !== 'string' || !archived.archived_at) {
            throw new AppError('SESSION_ARCHIVE_OUTCOME_UNKNOWN');
          }
        } catch (error) {
          assertCurrent(context);
          if (asAppError(error).code !== 'SESSION_ARCHIVE_OUTCOME_UNKNOWN') throw error;
          const confirmed = await sessionService.getSessionState(context, sessionId).catch(() => null);
          if (!confirmed?.session?.archived) throw new AppError('SESSION_ARCHIVE_OUTCOME_UNKNOWN');
        }
        record.oldArchived = true;
      }
      let created = null;
      if (record.newSessionId) {
        created = normalizeSession(await context.client.getSession(record.newSessionId));
      } else {
        // A previous half-success may already have created the replacement: reconcile first.
        const adopted = await reconcileRotatedSession(context, botId);
        if (adopted) created = adopted;
      }
      if (!created) {
        const environment = await ensureDefaultEnvironment(context);
        assertCurrent(context);
        // C028: the replacement is a brand-new session — inject the bot's current vault binding
        // read fresh at creation time (bindings may have changed since the dream started).
        const agentRaw = await context.client.getAgent(botId);
        assertCurrent(context);
        if (agentRaw?.id !== botId) throw new AppError('CLOUD_ERROR');
        const vaultIds = parseVaultIds(agentRaw.metadata);
        let raw;
        try {
          // Rotated sessions never carry a welcome marker (session-lifecycle exception).
          raw = await context.client.createSession(botId, environment.id, {},
            [{ type: 'memory_store', memory_store_id: record.newStoreId }], vaultIds);
          assertCurrent(context);
          created = normalizeSession(raw);
          if (created.botId !== botId || created.environmentId !== environment.id || created.welcome !== undefined) {
            throw new AppError('CREATE_OUTCOME_UNKNOWN');
          }
        } catch (error) {
          assertCurrent(context);
          if (asAppError(error).code !== 'CREATE_OUTCOME_UNKNOWN') throw error;
          created = await reconcileRotatedSession(context, botId);
          if (!created) throw new AppError('CREATE_OUTCOME_UNKNOWN');
        }
      }
      record.newSessionId = created.id;
      persistRotation(context, botId, sessionId, created);
      records.delete(key);
    });
  };
  const rotationFailure = (key, record, error) => {
    const safe = asAppError(error);
    if (safe.code === 'BOT_ARCHIVED') { records.delete(key); return; }
    if (DEFER_CODES.has(safe.code)) return;
    cooldown(key, record, ABORT_CODES.has(safe.code) ? busyCooldownMs : failureCooldownMs);
  };
  const attemptRotation = async (context, botId, sessionId, key, record) => {
    if (record.active || closed) return;
    if (record.phase !== 'awaiting_idle' && record.phase !== 'rotating') return;
    if (record.cooldownUntil > Date.now()) return;
    record.active = true;
    try { await rotate(context, botId, sessionId, key, record); }
    catch (error) { rotationFailure(key, record, error); }
    finally { record.active = false; }
  };
  const runDreamTask = async (revision, botId, sessionId, key, record) => {
    let context;
    try { context = createContext({ revision }); }
    catch { records.delete(key); return; }
    try {
      const raw = await context.client.getAgent(botId);
      assertCurrent(context);
      if (raw?.id !== botId) throw new AppError('CLOUD_ERROR');
      if (raw.archived_at) throw new AppError('BOT_ARCHIVED');
      await botService.assertLive(context, botId);
      let storeId = parseMemoryStorePointer(raw.metadata);
      // Dreams require exactly one memory_store input (probe-verified): bind first via C024.
      if (!storeId) storeId = await memoryStoreService.ensureBinding(context, botId);
      assertCurrent(context);
      let dream;
      try {
        dream = await context.client.createDream({
          inputs: [
            { type: 'memory_store', memory_store_id: storeId },
            { type: 'sessions', session_ids: [sessionId] },
          ],
          instructions: DREAM_INSTRUCTIONS,
        });
        assertCurrent(context);
        if (typeof dream?.id !== 'string' || !dream.id.startsWith('drm_')) throw new AppError('DREAM_CREATE_OUTCOME_UNKNOWN');
        record.dreamId = dream.id;
      } catch (error) {
        const safe = asAppError(error);
        if (safe.code === 'DREAM_BUSY') { cooldown(key, record, busyCooldownMs); return; }
        if (safe.code !== 'DREAM_CREATE_OUTCOME_UNKNOWN') throw safe;
        const adopted = await reconcileDream(context, sessionId);
        if (!adopted) { cooldown(key, record, failureCooldownMs); return; }
        dream = adopted;
        record.dreamId = adopted.id;
      }
      const deadline = Date.now() + pollTotalMs;
      let interval = pollStartMs;
      let terminal = ['completed', 'failed', 'canceled'].includes(dream.status) ? dream : null;
      while (!terminal) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) { cooldown(key, record, failureCooldownMs); return; }
        await delay(Math.min(interval, remaining), context.signal);
        interval = Math.min(interval * 2, pollMaxMs);
        const got = await context.client.getDream(record.dreamId);
        assertCurrent(context);
        if (got?.id !== record.dreamId) throw new AppError('CLOUD_ERROR');
        if (['completed', 'failed', 'canceled'].includes(got.status)) terminal = got;
      }
      // failed(no_output) is a benign terminal state for trivial conversations: its output
      // store is empty and unmarked, so never switch the pointer or rotate on it.
      if (terminal.status !== 'completed') { cooldown(key, record, failureCooldownMs); return; }
      const newStoreId = Array.isArray(terminal.outputs)
        ? terminal.outputs.find(output => output?.type === 'memory_store'
          && typeof output.memory_store_id === 'string' && output.memory_store_id.startsWith('memstore_'))?.memory_store_id
        : null;
      if (!newStoreId) { cooldown(key, record, failureCooldownMs); return; }
      await memoryStoreService.switchBinding(context, botId, newStoreId, { expectedCurrentId: storeId });
      assertCurrent(context);
      record.phase = 'awaiting_idle';
      record.newStoreId = newStoreId;
      await attemptRotation(context, botId, sessionId, key, record);
    } catch (error) {
      const safe = asAppError(error);
      if (safe.code === 'BOT_ARCHIVED') { records.delete(key); return; }
      if (ABORT_CODES.has(safe.code)) {
        if (record.dreamId) cooldown(key, record, busyCooldownMs);
        else records.delete(key);
        return;
      }
      cooldown(key, record, failureCooldownMs);
    } finally { context.release(); }
  };
  // Stream taps: never throw into the chat stream, never expose watermark values to the UI.
  // Issue #149: session replacement after a Vault-binding change (MCP catalog enable/disable).
  // A session keeps the credentials of its creation-time snapshot; the replacement is created
  // from the Bot's current binding once the old session is confirmed idle with no in-flight send
  // or cancel. Live streams finish the switch from noteIdle; callers may retry with
  // flushVaultRotations. Never replays a write: every half-success is reconciled by reads.
  const requestVaultRotation = async (context, botId, sessionId) => {
    const key = keyFor(context, botId, sessionId);
    let record = records.get(key);
    if (!record) {
      record = { phase: 'awaiting_idle', reason: 'vault_change', dreamId: null, cooldownUntil: 0, oldArchived: false, newSessionId: null, newStoreId: null };
      records.set(key, record);
    }
    if (!record.active) {
      if (!record.newStoreId && !record.oldArchived) {
        // The replacement mounts the Bot's dedicated memory store (C024 pointer, bound once if absent).
        const raw = await context.client.getAgent(botId);
        assertCurrent(context);
        if (raw?.id !== botId) throw new AppError('CLOUD_ERROR');
        record.newStoreId = parseMemoryStorePointer(raw.metadata) ?? await memoryStoreService.ensureBinding(context, botId);
      }
      await attemptRotation(context, botId, sessionId, key, record);
    }
    const current = records.get(key);
    if (!current || current !== record) return 'rotated';
    return ['awaiting_idle', 'rotating'].includes(current.phase) ? 'rotation_pending' : 'rotation_failed';
  };
  const flushVaultRotations = context => {
    if (closed || !context.isCurrent()) return Promise.resolve();
    const revision = context.revision;
    const cacheId = context.cache.id;
    return Promise.all([...records].filter(([key, record]) => record.reason === 'vault_change'
      && ['awaiting_idle', 'rotating'].includes(record.phase) && JSON.parse(key)[0] === cacheId)
      .map(([key, record]) => (async () => {
        let taskContext;
        try { taskContext = createContext({ revision }); } catch { return; }
        try {
          const [, botId, sessionId] = JSON.parse(key);
          if (!record.active && !record.newStoreId && !record.oldArchived) {
            record.newStoreId = await memoryStoreService.ensureBinding(taskContext, botId);
          }
          await attemptRotation(taskContext, botId, sessionId, key, record);
        } catch { /* Retry on the next flush or idle signal; never surface into a caller. */ }
        finally { taskContext.release(); }
      })()));
  };
  // Read-only: is a Vault-change switch actually scheduled for this session? Callers must not
  // tell the user a session "will switch when idle" unless this is true.
  const hasVaultRotation = (context, botId, sessionId) => {
    const record = records.get(keyFor(context, botId, sessionId));
    return Boolean(record && record.reason === 'vault_change');
  };
  const noteMessages = (context, botId, sessionId) => {
    try {
      if (closed || !context.isCurrent()) return;
      const key = keyFor(context, botId, sessionId);
      const record = records.get(key);
      if (record && record.reason === 'vault_change') return;
      if (record) {
        if (record.phase === 'cooldown' && record.cooldownUntil <= Date.now()) records.delete(key);
        else {
          if ((record.phase === 'awaiting_idle' || record.phase === 'rotating') && record.cooldownUntil <= Date.now()) {
            noteIdle(context, botId, sessionId);
          }
          return;
        }
      }
      const watermark = computeWatermark(measureMessages(context.cache.listMessages(sessionId)) ?? {});
      if (!watermark || watermark.ratio < WATERMARK_THRESHOLD) return;
      const fresh = { phase: 'dreaming', dreamId: null, cooldownUntil: 0, oldArchived: false, newSessionId: null };
      records.set(key, fresh);
      track(runDreamTask(context.revision, botId, sessionId, key, fresh));
    } catch { /* Monitoring must never break the chat stream. */ }
  };
  const noteIdle = (context, botId, sessionId) => {
    try {
      if (closed || !context.isCurrent()) return;
      const key = keyFor(context, botId, sessionId);
      const record = records.get(key);
      if (!record || record.active || record.cooldownUntil > Date.now()) return;
      if (record.phase !== 'awaiting_idle' && record.phase !== 'rotating') return;
      const revision = context.revision;
      track((async () => {
        let taskContext;
        try { taskContext = createContext({ revision }); } catch { return; }
        try { await attemptRotation(taskContext, botId, sessionId, key, record); }
        finally { taskContext.release(); }
      })());
    } catch { /* Monitoring must never break the chat stream. */ }
  };
  return {
    noteMessages, noteIdle, requestVaultRotation, flushVaultRotations, hasVaultRotation,
    registerStream(context, sessionId, notify) {
      const key = streamKeyFor(context, sessionId);
      if (!notifiers.has(key)) notifiers.set(key, new Set());
      notifiers.get(key).add(notify);
      return () => { const set = notifiers.get(key); if (set) { set.delete(notify); if (!set.size) notifiers.delete(key); } };
    },
    shutdown() {
      closed = true;
      const pending = [...tasks];
      records.clear();
      notifiers.clear();
      return Promise.allSettled(pending).then(() => undefined);
    },
  };
}