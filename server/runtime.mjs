import { AppError, asAppError, errorEnvelope } from './errors.mjs';
import { createConfigStore } from './config-store.mjs';
import { createBotService } from './bot-service.mjs';
import { createSessionService } from './session-service.mjs';
import { createRoutineService } from './routine-service.mjs';
import { createSkillService } from './skill-service.mjs';
import { createMemoryStoreService } from './memory-store-service.mjs';
import { createVaultService } from './vault-service.mjs';
import { createBotRelayService } from './bot-relay-service.mjs';
import { createContextRotationService } from './context-rotation-service.mjs';
import { createMcpService } from './mcp-service.mjs';
import { ensureDefaultEnvironment } from './environment-service.mjs';
import { syncMetadata, cloudPage } from './sync-service.mjs';
import { validateObject, validateId, validatePage, validatePat, validateCursor } from './validation.mjs';
import { IMAGE_MAX, FILE_MAX, TOTAL_MAX, isBytes } from './attachments.mjs';
import { runSessionStream } from './stream.mjs';

const publicState = state => ({ configured: state.pat !== null, revision: state.revision, sync: state.sync });

// Attachment parts arrive as plain unsigned 8-bit byte views from platform adapters (desktop
// IPC staging, mobile business layer); counts, magic numbers and extensions are re-validated by
// validateAndBuild inside sessionService.
function attachmentParts(images, files) {
  let total = 0;
  const map = (list, kind) => {
    if (list === undefined) return [];
    if (!Array.isArray(list)) throw new AppError('INVALID_INPUT');
    return list.map(item => {
      validateObject(item, kind === 'image' ? ['buffer', 'filename'] : ['buffer', 'filename', 'mimeType']);
      if (!isBytes(item.buffer) || typeof item.filename !== 'string'
        || (kind === 'file' && typeof item.mimeType !== 'string')) throw new AppError('INVALID_INPUT');
      if (item.buffer.byteLength > (kind === 'image' ? IMAGE_MAX : FILE_MAX)) throw new AppError('FILE_TOO_LARGE');
      total += item.buffer.byteLength;
      const part = { buffer: item.buffer, filename: item.filename };
      if (kind === 'file') part.mimeType = item.mimeType;
      return part;
    });
  }
  const parts = { images: map(images, 'image'), files: map(files, 'file') };
  if (total > TOTAL_MAX) throw new AppError('FILE_TOO_LARGE');
  return parts;
}

export function createBusinessRuntime({ credentials, openCache, clientFor, randomUUID, hashPrompt, rotationTiming = {}, mcpTiming = {} }) {
  const configStore = createConfigStore(credentials, { randomUUID });
  const botService = createBotService();
  const memoryStoreService = createMemoryStoreService({ botService });
  const sessionService = createSessionService({ botService, hashPrompt, memoryStoreService });
  const routineService = createRoutineService({ botService });
  const skillService = createSkillService({ botService });
  const vaultService = createVaultService();
  const botRelayService = createBotRelayService({ botService, sessionService });
  const rotationService = createContextRotationService({ botService, sessionService, memoryStoreService,
    createContext: ({ revision } = {}) => createContext({ revision }), timing: rotationTiming });
  // Issue #149: MCP marketplace orchestration. Not part of the operation table below (no generic
  // `execute` method): the server BFF routes call it directly with the request context.
  const mcpService = createMcpService({ botService, rotationService, timing: mcpTiming });
  const environmentOwner = {};
  const configurationTasks = new Set(), subscriptions = new Set();
  let restoration, restorationError, configurationVersion = 0, manualCandidate, manualMethod, shutdownPromise, closed = false;
  const assertOpen = () => { if (closed) throw new AppError('CONFIG_CHANGED'); };
  const bindSignal = (controller, signal) => {
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    return () => signal?.removeEventListener('abort', abort);
  };
  const waitSignal = (promise, signal) => {
    if (!signal) return promise;
    if (signal.aborted) return Promise.reject(new AppError('CONFIG_CHANGED'));
    let abort;
    const interrupted = new Promise((resolve, reject) => {
      abort = () => reject(new AppError('CONFIG_CHANGED'));
      signal.addEventListener('abort', abort, { once: true });
    });
    return Promise.race([promise, interrupted]).finally(() => signal.removeEventListener('abort', abort));
  };
  const beginConfiguration = method => {
    assertOpen();
    ++configurationVersion;
    restoration = null;
    restorationError = null;
    manualMethod = method;
    manualCandidate = configStore.beginChange();
    return manualCandidate;
  };
  const configure = (pat, candidate, { restoring = false, signal } = {}) => {
    const controller = candidate.controller;
    const unbind = bindSignal(controller, signal);
    const assertCurrent = () => {
      if (closed || !candidate.isCurrent() || controller.signal.aborted) throw new AppError('CONFIG_CHANGED');
    };
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 120000);
    const context = { pat, signal: controller.signal, controller, environmentOwner, isCurrent: candidate.isCurrent, assertCurrent,
      client: clientFor(pat, controller.signal),
      withFreshClient: async action => {
        assertCurrent(); const result = await action(clientFor(pat, controller.signal)); assertCurrent(); return result;
      } };
    const promise = (async () => {
      let cache, activated = false;
      try {
        assertCurrent();
        const verification = await context.client.listAgents();
        assertCurrent(); cloudPage(verification);
        if (!restoring) await ensureDefaultEnvironment(context);
        assertCurrent();
        cache = openCache(pat);
        context.cache = cache;
        const sync = await syncMetadata(context.client, cache, { signal: context.signal, isCurrent: context.isCurrent });
        assertCurrent();
        const state = await configStore.activate(candidate.changeId, { pat, cache, sync });
        activated = true;
        return state;
      } catch (error) {
        if (closed || !candidate.isCurrent()) throw new AppError('CONFIG_CHANGED');
        if (timedOut) throw new AppError('CLOUD_TIMEOUT');
        if (controller.signal.aborted) throw new AppError('CONFIG_CHANGED');
        if (restoring && asAppError(error).code === 'PAT_INVALID') await configStore.clear();
        throw asAppError(error);
      } finally {
        clearTimeout(timer); unbind(); controller.abort();
        configStore.finishChange(candidate.changeId);
        if (cache && !activated) { try { cache.close(); } catch { /* Detached candidate. */ } }
      }
    })();
    configurationTasks.add(promise);
    promise.then(() => configurationTasks.delete(promise), () => configurationTasks.delete(promise));
    return promise;
  };
  const restoreSavedConfig = () => {
    const version = configurationVersion;
    const candidate = configStore.beginChange();
    restorationError = null;
    restoration = (async () => {
      try {
        const pat = await credentials.read();
        if (pat) await configure(pat, candidate, { restoring: true });
      } catch (error) {
        if (version === configurationVersion && error.code !== 'CONFIG_CHANGED') restorationError = asAppError(error);
      } finally { configStore.finishChange(candidate.changeId); }
    })();
  };
  const getConfig = async () => {
    assertOpen();
    if (!restoration && !configStore.snapshot().pat && !manualCandidate?.isCurrent() && manualMethod !== 'DELETE') restoreSavedConfig();
    await restoration;
    assertOpen();
    if (restorationError) { const error = restorationError; restoration = null; throw error; }
    return configStore.snapshot();
  };
  const disconnect = candidate => {
    assertOpen();
    return configStore.clear(candidate.changeId);
  };
  const createContext = ({ revision, signal, cacheWarning } = {}) => {
    assertOpen();
    const snapshot = configStore.snapshot();
    if (!snapshot.pat) throw new AppError('PAT_REQUIRED');
    if (revision !== snapshot.revision) throw new AppError('CONFIG_CHANGED');
    const controller = new AbortController();
    const unbind = bindSignal(controller, signal);
    const unregister = configStore.registerAbort(controller, snapshot.revision);
    const isCurrent = () => !closed && configStore.snapshot().revision === snapshot.revision;
    const assertCurrent = () => { if (!isCurrent() || controller.signal.aborted) throw new AppError('CONFIG_CHANGED'); };
    const context = { ...snapshot, controller, signal: controller.signal, client: clientFor(snapshot.pat, controller.signal),
      environmentOwner, isCurrent, assertCurrent, cacheWarning,
      markStale: () => configStore.markStale(snapshot.revision),
      withFreshClient: async action => {
        assertCurrent();
        const fresh = new AbortController();
        const release = configStore.registerAbort(fresh, snapshot.revision);
        const unlink = bindSignal(fresh, signal);
        try { const result = await action(clientFor(snapshot.pat, fresh.signal)); assertCurrent(); return result; }
        finally { unlink(); release(); fresh.abort(); }
      },
      release() { unbind(); unregister(); controller.abort(); },
    };
    return context;
  };
  const handleError = async (context, error) => {
    if (!context.isCurrent()) return new AppError('CONFIG_CHANGED');
    let safe = asAppError(error);
    if (safe.code === 'PAT_INVALID') {
      // A failed deletion must not silently restore the rejected saved credential.
      ++configurationVersion; restoration = null; restorationError = null; manualMethod = 'DELETE';
      try { await configStore.clear(); } catch (error) { safe = asAppError(error); }
    }
    return safe;
  };
  const operations = {
    listBots: (ctx, input) => { validateObject(input, ['page']); return botService.listBots(ctx, validatePage(input.page)); },
    listModels: ctx => botService.listModels(ctx),
    createBot: async (ctx, input) => {
      const { bot } = await botService.createBot(ctx, input);
      let initialization;
      try { initialization = await sessionService.startSession(ctx, bot.id); }
      catch (error) {
        ctx.assertCurrent();
        if (error.code === 'PAT_INVALID' || error.code === 'PAT_REQUIRED') throw error;
        initialization = { session: null, initializationError: errorEnvelope(error).error };
      }
      ctx.assertCurrent();
      return { bot, ...initialization };
    },
    getBot: (ctx, { botId }) => botService.getBotState(ctx, botId),
    createGroupBot: (ctx, input) => botService.createGroupBot(ctx, input),
    getGroupMembers: (ctx, { botId }) => botService.getGroupMembers(ctx, botId),
    updateGroupMembers: (ctx, { botId, ...body }) => botService.updateGroupMembers(ctx, botId, body),
    checkGroupMembers: (ctx, { botId, ...body }) => botService.checkGroupMembers(ctx, botId, body),
    renameBot: (ctx, { botId, ...body }) => botService.updateBotName(ctx, botId, body),
    checkBotName: (ctx, { botId, ...body }) => botService.checkBotName(ctx, botId, body),
    moveBot: (ctx, { botId, ...body }) => botService.updateBotGroup(ctx, botId, body),
    checkBotGroup: (ctx, { botId, ...body }) => botService.checkBotGroup(ctx, botId, body),
    archiveBot: (ctx, { botId }) => botService.deleteBot(ctx, botId),
    findSession: (ctx, { botId }) => sessionService.findSession(ctx, botId),
    startSession: (ctx, { botId }) => sessionService.startSession(ctx, botId),
    getSession: (ctx, { sessionId }) => sessionService.getSessionState(ctx, sessionId),
    getHistory: async (ctx, { sessionId, page }) => {
      const result = await sessionService.getHistory(ctx, sessionId, validatePage(page));
      return { ...result, items: result.items.map(message => ({ ...message, images: message.images.map(image => ({ ...image, data: null })) })) };
    },
    getTimeline: async (ctx, { botId, page }) => {
      const result = await sessionService.getTimeline(ctx, botId, validatePage(page));
      return { ...result, items: result.items.map(message => ({ ...message, images: message.images.map(image => ({ ...image, data: null })) })) };
    },
    sendMessage: async (ctx, { sessionId, text, images, files, mentions }) => {
      const result = await sessionService.sendMessage(ctx, sessionId, { text, mentions, ...attachmentParts(images, files) });
      return { ...result, userMessage: { ...result.userMessage, images: result.userMessage.images.map(image => ({ ...image, data: null })) } };
    },
    cancelSession: async (ctx, { sessionId }) => (await sessionService.cancelSession(ctx, sessionId)).data,
    ensureEnvironment: async ctx => { const environment = await ensureDefaultEnvironment(ctx); ctx.assertCurrent(); return { environment }; },
    listRoutines: (ctx, { botId, page }) => routineService.listRoutines(ctx, botId, validatePage(page)),
    getRoutine: (ctx, { botId, routineId }) => routineService.getRoutine(ctx, botId, routineId),
    updateRoutine: async (ctx, { botId, routineId, ...fields }) => ({ routine: await routineService.updateRoutine(ctx, botId, routineId, fields) }),
    pauseRoutine: async (ctx, { botId, routineId }) => ({ routine: await routineService.pauseRoutine(ctx, botId, routineId) }),
    resumeRoutine: async (ctx, { botId, routineId }) => ({ routine: await routineService.resumeRoutine(ctx, botId, routineId) }),
    archiveRoutine: (ctx, { botId, routineId }) => routineService.archiveRoutine(ctx, botId, routineId),
    checkRoutine: (ctx, { botId, routineId, ...input }) => routineService.checkRoutine(ctx, botId, routineId, input),
    checkRoutineCreate: (ctx, { botId, operationId, name }) => routineService.checkRoutineCreate(ctx, botId, operationId, name),
    checkSkillCreate: (ctx, { botId, operationId, name }) => skillService.checkSkillCreate(ctx, botId, operationId, name),
    // Issue #148: read-only lookup of one relayed message in the target Bot's Sessions.
    checkRelayDelivery: (ctx, { botId, operationId, targetBotId }) => botRelayService.checkRelayDelivery(ctx, botId, { operationId, targetBotId }),
    listVaults: (ctx, input) => vaultService.listVaults(ctx, validatePage(input.page)),
    listVaultAuthEntries: (ctx, { vaultId, page }) => vaultService.listVaultAuthEntries(ctx, vaultId, validatePage(page)),
    updateBotVaults: (ctx, { botId, ...body }) => botService.updateBotVaults(ctx, botId, body),
    checkBotVaults: (ctx, { botId, ...body }) => botService.checkBotVaults(ctx, botId, body),
    getBotModel: (ctx, { botId }) => botService.getBotModel(ctx, botId),
    updateBotModel: async (ctx, { botId, ...body }) => {
      const { model, cloudModel } = await botService.setBotModel(ctx, botId, body);
      const sessionSync = await sessionService.patchActiveSessionModel(ctx, botId, cloudModel);
      return { model, sessionSync };
    },
    checkBotModel: (ctx, { botId, ...body }) => botService.checkBotModel(ctx, botId, body),
  };
  const fields = {
    listBots: ['page'], createBot: ['name', 'system', 'avatar', 'operationId', 'modelId'], listModels: [],
    getBot: ['botId'], renameBot: ['botId', 'name'], checkBotName: ['botId', 'name'],
    createGroupBot: ['name', 'avatar', 'operationId', 'members'],
    getGroupMembers: ['botId'], updateGroupMembers: ['botId', 'members'], checkGroupMembers: ['botId', 'members'],
    moveBot: ['botId', 'group'], checkBotGroup: ['botId', 'group'], archiveBot: ['botId'], findSession: ['botId'], startSession: ['botId'],
    getSession: ['sessionId'], getHistory: ['sessionId', 'page'], getTimeline: ['botId', 'page'], sendMessage: ['sessionId', 'text', 'images', 'files', 'mentions'], cancelSession: ['sessionId'], ensureEnvironment: [],
    listRoutines: ['botId', 'page'], getRoutine: ['botId', 'routineId'],
    updateRoutine: ['botId', 'routineId', 'content', 'cron', 'timezone'],
    pauseRoutine: ['botId', 'routineId'], resumeRoutine: ['botId', 'routineId'], archiveRoutine: ['botId', 'routineId'],
    checkRoutine: ['botId', 'routineId', 'operation', 'content', 'cron', 'timezone', 'baselineUpdatedAt'],
    checkRoutineCreate: ['botId', 'operationId', 'name'],
    checkSkillCreate: ['botId', 'operationId', 'name'],
    checkRelayDelivery: ['botId', 'operationId', 'targetBotId'],
    listVaults: ['page'], listVaultAuthEntries: ['vaultId', 'page'],
    updateBotVaults: ['botId', 'vaultIds'], checkBotVaults: ['botId', 'vaultIds'],
    getBotModel: ['botId'], updateBotModel: ['botId', 'modelId'], checkBotModel: ['botId', 'modelId'],
  };
  const executeInContext = (method, input, context) => {
    if (typeof method !== 'string' || !Object.hasOwn(operations, method)) throw new AppError('INVALID_INPUT');
    validateObject(input, fields[method]);
    if (fields[method].includes('botId')) validateId(input.botId);
    if (fields[method].includes('sessionId')) validateId(input.sessionId);
    if (fields[method].includes('routineId')) validateId(input.routineId);
    if (fields[method].includes('vaultId')) validateId(input.vaultId);
    context.assertCurrent();
    return operations[method](context, input);
  };
  const execute = async (method, input = {}, { revision, signal } = {}) => {
    assertOpen();
    if (method === 'getConfig') {
      validateObject(input);
      const state = await waitSignal(getConfig(), signal);
      return { data: publicState(state), revision: state.revision };
    }
    if (method === 'configure' || method === 'disconnect') {
      const candidate = beginConfiguration(method === 'configure' ? 'POST' : 'DELETE');
      try {
        validateObject(input, method === 'configure' ? ['pat'] : []);
        if (signal?.aborted) throw new AppError('CONFIG_CHANGED');
        const state = method === 'configure' ? await configure(validatePat(input.pat), candidate, { signal }) : await disconnect(candidate);
        return { data: publicState(state), revision: state.revision };
      } catch (error) { throw asAppError(error); }
      finally { candidate.controller.abort(); configStore.finishChange(candidate.changeId); }
    }
    if (typeof method !== 'string' || !Object.hasOwn(operations, method)) throw new AppError('INVALID_INPUT');
    let warning = false;
    const context = createContext({ revision, signal, cacheWarning: () => { warning = true; } });
    try {
      const data = await waitSignal(Promise.resolve().then(() => executeInContext(method, input, context)), context.signal);
      context.assertCurrent();
      return { data, revision: context.revision, ...(warning ? { cacheWarning: true } : {}) };
    } catch (error) { throw await handleError(context, error); }
    finally { context.release(); }
  };
  const subscribe = async (sessionId, { cursor, revision, signal, onEvent, onHeartbeat } = {}) => {
    const context = createContext({ revision, signal });
    try {
      validateId(sessionId); validateCursor(cursor);
      if (typeof onEvent !== 'function' || onHeartbeat !== undefined && typeof onHeartbeat !== 'function') throw new AppError('INVALID_INPUT');
      const task = runSessionStream(context.client, sessionId, cursor, { context, botService, sessionService, routineService, skillService, rotationService, botRelayService, onEvent, onHeartbeat });
      subscriptions.add(task);
      try { await task; } finally { subscriptions.delete(task); }
    } catch (error) { throw await handleError(context, error); }
    finally { context.release(); }
  };
  const shutdown = () => {
    if (!shutdownPromise) {
      closed = true; ++configurationVersion; restorationError = null;
      const cleared = configStore.clear(undefined, { forget: false });
      sessionService.shutdown(); botService.shutdown(); routineService.shutdown(); skillService.shutdown(); memoryStoreService.shutdown(); vaultService.shutdown(); botRelayService.shutdown(); mcpService.shutdown();
      shutdownPromise = Promise.allSettled([cleared, rotationService.shutdown(), ...configurationTasks, ...subscriptions]).then(() => undefined);
    }
    return shutdownPromise;
  };
  restoreSavedConfig();
  return { execute, getRevision: () => configStore.snapshot().revision, subscribe, shutdown,
    configStore, botService, sessionService, routineService, skillService, memoryStoreService, vaultService, rotationService, botRelayService, mcpService, createContext, executeInContext, handleError, beginConfiguration, configure, disconnect, getConfig };
}
