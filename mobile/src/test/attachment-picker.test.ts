// Attachment staging rules against fake native ports: no device, no picker UI, no network.
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));

import * as Crypto from 'expo-crypto';
import {
  AttachFailed, createAndroidAttachmentPicker, declaredMime, formatBytes, releaseAttachments,
  type AttachmentPicker, type PickedSource, type PickerPorts,
} from '../business/attachment-picker';
import { IMAGE_MAX, FILE_MAX } from '../../../server/attachments.mjs';
import type { DraftAttachment } from '../business/types';

const randomUUID = Crypto.randomUUID as jest.Mock;
const ascii = (text: string) => [...new TextEncoder().encode(text)];
const PNG = new Uint8Array([0x89, ...ascii('PNG\r\n\x1a\n'), ...ascii('IHDR'), 1, 2, 3, 4]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, ...ascii('JFIF'), 0, 1]);
const GIF = new Uint8Array([...ascii('GIF89a'), 1, 2]);
const WEBP = new Uint8Array([...ascii('RIFF'), 0x24, 0, 0, 0, ...ascii('WEBP'), 86, 80, 56]);
const DIRECTORY = 'file:///cache/qoderbot-draft-attachments';

interface TestSource extends PickedSource { pulls: number; cancelled?: boolean }

function source(name: string, bytes: Uint8Array, options: { type?: string | null; size?: number | null; chunk?: number; infinite?: boolean } = {}): TestSource {
  const chunk = options.chunk ?? 3;
  let pulls = 0;
  const picked: TestSource = {
    name, type: options.type ?? null, size: options.size === undefined ? bytes.byteLength : options.size, uri: `content://provider/${encodeURIComponent(name)}`,
    stream: () => {
      let at = 0;
      return new ReadableStream<Uint8Array>({
        pull(controller) {
          pulls += 1;
          if (options.infinite) { controller.enqueue(bytes.subarray(0, Math.min(chunk, bytes.byteLength))); return; }
          if (at >= bytes.byteLength) { controller.close(); return; }
          controller.enqueue(bytes.subarray(at, Math.min(at + chunk, bytes.byteLength)));
          at += chunk;
        },
        cancel() { picked.cancelled = true; },
      });
    },
    get pulls() { return pulls; },
  };
  return picked;
}

function fakePorts() {
  const store = new Map<string, Uint8Array>();
  const state = { picked: null as PickedSource[] | null | Error, pickOptions: [] as unknown[], created: [] as string[], deleted: [] as string[], brokenCreate: false };
  const ports: PickerPorts = {
    async pick(options) {
      state.pickOptions.push(options);
      if (state.picked instanceof Error) throw state.picked;
      return state.picked;
    },
    createTemp() {
      if (state.brokenCreate) return null;
      const uri = `${DIRECTORY}/${Crypto.randomUUID()}.tmp`;
      state.created.push(uri);
      const parts: Uint8Array[] = [];
      return {
        uri,
        writableStream: () => new WritableStream<Uint8Array>({
          write: chunk => { parts.push(new Uint8Array(chunk)); },
          close: () => {
            const out = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
            let at = 0;
            for (const part of parts) { out.set(part, at); at += part.byteLength; }
            store.set(uri, out);
          },
          abort: () => { parts.length = 0; },
        }),
        delete: () => { state.deleted.push(uri); store.delete(uri); },
      };
    },
    openTemp(uri) {
      return {
        arrayBuffer: async () => new Uint8Array(store.get(uri) ?? new Uint8Array(0)).buffer as ArrayBuffer,
        delete: () => { state.deleted.push(uri); store.delete(uri); },
      };
    },
    async clearTempDirectory(active) {
      for (const uri of [...store.keys()]) if (!active.has(uri)) { state.deleted.push(uri); store.delete(uri); }
    },
  };
  return { ports, state, store };
}

const owned = (overrides: Partial<DraftAttachment> = {}): DraftAttachment => ({
  id: 'att-1', kind: 'file', name: 'note.md', size: 4, mimeType: 'text/markdown', uri: `${DIRECTORY}/keep.tmp`, ownedTemp: true, bytes: null, error: null, ...overrides,
});

beforeEach(() => {
  let counter = 0;
  randomUUID.mockImplementation(() => `uuid-${++counter}`);
});

describe('Android attachment picker: image entry', () => {
  test('stages a verified copy with a random cache name and the real type and size', async () => {
    const { ports, state, store } = fakePorts();
    state.picked = [source('照片 一.png', PNG, { type: 'image/png' })];
    const picker = createAndroidAttachmentPicker(ports);
    const items = await picker.pickImage();
    expect(state.pickOptions).toEqual([{ mimeTypes: ['image/*'], multiple: true }]);
    expect(items).toHaveLength(1);
    const item = items?.[0] as DraftAttachment;
    expect(item).toMatchObject({ kind: 'image', name: '照片 一.png', size: PNG.byteLength, mimeType: 'image/png', ownedTemp: true, error: null, bytes: null });
    // The picked name never becomes a local path.
    expect(item.uri as string).toBe(`${DIRECTORY}/uuid-1.tmp`);
    expect(store.has(item.uri as string)).toBe(true);
    expect(await picker.readBytes(item)).toEqual(PNG);
    expect(state.deleted).toEqual([]);
  });

  test('PNG, JPEG, GIF and WebP magic numbers are accepted regardless of the declared type', async () => {
    for (const [bytes, mediaType] of [[PNG, 'image/png'], [JPEG, 'image/jpeg'], [GIF, 'image/gif'], [WEBP, 'image/webp']] as const) {
      const { ports, state } = fakePorts();
      state.picked = [source(`x.${mediaType.slice(6)}`, bytes, { type: 'application/octet-stream', chunk: 1 })];
      const items = await createAndroidAttachmentPicker(ports).pickImage();
      expect(items?.[0]).toMatchObject({ kind: 'image', mimeType: mediaType, error: null });
    }
  });

  test('a canceled system picker returns null and changes nothing', async () => {
    const { ports, state } = fakePorts();
    state.picked = [];
    const picker = createAndroidAttachmentPicker(ports);
    expect(await picker.pickImage()).toBeNull();
    expect(await picker.pickFile()).toBeNull();
    expect(state.created).toEqual([]);
    state.picked = null;
    expect(await picker.pickImage()).toBeNull();
  });

  test('a picker failure surfaces as a sanitized read failure', async () => {
    const { ports, state } = fakePorts();
    state.picked = new Error('content://private/document details');
    await expect(createAndroidAttachmentPicker(ports).pickImage()).rejects.toBeInstanceOf(AttachFailed);
    await expect(createAndroidAttachmentPicker(ports).pickFile()).rejects.toMatchObject({ code: 'ATTACHMENT_READ_FAILED', message: 'ATTACHMENT_READ_FAILED' });
  });

  test('a provider-reported size above the image limit is rejected before any byte is copied', async () => {
    const { ports, state } = fakePorts();
    const file = source('big.png', PNG, { type: 'image/png', size: IMAGE_MAX + 1 });
    state.picked = [file];
    const items = await createAndroidAttachmentPicker(ports).pickImage();
    expect(items?.[0]).toMatchObject({ kind: 'image', name: 'big.png', size: IMAGE_MAX + 1, error: 'FILE_TOO_LARGE', uri: null, ownedTemp: false });
    expect(state.created).toEqual([]);
    expect(file.pulls).toBe(0);
  });

  test('an undersized size report is caught while copying: the copy stops, is removed and nothing is kept', async () => {
    const { ports, state, store } = fakePorts();
    const file = source('huge.png', new Uint8Array(IMAGE_MAX + 100).fill(0x89), { type: 'image/png', size: 10, chunk: 256 * 1024, infinite: true });
    state.picked = [file];
    const items = await createAndroidAttachmentPicker(ports).pickImage();
    expect(items?.[0]).toMatchObject({ error: 'FILE_TOO_LARGE', uri: null, ownedTemp: false });
    // Far fewer than the whole file was pulled before the cap tripped.
    expect(file.pulls).toBeLessThan(64);
    expect(state.created).toHaveLength(1);
    expect(state.deleted).toEqual(state.created);
    expect(store.size).toBe(0);
  });

  test('forged or non-whitelisted image bytes are rejected and the partial copy is removed', async () => {
    for (const [name, bytes] of [['evil.png', ascii('MZ exe bytes')], ['icon.svg', ascii('<svg xmlns="http://www.w3.org/2000/svg">')], ['photo.heic', ascii('ftypheic')], ['short', [0x89, 0x50]]] as const) {
      const { ports, state, store } = fakePorts();
      state.picked = [source(name, new Uint8Array(bytes), { type: 'image/png' })];
      const items = await createAndroidAttachmentPicker(ports).pickImage();
      expect(items?.[0]).toMatchObject({ name, error: 'FILE_TYPE_UNSUPPORTED', uri: null, ownedTemp: false, kind: 'image' });
      expect(state.deleted).toEqual(state.created);
      expect(store.size).toBe(0);
    }
  });
});

describe('Android attachment picker: file entry', () => {
  test('an allowed document keeps its name and a declared MIME, including zero-byte and Chinese names', async () => {
    const { ports, state, store } = fakePorts();
    state.picked = [source('说明.md', new Uint8Array(ascii('# 标记')), { type: 'text/markdown' }), source('空.txt', new Uint8Array(0), { type: '' }), source('Makefile', new Uint8Array(ascii('all:')), {})];
    const items = await createAndroidAttachmentPicker(ports).pickFile();
    expect(state.pickOptions).toEqual([{ mimeTypes: ['*/*'], multiple: true }]);
    expect(items).toHaveLength(3);
    expect(items?.[0]).toMatchObject({ kind: 'file', name: '说明.md', mimeType: 'text/markdown', size: 8, error: null, ownedTemp: true });
    expect(items?.[1]).toMatchObject({ kind: 'file', name: '空.txt', mimeType: 'text/plain', size: 0, error: null });
    expect(items?.[2]).toMatchObject({ kind: 'file', name: 'Makefile', mimeType: 'application/octet-stream', error: null });
    expect(new TextDecoder().decode(await createAndroidAttachmentPicker(ports).readBytes(items?.[0] as DraftAttachment))).toBe('# 标记');
    expect(store.size).toBe(3);
  });

  test('a disallowed extension is rejected without leaving a copy', async () => {
    for (const name of ['tool.exe', 'evil.sh.exe', '脚本.apk']) {
      const { ports, state } = fakePorts();
      const file = source(name, new Uint8Array(ascii('MZ not an image at all')), { type: 'application/octet-stream' });
      state.picked = [file];
      const items = await createAndroidAttachmentPicker(ports).pickFile();
      expect(items?.[0]).toMatchObject({ kind: 'file', name, error: 'FILE_TYPE_UNSUPPORTED', uri: null });
      // Only the leading bytes are inspected to rule out an unnamed image; no copy is made.
      expect(state.created).toEqual([]);
      expect(file.pulls).toBeLessThanOrEqual(5);
      expect(file.cancelled).toBe(true);
    }
  });

  test('a document over the file limit is rejected before copying', async () => {
    const { ports, state } = fakePorts();
    const file = source('big.pdf', new Uint8Array(16), { type: 'application/pdf', size: FILE_MAX + 1 });
    state.picked = [file];
    const items = await createAndroidAttachmentPicker(ports).pickFile();
    expect(items?.[0]).toMatchObject({ kind: 'file', error: 'FILE_TOO_LARGE', size: FILE_MAX + 1 });
    expect(state.created).toEqual([]);
  });

  test('an image chosen through the file entry is inlined as an image, .svg always stays a document', async () => {
    const { ports, state } = fakePorts();
    state.picked = [
      source('相机.JPG', JPEG, { type: 'image/jpeg' }),
      source('scan', PNG, { type: 'application/octet-stream' }),
      source('logo.svg', new Uint8Array(ascii('<svg')), { type: 'image/svg+xml' }),
      source('data.bin', new Uint8Array([1, 2, 3]), { type: 'application/octet-stream' }),
    ];
    const items = await createAndroidAttachmentPicker(ports).pickFile();
    expect(items?.map(item => [item.kind, item.mimeType, item.error])).toEqual([
      ['image', 'image/jpeg', null], ['image', 'image/png', null], ['file', 'image/svg+xml', null], ['file', 'application/octet-stream', 'FILE_TYPE_UNSUPPORTED'],
    ]);
    expect(items?.[3]).toMatchObject({ uri: null });
    expect(state.created).toHaveLength(3);
  });

  test('one rejected document does not discard the rest of the selection', async () => {
    const { ports, state } = fakePorts();
    state.picked = [source('a.md', new Uint8Array(ascii('ok')), { type: 'text/markdown' }), source('b.exe', new Uint8Array(ascii('MZ')), { type: 'application/octet-stream' }), source('c.md', new Uint8Array(ascii('ok')), { type: 'text/markdown' })];
    const items = await createAndroidAttachmentPicker(ports).pickFile();
    expect(items?.map(item => item.error)).toEqual([null, 'FILE_TYPE_UNSUPPORTED', null]);
  });

  test('a cache directory that cannot be created is a read failure, not a crash', async () => {
    const { ports, state } = fakePorts();
    state.brokenCreate = true;
    state.picked = [source('a.md', new Uint8Array(ascii('ok')), { type: 'text/markdown' })];
    const items = await createAndroidAttachmentPicker(ports).pickFile();
    expect(items?.[0]).toMatchObject({ error: 'ATTACHMENT_READ_FAILED', uri: null });
  });
});

describe('Android attachment picker: ownership and cleanup', () => {
  test('readBytes returns the staged copy and honors an abort before and after the read', async () => {
    const { ports, state } = fakePorts();
    state.picked = [source('a.md', new Uint8Array(ascii('body')), { type: 'text/markdown' })];
    const picker = createAndroidAttachmentPicker(ports);
    const item = (await picker.pickFile())?.[0] as DraftAttachment;
    const controller = new AbortController();
    expect(new TextDecoder().decode(await picker.readBytes(item, controller.signal))).toBe('body');
    controller.abort();
    await expect(picker.readBytes(item, controller.signal)).rejects.toBeInstanceOf(AttachFailed);
    // Aborted while the copy is being read: the finished read is discarded, never handed back.
    const during = new AbortController();
    const read = ports.openTemp(item.uri as string);
    ports.openTemp = () => ({ ...read, arrayBuffer: async () => { await Promise.resolve(); during.abort(); return read.arrayBuffer(); } });
    await expect(picker.readBytes(item, during.signal)).rejects.toBeInstanceOf(AttachFailed);
    // A test-provided byte reference is returned as a copy.
    expect(await picker.readBytes({ ...item, bytes: new Uint8Array([7]) })).toEqual(new Uint8Array([7]));
    await expect(picker.readBytes({ ...item, uri: null, bytes: null })).rejects.toBeInstanceOf(AttachFailed);
  });

  test('release deletes only owned copies, once, and drops byte references', async () => {
    const { ports, state, store } = fakePorts();
    state.picked = [source('a.md', new Uint8Array(ascii('x')), { type: 'text/markdown' })];
    const picker = createAndroidAttachmentPicker(ports);
    const item = (await picker.pickFile())?.[0] as DraftAttachment;
    const error = owned({ id: 'e', uri: null, ownedTemp: false, error: 'FILE_TOO_LARGE', bytes: new Uint8Array([1]) });
    await picker.release(error);
    await picker.release({ ...owned({ id: 'ext' }), uri: 'content://provider/original', ownedTemp: false });
    expect(state.deleted).toEqual([]);
    await picker.release({ ...item, bytes: new Uint8Array([1]) });
    await picker.release(item);
    expect(state.deleted).toEqual([item.uri]);
    expect(store.size).toBe(0);
  });

  test('releaseAttachments ignores failures and a missing picker', async () => {
    const failing = { release: jest.fn().mockRejectedValue(new Error('io')) } as unknown as AttachmentPicker;
    await expect(releaseAttachments(failing, [owned()])).resolves.toBeUndefined();
    await expect(releaseAttachments(null, [owned()])).resolves.toBeUndefined();
  });

  test('orphan cleanup removes earlier leftovers but never a copy owned by a live draft', async () => {
    const { ports, state, store } = fakePorts();
    const first = createAndroidAttachmentPicker(ports);
    state.picked = [source('keep.md', new Uint8Array(ascii('k')), { type: 'text/markdown' })];
    const kept = (await first.pickFile())?.[0] as DraftAttachment;
    store.set(`${DIRECTORY}/orphan-1.tmp`, new Uint8Array([1]));
    store.set(`${DIRECTORY}/orphan-2.tmp`, new Uint8Array([2]));
    // A new launch (fresh owner) sees the live copy as owned only through the same picker instance.
    await first.cleanupOrphans();
    expect([...store.keys()]).toEqual([kept.uri]);
    store.set(`${DIRECTORY}/orphan-3.tmp`, new Uint8Array([3]));
    await first.cleanupOrphans();
    expect([...store.keys()]).toEqual([kept.uri]);
    expect(state.deleted.filter(uri => uri.startsWith(`${DIRECTORY}/orphan`)).sort()).toEqual([`${DIRECTORY}/orphan-1.tmp`, `${DIRECTORY}/orphan-2.tmp`, `${DIRECTORY}/orphan-3.tmp`]);
  });
});

describe('attachment helpers', () => {
  test('formatBytes stays readable across units', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1023)).toBe('1023 B');
    expect(formatBytes(1536)).toBe('2 KB');
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB');
    expect(formatBytes(7.5 * 1024 * 1024)).toBe('7.5 MB');
  });

  test('declaredMime prefers the provider, then the extension, then a generic type', () => {
    expect(declaredMime('a.bin', 'application/x-thing')).toBe('application/x-thing');
    expect(declaredMime('说明.MD', 'application/octet-stream')).toBe('text/markdown');
    expect(declaredMime('Dockerfile', null)).toBe('application/octet-stream');
    expect(declaredMime('archive.pdf', '')).toBe('application/pdf');
    expect(declaredMime('weird.xyz', undefined)).toBe('application/octet-stream');
  });
});
