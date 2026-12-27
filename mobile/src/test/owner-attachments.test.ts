// Issue #116: the owner passes image/file parts and the owning view's abort signal to the
// shared core, while the original text-only and mentions call shapes stay byte-for-byte the same.
jest.mock('expo-crypto', () => ({ randomUUID: () => '11111111-1111-4111-8111-111111111111' }));

import { BusinessOwner } from '../business/owner';

const config = (revision: string) => ({ configured: true, revision, sync: { status: 'ok', lastSyncedAt: null } });
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const sent = { data: { userMessage: { id: 'evt_1', sessionId: 'sess_1', role: 'user' as const, text: '', images: [], createdAt: null, speaker: null } }, revision: 'r1' };

async function setup() {
  const execute = jest.fn().mockResolvedValueOnce({ data: config('r1'), revision: 'r1' }).mockResolvedValue(sent);
  const owner = new BusinessOwner({ execute, subscribe: jest.fn(), shutdown: jest.fn() } as never);
  await owner.init();
  return { owner, execute };
}

describe('mobile owner sendMessage with attachments', () => {
  test('the existing two and three argument forms are unchanged', async () => {
    const { owner, execute } = await setup();
    await owner.sendMessage('sess_1', '你好');
    expect(execute).toHaveBeenLastCalledWith('sendMessage', { sessionId: 'sess_1', text: '你好' }, { revision: 'r1' });
    await owner.sendMessage('sess_1', '你好', []);
    expect(execute).toHaveBeenLastCalledWith('sendMessage', { sessionId: 'sess_1', text: '你好' }, { revision: 'r1' });
    await owner.sendMessage('sess_1', '你好', ['agent_a', 'agent_b']);
    expect(execute).toHaveBeenLastCalledWith('sendMessage', { sessionId: 'sess_1', text: '你好', mentions: ['agent_a', 'agent_b'] }, { revision: 'r1' });
  });

  test('options carry images, files, mentions and the abort signal; empty lists are omitted', async () => {
    const { owner, execute } = await setup();
    const controller = new AbortController();
    await owner.sendMessage('sess_1', '看看', {
      mentions: ['agent_a'], images: [{ buffer: PNG, filename: '截图.png' }],
      files: [{ buffer: new Uint8Array([0x23, 0x20]), filename: '说明.md', mimeType: 'text/markdown' }], signal: controller.signal,
    });
    expect(execute).toHaveBeenLastCalledWith('sendMessage', {
      sessionId: 'sess_1', text: '看看', mentions: ['agent_a'],
      images: [{ buffer: PNG, filename: '截图.png' }],
      files: [{ buffer: new Uint8Array([0x23, 0x20]), filename: '说明.md', mimeType: 'text/markdown' }],
    }, { revision: 'r1', signal: controller.signal });

    await owner.sendMessage('sess_1', '', { images: [], files: [], mentions: [] });
    expect(execute).toHaveBeenLastCalledWith('sendMessage', { sessionId: 'sess_1', text: '' }, { revision: 'r1' });
  });

  test('a send without a signal keeps the original execute options', async () => {
    const { owner, execute } = await setup();
    await owner.sendMessage('sess_1', '', { images: [{ buffer: PNG, filename: 'a.png' }] });
    expect(execute).toHaveBeenLastCalledWith('sendMessage', { sessionId: 'sess_1', text: '', images: [{ buffer: PNG, filename: 'a.png' }] }, { revision: 'r1' });
  });
});
