export const MOCK_TIME = '2026-01-01T12:00:00.000Z';
export const WELCOME_GUIDANCE = '请主动介绍自己并给出欢迎引导';
export const WELCOME_REPLY = '你好，我是{{name}}，很高兴认识你！你可以问我：\n1. 把这段文字整理成三条要点。\n2. 为周末出行安排一个两天计划。\n3. 把这个概念讲给初学者。';
export const MOVIE_WELCOME_REPLY = '你好，我是电影大师！你可以问我：\n1. 我想找一部爱情电影，有什么推荐？\n2. 推荐几部适合周末看的悬疑片。\n3. 介绍《星际穿越》的剧情和看点。';

export function createIdentity(identity, scenario = 'normal') {
  const suffix = identity.toUpperCase();
  const starId = `agent_mock_${identity}_star`;
  const bunnyId = `agent_mock_${identity}_bunny`;
  const starSession = `sess_mock_${identity}_star`;
  const bunnySession = `sess_mock_${identity}_bunny`;
  const bots = new Map([
    [starId, { bot: { id: starId, name: `星星助手 ${suffix}`, avatar: { shape: 'star', color: 'blue' }, group: null }, archived: scenario === 'archived' }],
    [bunnyId, { bot: { id: bunnyId, name: `灵感兔 ${suffix}`, avatar: { shape: 'bunny', color: 'orange' }, group: null }, archived: false }],
  ]);
  const sessions = new Map([
    [`sess_mock_${identity}_older`, {
      id: `sess_mock_${identity}_older`, botId: starId, environmentId: `env_mock_${identity}_original`, status: 'unavailable', archived: true,
      createdAt: '2025-12-01T00:00:00.000Z',
    }],
    [starSession, { id: starSession, botId: starId, environmentId: `env_mock_${identity}_original`, status: 'idle', archived: false, createdAt: '2026-01-01T00:00:00.000Z' }],
    [bunnySession, { id: bunnySession, botId: bunnyId, environmentId: `env_mock_${identity}_original`, status: 'idle', archived: false, createdAt: '2026-01-01T00:00:00.000Z' }],
  ]);
  const message = (id, sessionId, role, text, createdAt = MOCK_TIME) => ({ id, sessionId, role, text, images: [], createdAt });
  const history = new Map([
    [starSession, [
      message(`evt_mock_${identity}_old_user`, starSession, 'user', '你好'),
      message(`evt_mock_${identity}_old_answer`, starSession, 'assistant', '你好，我是合成的星星助手。'),
      message(`evt_mock_${identity}_recent_user`, starSession, 'user', '再给一个建议'),
      message(`evt_mock_${identity}_recent_answer`, starSession, 'assistant', '从一个小目标开始。'),
    ]],
    [bunnySession, [
      message(`evt_mock_${identity}_bunny_user`, bunnySession, 'user', '一起想一个新点子'),
      message(`evt_mock_${identity}_bunny_answer`, bunnySession, 'assistant', '把复杂问题拆成三个简单步骤。'),
    ]],
    [`sess_mock_${identity}_older`, [
      message(`evt_mock_${identity}_ancient_user`, `sess_mock_${identity}_older`, 'user', '更早的提问', '2025-12-31T00:00:00.000Z'),
      message(`evt_mock_${identity}_ancient_answer`, `sess_mock_${identity}_older`, 'assistant', '更早的回答', '2025-12-31T00:00:01.000Z'),
    ]],
  ]);
  if (scenario === 'empty') {
    bots.clear();
    sessions.clear();
    history.clear();
  }
  return {
    bots, sessions, history,
    environment: scenario === 'no-environment' ? null : { id: `env_mock_${identity}_default`, name: 'qoder-bot-env' },
    operations: new Map(), pages: new Map(), runs: new Map(), hiddenMessageIds: new Set(), syncedAt: MOCK_TIME,
  };
}

// Contract v13 previews: independent mock implementation of the shared-core text rules
// (first sentence before 。！？!?…, single line, ≤100 code points, no ellipsis).
const SENTENCE_END = /[。！？!?…]/u;
export function previewText(text) {
  const normalized = text.replace(/\s+/gu, ' ').replace(/\p{Cc}/gu, '').trim();
  const end = SENTENCE_END.exec(normalized);
  const sentence = (end ? normalized.slice(0, end.index) : normalized).trim();
  return [...sentence].slice(0, 100).join('');
}
export function botPreviews(store, bots) {
  const previews = {};
  for (const bot of bots) {
    // Same welcome filtering as the merged timeline: hidden guidance messages and sessions
    // whose welcome is still pending/unknown never enter previews (contract v13).
    const messages = [...store.sessions.values()]
      .filter((session) => session.botId === bot.id && !['pending', 'unknown'].includes(session.welcome?.status))
      .flatMap((session) => (store.history.get(session.id) ?? []).filter((message) => !store.hiddenMessageIds.has(message.id)))
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    for (let index = messages.length - 1; index >= 0; index--) {
      const preview = previewText(messages[index].text);
      if (preview) { previews[bot.id] = preview; break; }
    }
  }
  return previews;
}
