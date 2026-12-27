import { Router } from 'express';

export function createModelsRouter({ business, runtime }) {
  const router = Router();
  router.get('/', business, async (req, res) => {
    res.json(await runtime.executeInContext('listModels', {}, req.context));
  });
  return router;
}
