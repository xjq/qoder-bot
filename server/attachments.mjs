import { AppError } from './errors.mjs';
import { validateId } from './validation.mjs';
import { GROUP_MEMBERS_MAX } from './bot-format.mjs';

export const IMAGE_MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
export const IMAGE_MAX = 7.5 * 1024 * 1024;
export const FILE_MAX = 20 * 1024 * 1024;
export const TOTAL_MAX = 100 * 1024 * 1024;
const EXTENSIONS = new Set(['txt','md','csv','json','xml','yaml','yml','toml','ini','conf','cfg','env','log','html','htm','css','scss','less','js','jsx','ts','tsx','vue','svelte','py','go','rs','java','kt','scala','c','cpp','cc','h','hpp','rb','php','swift','r','lua','pl','sh','bash','zsh','fish','ps1','sql','graphql','gql','proto','dockerfile','makefile','gitignore','editorconfig','eslintrc','prettierrc','tex','rst','adoc','org','svg','pdf','doc','docx','xls','xlsx','ppt','pptx','zip','tar','gz','7z','rar','mp3','wav','m4a','flac','ogg','mp4','mov','avi','mkv','webm','epub']);
const EXTENSIONLESS = new Set(['dockerfile','makefile','gemfile','rakefile','procfile','vagrantfile','justfile','brewfile']);

function detectImageType(buffer) {
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'image/png';
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= 6) {
    const head = buffer.subarray(0, 6).toString('latin1');
    if (head === 'GIF89a' || head === 'GIF87a') return 'image/gif';
  }
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString('latin1') === 'RIFF' && buffer.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}
const CONTROL_CHARS = /[\x00-\x1f\x7f]/g;
const cleanName = name => String(name).replace(CONTROL_CHARS, '_').slice(0, 255);

export function validateAndBuild(parsed) {
  if (parsed.text === null || typeof parsed.text !== 'string') throw new AppError('INVALID_INPUT');
  const text = parsed.text.trim();
  if ([...text].length > 20000) throw new AppError('INVALID_INPUT');
  const imageParts = parsed.images ?? [];
  const fileParts = parsed.files ?? [];
  if (imageParts.length > 4 || fileParts.length > 5) throw new AppError('INVALID_INPUT');
  if (!text && !imageParts.length && !fileParts.length) throw new AppError('INVALID_INPUT');
  const images = imageParts.map(image => {
    if (image.truncated || image.buffer.length > IMAGE_MAX) throw new AppError('FILE_TOO_LARGE');
    const mediaType = detectImageType(image.buffer);
    if (!mediaType) throw new AppError('FILE_TYPE_UNSUPPORTED');
    return { buffer: image.buffer, mediaType, filename: cleanName(image.filename) };
  });
  const files = fileParts.map(file => {
    if (file.truncated) throw new AppError('FILE_TOO_LARGE');
    const base = String(file.filename).split(/[\\/]/).pop().toLowerCase();
    const ext = base.includes('.') ? base.slice(base.lastIndexOf('.') + 1) : base;
    if (!EXTENSIONS.has(ext) && !EXTENSIONLESS.has(base)) throw new AppError('FILE_TYPE_UNSUPPORTED');
    return { buffer: file.buffer, filename: cleanName(file.filename), mimeType: file.mimeType };
  });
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
  for (const image of images) content.push({ type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.buffer.toString('base64') } });
  if (!content.length) throw new AppError('INVALID_INPUT');
  return content;
}

export const hasFileTools = tools => Array.isArray(tools) && tools.some(tool => tool?.type === 'agent_toolset_20260401'
  && (!Array.isArray(tool.enabled_tools) || tool.enabled_tools.length === 0 || tool.enabled_tools.includes('Read')));