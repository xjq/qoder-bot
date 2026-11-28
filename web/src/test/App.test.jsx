import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App.jsx';
import * as sessionStartModule from '../components/SessionStart.jsx';

let configured;
let requests;
let streamController;
let botList;
let deleteUnknown;
const session = { id: 's', botId: 'a', environmentId: 'env', status: 'idle', archived: false };
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', 'X-QoderBot-Revision': 'r' } });
const emit = (event, id = '') => streamController.enqueue(new TextEncoder().encode(`${id ? `id: ${id}\n` : ''}event: qoderbot\ndata: ${JSON.stringify({ sessionId: 's', ...event })}\n\n`));

beforeEach(() => {
  configured = false; requests = []; streamController = null; deleteUnknown = false;
  botList = [{ id: 'a', name: '测试助手', avatar: { shape: 'star', color: 'blue' } }];
  vi.stubEnv('MODE', 'mock');
  vi.stubGlobal('fetch', async (url, options = {}) => {
    const path = new URL(url).pathname;
    const method = options.method || 'GET';
    const body = options.body ? JSON.parse(options.body) : undefined;
    requests.push({ path, method, body, signal: options.signal });
    if (path === '/api/config') {
      if (method === 'DELETE') { configured = false; return new Response(null, { status: 204 }); }
      if (method === 'POST') {
        if (body.pat !== 'demo-pat-a') return json({ error: { code: 'PAT_INVALID', message: '凭据无效', retryable: false } }, 401);
        configured = true;
      }
      return json({ configured, revision: 'r', sync: { status: configured ? 'ready' : 'none', lastSyncedAt: null } });
    }
    if (path === '/api/environment/default') return json({ environment: { id: 'env', name: 'qoder-bot-env' } });
    if (path === '/api/bots') {
      if (method === 'POST') { const bot = { id: 'new', name: body.name, avatar: body.avatar }; botList.push(bot); return json({ bot }, 201); }
      return json({ items: botList, nextPage: null, cache: { source: 'cloud', stale: false, syncedAt: null } });
    }
    if (path === '/api/bots/a' && method === 'GET') return json({ bot: botList[0], archived: deleteUnknown });
    if (method === 'DELETE') {
      if (deleteUnknown) return json({ error: { code: 'DELETE_OUTCOME_UNKNOWN', message: '归档结果待确认', retryable: false } }, 502);
      botList = botList.filter(bot => bot.id !== path.split('/').at(-1)); return json({ botId: path.split('/').at(-1), archived: true });
    }
    if (path.includes('/bots/') && path.endsWith('/session')) return json({ session: path.includes('/new/') ? null : session, cache: { source: 'cloud', stale: false, syncedAt: null } });
    if (path.endsWith('/stream')) return new Response(new ReadableStream({ start(controller) { streamController = controller; emit({ type: 'ready' }); } }), { headers: { 'Content-Type': 'text/event-stream', 'X-QoderBot-Revision': 'r' } });
    if (path.endsWith('/messages') && method === 'POST') {
      const userMessage = { id: 'u', sessionId: 's', role: 'user', text: body.text, createdAt: null };
      emit({ type: 'message.complete', message: userMessage }, 'u');
      emit({ type: 'message.complete', message: { id: 'answer', sessionId: 's', role: 'assistant', text: '云端回复', createdAt: null } }, 'answer');
      emit({ type: 'session.status', status: 'idle', archived: false }, 'idle');
      return json({ sessionId: 's', userMessage }, 202);
    }
    if (path.endsWith('/messages')) return json({ items: [{ id: 'history', sessionId: 's', role: 'assistant', text: '已有历史', createdAt: null }], nextPage: null, latestEventId: 'history', session, cache: { source: 'cloud', stale: false, syncedAt: null } });
    return json({ session });
  });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

async function connect() {
  await userEvent.type(await screen.findByLabelText('Qoder PAT'), 'demo-pat-a');
  await userEvent.click(screen.getByRole('button', { name: '连接' }));
  await screen.findByRole('button', { name: '打开 Bot 测试助手' });
}

describe('完整前端流程', () => {
  it('自动恢复检查等待期间不展示PAT表单，完成后直接进入已有Bot', async () => {
    let release;
    const previousFetch = globalThis.fetch;
    vi.stubGlobal('fetch', (url, options = {}) => {
      if (new URL(url).pathname === '/api/config' && !options.method) return new Promise(resolve => { release = resolve; });
      if (new URL(url).pathname === '/api/config' && options.method === 'GET') return new Promise(resolve => { release = resolve; });
      return previousFetch(url, options);
    });
    render(<App />);
    expect(screen.getByRole('status')).toHaveTextContent(/自动恢复/);
    expect(screen.queryByLabelText('Qoder PAT')).toBeNull();
    await act(async () => release(json({ configured: true, revision: 'r', sync: { status: 'ready', lastSyncedAt: null } })));
    expect(await screen.findByRole('button', { name: '打开 Bot 测试助手' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Qoder PAT')).toBeNull();
    expect(requests.filter(request => request.path === '/api/config' && request.method === 'POST')).toHaveLength(0);
  });
  it('恢复失败后可以清除仍保存的PAT，不要求重新连接', async () => {
    const previousFetch = globalThis.fetch;
    let cleared = false;
    vi.stubGlobal('fetch', (url, options = {}) => {
      if (new URL(url).pathname === '/api/config' && options.method === 'GET' && !cleared) return Promise.resolve(json({ error: { code: 'CLOUD_ERROR', retryable: true } }, 502));
      if (new URL(url).pathname === '/api/config' && options.method === 'DELETE') cleared = true;
      return previousFetch(url, options);
    });
    render(<App />);
    await screen.findByRole('alert');
    await userEvent.click(screen.getByRole('button', { name: '清除已保存的 PAT' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(screen.getByLabelText('Qoder PAT')).toHaveValue('');
    expect(cleared).toBe(true);
    expect(requests.filter(request => request.path === '/api/config' && request.method === 'DELETE')).toHaveLength(1);
    expect(requests.filter(request => request.path === '/api/config' && request.method === 'POST')).toHaveLength(0);
  });
  it('删除保存凭据失败后仍可重试清除，而不重新提交PAT', async () => {
    configured = true;
    const previousFetch = globalThis.fetch;
    let deletes = 0;
    vi.stubGlobal('fetch', (url, options = {}) => {
      if (new URL(url).pathname === '/api/config' && options.method === 'DELETE') {
        deletes++;
        if (deletes === 1) { configured = false; return Promise.resolve(json({ error: { code: 'CACHE_ERROR', retryable: false } }, 503)); }
      }
      return previousFetch(url, options);
    });
    render(<App />);
    await screen.findByRole('button', { name: '打开 Bot 测试助手' });
    await userEvent.click(screen.getByRole('button', { name: '连接设置' }));
    await userEvent.click(screen.getByRole('button', { name: '断开连接' }));
    await screen.findByRole('alert');
    await userEvent.click(screen.getByRole('button', { name: '重新检查后端' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: '清除已保存的 PAT' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(deletes).toBe(2);
    expect(requests.filter(request => request.path === '/api/config' && request.method === 'POST')).toHaveLength(0);
  });
  it('自动恢复网络失败后允许重试读取已保存连接，不必重新输入PAT', async () => {
    const previousFetch = globalThis.fetch;
    let checks = 0;
    vi.stubGlobal('fetch', (url, options = {}) => {
      if (new URL(url).pathname === '/api/config' && options.method === 'GET') {
        checks++;
        return checks === 1 ? Promise.resolve(json({ error: { code: 'CLOUD_ERROR', retryable: true } }, 502))
          : Promise.resolve(json({ configured: true, revision: 'r', sync: { status: 'ready', lastSyncedAt: null } }));
      }
      return previousFetch(url, options);
    });
    render(<App />);
    await screen.findByRole('alert');
    await userEvent.click(screen.getByRole('button', { name: '重新检查后端' }));
    expect(await screen.findByRole('button', { name: '打开 Bot 测试助手' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(checks).toBe(2);
    expect(requests.filter(request => request.path === '/api/config' && request.method === 'POST')).toHaveLength(0);
  });
  it('初次强制配置，无效PAT提示后仍可修改重试', async () => {
    render(<App />);
    const input = await screen.findByLabelText('Qoder PAT');
    expect(screen.queryByRole('textbox', { name: '消息' })).toBeNull();
    await userEvent.type(input, 'bad');
    await userEvent.click(screen.getByRole('button', { name: '连接' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/PAT 无效/);
    await userEvent.clear(input);
    await connect();
    expect(screen.queryByLabelText('Qoder PAT')).toBeNull();
  });
  it('恢复已有Session，ready后聊天，用户事件不重复', async () => {
    render(<App />);
    await connect();
    await userEvent.click(screen.getByRole('button', { name: '打开 Bot 测试助手' }));
    expect(await screen.findByText('已有历史')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).not.toBeDisabled());
    await userEvent.type(screen.getByRole('textbox', { name: '消息' }), '你好{Enter}');
    expect(await screen.findByText('云端回复')).toBeInTheDocument();
    expect(screen.getAllByText('你好')).toHaveLength(1);
    expect(requests.filter(r => r.method === 'POST' && r.path.endsWith('/session'))).toHaveLength(0);
  });
  it('再次点击同Bot保留历史与当前流，不重新恢复或创建Session', async () => {
    render(<App />);
    await connect();
    const open = screen.getByRole('button', { name: '打开 Bot 测试助手' });
    await userEvent.click(open);
    await screen.findByText('已有历史');
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).not.toBeDisabled());
    const stream = requests.find(request => request.path.endsWith('/stream'));
    await userEvent.click(open);
    expect(screen.getByText('已有历史')).toBeInTheDocument();
    expect(stream.signal.aborted).toBe(false);
    act(() => emit({ type: 'message.complete', message: { id: 'late', sessionId: 's', role: 'assistant', text: '同一条流继续', createdAt: null } }, 'late'));
    expect(await screen.findByText('同一条流继续')).toBeInTheDocument();
    expect(requests.filter(request => request.path.endsWith('/stream'))).toHaveLength(1);
    expect(requests.filter(request => request.path.endsWith('/session'))).toHaveLength(1);
    expect(requests.filter(request => request.path.endsWith('/session') && request.method === 'POST')).toHaveLength(0);
  });
  it('名字和默认头像创建，不暴露模型或提示词输入', async () => {
    render(<App />);
    await connect();
    await userEvent.click(screen.getByRole('button', { name: '新建 Bot' }));
    const dialog = screen.getByRole('dialog', { name: '新建 Bot' });
    expect(within(dialog).queryByLabelText('模型')).toBeNull();
    expect(within(dialog).queryByLabelText('提示词')).toBeNull();
    await userEvent.type(within(dialog).getByLabelText('Bot名字'), '  abc  ');
    await userEvent.click(within(dialog).getByRole('button', { name: '创建' }));
    expect(await screen.findByRole('button', { name: '打开 Bot abc' })).toBeInTheDocument();
    expect(requests.find(r => r.path === '/api/bots' && r.method === 'POST').body).toMatchObject({ name: 'abc', avatar: { shape: 'star', color: 'blue' }, operationId: expect.any(String) });
    expect(requests.filter(r => r.method === 'POST' && r.path.endsWith('/session'))).toHaveLength(0);
  });
  it('创建未知只读核对更新侧栏，同名不判成功且缺失列表不能移除归档未知入口', async () => {
    render(<App />);
    await connect();
    deleteUnknown = true;
    await userEvent.click(screen.getByRole('button', { name: '删除 Bot 测试助手' }));
    await userEvent.click(screen.getByRole('button', { name: '确认删除' }));
    await screen.findByRole('alert');
    await userEvent.click(screen.getByRole('button', { name: '取消' }));
    const previousFetch = globalThis.fetch;
    let posts = 0;
    let gets = 0;
    vi.stubGlobal('fetch', (url, options = {}) => {
      if (new URL(url).pathname !== '/api/bots') return previousFetch(url, options);
      if (options.method === 'POST') { posts++; return Promise.resolve(json({ error: { code: 'CREATE_OUTCOME_UNKNOWN', retryable: false } }, 502)); }
      gets++;
      return Promise.resolve(json({ items: [{ id: 'other', name: '同名' }], nextPage: null, cache: { source: 'cloud', stale: false, syncedAt: '2026-11-03T10:00:00Z' } }));
    });
    await userEvent.click(screen.getByRole('button', { name: '新建 Bot' }));
    await userEvent.type(screen.getByLabelText('Bot名字'), '同名');
    await userEvent.click(screen.getByRole('button', { name: '创建' }));
    await screen.findByRole('alert');
    await userEvent.click(screen.getByRole('button', { name: '核对 Bot 列表' }));
    expect(screen.getByRole('dialog', { name: '新建 Bot' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '创建' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(screen.getByRole('button', { name: '打开 Bot 同名' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '核对 Bot 测试助手' })).not.toBeDisabled();
    expect(within(screen.getByLabelText('Bot侧栏')).getByText('2026-11-03T10:00:00Z')).toBeInTheDocument();
    expect(posts).toBe(1);
    expect(gets).toBe(1);
    expect(requests.filter(request => request.path.endsWith('/session') && request.method === 'POST')).toHaveLength(0);
  });
  it.each([
    ['list', '2026-11-03T10:00:00Z'], ['list', null],
    ['session', '2026-11-03T10:00:00Z'], ['session', null],
    ['history', '2026-11-03T10:00:00Z'], ['history', null],
  ])('%s缓存syncedAt=%s可见，无时间明确未同步', async (target, syncedAt) => {
    const previousFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (url, options = {}) => {
      const path = new URL(url).pathname;
      const response = await previousFetch(url, options);
      const match = target === 'list' ? path === '/api/bots' : target === 'session' ? path === '/api/bots/a/session' : path === '/api/sessions/s/messages';
      if (!match || options.method !== 'GET') return response;
      const value = await response.json();
      return json({ ...value, ...(target === 'session' ? { session: null } : {}), cache: { source: 'cache', stale: true, syncedAt } });
    });
    render(<App />);
    await connect();
    if (target !== 'list') await userEvent.click(screen.getByRole('button', { name: '打开 Bot 测试助手' }));
    const scope = within(screen.getByLabelText(target === 'list' ? 'Bot侧栏' : '聊天区域'));
    const time = await scope.findByText(syncedAt || /尚未同步/);
    if (syncedAt) expect(time).toHaveAttribute('dateTime', syncedAt);
    else expect(time).toHaveTextContent('尚未同步');
    if (target === 'session') expect(scope.getByRole('button', { name: '开始对话' })).toBeDisabled();
    if (target === 'history') expect(scope.getByRole('textbox', { name: '消息' })).toBeDisabled();
  });
  it('生产创建使用收到的固定正文，界面不暴露提示词输入', async () => {
    vi.stubEnv('MODE', 'production');
    render(<App />);
    await connect();
    await userEvent.click(screen.getByRole('button', { name: '新建 Bot' }));
    await userEvent.type(screen.getByLabelText('Bot名字'), '星星');
    expect(screen.queryByLabelText('提示词')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '创建' }));
    await screen.findByRole('button', { name: '打开 Bot 星星' });
    expect(requests.find(request => request.path === '/api/bots' && request.method === 'POST').body.system).toBe('你是星星，可以完成各种各样的任务。');
  });
  it.each(['CONFIG_CHANGED', 'network'])('配置POST %s先停旧视图并GET核对新revision，不重发POST', async failure => {
    render(<App />);
    await connect();
    await userEvent.click(screen.getByRole('button', { name: '打开 Bot 测试助手' }));
    await screen.findByText('已有历史');
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).not.toBeDisabled());
    const stream = requests.find(request => request.path.endsWith('/stream'));
    let release;
    let checks = 0;
    let posts = 0;
    const revisions = [];
    vi.stubGlobal('fetch', (url, options = {}) => {
      const path = new URL(url).pathname;
      if (path === '/api/config') {
        if (options.method === 'POST') {
          posts++;
          return failure === 'network' ? Promise.reject(new TypeError('lost response'))
            : Promise.resolve(json({ error: { code: 'CONFIG_CHANGED', retryable: false } }, 409));
        }
        checks++;
        return new Promise(resolve => { release = resolve; });
      }
      revisions.push(options.headers.get('X-QoderBot-Revision'));
      return Promise.resolve(new Response(JSON.stringify(path === '/api/bots'
        ? { items: [{ ...botList[0], name: '新配置助手' }], nextPage: null }
        : { environment: { id: 'env2' } }), { headers: { 'Content-Type': 'application/json', 'X-QoderBot-Revision': 'r2' } }));
    });
    await userEvent.click(screen.getByRole('button', { name: '连接设置' }));
    await userEvent.type(screen.getByLabelText('Qoder PAT'), 'candidate');
    await userEvent.click(screen.getByRole('button', { name: '更新连接' }));
    await waitFor(() => expect(checks).toBe(1));
    expect(screen.queryByText('已有历史')).toBeNull();
    expect(stream.signal.aborted).toBe(true);
    expect(screen.getByLabelText('Qoder PAT')).toHaveValue('');
    await act(async () => release(json({ configured: true, revision: 'r2', sync: { status: 'ready', lastSyncedAt: null } })));
    await userEvent.click(screen.getByRole('button', { name: '关闭对话框' }));
    expect(await screen.findByRole('button', { name: '打开 Bot 新配置助手' })).toBeInTheDocument();
    expect(revisions).toEqual(['r2', 'r2']);
    expect(posts).toBe(1);
    expect(checks).toBe(1);
  });
  it('候选PAT的401保留旧连接和流，不进行配置核对', async () => {
    render(<App />);
    await connect();
    await userEvent.click(screen.getByRole('button', { name: '打开 Bot 测试助手' }));
    await screen.findByText('已有历史');
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).not.toBeDisabled());
    const stream = requests.find(request => request.path.endsWith('/stream'));
    const gets = requests.filter(request => request.path === '/api/config' && request.method === 'GET').length;
    await userEvent.click(screen.getByRole('button', { name: '连接设置' }));
    await userEvent.type(screen.getByLabelText('Qoder PAT'), 'invalid-candidate');
    await userEvent.click(screen.getByRole('button', { name: '更新连接' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/PAT 无效/);
    expect(stream.signal.aborted).toBe(false);
    expect(screen.getByText('已有历史')).toBeInTheDocument();
    expect(requests.filter(request => request.path === '/api/config' && request.method === 'GET')).toHaveLength(gets);
  });
  it('配置核对后忽略迟到候选POST成功，不回退revision', async () => {
    render(<App />);
    await connect();
    await userEvent.click(screen.getByRole('button', { name: '打开 Bot 测试助手' }));
    await screen.findByText('已有历史');
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).not.toBeDisabled());
    let release;
    const revisions = [];
    vi.stubGlobal('fetch', (url, options = {}) => {
      const path = new URL(url).pathname;
      if (path === '/api/config') return options.method === 'POST'
        ? new Promise(resolve => { release = resolve; })
        : Promise.resolve(json({ configured: true, revision: 'r2', sync: { status: 'ready', lastSyncedAt: null } }));
      revisions.push(options.headers.get('X-QoderBot-Revision'));
      return Promise.resolve(new Response(JSON.stringify(path === '/api/bots' ? { items: [{ ...botList[0], name: '核对后的助手' }], nextPage: null } : { environment: { id: 'env2' } }), { headers: { 'Content-Type': 'application/json', 'X-QoderBot-Revision': 'r2' } }));
    });
    await userEvent.click(screen.getByRole('button', { name: '连接设置' }));
    await userEvent.type(screen.getByLabelText('Qoder PAT'), 'candidate');
    await userEvent.click(screen.getByRole('button', { name: '更新连接' }));
    act(() => emit({ type: 'error', error: { code: 'CONFIG_CHANGED', message: '配置变化', retryable: false } }));
    await waitFor(() => expect(revisions).toEqual(['r2', 'r2']));
    await act(async () => release(json({ configured: true, revision: 'old-candidate', sync: { status: 'ready', lastSyncedAt: null } })));
    await userEvent.click(screen.getByRole('button', { name: '关闭对话框' }));
    expect(screen.getByRole('button', { name: '打开 Bot 核对后的助手' })).toBeInTheDocument();
    expect(revisions).toEqual(['r2', 'r2']);
  });
  it('配置成功响应损坏先GET核对，不自动重发候选', async () => {
    const previousFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (url, options = {}) => {
      const response = await previousFetch(url, options);
      if (new URL(url).pathname === '/api/config' && options.method === 'POST') return new Response('{', { status: 200, headers: { 'Content-Type': 'application/json' } });
      return response;
    });
    render(<App />);
    await userEvent.type(await screen.findByLabelText('Qoder PAT'), 'demo-pat-a');
    await userEvent.click(screen.getByRole('button', { name: '连接' }));
    await screen.findByRole('button', { name: '打开 Bot 测试助手' });
    expect(requests.filter(request => request.path === '/api/config' && request.method === 'POST')).toHaveLength(1);
    expect(requests.filter(request => request.path === '/api/config' && request.method === 'GET')).toHaveLength(2);
  });
  it('断开清理界面、取消流，不删除云Bot或Session', async () => {
    render(<App />);
    await connect();
    await userEvent.click(screen.getByRole('button', { name: '打开 Bot 测试助手' }));
    await screen.findByText('已有历史');
    await userEvent.click(screen.getByRole('button', { name: '连接设置' }));
    await userEvent.click(screen.getByRole('button', { name: '断开连接' }));
    await screen.findByLabelText('Qoder PAT');
    expect(screen.queryByText('已有历史')).toBeNull();
    expect(requests.filter(r => r.method === 'DELETE').map(r => r.path)).toEqual(['/api/config']);
    expect(requests.filter(r => r.path.endsWith('/stream')).every(r => r.signal.aborted)).toBe(true);
  });
  it.each([{ botId: 'a', archived: false }, { botId: 'other', archived: true }, null])('删除成功状态但未确认目标归档时不提前移除 %j', async payload => {
    const previousFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (url, options = {}) => {
      const response = await previousFetch(url, options);
      if (new URL(url).pathname === '/api/bots/a' && options.method === 'DELETE') return payload === null ? new Response(null, { status: 204 }) : json(payload);
      return response;
    });
    render(<App />);
    await connect();
    await userEvent.click(screen.getByRole('button', { name: '删除 Bot 测试助手' }));
    await userEvent.click(screen.getByRole('button', { name: '确认删除' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/待确认/);
    expect(screen.getByRole('button', { name: '打开 Bot 测试助手' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认删除' })).toBeDisabled();
  });

  it('删除结果未知先精确核对归档，不自动重复DELETE', async () => {
    render(<App />);
    await connect();
    deleteUnknown = true;
    await userEvent.click(screen.getByRole('button', { name: '删除 Bot 测试助手' }));
    await userEvent.click(screen.getByRole('button', { name: '确认删除' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/待确认/);
    expect(screen.getByRole('button', { name: '确认删除' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: '核对归档状态' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: '打开 Bot 测试助手' })).toBeNull());
    expect(requests.filter(request => request.path === '/api/bots/a' && request.method === 'DELETE')).toHaveLength(1);
    expect(requests.filter(request => request.path === '/api/bots/a' && request.method === 'GET')).toHaveLength(1);
  });
  it('删除未知关闭后可只读重开核对，notarchived仍阻止Session创建且DELETE只有一次', async () => {
    const previousFetch = globalThis.fetch;
    let archived = false;
    vi.stubGlobal('fetch', (url, options = {}) => {
      const path = new URL(url).pathname;
      if (path === '/api/bots/a/session') {
        requests.push({ path, method: options.method || 'GET' });
        return Promise.resolve(json({ session: null, cache: { source: 'cloud', stale: false, syncedAt: null } }));
      }
      if (path === '/api/bots/a' && (!options.method || options.method === 'GET')) {
        requests.push({ path, method: 'GET' });
        return Promise.resolve(json({ bot: botList[0], archived }));
      }
      return previousFetch(url, options);
    });
    render(<App />);
    await connect();
    await userEvent.click(screen.getByRole('button', { name: '打开 Bot 测试助手' }));
    await screen.findByRole('button', { name: '开始对话' });
    deleteUnknown = true;
    await userEvent.click(screen.getByRole('button', { name: '删除 Bot 测试助手' }));
    await userEvent.click(screen.getByRole('button', { name: '确认删除' }));
    await screen.findByRole('alert');
    await userEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(screen.getByRole('button', { name: '开始对话' })).toBeDisabled();
    expect(screen.queryByText(/离线缓存/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '开始对话' }));
    const check = screen.getByRole('button', { name: '核对 Bot 测试助手' });
    expect(check).not.toBeDisabled();
    await userEvent.click(check);
    expect(screen.getByRole('button', { name: '确认删除' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: '核对归档状态' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/尚未确认/);
    await userEvent.click(screen.getByRole('button', { name: '取消' }));
    await userEvent.click(screen.getByRole('button', { name: '开始对话' }));
    expect(requests.filter(request => request.path.endsWith('/session') && request.method === 'POST')).toHaveLength(0);
    expect(screen.getByRole('button', { name: '开始对话' })).toBeDisabled();
    archived = true;
    await userEvent.click(screen.getByRole('button', { name: '核对 Bot 测试助手' }));
    await userEvent.click(screen.getByRole('button', { name: '核对归档状态' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: '打开 Bot 测试助手' })).toBeNull());
    expect(requests.filter(request => request.path === '/api/bots/a' && request.method === 'DELETE')).toHaveLength(1);
    expect(requests.filter(request => request.path === '/api/bots/a' && request.method === 'GET')).toHaveLength(2);
  });
  it('归档未知后直接调用当前和旧startSession回调都不得POST', async () => {
    const startView = vi.spyOn(sessionStartModule, 'SessionStart');
    const previousFetch = globalThis.fetch;
    vi.stubGlobal('fetch', (url, options = {}) => {
      if (new URL(url).pathname === '/api/bots/a/session') {
        requests.push({ path: '/api/bots/a/session', method: options.method || 'GET' });
        return Promise.resolve(json({ session: null, cache: { source: 'cloud', stale: false, syncedAt: null } }));
      }
      return previousFetch(url, options);
    });
    render(<App />);
    await connect();
    await userEvent.click(screen.getByRole('button', { name: '打开 Bot 测试助手' }));
    await screen.findByRole('button', { name: '开始对话' });
    const oldStart = startView.mock.calls.at(-1)[0].onStart;
    deleteUnknown = true;
    await userEvent.click(screen.getByRole('button', { name: '删除 Bot 测试助手' }));
    await userEvent.click(screen.getByRole('button', { name: '确认删除' }));
    await screen.findByRole('alert');
    await userEvent.click(screen.getByRole('button', { name: '取消' }));
    await act(() => startView.mock.calls.at(-1)[0].onStart());
    await act(() => oldStart());
    expect(requests.filter(request => request.path.endsWith('/session') && request.method === 'POST')).toHaveLength(0);
  });
  it('删除未知关闭后已有会话禁发而不关闭流或误报缓存', async () => {
    render(<App />);
    await connect();
    await userEvent.click(screen.getByRole('button', { name: '打开 Bot 测试助手' }));
    await screen.findByText('已有历史');
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).not.toBeDisabled());
    const stream = requests.find(request => request.path.endsWith('/stream'));
    deleteUnknown = true;
    await userEvent.click(screen.getByRole('button', { name: '删除 Bot 测试助手' }));
    await userEvent.click(screen.getByRole('button', { name: '确认删除' }));
    await screen.findByRole('alert');
    await userEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(screen.getByRole('textbox', { name: '消息' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled();
    expect(screen.queryByText(/离线缓存/)).toBeNull();
    expect(stream.signal.aborted).toBe(false);
    expect(screen.getByRole('button', { name: '核对 Bot 测试助手' })).not.toBeDisabled();
  });
  it('二次确认删除当前Bot，保留历史文案并清空当前聊天', async () => {
    render(<App />);
    await connect();
    await userEvent.click(screen.getByRole('button', { name: '打开 Bot 测试助手' }));
    await screen.findByText('已有历史');
    await waitFor(() => expect(screen.getByRole('button', { name: '删除 Bot 测试助手' })).not.toBeDisabled());
    await userEvent.click(screen.getByRole('button', { name: '删除 Bot 测试助手' }));
    expect(screen.getByText(/保留聊天历史/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '确认删除' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: '打开 Bot 测试助手' })).toBeNull());
    expect(screen.queryByText('已有历史')).toBeNull();
  });
});
