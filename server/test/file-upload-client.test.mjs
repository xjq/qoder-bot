import test from 'node:test';
import assert from 'node:assert/strict';
import { createQcaClient } from '../qca-client.mjs';

const ok = body => ({ ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), json: async () => body });

test('uploadFile 发 multipart 且不带 JSON content-type', async () => {
  let seen;
  const client = createQcaClient({ pat: 't', fetchImpl: async (url, init) => { seen = { url, init }; return ok({ id: 'file_1', filename: 'n.md', size_bytes: 4 }); } });
  const file = await client.uploadFile(Buffer.from('# hi'), 'n.md', 'text/markdown');
  assert.equal(file.id, 'file_1');
  assert.equal(seen.url, 'https://api.qoder.com/api/v1/cloud/files');
  assert.ok(seen.init.body instanceof FormData);
  assert.equal(seen.init.headers.get('content-type'), null);
});

test('addSessionResource 只传 type/file_id', async () => {
  let seen;
  const client = createQcaClient({ pat: 't', fetchImpl: async (url, init) => { seen = { url, body: JSON.parse(init.body) }; return ok({ id: 'sesr_1', mount_path: '/mnt/session/uploads/file_1' }); } });
  const resource = await client.addSessionResource('sess_1', 'file_1');
  assert.equal(resource.mount_path, '/mnt/session/uploads/file_1');
  assert.deepEqual(seen.body, { type: 'file', file_id: 'file_1' });
  assert.ok(seen.url.endsWith('/sessions/sess_1/resources'));
});

test('sendMessage 透传 content 块', async () => {
  let seen;
  const client = createQcaClient({ pat: 't', fetchImpl: async (url, init) => { seen = JSON.parse(init.body); return ok({ data: [] }); } });
  const content = [{ type: 'text', text: 'hi' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AA==' } }];
  await client.sendMessage('sess_1', content);
  assert.deepEqual(seen.events[0].content, content);
});

test('上传 5xx 为可重试 CLOUD_ERROR 而非 unknown', async () => {
  const client = createQcaClient({ pat: 't', fetchImpl: async () => ({ ok: false, status: 503, headers: new Headers(), body: null }) });
  await assert.rejects(client.uploadFile(Buffer.from('x'), 'n.md', 'text/markdown'), { code: 'CLOUD_ERROR', retryable: true });
});

test('挂载 409 映射 SESSION_UNAVAILABLE', async () => {
  const client = createQcaClient({ pat: 't', fetchImpl: async () => ({ ok: false, status: 409, headers: new Headers(), body: null }) });
  await assert.rejects(client.addSessionResource('sess_1', 'file_1'), { code: 'SESSION_UNAVAILABLE' });
});
test('encodeFileUpload replaces the form body with a raw body and its own content-type', async () => {
  const seen = [];
  const encodeFileUpload = async ({ buffer, filename, mimeType }) => {
    const body = new Uint8Array(buffer);
    return { body, contentType: `multipart/form-data; boundary=qoderbot-test` };
  };
  const client = createQcaClient({ pat: 't', encodeFileUpload, fetchImpl: async (url, init) => { seen.push(init); return ok({ id: 'file_1' }); } });
  await client.uploadFile(new Uint8Array([1, 2, 3]), '说明.md', 'text/markdown');
  assert.equal(seen.length, 1);
  assert.ok(seen[0].body instanceof Uint8Array);
  assert.equal(seen[0].headers.get('content-type'), 'multipart/form-data; boundary=qoderbot-test');
  assert.deepEqual([...seen[0].body], [1, 2, 3]);
});

test('encodeFileUpload without a content-type keeps the form path', async () => {
  let seen;
  const form = new FormData();
  const client = createQcaClient({ pat: 't', encodeFileUpload: () => ({ body: form }),
    fetchImpl: async (url, init) => { seen = init; return ok({ id: 'file_1' }); } });
  await client.uploadFile(new Uint8Array([9]), 'a.md', 'text/markdown');
  assert.equal(seen.body, form);
  assert.equal(seen.headers.get('content-type'), null);
});

test('encodeFileUpload must be a function returning a body', async () => {
  assert.throws(() => createQcaClient({ pat: 't', encodeFileUpload: 'nope' }), { code: 'INVALID_INPUT' });
  // A malformed encoding result is a definite rejection: nothing is sent upstream.
  let sent = 0;
  const broken = createQcaClient({ pat: 't', encodeFileUpload: () => ({}),
    fetchImpl: async () => { sent += 1; return ok({ id: 'file_1' }); } });
  await assert.rejects(broken.uploadFile(new Uint8Array([1]), 'a.md', 'text/markdown'), { code: 'INVALID_INPUT' });
  assert.equal(sent, 0);
  // JSON requests are unaffected by an upload encoder.
  let seen;
  const client = createQcaClient({ pat: 't', encodeFileUpload: () => ({ body: new Uint8Array(0), contentType: 'multipart/form-data; boundary=x' }),
    fetchImpl: async (url, init) => { seen = init; return ok({ id: 'f' }); } });
  await client.addSessionResource('sess_1', 'file_1');
  assert.equal(seen.headers.get('content-type'), 'application/json');
});
