import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { BusinessOwner } from '../business/owner';
import { useChatSession } from '../chat/useChatSession';
import type { HistoryPage, Session, StreamFrame } from '../business/types';

const session: Session = { id: 'session-1', botId: 'bot-1', environmentId: 'env-1', status: 'idle', archived: false };
const history: HistoryPage = {
  items: [{ id: 'm0', sessionId: session.id, role: 'user', text: '早', images: [], createdAt: null }],
  nextPage: null,
  latestEventId: 'e0',
  session,
  cache: { source: 'cloud', syncedAt: null, stale: false },
};

function fakeOwner() {
  let emit: ((frame: StreamFrame) => void) | null = null;
  let cursor: string | null | undefined;
  let finish: (() => void) | null = null;
  const owner = {
    getHistory: jest.fn().mockResolvedValue({ data: history, revision: 'r1' }),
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
});