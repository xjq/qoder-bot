import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from '../App.jsx';

const work = { id: '11111111-1111-4111-8111-111111111111', name: '工作' };
const study = { id: '22222222-2222-4222-8222-222222222222', name: '学习' };
const avatar = { shape: 'star', color: 'blue' };
let bots, calls, revision, update, streamController;
const json = (value, status = 200, rev = revision) => Response.json(value, { status, headers: { 'X-QoderBot-Revision': rev } });
const deferred = () => { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; };

beforeEach(() => {
  revision = 'r'; calls = []; update = null; streamController = null;
  bots = [{ id: 'a', name: '助手甲', avatar, group: null }, { id: 'b', name: '助手乙', avatar, group: work }];
  vi.stubGlobal('fetch', async (url, options = {}) => {
    const path = new URL(url).pathname, method = options.method || 'GET';
    const body = options.body ? JSON.parse(options.body) : undefined;
    calls.push({ path, method, body, signal: options.signal, revision: options.headers.get('X-QoderBot-Revision') });
    if (path === '/api/config') {
      if (method === 'POST') revision = 'r2';
      return json({ configured: true, revision, sync: { status: 'ready', lastSyncedAt: null } });
    }
    if (path === '/api/environment/default') return json({ environment: { id: 'env' } });
    if (path === '/api/bots') return json({ items: bots, nextPage: null, cache: { source: 'cloud', stale: false, syncedAt: null } });
    if (path.endsWith('/group/check')) return json({ bot: bots.find(item => item.id === path.split('/')[3]), archived: false, confirmed: true });
    if (path.endsWith('/group')) {
      if (update) return update(body);
      const bot = { ...bots.find(item => item.id === path.split('/')[3]), group: body.group };
      bots = bots.map(item => item.id === bot.id ? bot : item);
      return json({ bot });
    }
    if (/^\/api\/bots\/[^/]+$/.test(path)) return json({ bot: bots.find(item => item.id === path.split('/')[3]), archived: false });
    const session = { id: 's', botId: 'a', environmentId: 'env', status: 'idle', archived: false };
    if (path.endsWith('/session') || path === '/api/sessions/s') return json({ session });
    if (path.endsWith('/messages')) return json({ session, items: [{ id: 'history', sessionId: 's', role: 'assistant', text: '保留的历史', createdAt: null }], nextPage: null, latestEventId: 'history' });
    if (path.endsWith('/stream')) return new Response(new ReadableStream({ start(controller) {
      streamController = controller;
      controller.enqueue(new TextEncoder().encode('event: qoderbot\ndata: {"type":"ready","sessionId":"s"}\n\n'));
    } }), { headers: { 'Content-Type': 'text/event-stream', 'X-QoderBot-Revision': revision } });
    throw new Error(`Unexpected ${method} ${path}`);
  });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function openMove(name = '助手甲') {
  await screen.findByRole('button', { name: `打开 Bot ${name}` });
  fireEvent.contextMenu(screen.getByRole('button', { name: `打开 Bot ${name}` }), { clientX: 160, clientY: 240 });
  await userEvent.click(screen.getByRole('menuitem', { name: '移至…' }));
  return screen.getByRole('dialog', { name: '移至分组' });
}

it('creates a group only through moving a Bot, and cancels without any cloud write', async () => {
  render(<App />);
  await screen.findByRole('button', { name: '新建 Bot' });
  expect(screen.queryByRole('button', { name: '新建分组' })).toBeNull();
  const dialog = await openMove();
  await userEvent.click(within(dialog).getByRole('button', { name: '创建新分组…' }));
  await userEvent.type(within(dialog).getByLabelText('分组名称'), '新组');
  await userEvent.click(within(dialog).getByRole('button', { name: '取消' }));
  expect(screen.queryByRole('region', { name: '分组 新组' })).toBeNull();
  expect(calls.filter(call => call.method === 'POST' && call.path.endsWith('/group'))).toHaveLength(0);
});

it('publishes the first member before displaying a new group, with no empty group after failure', async () => {
  const pending = deferred(); update = () => pending.promise;
  render(<App />);
  const dialog = await openMove();
  await userEvent.click(within(dialog).getByRole('button', { name: '创建新分组…' }));
  await userEvent.type(within(dialog).getByLabelText('分组名称'), '  新组  ');
  await userEvent.click(within(dialog).getByRole('button', { name: '创建并移入' }));
  expect(screen.queryByRole('region', { name: '分组 新组' })).toBeNull();
  expect(calls.filter(call => call.path.endsWith('/group'))).toEqual([expect.objectContaining({ method: 'POST', path: '/api/bots/a/group', body: { group: { id: expect.any(String), name: '新组' } } })]);
  pending.resolve(json({ error: { code: 'CLOUD_FORBIDDEN', retryable: false } }, 403));
  expect(await screen.findByRole('alert')).toHaveTextContent('云端拒绝访问');
  expect(screen.queryByRole('region', { name: '分组 新组' })).toBeNull();
  expect(within(screen.getByRole('region', { name: '分组 未分组' })).getByRole('button', { name: '打开 Bot 助手甲' })).toBeInTheDocument();
});

it('moves through the menu without switching the selected Bot, clearing drafts, or rebuilding SSE', async () => {
  render(<App />);
  await userEvent.click(await screen.findByRole('button', { name: '打开 Bot 助手甲' }));
  await within(screen.getByRole('log', { name: '聊天消息' })).findByText('保留的历史');
  await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).not.toBeDisabled());
  await userEvent.type(screen.getByRole('textbox', { name: '消息' }), '保留草稿');
  const stream = calls.find(call => call.path.endsWith('/stream'));
  const dialog = await openMove();
  await userEvent.click(within(dialog).getByRole('button', { name: '移至 工作' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  const moved = within(screen.getByRole('region', { name: '分组 工作' })).getByRole('button', { name: '打开 Bot 助手甲' });
  expect(moved).toHaveAttribute('aria-current', 'page');
  expect(within(screen.getByRole('log', { name: '聊天消息' })).getByText('保留的历史')).toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: '消息' })).toHaveValue('保留草稿');
  expect(stream.signal.aborted).toBe(false);
  expect(calls.filter(call => call.path.endsWith('/stream'))).toHaveLength(1);
  expect(calls.filter(call => call.path.endsWith('/session'))).toHaveLength(1);
  expect(calls.filter(call => call.path.endsWith('/cancel'))).toHaveLength(0);
});

it('accepts internal dragging onto a collapsed group, and removes a group when its last member moves out', async () => {
  bots.push({ id: 'c', name: '助手丙', avatar, group: study });
  render(<App />);
  const source = await screen.findByRole('button', { name: '打开 Bot 助手丙' });
  await userEvent.click(screen.getByRole('button', { name: '展开或收起分组 工作' }));
  const transfer = { setData: vi.fn(), getData: vi.fn(), effectAllowed: '', dropEffect: '' };
  fireEvent.dragStart(source, { dataTransfer: transfer });
  fireEvent.dragOver(screen.getByRole('region', { name: '分组 工作' }), { dataTransfer: transfer });
  fireEvent.drop(screen.getByRole('region', { name: '分组 工作' }), { dataTransfer: transfer });
  await waitFor(() => expect(calls.filter(call => call.path.endsWith('/group'))).toHaveLength(1));
  expect(calls.find(call => call.path.endsWith('/group')).body).toEqual({ group: work });
  await waitFor(() => expect(screen.queryByRole('region', { name: '分组 学习' })).toBeNull());
  await userEvent.click(screen.getByRole('button', { name: '展开或收起分组 工作' }));
  expect(within(screen.getByRole('region', { name: '分组 工作' })).getByRole('button', { name: '打开 Bot 助手丙' })).toBeInTheDocument();
});

it('ignores external drops and same-group drags without a write', async () => {
  render(<App />);
  const source = await screen.findByRole('button', { name: '打开 Bot 助手乙' });
  const target = screen.getByRole('region', { name: '分组 工作' });
  const transfer = { setData: vi.fn(), getData: () => 'a', effectAllowed: '', dropEffect: '' };
  fireEvent.drop(target, { dataTransfer: transfer });
  fireEvent.dragStart(source, { dataTransfer: transfer });
  fireEvent.drop(target, { dataTransfer: transfer });
  expect(calls.filter(call => call.path.endsWith('/group'))).toHaveLength(0);
});

it('uncertain moves retain the old location and use precise read-only confirmation, never resubmit', async () => {
  update = () => json({ error: { code: 'UPDATE_OUTCOME_UNKNOWN', retryable: false } }, 502);
  render(<App />);
  const dialog = await openMove();
  await userEvent.click(within(dialog).getByRole('button', { name: '移至 工作' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/待确认/);
  expect(within(screen.getByRole('region', { name: '分组 未分组' })).getByRole('button', { name: '打开 Bot 助手甲' })).toBeInTheDocument();
  expect(within(dialog).getByRole('button', { name: '移至 工作' })).toBeDisabled();
  bots[0] = { ...bots[0], group: work };
  await userEvent.click(within(dialog).getByRole('button', { name: '核对分组' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(within(screen.getByRole('region', { name: '分组 工作' })).getByRole('button', { name: '打开 Bot 助手甲' })).toBeInTheDocument();
  expect(calls.filter(call => call.path.endsWith('/group'))).toHaveLength(1);
  expect(calls.filter(call => call.path === '/api/bots/a/group/check' && call.method === 'POST')).toHaveLength(1);
});

it('creates a populated group and moves its final member back to ungrouped', async () => {
  render(<App />);
  let dialog = await openMove();
  await userEvent.click(within(dialog).getByRole('button', { name: '创建新分组…' }));
  await userEvent.type(within(dialog).getByLabelText('分组名称'), '新组');
  await userEvent.click(within(dialog).getByRole('button', { name: '创建并移入' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(within(screen.getByRole('region', { name: '分组 新组' })).getByRole('button', { name: '打开 Bot 助手甲' })).toBeInTheDocument();
  dialog = await openMove();
  await userEvent.click(within(dialog).getByRole('button', { name: '移至未分组' }));
  await waitFor(() => expect(screen.queryByRole('region', { name: '分组 新组' })).toBeNull());
  expect(calls.filter(call => call.path.endsWith('/group')).map(call => call.body.group)).toEqual([{ id: expect.any(String), name: '新组' }, null]);
});

it.each(['未分组', 'a'.repeat(51), 'a\u0085b', '\ud800'])('refuses an invalid new group name %j before sending a write', async name => {
  render(<App />);
  const dialog = await openMove();
  await userEvent.click(within(dialog).getByRole('button', { name: '创建新分组…' }));
  fireEvent.change(within(dialog).getByLabelText('分组名称'), { target: { value: name } });
  expect(within(dialog).getByRole('button', { name: '创建并移入' })).toBeDisabled();
  expect(calls.filter(call => call.path.endsWith('/group'))).toHaveLength(0);
});

it('allows moving a running Bot while keeping its archive action disabled', async () => {
  render(<App />);
  await userEvent.click(await screen.findByRole('button', { name: '打开 Bot 助手甲' }));
  await within(screen.getByRole('log', { name: '聊天消息' })).findByText('保留的历史');
  await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).not.toBeDisabled());
  act(() => streamController.enqueue(new TextEncoder().encode('event: qoderbot\ndata: {"type":"session.status","sessionId":"s","status":"running","archived":false}\n\n')));
  await screen.findByRole('button', { name: '打断对话' });
  fireEvent.contextMenu(screen.getByRole('button', { name: `打开 Bot 助手甲` }), { clientX: 160, clientY: 240 });
  expect(screen.getByRole('menuitem', { name: '删除 Bot' })).toBeDisabled();
  expect(screen.getByRole('menuitem', { name: '移至…' })).not.toBeDisabled();
  await userEvent.click(screen.getByRole('menuitem', { name: '移至…' }));
  await userEvent.click(screen.getByRole('button', { name: '移至 工作' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByRole('button', { name: '打断对话' })).toBeInTheDocument();
  expect(calls.filter(call => call.path.endsWith('/cancel'))).toHaveLength(0);
});

it('ignores a late move response after changing PAT without polluting the new identity', async () => {
  const pending = deferred(); update = () => pending.promise;
  render(<App />);
  const dialog = await openMove();
  await userEvent.click(within(dialog).getByRole('button', { name: '移至 工作' }));
  // The request survives transport cancellation to exercise the revision guard.
  const previousFetch = globalThis.fetch;
  bots = [{ id: 'a', name: '新身份助手', avatar, group: study }];
  vi.stubGlobal('fetch', async (url, options = {}) => {
    if (new URL(url).pathname === '/api/config') { revision = 'r2'; return json({ configured: true, revision, sync: { status: 'ready' } }); }
    return previousFetch(url, options);
  });
  await userEvent.click(within(dialog).getByRole('button', { name: '取消' }));
  await userEvent.click(screen.getByRole('button', { name: '设置' }));
  await userEvent.click(screen.getByRole('menuitem', { name: '更新 PAT' }));
  await userEvent.type(screen.getByLabelText('Qoder PAT'), 'candidate');
  await userEvent.click(screen.getByRole('button', { name: '更新连接' }));
  await screen.findByRole('button', { name: '打开 Bot 新身份助手' });
  await act(() => pending.resolve(json({ bot: { id: 'a', name: '助手甲', avatar, group: work } }, 200, 'r')));
  expect(screen.queryByRole('region', { name: '分组 工作' })).toBeNull();
  expect(screen.getByRole('region', { name: '分组 学习' })).toBeInTheDocument();
});
