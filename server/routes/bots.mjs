import { Router } from 'express';
import { readPageParameter } from '../security.mjs';
import { validateObject } from '../validation.mjs';
import { AppError } from '../errors.mjs';

export function createBotsRouter({ business, botService, sessionService, runtime, mcpService }) {
  const router = Router();
  router.get('/', business, async (req, res) => {
    res.json(await botService.listBots(req.context, readPageParameter(req)));
  });
  router.post('/', business, async (req, res) => {
    res.status(201).json(await runtime.executeInContext('createBot', req.body, req.context));
  });
  router.post('/group', business, async (req, res) => {
    res.status(201).json(await runtime.executeInContext('createGroupBot', req.body, req.context));
  });
  router.get('/:botId', business, async (req, res) => {
    res.json(await botService.getBotState(req.context, req.params.botId));
  });
  router.get('/:botId/members', business, async (req, res) => {
    res.json(await botService.getGroupMembers(req.context, req.params.botId));
  });
  router.post('/:botId/members', business, async (req, res) => {
    res.json(await botService.updateGroupMembers(req.context, req.params.botId, req.body));
  });
  router.post('/:botId/members/check', business, async (req, res) => {
    res.json(await botService.checkGroupMembers(req.context, req.params.botId, req.body));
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
  router.post('/:botId/vaults', business, async (req, res) => {
    res.json(await botService.updateBotVaults(req.context, req.params.botId, req.body));
  });
  router.post('/:botId/vaults/check', business, async (req, res) => {
    res.json(await botService.checkBotVaults(req.context, req.params.botId, req.body));
  });
  router.get('/:botId/model', business, async (req, res) => {
    res.json(await runtime.executeInContext('getBotModel', { botId: req.params.botId }, req.context));
  });
  router.post('/:botId/model', business, async (req, res) => {
    validateObject(req.body, ['modelId']);
    res.json(await runtime.executeInContext('updateBotModel', { botId: req.params.botId, modelId: req.body.modelId }, req.context));
  });
  router.post('/:botId/model/check', business, async (req, res) => {
    validateObject(req.body, ['modelId']);
    res.json(await runtime.executeInContext('checkBotModel', { botId: req.params.botId, modelId: req.body.modelId }, req.context));
  });
  // Issue #149: single-Bot MCP switch (same core and state as the marketplace page).
  router.post('/:botId/mcp/:serviceId', business, async (req, res) => {
    validateObject(req.body, ['enabled']);
    if (typeof req.body.enabled !== 'boolean') throw new AppError('INVALID_INPUT');
    res.json(await mcpService.setBotMcp(req.context, req.params.serviceId, req.params.botId, req.body.enabled));
  });
  router.post('/:botId/mcp/:serviceId/check', business, async (req, res) => {
    validateObject(req.body, ['enabled']);
    if (typeof req.body.enabled !== 'boolean') throw new AppError('INVALID_INPUT');
    res.json(await mcpService.checkBotMcp(req.context, req.params.serviceId, req.params.botId, req.body));
  });
  router.delete('/:botId', business, async (req, res) => {
    validateObject(req.body);
    res.json(await botService.deleteBot(req.context, req.params.botId));
  });
  // Issue #148 (v22): read-only check of one relayed message; never writes or re-delivers.
  router.post('/:botId/relay/check', business, async (req, res) => {
    validateObject(req.body, ['operationId', 'targetBotId']);
    res.json(await runtime.executeInContext('checkRelayDelivery', { botId: req.params.botId, ...req.body }, req.context));
  });
  router.get('/:botId/session', business, async (req, res) => {
    res.json(await sessionService.findSession(req.context, req.params.botId));
  });
  router.get('/:botId/messages', business, async (req, res) => {
    res.json(await sessionService.getTimeline(req.context, req.params.botId, readPageParameter(req)));
  });
  router.post('/:botId/session', business, async (req, res) => {
    validateObject(req.body);
    res.json(await sessionService.startSession(req.context, req.params.botId));
  });
  return router;
}
