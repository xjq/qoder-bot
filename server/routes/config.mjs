import { Router } from 'express';
import { validateObject, validatePat } from '../validation.mjs';

export function createConfigRouter({ runtime }) {
  const router = Router();
  const publicState = state => ({ configured: state.pat !== null, revision: state.revision, sync: state.sync });
  router.get('/', async (req, res) => res.json(publicState(await runtime.getConfig())));
  router.post('/', async (req, res) => {
    const { pat } = validateObject(req.body, ['pat']);
    const normalized = validatePat(pat);
    req.configurationHandled = true;
    const state = await runtime.configure(normalized, req.configCandidate);
    res.set('X-QoderBot-Revision', state.revision).json(publicState(state));
  });
  router.delete('/', async (req, res) => {
    req.configurationHandled = true;
    const state = await runtime.disconnect(req.configCandidate);
    res.set('X-QoderBot-Revision', state.revision).status(204).end();
  });
  return router;
}
