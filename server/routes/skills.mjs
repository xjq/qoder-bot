import { Router } from 'express';

// The BFF never creates skills: creation only comes from a live custom tool call.
export function createSkillsRouter({ business, runtime }) {
  const router = Router();
  router.post('/:botId/skills/check-create', business, async (req, res) => {
    res.json(await runtime.executeInContext('checkSkillCreate', { ...req.body, botId: req.params.botId }, req.context));
  });
  return router;
}