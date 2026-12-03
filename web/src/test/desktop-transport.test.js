import { afterEach, expect, it, vi } from 'vitest';
import { apiRequest } from '../api.js';
import { subscribeSession } from '../sse.js';

afterEach(() => vi.unstubAllGlobals());

const routes = [
  ['/api/config', 'GET', undefined, 'getConfig', {}],
  ['/api/config', 'POST', { pat: 'desktop-test-only' }, 'configure', { pat: 'desktop-test-only' }],
  ['/api/config', 'DELETE', undefined, 'disconnect', {}],
  ['/api/bots?page=next%2Bpage', 'GET', undefined, 'listBots', { page: 'next+page' }],
  ['/api/bots', 'POST', { name: '助手', operationId: 'op' }, 'createBot', { name: '助手', operationId: 'op' }],
  ['/api/bots/a', 'GET', undefined, 'getBot', { botId: 'a' }],
  ['/api/bots/a', 'DELETE', {}, 'archiveBot', { botId: 'a' }],
  ['/api/bots/a/name', 'POST', { name: '新名字' }, 'renameBot', { botId: 'a', name: '新名字' }],
  ['/api/bots/a/name/check', 'POST', { name: '新名字' }, 'checkBotName', { botId: 'a', name: '新名字' }],
  ['/api/bots/a/group', 'POST', { group: '工作' }, 'moveBot', { botId: 'a', group: '工作' }],
  ['/api/bots/a/group/check', 'POST', { group: '工作' }, 'checkBotGroup', { botId: 'a', group: '工作' }],
  ['/api/bots/a/session', 'GET', undefined, 'findSession', { botId: 'a' }],
  ['/api/bots/a/session', 'POST', {}, 'startSession', { botId: 'a' }],
  ['/api/sessions/s', 'GET', undefined, 'getSession', { sessionId: 's' }],
  ['/api/sessions/s/messages?page=p', 'GET', undefined, 'getHistory', { sessionId: 's', page: 'p' }],
  ['/api/sessions/s/messages', 'POST', { text: '你好' }, 'sendMessage', { sessionId: 's', text: '你好' }],
  ['/api/sessions/s/cancel', 'POST', {}, 'cancelSession', { sessionId: 's' }],
  ['/api/environment/default', 'POST', {}, 'ensureEnvironment', {}],
];

it.each(routes)('桌面 %s %s 只调用固定业务入口', async (path, method, body, operation, input) => {
  const call = vi.fn(async () => ({ ok: true, data: { value: 'confirmed' }, revision: 'r' }));
  const fetch = vi.fn(() => { throw new Error('不得访问 HTTP BFF'); });
  vi.stubGlobal('qoderbot', { [operation]: call });
  vi.stubGlobal('fetch', fetch);
  expect(await apiRequest(path, { method, body, revision: 'r' })).toEqual({ value: 'confirmed' });
  expect(call).toHaveBeenCalledWith(input, { requestId: expect.any(String), revision: 'r' });
  expect(fetch).not.toHaveBeenCalled();
});

it('IPC错误继续脱敏，未知发送结果不得变为可重试', async () => {
  vi.stubGlobal('qoderbot', { sendMessage: async () => ({ ok: false, status: 502,
    error: { code: 'SEND_OUTCOME_UNKNOWN', message: 'SYNTHETIC_SECRET', retryable: true } }) });
  const error = await apiRequest('/api/sessions/s/messages', { method: 'POST', body: { text: '你好' }, revision: 'r' }).catch(value => value);
  expect(error).toMatchObject({ code: 'SEND_OUTCOME_UNKNOWN', retryable: false, status: 502 });
  expect(error.message).not.toContain('SYNTHETIC_SECRET');
});

it('桌面纯文本 FormData 转为 text 入口', async () => {
  const call = vi.fn(async () => ({ ok: true, data: { sessionId: 's' }, revision: 'r' }));
  vi.stubGlobal('qoderbot', { sendMessage: call });
  const form = new FormData();
  form.append('text', '你好');
  await apiRequest('/api/sessions/s/messages', { method: 'POST', body: form, revision: 'r' });
  expect(call).toHaveBeenCalledWith({ sessionId: 's', text: '你好' }, { requestId: expect.any(String), revision: 'r' });
});

it('桌面附件发送明确拒绝而非静默丢弃', async () => {
  const call = vi.fn();
  vi.stubGlobal('qoderbot', { sendMessage: call });
  const form = new FormData();
  form.append('text', '看图');
  form.append('image', new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }), 'a.png');
  const error = await apiRequest('/api/sessions/s/messages', { method: 'POST', body: form, revision: 'r' }).catch(value => value);
  expect(error).toMatchObject({ code: 'INVALID_INPUT', status: 400 });
  expect(call).not.toHaveBeenCalled();
});

it('拒绝旧revision确认结果，并保留已确认操作的缓存告警', async () => {
  vi.stubGlobal('qoderbot', { listBots: async () => ({ ok: true, data: { items: [] }, revision: 'old' }) });
  await expect(apiRequest('/api/bots', { revision: 'new' })).rejects.toMatchObject({ code: 'CONFIG_CHANGED' });
  vi.stubGlobal('qoderbot', { listBots: async () => ({ ok: true, data: { items: [] }, revision: 'new', cacheWarning: 'CACHE_ERROR' }) });
  expect(await apiRequest('/api/bots', { revision: 'new' })).toEqual({ items: [], cacheWarning: 'CACHE_ERROR' });
});

it('桌面桥缺方法、返回损坏或未知路径时不会退回HTTP', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('qoderbot', {});
  await expect(apiRequest('/api/bots')).rejects.toMatchObject({ code: 'CLOUD_ERROR' });
  await expect(apiRequest('/api/unknown')).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  vi.stubGlobal('qoderbot', { listBots: async () => undefined });
  await expect(apiRequest('/api/bots')).rejects.toMatchObject({ code: 'CLOUD_ERROR' });
  expect(fetch).not.toHaveBeenCalled();
});

it('中止IPC读取会注销本地请求，不调用云取消', async () => {
  let id;
  const abort = vi.fn(async () => ({ ok: true }));
  const cancelSession = vi.fn();
  vi.stubGlobal('qoderbot', { listBots: (_input, options) => { id = options.requestId; return new Promise(() => {}); }, abort, cancelSession });
  const controller = new AbortController();
  const pending = apiRequest('/api/bots', { revision: 'r', signal: controller.signal });
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(abort).toHaveBeenCalledWith({ requestId: id });
  expect(cancelSession).not.toHaveBeenCalled();
});

it('已中止请求不提交任何IPC操作', async () => {
  const listBots = vi.fn();
  vi.stubGlobal('qoderbot', { listBots });
  const controller = new AbortController();
  controller.abort();
  await expect(apiRequest('/api/bots', { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
  expect(listBots).not.toHaveBeenCalled();
});

function streamBridge() {
  let listener;
  let options;
  const off = vi.fn(() => { listener = undefined; });
  const bridge = {
    onStream: callback => { listener = callback; return off; },
    subscribe: vi.fn(async (_input, value) => { options = value; return { ok: true, data: { subscriptionId: value.subscriptionId } }; }),
    unsubscribe: vi.fn(async () => ({ ok: true })),
    acknowledge: vi.fn(async () => ({ ok: true })),
  };
  return { bridge, off, emit: value => listener?.({ subscriptionId: options.subscriptionId, sessionId: 's', revision: 'r', ...value }) };
}

it('桌面流保留完整游标、顺序确认，结束时注销监听', async () => {
  const fixture = streamBridge();
  vi.stubGlobal('qoderbot', fixture.bridge);
  const events = [];
  const pending = subscribeSession('s', { cursor: 'confirmed', revision: 'r', onEvent: frame => events.push(frame) });
  await Promise.resolve();
  fixture.emit({ kind: 'frame', sequence: 1, frame: { event: { type: 'message.delta', sessionId: 's', messageId: 'm', text: '你' }, frameId: null } });
  fixture.emit({ kind: 'frame', sequence: 2, frame: { event: { type: 'message.complete', sessionId: 's', message: { id: 'm', sessionId: 's', role: 'assistant', text: '你好', images: [], createdAt: null } }, frameId: 'm' } });
  fixture.emit({ kind: 'end', result: { ok: true } });
  await pending;
  expect(events.map(frame => frame.frameId)).toEqual(['', 'm']);
  expect(fixture.bridge.subscribe).toHaveBeenCalledWith({ sessionId: 's', cursor: 'confirmed' }, { subscriptionId: expect.any(String), revision: 'r' });
  expect(fixture.bridge.acknowledge.mock.calls.map(call => call[0].sequence)).toEqual([1, 2]);
  expect(fixture.off).toHaveBeenCalledOnce();
  expect(fixture.bridge.unsubscribe).toHaveBeenCalledOnce();
});

it('桌面心跳保持订阅，不推进消息序号或完整游标', async () => {
  const fixture = streamBridge();
  vi.stubGlobal('qoderbot', fixture.bridge);
  const onEvent = vi.fn();
  const pending = subscribeSession('s', { revision: 'r', onEvent });
  await Promise.resolve();
  fixture.emit({ kind: 'heartbeat' });
  fixture.emit({ kind: 'end', result: { ok: true } });
  await pending;
  expect(onEvent).not.toHaveBeenCalled();
  expect(fixture.bridge.acknowledge).not.toHaveBeenCalled();
});

it('错误会话或旧revision的桌面帧不会污染当前流', async () => {
  const fixture = streamBridge();
  vi.stubGlobal('qoderbot', fixture.bridge);
  const onEvent = vi.fn();
  const controller = new AbortController();
  const pending = subscribeSession('s', { revision: 'r', signal: controller.signal, onEvent });
  await Promise.resolve();
  fixture.emit({ kind: 'frame', sequence: 1, revision: 'old', frame: { event: { type: 'ready', sessionId: 's' }, frameId: null } });
  fixture.emit({ kind: 'frame', sequence: 1, sessionId: 'other', frame: { event: { type: 'ready', sessionId: 'other' }, frameId: null } });
  controller.abort();
  await pending;
  expect(onEvent).not.toHaveBeenCalled();
  expect(fixture.bridge.acknowledge).not.toHaveBeenCalled();
  expect(fixture.off).toHaveBeenCalledOnce();
});

it.each([
  { event: { type: 'message.complete', sessionId: 's', message: { id: 'm', sessionId: 's', role: 'assistant', text: '完整', images: [], createdAt: null } }, frameId: 'wrong' },
  { event: { type: 'message.delta', sessionId: 's', messageId: 'm', text: '部分' }, frameId: null, sequence: 9 },
])('桌面损坏消息或乱序帧失败关闭并注销', async value => {
  const fixture = streamBridge();
  vi.stubGlobal('qoderbot', fixture.bridge);
  const pending = subscribeSession('s', { revision: 'r', onEvent: vi.fn() });
  await Promise.resolve();
  fixture.emit({ kind: 'frame', sequence: value.sequence ?? 1, frame: value });
  await expect(pending).rejects.toMatchObject({ code: 'CLOUD_ERROR' });
  expect(fixture.off).toHaveBeenCalledOnce();
  expect(fixture.bridge.unsubscribe).toHaveBeenCalledOnce();
});
