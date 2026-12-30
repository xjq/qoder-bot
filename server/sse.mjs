import { AppError, asAppError, errorEnvelope } from './errors.mjs';
import { runSessionStream } from './stream.mjs';

function writeRaw(res, text) {
  if (res.destroyed || res.writableEnded) return Promise.resolve(false);
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      res.removeListener('drain', drained);
      res.removeListener('close', closed);
      res.removeListener('error', failed);
    };
    const drained = () => { cleanup(); resolve(!res.destroyed && !res.writableEnded); };
    const closed = () => { cleanup(); resolve(false); };
    const failed = () => { cleanup(); reject(new AppError('CLOUD_ERROR')); };
    res.once('drain', drained);
    res.once('close', closed);
    res.once('error', failed);
    try {
      if (res.write(text)) drained();
      else if (res.destroyed || res.writableEnded) closed();
    } catch { failed(); }
  });
}

export function writeSse(res, event, frameId = null) {
  if (frameId !== null && (typeof frameId !== 'string' || !frameId || /[\r\n\0]/.test(frameId))) throw new AppError('CLOUD_ERROR');
  return writeRaw(res, `${frameId === null ? '' : `id: ${frameId}\n`}event: qoderbot\ndata: ${JSON.stringify(event)}\n\n`);
}

export async function proxySessionStream(req, res, client, sessionId, cursor, { context, botService, sessionService, routineService, skillService, rotationService, botRelayService }) {
  let disconnected = false;
  const onClose = () => { disconnected = true; context.controller.abort(); };
  res.once('close', onClose);
  try {
    await runSessionStream(client, sessionId, cursor, {
      context, botService, sessionService, routineService, skillService, rotationService, botRelayService,
      onOpen() { res.status(200); res.set('Content-Type', 'text/event-stream'); res.set('Cache-Control', 'no-store'); },
      onEvent: ({ event, frameId }) => writeSse(res, event, frameId),
      onHeartbeat: () => writeRaw(res, ': heartbeat\n\n'),
      onInterrupt(reason) {
        if (res.writableNeedDrain) res.destroy();
        else if (!reason && res.headersSent && !res.writableEnded) res.end();
      },
    });
  } catch (error) {
    let safe = asAppError(error);
    if (!res.headersSent && !disconnected) { res.removeHeader('Content-Type'); throw safe; }
    if (!disconnected && !res.destroyed && !res.writableEnded) {
      safe = await req.app.locals.runtime.handleError(context, safe);
      try { await writeSse(res, { type: 'error', sessionId, ...errorEnvelope(safe) }); } catch { /* Closed transport. */ }
    }
  } finally {
    res.removeListener('close', onClose);
    if (res.headersSent && !res.destroyed && !res.writableEnded) res.end();
  }
}
