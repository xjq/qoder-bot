import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
    const body = options.body instanceof FormData ? { text: options.body.get('text') } : options.body ? JSON.parse(options.body) : undefined;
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
    // Issue #120: the creation dialog loads the model catalog when it opens.
    if (path === '/api/models') return json({ items: [{ id: 'model-qwen', displayName: 'Qwen4-Max', contextWindow: 1000000 }, { id: 'model-glm', displayName: 'GLM-5.4', contextWindow: 1000000 }], defaultModelId: 'model-qwen' });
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
      const userMessage = { id: 'u', sessionId: 's', role: 'user', text: body.text, images: [], createdAt: null };
      emit({ type: 'message.complete', message: userMessage }, 'u');
      emit({ type: 'message.complete', message: { id: 'answer', sessionId: 's', role: 'assistant', text: '云端回复', images: [], createdAt: null } }, 'answer');
      emit({ type: 'session.status', status: 'idle', archived: false }, 'idle');
      return json({ sessionId: 's', userMessage }, 202);
    }
    if (path.endsWith('/messages')) return json({ items: [{ id: 'history', sessionId: 's', role: 'assistant', text: '已有历史', createdAt: null }], nextPage: null, latestEventId: 'history', session, cache: { source: 'cloud', stale: false, syncedAt: null } });
    return json({ session });
  });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); });

async function connect() {
  await userEvent.type(await screen.findByLabelText('Qoder PAT'), 'demo-pat-a');
  await userEvent.click(screen.getByRole('button', { name: '连接' }));
  await screen.findByRole('button', { name: '打开 Bot 测试助手' });
}

// U173 后副标题也渲染最近消息首句，聊天消息断言限定在聊天 log 内，保持原有去重语义。
const chatLog = () => within(screen.getByRole('log', { name: '聊天消息' }));

// Issue 112: 主界面不再渲染任何连接状态文案或 .qb-chat-status 节点（侧栏底栏指示器不在范围内）。
const CONNECTION_TEXTS = ['正在读取历史', '正在同步会话状态', '云端已连接', '连接中断，正在重新同步', '连接不可用'];
function expectNoChatConnectionStatus() {
  for (const text of CONNECTION_TEXTS) expect(screen.queryByText(text)).toBeNull();
  expect(document.querySelector('.qb-chat-status')).toBeNull();
}

async function openBotAction(action = '删除 Bot') {
  fireEvent.contextMenu(screen.getByRole('button', { name: `打开 Bot 测试助手` }), { clientX: 160, clientY: 240 });
  return within(screen.getByRole('menu')).getByRole('menuitem', { name: action, exact: true });
}

async function createWelcomeBot() {
  await userEvent.click(screen.getByRole('button', { name: '新建 Bot' }));
  await userEvent.type(screen.getByLabelText('Bot名字'), '欢迎助手');
  await userEvent.click(screen.getByRole('button', { name: '创建', exact: true }));
  await screen.findByRole('button', { name: '打开 Bot 欢迎助手' });
}

function welcomeBackend({ status = 'sent', noSession = false, retryable = true, code = 'CLOUD_ERROR', lateGet } = {}) {
  const previous = globalThis.fetch;
  const bot = { id: 'new', name: '欢迎助手', avatar: { shape: 'star', color: 'blue' } };
  let latest = noSession ? null : { ...session, botId: 'new', welcome: { status, messageId: status === 'sent' ? 'auto-id' : null } };
  let initializationError = status === 'sent' && !noSession ? undefined : { code, message: '欢迎初始化暂时不可用', retryable };
  vi.stubGlobal('fetch', (url, options = {}) => {
    const path = new URL(url).pathname;
    const method = options.method || 'GET';
    if (path === '/api/bots' && method === 'POST') {
      requests.push({ path, method, signal: options.signal }); botList.push(bot);
      return Promise.resolve(json({ bot, session: latest, initializationError }, 201));
    }
    if (path === '/api/bots/new/session') {
      requests.push({ path, method, signal: options.signal, body: options.body && JSON.parse(options.body) });
      if (method === 'GET' && lateGet) return lateGet();
      if (method === 'POST') { latest = { ...session, botId: 'new', welcome: { status: 'sent', messageId: 'auto-id' } }; initializationError = undefined; }
      return Promise.resolve(json({ session: latest, initializationError }));
    }
    if (path === '/api/sessions/s' || (path.endsWith('/messages') && method === 'GET')) {
      requests.push({ path, method, signal: options.signal });
      return Promise.resolve(json(path.endsWith('/messages') ? {
        session: latest || session, items: latest?.welcome.status === 'sent' ? [{ id: 'welcome-answer', sessionId: 's', role: 'assistant', text: '欢迎，我可以帮你什么？', createdAt: null }] : [],
        nextPage: null, latestEventId: null, cache: { source: 'cloud', stale: false, syncedAt: null },
      } : { session: latest || session }));
    }
    return previous(url, options);
  });
  return { confirm() { latest = { ...session, botId: 'new', welcome: { status: 'sent', messageId: 'auto-id' } }; initializationError = undefined; } };
}

describe('创建后的欢迎初始化', () => {
  it('pending明确拒绝后可显式重试，不把禁止自动重试当作禁止恢复', async () => {
    welcomeBackend({ status: 'pending', retryable: false });
    render(<App />); await connect(); await createWelcomeBot();
    await userEvent.click(await screen.findByRole('button', { name: '重试欢迎初始化' }));
    expect(await screen.findByText('欢迎，我可以帮你什么？')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).not.toBeDisabled());
    expect(requests.filter(r => r.path === '/api/bots' && r.method === 'POST')).toHaveLength(1);
  });
  it('重试在途观察unknown后，明确拒绝的pending回退仍允许再次恢复', async () => {
    welcomeBackend({ status: 'pending' });
    const previous = globalThis.fetch;
    let resolveStatus, resolveRetry;
    let holdStatus = true;
    vi.stubGlobal('fetch', (url, options = {}) => {
      const path = new URL(url).pathname;
      if (path === '/api/sessions/s' && holdStatus) {
        holdStatus = false;
        return new Promise(resolve => { resolveStatus = resolve; });
      }
      if (path === '/api/bots/new/session' && options.method === 'POST') {
        return new Promise(resolve => { resolveRetry = resolve; });
      }
      return previous(url, options);
    });
    render(<App />); await connect(); await createWelcomeBot();
    await waitFor(() => expect(resolveStatus).toBeTypeOf('function'));
    await userEvent.click(await screen.findByRole('button', { name: '重试欢迎初始化' }));
    await waitFor(() => expect(resolveRetry).toBeTypeOf('function'));
    await act(async () => resolveStatus(json({ session: { ...session, botId: 'new', welcome: { status: 'unknown', messageId: null } } })));
    await screen.findByRole('button', { name: '正在恢复欢迎状态' });
    await act(async () => resolveRetry(json({ session: { ...session, botId: 'new', welcome: { status: 'pending', messageId: null } }, initializationError: { code: 'MODEL_UNAVAILABLE', message: '模型已明确拒绝', retryable: false } })));
    expect(await screen.findByRole('button', { name: '重试欢迎初始化' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '消息' })).toBeDisabled();
  });
  it.each(['empty', 'error'])('创建直接进入欢迎会话，迟到%s GET不得覆盖成功，正常用户消息保留', async mode => {
    let release;
    welcomeBackend({ lateGet: () => new Promise(resolve => { release = resolve; }) });
    render(<App />); await connect(); await createWelcomeBot();
    expect(await screen.findByText('欢迎，我可以帮你什么？')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '开始对话' })).toBeNull();
    await act(async () => release(mode === 'empty' ? json({ session: null }) : json({ error: { code: 'CLOUD_ERROR', retryable: true } }, 502)));
    expect(screen.getByText('欢迎，我可以帮你什么？')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).not.toBeDisabled());
    await userEvent.type(screen.getByRole('textbox', { name: '消息' }), '请主动介绍自己并给出欢迎引导{Enter}');
    expect(await screen.findByText('请主动介绍自己并给出欢迎引导')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '打开 Bot 测试助手' }));
    await userEvent.click(screen.getByRole('button', { name: '打开 Bot 欢迎助手' }));
    expect(requests.filter(r => r.method === 'POST' && r.path.endsWith('/session'))).toHaveLength(0);
    expect(requests.filter(r => r.method === 'POST' && r.path === '/api/bots')).toHaveLength(1);
  });
  it.each([false, true])('部分失败保留Bot，%s无会话时使用初始化重试而非重新创建', async noSession => {
    welcomeBackend({ status: 'pending', noSession });
    render(<App />); await connect(); await createWelcomeBot();
    expect(await screen.findByText(/Bot已创建.*欢迎初始化/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '开始对话' })).toBeNull();
    if (!noSession) expect(screen.getByRole('textbox', { name: '消息' })).toBeDisabled();
    await userEvent.click(await screen.findByRole('button', { name: '重试欢迎初始化' }));
    expect(await screen.findByText('欢迎，我可以帮你什么？')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).not.toBeDisabled());
    expect(requests.filter(r => r.path === '/api/bots' && r.method === 'POST')).toHaveLength(1);
    expect(requests.filter(r => r.path === '/api/bots/new/session' && r.method === 'POST')).toHaveLength(1);
  });
  it.each(['unknown'])('%s非retryable只读核对，hook历史/状态更新解除禁发且不重启流', async status => {
    const backend = welcomeBackend({ status, retryable: false });
    render(<App />); await connect(); await createWelcomeBot();
    expect(await screen.findByRole('button', { name: '核对欢迎状态' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '消息' })).toBeDisabled();
    backend.confirm();
    await userEvent.click(screen.getByRole('button', { name: '核对欢迎状态' }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).not.toBeDisabled());
    expect(screen.queryByRole('button', { name: '核对欢迎状态' })).toBeNull();
    expect(requests.filter(r => r.method === 'POST' && r.path.endsWith('/session'))).toHaveLength(0);
    expect(requests.filter(r => r.path.endsWith('/stream'))).toHaveLength(1);
  });
  it('刷新选择unknown会话显示只读恢复提示，不自动初始化', async () => {
    const original = globalThis.fetch;
    vi.stubGlobal('fetch', async (url, options = {}) => {
      const response = await original(url, options);
      const path = new URL(url).pathname;
      if (path === '/api/bots/a/session' || path === '/api/sessions/s' || path.endsWith('/messages')) {
        const body = await response.json();
        return json({ ...body, session: { ...session, welcome: { status: 'unknown', messageId: 'auto-id' } } });
      }
      return response;
    });
    render(<App />); await connect();
    await userEvent.click(screen.getByRole('button', { name: '打开 Bot 测试助手' }));
    await screen.findByRole('button', { name: '核对欢迎状态' });
    expect(screen.getByRole('textbox', { name: '消息' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: '核对欢迎状态' }));
    expect(requests.filter(r => r.method === 'POST' && /\/(session|messages)$/.test(r.path))).toHaveLength(0);
  });
  it.each([false, true])('欢迎结果未知在只读核对网络失败后仍不提供重发（无会话%s）', async noSession => {
    welcomeBackend({ status: noSession ? 'pending' : 'unknown', noSession, retryable: false, code: noSession ? 'CREATE_OUTCOME_UNKNOWN' : 'SEND_OUTCOME_UNKNOWN' });
    const previous = globalThis.fetch;
    let failCheck = false;
    vi.stubGlobal('fetch', (url, options = {}) => {
      if (failCheck && new URL(url).pathname === '/api/bots/new/session' && options.method === 'GET') throw new TypeError('offline');
      return previous(url, options);
    });
    render(<App />); await connect(); await createWelcomeBot();
    await waitFor(() => expect(screen.getByRole('button', { name: '核对欢迎状态' })).not.toBeDisabled());
    failCheck = true;
    await userEvent.click(screen.getByRole('button', { name: '核对欢迎状态' }));
    expect(await screen.findByRole('button', { name: '核对欢迎状态' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '重试欢迎初始化' })).toBeNull();
    expect(requests.filter(r => r.method === 'POST' && r.path.endsWith('/session'))).toHaveLength(0);
  });
  it('unknown欢迎不会被迟到pending GET降级为可重发', async () => {
    let release;
    welcomeBackend({ status: 'unknown', lateGet: () => new Promise(resolve => { release = resolve; }) });
    render(<App />); await connect(); await createWelcomeBot();
    await screen.findByRole('textbox', { name: '消息' });
    await act(async () => release(json({ session: { ...session, botId: 'new', welcome: { status: 'pending', messageId: null } } })));
    expect(await screen.findByRole('button', { name: '核对欢迎状态' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '重试欢迎初始化' })).toBeNull();
  });
  it('更换revision清空初始化状态，迟到重试不能污染新凭据视图', async () => {
    welcomeBackend({ status: 'pending', noSession: true });
    const previous = globalThis.fetch;
    let release; let retrySignal;
    vi.stubGlobal('fetch', (url, options = {}) => {
      const path = new URL(url).pathname;
      if (path === '/api/bots/new/session' && options.method === 'POST') {
        retrySignal = options.signal; return new Promise(resolve => { release = resolve; });
      }
      if (path === '/api/config' && options.method === 'POST') {
        return Promise.resolve(new Response(JSON.stringify({ configured: true, revision: 'r2', sync: { status: 'ready', lastSyncedAt: null } }), { headers: { 'Content-Type': 'application/json' } }));
      }
      return previous(url, options);
    });
    configured = true;
    render(<App />); await screen.findByRole('button', { name: '新建 Bot' }); await createWelcomeBot();
    await userEvent.click(await screen.findByRole('button', { name: '重试欢迎初始化' }));
    await userEvent.click(screen.getByRole('button', { name: '设置' }));
    await userEvent.click(screen.getByRole('menuitem', { name: '更新 PAT' }));
    await userEvent.type(screen.getByLabelText('Qoder PAT'), 'demo-pat-b');
    await userEvent.click(screen.getByRole('button', { name: '更新连接' }));
    await waitFor(() => expect(retrySignal.aborted).toBe(true));
    await act(async () => release(json({ session: { ...session, botId: 'new', welcome: { status: 'sent', messageId: 'auto-id' } } })));
    expect(screen.queryByRole('textbox', { name: '消息' })).toBeNull();
    expect(screen.queryByRole('button', { name: '重试欢迎初始化' })).toBeNull();
  });
  it('切Bot后忽略迟到初始化结果并中止旧请求', async () => {
    welcomeBackend({ status: 'pending', noSession: true });
    const previous = globalThis.fetch;
    let release; let retrySignal;
    vi.stubGlobal('fetch', (url, options = {}) => {
      if (new URL(url).pathname === '/api/bots/new/session' && options.method === 'POST') {
        retrySignal = options.signal;
        return new Promise(resolve => { release = resolve; });
      }
      return previous(url, options);
    });
    render(<App />); await connect(); await createWelcomeBot();
    await userEvent.click(await screen.findByRole('button', { name: '重试欢迎初始化' }));
    await userEvent.click(screen.getByRole('button', { name: '打开 Bot 测试助手' }));
    expect(retrySignal.aborted).toBe(true);
    await act(async () => release(json({ session: { ...session, botId: 'new', welcome: { status: 'sent', messageId: 'auto-id' } } })));
    expect(screen.queryByText('欢迎，我可以帮你什么？')).toBeNull();
  });
});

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
    await userEvent.click(screen.getByRole('button', { name: '设置' }));
    await userEvent.click(screen.getByRole('menuitem', { name: '断开连接' }));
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
    expect(await chatLog().findByText('已有历史')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).not.toBeDisabled());
    await userEvent.type(screen.getByRole('textbox', { name: '消息' }), '你好{Enter}');
    expect(await chatLog().findByText('云端回复')).toBeInTheDocument();
    expect(chatLog().getAllByText('你好')).toHaveLength(1);
    expect(requests.filter(r => r.method === 'POST' && r.path.endsWith('/session'))).toHaveLength(0);
  });
  it('再次点击同Bot保留历史与当前流，不重新恢复或创建Session', async () => {
    render(<App />);
    await connect();
    const open = screen.getByRole('button', { name: '打开 Bot 测试助手' });
    await userEvent.click(open);
    await chatLog().findByText('已有历史');
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).not.toBeDisabled());
    const stream = requests.find(request => request.path.endsWith('/stream'));
    await userEvent.click(open);
    expect(chatLog().getByText('已有历史')).toBeInTheDocument();
    expect(stream.signal.aborted).toBe(false);
    act(() => emit({ type: 'message.complete', message: { id: 'late', sessionId: 's', role: 'assistant', text: '同一条流继续', images: [], createdAt: null } }, 'late'));
    expect(await chatLog().findByText('同一条流继续')).toBeInTheDocument();
    expect(requests.filter(request => request.path.endsWith('/stream'))).toHaveLength(1);
    expect(requests.filter(request => request.path.endsWith('/session'))).toHaveLength(1);
    expect(requests.filter(request => request.path.endsWith('/session') && request.method === 'POST')).toHaveLength(0);
  });
  it('名字和默认头像创建，模型菜单默认选中默认模型，不暴露提示词输入', async () => {
    render(<App />);
    await connect();
    await userEvent.click(screen.getByRole('button', { name: '新建 Bot' }));
    const dialog = screen.getByRole('dialog', { name: '新建 Bot' });
    // Issue #120: the model menu is listed between the name and the avatar; no prompt input.
    expect(within(dialog).queryByLabelText('提示词')).toBeNull();
    const modelMenu = within(dialog).getByRole('combobox', { name: '模型' });
    await waitFor(() => expect(modelMenu).toBeEnabled());
    expect(modelMenu).toHaveValue('model-qwen');
    expect(within(modelMenu).getByRole('option', { name: 'Qwen4-Max' })).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText('Bot名字'), '  abc  ');
    await userEvent.click(within(dialog).getByRole('button', { name: '创建' }));
    expect(await screen.findByRole('button', { name: '打开 Bot abc' })).toBeInTheDocument();
    expect(requests.find(r => r.path === '/api/bots' && r.method === 'POST').body).toMatchObject({ name: 'abc', avatar: { shape: 'star', color: 'blue' }, operationId: expect.any(String), modelId: 'model-qwen' });
    expect(requests.filter(r => r.method === 'POST' && r.path.endsWith('/session'))).toHaveLength(0);
  });
  it('创建未知只读核对更新侧栏，同名不判成功且缺失列表不能移除归档未知入口', async () => {
    render(<App />);
    await connect();
    deleteUnknown = true;
    await userEvent.click(await openBotAction());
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
    expect(await openBotAction('核对归档状态')).not.toBeDisabled();
    expect(within(screen.getByLabelText('Bot侧栏')).queryByText(/上次同步/)).toBeNull();
    expect(posts).toBe(1);
    expect(gets).toBe(1);
    expect(requests.filter(request => request.path.endsWith('/session') && request.method === 'POST')).toHaveLength(0);
  });
  it.each([
    ['list', '2026-11-03T10:00:00Z'], ['list', null],
    ['session', '2026-11-03T10:00:00Z'], ['session', null],
    ['history', '2026-11-03T10:00:00Z'], ['history', null],
  ])('%s离线缓存显示相对同步时间，无时间明确未同步', async (target, syncedAt) => {
    vi.setSystemTime(new Date('2026-11-06T10:00:00Z'));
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
    expect((await scope.findAllByText(/离线缓存/)).length).toBeGreaterThan(0);
    const time = await scope.findByText(syncedAt ? '3天前' : /尚未同步/);
    if (syncedAt) {
      expect(time).toHaveAttribute('dateTime', syncedAt);
      expect(time).toHaveAttribute('title', syncedAt);
    } else expect(time).toHaveTextContent('尚未同步');
    if (target === 'session') expect(scope.getByRole('button', { name: '开始对话' })).toBeDisabled();
    if (target === 'history') expect(scope.getByRole('textbox', { name: '消息' })).toBeDisabled();
  });
  it('在线时聊天区域与侧栏都隐藏上次同步时间与连接状态文案', async () => {
    const previousFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (url, options = {}) => {
      const path = new URL(url).pathname;
      const response = await previousFetch(url, options);
      if ((options.method || 'GET') !== 'GET' || !['/api/bots', '/api/sessions/s/messages'].includes(path)) return response;
      const value = await response.json();
      return json({ ...value, cache: { source: 'cloud', stale: false, syncedAt: '2026-11-03T10:00:00Z' } });
    });
    render(<App />);
    await connect();
    await userEvent.click(screen.getByRole('button', { name: '打开 Bot 测试助手' }));
    await chatLog().findByText('已有历史');
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).not.toBeDisabled());
    expect(screen.queryByText(/上次同步/)).toBeNull();
    expect(screen.queryByText('2026-11-03T10:00:00Z')).toBeNull();
    expect(screen.queryByText(/离线缓存/)).toBeNull();
    expect(document.querySelector('.qb-chat-stale')).toBeNull();
    expectNoChatConnectionStatus();
    expect(document.querySelector('.dsb-side-foot .qb-connected')).toHaveTextContent('已连接');
  });
  it('历史读取挂起时不显示连接状态且禁发，就绪后恢复发送', async () => {
    const previousFetch = globalThis.fetch;
    let releaseHistory;
    vi.stubGlobal('fetch', (url, options = {}) => {
      const path = new URL(url).pathname;
      if (path === '/api/sessions/s/messages' && (options.method || 'GET') === 'GET' && !releaseHistory?.released) {
        return new Promise(resolve => { releaseHistory = () => { releaseHistory.released = true; resolve(previousFetch(url, options)); }; });
      }
      return previousFetch(url, options);
    });
    render(<App />);
    await connect();
    await userEvent.click(screen.getByRole('button', { name: '打开 Bot 测试助手' }));
    await screen.findByRole('textbox', { name: '消息' });
    expect(screen.getByRole('textbox', { name: '消息' })).toBeDisabled();
    expectNoChatConnectionStatus();
    expect(document.querySelector('.dsb-side-foot .qb-connected')).toHaveTextContent('已连接');
    await act(async () => releaseHistory());
    expect(await chatLog().findByText('已有历史')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).not.toBeDisabled());
    expectNoChatConnectionStatus();
    await userEvent.type(screen.getByRole('textbox', { name: '消息' }), '你好{Enter}');
    expect(await chatLog().findByText('云端回复')).toBeInTheDocument();
    expectNoChatConnectionStatus();
  });
  it('ready后状态核对挂起时不显示连接状态且禁发，核对完成后恢复', async () => {
    const previousFetch = globalThis.fetch;
    let releaseStatus;
    let held = false;
    vi.stubGlobal('fetch', (url, options = {}) => {
      const path = new URL(url).pathname;
      if (path === '/api/sessions/s' && (options.method || 'GET') === 'GET' && !held) {
        held = true;
        return new Promise(resolve => { releaseStatus = () => resolve(previousFetch(url, options)); });
      }
      return previousFetch(url, options);
    });
    render(<App />);
    await connect();
    await userEvent.click(screen.getByRole('button', { name: '打开 Bot 测试助手' }));
    await chatLog().findByText('已有历史');
    await waitFor(() => expect(releaseStatus).toBeTypeOf('function'));
    expect(screen.getByRole('textbox', { name: '消息' })).toBeDisabled();
    expectNoChatConnectionStatus();
    await act(async () => releaseStatus());
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).not.toBeDisabled());
    expectNoChatConnectionStatus();
    await userEvent.type(screen.getByRole('textbox', { name: '消息' }), '你好{Enter}');
    expect(await chatLog().findByText('云端回复')).toBeInTheDocument();
    expectNoChatConnectionStatus();
  });
  it('断流重连期间不显示连接状态且禁发，重连成功后恢复发送', async () => {
    render(<App />);
    await connect();
    await userEvent.click(screen.getByRole('button', { name: '打开 Bot 测试助手' }));
    await chatLog().findByText('已有历史');
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).not.toBeDisabled());
    // 断流后进入 reconnecting，退避约 1s 后自动重建订阅；窗口内足以观察禁发与无状态文案。
    act(() => streamController.close());
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).toBeDisabled());
    expectNoChatConnectionStatus();
    expect(document.querySelector('.dsb-side-foot .qb-connected')).toHaveTextContent('已连接');
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).not.toBeDisabled(), { timeout: 2500 });
    expectNoChatConnectionStatus();
    await userEvent.type(screen.getByRole('textbox', { name: '消息' }), '重连后继续{Enter}');
    expect(await chatLog().findByText('云端回复')).toBeInTheDocument();
    expectNoChatConnectionStatus();
  });
  it('可重试错误进入重连：无连接状态文案，异常提示与同步按钮保留', async () => {
    render(<App />);
    await connect();
    await userEvent.click(screen.getByRole('button', { name: '打开 Bot 测试助手' }));
    await chatLog().findByText('已有历史');
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).not.toBeDisabled());
    act(() => emit({ type: 'error', error: { code: 'CLOUD_ERROR', message: '云端暂时不可用', retryable: true } }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).toBeDisabled());
    expectNoChatConnectionStatus();
    expect(document.querySelector('.qb-chat-error')).not.toBeNull();
    expect(screen.getByRole('button', { name: '同步历史与状态' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).not.toBeDisabled(), { timeout: 2500 });
    expectNoChatConnectionStatus();
    expect(screen.queryByRole('button', { name: '同步历史与状态' })).toBeNull();
  });
  it('不可重试错误停止连接：无连接状态文案，异常提示保留且持续禁发', async () => {
    render(<App />);
    await connect();
    await userEvent.click(screen.getByRole('button', { name: '打开 Bot 测试助手' }));
    await chatLog().findByText('已有历史');
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).not.toBeDisabled());
    act(() => emit({ type: 'error', error: { code: 'SESSION_UNAVAILABLE', message: '该会话已不可用', retryable: false } }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).toBeDisabled());
    expectNoChatConnectionStatus();
    expect(document.querySelector('.qb-chat-error')).not.toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('该会话已不可用');
    expect(screen.getByRole('button', { name: '同步历史与状态' })).toBeInTheDocument();
    expect(document.querySelector('.dsb-side-foot .qb-connected')).toHaveTextContent('已连接');
    await userEvent.click(screen.getByRole('button', { name: '同步历史与状态' }));
    await waitFor(() => expect(requests.filter(r => r.path === '/api/sessions/s/messages' && r.method === 'GET').length).toBeGreaterThan(1));
    expect(screen.getByRole('textbox', { name: '消息' })).toBeDisabled();
    expectNoChatConnectionStatus();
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
    await chatLog().findByText('已有历史');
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
    await userEvent.click(screen.getByRole('button', { name: '设置' }));
    await userEvent.click(screen.getByRole('menuitem', { name: '更新 PAT' }));
    await userEvent.type(screen.getByLabelText('Qoder PAT'), 'candidate');
    await userEvent.click(screen.getByRole('button', { name: '更新连接' }));
    await waitFor(() => expect(checks).toBe(1));
    expect(screen.queryByText('已有历史')).toBeNull();
    expect(stream.signal.aborted).toBe(true);
    expect(screen.getByLabelText('Qoder PAT')).toHaveValue('');
    await act(async () => release(json({ configured: true, revision: 'r2', sync: { status: 'ready', lastSyncedAt: null } })));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByRole('button', { name: '打开 Bot 新配置助手' })).toBeInTheDocument();
    // Issue #149: the MCP market reads its state once on the new revision as well.
    expect(revisions).toEqual(['r2', 'r2', 'r2']);
    expect(posts).toBe(1);
    expect(checks).toBe(1);
  });
  it('候选PAT的401保留旧连接和流，不进行配置核对', async () => {
    render(<App />);
    await connect();
    await userEvent.click(screen.getByRole('button', { name: '打开 Bot 测试助手' }));
    await chatLog().findByText('已有历史');
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).not.toBeDisabled());
    const stream = requests.find(request => request.path.endsWith('/stream'));
    const gets = requests.filter(request => request.path === '/api/config' && request.method === 'GET').length;
    await userEvent.click(screen.getByRole('button', { name: '设置' }));
    await userEvent.click(screen.getByRole('menuitem', { name: '更新 PAT' }));
    await userEvent.type(screen.getByLabelText('Qoder PAT'), 'invalid-candidate');
    await userEvent.click(screen.getByRole('button', { name: '更新连接' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/PAT 无效/);
    expect(stream.signal.aborted).toBe(false);
    expect(chatLog().getByText('已有历史')).toBeInTheDocument();
    expect(requests.filter(request => request.path === '/api/config' && request.method === 'GET')).toHaveLength(gets);
  });
  it('配置核对后忽略迟到候选POST成功，不回退revision', async () => {
    render(<App />);
    await connect();
    await userEvent.click(screen.getByRole('button', { name: '打开 Bot 测试助手' }));
    await chatLog().findByText('已有历史');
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
    await userEvent.click(screen.getByRole('button', { name: '设置' }));
    await userEvent.click(screen.getByRole('menuitem', { name: '更新 PAT' }));
    await userEvent.type(screen.getByLabelText('Qoder PAT'), 'candidate');
    await userEvent.click(screen.getByRole('button', { name: '更新连接' }));
    act(() => emit({ type: 'error', error: { code: 'CONFIG_CHANGED', message: '配置变化', retryable: false } }));
    await waitFor(() => expect(revisions).toEqual(['r2', 'r2', 'r2']));
    await act(async () => release(json({ configured: true, revision: 'old-candidate', sync: { status: 'ready', lastSyncedAt: null } })));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('button', { name: '打开 Bot 核对后的助手' })).toBeInTheDocument();
    // Issue #149: the MCP market reads its state once on the new revision as well.
    expect(revisions).toEqual(['r2', 'r2', 'r2']);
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
    await chatLog().findByText('已有历史');
    await userEvent.click(screen.getByRole('button', { name: '设置' }));
    await userEvent.click(screen.getByRole('menuitem', { name: '断开连接' }));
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
    await userEvent.click(await openBotAction());
    await userEvent.click(screen.getByRole('button', { name: '确认删除' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/待确认/);
    expect(screen.getByRole('button', { name: '打开 Bot 测试助手' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认删除' })).toBeDisabled();
  });

  it('删除结果未知先精确核对归档，不自动重复DELETE', async () => {
    render(<App />);
    await connect();
    deleteUnknown = true;
    await userEvent.click(await openBotAction());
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
    await userEvent.click(await openBotAction());
    await userEvent.click(screen.getByRole('button', { name: '确认删除' }));
    await screen.findByRole('alert');
    await userEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(screen.getByRole('button', { name: '开始对话' })).toBeDisabled();
    expect(screen.queryByText(/离线缓存/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '开始对话' }));
    const check = await openBotAction('核对归档状态');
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
    await userEvent.click(await openBotAction('核对归档状态'));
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
    await userEvent.click(await openBotAction());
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
    await chatLog().findByText('已有历史');
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).not.toBeDisabled());
    const stream = requests.find(request => request.path.endsWith('/stream'));
    deleteUnknown = true;
    await userEvent.click(await openBotAction());
    await userEvent.click(screen.getByRole('button', { name: '确认删除' }));
    await screen.findByRole('alert');
    await userEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(screen.getByRole('textbox', { name: '消息' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled();
    expect(screen.queryByText(/离线缓存/)).toBeNull();
    expect(stream.signal.aborted).toBe(false);
    expect(await openBotAction('核对归档状态')).not.toBeDisabled();
  });
  it('二次确认删除当前Bot，保留历史文案并清空当前聊天', async () => {
    render(<App />);
    await connect();
    await userEvent.click(screen.getByRole('button', { name: '打开 Bot 测试助手' }));
    await chatLog().findByText('已有历史');
    const deleteAction = await openBotAction();
    await waitFor(() => expect(deleteAction).not.toBeDisabled());
    await userEvent.click(deleteAction);
    expect(screen.getByText(/保留聊天历史/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '确认删除' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: '打开 Bot 测试助手' })).toBeNull());
    expect(screen.queryByText('已有历史')).toBeNull();
  });
});

describe('工作区极简空态（设计系统 v0.1.2）', () => {
  // 未连接、Bot 列表为空、拥有 Bot 但未选择时是同一空态：只有居中的眨眼形象（取代 U171 的图标、标题与标语）。
  const mascot = container => {
    const welcome = container.querySelector('.qb-welcome');
    const figure = welcome?.querySelector('svg.qb-mascot');
    expect(figure).not.toBeNull();
    expect(figure).toHaveAttribute('aria-hidden', 'true');
    expect(welcome.children).toHaveLength(1);
    expect(welcome.firstElementChild).toBe(figure);
    expect(within(welcome).queryByRole('button')).toBeNull();
    expect(within(welcome).queryByRole('heading')).toBeNull();
    expect(within(welcome).queryByText('Just for fun')).toBeNull();
    return figure;
  };
  it('未选择Bot时只展示眨眼形象，创建入口位于侧栏顶部', async () => {
    configured = true;
    const { container } = render(<App />);
    await screen.findByRole('button', { name: '打开 Bot 测试助手' });
    expect(mascot(container).querySelectorAll('g.qb-mascot-eye')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: '创建一个 Bot' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '新建 Bot' }));
    expect(screen.getByRole('dialog', { name: '新建 Bot' })).toBeInTheDocument();
  });
  it('未配置时背后是同一空态，不提供任何创建入口，但可在连接弹窗内调整外观', async () => {
    const { container } = render(<App />);
    await screen.findByLabelText('Qoder PAT');
    mascot(container);
    expect(screen.queryByRole('button', { name: '新建 Bot' })).toBeNull();
    expect(screen.getByRole('radio', { name: '深色' })).toBeInTheDocument();
  });
  it('点击侧栏品牌名返回工作区空态并清除当前Bot高亮', async () => {
    configured = true;
    const { container } = render(<App />);
    const row = await screen.findByRole('button', { name: '打开 Bot 测试助手' });
    await userEvent.click(row);
    await screen.findByRole('textbox', { name: '消息' });
    expect(container.querySelector('.qb-welcome')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'QoderBot' }));
    mascot(container);
    expect(row).not.toHaveAttribute('aria-current');
  });
});

describe('设置菜单（Issue 113）', () => {
  it('点设置在原地弹出紧凑菜单而不是大弹窗，Web 端没有检查更新入口，也不发出任何桌面更新请求', async () => {
    render(<App />);
    await connect();
    expect(screen.queryByRole('menu')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '设置' }));
    const menu = screen.getByRole('menu', { name: '设置菜单' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(menu).getAllByRole('menuitem').map(item => item.textContent)).toEqual(['外观', '动态效果', '更新 PAT', '断开连接']);
    expect(within(menu).getByRole('separator')).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: '检查更新' })).toBeNull();
    expect(requests.filter(request => request.path.startsWith('/api/desktop'))).toEqual([]);
    // 与 Bot 行右键菜单互斥：打开设置菜单会收起已展开的 Bot 行菜单。
    fireEvent.contextMenu(screen.getByRole('button', { name: `打开 Bot 测试助手` }), { clientX: 160, clientY: 240 });
    expect(screen.queryByRole('menu', { name: '设置菜单' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '设置' }));
    expect(screen.queryByRole('menu', { name: 'Bot 测试助手 菜单' })).toBeNull();
  });

  it('外观与动态效果在二级菜单中切换，即时生效且不中断当前会话、流与草稿', async () => {
    render(<App />);
    await connect();
    await userEvent.click(screen.getByRole('button', { name: '打开 Bot 测试助手' }));
    const composer = await screen.findByRole('textbox', { name: '消息' });
    await waitFor(() => expect(composer).not.toBeDisabled());
    await userEvent.type(composer, '尚未发送的草稿');
    const stream = requests.find(request => request.path.endsWith('/stream'));
    const configGets = requests.filter(request => request.path === '/api/config').length;
    await userEvent.click(screen.getByRole('button', { name: '设置' }));
    await userEvent.click(screen.getByRole('menuitem', { name: '外观' }));
    await userEvent.click(within(screen.getByRole('menu', { name: '外观选项' })).getByRole('menuitemradio', { name: '深色' }));
    expect(document.documentElement.dataset.qbTheme).toBe('dark');
    expect(JSON.parse(localStorage.getItem('qoderbot:theme:v1'))).toMatchObject({ appearance: 'dark' });
    await userEvent.click(screen.getByRole('menuitem', { name: '动态效果' }));
    await userEvent.click(within(screen.getByRole('menu', { name: '动态效果选项' })).getByRole('menuitemradio', { name: '关闭动效' }));
    expect(document.documentElement.dataset.qbMotion).toBe('off');
    expect(screen.getByRole('menu', { name: '设置菜单' })).toBeInTheDocument();
    expect(composer).toHaveValue('尚未发送的草稿');
    expect(stream.signal.aborted).toBe(false);
    // 焦点仍在二级菜单内：第一次 Escape 只收起二级菜单，第二次才收起整个菜单。
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('menu', { name: '动态效果选项' })).toBeNull();
    expect(screen.getByRole('menu', { name: '设置菜单' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    await userEvent.type(composer, '，继续输入');
    expect(composer).toHaveValue('尚未发送的草稿，继续输入');
    expect(requests.filter(request => request.path === '/api/config')).toHaveLength(configGets);
    expect(requests.filter(request => request.path.endsWith('/stream'))).toHaveLength(1);
  });

  it('更新 PAT 打开紧凑小窗：仅含说明、密码输入、错误提示与提交按钮', async () => {
    render(<App />);
    await connect();
    await userEvent.click(screen.getByRole('button', { name: '设置' }));
    await userEvent.click(screen.getByRole('menuitem', { name: '更新 PAT' }));
    const dialog = screen.getByRole('dialog', { name: '更新 PAT' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(within(dialog).getByLabelText('Qoder PAT')).toHaveValue('');
    expect(within(dialog).queryByRole('radio', { name: '深色' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: '断开连接' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: '清除已保存的 PAT' })).toBeNull();
    expect(within(dialog).queryByText(/应用更新/)).toBeNull();
    expect(within(dialog).getAllByRole('button').map(button => button.getAttribute('aria-label') || button.textContent).sort()).toEqual(['关闭对话框', '更新连接'].sort());
    await userEvent.type(within(dialog).getByLabelText('Qoder PAT'), 'invalid-candidate');
    await userEvent.click(within(dialog).getByRole('button', { name: '更新连接' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/PAT 无效/);
    await userEvent.click(within(dialog).getByRole('button', { name: '关闭对话框' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: '设置' })).toHaveFocus();
  });

  it('断开连接返回未连接页并告知聊天缓存仍保留；重新连接后提示消失', async () => {
    render(<App />);
    await connect();
    await userEvent.click(screen.getByRole('button', { name: '设置' }));
    await userEvent.click(screen.getByRole('menuitem', { name: '断开连接' }));
    const forced = await screen.findByRole('dialog', { name: '连接 Qoder Cloud Agents' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(within(forced).getByRole('status')).toHaveTextContent('已删除本机保存的 PAT；聊天缓存仍保留，云端任务可能继续执行或计费');
    expect(within(forced).queryByRole('alert')).toBeNull();
    expect(requests.filter(request => request.method === 'DELETE').map(request => request.path)).toEqual(['/api/config']);
    await userEvent.type(within(forced).getByLabelText('Qoder PAT'), 'demo-pat-a');
    await userEvent.click(within(forced).getByRole('button', { name: '连接' }));
    await screen.findByRole('button', { name: '打开 Bot 测试助手' });
    expect(screen.queryByRole('status')).toBeNull();
  });

  // Issue #152：桌面折叠偏好只在宽屏生效；窄屏抽屉始终是完整列表，抽屉内的侧栏按钮改为关闭抽屉并归还焦点。
  it('桌面折叠态缩窄后抽屉不渲染为图标列；抽屉内侧栏按钮关闭抽屉并归还焦点；恢复宽屏后保留折叠偏好', async () => {
    const media = new Map();
    const setNarrow = narrow => {
      const entry = media.get('(max-width: 768px)');
      entry.matches = narrow;
      act(() => entry.listeners.forEach(listener => listener()));
    };
    // 媒体查询结果在模块内按查询缓存：换一份新的 App 模块实例，本用例的断点切换不影响其他用例。
    vi.resetModules();
    const FreshApp = (await import('../App.jsx')).default;
    vi.stubGlobal('matchMedia', query => {
      const entry = { matches: false, listeners: [], addEventListener(type, listener) { this.listeners.push(listener); }, removeEventListener(type, listener) { this.listeners = this.listeners.filter(item => item !== listener); } };
      media.set(query, entry);
      return entry;
    });
    render(<FreshApp />);
    await connect();
    const frame = document.querySelector('.dsb-frame');
    const sidebar = () => document.querySelector('.dsb-side');
    // 展开态才渲染品牌名与 Bot 名称；折叠态只剩头像图标列。
    const expanded = () => Boolean(sidebar().querySelector('.qb-brand') && sidebar().querySelector('.bt-row-body'));
    await userEvent.click(screen.getByRole('button', { name: '折叠或展开侧栏' }));
    expect(frame).toHaveAttribute('data-rail');
    expect(expanded()).toBe(false);

    // 缩窄到抽屉断点：桌面折叠态不得带进 228px 抽屉，抽屉始终是完整列表。
    setNarrow(true);
    expect(frame).not.toHaveAttribute('data-rail');
    const opener = screen.getByRole('button', { name: '打开侧栏' });
    await userEvent.click(opener);
    expect(frame).toHaveAttribute('data-drawer-open');
    expect(frame).not.toHaveAttribute('data-rail');
    expect(expanded()).toBe(true);

    // 抽屉内的侧栏按钮不再切换折叠，而是关闭抽屉并把焦点还给「打开侧栏」按钮。
    await userEvent.click(screen.getByRole('button', { name: '折叠或展开侧栏' }));
    expect(frame).not.toHaveAttribute('data-drawer-open');
    expect(frame).not.toHaveAttribute('data-rail');
    // 按钮随抽屉收起重新挂载，按名称重新定位。
    expect(screen.getByRole('button', { name: '打开侧栏' })).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: '打开侧栏' }));
    expect(frame).toHaveAttribute('data-drawer-open');
    expect(expanded()).toBe(true);

    // Escape 与点击遮罩关闭抽屉时同样归还焦点。
    await userEvent.keyboard('{Escape}');
    expect(frame).not.toHaveAttribute('data-drawer-open');
    expect(screen.getByRole('button', { name: '打开侧栏' })).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: '打开侧栏' }));
    await userEvent.click(screen.getByRole('button', { name: '关闭侧栏' }));
    expect(frame).not.toHaveAttribute('data-drawer-open');
    expect(screen.getByRole('button', { name: '打开侧栏' })).toHaveFocus();

    // 回到宽屏：桌面折叠偏好原样保留，之后仍可在桌面正常展开。
    setNarrow(false);
    expect(frame).not.toHaveAttribute('data-drawer-open');
    expect(frame).toHaveAttribute('data-rail');
    expect(screen.queryByRole('button', { name: '打开侧栏' })).toBeNull();
    expect(expanded()).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: '折叠或展开侧栏' }));
    expect(frame).not.toHaveAttribute('data-rail');
    expect(expanded()).toBe(true);
  });

  it('窄屏抽屉内按 Escape 只收起设置菜单，不关闭抽屉；再按一次才关闭抽屉', async () => {
    vi.stubGlobal('matchMedia', query => ({ media: query, matches: true, addEventListener() {}, removeEventListener() {} }));
    render(<App />);
    await connect();
    await userEvent.click(screen.getByRole('button', { name: '打开侧栏' }));
    await userEvent.click(screen.getByRole('button', { name: '设置' }));
    await userEvent.click(screen.getByRole('menuitem', { name: '外观' }));
    await userEvent.click(within(screen.getByRole('menu', { name: '外观选项' })).getByRole('menuitemradio', { name: '深色' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('menu', { name: '外观选项' })).toBeNull();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.getByRole('button', { name: '设置' })).toHaveFocus();
    expect(document.querySelector('.dsb-frame')).toHaveAttribute('data-drawer-open');
    await userEvent.keyboard('{Escape}');
    expect(document.querySelector('.dsb-frame')).not.toHaveAttribute('data-drawer-open');
  });
});
