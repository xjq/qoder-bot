import busboy from 'busboy';
import { AppError } from './errors.mjs';
import { FILE_MAX, TOTAL_MAX } from './attachments.mjs';

export function parseMessageMultipart(req) {
  return new Promise((resolve, reject) => {
    let parser;
    try { parser = busboy({ headers: req.headers, limits: { fileSize: FILE_MAX, files: 9, fields: 5, parts: 20 } }); }
    catch { reject(new AppError('INVALID_INPUT')); return; }
    const out = { text: null, images: [], files: [], mentions: undefined };
    let total = 0, error = null, done = false;
    const finish = () => { if (!done) { done = true; error ? reject(error) : resolve(out); } };
    const fail = code => { if (!error) { error = new AppError(code); req.unpipe(parser); finish(); } };
    parser.on('field', (name, value) => {
      if (name === 'text') {
        if (out.text !== null) fail('INVALID_INPUT'); else out.text = value;
      } else if (name === 'mentions') {
        // C023: JSON-encoded string array of member botIds; malformed → INVALID_INPUT.
        if (out.mentions !== undefined) { fail('INVALID_INPUT'); return; }
        try {
          const parsed = JSON.parse(value);
          if (!Array.isArray(parsed) || parsed.some(entry => typeof entry !== 'string')) throw new Error();
          out.mentions = parsed;
        } catch { fail('INVALID_INPUT'); }
      }
    });
    parser.on('file', (name, stream, info) => {
      if (name !== 'image' && name !== 'file') { stream.resume(); return; }
      const chunks = []; let truncated = false;
      stream.on('data', chunk => {
        total += chunk.length;
        if (total > TOTAL_MAX) { fail('FILE_TOO_LARGE'); stream.resume(); return; }
        if (!error) chunks.push(chunk);
      });
      stream.on('limit', () => { truncated = true; });
      stream.on('error', () => fail('INVALID_INPUT'));
      stream.on('end', () => {
        if (!error) out[name === 'image' ? 'images' : 'files'].push({ buffer: Buffer.concat(chunks), filename: info.filename, mimeType: info.mimeType, truncated });
      });
    });
    parser.on('error', () => fail('INVALID_INPUT'));
    parser.on('close', finish);
    req.pipe(parser);
  });
}