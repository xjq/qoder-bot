import { mergeMessages } from './timeline-service.mjs';

// Sentence ends exclude ASCII '.' so decimals, URLs and abbreviations stay intact.
const SENTENCE_END = /[。！？!?…]/u;
const MAX_PREVIEW_CODE_POINTS = 100;

// Single-line plain text: collapse whitespace, drop remaining control characters, cut before
// the first sentence end (punctuation excluded), truncate by Unicode code points without ellipsis.
export function firstSentence(text) {
  if (typeof text !== 'string') return '';
  const normalized = text.replace(/\s+/gu, ' ').replace(/\p{Cc}/gu, '').trim();
  const end = SENTENCE_END.exec(normalized);
  const sentence = (end ? normalized.slice(0, end.index) : normalized).trim();
  return [...sentence].slice(0, MAX_PREVIEW_CODE_POINTS).join('');
}

// Latest non-empty text message under the exact C019 merged-timeline semantics (event time
// ascending, null-time anchoring, real event ID dedup, per-session welcome filtering).
export function botPreview(sessions, messagesFor) {
  const merged = mergeMessages(sessions, messagesFor);
  for (let index = merged.length - 1; index >= 0; index--) {
    const preview = firstSentence(merged[index].text);
    if (preview) return preview;
  }
  return null;
}

// Response-layer derivation only: never persisted, never stored on Bot objects. Cache read
// failures propagate so the caller can degrade to an empty map with a cache warning.
export function botPreviews(cache, bots) {
  const previews = {};
  for (const bot of bots) {
    const preview = botPreview(cache.listSessions(bot.id), sessionId => cache.listMessages(sessionId));
    if (preview) previews[bot.id] = preview;
  }
  return previews;
}