import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeMessage } from '../sync-service.mjs';
import { normalizeCloudFrame } from '../stream.mjs';
import { openPatCache } from '../cache-store.mjs';

const PNG_DATA = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('user base64 图片提取元数据与 data', () => {
  const message = normalizeMessage({ id: 'evt_1', type: 'user.message', content: [
    { type: 'text', text: '看图' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG_DATA } }] }, 'sess_1');
  assert.equal(message.text, '看图');
  assert.equal(message.images[0].mediaType, 'image/png');
  assert.equal(message.images[0].data, PNG_DATA);
  assert.ok(Number.isSafeInteger(message.images[0].sizeBytes));
});

test('纯图 user 消息保留，text 空串', () => {
  const message = normalizeMessage({ id: 'evt_2', type: 'user.message', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG_DATA } }] }, 'sess_1');
  assert.equal(message.text, '');
  assert.equal(message.images.length, 1);
});

test('url/file 源图片为占位元数据', () => {
  const message = normalizeMessage({ id: 'evt_3', type: 'user.message', content: [{ type: 'image', source: { type: 'url', url: 'https://x/i.png' } }] }, 'sess_1');
  assert.deepEqual(message.images, [{ mediaType: null, sizeBytes: null, data: null }]);
});

test('assistant 消息 images 恒空', () => {
  const message = normalizeMessage({ id: 'evt_4', type: 'agent.message', content: [{ type: 'text', text: 'hi' }] }, 'sess_1');
  assert.deepEqual(message.images, []);
});

test('损坏 image 块报 CLOUD_ERROR', () => {
  assert.throws(() => normalizeMessage({ id: 'evt_5', type: 'user.message', content: [{ type: 'image', source: { type: 'base64' } }] }, 'sess_1'), { code: 'CLOUD_ERROR' });
  assert.throws(() => normalizeMessage({ id: 'evt_6', type: 'user.message', content: [{ type: 'image', source: { type: 'ftp' } }] }, 'sess_1'), { code: 'CLOUD_ERROR' });
});

test('SSE complete 帧 images data 置 null', () => {
  const frame = normalizeCloudFrame({ id: 'evt_7', data: JSON.stringify({ id: 'evt_7', type: 'user.message', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG_DATA } }] }) }, 'sess_1');
  assert.equal(frame.event.message.images[0].data, null);
  assert.equal(frame.event.message.images[0].mediaType, 'image/png');
});

test('缓存只存图片元数据，base64 不落盘', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'qoderbot-images-'));
  const cache = openPatCache({ cacheDir: dir, pat: 'test-only-pat' });
  try {
    cache.upsertBot({ id: 'agent_demo', name: 'x', avatar: { shape: 'star', color: 'blue' }, group: null });
    cache.upsertSession({ id: 'sess_1', botId: 'agent_demo', environmentId: 'env_1', status: 'idle', archived: false });
    cache.upsertMessages('sess_1', [{ id: 'evt_1', sessionId: 'sess_1', role: 'user', text: '',
      images: [{ mediaType: 'image/png', sizeBytes: 68, data: PNG_DATA }], createdAt: null }]);
    const stored = cache.listMessages('sess_1');
    assert.equal(stored[0].images[0].data, null);
    assert.equal(stored[0].images[0].mediaType, 'image/png');
    assert.equal(stored[0].images[0].sizeBytes, 68);
  } finally {
    cache.close();
    await rm(dir, { recursive: true, force: true });
  }
});