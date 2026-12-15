import { Router } from 'express';
import { readPageParameter } from '../security.mjs';

export function createVaultsRouter({ business, vaultService }) {
  const router = Router();
  router.get('/', business, async (req, res) => {
    res.json(await vaultService.listVaults(req.context, readPageParameter(req)));
  });
  router.get('/:vaultId/entries', business, async (req, res) => {
    res.json(await vaultService.listVaultAuthEntries(req.context, req.params.vaultId, readPageParameter(req)));
  });
  return router;
}