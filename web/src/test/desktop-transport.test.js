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
  ['/api/bots/b/messages', 'GET', undefined, 'getTimeline', { botId: 'b' }],
  ['/api/bots/b/messages?page=tl1.p', 'GET', undefined, 'getTimeline', { botId: 'b', page: 'tl1.p' }],
  ['/api/sessions/s/messages', 'POST', { text: '你好' }, 'sendMessage', { sessionId: 's', text: '你好' }],
  ['/api/sessions/s/cancel', 'POST', {}, 'cancelSession', { sessionId: 's' }],
  ['/api/environment/default', 'POST', {}, 'ensureEnvironment', {}],
  ['/api/models', 'GET', undefined, 'listModels', {}],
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

it('模型目录入口无桥接或带查询参数时不回退 HTTP，也不误走其它业务入口', async () => {
  const fetch = vi.fn(() => { throw new Error('不得访问 HTTP BFF'); });
  // A desktop shell whose bridge predates the catalog: the mapping exists but the bridge refuses.
  vi.stubGlobal('qoderbot', { listBots: vi.fn(), createBot: vi.fn() });
  vi.stubGlobal('fetch', fetch);
  await expect(apiRequest('/api/models', { revision: 'r' })).rejects.toMatchObject({ code: 'CLOUD_ERROR', status: 502 });
  // The catalog takes no query parameter; a page token is rejected instead of being dropped.
  const listModels = vi.fn(async () => ({ ok: true, data: { items: [] }, revision: 'r' }));
  vi.stubGlobal('qoderbot', { listModels });
  await expect(apiRequest('/api/models?page=p', { revision: 'r' })).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
  await expect(apiRequest('/api/models?x=1', { revision: 'r' })).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
  expect(listModels).not.toHaveBeenCalled();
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

it('桌面附件分块暂存后经 sendMessage 发送', async () => {
  const send = vi.fn(async () => ({ ok: true, data: { sessionId: 's' }, revision: 'r' }));
  const stage = vi.fn(async () => ({ ok: true, data: {} }));
  vi.stubGlobal('qoderbot', { sendMessage: send, stageAttachment: stage });
  const form = new FormData();
  form.append('text', '看图');
  form.append('image', new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }), 'a.png');
  form.append('file', new Blob(['# hi'], { type: 'text/markdown' }), 'n.md');
  await apiRequest('/api/sessions/s/messages', { method: 'POST', body: form, revision: 'r' });
  expect(stage).toHaveBeenCalledTimes(2);
  expect(stage.mock.calls[0][0]).toMatchObject({ kind: 'image', attachmentIndex: 0, chunkIndex: 0, name: 'a.png', mimeType: 'image/png' });
  expect(stage.mock.calls[1][0]).toMatchObject({ kind: 'file', attachmentIndex: 1, chunkIndex: 0, name: 'n.md', mimeType: 'text/markdown' });
  expect(stage.mock.calls[0][1]).toMatchObject({ revision: 'r', requestId: expect.any(String) });
  expect(send).toHaveBeenCalledWith({ sessionId: 's', text: '看图' }, { requestId: stage.mock.calls[0][1].requestId, revision: 'r' });
});

it('桌面大附件按 1MiB 分块顺序暂存', async () => {
  const stage = vi.fn(async () => ({ ok: true, data: {} }));
  const send = vi.fn(async () => ({ ok: true, data: { sessionId: 's' }, revision: 'r' }));
  vi.stubGlobal('qoderbot', { sendMessage: send, stageAttachment: stage });
  const bytes = new Uint8Array(2.5 * 1024 * 1024);
  const form = new FormData();
  form.append('text', '');
  form.append('file', new Blob([bytes], { type: 'application/octet-stream' }), 'big.md');
  await apiRequest('/api/sessions/s/messages', { method: 'POST', body: form, revision: 'r' });
  expect(stage).toHaveBeenCalledTimes(3);
  expect(stage.mock.calls.map(call => call[0].chunkIndex)).toEqual([0, 1, 2]);
  expect(stage.mock.calls.map(call => call[0].bytes.byteLength)).toEqual([1024 * 1024, 1024 * 1024, 0.5 * 1024 * 1024]);
  expect(stage.mock.calls.every(call => call[0].attachmentIndex === 0)).toBe(true);
  expect(send).toHaveBeenCalledWith({ sessionId: 's', text: '' }, { requestId: expect.any(String), revision: 'r' });
});

it('桌面暂存失败明确拒绝、清理暂存且不发送', async () => {
  const stage = vi.fn(async () => ({ ok: false, status: 413, error: { code: 'FILE_TOO_LARGE', message: 'x', retryable: false } }));
  const send = vi.fn();
  const abort = vi.fn(async () => ({ ok: true }));
  vi.stubGlobal('qoderbot', { sendMessage: send, stageAttachment: stage, abort });
  const form = new FormData();
  form.append('text', '看图');
  form.append('image', new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }), 'a.png');
  const error = await apiRequest('/api/sessions/s/messages', { method: 'POST', body: form, revision: 'r' }).catch(value => value);
  expect(error).toMatchObject({ code: 'FILE_TOO_LARGE', status: 413 });
  expect(send).not.toHaveBeenCalled();
  expect(abort).toHaveBeenCalledWith({ requestId: stage.mock.calls[0][1].requestId });
});

it('桌面缺少暂存能力时附件发送失败而非静默丢弃', async () => {
  const send = vi.fn();
  vi.stubGlobal('qoderbot', { sendMessage: send });
  const form = new FormData();
  form.append('text', '看图');
  form.append('image', new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }), 'a.png');
  const error = await apiRequest('/api/sessions/s/messages', { method: 'POST', body: form, revision: 'r' }).catch(value => value);
  expect(error).toMatchObject({ code: 'CLOUD_ERROR', status: 502 });
  expect(send).not.toHaveBeenCalled();
});

it('桌面暂存期间取消会中止并清理暂存', async () => {
  const controller = new AbortController();
  const stage = vi.fn(async () => { controller.abort(); return { ok: true, data: {} }; });
  const send = vi.fn();
  const abort = vi.fn(async () => ({ ok: true }));
  vi.stubGlobal('qoderbot', { sendMessage: send, stageAttachment: stage, abort });
  const form = new FormData();
  form.append('text', '看图');
  form.append('image', new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }), 'a.png');
  form.append('file', new Blob(['# hi'], { type: 'text/markdown' }), 'n.md');
  const error = await apiRequest('/api/sessions/s/messages', { method: 'POST', body: form, revision: 'r', signal: controller.signal }).catch(value => value);
  expect(error.name).toBe('AbortError');
  expect(stage).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
  expect(abort).toHaveBeenCalledWith({ requestId: stage.mock.calls[0][1].requestId });
});

it('桌面末块暂存期间取消不会继续发送', async () => {
  const controller = new AbortController();
  const stage = vi.fn(async () => { controller.abort(); return { ok: true, data: {} }; });
  const send = vi.fn();
  const abort = vi.fn(async () => ({ ok: true }));
  vi.stubGlobal('qoderbot', { sendMessage: send, stageAttachment: stage, abort });
  const form = new FormData();
  form.append('text', '看图');
  form.append('image', new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }), 'a.png');
  const error = await apiRequest('/api/sessions/s/messages', { method: 'POST', body: form, revision: 'r', signal: controller.signal }).catch(value => value);
  expect(error.name).toBe('AbortError');
  expect(stage).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
  expect(abort).toHaveBeenCalledWith({ requestId: stage.mock.calls[0][1].requestId });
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

// Issue #127: the properties panel routes. Each maps to one fixed IPC operation and never to HTTP.
const propertyRoutes = [
  ['/api/bots/a/model', 'GET', undefined, 'getBotModel', { botId: 'a' }],
  ['/api/bots/a/model', 'POST', { modelId: 'mode-x' }, 'updateBotModel', { botId: 'a', modelId: 'mode-x' }],
  ['/api/bots/a/model/check', 'POST', { modelId: 'mode-x' }, 'checkBotModel', { botId: 'a', modelId: 'mode-x' }],
  ['/api/bots/a/routines', 'GET', undefined, 'listRoutines', { botId: 'a' }],
  ['/api/bots/a/routines?page=offset%3A20', 'GET', undefined, 'listRoutines', { botId: 'a', page: 'offset:20' }],
  ['/api/bots/a/routines/r1/pause', 'POST', {}, 'pauseRoutine', { botId: 'a', routineId: 'r1' }],
  ['/api/bots/a/routines/r1/resume', 'POST', {}, 'resumeRoutine', { botId: 'a', routineId: 'r1' }],
  ['/api/bots/a/routines/r1/check', 'POST', { operation: 'pause' }, 'checkRoutine', { botId: 'a', routineId: 'r1', operation: 'pause' }],
];
const bridgeFor = (operation, call) => vi.stubGlobal('qoderbot', { [operation]: call });

it.each(propertyRoutes)('桌面属性面板 %s %s 只调用固定业务入口', async (path, method, body, operation, input) => {
  const call = vi.fn(async () => ({ ok: true, data: { value: 'confirmed' }, revision: 'r' }));
  const fetch = vi.fn(() => { throw new Error('不得访问 HTTP BFF'); });
  bridgeFor(operation, call);
  vi.stubGlobal('fetch', fetch);
  expect(await apiRequest(path, { method, body, revision: 'r' })).toEqual({ value: 'confirmed' });
  expect(call).toHaveBeenCalledTimes(1);
  expect(call).toHaveBeenCalledWith(input, { requestId: expect.any(String), revision: 'r' });
  expect(fetch).not.toHaveBeenCalled();
});

it('模型与定时任务入口拒绝查询参数、路径与请求体不一致的请求，不回退 HTTP', async () => {
  const fetch = vi.fn(() => { throw new Error('不得访问 HTTP BFF'); });
  vi.stubGlobal('fetch', fetch);
  // The model read, write and confirmation take no query parameter.
  const model = vi.fn(async () => ({ ok: true, data: { model: null }, revision: 'r' }));
  bridgeFor('getBotModel', model);
  await expect(apiRequest('/api/bots/a/model?page=p', { revision: 'r' })).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
  await expect(apiRequest('/api/bots/a/model/check', { revision: 'r' })).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
  await expect(apiRequest('/api/bots/a/model/x', { method: 'POST', body: { modelId: 'mode-x' }, revision: 'r' })).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
  expect(model).not.toHaveBeenCalled();
  // The body crosses the bridge exactly as sent; the main process rejects any field outside the
  // operation's whitelist (desktop/test/ipc.test.mjs), so the renderer never cleans or widens it.
  const update = vi.fn(async () => ({ ok: false, status: 400, error: { code: 'INVALID_INPUT', message: 'x', retryable: false } }));
  bridgeFor('updateBotModel', update);
  await expect(apiRequest('/api/bots/a/model', { method: 'POST', body: { modelId: 'mode-x', routineId: 'r1' }, revision: 'r' })).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
  expect(update).toHaveBeenCalledWith({ botId: 'a', modelId: 'mode-x', routineId: 'r1' }, { requestId: expect.any(String), revision: 'r' });

  // Routine writes refuse a body that carries the routine or Bot identity, and a page token.
  for (const [operation, action] of [['pauseRoutine', 'pause'], ['resumeRoutine', 'resume'], ['checkRoutine', 'check']]) {
    const call = vi.fn(async () => ({ ok: true, data: {}, revision: 'r' }));
    bridgeFor(operation, call);
    await expect(apiRequest(`/api/bots/a/routines/r1/${action}`, { method: 'POST', body: { routineId: 'other' }, revision: 'r' })).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
    await expect(apiRequest(`/api/bots/a/routines/r1/${action}`, { method: 'POST', body: { botId: 'other' }, revision: 'r' })).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
    await expect(apiRequest(`/api/bots/a/routines/r1/${action}?page=p`, { method: 'POST', body: {}, revision: 'r' })).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
    await expect(apiRequest(`/api/bots/a/routines/r1/${action}`, { method: 'GET', revision: 'r' })).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
    expect(call).not.toHaveBeenCalled();
  }
  // The routine list is read-only and its per-routine sub-paths are not mapped at all.
  const list = vi.fn(async () => ({ ok: true, data: { items: [] }, revision: 'r' }));
  bridgeFor('listRoutines', list);
  await expect(apiRequest('/api/bots/a/routines', { method: 'POST', body: {}, revision: 'r' })).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
  await expect(apiRequest('/api/bots/a/routines/r1', { revision: 'r' })).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
  await expect(apiRequest('/api/bots/a/routines/r1/archive', { method: 'POST', body: {}, revision: 'r' })).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
  await expect(apiRequest('/api/bots/a/routines?x=1', { revision: 'r' })).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
  expect(list).not.toHaveBeenCalled();

  // A desktop shell whose bridge predates the panel keeps failing closed instead of using HTTP.
  vi.stubGlobal('qoderbot', { listBots: vi.fn() });
  for (const [path, options] of [
    ['/api/bots/a/model', { revision: 'r' }], ['/api/bots/a/model', { method: 'POST', body: { modelId: 'mode-x' }, revision: 'r' }],
    ['/api/bots/a/model/check', { method: 'POST', body: { modelId: 'mode-x' }, revision: 'r' }], ['/api/bots/a/routines', { revision: 'r' }],
    ['/api/bots/a/routines/r1/pause', { method: 'POST', body: {}, revision: 'r' }],
  ]) await expect(apiRequest(path, options)).rejects.toMatchObject({ code: 'CLOUD_ERROR', status: 502 });
  expect(fetch).not.toHaveBeenCalled();
});
