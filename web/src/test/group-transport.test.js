import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '../api.js';
import { subscribeSession } from '../sse.js';

afterEach(() => vi.unstubAllGlobals());

const groupRoutes = [
  ['/api/bots/group', 'POST', { name: '研发群', operationId: 'op', members: ['agent_a'] }, 'createGroupBot', { name: '研发群', operationId: 'op', members: ['agent_a'] }],
  ['/api/bots/g/members', 'GET', undefined, 'getGroupMembers', { botId: 'g' }],
  ['/api/bots/g/members', 'POST', { members: ['agent_a', 'agent_b'] }, 'updateGroupMembers', { botId: 'g', members: ['agent_a', 'agent_b'] }],
  ['/api/bots/g/members/check', 'POST', { members: ['agent_a'] }, 'checkGroupMembers', { botId: 'g', members: ['agent_a'] }],
];

describe('C161 桌面受限桥群聊传输', () => {
  it.each(groupRoutes)('桌面 %s %s 只调用固定群聊业务入口，不回退 HTTP', async (path, method, body, operation, input) => {
    const call = vi.fn(async () => ({ ok: true, data: { value: 'confirmed' }, revision: 'r' }));
    const fetch = vi.fn(() => { throw new Error('不得访问 HTTP BFF'); });
    vi.stubGlobal('qoderbot', { [operation]: call });
    vi.stubGlobal('fetch', fetch);
    expect(await apiRequest(path, { method, body, revision: 'r' })).toEqual({ value: 'confirmed' });
    expect(call).toHaveBeenCalledWith(input, { requestId: expect.any(String), revision: 'r' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('POST /api/bots/group 不被误当作 botId 段而走 createBot', async () => {
    const createBot = vi.fn(async () => ({ ok: true, data: {}, revision: 'r' }));
    const createGroupBot = vi.fn(async () => ({ ok: true, data: { bot: { kind: 'group' } }, revision: 'r' }));
    vi.stubGlobal('qoderbot', { createBot, createGroupBot });
    await apiRequest('/api/bots/group', { method: 'POST', body: { name: '群', operationId: 'op', members: ['a'] }, revision: 'r' });
    expect(createBot).not.toHaveBeenCalled();
    expect(createGroupBot).toHaveBeenCalledTimes(1);
  });

  it('缺少群聊桥方法时失败关闭，绝不回退 HTTP', async () => {
    const fetch = vi.fn(() => { throw new Error('不得访问 HTTP BFF'); });
    vi.stubGlobal('qoderbot', {});
    vi.stubGlobal('fetch', fetch);
    await expect(apiRequest('/api/bots/group', { method: 'POST', body: { name: '群', members: ['a'] }, revision: 'r' }))
      .rejects.toMatchObject({ code: 'CLOUD_ERROR' });
    await expect(apiRequest('/api/bots/g/members', { revision: 'r' })).rejects.toMatchObject({ code: 'CLOUD_ERROR' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('FormData 的 mentions 以 botId 数组进入 sendMessage，空数组与非群聊不携带', async () => {
    const send = vi.fn(async () => ({ ok: true, data: { sessionId: 's' }, revision: 'r' }));
    vi.stubGlobal('qoderbot', { sendMessage: send });
    const form = new FormData();
    form.append('text', '@星星助手 A 你好');
    form.append('mentions', JSON.stringify(['agent_a', 'agent_b']));
    await apiRequest('/api/sessions/s/messages', { method: 'POST', body: form, revision: 'r' });
    expect(send).toHaveBeenCalledWith({ sessionId: 's', text: '@星星助手 A 你好', mentions: ['agent_a', 'agent_b'] },
      { requestId: expect.any(String), revision: 'r' });
    const empty = new FormData();
    empty.append('text', '普通消息');
    empty.append('mentions', '[]');
    await apiRequest('/api/sessions/s/messages', { method: 'POST', body: empty, revision: 'r' });
    expect(send).toHaveBeenLastCalledWith({ sessionId: 's', text: '普通消息' }, { requestId: expect.any(String), revision: 'r' });
    const plain = new FormData();
    plain.append('text', '单聊消息');
    await apiRequest('/api/sessions/s/messages', { method: 'POST', body: plain, revision: 'r' });
    expect(send).toHaveBeenLastCalledWith({ sessionId: 's', text: '单聊消息' }, { requestId: expect.any(String), revision: 'r' });
  });

  it.each(['{', '{"a":1}', '[1,2]', '["a",null]'])('损坏或非法 mentions 明确拒绝为 INVALID_INPUT，%s', async raw => {
    const send = vi.fn(async () => ({ ok: true, data: {}, revision: 'r' }));
    const fetch = vi.fn(() => { throw new Error('不得访问 HTTP BFF'); });
    vi.stubGlobal('qoderbot', { sendMessage: send });
    vi.stubGlobal('fetch', fetch);
    const form = new FormData();
    form.append('text', '你好');
    form.append('mentions', raw);
    await expect(apiRequest('/api/sessions/s/messages', { method: 'POST', body: form, revision: 'r' }))
      .rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
    expect(send).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('群聊错误码脱敏且不可重试', async () => {
    vi.stubGlobal('qoderbot', { updateGroupMembers: async () => ({ ok: false, status: 409, error: { code: 'BOT_UPDATE_CONFLICT', message: 'SYNTHETIC_SECRET', retryable: true } }) });
    const conflict = await apiRequest('/api/bots/g/members', { method: 'POST', body: { members: ['a'] }, revision: 'r' }).catch(value => value);
    expect(conflict).toMatchObject({ code: 'BOT_UPDATE_CONFLICT', retryable: false, status: 409 });
    expect(conflict.message).not.toContain('SYNTHETIC_SECRET');
    vi.stubGlobal('qoderbot', { createGroupBot: async () => ({ ok: false, status: 400, error: { code: 'GROUP_MEMBER_INVALID', message: 'SYNTHETIC_SECRET', retryable: true } }) });
    const invalid = await apiRequest('/api/bots/group', { method: 'POST', body: { name: '群', members: ['a'] }, revision: 'r' }).catch(value => value);
    expect(invalid).toMatchObject({ code: 'GROUP_MEMBER_INVALID', retryable: false, status: 400 });
    expect(invalid.message).not.toContain('SYNTHETIC_SECRET');
  });
});

const speaker = { botId: 'agent_a', name: '星星助手 A', avatar: { shape: 'star', color: 'blue' }, archived: false };
const frame = message => `id: m\nevent: qoderbot\ndata: ${JSON.stringify({ type: 'message.complete', sessionId: 's', message })}\n\n`;
const base = { id: 'm', sessionId: 's', role: 'assistant', text: '我来回答', images: [], createdAt: null };

async function read(body) {
  vi.stubGlobal('fetch', async () => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }));
  const events = [];
  await subscribeSession('s', { revision: 'r', onEvent: value => events.push(value) });
  return events;
}

describe('C161 SSE 发言者归属校验', () => {
  it('接受权威 speaker、归档成员与 null avatar，并保留单聊 null 与旧夹具缺省', async () => {
    for (const value of [speaker, { ...speaker, archived: true, avatar: null }, { ...speaker, botId: null }, null]) {
      const events = await read(frame({ ...base, speaker: value }));
      expect(events).toEqual([{ event: { type: 'message.complete', sessionId: 's', message: { ...base, speaker: value } }, frameId: 'm' }]);
    }
    const legacy = await read(frame(base));
    expect(legacy[0].event.message).toEqual(base);
  });

  it.each([
    { ...speaker, name: 42 },
    { ...speaker, archived: 'yes' },
    { ...speaker, botId: 7 },
    { ...speaker, avatar: { shape: '<script>', color: 'blue' } },
    { ...speaker, avatar: { shape: 'star', color: 'url(https://bad.test)' } },
    { ...speaker, avatar: 'star' },
    { ...speaker, avatar: undefined },
    [speaker],
    'agent_a',
  ])('拒绝非法 speaker 形状 %j，不渲染伪造归属', async value => {
    vi.stubGlobal('fetch', async () => new Response(frame({ ...base, speaker: value }), { headers: { 'Content-Type': 'text/event-stream' } }));
    await expect(subscribeSession('s', { revision: 'r', onEvent: vi.fn() })).rejects.toMatchObject({ code: 'CLOUD_ERROR' });
  });

  it('user 消息恒 null speaker，群聊成员帧不得冒充用户角色', async () => {
    const events = await read(frame({ ...base, role: 'user', speaker: null }));
    expect(events[0].event.message.role).toBe('user');
    expect(events[0].event.message.speaker).toBeNull();
  });
});