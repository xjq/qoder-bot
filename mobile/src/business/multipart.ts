// RFC 7578 multipart/form-data encoder that produces a plain byte body for the native fetch
// request. One file part named "file" plus one text field "name", mirroring the default form
// encoding used by the web and desktop adapters.
const TEXT_ENCODER = new TextEncoder();

const CRLF = '\r\n';
const ASCII_ENCODINGS: Record<string, string> = { '"': '%22', '\r': '%0D', '\n': '%0A' };

function encodeAscii(text: string): Uint8Array {
  return TEXT_ENCODER.encode(text);
}

// WHATWG form entry name/filename normalization: a lone quote, CR or LF is percent-escaped,
// any other control character becomes an underscore; the UTF-8 text itself is kept verbatim.
export function sanitizeMultipartName(name: string): string {
  let output = '';
  for (const character of name) {
    const point = character.codePointAt(0) as number;
    const escaped = ASCII_ENCODINGS[character];
    output += escaped !== undefined ? escaped : point <= 0x1f || point === 0x7f ? '_' : character;
  }
  return output;
}

const MIME_PATTERN = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i;

// Only a well-formed token pair is forwarded; anything else (including header breaks) is not.
export function sanitizeMultipartMime(mimeType: string | null | undefined): string {
  const value = typeof mimeType === 'string' ? mimeType.trim() : '';
  return MIME_PATTERN.test(value) ? value : 'application/octet-stream';
}

function joinParts(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const body = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    body.set(part, offset);
    offset += part.byteLength;
  }
  return body;
}

export interface MultipartFileInput { buffer: Uint8Array; filename: string; mimeType: string; boundary: string }

export function encodeMultipartFile({ buffer, filename, mimeType, boundary }: MultipartFileInput): { body: Uint8Array; contentType: string } {
  if (!/^[a-z0-9'()+_,\-./:=?]{1,70}$/i.test(boundary)) throw new Error('invalid multipart boundary');
  if (!buffer || typeof buffer.byteLength !== 'number') throw new Error('invalid multipart buffer');
  const safeName = sanitizeMultipartName(filename);
  const safeMime = sanitizeMultipartMime(mimeType);
  const delimiter = `--${boundary}`;
  const cleanFilename = filename.replace(/[\x00-\x1f\x7f]/g, '_');
  const headFile = encodeAscii(`${delimiter}${CRLF}Content-Disposition: form-data; name="file"; filename="${safeName}"${CRLF}Content-Type: ${safeMime}${CRLF}${CRLF}`);
  const tailFile = encodeAscii(CRLF);
  const headName = encodeAscii(`${delimiter}${CRLF}Content-Disposition: form-data; name="name"${CRLF}${CRLF}`);
  const nameValue = encodeAscii(filename.replace(/[\x00-\x1f\x7f]/g, '_'));
  const tailName = encodeAscii(`${CRLF}${delimiter}--${CRLF}`);
  return {
    body: joinParts([headFile, buffer, tailFile, headName, nameValue, tailName]),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}
