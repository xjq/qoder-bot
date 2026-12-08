import { AppError } from './errors.mjs';

const timeOf = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null;
const hiddenWelcome = session => Boolean(session.welcome) && session.welcome.status !== 'sent';

// Oldest-first session order: createdAt ascending, null times last, ties resolve to the later
// position in the incoming (cloud desc / cache rowid) sequence, never to opaque ID ordering.
export function orderSessions(sessions) {
  return sessions.map((session, index) => ({ session, index }))
    .sort((a, b) => {
      const ta = timeOf(a.session.createdAt), tb = timeOf(b.session.createdAt);
      if (ta === null && tb === null) return b.index - a.index;
      if (ta === null) return 1;
      if (tb === null) return -1;
      return ta !== tb ? ta - tb : b.index - a.index;
    })
    .map(entry => entry.session);
}

// Stable cross-session merge: ascending event time, real cloud event ID dedup, per-session
// welcome filtering. Null-time messages anchor after the previous known-time message of the
// same session in storage order; no timestamps are invented.
export function mergeMessages(sessions, messagesFor) {
  const entries = [];
  orderSessions(sessions).forEach((session, sessionIndex) => {
    if (hiddenWelcome(session)) return;
    const messages = messagesFor(session.id) ?? [];
    let lastKnown = null;
    messages.forEach((message, position) => {
      const time = timeOf(message.createdAt);
      if (time !== null) lastKnown = time;
      if (session.welcome?.status === 'sent' && message.id === session.welcome.messageId) return;
      entries.push({ message, effective: time ?? lastKnown ?? -Infinity, sessionIndex, position });
    });
  });
  entries.sort((a, b) => a.effective !== b.effective ? a.effective - b.effective
    : a.sessionIndex !== b.sessionIndex ? a.sessionIndex - b.sessionIndex : a.position - b.position);
  const seen = new Set(), items = [];
  for (const entry of entries) {
    if (seen.has(entry.message.id)) continue;
    seen.add(entry.message.id);
    items.push(entry.message);
  }
  return items;
}

const PREVIEW_LIMIT = 200;

// Single-line first sentence for list previews: whitespace collapsed to single spaces, other
// control characters removed, sentence-final punctuation kept. ASCII '.' between digits is not
// a sentence boundary; overlong results are truncated by Unicode code point without ellipsis.
export function firstSentence(text) {
  if (typeof text !== 'string') return null;
  const normalized = text.replace(/\r\n?/gu, '\n').replace(/\s+/gu, ' ').replace(/\p{Cc}/gu, '').trim();
  if (!normalized) return null;
  let end = normalized.length;
  const marks = /[。！？!?….]/gu;
  let match;
  while ((match = marks.exec(normalized)) !== null) {
    if (match[0] === '.' && /\d/u.test(normalized[match.index - 1] ?? '') && /\d/u.test(normalized[match.index + 1] ?? '')) continue;
    end = match.index + 1;
    break;
  }
  const sentence = normalized.slice(0, end);
  const points = [...sentence];
  return points.length > PREVIEW_LIMIT ? points.slice(0, PREVIEW_LIMIT).join('') : sentence;
}

// Latest non-empty text message in merged-timeline order (same semantics as the merged history),
// reduced to its first sentence; null when no usable cached message exists.
export function botPreview(sessions, messagesFor) {
  const merged = mergeMessages(sessions, messagesFor);
  for (let index = merged.length - 1; index >= 0; index -= 1) {
    const text = merged[index].text;
    if (typeof text !== 'string' || !text.trim()) continue;
    const preview = firstSentence(text);
    if (preview) return preview;
  }
  return null;
}

const TOKEN_PREFIX = 'tl1.';

// Local opaque continuation token: per-session cloud next_page values are stored verbatim and
// never parsed. The token is not a cloud cursor and must not be sent to the upstream API.
export function encodeTimelineToken(entries) {
  if (!Array.isArray(entries) || !entries.length) return null;
  return TOKEN_PREFIX + encodeURIComponent(JSON.stringify(entries.map(entry => ({ sessionId: entry.sessionId, nextPage: entry.nextPage }))));
}

export function decodeTimelineToken(token) {
  if (typeof token !== 'string' || !token.startsWith(TOKEN_PREFIX) || token.length > 16000) throw new AppError('INVALID_INPUT');
  let entries;
  try { entries = JSON.parse(decodeURIComponent(token.slice(TOKEN_PREFIX.length))); } catch { throw new AppError('INVALID_INPUT'); }
  if (!Array.isArray(entries) || !entries.length || entries.length > 1000) throw new AppError('INVALID_INPUT');
  const seen = new Set(), result = [];
  for (const entry of entries) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)
      || typeof entry.sessionId !== 'string' || !entry.sessionId || entry.sessionId.length > 16000
      || typeof entry.nextPage !== 'string' || !entry.nextPage || entry.nextPage.length > 16000
      || /[\u0000-\u001f\u007f]/u.test(entry.sessionId) || /[\u0000-\u001f\u007f]/u.test(entry.nextPage)) throw new AppError('INVALID_INPUT');
    if (seen.has(entry.sessionId)) continue;
    seen.add(entry.sessionId);
    result.push({ sessionId: entry.sessionId, nextPage: entry.nextPage });
  }
  return result;
}