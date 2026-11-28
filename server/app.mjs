import express from 'express';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { AppError, asAppError, errorEnvelope } from './errors.mjs';
import { createQcaClient } from './qca-client.mjs';
import { openPatCache } from './cache-store.mjs';
import { createConfigStore } from './config-store.mjs';
import { createCredentialStore } from './credential-store.mjs';
import { createSecurityMiddleware } from './security.mjs';
import { ensureDefaultEnvironment } from './environment-service.mjs';
import { syncMetadata, cloudPage } from './sync-service.mjs';
import { createBotService } from './bot-service.mjs';
import { createSessionService } from './session-service.mjs';
import { createConfigRouter } from './routes/config.mjs';
import { createEnvironmentRouter } from './routes/environment.mjs';
import { createBotsRouter } from './routes/bots.mjs';
import { createSessionsRouter } from './routes/sessions.mjs';

export function createApp({ fetchImpl = fetch, baseUrl, allowedOrigins,
  cacheDir = process.env.QODERBOT_CACHE_DIR ?? join(homedir(), '.qoderbot', 'cache', 'pats') } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', false);
  app.use(createSecurityMiddleware({ allowedOrigins }));
  const credentials = createCredentialStore(cacheDir);
  const configStore = createConfigStore(credentials);
  let restoration;
  let restorationError;
  let configurationVersion = 0;
  let manualCandidate;
  let manualMethod;
  app.use((req, res, next) => {
    if (['POST', 'DELETE'].includes(req.method) && req.path.toLowerCase().replace(/\/$/, '') === '/api/config') {
      ++configurationVersion;
      restoration = null;
      restorationError = null;
      manualMethod = req.method;
      const candidate = configStore.beginChange();
      manualCandidate = candidate;
      req.configCandidate = candidate;
      res.once('close', () => { candidate.controller.abort(); configStore.finishChange(candidate.changeId); });
    }
    next();
  });
  const configJson = express.json({ limit: '32kb', inflate: false });
  const businessJson = express.json({ limit: '96kb', inflate: false });
  app.use((req, res, next) => (req.path.toLowerCase().replace(/\/$/, '') === '/api/config' ? configJson : businessJson)(req, res, next));
  const botService = createBotService();
  const sessionService = createSessionService({ botService });
  const environmentOwner = {};
  const configurationTasks = new Set();
  let shutdownPromise;
  const clientFor = (pat, signal, timeoutMs = 30000) => createQcaClient({ fetchImpl, baseUrl, pat, signal, timeoutMs });
  const business = (req, res, next) => {
    const snapshot = configStore.snapshot();
    res.set('X-QoderBot-Revision', snapshot.revision);
    if (!snapshot.pat) return next(new AppError('PAT_REQUIRED'));
    if (req.headers['x-qoderbot-revision'] !== snapshot.revision) return next(new AppError('CONFIG_CHANGED'));
    const controller = new AbortController();
    const unregister = configStore.registerAbort(controller, snapshot.revision);
    const isCurrent = () => configStore.snapshot().revision === snapshot.revision;
    const assertCurrent = () => { if (!isCurrent()) throw new AppError('CONFIG_CHANGED'); };
    const context = { ...snapshot, controller, signal: controller.signal, client: clientFor(snapshot.pat, controller.signal),
      environmentOwner, isCurrent, assertCurrent,
      cacheWarning: () => { if (!res.headersSent) res.set('X-QoderBot-Cache-Status', 'error'); },
      markStale: () => configStore.markStale(snapshot.revision),
      withFreshClient: async action => {
        assertCurrent();
        const fresh = new AbortController();
        const release = configStore.registerAbort(fresh, snapshot.revision);
        try { const result = await action(clientFor(snapshot.pat, fresh.signal)); assertCurrent(); return result; }
        finally { release(); fresh.abort(); }
      },
    };
    req.context = context;
    res.once('close', () => { unregister(); controller.abort(); });
    next();
  };
  const configure = (pat, res, candidate, { restoring = false } = {}) => {
    const controller = candidate.controller;
    const assertCurrent = () => { if (!candidate.isCurrent()) throw new AppError('CONFIG_CHANGED'); };
    const onClose = () => controller.abort();
    res?.once('close', onClose);
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 120000);
    const context = { pat, signal: controller.signal, controller, environmentOwner, isCurrent: candidate.isCurrent, assertCurrent,
      client: clientFor(pat, controller.signal),
      withFreshClient: async action => { assertCurrent(); return action(clientFor(pat, controller.signal)); } };
    const promise = (async () => {
      let cache, activated = false;
      try {
        assertCurrent();
        const verification = await context.client.listAgents();
        assertCurrent();
        cloudPage(verification);
        if (!restoring) await ensureDefaultEnvironment(context);
        assertCurrent();
        cache = openPatCache({ cacheDir, pat });
        context.cache = cache;
        const sync = await syncMetadata(context.client, cache, { signal: context.signal, isCurrent: context.isCurrent });
        assertCurrent();
        const state = configStore.activate(candidate.changeId, { pat, cache, sync });
        activated = true;
        return state;
      } catch (error) {
        assertCurrent();
        if (timedOut) throw new AppError('CLOUD_TIMEOUT');
        if (restoring && asAppError(error).code === 'PAT_INVALID') configStore.clear();
        throw error;
      } finally {
        clearTimeout(timer);
        res?.removeListener('close', onClose);
        controller.abort();
        configStore.finishChange(candidate.changeId);
        if (cache && !activated) cache.close();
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
        const pat = credentials.read();
        if (pat) await configure(pat, null, candidate, { restoring: true });
      } catch (error) {
        if (version === configurationVersion && error.code !== 'CONFIG_CHANGED') restorationError = asAppError(error);
      } finally { configStore.finishChange(candidate.changeId); }
    })();
  };
  restoreSavedConfig();
  const getConfig = async () => {
    if (!restoration && !configStore.snapshot().pat && !manualCandidate?.isCurrent() && manualMethod !== 'DELETE') restoreSavedConfig();
    await restoration;
    if (restorationError) {
      const error = restorationError;
      restoration = null;
      throw error;
    }
    return configStore.snapshot();
  };
  app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
  app.use('/api/config', createConfigRouter({ configStore, configure, getConfig }));
  app.use('/api/environment', createEnvironmentRouter({ business }));
  app.use('/api/bots', createBotsRouter({ business, botService, sessionService }));
  app.use('/api/sessions', createSessionsRouter({ business, botService, sessionService }));
  app.use((req, res) => res.status(404).json(errorEnvelope(new AppError('INVALID_INPUT'))));
  app.use((error, req, res, next) => {
    if (res.headersSent) { res.end(); return; }
    let safe = asAppError(error);
    if (!(error instanceof AppError) && (error.type?.startsWith('entity.') || error.type === 'encoding.unsupported'
      || error.type === 'charset.unsupported' || error.type === 'request.aborted' || error instanceof SyntaxError || error instanceof URIError)) {
      safe = new AppError('INVALID_INPUT');
    }
    if (req.configCandidate && !req.configurationHandled && !req.configCandidate.isCurrent()) safe = new AppError('CONFIG_CHANGED');
    if (req.context) {
      if (!req.context.isCurrent()) safe = new AppError('CONFIG_CHANGED');
      else if (safe.code === 'PAT_INVALID') {
        try { configStore.clear(); } catch (error) { safe = asAppError(error); }
      }
    }
    if (safe.retryAfter) res.set('Retry-After', safe.retryAfter);
    res.status(safe.status).json(errorEnvelope(safe));
  });
  app.locals.configStore = configStore;
  app.locals.botService = botService;
  app.locals.sessionService = sessionService;
  app.locals.shutdown = () => {
    if (!shutdownPromise) {
      ++configurationVersion;
      restorationError = null;
      configStore.clear(undefined, { forget: false });
      sessionService.shutdown();
      botService.shutdown();
      shutdownPromise = Promise.allSettled([...configurationTasks]).then(() => undefined);
    }
    return shutdownPromise;
  };
  return app;
}
