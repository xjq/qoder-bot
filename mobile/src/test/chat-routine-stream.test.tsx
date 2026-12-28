// Issue #127: a routine.result frame on the chat stream tells the properties panel to refresh.
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { BusinessOwner } from '../business/owner';
import type { Session, StreamFrame } from '../business/types';
import { useChatSession } from '../chat/useChatSession';

const session: Session = { id: 'sess_1', botId: 'bot-1', environmentId: 'env-1', status: 'idle', archived: false, createdAt: null };
const cache = { source: 'cloud' as const, syncedAt: null, stale: false };

function fakeOwner() {
  let emit: ((frame: StreamFrame) => void) | null = null;
  const owner = {
    getHistory: jest.fn().mockResolvedValue({ data: { items: [], nextPage: null, latestEventId: null, session, cache }, revision: 'r1' }),
    getTimeline: jest.fn().mockResolvedValue({ data: { items: [], nextPage: null, cache }, revision: 'r1' }),
    getSession: jest.fn().mockResolvedValue({ data: { session }, revision: 'r1' }),
    subscribeSession: jest.fn((_id: string, _cursor: string | null, handlers: { onEvent: (frame: StreamFrame) => void }) => {
      emit = handlers.onEvent;
      return new Promise<void>(() => {});
    }),
    abortSubscription: jest.fn(),
  };
  return { owner: owner as unknown as BusinessOwner & typeof owner, get emit() { return emit; } };
}

describe('useChatSession routine.result 回调', () => {
  test('收到 routine.result 帧时通知调用方刷新，其他帧不通知；回调可省略', async () => {
    const fake = fakeOwner();
    const onRoutineChanged = jest.fn();
    const { result } = renderHook(() => useChatSession(fake.owner, session, 'r1', false, () => undefined, undefined, null, onRoutineChanged));
    await waitFor(() => expect(fake.emit).toBeTruthy());
    const frame = (type: string, frameId: string): StreamFrame => ({ event: { type, sessionId: 'sess_1', frameId }, frameId } as unknown as StreamFrame);
    act(() => { fake.emit?.(frame('message.start', 'f1')); });
    expect(onRoutineChanged).not.toHaveBeenCalled();
    act(() => {
      fake.emit?.({ event: { type: 'routine.result', sessionId: 'sess_1', eventId: 'e1', status: 'created', routine: null, error: null }, frameId: 'f2' });
      fake.emit?.({ event: { type: 'routine.result', sessionId: 'sess_1', eventId: 'e2', status: 'failed', routine: null, error: { code: 'CLOUD_ERROR', message: 'x', retryable: false } }, frameId: 'f3' });
    });
    expect(onRoutineChanged).toHaveBeenCalledTimes(2);
    // A frame the reducer does not otherwise handle still advances the cursor without breaking state.
    expect(result.current.state.connection).not.toBe('error');
    // Existing callers that pass no callback are unaffected.
    const plain = fakeOwner();
    const legacy = renderHook(() => useChatSession(plain.owner, session, 'r1', false, () => undefined));
    await waitFor(() => expect(plain.emit).toBeTruthy());
    act(() => { plain.emit?.({ event: { type: 'routine.result', sessionId: 'sess_1', eventId: 'e1', status: 'created', routine: null, error: null }, frameId: 'f2' }); });
    expect(legacy.result.current.state.cursor).toBe('f2');
  });
});
