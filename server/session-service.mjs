import { AppError, isTransient } from './errors.mjs';
import { ensureDefaultEnvironment as defaultEnsure } from './environment-service.mjs';
import { assertCurrent, cloudPage, normalizeSession, normalizeMessage, cacheGeneration, writeCache } from './sync-service.mjs';

export function createSessionService({ botService, ensureDefaultEnvironment = defaultEnsure } = {}) {
  const sessions = new Map(), starts = new Map();
  let clock = 0;
  const keyFor = (context, id) => JSON.stringify([context.cache.id, id]);
  const controlFor = (context, id) => {
    assertCurrent(context);
    const key = keyFor(context, id);
    if (!sessions.has(key)) sessions.set(key, { sending: false, cancel: null });
    return sessions.get(key);
  };
  const beginStatusObservation = () => ++clock;
  const observeSessionStatus = (context, id, status, observation) => {
    assertCurrent(context);
    const control = controlFor(context, id);
    if (control.cancel?.phase === 'acknowledged' && status === 'idle'
      && Number.isSafeInteger(observation) && observation > control.cancel.ackEpoch) {
      control.cancel.release?.();
      control.cancel = null;
    }
  };
  const getRawSession = async (context, id) => {
    assertCurrent(context);
    const observation = beginStatusObservation();
    const raw = await context.client.getSession(id);
    assertCurrent(context);
    const session = normalizeSession(raw);
    if (session.id !== id) throw new AppError('CLOUD_ERROR');
    const bot = await botService.assertLive(context, session.botId);
    assertCurrent(context);
    observeSessionStatus(context, id, raw.status, observation);
    return { raw, session, bot };
  };
  const saveSession = (cache, session, bot, botGeneration = cache.generation) => {
    if (cache.generation === botGeneration
      && JSON.stringify(cache.readBot(bot.id)) !== JSON.stringify(bot)) cache.upsertBot(bot);
    if (JSON.stringify(cache.readSession(session.id)) !== JSON.stringify(session)) cache.upsertSession(session);
  };
  const findFresh = async (context, botId) => {
    const bot = await botService.assertLive(context, botId);
    let page = null;
    const seen = new Set();
    do {
      const raw = cloudPage(await context.client.listSessions(botId, page));
      assertCurrent(context);
      for (const item of raw.data) {
        const session = normalizeSession(item);
        if (session.botId !== botId) throw new AppError('CLOUD_ERROR');
        if (!session.archived && ['idle', 'running', 'rescheduling'].includes(item.status)) return { session, bot };
      }
      page = raw.nextPage;
      if (page && seen.has(page)) throw new AppError('CLOUD_ERROR');
      if (page) seen.add(page);
    } while (page);
    return { session: null, bot };
  };
  const findSession = async (context, botId) => {
    const scope = JSON.stringify(['session', botId]);
    const generation = cacheGeneration(context);
    try {
      const { session, bot } = await findFresh(context, botId);
      if (botService.archivedLocally(context, botId)) throw new AppError('BOT_ARCHIVED');
      const result = { session, cache: { source: 'cloud', syncedAt: new Date().toISOString(), stale: false } };
      writeCache(context, generation, cache => {
        if (session) saveSession(cache, session, bot);
        cache.savePage(scope, result);
      });
      return result;
    } catch (error) {
      assertCurrent(context);
      if (!isTransient(error)) throw error;
      context.markStale?.();
      if (botService.archivedLocally(context, botId)) throw new AppError('BOT_ARCHIVED');
      const cached = context.cache.readPage(scope);
      if (!cached || (cached.session && !context.cache.readSession(cached.session.id))) throw error;
      return { ...cached, cache: { source: 'cache', syncedAt: cached.cache?.syncedAt ?? null, stale: true } };
    }
  };
  const startSession = async (context, botId) => {
    const key = JSON.stringify([context.cache.id, context.revision, botId]);
    const existing = starts.get(key);
    if (existing) { const result = await existing; assertCurrent(context); return result; }
    const promise = botService.withBotMutation(context, botId, async () => {
      const botGeneration = cacheGeneration(context);
      const { session: found, bot } = await findFresh(context, botId);
      let session = found;
      if (session && botService.isSessionPending(context, session.id)) throw new AppError('BOT_BUSY');
      if (!session) {
        const environment = await ensureDefaultEnvironment(context);
        assertCurrent(context);
        const created = await context.client.createSession(botId, environment.id);
        assertCurrent(context);
        try { session = normalizeSession(created); } catch { throw new AppError('CREATE_OUTCOME_UNKNOWN'); }
        if (session.botId !== botId || session.environmentId !== environment.id) throw new AppError('CREATE_OUTCOME_UNKNOWN');
      }
      try { saveSession(context.cache, session, bot, botGeneration); } catch { context.cacheWarning?.(); }
      return { session };
    });
    starts.set(key, promise);
    try { const result = await promise; assertCurrent(context); return result; }
    finally { if (starts.get(key) === promise) starts.delete(key); }
  };
  const getSessionState = async (context, id) => {
    const generation = cacheGeneration(context);
    const { session, bot } = await getRawSession(context, id);
    writeCache(context, generation, cache => saveSession(cache, session, bot));
    return { session };
  };
  const getHistory = async (context, id, page = null) => {
    const scope = JSON.stringify(['messages', id, page]);
    const generation = cacheGeneration(context);
    try {
      const { session, bot } = await getRawSession(context, id);
      const raw = cloudPage(await context.client.listEvents(id, page));
      assertCurrent(context);
      if (botService.archivedLocally(context, session.botId)) throw new AppError('BOT_ARCHIVED');
      const items = [...raw.data].reverse().map(event => normalizeMessage(event, id)).filter(Boolean);
      const result = { items, nextPage: raw.nextPage,
        latestEventId: page === null && typeof raw.data[0]?.id === 'string' ? raw.data[0].id : null,
        session, cache: { source: 'cloud', syncedAt: new Date().toISOString(), stale: false } };
      writeCache(context, generation, cache => {
        saveSession(cache, session, bot);
        cache.upsertMessages(id, items);
        cache.savePage(scope, result);
      });
      return result;
    } catch (error) {
      assertCurrent(context);
      if (!isTransient(error)) throw error;
      context.markStale?.();
      const session = context.cache.readSession(id);
      if (!session) throw error;
      if (session.archived || botService.archivedLocally(context, session.botId)) throw new AppError('BOT_ARCHIVED');
      const cached = context.cache.readPage(scope);
      if (!cached || cached.session?.id !== id || cached.session.botId !== session.botId) throw error;
      return { ...cached, cache: { source: 'cache', syncedAt: cached.cache?.syncedAt ?? null, stale: true } };
    }
  };
  const sendMessage = async (context, id, input) => {
    if (typeof input !== 'string') throw new AppError('INVALID_INPUT');
    const text = input.trim();
    if (!text || [...text].length > 20000) throw new AppError('INVALID_INPUT');
    const control = controlFor(context, id);
    if (control.sending || control.cancel?.phase === 'pending' || control.cancel?.phase === 'unknown') throw new AppError('SESSION_BUSY');
    const sending = {};
    control.sending = sending;
    let releaseReservation;
    try {
      let indexed;
      try { indexed = context.cache.readSession(id); } catch { context.cacheWarning?.(); }
      releaseReservation = botService.reserveSession(context, id, indexed?.botId);
      const state = await getRawSession(context, id);
      if (control.cancel || state.raw.status !== 'idle' || state.session.archived) throw new AppError('SESSION_BUSY');
      releaseReservation();
      releaseReservation = null;
      return await botService.withBotMutation(context, state.session.botId, async () => {
        // A fresh read inside the shared guard is the only authority for sending.
        const botGeneration = cacheGeneration(context);
        const { raw, session, bot } = await getRawSession(context, id);
        if (raw.status !== 'idle' || session.archived || control.cancel) throw new AppError('SESSION_BUSY');
        const accepted = await context.client.sendMessage(id, text);
        assertCurrent(context);
        if (!Array.isArray(accepted?.data)) throw new AppError('SEND_OUTCOME_UNKNOWN');
        let userMessage;
        try { userMessage = accepted.data.map(event => normalizeMessage(event, id)).find(message => message?.role === 'user'); }
        catch { throw new AppError('SEND_OUTCOME_UNKNOWN'); }
        if (!userMessage) throw new AppError('SEND_OUTCOME_UNKNOWN');
        try {
          saveSession(context.cache, session, bot, botGeneration);
          context.cache.upsertMessages(id, [userMessage]);
        } catch { context.cacheWarning?.(); }
        return { sessionId: id, userMessage };
      });
    } finally { releaseReservation?.(); if (control.sending === sending) control.sending = false; }
  };
  const cancelSession = async (context, id) => {
    const control = controlFor(context, id);
    if (control.cancel?.phase === 'unknown') throw new AppError('CANCEL_OUTCOME_UNKNOWN');
    if (['pending', 'acknowledged'].includes(control.cancel?.phase)) {
      const result = await control.cancel.promise;
      assertCurrent(context);
      return result;
    }
    if (control.sending) throw new AppError('SESSION_BUSY');
    const cancel = { phase: 'pending', promise: null, release: null, ackEpoch: null };
    control.cancel = cancel;
    const promise = (async () => {
      let releaseReservation;
      try {
        let indexed;
        try { indexed = context.cache.readSession(id); } catch { context.cacheWarning?.(); }
        releaseReservation = botService.reserveSession(context, id, indexed?.botId);
        const { session } = await getRawSession(context, id);
        if (session.archived) throw new AppError('SESSION_UNAVAILABLE');
        releaseReservation();
        releaseReservation = null;
        return await botService.withBotMutation(context, session.botId, async () => {
          cancel.release = botService.holdBot(context, session.botId);
          try {
            const ack = await context.client.cancelSession(id);
            assertCurrent(context);
            if (![200, 202].includes(ack?.status) || ack.data?.id !== id || ack.data?.status !== 'canceling'
              || ack.data?.type !== 'session') throw new AppError('CANCEL_OUTCOME_UNKNOWN');
            cancel.phase = 'acknowledged';
            cancel.ackEpoch = ++clock;
            return { status: ack.status, data: { sessionId: id, status: 'canceling' } };
          } catch (error) {
            if (control.cancel === cancel) {
              if (error.code === 'CANCEL_OUTCOME_UNKNOWN' || (context.isCurrent && !context.isCurrent())) cancel.phase = 'unknown';
              else { cancel.release?.(); control.cancel = null; }
            }
            assertCurrent(context);
            throw error;
          }
        });
      } catch (error) {
        if (control.cancel === cancel && cancel.phase === 'pending') { cancel.release?.(); control.cancel = null; }
        throw error;
      } finally { releaseReservation?.(); }
    })();
    cancel.promise = promise;
    const result = await promise;
    assertCurrent(context);
    return result;
  };
  return { findSession, startSession, getHistory, getSessionState, sendMessage, cancelSession,
    beginStatusObservation, observeSessionStatus,
    shutdown() { for (const control of sessions.values()) control.cancel?.release?.(); sessions.clear(); starts.clear(); } };
}
