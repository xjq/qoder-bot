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
    }],
    [starSession, { id: starSession, botId: starId, environmentId: `env_mock_${identity}_original`, status: 'idle', archived: false }],
    [bunnySession, { id: bunnySession, botId: bunnyId, environmentId: `env_mock_${identity}_original`, status: 'idle', archived: false }],
  ]);
  const message = (id, sessionId, role, text) => ({ id, sessionId, role, text, images: [], createdAt: MOCK_TIME });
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
    [`sess_mock_${identity}_older`, []],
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
