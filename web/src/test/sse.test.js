import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSseParser, subscribeSession } from '../sse.js';

afterEach(() => vi.unstubAllGlobals());
const complete = { type: 'message.complete', sessionId: 's', message: { id: 'm', sessionId: 's', role: 'assistant', text: '你好', images: [], createdAt: null } };
const encoded = `id: m\nevent: qoderbot\ndata: ${JSON.stringify(complete)}\n\n`;

describe('本地 SSE 解析', () => {
  it('处理跨块、CRLF、多行data和心跳', () => {
    const frames = [];
    const parser = createSseParser(frame => frames.push(frame));
    parser.push(': heartbeat\r');
    parser.push('\n\r\nid: a\r\nevent: qoderbot\r\ndata: {\r\ndata: "type":"ready"}\r');
    parser.push('\n\r\n' + encoded);
    expect(frames).toEqual([
      { id: 'a', event: 'qoderbot', data: '{\n"type":"ready"}' },
      { id: 'm', event: 'qoderbot', data: JSON.stringify(complete) },
    ]);
  });
  it('不会给没有id的delta继承前一个完整游标', () => {
    const frames = [];
    const parser = createSseParser(frame => frames.push(frame));
    parser.push(encoded + 'event: qoderbot\ndata: delta\n\n');
    expect(frames[1].id).toBe('');
  });
  it('丢弃没有结束空行的截断帧', () => {
    const frames = [];
    const parser = createSseParser(frame => frames.push(frame));
    parser.push('data: truncated');
    parser.finish();
    expect(frames).toEqual([]);
  });
  it('单个超过1MiB读取块中的多个合法帧全部解析', () => {
    const frames = [];
    const parser = createSseParser(frame => frames.push(frame));
    const data = 'x'.repeat(1024);
    const chunk = `data: ${data}\n\n`.repeat(1100);
    expect(chunk.length).toBeGreaterThan(1024 * 1024);
    expect(() => parser.push(chunk)).not.toThrow();
    expect(frames).toHaveLength(1100);
    expect(frames.every(frame => frame.data === data)).toBe(true);
  });
  it.each(['', '\n\n'])('拒绝超过1MiB的单行/单帧，结束符=%j', ending => {
    const frames = [];
    const parser = createSseParser(frame => frames.push(frame));
    expect(() => parser.push('data: ' + 'x'.repeat(1024 * 1024) + ending)).toThrow('事件流数据过大');
    expect(frames).toEqual([]);
  });
  it('跨块多行累计单帧超过1MiB时拒绝而不发出消息', () => {
    const frames = [];
    const parser = createSseParser(frame => frames.push(frame));
    const line = 'data: ' + 'x'.repeat(600 * 1024) + '\n';
    parser.push(line);
    expect(() => parser.push(line + '\n')).toThrow('事件流数据过大');
    expect(frames).toEqual([]);
  });
  it('未完成行与当前帧累计超过1MiB时立即拒绝', () => {
    const parser = createSseParser(() => {});
    parser.push('data: ' + 'x'.repeat(600 * 1024) + '\n');
    expect(() => parser.push('data: ' + 'x'.repeat(600 * 1024))).toThrow('事件流数据过大');
  });
  it('按UTF-8字节跨块解码并携带revision和cursor', async () => {
    const bytes = new TextEncoder().encode(encoded);
    const fetch = vi.fn(async () => new Response(new ReadableStream({ start(controller) { for (const byte of bytes) controller.enqueue(Uint8Array.of(byte)); controller.close(); } }), { headers: { 'Content-Type': 'text/event-stream', 'X-QoderBot-Revision': 'r' } }));
    vi.stubGlobal('fetch', fetch);
    const events = [];
    await subscribeSession('s', { revision: 'r', cursor: 'previous', onEvent: value => events.push(value) });
    expect(events).toEqual([{ event: complete, frameId: 'm' }]);
    expect(fetch.mock.calls[0][1].headers.get('Last-Event-ID')).toBe('previous');
    expect(fetch.mock.calls[0][1].headers.get('X-QoderBot-Revision')).toBe('r');
  });
  it('拒绝损坏JSON、错误角色与其他会话的消息', async () => {
    for (const data of ['{', JSON.stringify({ ...complete, sessionId: 'other' }), JSON.stringify({ ...complete, message: { ...complete.message, role: 'tool' } })]) {
      vi.stubGlobal('fetch', async () => new Response(`event: qoderbot\ndata: ${data}\n\n`, { headers: { 'Content-Type': 'text/event-stream' } }));
      await expect(subscribeSession('s', { revision: 'r', onEvent: vi.fn() })).rejects.toMatchObject({ code: 'CLOUD_ERROR' });
    }
  });
  it('SSE只请求同源/api，显式禁止重定向并限制同源凭据', async () => {
    const fetch = vi.fn(async () => new Response('', { headers: { 'Content-Type': 'text/event-stream' } }));
    vi.stubGlobal('fetch', fetch);
    await subscribeSession('s', { revision: 'r', onEvent: vi.fn() });
    const [url, options] = fetch.mock.calls[0];
    expect(url.origin).toBe(globalThis.location.origin);
    expect(url.pathname).toBe('/api/sessions/s/stream');
    expect(options).toMatchObject({ redirect: 'error', credentials: 'same-origin', cache: 'no-store' });
  });
  it('拒绝HTML代理响应，不把页面当作事件流', async () => {
    vi.stubGlobal('fetch', async () => new Response('<html>secret stack</html>'));
    await expect(subscribeSession('s', { onEvent: vi.fn() })).rejects.toMatchObject({ code: 'CLOUD_ERROR' });
  });
  it('契约v14的skill.result帧按cursor容忍降级，不渲染为成功卡片', async () => {
    const skillResult = { type: 'skill.result', sessionId: 's', eventId: 'evt_skill', status: 'created', skill: { id: 'skill_1', name: 'my-skill' }, error: null };
    vi.stubGlobal('fetch', async () => new Response(`id: evt_skill\nevent: qoderbot\ndata: ${JSON.stringify(skillResult)}\n\n`, { headers: { 'Content-Type': 'text/event-stream' } }));
    const events = [];
    await subscribeSession('s', { revision: 'r', onEvent: value => events.push(value) });
    expect(events).toEqual([{ event: { type: 'cursor', sessionId: 's' }, frameId: 'evt_skill' }]);
  });
  it('用户取消时取消reader，停止旧事件', async () => {
    const cancel = vi.fn();
    vi.stubGlobal('fetch', async () => new Response(new ReadableStream({ cancel }), { headers: { 'Content-Type': 'text/event-stream' } }));
    const controller = new AbortController();
    const pending = subscribeSession('s', { signal: controller.signal, onEvent: vi.fn() });
    await Promise.resolve();
    controller.abort();
    await pending;
    expect(cancel).toHaveBeenCalledOnce();
  });
  it('契约v18的session.rotated帧通过校验且不携带恢复游标', async () => {
    const rotated = { type: 'session.rotated', sessionId: 's', botId: 'agent_demo', newSessionId: 'sess_new' };
    vi.stubGlobal('fetch', async () => new Response(`event: qoderbot\ndata: ${JSON.stringify(rotated)}\n\n`, { headers: { 'Content-Type': 'text/event-stream' } }));
    const events = [];
    await subscribeSession('s', { revision: 'r', onEvent: value => events.push(value) });
    expect(events).toEqual([{ event: rotated, frameId: '' }]);
  });
  it('拒绝非法session.rotated帧：缺失字段、同会话或带SSE id', async () => {
    const bad = [
      { type: 'session.rotated', sessionId: 's', botId: 'agent_demo' },
      { type: 'session.rotated', sessionId: 's', botId: 'agent_demo', newSessionId: 's' },
      { type: 'session.rotated', sessionId: 's', botId: '', newSessionId: 'sess_new' },
    ];
    for (const value of bad) {
      vi.stubGlobal('fetch', async () => new Response(`event: qoderbot\ndata: ${JSON.stringify(value)}\n\n`, { headers: { 'Content-Type': 'text/event-stream' } }));
      await expect(subscribeSession('s', { revision: 'r', onEvent: vi.fn() })).rejects.toMatchObject({ code: 'CLOUD_ERROR' });
    }
    vi.stubGlobal('fetch', async () => new Response(`id: evt_x\nevent: qoderbot\ndata: ${JSON.stringify({ type: 'session.rotated', sessionId: 's', botId: 'agent_demo', newSessionId: 'sess_new' })}\n\n`, { headers: { 'Content-Type': 'text/event-stream' } }));
    const events = [];
    await subscribeSession('s', { revision: 'r', onEvent: value => events.push(value) });
    expect(events).toEqual([{ event: { type: 'session.rotated', sessionId: 's', botId: 'agent_demo', newSessionId: 'sess_new' }, frameId: '' }]);
  });
});
