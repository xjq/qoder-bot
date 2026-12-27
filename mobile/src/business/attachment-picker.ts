// Android draft attachments: system document picker (no storage or camera permission), capped copy
// into a private cache directory, magic-number and extension checks shared with the server core,
// and explicit ownership of the temporary copies. Native access stays behind small ports so the
// business rules are testable without a device.
import * as Crypto from 'expo-crypto';
import { IMAGE_MAX, FILE_MAX, IMAGE_MEDIA_TYPES, detectImageType, isAllowedFileName } from '../../../server/attachments.mjs';
import type { AttachmentErrorCode, AttachmentKind, DraftAttachment } from './types';

const HEAD_BYTES = 12;
export const DRAFT_DIRECTORY = 'qoderbot-draft-attachments';
const GENERIC_MIME = 'application/octet-stream';
// Declared MIME for a document whose provider reported none or a generic one.
const EXTENSION_MIME: Record<string, string> = {
  txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json', xml: 'application/xml',
  yaml: 'text/yaml', yml: 'text/yaml', toml: 'text/toml', log: 'text/plain', html: 'text/html', htm: 'text/html',
  css: 'text/css', js: 'text/javascript', jsx: 'text/javascript', ts: 'text/typescript', tsx: 'text/typescript',
  py: 'text/x-python', go: 'text/x-go', rs: 'text/x-rust', java: 'text/x-java', kt: 'text/x-kotlin', c: 'text/x-c',
  cpp: 'text/x-c++', sh: 'text/x-shellscript', sql: 'application/sql', pdf: 'application/pdf', zip: 'application/zip',
  svg: 'image/svg+xml',
};

export interface PickedSource { name: string; size: number | null; type: string | null; uri: string; stream(): ReadableStream<Uint8Array> }
export interface TempFile { uri: string; writableStream(): WritableStream<Uint8Array>; delete(): void }

export interface AttachmentPicker {
  /** null when the user cancels the system picker. */
  pickImage(): Promise<DraftAttachment[] | null>;
  pickFile(): Promise<DraftAttachment[] | null>;
  readBytes(item: DraftAttachment, signal?: AbortSignal): Promise<Uint8Array>;
  release(item: DraftAttachment): Promise<void>;
  /** Removes copies left behind by an earlier run; copies owned by live drafts are kept. */
  cleanupOrphans(): Promise<void>;
}

export interface PickerPorts {
  pick(options: { mimeTypes: string[]; multiple: true }): Promise<PickedSource[] | null>;
  createTemp(): TempFile | null;
  openTemp(uri: string): { arrayBuffer(): Promise<ArrayBuffer>; delete(): void };
  clearTempDirectory(activeUris: ReadonlySet<string>): Promise<void>;
}

/** Staging failures that map to a definite, sanitized rejection. */
export class AttachFailed extends Error {
  constructor(public readonly code: 'FILE_TOO_LARGE' | 'FILE_TYPE_UNSUPPORTED' | 'ATTACHMENT_READ_FAILED') {
    super(code);
  }
}

const abortError = () => new AttachFailed('ATTACHMENT_READ_FAILED');
const abortIf = (signal?: AbortSignal) => { if (signal?.aborted) throw abortError(); };
const displayName = (source: PickedSource) => (source.name ?? '').trim() || 'attachment';
const declaredSize = (source: PickedSource) => typeof source.size === 'number' && Number.isFinite(source.size) ? source.size : 0;
const removeQuietly = (target: { delete(): void } | null | undefined) => {
  try { target?.delete(); } catch { /* Missing or undeletable temporaries never surface. */ }
};

export const errorChip = (kind: AttachmentKind, name: string, size: number, mimeType: string, error: AttachmentErrorCode): DraftAttachment =>
  ({ id: Crypto.randomUUID(), kind, name, size, mimeType, uri: null, ownedTemp: false, bytes: null, error });

export function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

/** The extension supplies the MIME to forward when the provider reports none or a generic one. */
export function declaredMime(name: string, reported: string | null | undefined): string {
  const value = typeof reported === 'string' ? reported.trim().toLowerCase() : '';
  if (value && value !== GENERIC_MIME) return value;
  const base = name.split(/[\\/]/).pop() ?? '';
  return EXTENSION_MIME[base.toLowerCase().slice(base.lastIndexOf('.') + 1)] ?? GENERIC_MIME;
}

function stopReading(reader: ReadableStreamDefaultReader<Uint8Array>, stream: ReadableStream<Uint8Array>) {
  try { reader.releaseLock(); } catch { /* Already released. */ }
  try { void stream.cancel(); } catch { /* The source belongs to the system picker. */ }
}

/** Reads at most the leading bytes needed for a magic-number check, then releases the document. */
async function peekHead(source: PickedSource): Promise<Uint8Array> {
  const stream = source.stream();
  const reader = stream.getReader();
  const head = new Uint8Array(HEAD_BYTES);
  let filled = 0;
  try {
    while (filled < head.byteLength) {
      const { done, value } = await reader.read();
      if (done) break;
      for (let index = 0; value && filled < head.byteLength && index < value.byteLength; index += 1) head[filled++] = value[index];
    }
  } finally { stopReading(reader, stream); }
  return head.subarray(0, filled);
}

// Copies the document into the private cache while counting bytes, so an oversized source is cut
// off as soon as it crosses the cap instead of being read to the end. The first bytes are kept
// for the magic-number check so the copy is opened only once.
async function copyCapped(source: PickedSource, target: WritableStream<Uint8Array>, limit: number, head: Uint8Array): Promise<number> {
  const stream = source.stream();
  const reader = stream.getReader();
  const writer = target.getWriter();
  let total = 0;
  let filled = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > limit) throw new AttachFailed('FILE_TOO_LARGE');
      for (let index = 0; filled < head.byteLength && index < value.byteLength; index += 1) head[filled++] = value[index];
      await writer.write(value);
    }
    await writer.close();
    return total;
  } catch (error) {
    try { await writer.abort(); } catch { /* The half-written copy is removed by the caller. */ }
    stopReading(reader, stream);
    throw error;
  }
}

/** How the file entry treats a document: same order as the web classifier. */
export async function classifyFile(source: PickedSource): Promise<AttachmentKind> {
  const reported = typeof source.type === 'string' ? source.type.trim().toLowerCase() : '';
  if (reported && IMAGE_MEDIA_TYPES.includes(reported)) return 'image';
  // Whitelisted names (including .svg) are always documents, never inlined as images.
  if (isAllowedFileName(displayName(source))) return 'file';
  // Unknown or non-whitelisted names are accepted only when the bytes are a known image.
  return detectImageType(await peekHead(source)) ? 'image' : 'file';
}

// "image/*" lets the document provider filter visually while the shared magic-number check stays
// the authority; "*/*" keeps unknown or extensionless documents selectable through the file entry.
async function nativePick({ mimeTypes, multiple }: { mimeTypes: string[]; multiple: true }): Promise<PickedSource[] | null> {
  const { File } = require('expo-file-system') as typeof import('expo-file-system');
  const result = await File.pickFileAsync({ mimeTypes, multipleFiles: multiple });
  if (result.canceled) return null;
  return result.result.map(file => ({ name: file.name, size: file.size, type: file.type, uri: file.uri, stream: () => file.stream() }));
}

function nativePorts(): PickerPorts {
  // The native module is touched only when a port runs, so importing this file on either
  // platform (or in a test without native modules) never reaches the file system.
  const fileSystem = () => require('expo-file-system') as typeof import('expo-file-system');
  let draftsDirectory: import('expo-file-system').Directory | null = null;
  const drafts = (): import('expo-file-system').Directory => {
    if (!draftsDirectory) {
      const { Directory, Paths } = fileSystem();
      draftsDirectory = new Directory(Paths.cache, DRAFT_DIRECTORY);
    }
    return draftsDirectory;
  };
  return {
    pick: nativePick,
    createTemp() {
      try {
        const { File } = fileSystem();
        const directory = drafts();
        if (!directory.exists) directory.create();
        // The cache name is random: a picked file name never reaches the local path.
        return new File(directory, `${Crypto.randomUUID()}.tmp`);
      } catch { return null; }
    },
    openTemp: uri => new (fileSystem().File)(uri),
    async clearTempDirectory(activeUris) {
      try {
        const directory = drafts();
        if (!directory.exists) return;
        for (const entry of directory.list()) {
          // One undeletable file never stops the rest of the sweep.
          if (!activeUris.has(entry.uri)) removeQuietly(entry);
        }
      } catch { /* Orphans left by an abnormal exit are retried on the next launch. */ }
    },
  };
}

export function createAndroidAttachmentPicker(ports: PickerPorts = nativePorts()): AttachmentPicker {
  // Copies owned by live drafts; orphan cleanup never touches them.
  const owned = new Set<string>();

  const stage = async (source: PickedSource, kind: AttachmentKind): Promise<DraftAttachment> => {
    const name = displayName(source);
    const reported = declaredSize(source);
    const limit = kind === 'image' ? IMAGE_MAX : FILE_MAX;
    // A provider-reported size above the cap is rejected before a single byte is copied.
    if (reported > limit) return errorChip(kind, name, reported, source.type ?? '', 'FILE_TOO_LARGE');
    const target = ports.createTemp();
    if (!target) throw new AttachFailed('ATTACHMENT_READ_FAILED');
    const head = new Uint8Array(HEAD_BYTES);
    try {
      const size = await copyCapped(source, target.writableStream(), limit, head);
      const mediaType = kind === 'image' ? detectImageType(head) : null;
      if (kind === 'image' && !mediaType) throw new AttachFailed('FILE_TYPE_UNSUPPORTED');
      owned.add(target.uri);
      return {
        id: Crypto.randomUUID(), kind, name, size, mimeType: mediaType ?? declaredMime(name, source.type),
        uri: target.uri, ownedTemp: true, bytes: null, error: null,
      };
    } catch (error) {
      removeQuietly(target);
      throw error;
    }
  };

  const pick = async (kind: 'image' | 'file'): Promise<DraftAttachment[] | null> => {
    let picked: PickedSource[] | null = null;
    try {
      picked = await ports.pick({ mimeTypes: [kind === 'image' ? 'image/*' : '*/*'], multiple: true });
    } catch { throw new AttachFailed('ATTACHMENT_READ_FAILED'); }
    if (!picked?.length) return null;
    const items: DraftAttachment[] = [];
    for (const source of picked) {
      try {
        // File entry: a non-whitelisted, non-image document is rejected without leaving a copy.
        const resolved = kind === 'image' ? 'image' : await classifyFile(source);
        if (resolved === 'file' && !isAllowedFileName(displayName(source))) throw new AttachFailed('FILE_TYPE_UNSUPPORTED');
        items.push(await stage(source, resolved));
      } catch (error) {
        // One rejected document never discards the rest of the selection.
        const code = error instanceof AttachFailed ? error.code : 'ATTACHMENT_READ_FAILED';
        items.push(errorChip(kind, displayName(source), declaredSize(source), source.type ?? '', code));
      }
    }
    return items;
  };

  return {
    pickImage: () => pick('image'),
    pickFile: () => pick('file'),
    async readBytes(item, signal) {
      abortIf(signal);
      if (item.bytes) return new Uint8Array(item.bytes);
      if (!item.uri) throw new AttachFailed('ATTACHMENT_READ_FAILED');
      const bytes = await ports.openTemp(item.uri).arrayBuffer();
      // The owning view went away during the read: the result is dropped, never handed back.
      abortIf(signal);
      return new Uint8Array(bytes);
    },
    async release(item) {
      item.bytes = null;
      if (!item.ownedTemp || !item.uri) return;
      // A copy is removed exactly once; a repeated release of the same draft item is a no-op.
      if (!owned.delete(item.uri)) return;
      removeQuietly(ports.openTemp(item.uri));
    },
    cleanupOrphans: () => ports.clearTempDirectory(owned),
  };
}

/** Releases every temporary copy and byte reference of a draft list; failures are ignored. */
export async function releaseAttachments(picker: AttachmentPicker | null | undefined, items: readonly DraftAttachment[]): Promise<void> {
  if (!picker) return;
  await Promise.all(items.map(item => Promise.resolve(picker.release(item)).catch(() => undefined)));
}
