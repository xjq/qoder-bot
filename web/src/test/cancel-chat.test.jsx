import { act, cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetMockState, setScenario } from '../mocks/handlers.js';
import { server } from './mock-server.js';
import { apiRequest } from '../api.js';
import { connectApp, observeHttp, openExistingBot, restoreUiTimers, useUiTimers } from './msw-ui-helper.jsx';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => { resetMockState(); useUiTimers(); });
afterEach(() => { server.resetHandlers(); cleanup(); resetMockState(); restoreUiTimers(); vi.restoreAllMocks(); });
afterAll(() => server.close());

const rows = () => [...screen.getByRole('log', { name: '聊天消息' }).querySelectorAll('[data-message-id]')];

describe('App通过MSW打断当前对话', () => {
  it('首个字符前打断，真正idle后空临时回复不再显示生成状态', async () => {
    resetMockState('slow-reply');
    const requests = observeHttp();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTimeAsync });
    const { bots, revision } = await connectApp(requests, user);
    const { input, path } = await openExistingBot(bots[0], requests, user);
    await user.type(input, '早停{Enter}');
    await waitFor(() => expect(requests.find(request => request.path === `${path}/messages` && request.method === 'POST')?.status).toBe(202));
    await act(() => vi.advanceTimersByTimeAsync(350));
    expect(screen.getByText('正在生成…')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '打断对话' }));
    await waitFor(() => expect(requests.find(request => request.path === `${path}/cancel`)?.data.status).toBe('canceling'));
    await act(() => vi.advanceTimersByTimeAsync(80));
    await waitFor(() => expect(screen.getByRole('button', { name: '发送' })).toBeDisabled());
    expect(screen.queryByText('正在生成…')).toBeNull();
    expect(screen.getByRole('log').querySelector('[aria-busy="true"]')).toBeNull();
    const history = await apiRequest(`${path}/messages`, { revision });
    expect(history.items.some(message => message.text === '正在生成…')).toBe(false);
    expect(rows().filter(row => row.classList.contains('bt-astack')).map(row => row.dataset.messageId)).toEqual(history.items.filter(message => message.role === 'assistant').map(message => message.id));
    expect(screen.queryByText('已打断（未确认完整消息）')).toBeNull();
    setScenario('normal');
    await user.type(input, '早停后继续{Enter}');
    await waitFor(() => expect(requests.filter(request => request.path === `${path}/messages` && request.method === 'POST').at(-1)?.status).toBe(202));
    await act(() => vi.advanceTimersByTimeAsync(180));
    expect(rows().at(-1)).toHaveTextContent('这是一条合成回复。不会调用任何云服务。');
    const finishedIds = rows().map(row => row.dataset.messageId);
    await act(() => vi.advanceTimersByTimeAsync(1800));
    expect(rows().map(row => row.dataset.messageId)).toEqual(finishedIds);
    expect(screen.queryByText('正在生成…')).toBeNull();
    expect(requests.filter(request => request.path.endsWith('/stream'))).toHaveLength(1);
  });
  it('slow-reply提供中途打断窗口，HTTP确认不能提前解锁，idle后同一Session继续且旧计时器不串轮', async () => {
    resetMockState('slow-reply');
    const requests = observeHttp();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTimeAsync });
    const { bots, revision } = await connectApp(requests, user);
    const { input, session, path, history, stream } = await openExistingBot(bots[0], requests, user);
    const initialIds = history.map(message => message.id);
    await user.type(input, '打断这一轮{Enter}');
    await waitFor(() => expect(requests.find(request => request.path === `${path}/messages` && request.method === 'POST')?.status).toBe(202));
    const firstSend = requests.find(request => request.path === `${path}/messages` && request.method === 'POST');
    expect(firstSend.data.sessionId).toBe(session.id);
    await act(() => vi.advanceTimersByTimeAsync(180));
    expect(screen.getByRole('button', { name: '打断对话' })).not.toBeDisabled();
    expect(rows().map(row => row.dataset.messageId)).toEqual([...initialIds, firstSend.data.userMessage.id]);
    await act(() => vi.advanceTimersByTimeAsync(420));
    const partial = rows().find(row => row.classList.contains('bt-astack') && !initialIds.includes(row.dataset.messageId));
    expect(partial).toHaveTextContent('这是一条合成回复。');
    expect(partial.querySelector('[aria-busy="true"]')).not.toBeNull();
    const canceledMessageId = partial.dataset.messageId;

    await user.click(screen.getByRole('button', { name: '打断对话' }));
    await waitFor(() => expect(requests.find(request => request.path === `${path}/cancel`)?.data).toEqual({ sessionId: session.id, status: 'canceling' }));
    await waitFor(() => expect(requests.filter(request => request.path === path && request.method === 'GET').at(-1)?.data.session.status).toBe('running'));
    expect(screen.getByRole('button', { name: '正在打断' })).toBeDisabled();
    expect(input).toBeDisabled();
    expect(screen.queryByRole('button', { name: '发送' })).toBeNull();
    setScenario('normal');
    await act(() => vi.advanceTimersByTimeAsync(79));
    expect(screen.getByRole('button', { name: '正在打断' })).toBeDisabled();
    await act(() => vi.advanceTimersByTimeAsync(1));
    await waitFor(() => expect(screen.getByRole('button', { name: '发送' })).toBeDisabled());
    expect(requests.filter(request => request.path === path && request.method === 'GET').at(-1).data.session).toMatchObject({ id: session.id, status: 'idle' });
    expect(input).not.toBeDisabled();
    expect(partial).toHaveTextContent(/^这是一条合成回复。$/);
    expect(partial.querySelector('[aria-busy="true"]')).toBeNull();
    expect(screen.queryByText('已打断（未确认完整消息）')).toBeNull();

    await user.type(input, '继续下一轮');
    expect(screen.getByRole('button', { name: '发送' })).not.toBeDisabled();
    await user.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(requests.filter(request => request.path === `${path}/messages` && request.method === 'POST').at(-1)?.status).toBe(202));
    await act(() => vi.advanceTimersByTimeAsync(180));
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled();
    const continuedReply = rows().at(-1);
    expect(continuedReply.dataset.messageId).not.toBe(canceledMessageId);
    expect(continuedReply).toHaveTextContent('这是一条合成回复。不会调用任何云服务。');
    const finishedIds = rows().map(row => row.dataset.messageId);
    // Cross every deadline of the canceled slow round; none may append, complete or change status.
    await act(() => vi.advanceTimersByTimeAsync(1800));
    expect(rows().map(row => row.dataset.messageId)).toEqual(finishedIds);
    expect(rows().find(row => row.dataset.messageId === canceledMessageId)).toHaveTextContent(/^这是一条合成回复。$/);
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled();
    expect(stream.signal.aborted).toBe(false);
    expect(requests.filter(request => request.path.endsWith('/stream'))).toEqual([stream]);
    expect(requests.filter(request => request.method === 'POST').map(request => ({ path: request.path, body: request.body }))).toEqual([
      { path: '/api/config', body: { pat: 'demo-pat-a' } },
      { path: '/api/environment/default', body: {} },
      { path: `${path}/messages`, body: { formData: true } },
      { path: `${path}/cancel`, body: {} },
      { path: `${path}/messages`, body: { formData: true } },
    ]);
    expect(requests.filter(request => request.method === 'POST' && request.path.endsWith('/session'))).toHaveLength(0);
    expect(requests.filter(request => request.path.startsWith('/api/sessions/')).every(request => request.path.startsWith(`${path}/`) || request.path === path)).toBe(true);
    expect(requests.filter(request => !request.path.startsWith('/api/config')).every(request => request.revision === revision)).toBe(true);
  });
});
