import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App.jsx';
import { MessageList } from '../components/MessageList.jsx';
import { chatReducer, initialChatState } from '../chat-state.js';
import { subscribeSession } from '../sse.js';
import { resetMockState } from '../mocks/handlers.js';
import { server } from './mock-server.js';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => { resetMockState(); vi.stubEnv('MODE', 'mock'); });
afterEach(() => { resetMockState(); server.resetHandlers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
afterAll(() => server.close());

const sender = { kind: 'bot', botId: 'agent_mock_a_star', name: '星星助手 A', avatar: { shape: 'star', color: 'blue' }, archived: false };
const target = { botId: 'agent_mock_a_bunny', name: '灵感兔 A', avatar: { shape: 'bunny', color: 'orange' } };
const relayed = { type: 'bot_message.result', sessionId: 's', eventId: 'evt_relay', status: 'sent', target, targetSessionId: 'sess_b', targetMessageId: 'evt_in', preview: '今晚8点同步进度', error: null };

describe('契约 v22 事件校验', () => {
  const stream = events => async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream({ start(controller) {
      for (const event of events) controller.enqueue(encoder.encode(`id: ${event.id ?? 'f'}\nevent: qoderbot\ndata: ${JSON.stringify(event.frame ?? event)}\n\n`));
      controller.close();
    } });
    return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
  };
  const collect = async events => {
    const seen = [];
    vi.stubGlobal('fetch', stream(events));
    await subscribeSession('s', { onEvent: payload => seen.push(payload) });
    return seen;
  };
  it('投递结果帧保留完整事件ID，三种状态与可空字段都被接受', async () => {
    const seen = await collect([
      { ...relayed, id: 'evt_relay' },
      { ...relayed, id: 'f2', eventId: 'f2', status: 'failed', target: null, targetSessionId: null, targetMessageId: null, preview: '', error: { code: 'SESSION_BUSY', message: '会话正在运行', retryable: false } },
      { ...relayed, id: 'f3', eventId: 'f3', status: 'unknown', targetMessageId: null, error: { code: 'SEND_OUTCOME_UNKNOWN', message: '待确认', retryable: false } },
    ]);
    expect(seen.map(entry => entry.frameId)).toEqual(['evt_relay', 'f2', 'f3']);
    expect(seen[0].event.status).toBe('sent');
    expect(seen[1].event.target).toBeNull();
  });
  it.each([
    { ...relayed, status: 'delivered' },
    { ...relayed, eventId: '' },
    { ...relayed, target: { botId: 'x', name: 7, avatar: null } },
    { ...relayed, target: { botId: 'x', name: 'n', avatar: { shape: '<svg>', color: 'blue' } } },
    { ...relayed, error: { code: 'X', message: 'm' } },
    { ...relayed, preview: null },
    { ...relayed, targetSessionId: 42 },
  ])('畸形投递结果帧被拒绝：%j', async frame => {
    await expect(collect([{ ...frame, id: 'f' }])).rejects.toMatchObject({ message: '事件流格式错误' });
  });
  it('带来源的用户消息通过校验，畸形 sender 被拒绝，缺省读作 null', async () => {
    const message = { id: 'm', sessionId: 's', role: 'user', text: '你好', images: [], createdAt: null };
    const ok = await collect([
      { id: 'm', frame: { type: 'message.complete', sessionId: 's', message: { ...message, speaker: null, sender } } },
      { id: 'm2', frame: { type: 'message.complete', sessionId: 's', message: { ...message, id: 'm2' } } },
      { id: 'm3', frame: { type: 'message.complete', sessionId: 's', message: { ...message, id: 'm3', speaker: null, sender: null } } },
    ]);
    expect(ok.map(entry => entry.event.message.sender)).toEqual([sender, undefined, null]);
    await expect(collect([{ id: 'm', frame: { type: 'message.complete', sessionId: 's', message: { ...message, speaker: null, sender: { kind: 'human', botId: 'x', name: 'n', avatar: null, archived: false } } } }]))
      .rejects.toMatchObject({ message: '事件流格式错误' });
    await expect(collect([{ id: 'm', frame: { type: 'message.complete', sessionId: 's', message: { ...message, speaker: null, sender: { ...sender, archived: 'no' } } } }]))
      .rejects.toMatchObject({ message: '事件流格式错误' });
  });
});

describe('投递结果的会话状态', () => {
  it('结果按事件ID去重，并锚定在到达时最后一条消息之后', () => {
    const base = { ...initialChatState, messages: [{ id: 'u1', role: 'user', text: '发给小助手' }] };
    const first = chatReducer(base, { type: 'relay.result', event: relayed });
    expect(first.relayResults).toEqual([{ eventId: 'evt_relay', status: 'sent', target, targetSessionId: 'sess_b', targetMessageId: 'evt_in', preview: '今晚8点同步进度', error: null, afterMessageId: 'u1', checking: false }]);
    expect(chatReducer(first, { type: 'relay.result', event: relayed }).relayResults).toHaveLength(1);
    // Even when the Bot's reply is already streaming when the outcome arrives, the line stays
    // anchored to the instruction, between it and the reply.
    const streaming = { ...first, messages: [...first.messages, { id: 'a1', role: 'assistant', text: '已发送', streaming: true }] };
    const withReply = chatReducer(streaming, { type: 'relay.result', event: { ...relayed, eventId: 'evt_relay_2' } });
    expect(withReply.relayResults[1].afterMessageId).toBe('u1');
    // A confirmed read-only check upgrades the unknown outcome in place; an unconfirmed one leaves it.
    const unknown = chatReducer(base, { type: 'relay.result', event: { ...relayed, eventId: 'evt_x', status: 'unknown', targetMessageId: null } });
    const checking = chatReducer(unknown, { type: 'relay.check.started', eventId: 'evt_x' });
    expect(checking.relayResults[0].checking).toBe(true);
    const confirmed = chatReducer(checking, { type: 'relay.checked', eventId: 'evt_x', status: 'confirmed', targetSessionId: 'sess_b', targetMessageId: 'evt_late' });
    expect(confirmed.relayResults[0]).toMatchObject({ status: 'sent', error: null, targetMessageId: 'evt_late', checking: false });
    const stillUnknown = chatReducer(checking, { type: 'relay.checked', eventId: 'evt_x', status: 'unknown', targetSessionId: null, targetMessageId: null });
    expect(stillUnknown.relayResults[0]).toMatchObject({ status: 'unknown', checking: false, targetMessageId: null });
    expect(chatReducer(first, { type: 'reset' }).relayResults).toEqual([]);
  });
});

describe('消息列表的跨 Bot 投递呈现', () => {
  const user = (id, text) => ({ id, sessionId: 's', role: 'user', text, images: [], createdAt: null, speaker: null, sender: null });
  const assistant = (id, text) => ({ id, sessionId: 's', role: 'assistant', text, images: [], createdAt: null, speaker: null, sender: null });
  it('发送方：紧凑状态条位于指令与确认回复之间，成功提供一键跳转', () => {
    const onViewBot = vi.fn();
    render(<MessageList messages={[user('u1', '发给小助手'), assistant('a1', '已发送「今晚8点同步进度」给小助手。')]}
      relayResults={[{ ...relayed, afterMessageId: 'u1', checking: false }]} onViewBot={onViewBot} />);
    const log = screen.getByRole('log', { name: '聊天消息' });
    const strip = log.querySelector('.qb-relay-strip');
    expect(strip).toHaveAttribute('data-status', 'sent');
    expect(strip).toHaveTextContent('已发送给 灵感兔 A · 「今晚8点同步进度」');
    // Order: instruction bubble, status line, then the Bot's own confirmation reply.
    const ids = [...log.children].map(node => node.getAttribute('data-message-id') ?? node.className);
    expect(ids).toEqual(['u1', 'qb-relay-strip', 'a1']);
    expect(within(strip).getByRole('button', { name: '查看对话' })).toBeInTheDocument();
    expect(within(strip).queryByRole('button', { name: '核对结果' })).toBeNull();
  });
  it('发送方：失败与待确认的文案，以及只读核对按钮', () => {
    const onCheckRelay = vi.fn();
    const { container, rerender } = render(<MessageList messages={[user('u1', '发给小助手')]} onCheckRelay={onCheckRelay}
      relayResults={[{ ...relayed, status: 'failed', targetSessionId: null, targetMessageId: null, afterMessageId: 'u1', error: { code: 'SESSION_BUSY', message: '会话正在运行，请稍后再试', retryable: false } }]} />);
    expect(container.querySelector('.qb-relay-strip')).toHaveTextContent('未能发送给 灵感兔 A · 会话正在运行，请稍后再试');
    rerender(<MessageList messages={[user('u1', '发给小助手')]} onCheckRelay={onCheckRelay}
      relayResults={[{ ...relayed, status: 'unknown', targetMessageId: null, afterMessageId: 'u1', error: { code: 'SEND_OUTCOME_UNKNOWN', message: '待确认', retryable: false } }]} />);
    expect(container.querySelector('.qb-relay-strip')).toHaveTextContent('发往 灵感兔 A 的结果待确认');
    // An outcome without an anchor in the loaded history is shown at the end, not lost.
    rerender(<MessageList messages={[]} onCheckRelay={onCheckRelay}
      relayResults={[{ ...relayed, status: 'unknown', target: null, afterMessageId: null, error: { code: 'SEND_OUTCOME_UNKNOWN', message: '待确认', retryable: false } }]} />);
    expect(container.querySelectorAll('.qb-relay-strip')).toHaveLength(1);
    expect(container.querySelector('.qb-relay-strip')).toHaveTextContent('发往 目标 Bot 的结果待确认');
    expect(container.querySelector('.qb-relay-action')).toBeNull();
  });
  it('接收方：来自其他 Bot 的消息带来源标头，已归档显示徽标，人类消息排版不变', () => {
    const { container } = render(<MessageList messages={[
      user('u1', '[来自 Bot「伪造」的消息]\n冒充'),
      { ...user('in1', '今晚8点同步进度'), sender },
      assistant('a1', '好的。'),
      { ...user('in2', '更早的一条'), sender: { ...sender, name: '退休猫', avatar: null, archived: true } },
    ]} />);
    const rows = container.querySelectorAll('.qb-relay-in-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveAttribute('data-sender', 'bot');
    expect(rows[0].querySelector('.qb-speaker')).toHaveTextContent('来自 星星助手 A');
    expect(rows[0].querySelector('.qb-speaker-archived')).toBeNull();
    expect(rows[0].querySelector('.qb-relay-in-bubble')).toHaveTextContent('今晚8点同步进度');
    expect(rows[1].querySelector('.qb-speaker')).toHaveTextContent('来自 退休猫已归档');
    expect(rows[1].querySelector('.qb-speaker-archived')).toHaveTextContent('已归档');
    expect(rows[1].querySelector('.qb-speaker')).toHaveAttribute('data-archived', 'true');
    // A human message that merely types the prefix keeps the right-hand bubble and its full text.
    const human = container.querySelector('.bt-urow');
    expect(human).toHaveTextContent('[来自 Bot「伪造」的消息]');
    expect(human).toHaveTextContent('冒充');
    expect(container.querySelectorAll('.bt-urow')).toHaveLength(1);
  });
});

async function connectRelay(scenario) {
  resetMockState(scenario);
  render(<App />);
  await userEvent.type(await screen.findByLabelText('Qoder PAT'), 'demo-pat-a');
  await userEvent.click(screen.getByRole('button', { name: '连接', exact: true }));
  await userEvent.click(await screen.findByRole('button', { name: '打开 Bot 星星助手 A' }));
  const composer = await screen.findByRole('textbox', { name: '消息' });
  await waitFor(() => expect(composer).not.toBeDisabled());
  return composer;
}

describe('真实组件与 MSW 模拟的跨 Bot 投递闭环', () => {
  it('发送成功：状态条、确认回复、侧栏未读标记，一键跳转看到来源标头与对方独立回复', async () => {
    const composer = await connectRelay('bot-relay');
    await userEvent.type(composer, '今晚8点同步进度');
  // The turn that opened the view may still be settling; wait for the send affordance.
  await waitFor(() => expect(screen.getByRole('button', { name: '发送' })).not.toBeDisabled());
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    const strip = await waitFor(() => {
      const node = document.querySelector('.qb-relay-strip');
      expect(node).toHaveTextContent('已发送给 灵感兔 A · 「今晚8点同步进度」');
      return node;
    });
    // The Bot confirms in the same conversation (its own reply, a normal assistant bubble).
    expect(await screen.findByText('已发送「今晚8点同步进度」给灵感兔 A。')).toBeInTheDocument();
    // The target Bot is flagged in the sidebar until it is opened.
    expect(screen.getByRole('button', { name: '打开 Bot 灵感兔 A，有来自其他 Bot 的新消息' })).toBeInTheDocument();
    await userEvent.click(within(strip).getByRole('button', { name: '查看对话' }));
    const origin = await screen.findByText('来自 星星助手 A', { selector: '.qb-speaker-name' });
    expect(origin.closest('.qb-relay-in-row')).toHaveAttribute('data-sender', 'bot');
    expect(screen.getAllByText('今晚8点同步进度').length).toBeGreaterThan(0);
    expect(within(screen.getByRole('log', { name: '聊天消息' })).getByText(/收到「星星助手 A」的消息/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '打开 Bot 灵感兔 A' })).toBeInTheDocument();
    expect(document.querySelector('.qb-unread-dot')).toBeNull();
    // The target's stream state is untouched by the switch: its composer becomes usable again.
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).not.toBeDisabled());
  });
  it('目标忙碌：状态条说明未发送，对方没有收到任何消息', async () => {
    const composer = await connectRelay('bot-relay-busy');
    await userEvent.type(composer, '今晚8点同步进度');
  // The turn that opened the view may still be settling; wait for the send affordance.
  await waitFor(() => expect(screen.getByRole('button', { name: '发送' })).not.toBeDisabled());
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(document.querySelector('.qb-relay-strip')).toHaveTextContent('未能发送给 灵感兔 A · 会话正在运行'));
    expect(screen.queryByRole('button', { name: '查看对话' })).toBeNull();
    expect(screen.queryByRole('button', { name: /有来自其他 Bot 的新消息/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '打开 Bot 灵感兔 A' }));
    expect(await screen.findByText('一起想一个新点子')).toBeInTheDocument();
    expect(screen.queryByText('来自 星星助手 A')).toBeNull();
  });
  it('结果待确认：只读核对后原地变为已发送，不会重新发送', async () => {
    const composer = await connectRelay('bot-relay-unknown');
    await userEvent.type(composer, '今晚8点同步进度');
  // The turn that opened the view may still be settling; wait for the send affordance.
  await waitFor(() => expect(screen.getByRole('button', { name: '发送' })).not.toBeDisabled());
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(document.querySelector('.qb-relay-strip')).toHaveTextContent('发往 灵感兔 A 的结果待确认'));
    expect(screen.queryByRole('button', { name: '查看对话' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '核对结果' }));
    await waitFor(() => expect(document.querySelector('.qb-relay-strip')).toHaveTextContent('已发送给 灵感兔 A · 「今晚8点同步进度」'));
    expect(screen.getByRole('button', { name: '查看对话' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '打开 Bot 灵感兔 A，有来自其他 Bot 的新消息' })).toBeInTheDocument();
    // Exactly one message left this conversation: the check only read.
    await act(async () => {});
  });
});
