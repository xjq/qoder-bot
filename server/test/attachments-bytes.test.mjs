import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openPatCache } from '../cache-store.mjs';
import { mockCloud } from './helpers.mjs';
import {
  IMAGE_MAX, FILE_MAX, TOTAL_MAX, IMAGE_MAX_COUNT, FILE_MAX_COUNT, IMAGE_MEDIA_TYPES,
  isBytes, detectImageType, isAllowedFileName, bytesToBase64, validateAndBuild, buildContent,
} from '../attachments.mjs';
import { createBusinessRuntime } from '../runtime.mjs';
import { createQcaClient } from '../qca-client.mjs';

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52];
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01];
const ascii = text => [...new TextEncoder().encode(text)];
const GIF = [...ascii('GIF89a'), 1, 2];
const WEBP = [...ascii('RIFF'), 0x24, 0x00, 0x00, 0x00, ...ascii('WEBP'), 0x56, 0x50, 0x38];
const plain = bytes => new Uint8Array(bytes);
// The same bytes as a view that starts inside a larger store: byteOffset > 0, shorter than the store.
const offsetView = (prefix, bytes) => {
  const store = new Uint8Array(prefix.length + bytes.length + 4);
  store.set(prefix); store.set(bytes, prefix.length);
  return store.subarray(prefix.length, prefix.length + bytes.length);
};

test('plain byte views are recognised; strings, arrays and other views are not', () => {
  assert.equal(isBytes(plain(PNG)), true);
  assert.equal(isBytes(new Uint8Array(new ArrayBuffer(3))), true);
  const otherRealm = runInNewContext('new Uint8Array([1, 2, 3])');
  assert.equal(otherRealm instanceof Uint8Array, false);
  assert.equal(isBytes(otherRealm), true);
  const shared = new Uint8Array(new SharedArrayBuffer(4));
  assert.equal(isBytes(shared), true);
  for (const value of ['89504e47', [0x89, 0x50], new Int8Array(2), new Uint16Array(2), new Uint8ClampedArray(2), new DataView(new ArrayBuffer(2)),
    null, undefined, { byteLength: 4 }, new ArrayBuffer(4)]) assert.equal(isBytes(value), false, String(value));
});

test('magic numbers are detected byte-wise, including offset views, and never from a text form', () => {
  assert.equal(detectImageType(plain(PNG)), 'image/png');
  assert.equal(detectImageType(plain(JPEG)), 'image/jpeg');
  assert.equal(detectImageType(plain([...ascii('GIF87a'), 0, 0])), 'image/gif');
  assert.equal(detectImageType(plain(GIF)), 'image/gif');
  assert.equal(detectImageType(plain(WEBP)), 'image/webp');
  assert.equal(detectImageType(offsetView([0xff, 0xd8, 0xff, 0x57, 0x45, 0x42, 0x50], PNG)), 'image/png');
  assert.equal(detectImageType(offsetView([1], JPEG)), 'image/jpeg');
  assert.equal(detectImageType(offsetView([1, 2], WEBP)), 'image/webp');
  // The shortest accepted prefixes: 8 bytes for PNG, 3 for JPEG, 6 for GIF, 12 for WebP.
  assert.equal(detectImageType(plain(PNG).subarray(0, 8)), 'image/png');
  assert.equal(detectImageType(plain(PNG).subarray(0, 7)), null);
  assert.equal(detectImageType(plain(GIF).subarray(0, 6)), 'image/gif');
  assert.equal(detectImageType(plain(GIF).subarray(0, 5)), null);
  assert.equal(detectImageType(plain(JPEG).subarray(0, 2)), null);
  assert.equal(detectImageType(plain(WEBP).subarray(0, 11)), null);
  assert.equal(detectImageType(plain([0xff, 0xd8, 0xff])), 'image/jpeg');
  // Truncated and forged inputs: RIFF without WEBP, GIF8x without the "a", plain text.
  assert.equal(detectImageType(plain([...ascii('RIFF'), 0, 0, 0, 0, ...ascii('VP8X')])), null);
  assert.equal(detectImageType(plain(ascii('GIF89b'))), null);
  assert.equal(detectImageType(plain(ascii('MZ fake'))), null);
  assert.equal(detectImageType('89504e47'), null);
  assert.equal(detectImageType(undefined), null);
  assert.deepEqual(IMAGE_MEDIA_TYPES, ['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
});

test('the extension whitelist comes from one source and handles edge names', () => {
  for (const name of ['notes.md', '/tmp/报告.pdf', 'C:\\dir\\archive.zip', 'Makefile', 'Dockerfile', '.gitignore', 'logo.svg']) {
    assert.equal(isAllowedFileName(name), true, name);
  }
  for (const name of ['tool.exe', 'evil.sh.exe', 'run.sh.', '', '.', '..', 'x.html.exe', 'a/b.exe', 'noext', 'image.png.exe']) {
    assert.equal(isAllowedFileName(name), false, name);
  }
  assert.equal(isAllowedFileName(undefined), false);
  assert.equal(isAllowedFileName(null), false);
});

test('base64 of plain byte views matches the server byte class byte for byte', () => {
  for (const size of [0, 1, 2, 3, 4, 5, 7, 24575, 24576, 24577, 24579, 49152, 49153, 100000]) {
    const reference = randomBytes(size);
    const view = offsetView([9, 9, 9], reference);
    const encoded = bytesToBase64(view);
    assert.equal(encoded, reference.toString('base64'), `size ${size}`);
    assert.match(encoded, /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/);
    assert.equal(encoded.length % 4, 0);
  }
  assert.equal(bytesToBase64(plain([0])), 'AA==');
  assert.equal(bytesToBase64(plain([0xff, 0xee])), '/+4=');
  assert.equal(bytesToBase64(plain([0xfb])), '+w==');
});

test('base64 of a full-size image stays within one image limit and equals the reference encoding', () => {
  const reference = randomBytes(IMAGE_MAX);
  const encoded = bytesToBase64(new Uint8Array(reference));
  assert.equal(encoded, reference.toString('base64'));
  assert.equal(encoded.length, Math.ceil(IMAGE_MAX / 3) * 4);
});

test('a multi-megabyte base64 request never overflows the call stack', () => {
  const bytes = new Uint8Array(IMAGE_MAX);
  for (let index = 0; index < bytes.length; index += 4099) bytes[index] = index % 256;
  assert.equal(bytesToBase64(bytes).length, 4 * Math.ceil(IMAGE_MAX / 3));
});

test('validation and content building accept plain byte views and reject non-byte input before upload', () => {
  const image = { buffer: offsetView([1, 2, 3], PNG), filename: '中文 图片.png', truncated: false };
  const built = validateAndBuild({ text: '看看', images: [image], files: [{ buffer: plain([0x23, 0x20]), filename: '说明.md', mimeType: 'text/markdown' }] });
  assert.equal(built.images[0].mediaType, 'image/png');
  assert.equal(built.images[0].filename, '中文 图片.png');
  assert.equal(built.files[0].filename, '说明.md');
  const content = buildContent(built, []);
  assert.deepEqual(content[1], { type: 'image', source: { type: 'base64', media_type: 'image/png', data: bytesToBase64(plain(PNG)) } });
  // Text that merely looks like base64 is not a byte view.
  assert.throws(() => validateAndBuild({ text: 'x', images: [{ buffer: 'iVBORw0KGgo', filename: 'a.png' }] }), { code: 'INVALID_INPUT' });
  assert.throws(() => validateAndBuild({ text: 'x', images: [{ buffer: [0x89, 0x50], filename: 'a.png' }] }), { code: 'INVALID_INPUT' });
  assert.throws(() => validateAndBuild({ text: 'x', files: [{ buffer: null, filename: 'a.md', mimeType: 'text/plain' }] }), { code: 'INVALID_INPUT' });
  assert.throws(() => buildContent({ text: '', images: [{ buffer: 'not-bytes', mediaType: 'image/png' }] }, []), { code: 'INVALID_INPUT' });
  assert.throws(() => bytesToBase64(new Uint16Array(2)), { code: 'INVALID_INPUT' });
});

test('validation keeps the single-source count, kind and total limits', () => {
  assert.equal(IMAGE_MAX_COUNT, 4);
  assert.equal(FILE_MAX_COUNT, 5);
  const image = { buffer: plain(PNG), filename: 'a.png' };
  const file = { buffer: plain([1]), filename: 'a.md', mimeType: 'text/markdown' };
  assert.equal(validateAndBuild({ text: '', images: Array(IMAGE_MAX_COUNT).fill(image) }).images.length, 4);
  assert.throws(() => validateAndBuild({ text: '', images: Array(IMAGE_MAX_COUNT + 1).fill(image) }), { code: 'INVALID_INPUT' });
  assert.throws(() => validateAndBuild({ text: 'x', files: Array(FILE_MAX_COUNT + 1).fill(file) }), { code: 'INVALID_INPUT' });
  const exactTotal = new Uint8Array(TOTAL_MAX);
  const files = [0, 1, 2, 3].map(index => ({ buffer: exactTotal.subarray(index * FILE_MAX, (index + 1) * FILE_MAX), filename: `f${index}.md`, mimeType: 'text/plain' }));
  files.push({ buffer: exactTotal.subarray(4 * FILE_MAX, TOTAL_MAX), filename: 'f4.md', mimeType: 'text/plain' });
  assert.equal(validateAndBuild({ text: '', files }).files.length, 5);
  assert.throws(() => validateAndBuild({ text: '', files: [...files.slice(0, 4), { buffer: new Uint8Array(FILE_MAX), filename: 'f4.md', mimeType: 'text/plain' },
    { buffer: new Uint8Array(1), filename: 'x.md', mimeType: 'text/plain' }] }), { code: 'INVALID_INPUT' });
  const oversizedImage = { ...image, buffer: new Uint8Array(IMAGE_MAX + 1) };
  assert.throws(() => validateAndBuild({ text: '', images: [oversizedImage] }), { code: 'FILE_TOO_LARGE' });
  assert.throws(() => validateAndBuild({ text: '', files: [{ ...file, buffer: new Uint8Array(FILE_MAX + 1) }] }), { code: 'FILE_TOO_LARGE' });
  assert.throws(() => validateAndBuild({ text: '', files: [{ ...file, truncated: true }] }), { code: 'FILE_TOO_LARGE' });
  assert.throws(() => validateAndBuild({ text: '', images: [{ ...image, truncated: true }] }), { code: 'FILE_TOO_LARGE' });
  assert.throws(() => validateAndBuild({ text: '', images: [{ ...image, buffer: plain(ascii('fake')) }] }), { code: 'FILE_TYPE_UNSUPPORTED' });
  assert.throws(() => validateAndBuild({ text: '', files: [{ ...file, filename: 'tool.exe' }] }), { code: 'FILE_TYPE_UNSUPPORTED' });
});

async function runtimeFixture(action) {
  const dir = await mkdtemp(join(tmpdir(), 'qoderbot-attachments-bytes-'));
  const cloud = mockCloud();
  const credentials = { value: null, read() { return this.value; }, save(pat) { this.value = pat; }, remove() { this.value = null; } };
  const runtime = createBusinessRuntime({ credentials, openCache: pat => openPatCache({ cacheDir: dir, pat }),
    clientFor: (pat, signal, timeoutMs) => createQcaClient({ fetchImpl: cloud.fetch, pat, signal, timeoutMs }),
    randomUUID, hashPrompt: text => createHash('sha256').update(text).digest('hex') });
  const execute = (method, input = {}) => runtime.execute(method, input, { revision: runtime.getRevision() });
  try { await execute('configure', { pat: 'plain-bytes-test-pat' }); await action({ execute, cloud }); }
  finally { await runtime.shutdown(); await rm(dir, { recursive: true, force: true }); }
}

test('runtime sends plain byte attachments (other-realm views included) with the same encoding as server bytes', async () => {
  await runtimeFixture(async ({ execute, cloud }) => {
    const otherRealm = runInNewContext(`new Uint8Array([${PNG.join(',')}])`);
    const result = await execute('sendMessage', {
      sessionId: 'sess_demo', text: '', images: [{ buffer: otherRealm, filename: '中文.png' }],
      files: [{ buffer: new Uint8Array([0x23, 0x20, 0x6d, 0x64]), filename: '说明.md', mimeType: 'text/markdown' }],
    });
    const sent = cloud.calls.find(call => call.path === '/sessions/sess_demo/events');
    assert.deepEqual(sent.body.events[0].content, [
      { type: 'text', text: '[附件] 说明.md 已挂载到 /mnt/session/uploads/说明.md' },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: bytesToBase64(plain(PNG)) } },
    ]);
    assert.equal(result.data.userMessage.images[0].data, null);
    assert.equal(result.data.userMessage.images[0].sizeBytes, Math.floor(sent.body.events[0].content[1].source.data.length * 3 / 4));
    const order = cloud.calls.filter(call => call.method === 'POST').map(call => call.path);
    assert.deepEqual(order, ['/files', '/sessions/sess_demo/resources', '/sessions/sess_demo/events']);
    assert.ok(result.data.userMessage.text.includes('说明.md 已挂载到 /mnt/session/uploads/说明.md'));
  });
});

test('runtime rejects non-byte attachments before any cloud upload', async () => {
  await runtimeFixture(async ({ execute, cloud }) => {
    const before = cloud.calls.length;
    for (const buffer of ['iVBORw0KGgo', [137, 80, 78, 71], new Uint16Array(2)]) {
      await assert.rejects(execute('sendMessage', { sessionId: 'sess_demo', text: 'x', images: [{ buffer, filename: 'a.png' }] }), { code: 'INVALID_INPUT' });
    }
    assert.equal(cloud.calls.length, before);
  });
});
