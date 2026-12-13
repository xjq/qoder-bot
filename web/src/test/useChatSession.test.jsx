import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StrictMode } from 'react';
import { useChatSession } from '../useChatSession.js';

const session = { id: 's', botId: 'b', environmentId: 'env', status: 'idle', archived: false };
let controllers;
let requests;
let liveStatus;
let failSend;
let autoReady;
const frame = (event, id = '') => new TextEncoder().encode(`${id ? `id: ${id}\n` : ''}event: qoderbot\ndata: ${JSON.stringify({ sessionId: 's', ...event })}\n\n`);
function push(event, id) { controllers.at(-1).enqueue(frame(event, id)); }
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', 'X-QoderBot-Revision': 'r' } });

beforeEach(() => {
  controllers = []; requests = []; liveStatus = 'idle'; failSend = false; autoReady = true;
  vi.stubGlobal('fetch', async (url, options = {}) => {
    const path = new URL(url).pathname;
    requests.push({ path, options });
    if (path.endsWith('/stream')) return new Response(new ReadableStream({ start(controller) { controllers.push(controller); if (autoReady) controller.enqueue(frame({ type: 'ready' })); } }), { headers: { 'Content-Type': 'text/event-stream', 'X-QoderBot-Revision': 'r' } });
    if (path.endsWith('/cancel')) { liveStatus = 'idle'; return json({ sessionId: 's', status: 'canceling' }, 202); }
    if (options.method === 'POST') {
      if (failSend) throw new TypeError('network failure');
      liveStatus = 'running';
      return json({ sessionId: 's', userMessage: { id: 'u', sessionId: 's', role: 'user', text: options.body instanceof FormData ? options.body.get('text') : JSON.parse(options.body).text, images: [], createdAt: null } }, 202);
    }
    if (path.endsWith('/messages')) return json({ items: [], nextPage: null, latestEventId: 'last', session: { ...session, status: liveStatus }, cache: { source: 'cloud', stale: false, syncedAt: null } });
    return json({ session: { ...session, status: liveStatus } });
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('会话 hook', () => {
  it.each(['history', 'stream'])('欢迎%s未知结果停止连接后，只读核对可恢复订阅及发送', async source => {
    let failed = source === 'history';
    let welcome = { status: 'unknown', messageId: null };
    const previous = globalThis.fetch;
    vi.stubGlobal('fetch', async (url, options = {}) => {
      if (failed && new URL(url).pathname.endsWith('/messages') && options.method === 'GET') {
        return json({ error: { code: 'SEND_OUTCOME_UNKNOWN', message: '初始化结果待确认', retryable: false } }, 502);
      }
      const response = await previous(url, options);
      if (options.method === 'GET' && !new URL(url).pathname.endsWith('/stream')) {
        const body = await response.json(); return json({ ...body, session: { ...body.session, welcome } });
      }
      return response;
    });
    const initial = { ...session, welcome };
    const { result } = renderHook(() => useChatSession(initial, 'r'));
    if (source === 'stream') {
      await waitFor(() => expect(result.current.connection).toBe('ready'));
      act(() => push({ type: 'error', error: { code: 'SEND_OUTCOME_UNKNOWN', message: '初始化结果待确认', retryable: false } }));
    }
    await waitFor(() => expect(result.current.connection).toBe('error'));
    act(() => result.current.setDraft('欢迎恢复后继续聊天'));
    failed = false;
    welcome = { status: 'sent', messageId: 'auto-id' };
    await act(() => result.current.resync());
    await waitFor(() => expect(result.current.connection).toBe('ready'));
    expect(controllers).toHaveLength(source === 'history' ? 1 : 2);
    await act(() => result.current.send());
    expect(result.current.messages).toContainEqual(expect.objectContaining({ role: 'user', text: '欢迎恢复后继续聊天' }));
  });
  it.each(['pending', 'unknown'])('欢迎%s禁止直接send，只读resync更新welcome，不依赖props改变', async status => {
    let welcome = { status, messageId: null };
    const previous = globalThis.fetch;
    vi.stubGlobal('fetch', async (url, options = {}) => {
      const response = await previous(url, options);
      if (options.method === 'GET' && !new URL(url).pathname.endsWith('/stream')) {
        const body = await response.json();
        return json({ ...body, session: { ...body.session, welcome } });
      }
      return response;
    });
    const unchanged = { ...session, welcome };
    const { result } = renderHook(() => useChatSession(unchanged, 'r'));
    await waitFor(() => expect(result.current.connection).toBe('ready'));
    act(() => result.current.setDraft('正常用户消息'));
    await act(() => result.current.send());
    expect(requests.filter(request => request.options.method === 'POST')).toHaveLength(0);
    welcome = { status: 'sent', messageId: 'auto-id' };
    await act(() => result.current.resync());
    expect(result.current.welcome).toEqual(welcome);
    await act(() => result.current.send());
    expect(result.current.messages[0]).toMatchObject({ role: 'user', text: '正常用户消息' });
    expect(controllers).toHaveLength(1);
  });
  it('unknown欢迎不能被较旧pending历史降级；核对仍保持禁发', async () => {
    let welcome = { status: 'unknown', messageId: 'auto-id' };
    const previous = globalThis.fetch;
    vi.stubGlobal('fetch', async (url, options = {}) => {
      const response = await previous(url, options);
      if (options.method === 'GET' && !new URL(url).pathname.endsWith('/stream')) {
        const body = await response.json(); return json({ ...body, session: { ...body.session, welcome } });
      }
      return response;
    });
    const { result } = renderHook(() => useChatSession({ ...session, welcome }, 'r'));
    await waitFor(() => expect(result.current.connection).toBe('ready'));
    welcome = { status: 'pending', messageId: null };
    await act(() => result.current.resync());
    expect(result.current.welcome.status).toBe('unknown');
    act(() => result.current.setDraft('不能发送'));
    await act(() => result.current.send());
    expect(requests.filter(request => request.options.method === 'POST')).toHaveLength(0);
  });
  it('ready前禁发，建立订阅后同步实时状态', async () => {
    autoReady = false;
    const { result } = renderHook(() => useChatSession(session, 'r'));
    await waitFor(() => expect(controllers).toHaveLength(1));
    act(() => result.current.setDraft('hello'));
    await act(() => result.current.send());
    expect(requests.filter(request => request.options.method === 'POST')).toHaveLength(0);
    liveStatus = 'running';
    act(() => push({ type: 'ready' }));
    await waitFor(() => expect(result.current.connection).toBe('ready'));
    expect(result.current.status).toBe('running');
  });
  it.each([
    ['send', 'eof'], ['cancel', 'eof'], ['cache', 'eof'],
    ['send', 'network'], ['cancel', 'network'], ['cache', 'network'],
    ['send', 'resync'], ['cancel', 'resync'], ['cache', 'resync'],
  ])('重连ready保留%s/%s的核对告警，不自动重放或解除守卫', async (kind, disconnect) => {
    if (kind === 'cancel') {
      liveStatus = 'running';
      const previousFetch = globalThis.fetch;
      vi.stubGlobal('fetch', async (url, options = {}) => {
        const response = await previousFetch(url, options);
        if (new URL(url).pathname.endsWith('/cancel')) throw new TypeError('network failure');
        return response;
      });
    } else if (kind === 'cache') {
      const previousFetch = globalThis.fetch;
      vi.stubGlobal('fetch', async (url, options = {}) => {
        const response = await previousFetch(url, options);
        if (options.method === 'POST') response.headers.set('X-QoderBot-Cache-Status', 'error');
        return response;
      });
    }
    const { result } = renderHook(() => useChatSession(session, 'r'));
    await waitFor(() => expect(result.current.connection).toBe('ready'));
    act(() => result.current.setDraft('核对草稿'));
    if (kind === 'send') failSend = true;
    await act(() => kind === 'cancel' ? result.current.cancel() : result.current.send());
    const code = { send: 'SEND_OUTCOME_UNKNOWN', cancel: 'CANCEL_OUTCOME_UNKNOWN', cache: 'CACHE_ERROR' }[kind];
    const notice = result.current.error;
    expect(notice?.code).toBe(code);
    liveStatus = 'idle';
    if (disconnect === 'resync') {
      const previousFetch = globalThis.fetch;
      let failRead = true;
      vi.stubGlobal('fetch', async (url, options = {}) => {
        if (failRead && options.method === 'GET' && new URL(url).pathname.endsWith('/messages')) {
          failRead = false;
          throw new TypeError('read failed');
        }
        return previousFetch(url, options);
      });
      await act(() => result.current.resync());
      expect(result.current.error?.code).toBe('CLOUD_ERROR');
    }
    act(() => {
      if (disconnect === 'network') controllers.at(-1).error(Object.assign(new Error('link lost'), { code: 'CLOUD_ERROR', retryable: true }));
      else controllers.at(-1).close();
    });
    await waitFor(() => expect(controllers).toHaveLength(2), { timeout: 2500 });
    await waitFor(() => expect(result.current.connection).toBe('ready'));
    expect(result.current.error).toBe(notice);
    expect(result.current.error?.code).toBe(code);
    expect(kind === 'cancel' ? result.current.canceling : result.current.turnPending).toBe(true);
    expect(requests.filter(request => request.options.method === 'POST')).toHaveLength(1);
  });
  it('用户核对后明确开启新轮，旧写操作告警不得在下一次重连复活', async () => {
    const { result } = renderHook(() => useChatSession(session, 'r'));
    await waitFor(() => expect(result.current.connection).toBe('ready'));
    failSend = true;
    act(() => result.current.setDraft('旧轮'));
    await act(() => result.current.send());
    act(() => controllers.at(-1).error(Object.assign(new Error('link lost'), { code: 'CLOUD_ERROR', retryable: true })));
    await waitFor(() => expect(controllers).toHaveLength(2), { timeout: 2500 });
    await waitFor(() => expect(result.current.connection).toBe('ready'));
    expect(result.current.error?.code).toBe('SEND_OUTCOME_UNKNOWN');
    await act(() => result.current.resync());
    expect(result.current.turnPending).toBe(false);
    failSend = false;
    act(() => result.current.setDraft('新轮'));
    await act(() => result.current.send());
    act(() => push({ type: 'session.status', status: 'idle', archived: false }, 'next-idle'));
    liveStatus = 'idle';
    act(() => controllers.at(-1).close());
    await waitFor(() => expect(controllers).toHaveLength(3), { timeout: 2500 });
    await waitFor(() => expect(result.current.connection).toBe('ready'));
    expect(result.current.error).toBeNull();
    expect(requests.filter(request => request.options.method === 'POST')).toHaveLength(2);
  });
  it('双击只发送一次，202不解除当前轮等待', async () => {
    const { result } = renderHook(() => useChatSession(session, 'r'));
    await waitFor(() => expect(result.current.connection).toBe('ready'));
    act(() => result.current.setDraft('你好'));
    await act(async () => { await Promise.all([result.current.send(), result.current.send()]); });
    expect(requests.filter(request => request.options.method === 'POST')).toHaveLength(1);
    expect(result.current.draft).toBe('');
    expect(result.current.turnPending).toBe(true);
    act(() => push({ type: 'session.status', status: 'idle', archived: false }, 'done'));
    await waitFor(() => expect(result.current.turnPending).toBe(false));
  });
  it('blocked Bot的旧send函数也不能POST发送', async () => {
    const { result, rerender } = renderHook(({ blocked }) => useChatSession(session, 'r', blocked), { initialProps: { blocked: false } });
    await waitFor(() => expect(result.current.connection).toBe('ready'));
    act(() => result.current.setDraft('结果待确认不能发'));
    const send = result.current.send;
    rerender({ blocked: true });
    await act(() => send());
    await act(() => result.current.send());
    expect(requests.filter(request => request.options.method === 'POST')).toHaveLength(0);
    expect(result.current.draft).toBe('结果待确认不能发');
    expect(requests.find(request => request.path.endsWith('/stream')).options.signal.aborted).toBe(false);
  });
  it('发送结果未知保留草稿，不自动重发', async () => {
    const { result } = renderHook(() => useChatSession(session, 'r'));
    await waitFor(() => expect(result.current.connection).toBe('ready'));
    failSend = true;
    act(() => result.current.setDraft('不能自动重发'));
    await act(() => result.current.send());
    expect(result.current.draft).toBe('不能自动重发');
    expect(result.current.error.code).toBe('SEND_OUTCOME_UNKNOWN');
    expect(requests.filter(request => request.options.method === 'POST')).toHaveLength(1);
  });
  it('2xx响应损坏仍视为发送结果未知，不放行重复POST', async () => {
    const previousFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (url, options = {}) => options.method === 'POST'
      ? new Response('{', { status: 202, headers: { 'Content-Type': 'application/json' } })
      : previousFetch(url, options));
    const { result } = renderHook(() => useChatSession(session, 'r'));
    await waitFor(() => expect(result.current.connection).toBe('ready'));
    act(() => result.current.setDraft('响应未知'));
    await act(() => result.current.send());
    expect(result.current.error.code).toBe('SEND_OUTCOME_UNKNOWN');
    expect(result.current.turnPending).toBe(true);
    expect(result.current.draft).toBe('响应未知');
  });
  it('取消HTTP确认后核对实时idle，再释放发送守卫', async () => {
    liveStatus = 'running';
    const { result } = renderHook(() => useChatSession(session, 'r'));
    await waitFor(() => expect(result.current.connection).toBe('ready'));
    await act(async () => { await Promise.all([result.current.cancel(), result.current.cancel()]); });
    expect(requests.filter(request => request.path.endsWith('/cancel'))).toHaveLength(1);
    expect(result.current.canceling).toBe(false);
    expect(result.current.status).toBe('idle');
  });
  it.each(['history', 'status'])('resync的%s GET迟到idle不能解除其后send开启的新轮，历史仍按ID合并', async delayed => {
    const { result } = renderHook(() => useChatSession(session, 'r'));
    await waitFor(() => expect(result.current.connection).toBe('ready'));
    act(() => push({ type: 'message.complete', message: { id: 'shared', sessionId: 's', role: 'assistant', text: '直播完整消息', images: [], createdAt: null } }, 'shared'));
    await waitFor(() => expect(result.current.messages).toHaveLength(1));
    const previousFetch = globalThis.fetch;
    let release;
    const history = { items: [{ id: 'shared', sessionId: 's', role: 'assistant', text: '旧历史版本', createdAt: null }, { id: 'old', sessionId: 's', role: 'assistant', text: '补回历史', createdAt: null }], nextPage: null, latestEventId: 'old', session, cache: { source: 'cloud', stale: false, syncedAt: null } };
    vi.stubGlobal('fetch', (url, options = {}) => {
      const path = new URL(url).pathname;
      if (!options.method || options.method === 'GET') {
        if (path === '/api/sessions/s/messages' || path === '/api/sessions/s') {
          requests.push({ path, options });
          const response = json(path.endsWith('/messages') ? history : { session });
          return (delayed === 'history') === path.endsWith('/messages') ? new Promise(resolve => { release = () => resolve(response); }) : Promise.resolve(response);
        }
      }
      return previousFetch(url, options);
    });
    let syncing;
    act(() => { syncing = result.current.resync(); });
    await waitFor(() => expect(release).toBeTypeOf('function'));
    act(() => result.current.setDraft('新一轮'));
    await act(() => result.current.send());
    expect(result.current.turnPending).toBe(true);
    await act(async () => { release(); await syncing; });
    expect(result.current.turnPending).toBe(true);
    expect(result.current.messages.filter(message => message.id === 'shared')).toHaveLength(1);
    expect(result.current.messages.find(message => message.id === 'shared').text).toBe('直播完整消息');
    expect(result.current.messages.find(message => message.id === 'old').text).toBe('补回历史');
    act(() => result.current.setDraft('不可发第二轮'));
    await act(() => result.current.send());
    expect(requests.filter(request => request.options.method === 'POST')).toHaveLength(1);
  });
  it.each(['message.start', 'session.status'])('迟到resync status不能覆盖新的直播%s', async type => {
    const { result } = renderHook(() => useChatSession(session, 'r'));
    await waitFor(() => expect(result.current.connection).toBe('ready'));
    const previousFetch = globalThis.fetch;
    let release;
    vi.stubGlobal('fetch', (url, options = {}) => new URL(url).pathname === '/api/sessions/s'
      ? new Promise(resolve => { release = () => resolve(json({ session })); }) : previousFetch(url, options));
    let syncing;
    act(() => { syncing = result.current.resync(); });
    await waitFor(() => expect(release).toBeTypeOf('function'));
    act(() => push(type === 'message.start' ? { type, messageId: 'live' } : { type, status: 'running', archived: false }, type === 'session.status' ? 'running' : undefined));
    await waitFor(() => expect(type === 'message.start' ? result.current.turnPending : result.current.status).toBe(type === 'message.start' ? true : 'running'));
    await act(async () => { release(); await syncing; });
    expect(type === 'message.start' ? result.current.turnPending : result.current.status).toBe(type === 'message.start' ? true : 'running');
  });
  it('resync archived idle映射unavailable并禁止发送', async () => {
    const { result } = renderHook(() => useChatSession(session, 'r'));
    await waitFor(() => expect(result.current.connection).toBe('ready'));
    const previousFetch = globalThis.fetch;
    vi.stubGlobal('fetch', (url, options = {}) => new URL(url).pathname === '/api/sessions/s'
      ? Promise.resolve(json({ session: { ...session, archived: true } })) : previousFetch(url, options));
    await act(() => result.current.resync());
    expect(result.current.status).toBe('unavailable');
    act(() => result.current.setDraft('不能发送'));
    await act(() => result.current.send());
    expect(requests.filter(request => request.options.method === 'POST')).toHaveLength(0);
  });
  it('cancel开启使旧resync失效，迟到idle不能覆盖running', async () => {
    liveStatus = 'running';
    const { result } = renderHook(() => useChatSession(session, 'r'));
    await waitFor(() => expect(result.current.connection).toBe('ready'));
    const previousFetch = globalThis.fetch;
    let releaseStatus;
    let releaseCancel;
    vi.stubGlobal('fetch', (url, options = {}) => {
      const path = new URL(url).pathname;
      if (path === '/api/sessions/s') return new Promise(resolve => { releaseStatus = () => resolve(json({ session })); });
      if (path.endsWith('/cancel')) return new Promise(resolve => { releaseCancel = () => resolve(json({ sessionId: 's', status: 'canceling' }, 202)); });
      return previousFetch(url, options);
    });
    let syncing;
    let canceling;
    act(() => { syncing = result.current.resync(); });
    await waitFor(() => expect(releaseStatus).toBeTypeOf('function'));
    act(() => { canceling = result.current.cancel(); });
    await waitFor(() => expect(releaseCancel).toBeTypeOf('function'));
    await act(async () => { releaseStatus(); await syncing; });
    expect(result.current.status).toBe('running');
    expect(result.current.canceling).toBe(true);
    vi.stubGlobal('fetch', previousFetch);
    liveStatus = 'idle';
    await act(async () => { releaseCancel(); await canceling; });
    expect(result.current.canceling).toBe(false);
  });
  it('迟到confirmCancellation的idle不能覆盖新直播running或释放取消守卫', async () => {
    liveStatus = 'running';
    const { result } = renderHook(() => useChatSession(session, 'r'));
    await waitFor(() => expect(result.current.connection).toBe('ready'));
    const previousFetch = globalThis.fetch;
    let release;
    vi.stubGlobal('fetch', (url, options = {}) => new URL(url).pathname === '/api/sessions/s'
      ? new Promise(resolve => { release = () => resolve(json({ session })); }) : previousFetch(url, options));
    let canceling;
    act(() => { canceling = result.current.cancel(); });
    await waitFor(() => expect(release).toBeTypeOf('function'));
    act(() => { push({ type: 'message.start', messageId: 'late-start' }); push({ type: 'session.status', status: 'running', archived: false }, 'late-running'); });
    await waitFor(() => expect(result.current.turnPending).toBe(true));
    await act(async () => { release(); await canceling; });
    expect(result.current.status).toBe('running');
    expect(result.current.turnPending).toBe(true);
    expect(result.current.canceling).toBe(true);
    vi.stubGlobal('fetch', previousFetch);
    await act(() => result.current.resync());
    expect(result.current.canceling).toBe(false);
    expect(result.current.turnPending).toBe(false);
  });
  it('取消核对archived idle不得误映射为可发送idle', async () => {
    liveStatus = 'running';
    const { result } = renderHook(() => useChatSession(session, 'r'));
    await waitFor(() => expect(result.current.connection).toBe('ready'));
    const previousFetch = globalThis.fetch;
    vi.stubGlobal('fetch', (url, options = {}) => new URL(url).pathname === '/api/sessions/s'
      ? Promise.resolve(json({ session: { ...session, archived: true } })) : previousFetch(url, options));
    await act(() => result.current.cancel());
    expect(result.current.status).toBe('unavailable');
    act(() => result.current.setDraft('归档不可发送'));
    await act(() => result.current.send());
    expect(requests.filter(request => request.path.endsWith('/messages') && request.options.method === 'POST')).toHaveLength(0);
  });
  it('断流清空临时文本，并用start前完整游标重建', async () => {
    const { result } = renderHook(() => useChatSession(session, 'r'));
    await waitFor(() => expect(result.current.connection).toBe('ready'));
    liveStatus = 'running';
    act(() => { push({ type: 'message.start', messageId: 'm' }); push({ type: 'message.delta', messageId: 'm', text: '半截' }); push({ type: 'cursor' }, 'later'); });
    await waitFor(() => expect(result.current.messages[0]?.text).toBe('半截'));
    act(() => controllers.at(-1).close());
    await waitFor(() => expect(result.current.connection).toBe('reconnecting'));
    expect(result.current.messages).toEqual([]);
    await waitFor(() => expect(controllers).toHaveLength(2), { timeout: 2500 });
    const streams = requests.filter(request => request.path.endsWith('/stream'));
    expect(streams[1].options.headers.get('Last-Event-ID')).toBe('last');
    act(() => { push({ type: 'message.start', messageId: 'm' }); push({ type: 'message.delta', messageId: 'm', text: '完整' }); });
    await waitFor(() => expect(result.current.messages[0]?.text).toBe('完整'));
  });
  it('游标恢复后出现永久401仍停止重连', async () => {
    const previousFetch = globalThis.fetch;
    let attempts = 0;
    vi.stubGlobal('fetch', async (url, options) => {
      if (new URL(url).pathname.endsWith('/stream')) {
        attempts++;
        return attempts === 1
          ? json({ error: { code: 'INVALID_INPUT', message: '失效游标', retryable: false } }, 400)
          : json({ error: { code: 'PAT_INVALID', message: '失效凭据', retryable: false } }, 401);
      }
      return previousFetch(url, options);
    });
    const { result } = renderHook(() => useChatSession(session, 'r'));
    await waitFor(() => expect(result.current.connection).toBe('error'), { timeout: 2500 });
    expect(result.current.error.code).toBe('PAT_INVALID');
    expect(attempts).toBe(2);
  });
  it('StrictMode清理旧订阅，卸载取消所有流', async () => {
    const { result, unmount } = renderHook(() => useChatSession(session, 'r'), { wrapper: StrictMode });
    await waitFor(() => expect(result.current.connection).toBe('ready'));
    unmount();
    expect(requests.filter(request => request.path.endsWith('/stream')).every(request => request.options.signal.aborted)).toBe(true);
  });
  it('切Session后忽略旧请求，旧SSE被取消', async () => {
    const { result, rerender, unmount } = renderHook(({ value }) => useChatSession(value, 'r'), { initialProps: { value: session } });
    await waitFor(() => expect(result.current.connection).toBe('ready'));
    const oldStream = requests.find(request => request.path.endsWith('/stream'));
    rerender({ value: null });
    expect(oldStream.options.signal.aborted).toBe(true);
    expect(result.current.messages).toEqual([]);
    unmount();
  });
  it('session.rotated上抛切换回调，停止旧流重连', async () => {
    const onRotated = vi.fn();
    const { result } = renderHook(() => useChatSession(session, 'r', false, { onRotated }));
    await waitFor(() => expect(result.current.connection).toBe('ready'));
    const streamsBefore = requests.filter(request => request.path.endsWith('/stream')).length;
    act(() => push({ type: 'session.rotated', botId: 'b', newSessionId: 's2' }));
    await waitFor(() => expect(onRotated).toHaveBeenCalledWith('s2'));
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(requests.filter(request => request.path.endsWith('/stream')).length).toBe(streamsBefore);
    expect(result.current.connection).not.toBe('error');
  });
  it('轮换重挂载按restoreDraft恢复草稿且只消费一次', async () => {
    const onRestoreDone = vi.fn();
    const { result } = renderHook(() => useChatSession(session, 'r', false, { restoreDraft: '轮换前的草稿', onRestoreDone }));
    await waitFor(() => expect(result.current.connection).toBe('ready'));
    expect(result.current.draft).toBe('轮换前的草稿');
    expect(onRestoreDone).toHaveBeenCalledOnce();
  });
});
