import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetMockState, setScenario } from '../mocks/handlers.js';
import { server } from './mock-server.js';
import { connectApp, observeHttp, openExistingBot, restoreUiTimers, useUiTimers } from './msw-ui-helper.jsx';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => { resetMockState(); useUiTimers(); });
afterEach(() => { server.resetHandlers(); cleanup(); resetMockState(); restoreUiTimers(); vi.restoreAllMocks(); });
afterAll(() => server.close());

const user = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTimeAsync });
const messageIds = () => [...screen.getByRole('log', { name: '聊天消息' }).querySelectorAll('[data-message-id]')].map(element => element.dataset.messageId);

async function openDeleteDialog(events, bot) {
  fireEvent.contextMenu(screen.getByRole('button', { name: `打开 Bot ${bot.name}` }), { clientX: 160, clientY: 240 });
  await events.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: '删除 Bot', exact: true }));
}

describe('App通过MSW归档已有Bot', () => {
  it('取消确认不发DELETE；确认当前Bot仅发一次精确归档并移除消息视图', async () => {
    const requests = observeHttp();
    const events = user();
    const { bots, revision } = await connectApp(requests, events);
    const bot = bots[0];
    const { history, stream } = await openExistingBot(bot, requests, events);
    expect(messageIds()).toEqual(history.map(message => message.id));
    await openDeleteDialog(events, bot);
    await events.click(within(screen.getByRole('dialog')).getByRole('button', { name: '取消' }));
    expect(requests.filter(request => request.method === 'DELETE')).toHaveLength(0);
    expect(messageIds()).toEqual(history.map(message => message.id));
    expect(stream.signal.aborted).toBe(false);

    await openDeleteDialog(events, bot);
    await events.click(screen.getByRole('button', { name: '确认删除' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const deletes = requests.filter(request => request.method === 'DELETE');
    expect(deletes).toHaveLength(1);
    expect(deletes[0]).toMatchObject({ path: `/api/bots/${encodeURIComponent(bot.id)}`, revision, body: {}, status: 200, responseRevision: revision, data: { botId: bot.id, archived: true } });
    expect(screen.queryByRole('button', { name: `打开 Bot ${bot.name}` })).toBeNull();
    expect(screen.queryByRole('log', { name: '聊天消息' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: '消息' })).toBeNull();
    expect(stream.signal.aborted).toBe(true);
    expect(requests.filter(request => request.method === 'POST' && request.path.endsWith('/session'))).toHaveLength(0);
  });

  it('归档非当前Bot不打断正在运行的Session或重建stream，原会话继续接收回复', async () => {
    resetMockState('slow-reply');
    const requests = observeHttp();
    const events = user();
    const { bots, revision } = await connectApp(requests, events);
    const [current, other] = bots;
    const { input, path, stream } = await openExistingBot(current, requests, events);
    await events.type(input, '保持当前轮{Enter}');
    await waitFor(() => expect(requests.find(request => request.path === `${path}/messages` && request.method === 'POST')?.status).toBe(202));
    expect(screen.getByRole('button', { name: '打断对话' })).not.toBeDisabled();
    await openDeleteDialog(events, other);
    await events.click(screen.getByRole('button', { name: '确认删除' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(requests.filter(request => request.method === 'DELETE')).toEqual([expect.objectContaining({ path: `/api/bots/${encodeURIComponent(other.id)}`, revision, data: { botId: other.id, archived: true } })]);
    expect(screen.getByRole('button', { name: `打开 Bot ${current.name}` })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: '打断对话' })).not.toBeDisabled();
    expect(stream.signal.aborted).toBe(false);

    setScenario('normal');
    await act(() => vi.advanceTimersByTimeAsync(1800));
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled();
    const firstSend = requests.find(request => request.path === `${path}/messages` && request.method === 'POST');
    expect(messageIds()).toContain(firstSend.data.userMessage.id);
    const replies = [...screen.getByRole('log', { name: '聊天消息' }).querySelectorAll('.bt-astack[data-message-id]')];
    expect(replies.at(-1)).toHaveTextContent('这是一条合成回复。不会调用任何云服务。');
    expect(replies.at(-1).querySelector('[aria-busy="true"]')).toBeNull();
    await events.type(input, '归档后继续{Enter}');
    await waitFor(() => expect(requests.filter(request => request.path === `${path}/messages` && request.method === 'POST')).toHaveLength(2));
    await act(() => vi.advanceTimersByTimeAsync(180));
    expect(requests.filter(request => request.path.endsWith('/cancel'))).toHaveLength(0);
    expect(requests.filter(request => request.path.endsWith('/stream'))).toEqual([stream]);
    expect(requests.filter(request => request.path.endsWith('/session'))).toEqual([expect.objectContaining({ method: 'GET', path: `/api/bots/${encodeURIComponent(current.id)}/session` })]);
    expect(requests.filter(request => request.method === 'POST' && request.path.endsWith('/messages')).map(request => ({ path: request.path, body: request.body, revision: request.revision }))).toEqual([
      { path: `${path}/messages`, body: { formData: true }, revision },
      { path: `${path}/messages`, body: { formData: true }, revision },
    ]);
  });
});
