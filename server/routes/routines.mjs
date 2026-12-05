import { Router } from 'express';
import { readPageParameter } from '../security.mjs';
import { validateObject } from '../validation.mjs';

// The BFF never creates routines: creation only comes from a live custom tool call.
export function createRoutinesRouter({ business, runtime }) {
  const router = Router();
  const run = (method, req, input) => runtime.executeInContext(method, { ...input, botId: req.params.botId }, req.context);
  const runRoutine = (method, req, input) => run(method, req, { ...input, routineId: req.params.routineId });
  router.get('/:botId/routines', business, async (req, res) => {
    res.json(await run('listRoutines', req, { page: readPageParameter(req) ?? undefined }));
  });
  router.post('/:botId/routines/check-create', business, async (req, res) => {
    res.json(await run('checkRoutineCreate', req, req.body));
  });
  router.get('/:botId/routines/:routineId', business, async (req, res) => {
    res.json(await runRoutine('getRoutine', req, {}));
  });
  router.post('/:botId/routines/:routineId/pause', business, async (req, res) => {
    res.json(await runRoutine('pauseRoutine', req, {}));
  });
  router.post('/:botId/routines/:routineId/resume', business, async (req, res) => {
    res.json(await runRoutine('resumeRoutine', req, {}));
  });
  router.post('/:botId/routines/:routineId/check', business, async (req, res) => {
    res.json(await runRoutine('checkRoutine', req, req.body));
  });
  router.post('/:botId/routines/:routineId', business, async (req, res) => {
    res.json(await runRoutine('updateRoutine', req, req.body));
  });
  router.delete('/:botId/routines/:routineId', business, async (req, res) => {
    validateObject(req.body);
    res.json(await runRoutine('archiveRoutine', req, {}));
  });
  return router;
}