export const MOCK_TIME = '2026-01-01T12:00:00.000Z';
export const WELCOME_GUIDANCE = '请主动介绍自己并给出欢迎引导';
export const WELCOME_REPLY = '你好，我是{{name}}，很高兴认识你！你可以问我：\n1. 把这段文字整理成三条要点。\n2. 为周末出行安排一个两天计划。\n3. 把这个概念讲给初学者。';
export const MOVIE_WELCOME_REPLY = '你好，我是电影大师！你可以问我：\n1. 我想找一部爱情电影，有什么推荐？\n2. 推荐几部适合周末看的悬疑片。\n3. 介绍《星际穿越》的剧情和看点。';
// C161: group scenarios seed an extra Coordinator + an archived member. The default `normal`
// identity stays byte-identical so single-chat regressions keep their original fixture.
export const GROUP_SCENARIOS = Object.freeze(['group-chat', 'group-no-reply', 'group-member-conflict', 'group-member-unknown', 'group-slow-reply']);
// Issue #148: cross-Bot relay scenarios. `bot-relay` also seeds one earlier relayed turn in the
// second Bot's history so its origin header is visible right after switching to it.
export const RELAY_SCENARIOS = Object.freeze(['bot-relay', 'bot-relay-busy', 'bot-relay-unknown']);

export function createIdentity(identity, scenario = 'normal') {
  const suffix = identity.toUpperCase();
  const starId = `agent_mock_${identity}_star`;
  const bunnyId = `agent_mock_${identity}_bunny`;
  const starSession = `sess_mock_${identity}_star`;
  const bunnySession = `sess_mock_${identity}_bunny`;
  const starLook = { shape: 'star', color: 'blue' };
  const bunnyLook = { shape: 'bunny', color: 'orange' };
  const bots = new Map([
    [starId, { bot: { id: starId, name: `星星助手 ${suffix}`, avatar: starLook, group: null, kind: 'chat' }, archived: scenario === 'archived' }],
    [bunnyId, { bot: { id: bunnyId, name: `灵感兔 ${suffix}`, avatar: bunnyLook, group: null, kind: 'chat' }, archived: false }],
  ]);
  const sessions = new Map([
    [`sess_mock_${identity}_older`, {
      id: `sess_mock_${identity}_older`, botId: starId, environmentId: `env_mock_${identity}_original`, status: 'unavailable', archived: true,
      createdAt: '2025-12-01T00:00:00.000Z',
    }],
    [starSession, { id: starSession, botId: starId, environmentId: `env_mock_${identity}_original`, status: 'idle', archived: false, createdAt: '2026-01-01T00:00:00.000Z' }],
    [bunnySession, { id: bunnySession, botId: bunnyId, environmentId: `env_mock_${identity}_original`, status: 'idle', archived: false, createdAt: '2026-01-01T00:00:00.000Z' }],
  ]);
  const message = (id, sessionId, role, text, createdAt = MOCK_TIME, speaker = null) => ({ id, sessionId, role, text, images: [], createdAt, speaker });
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
  if (GROUP_SCENARIOS.includes(scenario)) {
    const groupId = `agent_mock_${identity}_group`;
    const groupSession = `sess_mock_${identity}_group`;
    const retiredId = `agent_mock_${identity}_retired`;
    const extraId = `agent_mock_${identity}_extra`;
    const retiredName = `退休猫 ${suffix}`;
    const retiredLook = { shape: 'kitty', color: 'gray' };
    const starName = `星星助手 ${suffix}`;
    const bunnyName = `灵感兔 ${suffix}`;
    const speaker = (botId, name, avatar, archived = false) => ({ botId, name, avatar, archived });
    bots.set(retiredId, { bot: { id: retiredId, name: retiredName, avatar: retiredLook, group: null, kind: 'chat' }, archived: true });
    // An ordinary Bot outside the roster exercises "add member" without nesting a group.
    bots.set(extraId, { bot: { id: extraId, name: `备选鲸 ${suffix}`, avatar: { shape: 'whale', color: 'cyan' }, group: null, kind: 'chat' }, archived: false });
    const groupRecord = {
      bot: {
        id: groupId, name: `研发群 ${suffix}`, avatar: { shape: 'gem', color: 'violet' }, group: null, kind: 'group',
        members: [
          { botId: starId, name: starName, avatar: starLook, state: 'active' },
          { botId: bunnyId, name: bunnyName, avatar: bunnyLook, state: 'active' },
          { botId: retiredId, name: null, avatar: null, state: 'archived' },
        ],
      },
      archived: false,
      roster: [starId, bunnyId, retiredId],
    };
    // The group leads the first list page so the UI can reach it without paging.
    const existing = [...bots.entries()];
    bots.clear();
    bots.set(groupId, groupRecord);
    for (const [id, record] of existing) bots.set(id, record);
    sessions.set(groupSession, {
      id: groupSession, botId: groupId, environmentId: `env_mock_${identity}_original`, status: 'idle', archived: false,
      createdAt: '2026-01-01T00:00:00.000Z', roster: [starId, bunnyId, retiredId],
    });
    // Member replies arrive as complete events with authoritative speakers (v17: no member deltas),
    // including an A→B→A relay and an archived member whose avatar is unavailable.
    history.set(groupSession, [
      message(`evt_mock_${identity}_g_user`, groupSession, 'user', '大家一起想想周末计划', '2026-01-01T11:00:00.000Z'),
      message(`evt_mock_${identity}_g_star1`, groupSession, 'assistant', '我建议先去公园。', '2026-01-01T11:00:01.000Z', speaker(starId, starName, starLook)),
      message(`evt_mock_${identity}_g_bunny`, groupSession, 'assistant', `@${starName} 我补充一个室内备选。`, '2026-01-01T11:00:02.000Z', speaker(bunnyId, bunnyName, bunnyLook)),
      message(`evt_mock_${identity}_g_star2`, groupSession, 'assistant', '同意，那就公园加博物馆。', '2026-01-01T11:00:03.000Z', speaker(starId, starName, starLook)),
      message(`evt_mock_${identity}_g_retired`, groupSession, 'assistant', '我也说一句：记得带水。', '2026-01-01T11:00:04.000Z', speaker(retiredId, retiredName, null, true)),
    ]);
  }
  if (scenario === 'bot-relay') {
    // v22: a user turn that arrived from another Bot carries an authoritative `sender`.
    history.get(bunnySession).push(
      { ...message(`evt_mock_${identity}_relay_in`, bunnySession, 'user', '请帮我汇总明天的日程安排', '2026-01-01T11:30:00.000Z'),
        sender: { kind: 'bot', botId: starId, name: `星星助手 ${suffix}`, avatar: starLook, archived: false } },
      message(`evt_mock_${identity}_relay_answer`, bunnySession, 'assistant', '好的，明天的日程我已记下，晚上给你汇总。', '2026-01-01T11:30:01.000Z'),
    );
  }
  if (scenario === 'empty') {
    bots.clear();
    sessions.clear();
    history.clear();
  }
  // C028/v19: cloud-authoritative read-only vault discovery fixtures. The mock BFF returns
  // whitelisted projections only — secret fields never exist at this layer.
  const vaults = [
    { id: `vault_mock_${identity}_team`, displayName: `团队凭据 ${suffix}`, createdAt: MOCK_TIME, updatedAt: MOCK_TIME },
    { id: `vault_mock_${identity}_personal`, displayName: `个人凭据 ${suffix}`, createdAt: MOCK_TIME, updatedAt: MOCK_TIME },
  ];
  // Issue #120/v20: catalog for the creation dialog's model menu, shaped like the real listing
  // (opaque `mode-<hash>` ids plus display names; a tier-less or disabled entry is filtered).
  const models = [
    { id: `mode_${identity}_qwen4max`, display_name: 'Qwen4-Max', is_enabled: true, is_vl: true, efforts: ['none', 'low', 'high'], default_effort: 'high',
      max_input_tokens: 200000, default_context_window: 200000, available_context_windows: [200000, 400000, 600000, 800000, 1000000] },
    { id: `mode_${identity}_ultra`, display_name: '旗舰（Ultra）', is_enabled: true, is_vl: true, efforts: ['none', 'low', 'high'], default_effort: 'high',
      max_input_tokens: 200000, default_context_window: 200000, available_context_windows: [200000, 400000, 1000000] },
    { id: `mode_${identity}_glm54`, display_name: 'GLM-5.4', is_enabled: true, is_vl: false, efforts: ['low', 'high'], default_effort: 'high',
      max_input_tokens: 128000, default_context_window: 128000, available_context_windows: [128000, 200000, 1000000] },
    { id: `mode_${identity}_deepseek`, display_name: 'DeepSeek-V4-Pro', is_enabled: true, is_vl: true, efforts: ['high'], default_effort: 'high',
      max_input_tokens: 204000, default_context_window: 200000, available_context_windows: [200000, 204000] },
    // Filtered by the mock BFF, mirroring the shared core: no usable tier, and disabled.
    { id: `mode_${identity}_tierless`, display_name: 'Legacy-Tierless', is_enabled: true, max_input_tokens: 100000, available_context_windows: [] },
    { id: `mode_${identity}_disabled`, display_name: 'Retired-Model', is_enabled: false, available_context_windows: [200000] },
  ];
  const vaultEntries = new Map([
    [`vault_mock_${identity}_team`, [
      { id: `cred_mock_${identity}_github`, displayName: 'GitHub MCP', authKind: 'oauth', mcpServerUrl: 'https://mcp.example.com/github' },
    ]],
    [`vault_mock_${identity}_personal`, []],
  ]);
  const botModels = new Map([
    [starId, { id: `mode_${identity}_glm54`, contextWindow: 1000000 }],
    [bunnyId, { id: `mode_${identity}_qwen4max`, contextWindow: 1000000 }],
  ]);
  const routines = new Map([
    [starId, [
      {
        id: `dep_mock_${identity}_daily`,
        name: `每日早报 ${suffix}`,
        content: '整理今日重点并发送简报',
        cron: '0 9 * * *',
        timezone: 'Asia/Shanghai',
        enabled: true,
        updatedAt: MOCK_TIME,
        upcomingRunsAt: ['2026-01-02T01:00:00.000Z'],
      },
      {
        id: `dep_mock_${identity}_weekly`,
        name: `周五回顾 ${suffix}`,
        content: '汇总本周完成事项',
        cron: '0 18 * * 5',
        timezone: 'Asia/Shanghai',
        enabled: false,
        updatedAt: MOCK_TIME,
        upcomingRunsAt: [],
      },
    ]],
    [bunnyId, []],
  ]);
  // Issue #149/v22: MCP market state per identity. `mcp.enabled` maps the single-chat Bots that
  // use GitHub; the connection record is token-free like the real BFF projection.
  const mcp = {
    state: 'disconnected', identity: null, enabled: new Map(),
    // Bots whose sessions the read-only check found out of sync with the cloud configuration.
    unsynced: new Set(),
    vaults: scenario === 'mcp-unavailable-vault' ? [] : [
      { vaultId: `vault_mock_${identity}_github`, displayName: `GitHub 只读 ${suffix}`, authKind: 'pat', dedicated: true },
    ],
  };
  return {
    bots, sessions, history, vaults, vaultEntries, models, botModels, routines, mcp,
    environment: scenario === 'no-environment' ? null : { id: `env_mock_${identity}_default`, name: 'qoder-bot-env' },
    operations: new Map(), pages: new Map(), runs: new Map(), hiddenMessageIds: new Set(), syncedAt: MOCK_TIME,
    // Issue #148: the relay whose delivery the mock reports as unknown, confirmed by the check route.
    relayUnknown: null,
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
