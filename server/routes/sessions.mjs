import { Router } from 'express';
import { AppError } from '../errors.mjs';
import { readPageParameter } from '../security.mjs';
import { validateObject } from '../validation.mjs';

export function createSessionsRouter({ business, botService, sessionService, routineService, skillService, rotationService, botRelayService }) {
  const router = Router();
  router.get('/:sessionId', business, async (req, res) => {
    res.json(await sessionService.getSessionState(req.context, req.params.sessionId));
  });
  router.get('/:sessionId/messages', business, async (req, res) => {
    res.json(await sessionService.getHistory(req.context, req.params.sessionId, readPageParameter(req)));
  });
  router.post('/:sessionId/messages', business, async (req, res) => {
    const { parseMessageMultipart } = await import('../multipart.mjs');
    const parsed = await parseMessageMultipart(req);
    res.status(202).json(await sessionService.sendMessage(req.context, req.params.sessionId, parsed));
  });
  router.post('/:sessionId/cancel', business, async (req, res) => {
    validateObject(req.body);
    const ack = await sessionService.cancelSession(req.context, req.params.sessionId);
    res.status(ack.status).json(ack.data);
  });
  router.get('/:sessionId/stream', business, async (req, res) => {
    const cursor = req.headers['last-event-id'] ?? null;
    if (cursor !== null && (typeof cursor !== 'string' || cursor.length > 16000 || /[\r\n]/.test(cursor))) throw new AppError('INVALID_INPUT');
    await sessionService.getSessionState(req.context, req.params.sessionId);
    const { proxySessionStream } = await import('../sse.mjs');
    req.context.assertCurrent();
    return proxySessionStream(req, res, req.context.client, req.params.sessionId, cursor,
      { context: req.context, botService, sessionService, routineService, skillService, rotationService, botRelayService });
  });
  return router;
}
