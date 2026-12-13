import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App.jsx';

let requests;
let streamController;
let botList;
let previewsMap;
let historyItems;
let nextPageValue;
const session = { id: 's', botId: 'a', environmentId: 'env', status: 'idle', archived: false };
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', 'X-QoderBot-Revision': 'r' } });
const emit = (event, id = '') => streamController.enqueue(new TextEncoder().encode(`${id ? `id: ${id}\n` : ''}event: qoderbot\ndata: ${JSON.stringify({ sessionId: 's', ...event })}\n\n`));
const rowOf = name => screen.getByRole('button', { name: `打开 Bot ${name}` });

beforeEach(() => {
  requests = []; streamController = null; nextPageValue = null;
  botList = [
    { id: 'a', name: '预览助手', avatar: { shape: 'star', color: 'blue' } },
    { id: 'b', name: '空白助手', avatar: { shape: 'bunny', color: 'orange' } },
  ];
  previewsMap = { a: '列表旧预览' };
  historyItems = [{ id: 'h1', sessionId: 's', role: 'assistant', text: '历史第一句。第二句', createdAt: null }];
  vi.stubEnv('MODE', 'mock');
  vi.stubGlobal('fetch', async (url, options = {}) => {
    const target = new URL(url);
    const path = target.pathname;
    const method = options.method || 'GET';
    const body = options.body instanceof FormData ? { text: options.body.get('text') } : options.body ? JSON.parse(options.body) : undefined;
    requests.push({ path, method, body });
    if (path === '/api/config') {
      if (method === 'POST') return json({ configured: true, revision: 'r', sync: { status: 'ready', lastSyncedAt: null } });
      return json({ configured: false, revision: null, sync: { status: 'none', lastSyncedAt: null } });
    }
    if (path === '/api/environment/default') return json({ environment: { id: 'env', name: 'qoder-bot-env' } });
    if (path === '/api/bots' && method === 'GET') {
      const cache = { source: 'cloud', stale: false, syncedAt: null };
      if (target.searchParams.get('page') === 'p2') {
        return json({ items: botList.filter(bot => bot.id === 'b'), nextPage: null, cache, previews: { b: '第二页预览' } });
      }
      const items = nextPageValue ? botList.filter(bot => bot.id === 'a') : botList;
      return json({ items, nextPage: nextPageValue, cache, ...(previewsMap ? { previews: previewsMap } : {}) });
    }
    if (path === '/api/bots/a/session') return json({ session, cache: { source: 'cloud', stale: false, syncedAt: null } });
    if (path === '/api/bots/b/session') return json({ session: null, cache: { source: 'cloud', stale: false, syncedAt: null } });
    if (path.endsWith('/stream')) return new Response(new ReadableStream({ start(controller) { streamController = controller; emit({ type: 'ready' }); } }), { headers: { 'Content-Type': 'text/event-stream', 'X-QoderBot-Revision': 'r' } });
    if (path === '/api/sessions/s/messages' && method === 'POST') {
      return json({ sessionId: 's', userMessage: { id: 'u', sessionId: 's', role: 'user', text: body.text, images: [], createdAt: null } }, 202);
    }
    if (path.endsWith('/messages') && method === 'GET') {
      return json({ items: historyItems, nextPage: null, latestEventId: historyItems.at(-1)?.id || null, session, cache: { source: 'cloud', stale: false, syncedAt: null } });
    }
    return json({ session });
  });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); });

async function connect() {
  await userEvent.type(await screen.findByLabelText('Qoder PAT'), 'demo-pat-a');
  await userEvent.click(screen.getByRole('button', { name: '连接' }));
  await screen.findByRole('button', { name: '打开 Bot 预览助手' });
}

async function openPreviewBot() {
  await userEvent.click(rowOf('预览助手'));
  const input = await screen.findByRole('textbox', { name: '消息' });
  await waitFor(() => expect(input).not.toBeDisabled());
  return input;
}

describe('Bot 列表副标题最近消息预览（U173）', () => {
  it('有 previews 键显示预览，缺失回退云端对话', async () => {
    render(<App />); await connect();
    expect(within(rowOf('预览助手')).getByText('列表旧预览')).toBeInTheDocument();
    expect(within(rowOf('空白助手')).getByText('云端对话')).toBeInTheDocument();
  });
  it('响应无 previews 字段时全部回退云端对话', async () => {
    previewsMap = null;
    render(<App />); await connect();
    expect(within(rowOf('预览助手')).getByText('云端对话')).toBeInTheDocument();
    expect(within(rowOf('空白助手')).getByText('云端对话')).toBeInTheDocument();
  });
  it('选中 Bot 历史加载后内存态首句覆盖列表字段', async () => {
    render(<App />); await connect();
    await openPreviewBot();
    await waitFor(() => expect(within(rowOf('预览助手')).getByText('历史第一句')).toBeInTheDocument());
    expect(within(rowOf('预览助手')).queryByText('列表旧预览')).toBeNull();
  });
  it('发送确认后更新为用户消息首句，delta 不逐字刷新，完成后更新为回复首句', async () => {
    render(<App />); await connect();
    const input = await openPreviewBot();
    await waitFor(() => expect(within(rowOf('预览助手')).getByText('历史第一句')).toBeInTheDocument());
    await userEvent.type(input, '新的问题？后续内容');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(requests.some(request => request.path === '/api/sessions/s/messages' && request.method === 'POST')).toBe(true));
    expect(within(rowOf('预览助手')).getByText('正在处理')).toBeInTheDocument();
    emit({ type: 'session.status', status: 'idle', archived: false }, 'idle-1');
    await waitFor(() => expect(within(rowOf('预览助手')).getByText('新的问题')).toBeInTheDocument());
    emit({ type: 'message.start', messageId: 'm1' });
    emit({ type: 'message.delta', messageId: 'm1', text: '流式内容' });
    await waitFor(() => expect(within(rowOf('预览助手')).getByText('正在处理')).toBeInTheDocument());
    expect(within(rowOf('预览助手')).queryByText(/流式内容/)).toBeNull();
    emit({ type: 'message.complete', message: { id: 'm1', sessionId: 's', role: 'assistant', text: '回复第一句。其余内容', images: [], createdAt: null } }, 'm1');
    emit({ type: 'session.status', status: 'idle', archived: false }, 'idle-2');
    await waitFor(() => expect(within(rowOf('预览助手')).getByText('回复第一句')).toBeInTheDocument());
  });
  it('切换 Bot 清空内存态覆盖，非选中 Bot 只用列表字段', async () => {
    render(<App />); await connect();
    await openPreviewBot();
    await waitFor(() => expect(within(rowOf('预览助手')).getByText('历史第一句')).toBeInTheDocument());
    await userEvent.click(rowOf('空白助手'));
    await waitFor(() => expect(within(rowOf('预览助手')).getByText('列表旧预览')).toBeInTheDocument());
    expect(within(rowOf('空白助手')).getByText('云端对话')).toBeInTheDocument();
  });
  it('分页加载合并 previews 映射，已有预览不丢失', async () => {
    nextPageValue = 'p2';
    render(<App />); await connect();
    expect(within(rowOf('预览助手')).getByText('列表旧预览')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '加载更多 Bot' }));
    await waitFor(() => expect(within(rowOf('空白助手')).getByText('第二页预览')).toBeInTheDocument());
    expect(within(rowOf('预览助手')).getByText('列表旧预览')).toBeInTheDocument();
  });
});