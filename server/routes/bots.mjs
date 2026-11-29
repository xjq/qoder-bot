import { Router } from 'express';
import { readPageParameter, validateObject } from '../security.mjs';

export function createBotsRouter({ business, botService, sessionService }) {
  const router = Router();
  router.get('/', business, async (req, res) => {
    res.json(await botService.listBots(req.context, readPageParameter(req)));
  });
  router.post('/', business, async (req, res) => {
    res.status(201).json(await botService.createBot(req.context, req.body));
  });
  router.get('/:botId', business, async (req, res) => {
    res.json(await botService.getBotState(req.context, req.params.botId));
  });
  router.post('/:botId/group', business, async (req, res) => {
    res.json(await botService.updateBotGroup(req.context, req.params.botId, req.body));
  });
  router.post('/:botId/group/check', business, async (req, res) => {
    res.json(await botService.checkBotGroup(req.context, req.params.botId, req.body));
  });
  router.delete('/:botId', business, async (req, res) => {
    validateObject(req.body);
    res.json(await botService.deleteBot(req.context, req.params.botId));
  });
  router.get('/:botId/session', business, async (req, res) => {
    res.json(await sessionService.findSession(req.context, req.params.botId));
  });
  router.post('/:botId/session', business, async (req, res) => {
    validateObject(req.body);
    res.json(await sessionService.startSession(req.context, req.params.botId));
  });
  return router;
}
