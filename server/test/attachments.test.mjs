import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { parseMessageMultipart } from '../multipart.mjs';
import { validateAndBuild, fileNote, buildContent, hasFileTools } from '../attachments.mjs';
import { buildMultipart } from './helpers.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

const parse = parts => {
  const { body, contentType } = buildMultipart(parts);
  const req = new PassThrough();
  req.headers = { 'content-type': contentType };
  const promise = parseMessageMultipart(req);
  req.end(body);
  return promise;
};

test('解析 text 与 image/file 部分', async () => {
  const parsed = await parse([
    { field: 'text', value: '看看' },
    { field: 'image', filename: 'a.png', type: 'image/png', buffer: PNG },
    { field: 'file', filename: 'n.md', type: 'text/markdown', buffer: Buffer.from('# hi') },
  ]);
  assert.equal(parsed.text, '看看');
  assert.equal(parsed.images.length, 1);
  assert.equal(parsed.files.length, 1);
});

test('魔数校验拒绝伪装图片', async () => {
  const parsed = await parse([{ field: 'text', value: 'x' }, { field: 'image', filename: 'evil.png', type: 'image/png', buffer: Buffer.from('MZ exe bytes') }]);
  assert.throws(() => validateAndBuild(parsed), { code: 'FILE_TYPE_UNSUPPORTED' });
});

test('扩展名白名单拒绝可执行文件，接受 PDF', async () => {
  const parsed = await parse([{ field: 'text', value: 'x' }, { field: 'file', filename: 'a.exe', type: 'application/octet-stream', buffer: Buffer.from('MZ') }]);
  assert.throws(() => validateAndBuild(parsed), { code: 'FILE_TYPE_UNSUPPORTED' });
  const pdf = await parse([{ field: 'text', value: 'x' }, { field: 'file', filename: 'doc.pdf', type: 'application/pdf', buffer: Buffer.from('%PDF-1.4') }]);
  assert.equal(validateAndBuild(pdf).files.length, 1);
});

test('file 超 20MB 拒绝（解析层截断标记）', async () => {
  const parsed = await parse([{ field: 'text', value: 'x' }, { field: 'file', filename: 'big.md', type: 'text/markdown', buffer: Buffer.alloc(20 * 1024 * 1024 + 1, 0x61) }]);
  assert.throws(() => validateAndBuild(parsed), { code: 'FILE_TOO_LARGE' });
});

test('空文本无附件拒绝，纯图允许', async () => {
  assert.throws(() => validateAndBuild({ text: '  ', images: [], files: [] }), { code: 'INVALID_INPUT' });
  const ok = validateAndBuild({ text: '', images: [{ buffer: PNG, filename: 'a.png', mimeType: 'image/png', truncated: false }], files: [] });
  assert.equal(ok.images[0].mediaType, 'image/png');
});

test('数量上限', async () => {
  const image = { buffer: PNG, filename: 'a.png', mimeType: 'image/png', truncated: false };
  assert.throws(() => validateAndBuild({ text: 'x', images: Array(5).fill(image), files: [] }), { code: 'INVALID_INPUT' });
});

test('附注与 content 组装', () => {
  assert.equal(fileNote('n.md', '/mnt/session/uploads/file_1'), '\n\n[附件] n.md 已挂载到 /mnt/session/uploads/file_1');
  const content = buildContent({ text: '读文件', images: [{ buffer: PNG, mediaType: 'image/png' }] }, [fileNote('n.md', '/m/n.md')]);
  assert.equal(content[0].type, 'text');
  assert.ok(content[0].text.includes('[附件] n.md'));
  assert.deepEqual(content[1], { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG.toString('base64') } });
});

test('纯文件无文本时附注成为正文', () => {
  const content = buildContent({ text: '', images: [] }, [fileNote('n.md', '/m/n.md')]);
  assert.equal(content.length, 1);
  assert.equal(content[0].text, '[附件] n.md 已挂载到 /m/n.md');
});

test('hasFileTools 判定工具集', () => {
  assert.equal(hasFileTools([{ type: 'agent_toolset_20260401' }]), true);
  assert.equal(hasFileTools([{ type: 'agent_toolset_20260401', enabled_tools: [] }]), true);
  assert.equal(hasFileTools([{ type: 'agent_toolset_20260401', enabled_tools: ['Read'] }]), true);
  assert.equal(hasFileTools([{ type: 'agent_toolset_20260401', enabled_tools: ['Bash'] }]), false);
  assert.equal(hasFileTools([]), false);
  assert.equal(hasFileTools(undefined), false);
});