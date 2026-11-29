import { Router } from 'express';
import { readPageParameter, validateObject } from '../security.mjs';
import { errorEnvelope } from '../errors.mjs';

export function createBotsRouter({ business, botService, sessionService }) {
  const router = Router();
  router.get('/', business, async (req, res) => {
    res.json(await botService.listBots(req.context, readPageParameter(req)));
  });
  router.post('/', business, async (req, res) => {
    const { bot } = await botService.createBot(req.context, req.body);
    let initialization;
    try { initialization = await sessionService.startSession(req.context, bot.id); }
    catch (error) {
      req.context.assertCurrent();
      if (error.code === 'PAT_INVALID' || error.code === 'PAT_REQUIRED') throw error;
      initialization = { session: null, initializationError: errorEnvelope(error).error };
    }
    req.context.assertCurrent();
    res.status(201).json({ bot, ...initialization });
  });
  router.get('/:botId', business, async (req, res) => {
    res.json(await botService.getBotState(req.context, req.params.botId));
  });
  router.post('/:botId/name', business, async (req, res) => {
    res.json(await botService.updateBotName(req.context, req.params.botId, req.body));
  });
  router.post('/:botId/name/check', business, async (req, res) => {
    res.json(await botService.checkBotName(req.context, req.params.botId, req.body));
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
