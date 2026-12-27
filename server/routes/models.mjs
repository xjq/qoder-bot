import { Router } from 'express';
import { AppError } from '../errors.mjs';

// Read-only model catalog shared by Bot creation (v20) and single-chat Bot properties (v21).
// The `business` middleware enforces the configured PAT and X-QoderBot-Revision; the response is
// a whitelisted projection straight from the cloud (no local cache, no stale fallback).
export function createModelsRouter({ business, runtime }) {
  const router = Router();
  router.get('/', business, async (req, res) => {
    if (Object.keys(req.query).length > 0) throw new AppError('INVALID_INPUT');
    res.json(await runtime.executeInContext('listModels', {}, req.context));
  });
  return router;
}
