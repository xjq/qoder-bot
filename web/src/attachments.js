import { randomUUID } from './uuid.js';

export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
export const LIMITS = { images: 4, files: 5, imageSize: 7.5 * 1024 * 1024, fileSize: 20 * 1024 * 1024 };
const EXTENSIONS = new Set(['txt','md','csv','json','xml','yaml','yml','toml','ini','conf','cfg','env','log','html','htm','css','scss','less','js','jsx','ts','tsx','vue','svelte','py','go','rs','java','kt','scala','c','cpp','cc','h','hpp','rb','php','swift','r','lua','pl','sh','bash','zsh','fish','ps1','sql','graphql','gql','proto','dockerfile','makefile','gitignore','editorconfig','eslintrc','prettierrc','tex','rst','adoc','org','svg','pdf','doc','docx','xls','xlsx','ppt','pptx','zip','tar','gz','7z','rar','mp3','wav','m4a','flac','ogg','mp4','mov','avi','mkv','webm','epub']);
const EXTENSIONLESS = new Set(['dockerfile','makefile','gemfile','rakefile','procfile','vagrantfile','justfile','brewfile']);

export function classifyFile(file) {
  if (IMAGE_TYPES.includes(file.type)) return { kind: 'image', error: file.size > LIMITS.imageSize ? 'FILE_TOO_LARGE' : null };
  const base = file.name.split(/[\\/]/).pop().toLowerCase();
  const ext = base.includes('.') ? base.slice(base.lastIndexOf('.') + 1) : base;
  if (!EXTENSIONS.has(ext) && !EXTENSIONLESS.has(base)) return { kind: 'file', error: 'FILE_TYPE_UNSUPPORTED' };
  return { kind: 'file', error: file.size > LIMITS.fileSize ? 'FILE_TOO_LARGE' : null };
}

export function makeAttachment(file) {
  const { kind, error } = classifyFile(file);
  let previewUrl = null;
  if (kind === 'image' && !error) {
    try { previewUrl = URL.createObjectURL(file); } catch { previewUrl = null; }
  }
  return { id: randomUUID(), kind, file, name: file.name, size: file.size, previewUrl, error };
}

export function releaseAttachment(attachment) { if (attachment.previewUrl) URL.revokeObjectURL(attachment.previewUrl); }

export function attachmentsError(attachments) {
  if (attachments.filter(a => a.kind === 'image').length > LIMITS.images) return '图片最多 4 张';
  if (attachments.filter(a => a.kind === 'file').length > LIMITS.files) return '文件最多 5 个';
  return null;
}