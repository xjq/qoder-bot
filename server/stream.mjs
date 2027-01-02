import { AppError, asAppError, errorEnvelope } from './errors.mjs';
import { cloudPage, collectPages, normalizeMessage, normalizeEventMessages } from './sync-service.mjs';
import { hasRelayUserPrefix, parseRelayMetaEvent } from './bot-format.mjs';
import { normalizeThreads, groupMessageContext } from './group-speakers.mjs';
import { projectMcpCall } from './mcp-events.mjs';

const encoder = new TextEncoder();
const byteLength = value => encoder.encode(value).byteLength;

const BUFFER_LIMIT = 1024 * 1024;
const HEARTBEAT_MS = 15000;
const STATE_COUNT_LIMIT = 4096;
// Issue #148: a relayed user.message is held this long for its adjacent system.message record.
const RELAY_HOLD_MS = 100;
// Identity, configuration and source-archive failures stop the stream; any other failure of a
// client-executed tool is reported to the Bot as that tool's result.
const TOOL_FATAL_CODES = ['CONFIG_CHANGED', 'PAT_INVALID', 'PAT_REQUIRED', 'BOT_ARCHIVED'];
// Retain final IDs until resync so cache failures cannot resurrect late deltas.
const checkStateLimit = (bytes, count) => {
  if (bytes > BUFFER_LIMIT || count > STATE_COUNT_LIMIT) throw new AppError('SYNC_FAILED');
};
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const cloudError = () => new AppError('CLOUD_ERROR');
// C025: graceful stream exit after a session.rotated frame — not an error, no error frame.
const ROTATION_EXIT = Symbol('rotation-exit');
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
        bytes += byteLength(part) + 1;
        if (bytes > BUFFER_LIMIT) throw cloudError();
        line += part;
        acceptLine();
        skipLf = character === '\r';
        start = i + 1;
      }
      const part = text.slice(start);
      bytes += byteLength(part);
      if (bytes > BUFFER_LIMIT) throw cloudError();
      line += part;
    },
    // An unterminated event is not a complete cloud event and cannot advance a cursor.
    finish() { line = ''; skipLf = false; reset(); },
  };
}

function parseCloudFrame(frame) {
  let raw;
  try { raw = JSON.parse(frame.data); } catch { throw cloudError(); }
  if (!object(raw) || typeof raw.type !== 'string' || !raw.type) throw cloudError();
  if (frame.id !== null && frame.id !== undefined) eventId(frame.id);
  return raw;
}

// `mcpCalls` is the set of catalog MCP call ids already seen in this stream (or page): a
// result frame is emitted only for one of them, so every mcp.tool_result carries a real callId.
export function normalizeCloudFrame(frame, sessionId, group = null, mcpCalls = new Set()) {
  return normalizeRawFrame(parseCloudFrame(frame), sessionId, group, mcpCalls);
}

function normalizeRawFrame(raw, sessionId, group = null, mcpCalls = new Set()) {
  const wrap = (event, frameId = null) => ({ event: { ...event, sessionId }, frameId });
  if (raw.type === 'event_start') {
    // C023: group chats never stream Coordinator incremental output; members arrive complete.
    if (group) return null;
    if (!object(raw.event) || typeof raw.event.type !== 'string' || !raw.event.type) throw cloudError();
    const messageId = eventId(raw.event.id);
    return raw.event.type === 'agent.message' ? wrap({ type: 'message.start', messageId }) : null;
  }
  if (raw.type === 'event_delta') {
    if (group) return null;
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
  // Issue #149: MCP tool activity is emitted as a sanitized frame carrying the cloud event ID
  // (cursor advance, idempotent replay). Raw tool input, result payloads and error text are
  // dropped in mcp-events. Only a call to a catalog service and the result that matches it are
  // frames; an orphan or unlinked result falls through to the cursor frame below, so a client
  // never receives a frame it would reject and replay. Group main threads never surface member
  // MCP activity (C023 scope).
  if (!group) {
    const mcp = projectMcpCall(raw, sessionId, mcpCalls);
    if (mcp) return wrap(mcp, eventId(mcp.eventId));
  }
  const id = eventId(raw.id);
  const message = normalizeMessage(raw, sessionId, group);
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

export async function runSessionStream(client, sessionId, cursor,
  { context, botService, sessionService, routineService, skillService, rotationService, botRelayService, onEvent, onHeartbeat = () => {}, onOpen = () => {}, onInterrupt = () => {} }) {
  let reader, upstreamBody, releaseStream, releaseRotation, timer, stopReason, finished = false, pendingRead = null;
  let rotationExit = false;
  const discardBody = body => { try { Promise.resolve(body?.cancel()).catch(() => {}); } catch { /* Closed upstream. */ } };
  let buffering = false, pumpDone = true, bufferedBytes = 0, warning = false;
  let lastWrite = Date.now();
  const chunks = [], completeIds = new Set(), hiddenIds = new Set(), mcpCalls = new Set();
  let idBytes = 0;
  // Issue #148: relay state. Custom tool calls the core answers itself pause the cloud turn
  // until the result is returned; the idle frame the cloud emits meanwhile ("requires_action")
  // is not a real end of turn and is folded into a cursor.
  const handledCustomToolIds = new Set();
  let currentTurnHop = null, turnRelayCount = 0;
  let pendingRelay = null, relayTimer, relayDue, notifyRelayDue;
  // A fresh, unresolved signal per held message; the hold timer resolves it.
  const armRelaySignal = () => { relayDue = new Promise(resolve => { notifyRelayDue = resolve; }); };
  armRelaySignal();
  let flushPendingRelay = async () => {};
  const checkId = id => checkStateLimit(idBytes + byteLength(id), completeIds.size + hiddenIds.size + 1);
  const forgetHidden = id => { if (hiddenIds.delete(id)) idBytes -= byteLength(id); };
  const originalWarning = context.cacheWarning;
  const ctx = { ...context, cacheWarning() {
    if (!context.isCurrent()) return;
    originalWarning?.();
    warning = true;
  } };
  let rejectInterrupted;
  const interrupted = new Promise((resolve, reject) => { rejectInterrupted = reject; });
  interrupted.catch(() => {});
  const interrupt = error => rejectInterrupted(error);
  const onAbort = () => {
    interrupt(stopReason ?? new AppError('CONFIG_CHANGED'));
    onInterrupt(stopReason);
  };
  // Bot guards interrupt synchronously; transports own all error delivery.
  const stop = error => {
    stopReason ??= asAppError(error);
    interrupt(stopReason);
    context.controller.abort();
  };
  const check = () => {
    ctx.assertCurrent();
    if (stopReason) throw stopReason;
    if (context.signal.aborted) throw new AppError('CONFIG_CHANGED');
  };
  const wait = promise => Promise.race([promise, interrupted]);
  const write = async (event, id = null) => {
    check();
    const accepted = await wait(Promise.resolve().then(() => onEvent({ event, frameId: id })));
    if (accepted === false) throw new AppError('CONFIG_CHANGED');
    check();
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
      try { result = await wait(Promise.race([promise, heartbeat, ...(pendingRelay ? [relayDue] : [])])); }
      finally { clearTimeout(timer); timer = undefined; }
      // The held user.message got no adjacent record in time: release it before waiting again.
      if (result?.relay) {
        check();
        await flushPendingRelay();
        lastWrite = Date.now();
        continue;
      }
      if (!result?.heartbeat) return result;
      check();
      if (await wait(Promise.resolve().then(() => onHeartbeat())) === false) throw new AppError('CONFIG_CHANGED');
      check();
      lastWrite = Date.now();
    }
  };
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
    const bot = await wait(botService.assertLive(ctx, session.botId));
    check();
    // C023 group orchestration: single main-session stream; member replies arrive complete via
    // agent.thread_message_received. Thread→speaker map refreshes read-only on demand.
    const group = bot?.kind === 'group'
      ? { groupBotId: bot.id, threads: new Map(), dirty: true, live: false, turnActive: false, replies: 0, cancelledStop: false }
      : null;
    const ensureThreads = async () => {
      if (!group || !group.dirty) return;
      group.dirty = false;
      try {
        const raw = await wait(collectPages(page => client.listSessionThreads(sessionId, page), ctx));
        check();
        for (const [key, value] of normalizeThreads(raw)) group.threads.set(key, value);
      } catch (error) {
        const safe = asAppError(error);
        if (['CONFIG_CHANGED', 'PAT_INVALID', 'PAT_REQUIRED', 'BOT_ARCHIVED'].includes(safe.code)) throw safe;
        group.dirty = true;
      }
    };
    const markDirty = raw => {
      if (raw.type === 'session.thread_created') group.dirty = true;
      else if (raw.type === 'agent.thread_message_received' && typeof raw.from_session_thread_id === 'string'
        && !group.threads.has(raw.from_session_thread_id)) group.dirty = true;
    };
    const groupContext = group ? groupMessageContext({ groupBotId: group.groupBotId, threads: group.threads,
      cache: ctx.cache, cacheWarning: () => ctx.cacheWarning() }) : null;
    releaseStream = botService.registerBotStream(ctx, session.botId, stop);
    const opening = Promise.resolve().then(() => client.openStream(sessionId, cursor)).then(upstream => {
      if (finished || context.signal.aborted || !context.isCurrent()) {
        discardBody(upstream?.body);
        throw new AppError('CONFIG_CHANGED');
      }
      upstreamBody = upstream?.body;
      return upstream;
    });
    const upstream = await wait(opening);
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
      const seen = new Set(), rawHistory = [];
      do {
        const result = cloudPage(await wait(Promise.race([client.listEvents(sessionId, page), pumpFailure])));
        check();
        // Raw events are collected whole: a relayed message and its record may sit on
        // different pages, so pairing happens once, in chronological order, afterwards.
        for (const raw of result.data) {
          if (group) { markDirty(raw); await ensureThreads(); }
          rawHistory.push(raw);
        }
        page = result.nextPage;
        if (page && seen.has(page)) throw cloudError();
        if (page) {
          pageBytes += byteLength(page);
          checkStateLimit(pageBytes, seen.size + 1);
          seen.add(page);
        }
      } while (page);
      // Cloud pages run newest-first. Reverse once to chronological order so both relay pairing
      // (Issue #148) and catalog MCP call/result pairing (Issue #149) see events in order.
      rawHistory.reverse();
      buffering = false;
      // Issue #148: a user.message counts as relayed only when the next event is its valid
      // system.message record; the projection (stripped first line, authoritative sender)
      // replaces the plain one before anything is cached or written.
      const relayed = new Map();
      if (!group) {
        const withoutData = message => ({ ...message, images: message.images.map(image => ({ ...image, data: null })) });
        const messages = normalizeEventMessages(rawHistory, sessionId, { cache: ctx.cache, cacheWarning: () => ctx.cacheWarning() });
        for (const message of messages) if (message.sender) relayed.set(message.id, withoutData(message));
        // The turn in progress when the stream opens decides whether a relay is allowed next.
        const latest = messages.findLastIndex(message => message.role === 'user');
        currentTurnHop = latest < 0 ? 0 : relayed.has(messages[latest].id) ? 1 : 0;
      }
      for (const raw of rawHistory) {
        const normalized = normalizeCloudFrame({ id: null, data: JSON.stringify(raw) }, sessionId, groupContext, mcpCalls);
        if (!normalized) continue;
        const override = normalized.event.type === 'message.complete' ? relayed.get(normalized.event.message.id) : null;
        if (override) normalized.event = { type: 'message.complete', message: override };
        historyBytes += byteLength(JSON.stringify(normalized));
        checkStateLimit(historyBytes, history.length + 1);
        history.push(normalized);
      }
    }
    check();
    await wait(Promise.resolve().then(() => onOpen()));
    check();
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
      if (group && event.type === 'message.complete') {
        if (event.message.role === 'user') { group.turnActive = true; group.replies = 0; group.cancelledStop = false; }
        else group.replies++;
      }
      if (event.type === 'message.complete' && event.message.role === 'user' && !event.message.sender) {
        // A message typed by the human user starts a new turn: per-turn relay bookkeeping restarts.
        // (A relayed message, which carries a sender, is handled where it is paired.)
        currentTurnHop = 0;
        turnRelayCount = 0;
      }
      if (event.type === 'message.complete') {
        ctx.assertCurrent();
        try { ctx.cache.upsertMessages(sessionId, [event.message]); }
        catch { ctx.cacheWarning(); }
        rotationService?.noteMessages(ctx, session.botId, sessionId);
      }
      let groupHint = false;
      if (event.type === 'session.status') {
        if (group && event.status === 'running' && !group.turnActive) { group.turnActive = true; group.replies = 0; group.cancelledStop = false; }
        // Replayed idle cannot release a cancel guard or enable sending. Only a fresh GET can.
        let wasCanceling = false;
        if (event.status === 'idle') {
          wasCanceling = group ? sessionService.isCanceling(ctx, sessionId) : false;
          const fresh = await wait(sessionService.getSessionState(ctx, sessionId));
          check();
          session = fresh.session;
          event.status = session.status;
        }
        event.archived = session.archived;
        session = { ...session, status: event.status, archived: event.archived };
        if (group && event.status === 'idle') {
          groupHint = group.live && group.turnActive && group.replies === 0 && !wasCanceling && !group.cancelledStop;
          group.turnActive = false;
        }
      }
      await write(event, frameId);
      if (frameId !== null) { completeIds.add(frameId); idBytes += byteLength(frameId); }
      await flushWarning();
      if (groupHint) await write({ type: 'error', sessionId, ...errorEnvelope(new AppError('GROUP_NO_MEMBER_REPLY')) });
      if (event.type === 'session.status' && event.status === 'idle') {
        // A confirmed end of turn (never a tool pause, which never reaches here) closes the
        // per-turn relay bookkeeping.
        handledCustomToolIds.clear();
        turnRelayCount = 0;
        rotationService?.noteIdle(ctx, session.botId, sessionId);
      }
      if (event.type === 'session.status' && (event.archived || event.status === 'unavailable')) {
        throw new AppError(event.archived ? 'BOT_ARCHIVED' : 'SESSION_UNAVAILABLE');
      }
    };
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let frames = [];
    const parser = createSseParser(frame => frames.push(frame));
    // A custom tool call pauses the cloud turn until the client returns its result;
    // only registered tools are executed, everything else stays a cursor.
    const answerRoutineTool = async (raw, id) => {
      let outcome;
      try {
        const routine = await routineService.createFromToolCall(ctx, session.botId, { id, name: raw.name, input: raw.input });
        outcome = { status: 'created', routine, error: null };
      } catch (error) {
        check();
        const safe = asAppError(error);
        if (['CONFIG_CHANGED', 'PAT_INVALID', 'PAT_REQUIRED', 'BOT_ARCHIVED'].includes(safe.code)) throw safe;
        const unknown = ['CREATE_OUTCOME_UNKNOWN', 'UPDATE_OUTCOME_UNKNOWN', 'DELETE_OUTCOME_UNKNOWN', 'SEND_OUTCOME_UNKNOWN'].includes(safe.code);
        outcome = { status: unknown ? 'unknown' : 'failed', routine: null, error: errorEnvelope(safe).error };
      }
      const text = outcome.status === 'created'
        ? `已创建定时任务 ${outcome.routine.id}：${outcome.routine.cron} ${outcome.routine.timezone}。`
        : outcome.status === 'failed' ? `定时任务创建失败：${outcome.error.code}。`
          : '定时任务创建结果待确认，请核对当前 Bot 的任务列表，不要自动重试。';
      try { await ctx.client.sendCustomToolResult(sessionId, id, text); check(); }
      catch (error) {
        check();
        const safe = asAppError(error);
        if (['CONFIG_CHANGED', 'PAT_INVALID', 'PAT_REQUIRED', 'BOT_ARCHIVED'].includes(safe.code)) throw safe;
        outcome = { status: 'unknown', routine: outcome.routine, error: errorEnvelope(new AppError('SEND_OUTCOME_UNKNOWN')).error };
      }
      return { type: 'routine.result', sessionId, eventId: id, status: outcome.status, routine: outcome.routine, error: outcome.error };
    };
    const answerSkillTool = async (raw, id) => {
      let outcome;
      try {
        const result = await skillService.createFromToolCall(ctx, session.botId, { id, name: raw.name, input: raw.input });
        outcome = { status: result.status, skill: result.skill, error: result.error ? errorEnvelope(result.error).error : null };
      } catch (error) {
        check();
        const safe = asAppError(error);
        if (['CONFIG_CHANGED', 'PAT_INVALID', 'PAT_REQUIRED', 'BOT_ARCHIVED'].includes(safe.code)) throw safe;
        const unknown = ['SKILL_CREATE_OUTCOME_UNKNOWN', 'UPDATE_OUTCOME_UNKNOWN', 'SEND_OUTCOME_UNKNOWN'].includes(safe.code);
        outcome = { status: unknown ? 'unknown' : 'failed', skill: null, error: errorEnvelope(safe).error };
      }
      const text = outcome.status === 'created'
        ? `已创建 Skill ${outcome.skill.name}（${outcome.skill.id}）并绑定到当前 Bot。绑定对之后新建的会话生效，当前会话不会自动变更。`
        : outcome.status === 'created_unbound'
          ? `Skill 已创建（${outcome.skill.id}）但绑定失败：${outcome.error.code}。不要自动重试创建；请核对后由用户决定是否重新绑定。`
          : outcome.status === 'failed' ? `Skill 创建失败：${outcome.error.code}。`
            : 'Skill 创建/绑定结果待确认，请核对 Skill 列表与当前 Bot 的绑定，不要自动重试。';
      try { await ctx.client.sendCustomToolResult(sessionId, id, text); check(); }
      catch (error) {
        check();
        const safe = asAppError(error);
        if (['CONFIG_CHANGED', 'PAT_INVALID', 'PAT_REQUIRED', 'BOT_ARCHIVED'].includes(safe.code)) throw safe;
        outcome = { status: 'unknown', skill: outcome.skill, error: errorEnvelope(new AppError('SEND_OUTCOME_UNKNOWN')).error };
      }
      return { type: 'skill.result', sessionId, eventId: id, status: outcome.status, skill: outcome.skill, error: outcome.error };
    };
    const sendToolResult = async (id, text) => {
      try { await ctx.client.sendCustomToolResult(sessionId, id, text); check(); return true; }
      catch (error) {
        check();
        const safe = asAppError(error);
        if (TOOL_FATAL_CODES.includes(safe.code)) throw safe;
        return false;
      }
    };
    const answerPeerListTool = async (raw, id) => {
      let text;
      try {
        const peers = await botRelayService.listPeerBots(ctx, session.botId, { id, name: raw.name, input: raw.input });
        text = peers.length
          ? `可以接收消息的 Bot 列表（JSON 数组，每项含 botId、name、groupName）：${JSON.stringify(peers)}`
          : '当前账号下没有其他可以接收消息的 Bot。';
      } catch (error) {
        check();
        const safe = asAppError(error);
        if (TOOL_FATAL_CODES.includes(safe.code)) throw safe;
        text = `无法获取可联系的 Bot 列表：${safe.message}`;
      }
      await sendToolResult(id, text);
      return { type: 'cursor', sessionId };
    };
    const answerPeerMessageTool = async (raw, id) => {
      turnRelayCount += 1;
      let outcome;
      try {
        outcome = await botRelayService.sendBotMessage(ctx, session.botId, sessionId, { id, name: raw.name, input: raw.input },
          { turnHop: currentTurnHop, turnRelayCount });
      } catch (error) {
        check();
        const safe = asAppError(error);
        if (TOOL_FATAL_CODES.includes(safe.code)) throw safe;
        outcome = { status: 'failed', target: null, targetSessionId: null, targetMessageId: null, preview: '', error: errorEnvelope(safe).error };
      }
      const targetName = outcome.target?.name || '目标 Bot';
      const text = outcome.status === 'sent'
        ? `已成功发送消息给「${targetName}」（消息 ID：${outcome.targetMessageId}）。请在当前对话中用一句话简短告知用户已发送。`
        : outcome.status === 'failed'
          ? `未能发送给「${targetName}」：${outcome.error.message}。请在当前对话中简短告知用户未发送及原因。`
          : `发往「${targetName}」的结果待确认，请告知用户先核对目标对话，不要自动重试。`;
      if (!await sendToolResult(id, text) && outcome.status === 'sent') {
        // The target received the message but the source Bot was not told. The delivery is
        // never repeated; the UI can confirm it read-only and the IDs are kept for that.
        outcome = { ...outcome, status: 'unknown', error: errorEnvelope(new AppError('SEND_OUTCOME_UNKNOWN')).error };
      }
      return { type: 'bot_message.result', sessionId, eventId: id, status: outcome.status, target: outcome.target,
        targetSessionId: outcome.targetSessionId, targetMessageId: outcome.targetMessageId, preview: outcome.preview, error: outcome.error };
    };
    const relayHoldDue = () => pendingRelay && relayTimer === undefined;
    const relayText = raw => Array.isArray(raw.content)
      ? raw.content.filter(block => object(block) && block.type === 'text').map(block => block.text).join('') : '';
    // Releases a held user.message that got no adjacent record: it stays plain user text with
    // no sender, exactly as typed.
    flushPendingRelay = async () => {
      const held = pendingRelay?.raw;
      pendingRelay = null;
      clearTimeout(relayTimer);
      relayTimer = undefined;
      if (!held) return;
      await processFrame(normalizeRawFrame(held, sessionId, groupContext));
    };
    const processChunk = async chunk => {
      if (chunk.byteLength > BUFFER_LIMIT) throw cloudError();
      parser.push(decoder.decode(chunk, { stream: true }));
      const currentFrames = frames;
      frames = [];
      for (const frame of currentFrames) {
        const raw = parseCloudFrame(frame);
        if (group) {
          if (raw.type === 'session.thread_status_idle' && raw.stop_reason?.type === 'cancelled') group.cancelledStop = true;
          markDirty(raw);
          await ensureThreads();
        }
        if (relayHoldDue()) await flushPendingRelay();
        // Issue #148: pair a held user.message with the record that follows it. The two are
        // one atomic batch upstream, so a real relay never waits for the hold timer.
        if (pendingRelay && parseRelayMetaEvent(raw)) {
          const held = pendingRelay.raw, meta = parseRelayMetaEvent(raw);
          const userFrameId = eventId(held.id);
          pendingRelay = null;
          clearTimeout(relayTimer);
          relayTimer = undefined;
          const [message] = normalizeEventMessages([held, raw], sessionId, { cache: ctx.cache, cacheWarning: () => ctx.cacheWarning() });
          check();
          await processFrame({ event: { type: 'message.complete', sessionId,
            message: { ...message, images: message.images.map(image => ({ ...image, data: null })) } }, frameId: userFrameId });
          currentTurnHop = meta.hop;
        } else if (pendingRelay) await flushPendingRelay();
        if (!group && raw.type === 'user.message' && hasRelayUserPrefix(relayText(raw))) {
          pendingRelay = { raw };
          armRelaySignal();
          relayTimer = setTimeout(() => { relayTimer = undefined; notifyRelayDue({ relay: true }); }, RELAY_HOLD_MS);
          continue;
        }
        if (raw.type === 'session.status_idle' && raw.stop_reason?.type === 'requires_action'
          && Array.isArray(raw.stop_reason.event_ids) && raw.stop_reason.event_ids.length > 0
          && raw.stop_reason.event_ids.every(toolEventId => handledCustomToolIds.has(toolEventId))) {
          // The turn only waits for a tool result this core is already returning: not an idle.
          await processFrame({ event: { type: 'cursor', sessionId }, frameId: eventId(raw.id) });
          continue;
        }
        if (raw.type === 'agent.custom_tool_use' && typeof raw.name === 'string') {
          const answer = routineService && raw.name === routineService.toolName ? answerRoutineTool
            : skillService && raw.name === skillService.toolName ? answerSkillTool
              : botRelayService && raw.name === botRelayService.listToolName ? answerPeerListTool
                : botRelayService && raw.name === botRelayService.sendToolName ? answerPeerMessageTool : null;
          if (answer) {
            if (handledCustomToolIds.size >= STATE_COUNT_LIMIT) throw cloudError();
            handledCustomToolIds.add(eventId(raw.id));
            const customToolId = eventId(raw.id);
            if (!completeIds.has(customToolId)) {
              await processFrame({ event: await answer(raw, customToolId), frameId: customToolId });
            }
            continue;
          }
        }
        const normalized = normalizeRawFrame(raw, sessionId, groupContext, mcpCalls);
        if (raw.type === 'event_start' && raw.event.type !== 'agent.message'
          && !completeIds.has(raw.event.id) && !hiddenIds.has(raw.event.id)) {
          checkId(raw.event.id);
          hiddenIds.add(raw.event.id);
          idBytes += byteLength(raw.event.id);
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
    if (rotationService) {
      releaseRotation = rotationService.registerStream(ctx, sessionId, payload => {
        void (async () => {
          try {
            await write({ type: 'session.rotated', botId: payload.botId, sessionId, newSessionId: payload.newSessionId });
            rotationExit = true;
            interrupt(ROTATION_EXIT);
            context.controller.abort();
          } catch { /* Closed stream: the client finds the new session via findSession. */ }
        })();
      });
    }
    if (group) group.live = true;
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
      if (relayHoldDue()) await flushPendingRelay();
      // One read in flight at a time: a relay hold that expires while waiting must not make
      // this loop drop the chunk that read will deliver.
      const chunk = await waitLive(pendingRead ??= reader.read());
      check();
      pendingRead = null;
      if (chunk.done) {
        await flushPendingRelay();
        parser.push(decoder.decode());
        parser.finish();
        break;
      }
      await processChunk(chunk.value);
    }
  } catch (error) {
    if (rotationExit) return;
    throw !context.isCurrent() || (context.signal.aborted && !stopReason)
      ? new AppError('CONFIG_CHANGED') : streamError(stopReason ?? error);
  } finally {
    finished = true;
    buffering = false;
    clearTimeout(timer);
    clearTimeout(relayTimer);
    relayTimer = undefined;
    pendingRelay = null;
    handledCustomToolIds.clear();
    context.signal.removeEventListener('abort', onAbort);
    releaseStream?.();
    releaseRotation?.();
    context.controller.abort();
    if (reader) {
      try { await reader.cancel(); } catch { /* The upstream may already be disconnected. */ }
      try { reader.releaseLock(); } catch { /* Pending read is canceled by the controller. */ }
    } else discardBody(upstreamBody);
    chunks.length = 0;
    completeIds.clear();
    hiddenIds.clear();
  }
}
