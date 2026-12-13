import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { BusinessOwner } from '../business/owner';
import { useChatSession } from '../chat/useChatSession';
import type { HistoryPage, Session, StreamFrame } from '../business/types';

const session: Session = { id: 'sess_g', botId: 'agent_group', environmentId: 'env-1', status: 'idle', archived: false, createdAt: null };
const history: HistoryPage = {
  items: [], nextPage: null, latestEventId: 'e0', session,
  cache: { source: 'cloud', syncedAt: null, stale: false },
};

function fakeOwner() {
  let emit: ((frame: StreamFrame) => void) | null = null;
  let finish: (() => void) | null = null;
  const owner = {
    getHistory: jest.fn().mockResolvedValue({ data: history, revision: 'r1' }),
    getTimeline: jest.fn().mockResolvedValue({ data: { items: [], nextPage: null, cache: history.cache }, revision: 'r1' }),
    getSession: jest.fn().mockResolvedValue({ data: { session }, revision: 'r1' }),
    subscribeSession: jest.fn((_id: string, _cursor: string | null, handlers: { onEvent: (frame: StreamFrame) => void }) => {
      emit = handlers.onEvent;
      return new Promise<void>(resolve => { finish = resolve; });
    }),
    sendMessage: jest.fn().mockResolvedValue({ data: { userMessage: { id: 'evt_u', sessionId: 'sess_g', role: 'user', text: '问', images: [], createdAt: null, speaker: null } }, revision: 'r1' }),
    cancelSession: jest.fn(),
    abortSubscription: jest.fn(() => { finish?.(); finish = null; }),
  };
  return { owner: owner as unknown as BusinessOwner & typeof owner, get emit() { return emit; } };
}

async function ready() {
  const fake = fakeOwner();
  const { result } = renderHook(() => useChatSession(fake.owner, session, 'r1', false, () => undefined));
  await waitFor(() => expect(fake.owner.subscribeSession).toHaveBeenCalled());
  await act(async () => { fake.emit?.({ event: { type: 'ready', sessionId: session.id }, frameId: null }); });
  await waitFor(() => expect(result.current.state.connection).toBe('ready'));
  return { fake, result };
}

describe('group chat send with mentions', () => {
  test('send forwards a deduplicated mention roster to the owner', async () => {
    const { fake, result } = await ready();
    act(() => result.current.setDraft('@alice @bob 请回答'));
    await act(async () => { await result.current.send(['agent_alice', 'agent_bob', 'agent_alice']); });
    expect(fake.owner.sendMessage).toHaveBeenCalledWith('sess_g', '@alice @bob 请回答', ['agent_alice', 'agent_bob']);
  });

  test('send without mentions keeps the two-argument single-chat contract', async () => {
    const { fake, result } = await ready();
    act(() => result.current.setDraft('直接发送'));
    await act(async () => { await result.current.send(); });
    expect(fake.owner.sendMessage).toHaveBeenCalledWith('sess_g', '直接发送');
  });

  test('an empty mention list is omitted rather than sent as empty array', async () => {
    const { fake, result } = await ready();
    act(() => result.current.setDraft('空名录'));
    await act(async () => { await result.current.send([]); });
    expect(fake.owner.sendMessage).toHaveBeenCalledWith('sess_g', '空名录');
  });
});