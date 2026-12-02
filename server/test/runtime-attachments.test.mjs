import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBusinessRuntime } from '../runtime.mjs';
import { AppError } from '../errors.mjs';
import { createQcaClient } from '../qca-client.mjs';
import { openPatCache } from '../cache-store.mjs';
import { mockCloud, cloudSession } from './helpers.mjs';
import { FILE_MAX, TOTAL_MAX } from '../attachments.mjs';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

async function fixture(action) {
  const dir = await mkdtemp(join(tmpdir(), 'qoderbot-runtime-attachments-'));
  const cloud = mockCloud();
  const credentials = { value: null, read() { return this.value; }, save(pat) { this.value = pat; }, remove() { this.value = null; } };
  const runtime = createBusinessRuntime({ credentials, openCache: pat => openPatCache({ cacheDir: dir, pat }),
    clientFor: (pat, signal, timeoutMs) => createQcaClient({ fetchImpl: cloud.fetch, pat, signal, timeoutMs }),
    randomUUID, hashPrompt: text => createHash('sha256').update(text).digest('hex') });
  const execute = (method, input = {}, options = {}) => runtime.execute(method, input, { revision: runtime.getRevision(), ...options });
  try { await action({ runtime, execute, cloud }); }
  finally { await runtime.shutdown(); await rm(dir, { recursive: true, force: true }); }
}
const connect = execute => execute('configure', { pat: 'runtime-attachments-test-pat' });

test('runtime sendMessage carries image and file attachments through the shared orchestration', async () => {
  await fixture(async ({ execute, cloud }) => {
    await connect(execute);
    const result = await execute('sendMessage', { sessionId: 'sess_demo', text: '看看',
      images: [{ buffer: PNG, filename: 'pixel.png' }],
      files: [{ buffer: Buffer.from('# marker'), filename: 'note.md', mimeType: 'text/markdown' }] });
    assert.equal(result.data.sessionId, 'sess_demo');
    assert.ok(result.data.userMessage.text.includes('[附件] note.md 已挂载到'));
    assert.equal(result.data.userMessage.images.length, 1);
    assert.equal(result.data.userMessage.images[0].mediaType, 'image/png');
    assert.equal(result.data.userMessage.images[0].data, null);
    assert.ok(cloud.calls.some(call => call.method === 'POST' && call.path === '/files'));
    assert.ok(cloud.calls.some(call => call.method === 'POST' && /\/sessions\/sess_demo\/resources$/.test(call.path)));
  });
});

test('runtime sendMessage rejects malformed attachment shapes before any cloud call', async () => {
  await fixture(async ({ execute, cloud }) => {
    await connect(execute);
    const count = cloud.calls.length;
    for (const input of [
      { images: 'nope' }, { files: {} },
      { images: [{ buffer: 'base64-text', filename: 'a.png' }] },
      { images: [{ buffer: PNG }] },
      { images: [{ buffer: PNG, filename: 'a.png', extra: true }] },
      { files: [{ buffer: PNG, filename: 'note.md' }] },
      { files: [{ buffer: Buffer.from('x'), filename: 'note.md', mimeType: 'text/markdown', extra: true }] },
      { files: [{ buffer: Buffer.from('x'), filename: 1, mimeType: 'text/markdown' }] },
    ]) await assert.rejects(execute('sendMessage', { sessionId: 'sess_demo', text: 'hi', ...input }),
      error => error instanceof AppError && error.code === 'INVALID_INPUT');
    assert.equal(cloud.calls.length, count);
  });
});

test('runtime sendMessage enforces per-file and total size limits before cloud upload', async () => {
  await fixture(async ({ execute, cloud }) => {
    await connect(execute);
    const count = cloud.calls.length;
    await assert.rejects(execute('sendMessage', { sessionId: 'sess_demo', text: 'hi',
      files: [{ buffer: Buffer.alloc(FILE_MAX + 1), filename: 'big.md', mimeType: 'text/markdown' }] }), { code: 'FILE_TOO_LARGE' });
    const files = Array.from({ length: 5 }, (_, index) => ({ buffer: Buffer.alloc(FILE_MAX), filename: `f${index}.md`, mimeType: 'text/markdown' }));
    await assert.rejects(execute('sendMessage', { sessionId: 'sess_demo', text: 'hi',
      files, images: [{ buffer: PNG, filename: 'pixel.png' }] }), { code: 'FILE_TOO_LARGE' });
    assert.equal(TOTAL_MAX, 100 * 1024 * 1024);
    assert.equal(cloud.calls.length, count);
  });
});

test('runtime sendMessage keeps magic-number and extension validation from the shared core', async () => {
  await fixture(async ({ execute }) => {
    await connect(execute);
    await assert.rejects(execute('sendMessage', { sessionId: 'sess_demo', text: 'hi',
      images: [{ buffer: Buffer.from('not-an-image'), filename: 'fake.png' }] }), { code: 'FILE_TYPE_UNSUPPORTED' });
    await assert.rejects(execute('sendMessage', { sessionId: 'sess_demo', text: 'hi',
      files: [{ buffer: Buffer.from('MZ'), filename: 'tool.exe', mimeType: 'application/octet-stream' }] }), { code: 'FILE_TYPE_UNSUPPORTED' });
    await assert.rejects(execute('sendMessage', { sessionId: 'sess_demo', text: 'hi',
      images: Array.from({ length: 5 }, () => ({ buffer: PNG, filename: 'pixel.png' })) }), { code: 'INVALID_INPUT' });
  });
});

test('runtime sendMessage without attachments keeps the existing text-only contract', async () => {
  await fixture(async ({ execute }) => {
    await connect(execute);
    const result = await execute('sendMessage', { sessionId: 'sess_demo', text: 'hello' });
    assert.equal(result.data.userMessage.text, 'hello');
    assert.deepEqual(result.data.userMessage.images, []);
  });
});

test('runtime sendMessage keeps FILE_TOOLS_UNAVAILABLE for legacy tool-less bots while images still send', async () => {
  await fixture(async ({ execute, cloud }) => {
    await connect(execute);
    const legacy = cloudSession('sess_demo', 'agent_demo', { agent: { id: 'agent_demo', tools: [] } });
    cloud.hooks.set('GET /sessions/sess_demo', () => cloud.json(legacy));
    await assert.rejects(execute('sendMessage', { sessionId: 'sess_demo', text: 'x',
      files: [{ buffer: Buffer.from('hi'), filename: 'n.md', mimeType: 'text/markdown' }] }), { code: 'FILE_TOOLS_UNAVAILABLE' });
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/files').length, 0);
    const imageResult = await execute('sendMessage', { sessionId: 'sess_demo', text: 'x', images: [{ buffer: PNG, filename: 'a.png' }] });
    assert.equal(imageResult.data.userMessage.images.length, 1);
  });
});