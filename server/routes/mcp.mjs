import { Router } from 'express';
import { AppError } from '../errors.mjs';

// Issue #149: MCP marketplace routes (contract v23). Every route sits behind the business
// middleware (PAT + revision) and forwards only whitelisted body fields; the service resolves
// the catalog entry by exact ID, so no request can supply a URL, header, server name or tool list.
const noQuery = req => { if (Object.keys(req.query ?? {}).length) throw new AppError('INVALID_INPUT'); };
export function createMcpRouter({ business, mcpService }) {
  const router = Router();
  const call = handler => async (req, res, next) => {
    try { noQuery(req); res.json(await handler(req)); }
    catch (error) { next(error); }
  };
  router.get('/services', business, call(req => mcpService.listServices(req.context)));
  router.post('/services/:serviceId/connect', business, call(req => mcpService.connectService(req.context, req.params.serviceId, req.body)));
  router.post('/services/:serviceId/bots', business, call(req => mcpService.applyServiceBots(req.context, req.params.serviceId, req.body)));
  router.get('/services/:serviceId/impact', business, call(req => mcpService.inspectImpact(req.context, req.params.serviceId)));
  router.post('/services/:serviceId/sync-pinned', business, call(req => mcpService.syncPinnedObjects(req.context, req.params.serviceId, req.body)));
  router.post('/services/:serviceId/disconnect', business, call(req => mcpService.disconnectService(req.context, req.params.serviceId, req.body)));
  return router;
}
