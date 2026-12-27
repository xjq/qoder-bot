import { AppError } from './errors.mjs';
import { validateId } from './validation.mjs';
import { GROUP_MEMBERS_MAX } from './bot-format.mjs';

export const IMAGE_MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
export const IMAGE_MAX = 7.5 * 1024 * 1024;
export const FILE_MAX = 20 * 1024 * 1024;
export const TOTAL_MAX = 100 * 1024 * 1024;
export const IMAGE_MAX_COUNT = 4;
export const FILE_MAX_COUNT = 5;
const EXTENSIONS = new Set(['txt','md','csv','json','xml','yaml','yml','toml','ini','conf','cfg','env','log','html','htm','css','scss','less','js','jsx','ts','tsx','vue','svelte','py','go','rs','java','kt','scala','c','cpp','cc','h','hpp','rb','php','swift','r','lua','pl','sh','bash','zsh','fish','ps1','sql','graphql','gql','proto','dockerfile','makefile','gitignore','editorconfig','eslintrc','prettierrc','tex','rst','adoc','org','svg','pdf','doc','docx','xls','xlsx','ppt','pptx','zip','tar','gz','7z','rar','mp3','wav','m4a','flac','ogg','mp4','mov','avi','mkv','webm','epub']);
const EXTENSIONLESS = new Set(['dockerfile','makefile','gemfile','rakefile','procfile','vagrantfile','justfile','brewfile']);
// Plain byte views only: same-realm or cross-realm unsigned 8-bit arrays, which also covers
// the server's own byte class. Strings, plain arrays, other numeric views and DataView are rejected.
export const isBytes = value => (value instanceof Uint8Array)
  || (ArrayBuffer.isView(value) && Object.prototype.toString.call(value) === '[object Uint8Array]');

// Byte-wise magic-number comparison; index access honours a view's byteOffset and byteLength.
export function detectImageType(buffer) {
  if (!isBytes(buffer)) return null;
  if (buffer.byteLength >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'image/png';
  if (buffer.byteLength >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.byteLength >= 6 && buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38
    && (buffer[4] === 0x39 || buffer[4] === 0x37) && buffer[5] === 0x61) return 'image/gif';
  if (buffer.byteLength >= 12 && buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46
    && buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50) return 'image/webp';
  return null;
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_CHUNK = 24576; // 8192 three-byte groups per intermediate string
// RFC 4648 encoder for plain byte views, chunked so multi-megabyte images never hit the
// argument or call-stack limits of a single String.fromCharCode.apply.
export function bytesToBase64(bytes) {
  if (!isBytes(bytes)) throw new AppError('INVALID_INPUT');
  const parts = [];
  let at = 0;
  const end = bytes.byteLength;
  while (at < end) {
    const stop = Math.min(at + BASE64_CHUNK, end);
    let chunk = '';
    for (; at + 3 <= stop; at += 3) {
      const a = bytes[at], b = bytes[at + 1], c = bytes[at + 2];
      chunk += BASE64_ALPHABET[a >> 2] + BASE64_ALPHABET[((a & 3) << 4) | (b >> 4)]
        + BASE64_ALPHABET[((b & 15) << 2) | (c >> 6)] + BASE64_ALPHABET[c & 63];
    }
    if (at < stop) {
      const a = bytes[at];
      const b = at + 1 < stop ? bytes[at + 1] : 0;
      chunk += BASE64_ALPHABET[a >> 2] + BASE64_ALPHABET[((a & 3) << 4) | (b >> 4)]
        + (at + 1 < stop ? BASE64_ALPHABET[(b & 15) << 2] : '=') + '=';
      at = stop;
    }
    parts.push(chunk);
  }
  return parts.join('');
}

// Last path segment only; the extension whitelist is shared by web, desktop and mobile.
export function isAllowedFileName(filename) {
  const base = String(filename ?? '').split(/[\\/]/).pop().toLowerCase();
  if (!base || base === '.' || base === '..') return false;
  const ext = base.includes('.') ? base.slice(base.lastIndexOf('.') + 1) : base;
  return EXTENSIONS.has(ext) || EXTENSIONLESS.has(base);
}
const CONTROL_CHARS = /[\x00-\x1f\x7f]/g;
const cleanName = name => String(name).replace(CONTROL_CHARS, '_').slice(0, 255);

export function validateAndBuild(parsed) {
  if (parsed.text === null || typeof parsed.text !== 'string') throw new AppError('INVALID_INPUT');
  const text = parsed.text.trim();
  if ([...text].length > 20000) throw new AppError('INVALID_INPUT');
  const imageParts = parsed.images ?? [];
  const fileParts = parsed.files ?? [];
  if (imageParts.length > IMAGE_MAX_COUNT || fileParts.length > FILE_MAX_COUNT) throw new AppError('INVALID_INPUT');
  if (!text && !imageParts.length && !fileParts.length) throw new AppError('INVALID_INPUT');
  let total = 0;
  const images = imageParts.map(image => {
    if (!isBytes(image?.buffer)) throw new AppError('INVALID_INPUT');
    if (image.truncated || image.buffer.byteLength > IMAGE_MAX) throw new AppError('FILE_TOO_LARGE');
    total += image.buffer.byteLength;
    const mediaType = detectImageType(image.buffer);
    if (!mediaType) throw new AppError('FILE_TYPE_UNSUPPORTED');
    return { buffer: image.buffer, mediaType, filename: cleanName(image.filename) };
  });
  const files = fileParts.map(file => {
    if (!isBytes(file?.buffer) || typeof file.filename !== 'string') throw new AppError('INVALID_INPUT');
    if (file.truncated || file.buffer.byteLength > FILE_MAX) throw new AppError('FILE_TOO_LARGE');
    if (!isAllowedFileName(file.filename)) throw new AppError('FILE_TYPE_UNSUPPORTED');
    total += file.buffer.byteLength;
    return { buffer: file.buffer, filename: cleanName(file.filename), mimeType: file.mimeType };
  });
  if (total > TOTAL_MAX) throw new AppError('FILE_TOO_LARGE');
  // C023: optional group mention botIds, deduped preserving order; roster/kind checks live in
  // session-service where the authoritative session snapshot is available.
  let mentions = null;
  if (parsed.mentions !== undefined && parsed.mentions !== null) {
    if (!Array.isArray(parsed.mentions) || parsed.mentions.length > GROUP_MEMBERS_MAX) throw new AppError('INVALID_INPUT');
    const ids = [];
    for (const entry of parsed.mentions) {
      try { validateId(entry); } catch { throw new AppError('INVALID_INPUT'); }
      if (!ids.includes(entry)) ids.push(entry);
    }
    mentions = ids;
  }
  return { text, images, files, mentions };
}

export const fileNote = (filename, mountPath) => `\n\n[附件] ${cleanName(filename)} 已挂载到 ${mountPath}`;

export function buildContent({ text, images }, notes) {
  const annotation = notes.join('');
  const fullText = text ? text + annotation : annotation.replace(/^\n\n/, '');
  const content = [];
  if (fullText) content.push({ type: 'text', text: fullText });
  for (const image of images) content.push({ type: 'image', source: { type: 'base64', media_type: image.mediaType, data: bytesToBase64(image.buffer) } });
  if (!content.length) throw new AppError('INVALID_INPUT');
  return content;
}

export const hasFileTools = tools => Array.isArray(tools) && tools.some(tool => tool?.type === 'agent_toolset_20260401'
  && (!Array.isArray(tool.enabled_tools) || tool.enabled_tools.length === 0 || tool.enabled_tools.includes('Read')));