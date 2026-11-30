import { Router } from 'express';
import { validateObject } from '../validation.mjs';
import { ensureDefaultEnvironment } from '../environment-service.mjs';

export function createEnvironmentRouter({ business }) {
  const router = Router();
  router.post('/default', business, async (req, res) => {
    validateObject(req.body);
    const environment = await ensureDefaultEnvironment(req.context);
    req.context.assertCurrent();
    res.json({ environment });
  });
  return router;
}
