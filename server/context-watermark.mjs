import { DEFAULT_AGENT_MODEL } from './bot-defaults.mjs';

// C025 (human-adjudicated option A): QCA exposes no token usage anywhere in its public API
// (real-cloud probe 2026-12-14), so the watermark is a local proxy over cached message text.
export const WATERMARK_THRESHOLD = 0.8;
const BYTES_PER_TOKEN_ESTIMATE = 3;
// Half of the stream's 1 MiB cursorless replay buffer / 4096-event state cap, leaving JSON
// overhead headroom so rotation triggers before the local SYNC_FAILED boundary.
const REPLAY_BYTE_BUDGET = 512 * 1024;
const REPLAY_MESSAGE_BUDGET = 2048;

const encoder = new TextEncoder();

export function measureMessages(messages) {
  if (!Array.isArray(messages)) return null;
  let textBytes = 0, messageCount = 0;
  for (const message of messages) {
    if (!message || typeof message.text !== 'string') continue;
    messageCount += 1;
    textBytes += encoder.encode(message.text).byteLength;
  }
  return { textBytes, messageCount };
}

export function computeWatermark({ textBytes, messageCount, contextWindow = DEFAULT_AGENT_MODEL.context_window } = {}) {
  if (!Number.isSafeInteger(textBytes) || textBytes < 0
    || !Number.isSafeInteger(messageCount) || messageCount < 0
    || !Number.isSafeInteger(contextWindow) || contextWindow <= 0) return null;
  const budgetBytes = Math.min(contextWindow * BYTES_PER_TOKEN_ESTIMATE, REPLAY_BYTE_BUDGET);
  const ratio = Math.max(textBytes / budgetBytes, messageCount / REPLAY_MESSAGE_BUDGET);
  return { ratio, textBytes, messageCount, budgetBytes, budgetMessages: REPLAY_MESSAGE_BUDGET };
}