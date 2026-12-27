// Minimal multipart/form-data reader shared by the mobile attachment tests. It is independent of
// the encoder: parts are located by boundary, headers are decoded as UTF-8, content stays bytes.
export interface MultipartPart { name: string; filename?: string; type: string; bytes: Uint8Array }
export interface ParsedMultipart { file: MultipartPart | null; fields: Record<string, string> }

const decoder = new TextDecoder();

export function parseMultipart(body: Uint8Array, contentType: string): ParsedMultipart {
  const boundary = /boundary=(.+)$/.exec(contentType)?.[1];
  if (!boundary) throw new Error('missing boundary');
  const delimiter = new TextEncoder().encode(`--${boundary}`);
  const parts: Uint8Array[] = [];
  let at = indexOf(body, delimiter);
  if (at !== 0) throw new Error('body must start with the first boundary');
  at += delimiter.byteLength;
  for (;;) {
    const next = indexOf(body, delimiter, at + 2);
    if (next < 0) throw new Error('missing closing boundary');
    parts.push(body.subarray(at, next - 2));
    at = next + delimiter.byteLength;
    if (body[at] === 0x2d && body[at + 1] === 0x2d) break;
  }
  const result: ParsedMultipart = { file: null, fields: {} };
  for (const part of parts) {
    const split = indexOf(part, new TextEncoder().encode('\r\n\r\n'));
    if (split < 0) throw new Error('part without header terminator');
    const headers = decoder.decode(part.subarray(0, split));
    const content = part.subarray(split + 4);
    const name = /name="([^"]*)"/.exec(headers)?.[1] ?? '';
    const filename = /filename="([^"]*)"/.exec(headers)?.[1];
    if (filename !== undefined) {
      result.file = { name, filename, type: /^Content-Type: (.+)$/m.exec(headers)?.[1] ?? '', bytes: new Uint8Array(content) };
    } else result.fields[name] = decoder.decode(content);
  }
  return result;
}

function indexOf(haystack: Uint8Array, needle: Uint8Array, from = 0): number {
  outer: for (let start = from; start <= haystack.byteLength - needle.byteLength; start += 1) {
    for (let offset = 0; offset < needle.byteLength; offset += 1) if (haystack[start + offset] !== needle[offset]) continue outer;
    return start;
  }
  return -1;
}

