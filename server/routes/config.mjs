import { Router } from 'express';
import { AppError } from '../errors.mjs';
import { validateObject } from '../security.mjs';

export function createConfigRouter({ configStore, configure, getConfig }) {
  const router = Router();
  const publicState = state => ({ configured: state.pat !== null, revision: state.revision, sync: state.sync });
  router.get('/', async (req, res) => res.json(publicState(await getConfig())));
  router.post('/', async (req, res) => {
    const { pat } = validateObject(req.body, ['pat']);
    if (typeof pat !== 'string' || /[\r\n]/.test(pat) || !pat.trim() || [...pat.trim()].length > 16000) {
      throw new AppError('INVALID_INPUT');
    }
    req.configurationHandled = true;
    const state = await configure(pat.trim(), res, req.configCandidate);
    res.set('X-QoderBot-Revision', state.revision).json(publicState(state));
  });
  router.delete('/', (req, res) => {
    req.configurationHandled = true;
    const state = configStore.clear(req.configCandidate.changeId);
    res.set('X-QoderBot-Revision', state.revision).status(204).end();
  });
  return router;
}
