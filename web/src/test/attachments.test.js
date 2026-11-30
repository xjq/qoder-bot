import { test, expect } from 'vitest';
import { makeAttachment, attachmentsError, classifyFile, LIMITS } from '../attachments.js';

const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'a.png', { type: 'image/png' });

test('图片与文本文件分类', () => {
  expect(makeAttachment(png).kind).toBe('image');
  expect(makeAttachment(new File(['# hi'], 'n.md', { type: 'text/markdown' })).kind).toBe('file');
  expect(makeAttachment(new File(['x'], 'doc.pdf', { type: 'application/pdf' })).kind).toBe('file');
});

test('拒绝类型与超大', () => {
  expect(makeAttachment(new File(['x'], 'a.exe', { type: 'application/octet-stream' })).error).toBe('FILE_TYPE_UNSUPPORTED');
  expect(makeAttachment(new File(['x'], 'doc.pdf', { type: 'application/pdf' })).error).toBe(null);
  expect(makeAttachment(new File([new Uint8Array(LIMITS.fileSize + 1)], 'big.md', { type: 'text/markdown' })).error).toBe('FILE_TOO_LARGE');
  expect(makeAttachment(new File([new Uint8Array(LIMITS.imageSize + 1)], 'big.png', { type: 'image/png' })).error).toBe('FILE_TOO_LARGE');
});

test('数量上限', () => {
  const five = Array.from({ length: 5 }, (_, i) => makeAttachment(new File(['x'], `n${i}.md`, { type: 'text/markdown' })));
  expect(attachmentsError(five)).toBe(null);
  expect(attachmentsError([...five, makeAttachment(new File(['x'], 'n5.md', { type: 'text/markdown' }))])).not.toBe(null);
  const images = Array.from({ length: 5 }, (_, i) => makeAttachment(new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], `i${i}.png`, { type: 'image/png' })));
  expect(attachmentsError(images)).not.toBe(null);
});

test('无扩展名白名单与路径清洗', () => {
  expect(classifyFile(new File(['FROM scratch'], 'Dockerfile', { type: '' })).error).toBe(null);
  expect(classifyFile(new File(['x'], 'evil.sh.exe', { type: '' })).error).toBe('FILE_TYPE_UNSUPPORTED');
});