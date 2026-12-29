import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { server } from './mock-server.js';
import { resetMockState, setScenario } from '../mocks/handlers.js';
import { apiRequest } from '../api.js';
import { subscribeSession } from '../sse.js';
import { randomUUID } from '../uuid.js';

const starId = 'agent_mock_a_star';
const bunnyId = 'agent_mock_a_bunny';
const groupId = 'agent_mock_a_group';
const retiredId = 'agent_mock_a_retired';
const groupSession = 'sess_mock_a_group';
let revision;

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(async () => {
  resetMockState();
  ({ revision } = await apiRequest('/api/config', { method: 'POST', body: { pat: 'demo-pat-a' } }));
});
afterEach(() => { server.resetHandlers(); resetMockState(); });
afterAll(() => server.close());

const create = (body = {}) => apiRequest('/api/bots/group', {
  method: 'POST', revision,
  body: { name: '研发群', avatar: { shape: 'gem', color: 'violet' }, operationId: randomUUID(), members: [starId, bunnyId], ...body },
});
const until = async (predicate, timeout = 6000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error('等待模拟事件超时');
};
async function allBots() {
  const items = [];
  let page = await apiRequest('/api/bots', { revision });
  items.push(...page.items);
  while (page.nextPage) {
    page = await apiRequest(`/api/bots?page=${encodeURIComponent(page.nextPage)}`, { revision });
    items.push(...page.items);
  }
  return items;
}
function formData(text, mentions) {
  const form = new FormData();
  form.append('text', text);
  if (mentions) form.append('mentions', JSON.stringify(mentions));
  return form;
}
// Mock history pages are newest-page-first with 2 items per page; walk every page.
async function allHistory(sessionId) {
  const items = [];
  let page = await apiRequest(`/api/sessions/${sessionId}/messages`, { revision });
  items.unshift(...page.items);
  while (page.nextPage) {
    page = await apiRequest(`/api/sessions/${sessionId}/messages?page=${encodeURIComponent(page.nextPage)}`, { revision });
    items.unshift(...page.items);
  }
  return items;
}
// Frames after `ready` are live; the initial catch-up replays history and must not be
// mistaken for this turn's replies.
async function liveEvents(sessionId, act, stop) {
  const controller = new AbortController();
  const events = [];
  const stream = subscribeSession(sessionId, { revision, signal: controller.signal, onEvent: ({ event }) => events.push(event) });
  await until(() => events.some(event => event.type === 'ready'));
  const live = () => events.slice(events.findIndex(event => event.type === 'ready') + 1);
  if (act) await act();
  await until(() => stop(live()));
  controller.abort();
  await stream;
  return live();
}
// The stream pushes an immediate status snapshot after `ready`; a finished turn is only
// recognised by a running→idle transition, never by that first snapshot.
const turnEnded = events => {
  const running = events.findIndex(event => event.type === 'session.status' && event.status === 'running');
  return running >= 0 && events.slice(running + 1).some(event => event.type === 'session.status' && event.status === 'idle');
};

describe('C161 群聊创建契约（v16）', () => {
  it('创建群聊返回 kind/members 投影，不自动初始化 Session 或欢迎语', async () => {
    const created = await create();
    // Issue #134: a group has no avatar of its own. The legacy `avatar` this client sends is
    // accepted but ignored: the group is created with the inert default, never gem/violet.
    expect(created.bot).toMatchObject({ name: '研发群', kind: 'group', avatar: { shape: 'star', color: 'blue' }, group: null });
    expect(created.bot.members).toEqual([
      { botId: starId, name: '星星助手 A', avatar: { shape: 'star', color: 'blue' }, state: 'active' },
      { botId: bunnyId, name: '灵感兔 A', avatar: { shape: 'bunny', color: 'orange' }, state: 'active' },
    ]);
    expect(created.session).toBeUndefined();
    expect(await apiRequest(`/api/bots/${created.bot.id}/session`, { revision })).toMatchObject({ session: null });
    const started = await apiRequest(`/api/bots/${created.bot.id}/session`, { method: 'POST', body: {}, revision });
    expect(started.session).toMatchObject({ botId: created.bot.id, status: 'idle' });
    expect(started.session.welcome).toBeUndefined();
    expect(started.initializationError).toBeUndefined();
    const items = await allBots();
    expect(items.find(bot => bot.id === created.bot.id)).toMatchObject({ kind: 'group' });
    expect(items.filter(bot => bot.kind === 'chat').every(bot => bot.members === undefined)).toBe(true);
  });

  it('Issue #134 省略 avatar 正常创建且仍写入默认头像，非法 avatar 仍被拒绝', async () => {
    const created = await create({ avatar: undefined });
    expect(created.bot).toMatchObject({ name: '研发群', kind: 'group', avatar: { shape: 'star', color: 'blue' } });
    expect(created.bot.members).toHaveLength(2);
    for (const avatar of [null, 'star', { shape: 'star' }, { shape: 'star', color: 'nope' }, { shape: 'star', color: 'blue', extra: 'x' }]) {
      await expect(create({ avatar })).rejects.toMatchObject({ code: 'INVALID_INPUT', retryable: false });
    }
    expect((await allBots()).filter(bot => bot.name === '研发群' && bot.id !== groupId)).toHaveLength(1);
  });

  it('同一 operationId 重放返回同一群聊，不产生第二个云端资源', async () => {
    const operationId = randomUUID();
    const first = await create({ operationId });
    const second = await create({ operationId });
    expect(second.bot.id).toBe(first.bot.id);
    expect((await allBots()).filter(bot => bot.kind === 'group')).toHaveLength(1);
  });

  it.each([
    [{ members: [] }, 'INVALID_INPUT'],
    [{ members: [starId, starId] }, 'INVALID_INPUT'],
    [{ members: [starId, 'agent_missing'] }, 'GROUP_MEMBER_INVALID'],
    [{ members: [groupId] }, 'GROUP_MEMBER_INVALID'],
    [{ name: '   ' }, 'INVALID_INPUT'],
    [{ name: '😀'.repeat(101) }, 'INVALID_INPUT'],
    [{ name: 'a\u0000b' }, 'INVALID_INPUT'],
    [{ operationId: 'not-a-uuid' }, 'INVALID_INPUT'],
    [{ avatar: { shape: '<script>', color: 'blue' } }, 'INVALID_INPUT'],
    [{ system: '覆盖提示词' }, 'INVALID_INPUT'],
  ])('非法创建输入明确拒绝且零云写 %#', async (patch, code) => {
    resetMockState('group-chat');
    ({ revision } = await apiRequest('/api/config', { method: 'POST', body: { pat: 'demo-pat-a' } }));
    await expect(create(patch)).rejects.toMatchObject({ code, retryable: false });
    expect((await allBots()).filter(bot => bot.name === '研发群' && bot.id !== groupId)).toHaveLength(0);
  });

  it('超过 10 个成员被拒绝', async () => {
    await expect(create({ members: Array.from({ length: 11 }, (_, index) => `agent_${index}`) }))
      .rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
  });

  it('创建结果未知不可重试，只能只读核对 Bot 列表', async () => {
    setScenario('create-unknown');
    await expect(create()).rejects.toMatchObject({ code: 'CREATE_OUTCOME_UNKNOWN', retryable: false, status: 502 });
    setScenario('normal');
    expect((await allBots()).some(bot => bot.kind === 'group')).toBe(true);
  });
});

describe('C161 群成员名录与声明式更新（v16）', () => {
  beforeEach(async () => {
    resetMockState('group-chat');
    ({ revision } = await apiRequest('/api/config', { method: 'POST', body: { pat: 'demo-pat-a' } }));
  });

  it('权威名录含已归档成员并保留云名字/头像，非群聊 Bot 报 INVALID_INPUT', async () => {
    const roster = await apiRequest(`/api/bots/${groupId}/members`, { revision });
    expect(roster.members).toEqual([
      { botId: starId, name: '星星助手 A', avatar: { shape: 'star', color: 'blue' }, archived: false },
      { botId: bunnyId, name: '灵感兔 A', avatar: { shape: 'bunny', color: 'orange' }, archived: false },
      { botId: retiredId, name: '退休猫 A', avatar: { shape: 'kitty', color: 'gray' }, archived: true },
    ]);
    await expect(apiRequest(`/api/bots/${starId}/members`, { revision })).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
  });

  it('声明式全量更新移出成员并同步列表投影，既有会话不被重建', async () => {
    const before = await apiRequest(`/api/bots/${groupId}/session`, { revision });
    const updated = await apiRequest(`/api/bots/${groupId}/members`, { method: 'POST', body: { members: [starId] }, revision });
    expect(updated.bot.members).toEqual([{ botId: starId, name: '星星助手 A', avatar: { shape: 'star', color: 'blue' }, state: 'active' }]);
    expect((await apiRequest(`/api/bots/${groupId}/members`, { revision })).members.map(member => member.botId)).toEqual([starId]);
    const after = await apiRequest(`/api/bots/${groupId}/session`, { revision });
    expect(after.session.id).toBe(before.session.id);
  });

  it('同集合 noWrite 允许保留已归档成员，变更集合含已归档成员则拒绝', async () => {
    const same = await apiRequest(`/api/bots/${groupId}/members`, { method: 'POST', body: { members: [starId, bunnyId, retiredId] }, revision });
    expect(same.bot.members).toHaveLength(3);
    await expect(apiRequest(`/api/bots/${groupId}/members`, { method: 'POST', body: { members: [starId, retiredId] }, revision }))
      .rejects.toMatchObject({ code: 'GROUP_MEMBER_INVALID', status: 400 });
    expect((await apiRequest(`/api/bots/${groupId}/members`, { revision })).members).toHaveLength(3);
  });

  it('OCC 冲突明确拒绝且零自动重试', async () => {
    setScenario('group-member-conflict');
    await expect(apiRequest(`/api/bots/${groupId}/members`, { method: 'POST', body: { members: [starId] }, revision }))
      .rejects.toMatchObject({ code: 'BOT_UPDATE_CONFLICT', status: 409, retryable: false });
    expect((await apiRequest(`/api/bots/${groupId}/members`, { revision })).members).toHaveLength(3);
  });

  it('结果未知只走只读核对，核对确认后不再重发更新', async () => {
    setScenario('group-member-unknown');
    await expect(apiRequest(`/api/bots/${groupId}/members`, { method: 'POST', body: { members: [starId] }, revision }))
      .rejects.toMatchObject({ code: 'UPDATE_OUTCOME_UNKNOWN', retryable: false, status: 502 });
    setScenario('group-chat');
    const posts = [];
    const observe = ({ request }) => { if (request.method === 'POST') posts.push(new URL(request.url).pathname); };
    server.events.on('request:start', observe);
    try {
      const checked = await apiRequest(`/api/bots/${groupId}/members/check`, { method: 'POST', body: { members: [starId] }, revision });
      expect(checked).toMatchObject({ archived: false, confirmed: true });
      expect(checked.bot.members.map(member => member.botId)).toEqual([starId]);
      expect(await apiRequest(`/api/bots/${groupId}/members/check`, { method: 'POST', body: { members: [bunnyId] }, revision })).toMatchObject({ confirmed: false });
      expect(posts.filter(path => path === `/api/bots/${groupId}/members`)).toHaveLength(0);
    } finally { server.events.removeListener('request:start', observe); }
  });

  it('无观察时核对保持未确认，不凭缓存断言成功', async () => {
    expect(await apiRequest(`/api/bots/${groupId}/members/check`, { method: 'POST', body: { members: [starId, bunnyId, retiredId] }, revision }))
      .toMatchObject({ confirmed: false, archived: false });
  });
});

describe('C161 群聊对话流与点名（v17）', () => {
  beforeEach(async () => {
    resetMockState('group-chat');
    ({ revision } = await apiRequest('/api/config', { method: 'POST', body: { pat: 'demo-pat-a' } }));
  });

  it('历史与合并时间线按权威 speaker 投影，user 恒 null，归档成员保留归属', async () => {
    const items = await allHistory(groupSession);
    expect(items.find(message => message.role === 'user').speaker).toBeNull();
    const answers = items.filter(message => message.role === 'assistant');
    expect(answers).toHaveLength(4);
    expect(answers.every(message => message.speaker && message.speaker.botId !== groupId)).toBe(true);
    expect(answers.map(message => message.speaker.botId)).toEqual([starId, bunnyId, starId, retiredId]);
    expect(answers.find(message => message.speaker.botId === retiredId).speaker).toMatchObject({ name: '退休猫 A', archived: true });
    const timeline = await apiRequest(`/api/bots/${groupId}/messages`, { revision });
    expect(timeline.items.filter(message => message.role === 'assistant').every(message => message.speaker !== null)).toBe(true);
  });

  it('群聊 SSE 只交付成员 complete 帧，无成员逐字 delta，接力按事件顺序', async () => {
    const events = await liveEvents(groupSession,
      () => apiRequest(`/api/sessions/${groupSession}/messages`, { method: 'POST', body: formData('大家一起想想'), revision }),
      turnEnded);
    expect(events.some(event => event.type === 'message.start' || event.type === 'message.delta')).toBe(false);
    const replies = events.filter(event => event.type === 'message.complete' && event.message.role === 'assistant');
    expect(replies.map(event => event.message.speaker.botId)).toEqual([starId, bunnyId]);
    expect(replies.every(event => event.message.speaker.botId !== groupId)).toBe(true);
    expect(events.find(event => event.type === 'message.complete' && event.message.role === 'user').message.speaker).toBeNull();
  });

  it('mentions 携带时追加确定性点名附注，只点名成员回复且用户消息恒 null speaker', async () => {
    const before = await allHistory(groupSession);
    const accepted = await apiRequest(`/api/sessions/${groupSession}/messages`, {
      method: 'POST', body: formData('@星星助手 A 你好', [starId]), revision,
    });
    expect(accepted.userMessage.text).toContain('[群聊点名] @星星助手 A（botId: agent_mock_a_star）');
    expect(accepted.userMessage.speaker).toBeNull();
    const deadline = Date.now() + 6000;
    let state = await apiRequest(`/api/sessions/${groupSession}`, { revision });
    while (state.session.status !== 'idle' && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 10));
      state = await apiRequest(`/api/sessions/${groupSession}`, { revision });
    }
    const after = await allHistory(groupSession);
    const replies = after.filter(message => message.role === 'assistant');
    expect(replies).toHaveLength(before.filter(message => message.role === 'assistant').length + 1);
    expect(replies.at(-1).speaker.botId).toBe(starId);
  });

  it('非法成员与单聊 mentions 明确拒绝，快照外新成员也被拒绝', async () => {
    await expect(apiRequest(`/api/sessions/${groupSession}/messages`, { method: 'POST', body: formData('你好', ['agent_missing']), revision }))
      .rejects.toMatchObject({ code: 'GROUP_MEMBER_INVALID', status: 400 });
    await expect(apiRequest('/api/sessions/sess_mock_a_star/messages', { method: 'POST', body: formData('你好', [starId]), revision }))
      .rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
    // 成员更新只对之后新建的会话生效：既有会话快照不含新成员，点名被拒绝。
    const created = await apiRequest('/api/bots', { method: 'POST', revision, body: { name: '新成员', system: 'TEST ONLY', avatar: { shape: 'star', color: 'blue' }, operationId: randomUUID() } });
    await apiRequest(`/api/bots/${groupId}/members`, { method: 'POST', body: { members: [starId, created.bot.id] }, revision });
    expect((await apiRequest(`/api/bots/${groupId}/members`, { revision })).members.map(member => member.botId)).toEqual([starId, created.bot.id]);
    await expect(apiRequest(`/api/sessions/${groupSession}/messages`, { method: 'POST', body: formData('你好', [created.bot.id]), revision }))
      .rejects.toMatchObject({ code: 'GROUP_MEMBER_INVALID', status: 400 });
  });

  it('整轮零成员发言在 idle 后发射一次脱敏 GROUP_NO_MEMBER_REPLY', async () => {
    resetMockState('group-no-reply');
    ({ revision } = await apiRequest('/api/config', { method: 'POST', body: { pat: 'demo-pat-a' } }));
    const events = await liveEvents(groupSession,
      () => apiRequest(`/api/sessions/${groupSession}/messages`, { method: 'POST', body: formData('有人吗'), revision }),
      list => list.some(event => event.type === 'error' && event.error.code === 'GROUP_NO_MEMBER_REPLY'));
    const notices = events.filter(event => event.type === 'error');
    expect(notices).toHaveLength(1);
    expect(notices[0].error).toMatchObject({ code: 'GROUP_NO_MEMBER_REPLY', retryable: false });
    expect(events.some(event => event.type === 'message.complete' && event.message.speaker)).toBe(false);
    expect(events.indexOf(notices[0])).toBeGreaterThan(events.findIndex(event => event.type === 'session.status' && event.status === 'idle'));
  });

  it('打断群聊当前轮不产生无归属回复，也不误报零发言', async () => {
    const controller = new AbortController();
    const events = [];
    const stream = subscribeSession(groupSession, { revision, signal: controller.signal, onEvent: ({ event }) => events.push(event) });
    await until(() => events.some(event => event.type === 'ready'));
    await apiRequest(`/api/sessions/${groupSession}/messages`, { method: 'POST', body: formData('打断这一轮'), revision });
    await until(() => events.some(event => event.type === 'session.status' && event.status === 'running'));
    await apiRequest(`/api/sessions/${groupSession}/cancel`, { method: 'POST', body: {}, revision });
    await until(() => events.filter(event => event.type === 'session.status' && event.status === 'idle').length >= 2);
    controller.abort();
    await stream;
    expect(events.every(event => event.type !== 'message.complete' || event.message.speaker === null || event.message.speaker.botId !== groupId)).toBe(true);
    expect(events.some(event => event.type === 'error' && event.error.code === 'GROUP_NO_MEMBER_REPLY')).toBe(false);
  });

  it('群聊身份按 PAT 隔离，B 身份看不到 A 的群聊', async () => {
    await apiRequest('/api/config', { method: 'DELETE' });
    const b = await apiRequest('/api/config', { method: 'POST', body: { pat: 'demo-pat-b' } });
    expect((await apiRequest('/api/bots', { revision: b.revision })).items.some(bot => bot.id === groupId)).toBe(false);
    await expect(apiRequest(`/api/bots/${groupId}/members`, { revision: b.revision })).rejects.toMatchObject({ code: 'BOT_NOT_FOUND' });
  });
});