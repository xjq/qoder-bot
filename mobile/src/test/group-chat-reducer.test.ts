import { chatReducer, type ChatState } from '../chat/useChatSession';
import { toUiError } from '../business/errors';
import type { Message, StreamFrame } from '../business/types';

const base: ChatState = {
  messages: [], draft: '', status: 'idle', connection: 'ready', error: null, welcome: null,
  cache: null, nextPage: null, timelineReady: false, cursor: 'e0', anchors: {}, hasAnchor: false, recoveryAnchor: null,
  seenIds: [], terminatedIds: [], submitting: false, turnPending: false, canceling: false,
  cancelHttp: false, completedSinceSend: false, statusKnown: true, readOnly: false,
  attachments: [], attachError: null, picking: false,
};

const speaker = (botId: string, name: string, archived = false): Message['speaker'] =>
  ({ botId, name, avatar: { shape: 'star', color: 'blue' }, archived });

const complete = (id: string, text: string, from: Message['speaker'], frameId: string): StreamFrame => ({
  event: { type: 'message.complete', sessionId: 'sess_g', message: { id, sessionId: 'sess_g', role: 'assistant', text, images: [], createdAt: null, speaker: from } },
  frameId,
});

describe('group chat reducer (C023 consumption)', () => {
  test('GROUP_NO_MEMBER_REPLY is a turn-level notice: connection stays ready and nothing is cached', () => {
    const frame: StreamFrame = {
      event: { type: 'error', sessionId: 'sess_g', error: { code: 'GROUP_NO_MEMBER_REPLY', message: '本轮没有群成员发言', retryable: false } },
      frameId: 'e1',
    };
    const next = chatReducer(base, { type: 'stream.event', frame });
    expect(next.connection).toBe('ready');
    expect(next.error?.code).toBe('GROUP_NO_MEMBER_REPLY');
    expect(next.messages).toHaveLength(0);
    expect(next.readOnly).toBe(false);
  });

  test('other non-retryable stream errors still degrade the connection (existing contract)', () => {
    const frame: StreamFrame = {
      event: { type: 'error', sessionId: 'sess_g', error: { code: 'SESSION_UNAVAILABLE', message: '会话不可用', retryable: false } },
      frameId: 'e1',
    };
    const next = chatReducer(base, { type: 'stream.event', frame });
    expect(next.connection).toBe('error');
  });

  test('member completes are idempotent by event id and keep authoritative relay order with speakers', () => {
    let state = chatReducer(base, { type: 'stream.event', frame: complete('evt_a', 'alice 先答', speaker('agent_alice', 'alice'), 'e1') });
    state = chatReducer(state, { type: 'stream.event', frame: complete('evt_b', 'bob 接力 @alice', speaker('agent_bob', 'bob'), 'e2') });
    state = chatReducer(state, { type: 'stream.event', frame: complete('evt_a', 'alice 先答（重放）', speaker('agent_alice', 'alice'), 'e3') });
    expect(state.messages.map(item => item.id)).toEqual(['evt_a', 'evt_b']);
    expect(state.messages[0].speaker?.botId).toBe('agent_alice');
    expect(state.messages[1].speaker?.botId).toBe('agent_bob');
    expect(state.messages[0].text).toBe('alice 先答（重放）');
  });

  test('archived speaker projection survives complete events', () => {
    const state = chatReducer(base, { type: 'stream.event', frame: complete('evt_x', '归档成员发言', speaker('agent_bob', 'bob', true), 'e1') });
    expect(state.messages[0].speaker?.archived).toBe(true);
  });

  test('mobile error mapping keeps the group codes sanitized', () => {
    expect(toUiError(Object.assign(new Error('x'), { code: 'GROUP_MEMBER_INVALID' }))).toMatchObject({ code: 'GROUP_MEMBER_INVALID', retryable: false });
    expect(toUiError(Object.assign(new Error('x'), { code: 'GROUP_NO_MEMBER_REPLY' }))).toMatchObject({ code: 'GROUP_NO_MEMBER_REPLY', retryable: false });
    expect(toUiError(Object.assign(new Error('x'), { code: 'GROUP_MEMBER_INVALID' })).message).not.toContain('x');
  });
});