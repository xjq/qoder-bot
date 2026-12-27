// Issue #116: attachment state, pure-attachment sending and view isolation in the chat session hook.
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { BusinessOwner } from '../business/owner';
import type { AttachmentPicker } from '../business/attachment-picker';
import type { DraftAttachment, HistoryPage, Message, Session, StreamFrame } from '../business/types';
import { useChatSession } from '../chat/useChatSession';

const session: Session = { id: 'session-1', botId: 'bot-1', environmentId: 'env-1', status: 'idle', archived: false, createdAt: '2026-12-01T00:00:00.000Z' };
const other: Session = { ...session, id: 'session-2' };
const historyFor = (target: Session): HistoryPage => ({
  items: [{ id: 'm0', sessionId: target.id, role: 'user', text: '早', images: [], createdAt: null, speaker: null }],
  nextPage: null, latestEventId: 'e0', session: target, cache: { source: 'cloud', syncedAt: null, stale: false },
});
const timeline = { items: [], nextPage: null, cache: { source: 'cache', syncedAt: null, stale: false } };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const userMessage = (id: string, text: string, images: Message['images'] = []): Message =>
  ({ id, sessionId: session.id, role: 'user', text, images, createdAt: null, speaker: null });
const image = (id = 'img-1'): DraftAttachment => ({ id, kind: 'image', name: '截图.png', size: 8, mimeType: 'image/png', uri: 'file:///cache/a.tmp', ownedTemp: true, bytes: null, error: null });
const file = (id = 'file-1'): DraftAttachment => ({ id, kind: 'file', name: '说明.md', size: 2, mimeType: 'text/markdown', uri: 'file:///cache/b.tmp', ownedTemp: true, bytes: null, error: null });

function fakeOwner() {
  let emit: ((frame: StreamFrame) => void) | null = null;
  let finish: (() => void) | null = null;
  const owner = {
    getHistory: jest.fn(async (id: string) => ({ data: historyFor(id === session.id ? session : other), revision: 'r1' })),
    getTimeline: jest.fn().mockResolvedValue({ data: timeline, revision: 'r1' }),
    getSession: jest.fn().mockResolvedValue({ data: { session }, revision: 'r1' }),
    subscribeSession: jest.fn((_id: string, _cursor: string | null, handlers: { onEvent: (frame: StreamFrame) => void }) => {
      emit = handlers.onEvent;
      return new Promise<void>(resolve => { finish = resolve; });
    }),
    sendMessage: jest.fn().mockResolvedValue({ data: { userMessage: userMessage('u1', '') }, revision: 'r1' }),
    cancelSession: jest.fn(),
    abortSubscription: jest.fn(() => { finish?.(); finish = null; }),
  };
  return { owner: owner as unknown as BusinessOwner & typeof owner, get emit() { return emit; } };
}

function fakePicker() {
  const picker = {
    pickImage: jest.fn<Promise<DraftAttachment[] | null>, []>().mockResolvedValue(null),
    pickFile: jest.fn<Promise<DraftAttachment[] | null>, []>().mockResolvedValue(null),
    readBytes: jest.fn<Promise<Uint8Array>, [item: DraftAttachment, signal?: AbortSignal]>().mockImplementation(async () => PNG),
    release: jest.fn<Promise<void>, [item: DraftAttachment]>().mockResolvedValue(undefined),
    cleanupOrphans: jest.fn<Promise<void>, []>().mockResolvedValue(undefined),
  };
  return picker;
}

async function ready(fake: ReturnType<typeof fakeOwner>, picker: AttachmentPicker, target: Session = session, onRotated?: (id: string) => void) {
  const rendered = renderHook(({ current }: { current: Session }) => useChatSession(fake.owner, current, 'r1', false, () => undefined, onRotated, picker),
    { initialProps: { current: target } });
  await waitFor(() => expect(fake.owner.subscribeSession).toHaveBeenCalled());
  await act(async () => { fake.emit?.({ event: { type: 'ready', sessionId: target.id }, frameId: null }); });
  await waitFor(() => expect(rendered.result.current.state.connection).toBe('ready'));
  return rendered;
}

describe('useChatSession attachments', () => {
  test('picking appends chips; canceling the system picker changes nothing', async () => {
    const fake = fakeOwner();
    const picker = fakePicker();
    const { result } = await ready(fake, picker);
    await act(async () => { await result.current.pickImage(); });
    expect(picker.pickImage).toHaveBeenCalledTimes(1);
    expect(result.current.state.attachments).toEqual([]);
    expect(result.current.state.attachError).toBeNull();
    expect(result.current.state.picking).toBe(false);
    picker.pickImage.mockResolvedValueOnce([image()]);
    await act(async () => { await result.current.pickImage(); });
    expect(result.current.state.attachments.map(item => item.id)).toEqual(['img-1']);
    picker.pickFile.mockResolvedValueOnce([file()]);
    await act(async () => { await result.current.pickFile(); });
    expect(result.current.state.attachments.map(item => item.id)).toEqual(['img-1', 'file-1']);
  });

  test('a failed picker call shows a sanitized notice and keeps the existing draft', async () => {
    const fake = fakeOwner();
    const picker = fakePicker();
    const { result } = await ready(fake, picker);
    act(() => result.current.setDraft('草稿'));
    picker.pickImage.mockRejectedValueOnce(new Error('content://private/document'));
    await act(async () => { await result.current.pickImage(); });
    expect(result.current.state.attachError).toBe('无法读取所选附件');
    expect(result.current.state.draft).toBe('草稿');
    expect(result.current.state.picking).toBe(false);
  });

  test('a text-only send keeps the original two argument owner call', async () => {
    const fake = fakeOwner();
    const { result } = await ready(fake, fakePicker());
    act(() => result.current.setDraft('只有文字'));
    await act(async () => { await result.current.send(); });
    expect(fake.owner.sendMessage).toHaveBeenCalledTimes(1);
    expect(fake.owner.sendMessage).toHaveBeenCalledWith(session.id, '只有文字');
  });

  test('an image and a file travel with the message and their temporary copies are released', async () => {
    const fake = fakeOwner();
    const picker = fakePicker();
    const { result } = await ready(fake, picker);
    picker.pickImage.mockResolvedValueOnce([image(), image('img-2')]);
    picker.pickFile.mockResolvedValueOnce([file()]);
    await act(async () => { await result.current.pickImage(); await result.current.pickFile(); });
    act(() => result.current.setDraft('看看'));
    await act(async () => { await result.current.send(); });
    expect(fake.owner.sendMessage).toHaveBeenCalledTimes(1);
    const [id, text, options] = fake.owner.sendMessage.mock.calls[0] as unknown as [string, string, { mentions?: string[]; images: unknown[]; files: unknown[]; signal: AbortSignal }];
    expect(id).toBe(session.id);
    expect(text).toBe('看看');
    expect(options.images).toEqual([{ buffer: PNG, filename: '截图.png' }, { buffer: PNG, filename: '截图.png' }]);
    expect(options.files).toEqual([{ buffer: PNG, filename: '说明.md', mimeType: 'text/markdown' }]);
    expect(options.signal.aborted).toBe(false);
    expect(picker.readBytes).toHaveBeenCalledTimes(3);
    expect(result.current.state.attachments).toEqual([]);
    expect(result.current.state.draft).toBe('');
    expect(result.current.state.messages.some(item => item.id === 'u1')).toBe(true);
    expect([...picker.release.mock.calls.map(call => call[0].id)].sort()).toEqual(['file-1', 'img-1', 'img-2']);
  });

  test('attachments may be sent alone, with group mentions, and an image without a file tool set still sends', async () => {
    const fake = fakeOwner();
    const picker = fakePicker();
    const { result } = await ready(fake, picker);
    picker.pickImage.mockResolvedValueOnce([image()]);
    await act(async () => { await result.current.pickImage(); });
    await act(async () => { await result.current.send(['agent_a', 'agent_a']); });
    expect(fake.owner.sendMessage).toHaveBeenCalledWith(session.id, '', {
      mentions: ['agent_a'], images: [{ buffer: PNG, filename: '截图.png' }], signal: expect.any(AbortSignal),
    });
    expect(result.current.state.attachments).toEqual([]);
  });

  test('a rejected attachment or an over-limit draft is never sent and the draft is kept', async () => {
    const fake = fakeOwner();
    const picker = fakePicker();
    const { result } = await ready(fake, picker);
    const broken: DraftAttachment = { ...file('bad'), uri: null, ownedTemp: false, error: 'FILE_TYPE_UNSUPPORTED' };
    picker.pickFile.mockResolvedValueOnce([broken, ...Array.from({ length: 6 }, (_, index) => file(`f${index}`))]);
    await act(async () => { await result.current.pickFile(); });
    await act(async () => { await result.current.send(); });
    expect(fake.owner.sendMessage).not.toHaveBeenCalled();
    expect(picker.readBytes).not.toHaveBeenCalled();
    expect(result.current.state.attachments).toHaveLength(7);
    picker.pickFile.mockResolvedValueOnce([]);
    // Removing the rejected item still leaves the draft over the file count: still never sent.
    await act(async () => { await result.current.removeAttachment('bad'); });
    expect(picker.release).toHaveBeenCalledWith(broken);
    await act(async () => { await result.current.send(); });
    expect(fake.owner.sendMessage).not.toHaveBeenCalled();
    expect(result.current.state.attachments).toHaveLength(6);
  });

  test('a definite rejection keeps the draft and attachments and unlocks sending', async () => {
    const fake = fakeOwner();
    const picker = fakePicker();
    const { result } = await ready(fake, picker);
    picker.pickFile.mockResolvedValueOnce([file()]);
    await act(async () => { await result.current.pickFile(); });
    act(() => result.current.setDraft('读一下'));
    fake.owner.sendMessage.mockRejectedValueOnce(Object.assign(new Error('tools'), { code: 'FILE_TOOLS_UNAVAILABLE' }));
    await act(async () => { await result.current.send(); });
    expect(result.current.state.error?.code).toBe('FILE_TOOLS_UNAVAILABLE');
    expect(result.current.state.submitting).toBe(false);
    expect(result.current.state.turnPending).toBe(false);
    expect(result.current.state.draft).toBe('读一下');
    expect(result.current.state.attachments.map(item => item.id)).toEqual(['file-1']);
    expect(picker.release).not.toHaveBeenCalled();
  });

  test('an unknown send outcome keeps the draft and attachments, locks sending and is never retried', async () => {
    const fake = fakeOwner();
    const picker = fakePicker();
    const { result } = await ready(fake, picker);
    picker.pickImage.mockResolvedValueOnce([image()]);
    await act(async () => { await result.current.pickImage(); });
    fake.owner.sendMessage.mockRejectedValueOnce(Object.assign(new Error('lost'), { code: 'SEND_OUTCOME_UNKNOWN' }));
    await act(async () => { await result.current.send(); });
    await act(async () => { await result.current.send(); });
    expect(fake.owner.sendMessage).toHaveBeenCalledTimes(1);
    expect(result.current.state.turnPending).toBe(true);
    expect(result.current.state.attachments.map(item => item.id)).toEqual(['img-1']);
    expect(picker.release).not.toHaveBeenCalled();
  });

  test('removing an attachment releases only its copy', async () => {
    const fake = fakeOwner();
    const picker = fakePicker();
    const { result } = await ready(fake, picker);
    picker.pickImage.mockResolvedValueOnce([image('a'), image('b')]);
    await act(async () => { await result.current.pickImage(); });
    await act(async () => { await result.current.removeAttachment('a'); });
    expect(result.current.state.attachments.map(item => item.id)).toEqual(['b']);
    expect(picker.release).toHaveBeenCalledTimes(1);
    expect(picker.release.mock.calls[0][0].id).toBe('a');
  });

  test('switching sessions during the read or upload aborts the send, drops the result and releases the copies', async () => {
    const fake = fakeOwner();
    const picker = fakePicker();
    const { result, rerender } = await ready(fake, picker);
    picker.pickImage.mockResolvedValueOnce([image()]);
    await act(async () => { await result.current.pickImage(); });
    let signal: AbortSignal | undefined;
    let finishRead: ((bytes: Uint8Array) => void) | null = null;
    picker.readBytes.mockImplementationOnce((item, abortSignal) => {
      signal = abortSignal;
      return new Promise<Uint8Array>(resolve => { finishRead = resolve; });
    });
    let sending: Promise<void> | null = null;
    act(() => { sending = result.current.send(); });
    await waitFor(() => expect(picker.readBytes).toHaveBeenCalled());
    expect(result.current.state.submitting).toBe(true);
    rerender({ current: other });
    await waitFor(() => expect(signal?.aborted).toBe(true));
    await act(async () => { finishRead?.(PNG); await sending; });
    // The late read result is discarded: nothing is sent to either session.
    expect(fake.owner.sendMessage).not.toHaveBeenCalled();
    expect(result.current.state.attachments).toEqual([]);
    expect(result.current.state.submitting).toBe(false);
    expect(picker.release).toHaveBeenCalledTimes(1);
    expect(picker.release.mock.calls[0][0].id).toBe('img-1');
  });

  test('a pick that resolves after the view switched is released and never lands in the new view', async () => {
    const fake = fakeOwner();
    const picker = fakePicker();
    const { result, rerender } = await ready(fake, picker);
    let finishPick: ((items: DraftAttachment[]) => void) | null = null;
    picker.pickImage.mockImplementationOnce(() => new Promise<DraftAttachment[] | null>(resolve => { finishPick = resolve; }));
    let picking: Promise<void> | null = null;
    act(() => { picking = result.current.pickImage(); });
    expect(result.current.state.picking).toBe(true);
    rerender({ current: other });
    await waitFor(() => expect(result.current.state.picking).toBe(false));
    await act(async () => { finishPick?.([image('late')]); await picking; });
    expect(result.current.state.attachments).toEqual([]);
    expect(picker.release).toHaveBeenCalledTimes(1);
    expect(picker.release.mock.calls[0][0].id).toBe('late');
  });

  test('a seamless session rotation carries the draft attachments over; unmounting releases them', async () => {
    const fake = fakeOwner();
    const picker = fakePicker();
    const onRotated = jest.fn();
    const { result, rerender, unmount } = await ready(fake, picker, session, onRotated);
    picker.pickImage.mockResolvedValueOnce([image()]);
    await act(async () => { await result.current.pickImage(); });
    act(() => { fake.emit?.({ event: { type: 'session.rotated', sessionId: session.id, newSessionId: 'session-9' }, frameId: 'e5' }); });
    expect(onRotated).toHaveBeenCalledWith('session-9');
    expect(picker.release).not.toHaveBeenCalled();
    const rotated: Session = { ...session, id: 'session-9' };
    rerender({ current: rotated });
    await waitFor(() => expect(fake.owner.subscribeSession).toHaveBeenCalledWith('session-9', expect.anything(), expect.anything()));
    expect(result.current.state.attachments.map(item => item.id)).toEqual(['img-1']);
    expect(picker.release).not.toHaveBeenCalled();
    unmount();
    expect(picker.release).toHaveBeenCalledTimes(1);
  });

  test('leaving the chat view releases every temporary copy', async () => {
    const fake = fakeOwner();
    const picker = fakePicker();
    const { result, unmount } = await ready(fake, picker);
    picker.pickImage.mockResolvedValueOnce([image('x'), image('y')]);
    await act(async () => { await result.current.pickImage(); });
    unmount();
    expect([...picker.release.mock.calls.map(call => call[0].id)].sort()).toEqual(['x', 'y']);
  });
});
