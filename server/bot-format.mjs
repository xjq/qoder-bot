import { AppError } from './errors.mjs';
import { DEFAULT_AGENT_MODEL } from './bot-defaults.mjs';
import { buildGroupPrompt } from './group-prompt.mjs';

export const SHAPES = Object.freeze(['whale', 'star', 'moon', 'wave', 'squircle', 'zed', 'hex',
  'gumdrop', 'peanut', 'saucer', 'bunny', 'kitty', 'beacon', 'plus', 'magnet', 'acorn',
  'pebbles', 'cushion', 'ring', 'gem']);
export const COLORS = Object.freeze(['black', 'brown', 'red', 'orange', 'yellow', 'green',
  'cyan', 'blue', 'violet', 'magenta', 'gray', 'aurora']);
const PREFIX = 'qoderbot_';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const ROUTINE_TOOL_NAME = 'create_deployment';
// Managed agents cannot reason about schedules with a built-in tool: the client
// executes this custom tool and returns user.custom_tool_result.
export const ROUTINE_TOOL = Object.freeze({
  type: 'custom', name: ROUTINE_TOOL_NAME,
  description: 'Create a recurring scheduled task for this bot. Call only when the user explicitly asks to schedule a recurring task.',
  input_schema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'Task name, at most 256 characters.' },
      content: { type: 'string', description: 'The task prompt delivered to the bot on each run.' },
      cron: { type: 'string', description: 'Standard 5-field cron expression.' },
      timezone: { type: 'string', description: 'IANA timezone, for example Asia/Shanghai.' },
    },
    required: ['name', 'content', 'cron', 'timezone'],
    additionalProperties: false,
  },
});
export const SKILL_TOOL_NAME = 'create_skill';
// The client executes this custom tool: create one QCA Managed Skill and bind it
// to the current bot's Agent, then return user.custom_tool_result.
export const SKILL_TOOL = Object.freeze({
  type: 'custom', name: SKILL_TOOL_NAME,
  description: 'Create one reusable skill for this bot and bind it to the bot. Call only when the user explicitly asks to save a reusable skill. Binding applies to sessions created afterwards, not the current session.',
  input_schema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'Skill name: 1-64 characters, lowercase letters, digits, hyphens or underscores, starting with a letter or digit.' },
      description: { type: 'string', description: 'When to use this skill, a single line of at most 1024 characters.' },
      content: { type: 'string', description: 'SKILL.md markdown body with steps, pitfalls and verification, at most 20000 characters.' },
    },
    required: ['name', 'description', 'content'],
    additionalProperties: false,
  },
});
const INPUT_FIELDS = new Set(['name', 'system', 'avatar', 'operationId']);
const GROUP_INPUT_FIELDS = new Set(['name', 'avatar', 'operationId', 'members']);
export const GROUP_MEMBER_MAX = 10;
const defaultAvatar = () => ({ shape: 'star', color: 'blue' });
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const validAvatar = (value) => object(value) && SHAPES.includes(value.shape) && COLORS.includes(value.color);
const characterCount = (value) => [...value].length;

export function parseAvatarDescription(description) {
  if (typeof description !== 'string') return defaultAvatar();
  try {
    const avatar = JSON.parse(description);
    return validAvatar(avatar) ? { shape: avatar.shape, color: avatar.color } : defaultAvatar();
  } catch { return defaultAvatar(); }
}

export function normalizeBotGroup(group) {
  if (!object(group) || Object.keys(group).some(key => key !== 'id' && key !== 'name')
    || typeof group.id !== 'string' || !UUID.test(group.id)
    || typeof group.name !== 'string' || !group.name.isWellFormed() || /\p{Cc}/u.test(group.name)) return null;
  const name = group.name.trim();
  if (!name || name === '未分组' || characterCount(name) > 50) return null;
  return { id: group.id, name };
}

export function parseGroupDescription(description) {
  if (typeof description !== 'string') return null;
  try { return normalizeBotGroup(JSON.parse(description)?.group); } catch { return null; }
}

export function validateBotGroupInput(input) {
  if (!object(input) || Object.keys(input).length !== 1 || !Object.hasOwn(input, 'group')) {
    throw new AppError('INVALID_INPUT');
  }
  if (input.group === null) return null;
  const group = normalizeBotGroup(input.group);
  if (!group) throw new AppError('INVALID_INPUT');
  return group;
}

export function validateBotNameInput(input) {
  if (!object(input) || Object.keys(input).length !== 1 || typeof input.name !== 'string'
    || !input.name.isWellFormed() || /\p{Cc}/u.test(input.name)) throw new AppError('INVALID_INPUT');
  const name = input.name.trim();
  if (!name || characterCount(name) > 100) throw new AppError('INVALID_INPUT');
  return name;
}

export function buildAgentNameUpdate(agent, name) {
  const defaultSystem = value => `你是${value}，可以完成各种各样的任务。`;
  return { name: PREFIX + name,
    ...(agent.system === defaultSystem(normalizeAgent(agent).name) ? { system: defaultSystem(name) } : {}) };
}

export function mergeGroupDescription(description, group) {
  let fields;
  if (description === undefined || description === null || typeof description === 'string' && !description.trim()) {
    fields = defaultAvatar();
  } else {
    if (typeof description !== 'string') throw new AppError('BOT_DESCRIPTION_INVALID');
    try { fields = JSON.parse(description); } catch { throw new AppError('BOT_DESCRIPTION_INVALID'); }
    if (!object(fields)) throw new AppError('BOT_DESCRIPTION_INVALID');
  }
  // Spread keeps unknown fields (including own __proto__) as inert JSON data.
  const merged = JSON.stringify({ ...fields, group });
  if (characterCount(merged) > 2048) throw new AppError('INVALID_INPUT');
  return merged;
}

export function isGroupAgent(agent) {
  return object(agent) && (agent.metadata?.qoderbot_group_v1 === 'enabled' || agent.multiagent?.type === 'coordinator');
}

// Roster IDs are cloud-authoritative; malformed entries are skipped, never guessed.
export function groupMemberIds(agent) {
  const entries = agent?.multiagent?.agents;
  if (!Array.isArray(entries)) return [];
  return entries.filter(entry => object(entry) && typeof entry.id === 'string' && entry.id).map(entry => entry.id);
}

export function normalizeAgent(agent) {
  if (!object(agent) || typeof agent.id !== 'string' || !agent.id || typeof agent.name !== 'string') {
    throw new AppError('CLOUD_ERROR');
  }
  const group = isGroupAgent(agent);
  return { id: agent.id, name: agent.name.startsWith(PREFIX) ? agent.name.slice(PREFIX.length) : agent.name,
    avatar: parseAvatarDescription(agent.description), group: parseGroupDescription(agent.description),
    kind: group ? 'group' : 'chat',
    ...(group ? { members: groupMemberIds(agent).map(botId => ({ botId, name: null, avatar: null, state: 'unknown' })) } : {}),
    ...(agent.metadata?.qoderbot_welcome_v1 === 'enabled' ? { welcomeEnabled: true } : {}) };
}

// Member names/avatars join the current PAT cache only: active rows resolve fully, archived rows
// keep the last known snapshot from the previous group projection, and unresolvable IDs stay
// 'unknown' — an incomplete cache must never assert a cloud deletion or archive.
export function resolveGroupMembers(bot, lookup) {
  if (bot.kind !== 'group') return bot;
  let previous = null;
  try { previous = lookup.readBot(bot.id); } catch { /* Degrade to unknown members. */ }
  const members = bot.members.map(entry => {
    let cached = null, archived = false;
    try { cached = lookup.readBot(entry.botId); } catch { /* Degrade to unknown. */ }
    try { archived = lookup.isBotArchived(entry.botId); } catch { /* Degrade to unknown. */ }
    if (cached) return { botId: entry.botId, name: cached.name, avatar: cached.avatar, state: 'active' };
    const last = previous?.members?.find(item => item.botId === entry.botId) ?? null;
    return { botId: entry.botId, name: last?.name ?? null, avatar: last?.avatar ?? null, state: archived ? 'archived' : 'unknown' };
  });
  return { ...bot, members };
}

export function isManagedAgent(agent) {
  return object(agent) && typeof agent.name === 'string' && agent.name.startsWith(PREFIX);
}

function normalizeInput(input, requireOperationId) {
  if (!object(input) || Object.keys(input).some((key) => !INPUT_FIELDS.has(key))) throw new AppError('INVALID_INPUT');
  if (typeof input.name !== 'string' || typeof input.system !== 'string') throw new AppError('INVALID_INPUT');
  const name = input.name.trim();
  if (!name || characterCount(name) > 100 || !input.system.trim() || characterCount(input.system) > 10000) {
    throw new AppError('INVALID_INPUT');
  }
  const avatar = input.avatar === undefined ? defaultAvatar() : input.avatar;
  if (!validAvatar(avatar) || Object.keys(avatar).some((key) => key !== 'shape' && key !== 'color')) {
    throw new AppError('INVALID_INPUT');
  }
  if ((requireOperationId || input.operationId !== undefined)
    && (typeof input.operationId !== 'string' || !UUID.test(input.operationId))) throw new AppError('INVALID_INPUT');
  const result = { name, system: input.system, avatar: { shape: avatar.shape, color: avatar.color } };
  if (input.operationId !== undefined) result.operationId = input.operationId;
  return result;
}

export function validateBotInput(input) {
  return normalizeInput(input, true);
}

export function buildAgentBody(input, modelConfig = DEFAULT_AGENT_MODEL) {
  const { name, system, avatar } = normalizeInput(input, false);
  if (!object(modelConfig) || typeof modelConfig.id !== 'string' || !modelConfig.id
    || !Number.isSafeInteger(modelConfig.context_window) || modelConfig.context_window <= 0) {
    throw new AppError('MODEL_UNAVAILABLE');
  }
  return { name: PREFIX + name, model: { id: modelConfig.id, context_window: modelConfig.context_window },
    system, description: JSON.stringify({ ...avatar, group: null }),
    tools: [{ type: 'agent_toolset_20260401' }, ROUTINE_TOOL, SKILL_TOOL] };
}

export function validateDefaultModel(catalog, modelConfig = DEFAULT_AGENT_MODEL) {
  if (!object(catalog) || !Array.isArray(catalog.data)) throw new AppError('CLOUD_ERROR');
  const model = catalog.data.find((entry) => object(entry) && entry.id === modelConfig.id && entry.is_enabled !== false);
  if (!model) throw new AppError('MODEL_UNAVAILABLE');
  const context = modelConfig.context_window;
  if (!Number.isSafeInteger(context) || context <= 0 || !Array.isArray(model.available_context_windows)
    || !model.available_context_windows.includes(context)) throw new AppError('CONTEXT_WINDOW_UNSUPPORTED');
  return { id: modelConfig.id, context_window: context };
}

export function validateGroupMembersInput(members) {
  if (!Array.isArray(members) || members.length < 1 || members.length > GROUP_MEMBER_MAX) throw new AppError('GROUP_MEMBER_INVALID');
  const seen = new Set();
  for (const id of members) {
    if (typeof id !== 'string' || !id || id.length > 16000 || !id.isWellFormed() || id === '.' || id === '..'
      || /[\p{Cc}\s/\\?#]/u.test(id) || seen.has(id)) throw new AppError('GROUP_MEMBER_INVALID');
    seen.add(id);
  }
  return [...members];
}

export function validateGroupBotInput(input) {
  if (!object(input) || Object.keys(input).some((key) => !GROUP_INPUT_FIELDS.has(key)) || !Object.hasOwn(input, 'members')) {
    throw new AppError('INVALID_INPUT');
  }
  if (typeof input.name !== 'string' || !input.name.isWellFormed() || /\p{Cc}/u.test(input.name)) throw new AppError('INVALID_INPUT');
  const name = input.name.trim();
  if (!name || characterCount(name) > 100) throw new AppError('INVALID_INPUT');
  const avatar = input.avatar === undefined ? defaultAvatar() : input.avatar;
  if (!validAvatar(avatar) || Object.keys(avatar).some((key) => key !== 'shape' && key !== 'color')) throw new AppError('INVALID_INPUT');
  if (typeof input.operationId !== 'string' || !UUID.test(input.operationId)) throw new AppError('INVALID_INPUT');
  return { name, avatar: { shape: avatar.shape, color: avatar.color }, operationId: input.operationId,
    members: validateGroupMembersInput(input.members) };
}

export function validateGroupMembersUpdate(input) {
  if (!object(input) || Object.keys(input).length !== 1 || !Object.hasOwn(input, 'members')) throw new AppError('INVALID_INPUT');
  return { members: validateGroupMembersInput(input.members) };
}

// Group coordinators only declare the built-in toolset: routine/skill custom tools stay single-chat
// capabilities (C022 design). Member entries omit version so the cloud pins each member's latest.
export function buildGroupAgentBody(input, members, modelConfig = DEFAULT_AGENT_MODEL) {
  const { name, avatar } = input;
  if (!object(modelConfig) || typeof modelConfig.id !== 'string' || !modelConfig.id
    || !Number.isSafeInteger(modelConfig.context_window) || modelConfig.context_window <= 0) {
    throw new AppError('MODEL_UNAVAILABLE');
  }
  return { name: PREFIX + name, model: { id: modelConfig.id, context_window: modelConfig.context_window },
    system: buildGroupPrompt(members), description: JSON.stringify({ ...avatar, group: null }),
    tools: [{ type: 'agent_toolset_20260401' }],
    multiagent: { type: 'coordinator', agents: input.members.map(botId => ({ type: 'agent', id: botId })) } };
}
