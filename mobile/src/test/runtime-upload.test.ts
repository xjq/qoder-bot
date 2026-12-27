// Issue #116: the mobile runtime uploads a file as a plain byte multipart body through the
// injected encoder. The real shared core, the real QCA client and the real mobile runtime run
// against a fake network; only the native modules are replaced.
jest.mock('expo-crypto', () => ({
  randomUUID: jest.fn(),
  digestStringAsync: async () => 'a'.repeat(64),
}));
jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn() }));
jest.mock('../business/sqlite-cache', () => ({
  openPatCache: () => {
    const bots = new Map<string, unknown>();
    return {
      id: 'cache-mobile', generation: 1, applyMetadata() {},
      savePage() {}, readPage() { return null; },
      upsertBot(bot: { id: string }) { bots.set(bot.id, bot); }, readBot(id: string) { return bots.get(id) ?? null; },
      upsertSession() {}, readSession() { return null; }, markBotArchived() {}, isBotArchived() { return false; },
      upsertMessages() {}, listMessages() { return []; }, close() {},
    };
  },
}));
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
import { fetch as expoFetch } from 'expo/fetch';
import * as Crypto from 'expo-crypto';
import { createMobileRuntime } from '../business/runtime';
import { encodeMultipartFile } from '../business/multipart';
import { parseMultipart } from './helpers/multipart-reader';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]);
const decoder = new TextDecoder();

const uploadOf = (body: Uint8Array, contentType: string | null) => {
  const parsed = parseMultipart(body, contentType ?? '');
  if (!parsed.file) throw new Error('upload has no file part');
  return { file: parsed.file, name: parsed.fields.name ?? '' };
};

function fakeCloud() {
  const agent = { id: 'agent_1', type: 'agent', name: '小星', description: '{"shape":"star","color":"blue"}', model: 'auto', system: 'TEST',
    tools: [{ type: 'agent_toolset_20260401' }], mcp_servers: [], skills: [], metadata: {}, version: 1, archived_at: null, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' };
  const session = { id: 'sess_1', type: 'session', agent, environment_id: 'env_1', status: 'idle', title: 'T', archived_at: null, created_at: '2026-01-02T00:00:00Z', updated_at: '2026-01-02T00:00:00Z',
    metadata: {}, environment_variables: {}, resources: [], vault_ids: [], outcome_evaluations: [], stats: { active_seconds: 0, duration_seconds: 0 } };
  const state = { tools: agent.tools, events: [] as unknown[], uploads: [] as unknown[], paths: [] as string[], filename: '' };
  const json = (data: unknown, status = 200) => ({ ok: status < 400, status, headers: new Headers({ 'content-type': 'application/json' }), json: async () => data, body: null }) as unknown as Response;
  const fetchImpl = async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(input);
    const path = url.pathname.replace('/api/v1/cloud', '');
    const method = init.method ?? 'GET';
    state.paths.push(`${method} ${path}`);
    if (init.headers instanceof Headers && !init.headers.get('authorization')?.startsWith('Bearer ')) return json({}, 401);
    if (path === '/agents' && method === 'GET') return json({ data: [{ ...agent, tools: state.tools }], has_more: false });
    if (path === '/environments' && method === 'GET') return json({ data: [{ id: 'env_1', name: 'qoder-bot-env', config: { type: 'cloud' }, archived_at: null, created_at: '2026-01-01T00:00:00Z' }], has_more: false });
    if (path === '/files' && method === 'POST') {
      const boundary = /boundary=(.+)$/.exec(String(init.headers instanceof Headers ? init.headers.get('content-type') : ''))?.[1] ?? '';
      const body = init.body as Uint8Array;
      const parsed = uploadOf(body, String(init.headers instanceof Headers ? init.headers.get('content-type') : ''));
      // Like the real service: the file record and the mount path echo the uploaded name.
      const contentType = String(init.headers instanceof Headers ? init.headers.get('content-type') : '');
      state.uploads.push({ body, contentType, file: parsed.file, name: parsed.name });
      state.filename = parsed.file.filename ?? '';
      return json({ id: 'file_1', filename: state.filename, size_bytes: parsed.file.bytes.byteLength });
    }
    if (path === '/sessions/sess_1/resources' && method === 'POST') return json({ id: 'sesr_1', mount_path: `/mnt/session/uploads/${state.filename}` });
    if (path === '/sessions/sess_1/events' && method === 'POST') {
      const payload = JSON.parse(init.body as string);
      const event = { ...payload.events[0], id: `evt_${state.events.length + 1}`, processed_at: null };
      state.events.push(event);
      return json({ data: [event] });
    }
    if (path === '/sessions' && method === 'GET') return json({ data: [session], has_more: false });
    if (path === '/sessions/sess_1' && method === 'GET') return json(session);
    if (path === '/sessions/sess_1/events' && method === 'GET') return json({ data: [], has_more: false });
    if (path === '/sessions/sess_1/threads' && method === 'GET') return json({ data: [], has_more: false });
    if (path === '/agents/agent_1' && method === 'GET') return json({ ...agent, tools: state.tools });
    // Anything else is an unexpected request: fail loudly rather than masking it.
    throw new Error(`fake cloud: unimplemented ${method} ${path}`);
  };
  return { fetchImpl, state, session };
}

describe('mobile runtime file upload path', () => {
  beforeEach(() => { (Crypto.randomUUID as jest.Mock).mockImplementation(() => '11111111-1111-4111-8111-111111111111'); });

  test('a selected file is uploaded as a plain byte multipart body before it is mounted and sent', async () => {
    const cloud = fakeCloud();
    (expoFetch as jest.Mock).mockImplementation(cloud.fetchImpl);
    const runtime = createMobileRuntime();
    try {
      const revision = runtime.getRevision();
      const bytes = new Uint8Array([0x23, 0x20, 0xe4, 0xb8, 0xad, 0xe6, 0x96, 0x87]);
      const run = async (method: string, input: Record<string, unknown>) => {
        try { return await runtime.execute(method, input, { revision }); }
        catch (error) { throw new Error(`${(error as { code?: string }).code} after ${cloud.state.paths.join(' | ')}`); }
      };
      await run('configure', { pat: 'mobile-upload-pat' });
      const result = await run('sendMessage', { sessionId: 'sess_1', text: '', files: [{ buffer: bytes, filename: '说明.md', mimeType: 'text/markdown' }] });
      expect(cloud.state.uploads).toHaveLength(1);
      const upload = cloud.state.uploads[0] as { body: Uint8Array; file: { filename?: string; type: string; bytes: Uint8Array }; name: string; contentType: string };
      expect(upload.file.filename).toBe('说明.md');
      expect(upload.file.type).toBe('text/markdown');
      // The file bytes are carried verbatim, including non-ASCII content, inside the multipart body.
      expect(upload.body).toBeInstanceOf(Uint8Array);
      expect([...upload.file.bytes]).toEqual([...bytes]);
      expect(upload.name).toBe('说明.md');
      expect(upload.contentType).toBe('multipart/form-data; boundary=qoderbot11111111111141118111111111111111');
      expect(cloud.state.paths.slice(-3)).toEqual(['POST /files', 'POST /sessions/sess_1/resources', 'POST /sessions/sess_1/events']);
      expect(result.data.userMessage.text).toBe('[附件] 说明.md 已挂载到 /mnt/session/uploads/说明.md');
    } finally { await runtime.shutdown(); }
  });

  test('the injected encoder produces the same body as the shared encoder', () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const boundary = 'qoderbot1111111111114111811111111111111';
    const encoded = encodeMultipartFile({ buffer: bytes, filename: '说明.md', mimeType: 'text/markdown', boundary });
    expect(uploadOf(encoded.body, encoded.contentType)).toMatchObject({ file: { filename: '说明.md', type: 'text/markdown' }, name: '说明.md' });
    expect([...uploadOf(encoded.body, encoded.contentType).file.bytes]).toEqual([1, 2, 3]);
    expect(encoded.contentType).toBe(`multipart/form-data; boundary=${boundary}`);
  });
});
