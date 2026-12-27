import { Router } from 'express';
import { AppError } from '../errors.mjs';

// Issue #120: read-only model catalog for the creation dialog. The `business` middleware has
// already enforced the configured PAT and the X-QoderBot-Revision; the response is a
// whitelisted projection straight from the cloud (no local cache, no stale fallback).
export function createModelsRouter({ business, runtime }) {
  const router = Router();
  router.get('/', business, async (req, res) => {
    if (Object.keys(req.query).length > 0) throw new AppError('INVALID_INPUT');
    res.json(await runtime.executeInContext('listModels', {}, req.context));
  });
  return router;
}
