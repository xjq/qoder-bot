import express from 'express';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { AppError, asAppError, errorEnvelope } from './errors.mjs';
import { createQcaClient } from './qca-client.mjs';
import { createBusinessRuntime } from './runtime.mjs';
import { openPatCache } from './cache-store.mjs';
import { createCredentialStore } from './credential-store.mjs';
import { createSecurityMiddleware } from './security.mjs';
import { createConfigRouter } from './routes/config.mjs';
import { createEnvironmentRouter } from './routes/environment.mjs';
import { createBotsRouter } from './routes/bots.mjs';
import { createModelsRouter } from './routes/models.mjs';
import { createRoutinesRouter } from './routes/routines.mjs';
import { createSkillsRouter } from './routes/skills.mjs';
import { createVaultsRouter } from './routes/vaults.mjs';
import { createSessionsRouter } from './routes/sessions.mjs';
import { createMcpRouter } from './routes/mcp.mjs';

export function createApp({ fetchImpl = fetch, baseUrl, allowedOrigins, rotationTiming,
  cacheDir = process.env.QODERBOT_CACHE_DIR ?? join(homedir(), '.qoderbot', 'cache', 'pats'), mcpTiming = {} } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', false);
  app.use(createSecurityMiddleware({ allowedOrigins }));
  const runtime = createBusinessRuntime({
    credentials: createCredentialStore(cacheDir),
    openCache: pat => openPatCache({ cacheDir, pat }),
    clientFor: (pat, signal, timeoutMs = 30000) => createQcaClient({ fetchImpl, baseUrl, pat, signal, timeoutMs }),
    randomUUID, hashPrompt: text => createHash('sha256').update(text).digest('hex'),
    rotationTiming, mcpTiming,
  });
  const { configStore, botService, sessionService, routineService, skillService, vaultService, rotationService, botRelayService, mcpService } = runtime;
  app.use((req, res, next) => {
    if (['POST', 'DELETE'].includes(req.method) && req.path.toLowerCase().replace(/\/$/, '') === '/api/config') {
      const candidate = runtime.beginConfiguration(req.method);
      req.configCandidate = candidate;
      // Candidates start before parsing, including malformed/aborted requests.
      res.once('close', () => { candidate.controller.abort(); configStore.finishChange(candidate.changeId); });
    }
    next();
  });
  const configJson = express.json({ limit: '32kb', inflate: false });
  const businessJson = express.json({ limit: '96kb', inflate: false });
  app.use((req, res, next) => (req.path.toLowerCase().replace(/\/$/, '') === '/api/config' ? configJson : businessJson)(req, res, next));
  const business = (req, res, next) => {
    res.set('X-QoderBot-Revision', runtime.getRevision());
    try {
      req.context = runtime.createContext({ revision: req.headers['x-qoderbot-revision'],
        cacheWarning: () => { if (!res.headersSent) res.set('X-QoderBot-Cache-Status', 'error'); } });
      res.once('close', () => req.context.release());
      next();
    } catch (error) { next(error); }
  };
  app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
  app.use('/api/config', createConfigRouter({ runtime }));
  app.use('/api/environment', createEnvironmentRouter({ business }));
  app.use('/api/models', createModelsRouter({ business, runtime }));
  app.use('/api/bots', createBotsRouter({ business, botService, sessionService, runtime, mcpService }));
  app.use('/api/bots', createRoutinesRouter({ business, runtime }));
  app.use('/api/bots', createSkillsRouter({ business, runtime }));
  app.use('/api/vaults', createVaultsRouter({ business, vaultService }));
  app.use('/api/mcp', createMcpRouter({ business, mcpService }));
  app.use('/api/sessions', createSessionsRouter({ business, botService, sessionService, routineService, skillService, rotationService, botRelayService }));
  app.use((req, res) => res.status(404).json(errorEnvelope(new AppError('INVALID_INPUT'))));
  app.use(async (error, req, res, next) => {
    if (res.headersSent) { res.end(); return; }
    let safe = asAppError(error);
    if (!(error instanceof AppError) && (error.type?.startsWith('entity.') || error.type === 'encoding.unsupported'
      || error.type === 'charset.unsupported' || error.type === 'request.aborted' || error instanceof SyntaxError || error instanceof URIError)) {
      safe = new AppError('INVALID_INPUT');
    }
    if (req.configCandidate && !req.configurationHandled && !req.configCandidate.isCurrent()) safe = new AppError('CONFIG_CHANGED');
    if (req.context) safe = await runtime.handleError(req.context, safe);
    if (safe.retryAfter) res.set('Retry-After', safe.retryAfter);
    res.status(safe.status).json(errorEnvelope(safe));
  });
  app.locals.runtime = runtime;
  app.locals.configStore = configStore;
  app.locals.botService = botService;
  app.locals.sessionService = sessionService;
  app.locals.routineService = routineService;
  app.locals.skillService = skillService;
  app.locals.vaultService = vaultService;
  app.locals.mcpService = mcpService;
  app.locals.shutdown = runtime.shutdown;
  return app;
}
