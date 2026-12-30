import { AppError, errorEnvelope } from './errors.mjs';
import { LIST_PEER_BOTS_TOOL_NAME, SEND_BOT_MESSAGE_TOOL_NAME, isManagedAgent, isGroupAgent, normalizeAgent,
  formatRelayUserText, formatRelayMetaText, parseRelayMetaEvent } from './bot-format.mjs';
import { assertCurrent, collectPages, cloudPage, normalizeEventMessages, normalizeSession } from './sync-service.mjs';
import { firstSentence } from './bot-preview.mjs';
import { validateId } from './validation.mjs';

// Issue #148: one-way cross-Session relay between two single-chat Bots of the current account.
// A relayed message enters the target Bot's own Session as an ordinary user turn (the target
// answers independently, with its own long-term memory) and the source is told at once; the
// target's reply is never carried back, so the two Bots can never loop.
export const MAX_HOPS = 1;
export const MAX_RELAYS_PER_TURN = 3;
export const MAX_MESSAGE_CHARS = 8000;
const COMPLETED_LIMIT = 512;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
// Identity and configuration changes always surface; everything else is a tool result for
// the source Bot. In particular an archived or busy target never interrupts the source stream.
const FATAL = new Set(['CONFIG_CHANGED', 'PAT_INVALID', 'PAT_REQUIRED']);
const invalid = () => new AppError('INVALID_INPUT');

function toolCallId(value) {
  if (typeof value !== 'string' || !value || value.length > 512 || !value.isWellFormed() || /[\r\n\0]/.test(value)) throw invalid();
  return value;
}

function validateToolCall(call, name) {
  if (!object(call) || call.name !== name) throw invalid();
  return { id: toolCallId(call.id), input: call.input };
}

// Exactly the two declared properties; a model cannot smuggle extra fields upstream.
function validateSendInput(input) {
  if (!object(input) || Object.keys(input).length !== 2 || !Object.hasOwn(input, 'targetBotId') || !Object.hasOwn(input, 'message')) throw invalid();
  validateId(input.targetBotId);
  const value = input.message;
  // Plain text only: well-formed Unicode, no NUL or control characters other than tab and
  // line breaks, 1..8000 code points once trimmed.
  if (typeof value !== 'string' || !value.isWellFormed() || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) throw invalid();
  const text = value.trim();
  const length = [...text].length;
  if (length < 1 || length > MAX_MESSAGE_CHARS) throw invalid();
  return { targetBotId: input.targetBotId, message: text };
}

// A relayed turn and its cloud record, in chronological order. With a matcher only the record
// of one operation from one source Bot qualifies, which is what the read-only checks key on.
function relayPair(events, sessionId, matcher, context) {
  for (let index = 0; index < events.length; index++) {
    if (events[index]?.type !== 'user.message') continue;
    const meta = parseRelayMetaEvent(events[index + 1]);
    if (!meta || matcher && (meta.opId !== matcher.operationId || meta.fromBotId !== matcher.fromBotId)) continue;
    const message = normalizeEventMessages([events[index], events[index + 1]], sessionId,
      { cache: context.cache ?? null, cacheWarning: () => context.cacheWarning?.() })[0];
    if (message && message.sender) return { message, meta };
  }
  return null;
}

// Read-only confirmation after an uncertain write. The cloud lists newest first; the pair is
// looked up in chronological order so the same rule as history pairing applies.
async function confirmByRead(context, client, sessionId, sourceBotId, operationId) {
  const { data } = cloudPage(await client.listEvents(sessionId, null));
  assertCurrent(context);
  return relayPair([...data].reverse(), sessionId, { operationId, fromBotId: sourceBotId }, context);
}

export function createBotRelayService({ botService, sessionService }) {
  const inFlight = new Map(), completed = new Map();
  const remember = (key, value) => {
    if (completed.size >= COMPLETED_LIMIT) completed.delete(completed.keys().next().value);
    completed.set(key, value);
  };
  const fresh = (context, action) => context.withFreshClient
    ? context.withFreshClient(client => action(client)) : action(context.client);
  // One cloud write per (PAT cache, revision, source Bot, tool call): a stream reconnect that
  // replays the same agent.custom_tool_use event gets the recorded outcome, never a second
  // delivery.
  const once = async (context, sourceBotId, operationId, action) => {
    const key = JSON.stringify([context.cache.id, context.revision, sourceBotId, operationId]);
    if (completed.has(key)) return completed.get(key);
    if (inFlight.has(key)) return inFlight.get(key);
    const task = action();
    inFlight.set(key, task);
    try {
      const result = await task;
      assertCurrent(context);
      remember(key, result);
      return result;
    } finally { if (inFlight.get(key) === task) inFlight.delete(key); }
  };

  const listPeerBots = async (context, sourceBotId, call) => {
    validateToolCall(call, LIST_PEER_BOTS_TOOL_NAME);
    if (call.input !== undefined && (!object(call.input) || Object.keys(call.input).length)) throw invalid();
    const source = await botService.assertLive(context, sourceBotId);
    if (source.kind === 'group') throw invalid();
    const agents = await collectPages(page => context.client.listAgents(page), context);
    const peers = [];
    for (const agent of agents) {
      if (!object(agent) || typeof agent.id !== 'string' || !agent.id || agent.archived_at
        || agent.id === source.id || !isManagedAgent(agent) || isGroupAgent(agent)) continue;
      if (botService.archivedLocally(context, agent.id)) continue;
      try { peers.push(normalizeAgent(agent)); } catch { /* One malformed listing entry is skipped, not fatal. */ }
    }
    // Minimal projection: the model sees who it may write to and nothing else.
    return peers.map(bot => ({ botId: bot.id, name: bot.name, groupName: bot.group?.name ?? null }));
  };

  const sendBotMessage = async (context, sourceBotId, sourceSessionId, call, { turnHop = null, turnRelayCount = 0 } = {}) => {
    const { id: operationId, input } = validateToolCall(call, SEND_BOT_MESSAGE_TOOL_NAME);
    return once(context, sourceBotId, operationId, async () => {
      let target = null, preview = '', targetSessionId = null;
      const failed = error => ({ status: 'failed', target, targetSessionId, targetMessageId: null, preview,
        error: errorEnvelope(error).error });
      try {
        const { targetBotId, message } = validateSendInput(input);
        preview = firstSentence(message);
        assertCurrent(context);
        // Guards first, none of which writes to the cloud.
        // The count is 1-based for the call being answered: the fourth call of one turn is refused.
        if (turnRelayCount > MAX_RELAYS_PER_TURN) throw new AppError('RELAY_TURN_LIMIT');
        // A turn that itself started from a relayed message may not relay again. When the
        // opening message was not observed on this stream (a cursor reconnect), the cloud
        // history of the source Session decides, read-only; an unreadable history fails closed.
        let hop = turnHop;
        if (hop === null) {
          const { data } = cloudPage(await context.client.listEvents(sourceSessionId, null));
          assertCurrent(context);
          hop = 0;
          const latest = data.findIndex(event => event?.type === 'user.message');
          for (let at = latest - 1; at >= 0 && data[at]?.type === 'system.message'; at--) {
            const meta = parseRelayMetaEvent(data[at]);
            if (meta) { hop = meta.hop; break; }
          }
        }
        if (hop >= MAX_HOPS) throw new AppError('RELAY_HOP_LIMIT');
        if (targetBotId === sourceBotId) throw invalid();
        const source = await botService.assertLive(context, sourceBotId);
        if (source.kind === 'group') throw invalid();
        const rawTarget = await context.client.getAgent(targetBotId);
        assertCurrent(context);
        if (!object(rawTarget) || rawTarget.id !== targetBotId) throw new AppError('CLOUD_ERROR');
        if (rawTarget.archived_at || botService.archivedLocally(context, targetBotId)) throw new AppError('BOT_ARCHIVED');
        if (!isManagedAgent(rawTarget) || isGroupAgent(rawTarget)) throw invalid();
        const targetBot = normalizeAgent(rawTarget);
        target = { botId: targetBot.id, name: targetBot.name, avatar: targetBot.avatar };
        return await botService.withBotMutation(context, targetBotId, async () => {
          const session = await sessionService.prepareRelaySession(context, targetBotId, targetBot);
          targetSessionId = session.id;
          const events = [
            { type: 'user.message', content: [{ type: 'text', text: formatRelayUserText(source.name, message) }] },
            { type: 'system.message', content: [{ type: 'text', text: formatRelayMetaText({ fromBotId: source.id, fromBotName: source.name, opId: operationId, hop: 1 }) }] },
          ];
          let accepted = null, rejection = null;
          try {
            accepted = await sessionService.withSessionSendLock(context, session.id, () => context.client.sendEvents(session.id, events));
          } catch (error) {
            assertCurrent(context);
            rejection = error;
          }
          assertCurrent(context);
          let pair = accepted && Array.isArray(accepted.data) ? relayPair(accepted.data, session.id, null, context) : null;
          if (!pair) {
            // A definite rejection wrote nothing. An uncertain outcome (5xx, timeout, broken or
            // incomplete answer) is never retried: one read-only look decides.
            if (rejection && rejection.code !== 'SEND_OUTCOME_UNKNOWN') throw rejection;
            pair = await fresh(context, client => confirmByRead(context, client, session.id, source.id, operationId));
            if (!pair) {
              return { status: 'unknown', target, targetSessionId, targetMessageId: null, preview,
                error: errorEnvelope(new AppError('SEND_OUTCOME_UNKNOWN')).error };
            }
          }
          try { context.cache.upsertMessages(session.id, [pair.message]); } catch { context.cacheWarning?.(); }
          assertCurrent(context);
          return { status: 'sent', target, targetSessionId, targetMessageId: pair.message.id, preview, error: null };
        });
      } catch (error) {
        assertCurrent(context);
        if (FATAL.has(error?.code)) throw error;
        return failed(error instanceof AppError ? error : new AppError('CLOUD_ERROR'));
      }
    });
  };

  // Read-only lookup for the UI's "check result" action (POST /api/bots/:botId/relay/check):
  // finds the cloud record of one operation in the target Bot's Sessions, or reports that it
  // is not there (yet). It never writes and never delivers anything.
  const checkRelayDelivery = async (context, sourceBotId, { operationId, targetBotId } = {}) => {
    validateId(targetBotId);
    toolCallId(operationId);
    if (targetBotId === sourceBotId) throw invalid();
    const unknown = { status: 'unknown', targetSessionId: null, targetMessageId: null };
    try {
      const raws = await fresh(context, client => collectPages(page => client.listSessions(targetBotId, page), context));
      const sessions = raws.map(normalizeSession)
        .filter(session => session.botId === targetBotId && !session.archived && session.status !== 'unavailable');
      // Oldest first, the same Session the relay itself targets.
      sessions.sort((left, right) => {
        const a = left.createdAt === null ? null : Date.parse(left.createdAt), b = right.createdAt === null ? null : Date.parse(right.createdAt);
        if (a === null && b === null) return 0;
        if (a === null) return 1;
        if (b === null) return -1;
        return a - b;
      });
      for (const session of sessions) {
        const pair = await fresh(context, async client => confirmByRead(context, client, session.id, sourceBotId, operationId));
        if (pair) return { status: 'confirmed', targetSessionId: session.id, targetMessageId: pair.message.id };
      }
    } catch (error) {
      assertCurrent(context);
      if (FATAL.has(error?.code)) throw error;
      return unknown;
    }
    return unknown;
  };

  return { listToolName: LIST_PEER_BOTS_TOOL_NAME, sendToolName: SEND_BOT_MESSAGE_TOOL_NAME,
    maxHops: MAX_HOPS, maxRelaysPerTurn: MAX_RELAYS_PER_TURN, maxMessageChars: MAX_MESSAGE_CHARS,
    listPeerBots, sendBotMessage, checkRelayDelivery,
    shutdown() { inFlight.clear(); completed.clear(); } };
}
