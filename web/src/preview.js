// Contract v13 preview text rules as an independent presentation-layer implementation
// (the frontend must not import backend code); keep aligned with server/bot-preview.mjs.
const SENTENCE_END = /[。！？!?…]/u;
const MAX_PREVIEW_CODE_POINTS = 100;

export function firstSentence(text) {
  if (typeof text !== 'string') return '';
  const normalized = text.replace(/\s+/gu, ' ').replace(/\p{Cc}/gu, '').trim();
  const end = SENTENCE_END.exec(normalized);
  const sentence = (end ? normalized.slice(0, end.index) : normalized).trim();
  return [...sentence].slice(0, MAX_PREVIEW_CODE_POINTS).join('');
}

// Latest confirmed non-empty text message from the tail. Streaming bubbles are unconfirmed
// and never enter the preview; interrupted finals are confirmed partial content and do.
// The welcome guidance message is excluded, matching the merged-timeline welcome filtering.
export function previewFromMessages(messages, welcomeMessageId = null) {
  if (!Array.isArray(messages)) return null;
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (!message || message.streaming) continue;
    if (welcomeMessageId && message.id === welcomeMessageId) continue;
    const preview = firstSentence(message.text);
    if (preview) return preview;
  }
  return null;
}