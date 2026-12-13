import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { BusinessOwner } from '../business/owner';
import { useChatSession } from '../chat/useChatSession';
import type { HistoryPage, Session, StreamFrame } from '../business/types';

const session: Session = { id: 'session-1', botId: 'bot-1', environmentId: 'env-1', status: 'idle', archived: false, createdAt: '2026-12-01T00:00:00.000Z' };
const history: HistoryPage = {
  items: [{ id: 'm0', sessionId: session.id, role: 'user', text: '早', images: [], createdAt: null, speaker: null }],
  nextPage: null,
  latestEventId: 'e0',
  session,
  cache: { source: 'cloud', syncedAt: null, stale: false },
};
const timeline = {
  items: history.items,
  nextPage: null,
  cache: { source: 'cache', syncedAt: null, stale: false },
};

function fakeOwner() {
  let emit: ((frame: StreamFrame) => void) | null = null;
  let cursor: string | null | undefined;
  let finish: (() => void) | null = null;
  const owner = {
    getHistory: jest.fn().mockResolvedValue({ data: history, revision: 'r1' }),
    getTimeline: jest.fn().mockResolvedValue({ data: timeline, revision: 'r1' }),
    getSession: jest.fn().mockResolvedValue({ data: { session }, revision: 'r1' }),
    subscribeSession: jest.fn((_id: string, nextCursor: string | null, handlers: { onEvent: (frame: StreamFrame) => void }) => {
      cursor = nextCursor;
      emit = handlers.onEvent;
      return new Promise<void>(resolve => { finish = resolve; });
    }),
    sendMessage: jest.fn(),
    cancelSession: jest.fn(),
    abortSubscription: jest.fn(() => { finish?.(); finish = null; }),
  };
  return { owner: owner as unknown as BusinessOwner & typeof owner, get emit() { return emit; }, get cursor() { return cursor; } };
}

describe('useChatSession against the in-App owner', () => {
  test('loads confirmed history, streams deltas, and sends only when ready', async () => {
    const fake = fakeOwner();
    const { result } = renderHook(() => useChatSession(fake.owner, session, 'r1', false, () => undefined));
    await waitFor(() => expect(fake.owner.subscribeSession).toHaveBeenCalled());
    expect(fake.cursor).toBe('e0');
    expect(result.current.state.messages.map(item => item.id)).toEqual(['m0']);
    expect(result.current.state.connection).toBe('loading');

    await act(async () => {
      fake.emit?.({ event: { type: 'ready', sessionId: session.id }, frameId: null });
    });
    await waitFor(() => expect(result.current.state.connection).toBe('ready'));

    act(() => {
      fake.emit?.({ event: { type: 'message.start', sessionId: session.id, messageId: 'm1' }, frameId: 'e1' });
      fake.emit?.({ event: { type: 'message.delta', sessionId: session.id, messageId: 'm1', text: '你' }, frameId: 'e2' });
    });
    expect(result.current.state.messages.at(-1)).toMatchObject({ id: 'm1', text: '你', streaming: true });
    expect(result.current.state.turnPending).toBe(true);
    expect(result.current.state.cursor).toBe('e2');
  });

  test('a failed session re-check stops the stream and surfaces the safe error', async () => {
    const fake = fakeOwner();
    fake.owner.getSession.mockRejectedValueOnce(Object.assign(new Error('unavailable'), { code: 'SESSION_UNAVAILABLE' }));
    const { result } = renderHook(() => useChatSession(fake.owner, session, 'r1', false, () => undefined));
    await waitFor(() => expect(fake.owner.subscribeSession).toHaveBeenCalled());
    await act(async () => {
      fake.emit?.({ event: { type: 'ready', sessionId: session.id }, frameId: null });
    });
    await waitFor(() => expect(result.current.state.connection).toBe('error'));
    expect(result.current.state.error?.code).toBe('SESSION_UNAVAILABLE');
    expect(fake.owner.abortSubscription).toHaveBeenCalled();
  });

  test('unknown send outcome keeps the draft and reports the unknown state', async () => {
    const fake = fakeOwner();
    fake.owner.sendMessage.mockRejectedValueOnce(Object.assign(new Error('unknown'), { code: 'SEND_OUTCOME_UNKNOWN' }));
    const { result } = renderHook(() => useChatSession(fake.owner, session, 'r1', false, () => undefined));
    await waitFor(() => expect(fake.owner.subscribeSession).toHaveBeenCalled());
    await act(async () => {
      fake.emit?.({ event: { type: 'ready', sessionId: session.id }, frameId: null });
    });
    await waitFor(() => expect(result.current.state.connection).toBe('ready'));
    act(() => result.current.setDraft('待确认消息'));
    await act(async () => { await result.current.send(); });
    expect(fake.owner.sendMessage).toHaveBeenCalledWith(session.id, '待确认消息');
    expect(result.current.state.draft).toBe('待确认消息');
    expect(result.current.state.error?.code).toBe('SEND_OUTCOME_UNKNOWN');
    expect(result.current.state.turnPending).toBe(true);
  });

  test('merged timeline adds other-session history and loadOlder follows the bot-level local token', async () => {
    const fake = fakeOwner();
    const older = { id: 'old-1', sessionId: 'session-0', role: 'user' as const, text: '更早', images: [], createdAt: null, speaker: null };
    fake.owner.getTimeline.mockResolvedValue({ data: { items: [older, ...history.items], nextPage: 'tl1.token', cache: timeline.cache }, revision: 'r1' });
    const { result } = renderHook(() => useChatSession(fake.owner, session, 'r1', false, () => undefined));
    await waitFor(() => expect(fake.owner.subscribeSession).toHaveBeenCalled());
    expect(fake.owner.getTimeline).toHaveBeenCalledWith('bot-1');
    expect(result.current.state.messages.map(item => item.id)).toEqual(['old-1', 'm0']);
    expect(result.current.state.timelineReady).toBe(true);
    expect(result.current.state.cursor).toBe('e0');
    fake.owner.getTimeline.mockResolvedValue({ data: { items: [{ id: 'old-0', sessionId: 'session-0', role: 'user', text: '最早', images: [], createdAt: null, speaker: null }], nextPage: null, cache: timeline.cache }, revision: 'r1' });
    await act(async () => { await result.current.loadOlder(); });
    expect(fake.owner.getTimeline).toHaveBeenLastCalledWith('bot-1', 'tl1.token');
    expect(fake.owner.getHistory).toHaveBeenCalledTimes(1);
    expect(result.current.state.messages.map(item => item.id)).toEqual(['old-0', 'old-1', 'm0']);
    expect(result.current.state.nextPage).toBeNull();
  });

  test('a failed timeline snapshot surfaces the safe error without blocking the connected stream', async () => {
    const fake = fakeOwner();
    fake.owner.getTimeline.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'CLOUD_ERROR' }));
    const { result } = renderHook(() => useChatSession(fake.owner, session, 'r1', false, () => undefined));
    await waitFor(() => expect(fake.owner.subscribeSession).toHaveBeenCalled());
    expect(result.current.state.messages.map(item => item.id)).toEqual(['m0']);
    await act(async () => {
      fake.emit?.({ event: { type: 'ready', sessionId: session.id }, frameId: null });
    });
    await waitFor(() => expect(result.current.state.connection).toBe('ready'));
  });

  test('session.rotated notifies the screen, stops the old stream and preserves the draft across the switch', async () => {
    const fake = fakeOwner();
    const onRotated = jest.fn();
    const { result, rerender } = renderHook(
      ({ s }: { s: Session }) => useChatSession(fake.owner, s, 'r1', false, () => undefined, onRotated),
      { initialProps: { s: session } },
    );
    await waitFor(() => expect(fake.owner.subscribeSession).toHaveBeenCalled());
    await act(async () => {
      fake.emit?.({ event: { type: 'ready', sessionId: session.id }, frameId: null });
    });
    await waitFor(() => expect(result.current.state.connection).toBe('ready'));
    act(() => result.current.setDraft('轮换前草稿'));
    await act(async () => {
      fake.emit?.({ event: { type: 'session.rotated', sessionId: session.id, botId: 'bot-1', newSessionId: 'session-2' }, frameId: null });
    });
    expect(onRotated).toHaveBeenCalledWith('session-2');
    expect(fake.owner.abortSubscription).toHaveBeenCalled();
    const nextSession: Session = { ...session, id: 'session-2' };
    fake.owner.getHistory.mockResolvedValue({ data: { ...history, items: [], session: nextSession }, revision: 'r1' });
    fake.owner.getSession.mockResolvedValue({ data: { session: nextSession }, revision: 'r1' });
    rerender({ s: nextSession });
    await waitFor(() => expect(result.current.state.draft).toBe('轮换前草稿'));
    await waitFor(() => expect(fake.owner.subscribeSession).toHaveBeenLastCalledWith('session-2', 'e0', expect.anything()));
  });
});