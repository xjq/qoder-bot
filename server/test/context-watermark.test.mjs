import test from 'node:test';
import assert from 'node:assert/strict';
import { computeWatermark, measureMessages, WATERMARK_THRESHOLD } from '../context-watermark.mjs';

test('watermark budget caps at half the local replay buffer for the default 1M window', () => {
  const result = computeWatermark({ textBytes: 0, messageCount: 0 });
  assert.equal(result.budgetBytes, 512 * 1024);
  assert.equal(result.budgetMessages, 2048);
  assert.equal(result.ratio, 0);
  assert.equal(WATERMARK_THRESHOLD, 0.8);
});

test('watermark budget follows a smaller context window with the 3 bytes/token estimate', () => {
  const result = computeWatermark({ textBytes: 1500, messageCount: 0, contextWindow: 1000 });
  assert.equal(result.budgetBytes, 3000);
  assert.equal(result.ratio, 0.5);
});

test('watermark ratio is the max of byte and message-count pressure', () => {
  const bytes = computeWatermark({ textBytes: Math.floor(512 * 1024 * 0.9), messageCount: 1 });
  assert.ok(bytes.ratio >= 0.899 && bytes.ratio <= 0.9);
  const count = computeWatermark({ textBytes: 1, messageCount: 2048 });
  assert.equal(count.ratio, 1);
});

test('watermark returns null on missing or invalid inputs instead of guessing', () => {
  for (const input of [undefined, {}, { textBytes: -1, messageCount: 0 }, { textBytes: 0, messageCount: 1.5 },
    { textBytes: NaN, messageCount: 0 }, { textBytes: 0, messageCount: 0, contextWindow: 0 },
    { textBytes: 0, messageCount: 0, contextWindow: '1000000' }]) {
    assert.equal(computeWatermark(input), null);
  }
});

test('measureMessages sums UTF-8 text bytes, counts empty-text messages and skips invalid rows', () => {
  const measured = measureMessages([
    { text: 'abc' }, { text: '中文' }, { text: '' }, null, { text: 42 }, { notText: true },
  ]);
  assert.equal(measured.textBytes, 3 + 6);
  assert.equal(measured.messageCount, 3);
  assert.equal(measureMessages('not an array'), null);
  assert.deepEqual(measureMessages([]), { textBytes: 0, messageCount: 0 });
});