import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from '../App.jsx';

const work = { id: '11111111-1111-4111-8111-111111111111', name: '工作' };
const avatar = { shape: 'star', color: 'blue' };
let bots, calls, revision, rename, check, list, group, detail, streamController;
const json = (value, status = 200, rev = revision) => Response.json(value, { status, headers: { 'X-QoderBot-Revision': rev } });
const deferred = () => { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; };
const writes = () => calls.filter(call => call.path.endsWith('/name'));

beforeEach(() => {
  revision = 'r'; calls = []; rename = check = list = group = detail = null; streamController = null;
  bots = [{ id: 'a', name: '助手甲', avatar, group: null, welcomeEnabled: true }, { id: 'b', name: '助手乙', avatar, group: work }];
  vi.stubGlobal('fetch', async (url, options = {}) => {
    const path = new URL(url).pathname, method = options.method || 'GET';
    const body = options.body ? JSON.parse(options.body) : undefined;
    calls.push({ path, method, body, signal: options.signal, revision: options.headers.get('X-QoderBot-Revision') });
    if (path === '/api/config') {
      if (method === 'POST') revision = 'r2';
      return json({ configured: true, revision, sync: { status: 'ready', lastSyncedAt: null } });
    }
    if (path === '/api/environment/default') return json({ environment: { id: 'env' } });
    if (path === '/api/bots') return list ? list() : json({ items: bots, nextPage: null });
    const bot = bots.find(item => item.id === path.split('/')[3]);
    if (path.endsWith('/name/check')) return check ? check(body) : json({ bot, archived: false, confirmed: true });
    if (path.endsWith('/name')) {
      if (rename) return rename(body);
      const updated = { ...bot, name: body.name };
      bots = bots.map(item => item.id === updated.id ? updated : item);
      return json({ bot: updated });
    }
    if (path.endsWith('/group')) {
      if (group) return group(body);
      const updated = { ...bot, group: body.group };
      bots = bots.map(item => item.id === updated.id ? updated : item);
      return json({ bot: updated });
    }
    if (path.endsWith('/group/check')) return json({ bot, archived: false, confirmed: false });
    if (/^\/api\/bots\/[^/]+$/.test(path)) return detail ? detail(method) : json({ bot, archived: false });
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

async function edit(name = '助手甲') {
  await screen.findByRole('button', { name: `打开 Bot ${name}` });
  fireEvent.contextMenu(screen.getByRole('button', { name: `打开 Bot ${name}` }), { clientX: 160, clientY: 240 });
  await userEvent.click(screen.getByRole('menuitem', { name: '重命名' }));
  return screen.getByRole('textbox', { name: `重命名 Bot ${name}` });
}
async function submit(name = '新名字', before = '助手甲') {
  const input = await edit(before);
  fireEvent.change(input, { target: { value: name } });
  fireEvent.keyDown(input, { key: 'Enter' });
  return input;
}
async function chat() {
  await userEvent.click(await screen.findByRole('button', { name: '打开 Bot 助手甲' }));
  await screen.findByText('保留的历史');
  await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).not.toBeDisabled());
  await userEvent.type(screen.getByRole('textbox', { name: '消息' }), '保留草稿');
  return calls.find(call => call.path.endsWith('/stream'));
}

it('focuses and selects the inline name without nesting input in a button or opening a dialog', async () => {
  render(<StrictMode><App /></StrictMode>);
  const input = await edit();
  expect(input).toHaveFocus();
  expect(input.selectionStart).toBe(0);
  expect(input.selectionEnd).toBe(3);
  expect(input.closest('button')).toBeNull();
  expect(input.closest('.bt-row')).not.toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(input.closest('.qb-bot-row')).toHaveAttribute('draggable', 'false');
});

it.each(['Enter', 'blur'])('saves by %s, trims, and sends only name exactly once', async trigger => {
  const pending = deferred(); rename = () => pending.promise;
  render(<App />);
  const input = await edit();
  fireEvent.change(input, { target: { value: '  新名字  ' } });
  if (trigger === 'Enter') fireEvent.keyDown(input, { key: 'Enter' });
  fireEvent.blur(input);
  expect(writes()).toEqual([expect.objectContaining({ path: '/api/bots/a/name', method: 'POST', body: { name: '新名字' }, revision: 'r' })]);
  await act(async () => pending.resolve(json({ bot: { ...bots[0], name: '新名字' } })));
  expect(await screen.findByRole('button', { name: '打开 Bot 新名字' })).toBeInTheDocument();
  expect(writes()).toHaveLength(1);
});

it('does not save IME confirmation Enter, including keyCode 229 after compositionend', async () => {
  render(<App />);
  const input = await edit();
  fireEvent.change(input, { target: { value: '中文新名' } });
  fireEvent.compositionStart(input);
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
  fireEvent.compositionEnd(input);
  fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
  expect(writes()).toHaveLength(0);
  expect(input).toBeInTheDocument();
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(await screen.findByRole('button', { name: '打开 Bot 中文新名' })).toBeInTheDocument();
});

it('Escape cancels without a blur write and same trimmed name performs no request', async () => {
  render(<App />);
  let input = await edit();
  fireEvent.change(input, { target: { value: '不保存' } });
  fireEvent.keyDown(input, { key: 'Escape' });
  fireEvent.blur(input);
  expect(writes()).toHaveLength(0);
  input = await edit();
  fireEvent.change(input, { target: { value: ' 助手甲 ' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(screen.queryByRole('textbox', { name: /重命名/ })).toBeNull();
  expect(writes()).toHaveLength(0);
});

it.each(['   ', '😀'.repeat(101), 'a\u0085b', 'a\u0001b', '\ud800', '\udc00'])('rejects invalid names locally %j', async value => {
  render(<App />);
  const input = await edit();
  fireEvent.change(input, { target: { value } });
  fireEvent.keyDown(input, { key: 'Enter' });
  fireEvent.blur(input);
  expect(writes()).toHaveLength(0);
  expect(input.closest('.qb-bot-row').querySelector('[role="alert"]')).not.toBeNull();
});

it('counts Unicode code points, allowing 100 astral characters', async () => {
  render(<App />);
  await submit('😀'.repeat(100));
  expect(await screen.findByRole('button', { name: `打开 Bot ${'😀'.repeat(100)}` })).toBeInTheDocument();
  expect(writes()[0].body).toEqual({ name: '😀'.repeat(100) });
});

it('shows an explicit 403 on the old row, never retries on leaving, and allows explicit re-edit success', async () => {
  rename = () => json({ error: { code: 'CLOUD_FORBIDDEN' } }, 403);
  render(<App />);
  const input = await submit();
  expect(await screen.findByRole('alert')).toHaveTextContent('云端拒绝访问');
  expect(screen.getByRole('button', { name: '打开 Bot 助手甲' })).toBeInTheDocument();
  fireEvent.blur(input);
  await userEvent.click(screen.getByRole('button', { name: '折叠或展开侧栏' }));
  await userEvent.click(screen.getByRole('button', { name: '折叠或展开侧栏' }));
  expect(writes()).toHaveLength(1);
  rename = null;
  const retry = await edit();
  expect(retry).toHaveValue('新名字');
  fireEvent.keyDown(retry, { key: 'Enter' });
  expect(await screen.findByRole('button', { name: '打开 Bot 新名字' })).toBeInTheDocument();
  expect(writes()).toHaveLength(2);
});

it('leaving a re-opened failed target never silently retries it; Enter is an explicit retry', async () => {
  rename = () => json({ error: { code: 'CLOUD_FORBIDDEN' } }, 403);
  render(<App />);
  await submit();
  await screen.findByRole('alert');
  const input = await edit();
  expect(input).toHaveValue('新名字');
  await userEvent.click(screen.getByRole('button', { name: '打开 Bot 助手乙' }));
  expect(writes()).toHaveLength(1);
  await edit();
  await userEvent.click(screen.getByRole('button', { name: '折叠或展开侧栏' }));
  await userEvent.click(screen.getByRole('button', { name: '折叠或展开侧栏' }));
  expect(writes()).toHaveLength(1);
  rename = null;
  const retry = await edit();
  fireEvent.keyDown(retry, { key: 'Enter' });
  expect(await screen.findByRole('button', { name: '打开 Bot 新名字' })).toBeInTheDocument();
  expect(writes()).toHaveLength(2);
});

it('changing a failed draft then clicking another Bot never resubmits until explicit Enter', async () => {
  rename = () => json({ error: { code: 'CLOUD_FORBIDDEN' } }, 403);
  render(<App />);
  await submit();
  await screen.findByRole('alert');
  const input = await edit();
  fireEvent.change(input, { target: { value: '修改后的草稿' } });
  await userEvent.click(screen.getByRole('button', { name: '打开 Bot 助手乙' }));
  expect(writes()).toHaveLength(1);
  expect(screen.getByRole('button', { name: '打开 Bot 助手乙' })).toHaveAttribute('aria-current', 'page');
  rename = null;
  const retry = await edit();
  expect(retry).toHaveValue('修改后的草稿');
  fireEvent.keyDown(retry, { key: 'Enter' });
  expect(await screen.findByRole('button', { name: '打开 Bot 修改后的草稿' })).toBeInTheDocument();
  expect(writes()).toHaveLength(2);
});

it.each(['network', 'proxy', 'unknown', 'malformed', 'incomplete', 'wrong-id', 'wrong-name'])('keeps old name and target for %s; only explicit read-only confirmation may succeed', async failure => {
  rename = () => {
    if (failure === 'network') throw new TypeError('synthetic offline');
    if (failure === 'proxy') return new Response('<html>proxy</html>', { status: 503, headers: { 'Content-Type': 'text/html' } });
    if (failure === 'unknown') return json({ error: { code: 'UPDATE_OUTCOME_UNKNOWN' } }, 502);
    if (failure === 'malformed') return new Response('{', { headers: { 'Content-Type': 'application/json' } });
    if (failure === 'incomplete') return json({ bot: { id: 'a', name: '新名字' } });
    return json({ bot: { ...bots[0], ...(failure === 'wrong-id' ? { id: 'other', name: '新名字' } : { name: '别名' }) } });
  };
  render(<App />);
  await submit();
  expect(await screen.findByRole('alert')).toHaveTextContent(/待确认/);
  expect(screen.getByRole('button', { name: '打开 Bot 助手甲' })).toBeInTheDocument();
  fireEvent.contextMenu(screen.getByRole('button', { name: `打开 Bot 助手甲` }), { clientX: 160, clientY: 240 });
  expect(screen.getByRole('menuitem', { name: '重命名' })).toBeDisabled();
  expect(screen.getByRole('menuitem', { name: '移至…' })).toBeDisabled();
  expect(screen.getByRole('menuitem', { name: '删除 Bot' })).toBeDisabled();
  await userEvent.keyboard('{Escape}');
  await userEvent.click(screen.getByRole('button', { name: '折叠或展开侧栏' }));
  await userEvent.click(screen.getByRole('button', { name: '折叠或展开侧栏' }));
  check = () => json({ bot: { ...bots[0], name: '新名字' }, archived: false, confirmed: true });
  await userEvent.click(screen.getByRole('button', { name: '核对重命名' }));
  expect(await screen.findByRole('button', { name: '打开 Bot 新名字' })).toBeInTheDocument();
  expect(writes()).toHaveLength(1);
  expect(calls.filter(call => call.path.endsWith('/name/check'))).toEqual([expect.objectContaining({ method: 'POST', body: { name: '新名字' }, revision: 'r' })]);
});

it.each([
  { confirmed: false, archived: false, id: 'a', name: '新名字' },
  { confirmed: true, archived: false, id: 'other', name: '新名字' },
  { confirmed: true, archived: false, id: 'a', name: '别名' },
  { confirmed: true, id: 'a', name: '新名字' },
])('does not unlock or publish an unconfirmed check %#', async observation => {
  rename = () => json({ error: { code: 'UPDATE_OUTCOME_UNKNOWN' } }, 502);
  check = () => json({ ...observation, bot: { ...bots[0], id: observation.id, name: observation.name } });
  render(<App />);
  await submit();
  await userEvent.click(await screen.findByRole('button', { name: '核对重命名' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/未确认/);
  expect(screen.getByRole('button', { name: '打开 Bot 助手甲' })).toBeInTheDocument();
  fireEvent.contextMenu(screen.getByRole('button', { name: `打开 Bot 助手甲` }), { clientX: 160, clientY: 240 });
  expect(screen.getByRole('menuitem', { name: '重命名' })).toBeDisabled();
  expect(writes()).toHaveLength(1);
});

it('an archived check removes the exact Bot and never repeats rename', async () => {
  rename = () => json({ error: { code: 'UPDATE_OUTCOME_UNKNOWN' } }, 502);
  check = () => json({ bot: bots[0], archived: true, confirmed: false });
  render(<App />);
  await submit();
  await userEvent.click(await screen.findByRole('button', { name: '核对重命名' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: '打开 Bot 助手甲' })).toBeNull());
  expect(screen.getByRole('button', { name: '打开 Bot 助手乙' })).toBeInTheDocument();
  expect(writes()).toHaveLength(1);
});

it('updates selected sidebar and chat title without changing session, history, draft, or live SSE', async () => {
  render(<App />);
  const stream = await chat();
  act(() => streamController.enqueue(new TextEncoder().encode('event: qoderbot\ndata: {"type":"session.status","sessionId":"s","status":"running","archived":false}\n\n')));
  await screen.findByRole('button', { name: '打断对话' });
  await submit();
  expect(await screen.findByRole('button', { name: '打开 Bot 新名字' })).toHaveAttribute('aria-current', 'page');
  // 顶部 Bot 胶囊随当前 Bot 重命名即时同步更新。
  expect(within(screen.getByRole('region', { name: '聊天区域' })).getByRole('button', { name: '新名字 属性' })).toBeInTheDocument();
  expect(screen.getByText('保留的历史')).toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: '消息' })).toHaveValue('保留草稿');
  expect(screen.getByRole('button', { name: '打断对话' })).toBeInTheDocument();
  expect(stream.signal.aborted).toBe(false);
  act(() => streamController.enqueue(new TextEncoder().encode('id: live\nevent: qoderbot\ndata: {"type":"message.complete","sessionId":"s","message":{"id":"live","sessionId":"s","role":"assistant","text":"重命名后流继续","images":[],"createdAt":null}}\n\n')));
  await screen.findByText('重命名后流继续');
  expect(calls.filter(call => call.path.endsWith('/stream'))).toHaveLength(1);
  expect(calls.filter(call => call.path.endsWith('/session'))).toHaveLength(1);
  expect(calls.filter(call => call.path.endsWith('/cancel'))).toHaveLength(0);
});

it('pending and unknown do not block chatting, and other Bot edits never auto-select', async () => {
  const pending = deferred(); rename = () => pending.promise;
  render(<App />);
  const stream = await chat();
  await submit('乙新名', '助手乙');
  expect(screen.getByRole('textbox', { name: '消息' })).not.toBeDisabled();
  await act(async () => pending.resolve(json({ error: { code: 'UPDATE_OUTCOME_UNKNOWN' } }, 502)));
  expect(screen.getByRole('textbox', { name: '消息' })).not.toBeDisabled();
  rename = null;
  await submit('甲新名');
  expect(await screen.findByRole('button', { name: '打开 Bot 甲新名' })).toHaveAttribute('aria-current', 'page');
  check = () => json({ bot: { ...bots[1], name: '乙新名' }, archived: false, confirmed: true });
  await userEvent.click(screen.getByRole('button', { name: '核对重命名' }));
  expect(await screen.findByRole('button', { name: '打开 Bot 乙新名' })).not.toHaveAttribute('aria-current');
  expect(within(screen.getByRole('region', { name: '聊天区域' })).getByRole('button', { name: '甲新名 属性' })).toBeInTheDocument();
  expect(stream.signal.aborted).toBe(false);
  expect(screen.getByRole('textbox', { name: '消息' })).toHaveValue('保留草稿');
});

it('ignores an old list arriving after concurrent rename and group successes', async () => {
  const stale = structuredClone(bots), pendingList = deferred(), pendingMove = deferred();
  list = () => json({ items: bots, nextPage: 'more' });
  render(<App />);
  await screen.findByRole('button', { name: '打开 Bot 助手甲' });
  list = () => json({ error: { code: 'CLOUD_ERROR' } }, 502);
  await userEvent.click(screen.getByRole('button', { name: '加载更多 Bot' }));
  await screen.findByRole('alert');
  list = () => pendingList.promise;
  await userEvent.click(screen.getByRole('button', { name: '刷新列表' }));
  group = () => pendingMove.promise;
  fireEvent.contextMenu(screen.getByRole('button', { name: `打开 Bot 助手乙` }), { clientX: 160, clientY: 240 });
  await userEvent.click(screen.getByRole('menuitem', { name: '移至…' }));
  await userEvent.click(screen.getByRole('button', { name: '移至未分组' }));
  await userEvent.click(screen.getByRole('button', { name: '取消' }));
  await submit();
  await screen.findByRole('button', { name: '打开 Bot 新名字' });
  await act(async () => pendingMove.resolve(json({ bot: { ...bots[1], group: null } })));
  await act(async () => pendingList.resolve(json({ items: stale, nextPage: null })));
  expect(screen.getByRole('button', { name: '打开 Bot 新名字' })).toBeInTheDocument();
  expect(within(screen.getByRole('region', { name: '分组 未分组' })).getByRole('button', { name: '打开 Bot 助手乙' })).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: '分组 工作' })).toBeNull();
});

it('aborts and ignores late rename after new PAT even with the same Bot id', async () => {
  const pending = deferred(); rename = () => pending.promise;
  render(<App />);
  await submit();
  const request = writes()[0];
  bots = [{ id: 'a', name: '新身份助手', avatar, group: work }];
  await userEvent.click(screen.getByRole('button', { name: '设置' }));
  await userEvent.click(screen.getByRole('menuitem', { name: '更新 PAT' }));
  await userEvent.type(screen.getByLabelText('Qoder PAT'), 'candidate');
  await userEvent.click(screen.getByRole('button', { name: '更新连接' }));
  await screen.findByRole('button', { name: '打开 Bot 新身份助手' });
  await act(async () => pending.resolve(json({ bot: { id: 'a', name: '新名字', avatar, group: null } }, 200, 'r')));
  expect(request.signal.aborted).toBe(true);
  expect(screen.getByRole('button', { name: '打开 Bot 新身份助手' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '核对重命名' })).toBeNull();
});

it('aborts and ignores late read-only check after new PAT', async () => {
  const pending = deferred();
  rename = () => json({ error: { code: 'UPDATE_OUTCOME_UNKNOWN' } }, 502);
  check = () => pending.promise;
  render(<App />);
  await submit();
  await userEvent.click(await screen.findByRole('button', { name: '核对重命名' }));
  const request = calls.find(call => call.path.endsWith('/name/check'));
  bots = [{ id: 'a', name: '新身份助手', avatar, group: work }];
  await userEvent.click(screen.getByRole('button', { name: '设置' }));
  await userEvent.click(screen.getByRole('menuitem', { name: '更新 PAT' }));
  await userEvent.type(screen.getByLabelText('Qoder PAT'), 'candidate');
  await userEvent.click(screen.getByRole('button', { name: '更新连接' }));
  await screen.findByRole('button', { name: '打开 Bot 新身份助手' });
  await act(async () => pending.resolve(json({ bot: { id: 'a', name: '新名字', avatar, group: null }, confirmed: true, archived: false }, 200, 'r')));
  expect(request.signal.aborted).toBe(true);
  expect(screen.getByRole('button', { name: '打开 Bot 新身份助手' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '核对重命名' })).toBeNull();
});

it('a late failed rename stays on its own row without replacing another Bot editor', async () => {
  const pending = deferred(); rename = () => pending.promise;
  render(<App />);
  await submit();
  const input = await edit('助手乙');
  fireEvent.change(input, { target: { value: '乙草稿名' } });
  await act(async () => pending.resolve(json({ error: { code: 'CLOUD_FORBIDDEN' } }, 403)));
  expect(input).toHaveFocus();
  expect(input).toHaveValue('乙草稿名');
  expect(input.closest('.qb-bot-row').querySelector('[role="alert"]')).toBeNull();
  expect(screen.getByRole('button', { name: '打开 Bot 助手甲' }).closest('.qb-bot-row').querySelector('[role="alert"]')).toHaveTextContent('云端拒绝访问');
  expect(writes()).toHaveLength(1);
});

it('a list read while outcome is unknown cannot publish or unlock the unconfirmed name', async () => {
  list = () => json({ items: bots, nextPage: 'more' });
  rename = () => json({ error: { code: 'UPDATE_OUTCOME_UNKNOWN' } }, 502);
  render(<App />);
  await submit();
  await screen.findByRole('button', { name: '核对重命名' });
  list = () => json({ error: { code: 'CLOUD_ERROR' } }, 502);
  await userEvent.click(screen.getByRole('button', { name: '加载更多 Bot' }));
  await screen.findByRole('button', { name: '刷新列表' });
  bots[0] = { ...bots[0], name: '新名字' };
  list = () => json({ items: bots, nextPage: null });
  await userEvent.click(screen.getByRole('button', { name: '刷新列表' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: '刷新列表' })).toBeNull());
  expect(screen.getByRole('button', { name: '打开 Bot 助手甲' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '打开 Bot 新名字' })).toBeNull();
  expect(screen.getByRole('button', { name: '核对重命名' })).toBeInTheDocument();
  expect(writes()).toHaveLength(1);
});

it('a failed check remains locked and allows only another explicit check', async () => {
  rename = () => json({ error: { code: 'UPDATE_OUTCOME_UNKNOWN' } }, 502);
  check = () => { throw new TypeError('synthetic offline'); };
  render(<App />);
  await submit();
  await userEvent.click(await screen.findByRole('button', { name: '核对重命名' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/无法核对/);
  fireEvent.contextMenu(screen.getByRole('button', { name: `打开 Bot 助手甲` }), { clientX: 160, clientY: 240 });
  expect(screen.getByRole('menuitem', { name: '重命名' })).toBeDisabled();
  await userEvent.keyboard('{Escape}');
  check = () => json({ bot: { ...bots[0], name: '新名字' }, archived: false, confirmed: true });
  await userEvent.click(screen.getByRole('button', { name: '核对重命名' }));
  expect(await screen.findByRole('button', { name: '打开 Bot 新名字' })).toBeInTheDocument();
  expect(writes()).toHaveLength(1);
  expect(calls.filter(call => call.path.endsWith('/name/check'))).toHaveLength(2);
});

it('pending rename disables move/archive and blocks drag even when dispatched directly', async () => {
  const pending = deferred(); rename = () => pending.promise;
  render(<App />);
  await submit();
  const source = screen.getByRole('button', { name: '打开 Bot 助手甲' });
  fireEvent.contextMenu(screen.getByRole('button', { name: `打开 Bot 助手甲` }), { clientX: 160, clientY: 240 });
  expect(screen.getByRole('menuitem', { name: '移至…' })).toBeDisabled();
  expect(screen.getByRole('menuitem', { name: '删除 Bot' })).toBeDisabled();
  expect(screen.getByRole('menuitem', { name: '重命名' })).toBeDisabled();
  const transfer = { setData: vi.fn(), effectAllowed: '', dropEffect: '' };
  fireEvent.dragStart(source, { dataTransfer: transfer });
  fireEvent.drop(screen.getByRole('region', { name: '分组 工作' }), { dataTransfer: transfer });
  expect(calls.filter(call => call.path.endsWith('/group'))).toHaveLength(0);
  await act(async () => pending.resolve(json({ bot: { ...bots[0], name: '新名字' } })));
});

it.each(['group', 'archive'])('cannot rename while same Bot has unknown %s', async operation => {
  render(<App />);
  await screen.findByRole('button', { name: '打开 Bot 助手甲' });
  fireEvent.contextMenu(screen.getByRole('button', { name: `打开 Bot 助手甲` }), { clientX: 160, clientY: 240 });
  if (operation === 'group') {
    group = () => json({ error: { code: 'UPDATE_OUTCOME_UNKNOWN' } }, 502);
    await userEvent.click(screen.getByRole('menuitem', { name: '移至…' }));
    await userEvent.click(screen.getByRole('button', { name: '移至 工作' }));
  } else {
    detail = () => json({ error: { code: 'DELETE_OUTCOME_UNKNOWN' } }, 502);
    await userEvent.click(screen.getByRole('menuitem', { name: '删除 Bot' }));
    await userEvent.click(screen.getByRole('button', { name: '确认删除' }));
  }
  await screen.findByRole('alert');
  await userEvent.click(screen.getByRole('button', { name: '取消' }));
  fireEvent.contextMenu(screen.getByRole('button', { name: `打开 Bot 助手甲` }), { clientX: 160, clientY: 240 });
  expect(screen.getByRole('menuitem', { name: '重命名' })).toBeDisabled();
  expect(writes()).toHaveLength(0);
});

it('cannot rename while the same Bot archive request is pending even after closing its dialog', async () => {
  const pending = deferred(); detail = () => pending.promise;
  render(<App />);
  await screen.findByRole('button', { name: '打开 Bot 助手甲' });
  fireEvent.contextMenu(screen.getByRole('button', { name: `打开 Bot 助手甲` }), { clientX: 160, clientY: 240 });
  await userEvent.click(screen.getByRole('menuitem', { name: '删除 Bot' }));
  await userEvent.click(screen.getByRole('button', { name: '确认删除' }));
  await userEvent.click(screen.getByRole('button', { name: '取消' }));
  fireEvent.contextMenu(screen.getByRole('button', { name: `打开 Bot 助手甲` }), { clientX: 160, clientY: 240 });
  expect(screen.getByRole('menuitem', { name: '重命名' })).toBeDisabled();
  await userEvent.keyboard('{Escape}');
  await act(async () => pending.resolve(json({ botId: 'a', archived: true })));
});

it.each(['__proto__', 'constructor', 'toString'])('opaque Bot id %s cannot alter initial name or bypass the pending rename lock', async id => {
  bots[0] = { ...bots[0], id };
  rename = () => json({ error: { code: 'UPDATE_OUTCOME_UNKNOWN' } }, 502);
  render(<App />);
  const input = await edit();
  expect(input).toHaveValue('助手甲');
  fireEvent.change(input, { target: { value: '新名字' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(await screen.findByRole('button', { name: '核对重命名' })).toBeInTheDocument();
  fireEvent.contextMenu(screen.getByRole('button', { name: `打开 Bot 助手甲` }), { clientX: 160, clientY: 240 });
  expect(screen.getByRole('menuitem', { name: '重命名' })).toBeDisabled();
  expect(writes()).toHaveLength(1);
});

it('dragging the editing Bot never moves it, and a fresh valid edit saves once on blur when folding', async () => {
  render(<App />);
  const input = await edit();
  fireEvent.change(input, { target: { value: '折叠时保存' } });
  const transfer = { setData: vi.fn(), effectAllowed: '', dropEffect: '' };
  fireEvent.dragStart(input.closest('.qb-bot-row'), { dataTransfer: transfer });
  fireEvent.drop(screen.getByRole('region', { name: '分组 工作' }), { dataTransfer: transfer });
  await userEvent.click(screen.getByRole('button', { name: '展开或收起分组 未分组' }));
  await userEvent.click(screen.getByRole('button', { name: '展开或收起分组 未分组' }));
  expect(writes()).toHaveLength(1);
  expect(calls.filter(call => call.path.endsWith('/group'))).toHaveLength(0);
  expect(await screen.findByRole('button', { name: '打开 Bot 折叠时保存' })).toBeInTheDocument();
});
