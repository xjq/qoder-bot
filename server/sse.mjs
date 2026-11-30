import { AppError, asAppError, errorEnvelope } from './errors.mjs';
import { cloudPage, normalizeMessage } from './sync-service.mjs';

const BUFFER_LIMIT = 1024 * 1024;
const HEARTBEAT_MS = 15000;
const STATE_COUNT_LIMIT = 4096;
// Retain final IDs until resync so cache failures cannot resurrect late deltas.
const checkStateLimit = (bytes, count) => {
  if (bytes > BUFFER_LIMIT || count > STATE_COUNT_LIMIT) throw new AppError('SYNC_FAILED');
};
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const cloudError = () => new AppError('CLOUD_ERROR');
const BODY_NETWORK_CODES = new Set(['UND_ERR_SOCKET', 'UND_ERR_BODY_TIMEOUT', 'ECONNRESET', 'ETIMEDOUT']);
const streamError = error => error instanceof AppError ? asAppError(error)
  : new AppError('CLOUD_ERROR', { retryable: !(error instanceof SyntaxError) && BODY_NETWORK_CODES.has(error?.cause?.code) });

function eventId(value) {
  if (typeof value !== 'string' || !value || /[\r\n\0]/.test(value)) throw cloudError();
  return value;
}

export function createSseParser(onFrame) {
  let line = '', skipLf = false, id = null, event = 'message', data = [], bytes = 0;
  const reset = () => { id = null; event = 'message'; data = []; bytes = 0; };
  const acceptLine = () => {
    const current = line;
    line = '';
    if (!current) {
      const frame = data.length ? { id, event, data: data.join('\n') } : null;
      reset();
      if (frame) onFrame(frame);
      return;
    }
    if (current.startsWith(':')) return;
    const colon = current.indexOf(':');
    const field = colon < 0 ? current : current.slice(0, colon);
    let value = colon < 0 ? '' : current.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'data') data.push(value);
    else if (field === 'event') event = value || 'message';
    else if (field === 'id') {
      if (/\0/.test(value)) throw cloudError();
      id = value || null;
    }
  };
  return {
    push(text) {
      let start = 0;
      for (let i = 0; i < text.length; i++) {
        const character = text[i];
        if (skipLf) {
          skipLf = false;
          if (character === '\n') { start = i + 1; continue; }
        }
        if (character !== '\r' && character !== '\n') continue;
        const part = text.slice(start, i);
        bytes += Buffer.byteLength(part) + 1;
        if (bytes > BUFFER_LIMIT) throw cloudError();
        line += part;
        acceptLine();
        skipLf = character === '\r';
        start = i + 1;
      }
      const part = text.slice(start);
      bytes += Buffer.byteLength(part);
      if (bytes > BUFFER_LIMIT) throw cloudError();
      line += part;
    },
    // An unterminated event is not a complete cloud event and cannot advance a cursor.
    finish() { line = ''; skipLf = false; reset(); },
  };
}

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
    const failed = () => { cleanup(); reject(cloudError()); };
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
  if (frameId !== null) eventId(frameId);
  return writeRaw(res, `${frameId === null ? '' : `id: ${frameId}\n`}event: qoderbot\ndata: ${JSON.stringify(event)}\n\n`);
}

function parseCloudFrame(frame) {
  let raw;
  try { raw = JSON.parse(frame.data); } catch { throw cloudError(); }
  if (!object(raw) || typeof raw.type !== 'string' || !raw.type) throw cloudError();
  if (frame.id !== null && frame.id !== undefined) eventId(frame.id);
  return raw;
}

export function normalizeCloudFrame(frame, sessionId) {
  return normalizeRawFrame(parseCloudFrame(frame), sessionId);
}

function normalizeRawFrame(raw, sessionId) {
  const wrap = (event, frameId = null) => ({ event: { ...event, sessionId }, frameId });
  if (raw.type === 'event_start') {
    if (!object(raw.event) || typeof raw.event.type !== 'string' || !raw.event.type) throw cloudError();
    const messageId = eventId(raw.event.id);
    return raw.event.type === 'agent.message' ? wrap({ type: 'message.start', messageId }) : null;
  }
  if (raw.type === 'event_delta') {
    const messageId = eventId(raw.event_id);
    const delta = raw.delta;
    if (!object(delta) || typeof delta.type !== 'string' || !delta.type) throw cloudError();
    if (delta.type !== 'content_delta') return null;
    if (!Number.isSafeInteger(delta.index) || delta.index < 0 || !object(delta.content)
      || typeof delta.content.type !== 'string' || !delta.content.type) throw cloudError();
    if (delta.content.type !== 'text') return null;
    if (typeof delta.content.text !== 'string') throw cloudError();
    return wrap({ type: 'message.delta', messageId, text: delta.content.text });
  }
  const id = eventId(raw.id);
  const message = normalizeMessage(raw, sessionId);
  if (message) return wrap({ type: 'message.complete', message: { ...message, images: message.images.map(image => ({ ...image, data: null })) } }, id);
  const statuses = {
    'session.status_running': 'running', 'session.status_rescheduled': 'running',
    'session.status_idle': 'idle',
    'session.status_terminated': 'unavailable',
  };
  const status = Object.hasOwn(statuses, raw.type) ? statuses[raw.type] : null;
  if (status) {
    return wrap({ type: 'session.status', status, archived: false }, id);
  }
  return wrap({ type: 'cursor' }, id);
}

export async function proxySessionStream(req, res, client, sessionId, cursor,
  { context, botService, sessionService }) {
  let reader, releaseStream, timer, stopReason, disconnected = false, finishing = false;
  let buffering = false, pumpDone = true, bufferedBytes = 0, warning = false;
  let lastWrite = Date.now();
  const chunks = [], completeIds = new Set(), hiddenIds = new Set();
  let idBytes = 0;
  const checkId = id => checkStateLimit(idBytes + Buffer.byteLength(id), completeIds.size + hiddenIds.size + 1);
  const forgetHidden = id => { if (hiddenIds.delete(id)) idBytes -= Buffer.byteLength(id); };
  const originalWarning = context.cacheWarning;
  const ctx = { ...context, cacheWarning() {
    if (!context.isCurrent()) return;
    if (!res.headersSent) originalWarning?.();
    warning = true;
  } };
  let rejectInterrupted;
  const interrupted = new Promise((resolve, reject) => { rejectInterrupted = reject; });
  interrupted.catch(() => {});
  const interrupt = error => rejectInterrupted(error);
  const onClose = () => {
    disconnected = true;
    interrupt(new AppError('CONFIG_CHANGED'));
    context.controller.abort();
  };
  const onAbort = () => {
    interrupt(stopReason ?? new AppError('CONFIG_CHANGED'));
    if (!stopReason && !finishing) {
      if (res.writableNeedDrain) res.destroy();
      else if (res.headersSent && !res.writableEnded) res.end();
    }
  };
  // Bot service calls stop synchronously. All async error writes belong to this proxy's loop.
  const stop = error => {
    stopReason ??= asAppError(error);
    interrupt(stopReason);
    context.controller.abort();
    if (res.writableNeedDrain) res.destroy();
  };
  const check = () => {
    ctx.assertCurrent();
    if (stopReason) throw stopReason;
    if (disconnected || context.signal.aborted || res.destroyed || res.writableEnded) throw new AppError('CONFIG_CHANGED');
  };
  const wait = promise => Promise.race([promise, interrupted]);
  const write = async (event, id = null) => {
    check();
    if (!await writeSse(res, event, id)) throw new AppError('CONFIG_CHANGED');
    lastWrite = Date.now();
  };
  const flushWarning = async () => {
    if (!warning) return;
    warning = false;
    await write({ type: 'error', sessionId, ...errorEnvelope(new AppError('CACHE_ERROR')) });
  };
  const waitLive = async promise => {
    for (;;) {
      const heartbeat = new Promise(resolve => {
        timer = setTimeout(() => resolve({ heartbeat: true }), Math.max(0, HEARTBEAT_MS - (Date.now() - lastWrite)));
      });
      let result;
      try { result = await wait(Promise.race([promise, heartbeat])); }
      finally { clearTimeout(timer); timer = undefined; }
      if (!result?.heartbeat) return result;
      check();
      if (!await writeRaw(res, ': heartbeat\n\n')) throw new AppError('CONFIG_CHANGED');
      lastWrite = Date.now();
    }
  };
  res.once('close', onClose);
  context.signal.addEventListener('abort', onAbort, { once: true });
  let pump = Promise.resolve();
  try {
    check();
    if (cursor !== null && cursor !== undefined
      && (typeof cursor !== 'string' || !cursor || /[\r\n\0]/.test(cursor))) throw new AppError('INVALID_INPUT');
    const state = await wait(sessionService.getSessionState(ctx, sessionId));
    check();
    let session = state.session;
    if (session.archived || session.status === 'unavailable') throw new AppError('SESSION_UNAVAILABLE');
    await wait(botService.assertLive(ctx, session.botId));
    check();
    releaseStream = botService.registerBotStream(ctx, session.botId, stop);
    const upstream = await wait(client.openStream(sessionId, cursor));
    check();
    if (upstream.status !== 200 || !upstream.body
      || upstream.headers?.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'text/event-stream') throw cloudError();
    reader = upstream.body.getReader();
    let rejectPump;
    const pumpFailure = new Promise((resolve, reject) => { rejectPump = reject; });
    pumpFailure.catch(() => {});
    if (!cursor) {
      buffering = true;
      pumpDone = false;
      pump = (async () => {
        while (buffering) {
          const chunk = await reader.read();
          if (chunk.done) break;
          bufferedBytes += chunk.value.byteLength;
          if (bufferedBytes > BUFFER_LIMIT) throw cloudError();
          chunks.push(chunk.value);
        }
      })().catch(error => {
        stopReason ??= context.isCurrent() && !context.signal.aborted ? streamError(error) : new AppError('CONFIG_CHANGED');
        rejectPump(stopReason);
        interrupt(stopReason);
        context.controller.abort();
      }).finally(() => { pumpDone = true; });
    }
    const history = [];
    if (!cursor) {
      let page = null, historyBytes = 0, pageBytes = 0;
      const seen = new Set();
      do {
        const result = cloudPage(await wait(Promise.race([client.listEvents(sessionId, page), pumpFailure])));
        check();
        for (const raw of result.data) {
          const normalized = normalizeCloudFrame({ id: null, data: JSON.stringify(raw) }, sessionId);
          if (normalized) {
            historyBytes += Buffer.byteLength(JSON.stringify(normalized));
            checkStateLimit(historyBytes, history.length + 1);
            history.push(normalized);
          }
        }
        page = result.nextPage;
        if (page && seen.has(page)) throw cloudError();
        if (page) {
          pageBytes += Buffer.byteLength(page);
          checkStateLimit(pageBytes, seen.size + 1);
          seen.add(page);
        }
      } while (page);
      history.reverse();
      buffering = false;
    }
    check();
    res.status(200);
    res.set('Content-Type', 'text/event-stream');
    res.set('Cache-Control', 'no-store');
    const processFrame = async normalized => {
      if (!normalized) return;
      check();
      let { event } = normalized;
      const { frameId } = normalized;
      if (event.type === 'message.complete' && event.message.role === 'user' && session.welcome) {
        if (session.welcome.status !== 'sent') {
          session = (await wait(sessionService.getSessionState(ctx, sessionId))).session;
          check();
          if (session.welcome?.status !== 'sent') throw new AppError('SEND_OUTCOME_UNKNOWN');
        }
        if (event.message.id === session.welcome?.messageId) event = { type: 'cursor', sessionId };
      }
      if (frameId !== null && completeIds.has(frameId)) return;
      if (['message.start', 'message.delta'].includes(event.type) && completeIds.has(event.messageId)) return;
      if (frameId !== null) checkId(frameId);
      if (event.type === 'message.complete') {
        ctx.assertCurrent();
        try { ctx.cache.upsertMessages(sessionId, [event.message]); }
        catch { ctx.cacheWarning(); }
      }
      if (event.type === 'session.status') {
        // Replayed idle cannot release a cancel guard or enable sending. Only a fresh GET can.
        if (event.status === 'idle') {
          const fresh = await wait(sessionService.getSessionState(ctx, sessionId));
          check();
          session = fresh.session;
          event.status = session.status;
        }
        event.archived = session.archived;
        session = { ...session, status: event.status, archived: event.archived };
      }
      await write(event, frameId);
      if (frameId !== null) { completeIds.add(frameId); idBytes += Buffer.byteLength(frameId); }
      await flushWarning();
      if (event.type === 'session.status' && (event.archived || event.status === 'unavailable')) {
        throw new AppError(event.archived ? 'BOT_ARCHIVED' : 'SESSION_UNAVAILABLE');
      }
    };
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let frames = [];
    const parser = createSseParser(frame => frames.push(frame));
    const processChunk = async chunk => {
      if (chunk.byteLength > BUFFER_LIMIT) throw cloudError();
      parser.push(decoder.decode(chunk, { stream: true }));
      const currentFrames = frames;
      frames = [];
      for (const frame of currentFrames) {
        const raw = parseCloudFrame(frame);
        const normalized = normalizeRawFrame(raw, sessionId);
        if (raw.type === 'event_start' && raw.event.type !== 'agent.message'
          && !completeIds.has(raw.event.id) && !hiddenIds.has(raw.event.id)) {
          checkId(raw.event.id);
          hiddenIds.add(raw.event.id);
          idBytes += Buffer.byteLength(raw.event.id);
        }
        if (raw.type === 'event_delta' && hiddenIds.has(raw.event_id)) continue;
        if (normalized?.frameId !== null && normalized?.frameId !== undefined) forgetHidden(normalized.frameId);
        await processFrame(normalized);
      }
    };
    for (const event of history) await processFrame(event);
    history.length = 0;
    while (chunks.length) {
      const chunk = chunks.shift();
      bufferedBytes -= chunk.byteLength;
      await processChunk(chunk);
    }
    await write({ type: 'ready', sessionId });
    await flushWarning();
    for (;;) {
      check();
      if (chunks.length) {
        const chunk = chunks.shift();
        bufferedBytes -= chunk.byteLength;
        await processChunk(chunk);
        continue;
      }
      if (!pumpDone) { await waitLive(pump); continue; }
      const chunk = await waitLive(reader.read());
      check();
      if (chunk.done) {
        parser.push(decoder.decode());
        parser.finish();
        break;
      }
      await processChunk(chunk.value);
    }
  } catch (error) {
    finishing = true;
    let safe = !context.isCurrent() || (context.signal.aborted && !stopReason)
      ? new AppError('CONFIG_CHANGED') : streamError(stopReason ?? error);
    if (!res.headersSent && !disconnected) {
      res.removeHeader('Content-Type');
      throw safe;
    }
    if (!disconnected && !res.destroyed && !res.writableEnded) {
      if (safe.code === 'PAT_INVALID' && context.isCurrent()) {
        try { req.app.locals.configStore.clear(); } catch (error) { safe = asAppError(error); }
      }
      try { await writeSse(res, { type: 'error', sessionId, ...errorEnvelope(safe) }); } catch { /* Closed transport. */ }
    }
  } finally {
    finishing = true;
    buffering = false;
    clearTimeout(timer);
    res.removeListener('close', onClose);
    context.signal.removeEventListener('abort', onAbort);
    releaseStream?.();
    context.controller.abort();
    if (reader) {
      try { await reader.cancel(); } catch { /* The upstream may already be disconnected. */ }
      try { reader.releaseLock(); } catch { /* Pending read is canceled by the controller. */ }
    }
    chunks.length = 0;
    completeIds.clear();
    hiddenIds.clear();
    if (res.headersSent && !res.destroyed && !res.writableEnded) res.end();
  }
}
