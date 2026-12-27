// RFC 7578 encoder: the produced byte body is parsed back with an independent test parser so the
// file bytes, file name and MIME are compared with what was handed in.
import { encodeMultipartFile, sanitizeMultipartMime, sanitizeMultipartName } from '../business/multipart';
import { parseMultipart, type MultipartPart } from './helpers/multipart-reader';

const decoder = new TextDecoder();
const BOUNDARY = 'qoderbot5b2e9a6e1c7f4d3a8b9c0d1e2f3a4b5c';

const parse = (body: Uint8Array, contentType: string): { file: MultipartPart; fields: Record<string, string> } => {
  const parsed = parseMultipart(body, contentType);
  if (!parsed.file) throw new Error('no file part');
  return { file: parsed.file, fields: parsed.fields };
};

describe('mobile multipart encoder', () => {
  test('round-trips an empty file', () => {
    const { body, contentType } = encodeMultipartFile({ buffer: new Uint8Array(0), filename: 'empty.md', mimeType: 'text/markdown', boundary: BOUNDARY });
    expect(contentType).toBe(`multipart/form-data; boundary=${BOUNDARY}`);
    const parsed = parse(body, contentType);
    expect(parsed.file).toMatchObject({ name: 'file', filename: 'empty.md', type: 'text/markdown', bytes: new Uint8Array(0) });
    expect(parsed.fields).toEqual({ name: 'empty.md' });
  });

  test('round-trips binary content larger than one encoder block with a Chinese file name', () => {
    const bytes = new Uint8Array(300_001);
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = (index * 7 + 3) % 256;
    const { body, contentType } = encodeMultipartFile({ buffer: bytes.subarray(1), filename: '季度 报告.pdf', mimeType: 'application/pdf', boundary: BOUNDARY });
    const parsed = parse(body, contentType);
    expect(parsed.file.bytes.byteLength).toBe(300_000);
    expect(parsed.file.bytes[0]).toBe(bytes[1]);
    expect(parsed.file.bytes.every((value, index) => value === bytes[index + 1])).toBe(true);
    expect(parsed.file.filename).toBe('季度 报告.pdf');
    expect(parsed.file.type).toBe('application/pdf');
    expect(parsed.fields.name).toBe('季度 报告.pdf');
  });

  test('the file part is first and the name field second', () => {
    const { body } = encodeMultipartFile({ buffer: new Uint8Array([1, 2, 3]), filename: 'a.md', mimeType: 'text/markdown', boundary: BOUNDARY });
    const text = new TextDecoder('latin1').decode(body);
    expect(text.indexOf('name="file"')).toBeLessThan(text.indexOf('name="name"'));
    expect(text.indexOf('name="file"')).toBeGreaterThan(-1);
    expect(text.endsWith(`--${BOUNDARY}--\r\n`)).toBe(true);
  });

  test('header values are normalized: control characters, quotes and line breaks', () => {
    expect(sanitizeMultipartName('a"b')).toBe('a%22b');
    expect(sanitizeMultipartName('a\r\nb')).toBe('a%0D%0Ab');
    expect(sanitizeMultipartName('a\u0000b\u007f')).toBe('a_b_');
    expect(sanitizeMultipartName('中文.md')).toBe('中文.md');
    const { body, contentType } = encodeMultipartFile({ buffer: new Uint8Array([1]), filename: 'x\r\nContent-Type: text/html.md', mimeType: 'text/markdown', boundary: BOUNDARY });
    const parsed = parse(body, contentType);
    expect(parsed.file.filename).toBe('x%0D%0AContent-Type: text/html.md');
    expect(parsed.file.type).toBe('text/markdown');
  });

  test('an unusable MIME falls back to a generic type and never reaches the headers raw', () => {
    expect(sanitizeMultipartMime('text/markdown')).toBe('text/markdown');
    expect(sanitizeMultipartMime(' text/markdown ')).toBe('text/markdown');
    for (const bad of ['', '   ', null, undefined, 'text/plain\r\nX-Injected: 1', 'not-a-mime', 'a/b c', 'a/b;c=1', 'text/']) {
      expect(sanitizeMultipartMime(bad as string)).toBe('application/octet-stream');
    }
    const { body, contentType } = encodeMultipartFile({ buffer: new Uint8Array([1]), filename: 'blob.bin', mimeType: 'text/plain\r\nX-Injected: 1', boundary: BOUNDARY });
    expect(parse(body, contentType).file.type).toBe('application/octet-stream');
  });

  test('a boundary outside the token charset or a non-byte buffer is refused', () => {
    expect(() => encodeMultipartFile({ buffer: new Uint8Array(1), filename: 'a', mimeType: 'text/plain', boundary: 'bad boundary' })).toThrow('invalid multipart boundary');
    expect(() => encodeMultipartFile({ buffer: new Uint8Array(1), filename: 'a', mimeType: 'text/plain', boundary: 'b'.repeat(71) })).toThrow('invalid multipart boundary');
    expect(() => encodeMultipartFile({ buffer: 'not-bytes' as unknown as Uint8Array, filename: 'a', mimeType: 'text/plain', boundary: BOUNDARY })).toThrow('invalid multipart buffer');
    expect(() => encodeMultipartFile({ buffer: new Uint8Array(1), filename: 'a', mimeType: 'text/plain', boundary: "a'b(c)1,2:+_./:=?-_" })).not.toThrow();
  });
});
