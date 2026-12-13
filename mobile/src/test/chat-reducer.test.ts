import { chatReducer, mergeWelcome, type ChatState } from '../chat/useChatSession';
import type { HistoryPage, Message, Session, StreamFrame } from '../business/types';

const session: Session = { id: 'session-1', botId: 'bot-1', environmentId: 'env-1', status: 'idle', archived: false, createdAt: '2026-12-01T00:00:00.000Z' };
const message = (id: string, role: Message['role'], text: string): Message => ({
  id, sessionId: session.id, role, text, images: [], createdAt: '2026-12-01T00:00:00.000Z', speaker: null,
});
const page = (items: Message[], latestEventId: string | null): HistoryPage => ({
  items, nextPage: null, latestEventId, session, cache: { source: 'cloud', syncedAt: null, stale: false },
});
const frame = (event: Omit<StreamFrame['event'], 'sessionId'>, frameId: string | null): StreamFrame =>
  ({ event: { sessionId: session.id, ...event }, frameId });

const load = (items: Message[], latestEventId: string | null): ChatState =>
  chatReducer(
    chatReducer({} as ChatState, { type: 'reset', status: 'idle', welcome: null }),
    { type: 'history.loaded', payload: page(items, latestEventId), first: true },
  );

describe('mobile chat reducer', () => {
  test('history sets the confirmed cursor and status', () => {
    let state = chatReducer({} as ChatState, { type: 'reset', status: 'idle', welcome: null });
    state = chatReducer(state, { type: 'history.loaded', payload: page([message('m1', 'user', 'hi')], 'e9'), first: true });
    expect(state.messages.map(item => item.id)).toEqual(['m1']);
    expect(state.cursor).toBe('e9');
    expect(state.status).toBe('idle');
  });

  test('incremental deltas merge into one streaming bubble and complete replaces it', () => {
    let state = load([], 'e0');
    state = chatReducer(state, { type: 'stream.event', frame: frame({ type: 'message.start', messageId: 'm1' }, 'e1') });
    state = chatReducer(state, { type: 'stream.event', frame: frame({ type: 'message.delta', messageId: 'm1', text: 'Hello' }, 'e2') });
    state = chatReducer(state, { type: 'stream.event', frame: frame({ type: 'message.delta', messageId: 'm1', text: ' world' }, 'e3') });
    expect(state.messages).toHaveLength(1);
    expect(state.messages[0]).toMatchObject({ id: 'm1', text: 'Hello world', streaming: true });
    expect(state.turnPending).toBe(true);
    const complete = message('m1', 'assistant', 'Hello world');
    state = chatReducer(state, { type: 'stream.event', frame: frame({ type: 'message.complete', message: complete }, 'e4') });
    expect(state.messages[0]).toMatchObject({ text: 'Hello world' });
    expect(state.messages[0].streaming).toBeUndefined();
    const replay = chatReducer(state, { type: 'stream.event', frame: frame({ type: 'message.complete', message: complete }, 'e4') });
    expect(replay).toBe(state);
  });

  test('fresh idle status releases the turn and enables the next send', () => {
    let state = load([], 'e0');
    state = chatReducer(state, { type: 'send.started' });
    state = chatReducer(state, { type: 'stream.event', frame: frame({ type: 'session.status', status: 'running', archived: false }, 'e1') });
    expect(state.turnPending).toBe(true);
    state = chatReducer(state, { type: 'stream.event', frame: frame({ type: 'session.status', status: 'idle', archived: false }, 'e2') });
    expect(state.turnPending).toBe(false);
    expect(state.status).toBe('idle');
  });

  test('confirmed cancellation marks interrupted bubbles and keeps non-empty text', () => {
    let state = load([], 'e0');
    state = chatReducer(state, { type: 'stream.event', frame: frame({ type: 'message.start', messageId: 'empty' }, 'e1') });
    state = chatReducer(state, { type: 'stream.event', frame: frame({ type: 'message.delta', messageId: 'text', text: '部分内容' }, 'e2') });
    state = chatReducer(state, { type: 'cancel.started' });
    state = chatReducer(state, { type: 'cancel.accepted' });
    state = chatReducer(state, { type: 'cancel.confirmed', status: 'idle' });
    expect(state.messages.map(item => item.id)).toEqual(['text']);
    expect(state.messages[0]).toMatchObject({ interrupted: true, streaming: false });
    expect(state.canceling).toBe(false);
    expect(state.turnPending).toBe(false);
  });

  test('send.accepted only clears the draft it submitted', () => {
    let state = load([], 'e0');
    state = chatReducer(state, { type: 'draft.changed', draft: 'sent text' });
    state = chatReducer(state, { type: 'send.started' });
    state = chatReducer(state, { type: 'draft.changed', draft: 'new draft' });
    state = chatReducer(state, { type: 'send.accepted', message: message('u1', 'user', 'sent text'), draft: 'sent text' });
    expect(state.draft).toBe('new draft');
    expect(state.messages.map(item => item.id)).toEqual(['u1']);
  });

  test('unknown welcome cannot regress to pending', () => {
    expect(mergeWelcome({ status: 'unknown', messageId: null }, { status: 'pending', messageId: null }))
      .toEqual({ status: 'unknown', messageId: null });
    expect(mergeWelcome({ status: 'sent', messageId: 'm' }, { status: 'pending', messageId: null }))
      .toEqual({ status: 'sent', messageId: 'm' });
    expect(mergeWelcome({ status: 'pending', messageId: null }, { status: 'sent', messageId: 'm' }))
      .toEqual({ status: 'sent', messageId: 'm' });
  });

  test('timeline.loaded merges cross-session history without moving the live cursor', () => {
    let state = load([message('m1', 'user', 'hi')], 'e9');
    const other: Message = { id: 'x1', sessionId: 'session-0', role: 'assistant', text: '其他会话', images: [], createdAt: null, speaker: null };
    state = chatReducer(state, { type: 'timeline.loaded', first: true, payload: { items: [other, ...state.messages], nextPage: 'tl1.next', cache: { source: 'cache', syncedAt: null, stale: false } } });
    expect(state.messages.map(item => item.id)).toEqual(['x1', 'm1']);
    expect(state.cursor).toBe('e9');
    expect(state.timelineReady).toBe(true);
    expect(state.nextPage).toBe('tl1.next');
    state = chatReducer(state, { type: 'timeline.loaded', first: false, payload: { items: [{ ...other, id: 'x0', text: '更早' }], nextPage: null } });
    expect(state.messages.map(item => item.id)).toEqual(['x0', 'x1', 'm1']);
    expect(state.cursor).toBe('e9');
    expect(state.nextPage).toBeNull();
  });
});