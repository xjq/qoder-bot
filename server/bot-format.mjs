import { AppError } from './errors.mjs';
import { DEFAULT_AGENT_MODEL } from './bot-defaults.mjs';
import { validateId } from './validation.mjs';
import { buildGroupSystemPrompt } from './group-prompt.mjs';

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

// C024: the authoritative per-bot memory store pointer lives in cloud Agent metadata as a
// JSON-encoded flat string (<=512 chars), same paradigm as the welcome marker.
export const MEMORY_STORE_POINTER_KEY = 'qoderbot_memory_store_v1';
export const MEMORY_STORE_AGENT_KEY = 'qoderbot_agent_id';

export function validateMemoryStoreId(value) {
  if (typeof value !== 'string' || !value.startsWith('memstore_') || value.length <= 'memstore_'.length
    || value.length > 512 || /\p{Cc}/u.test(value)) throw new AppError('INVALID_INPUT');
  return value;
}

export function parseMemoryStorePointer(metadata) {
  if (!object(metadata) || typeof metadata[MEMORY_STORE_POINTER_KEY] !== 'string') return null;
  try {
    const parsed = JSON.parse(metadata[MEMORY_STORE_POINTER_KEY]);
    return object(parsed) && typeof parsed.id === 'string' && parsed.id.startsWith('memstore_')
      && parsed.id.length > 'memstore_'.length ? parsed.id : null;
  } catch { return null; }
}

// Full-merge write: keep every existing key (including unknown ones), replace only the pointer.
// Safe under both per-key merge and whole-table replace upstream semantics (probe 2026-12-13: merge).
export function mergeMemoryStorePointer(metadata, storeId) {
  return { ...(object(metadata) ? metadata : {}), [MEMORY_STORE_POINTER_KEY]: JSON.stringify({ id: storeId }) };
}

// C028: per-bot bound QCA Vault IDs live in cloud Agent metadata as a JSON-encoded flat
// string array (<=512 code points), same full-merge paradigm as the memory-store pointer.
export const VAULT_IDS_KEY = 'qoderbot_vault_ids_v1';
export const VAULT_IDS_MAX = 20;

export function parseVaultIds(metadata) {
  if (!object(metadata) || typeof metadata[VAULT_IDS_KEY] !== 'string') return [];
  try {
    const parsed = JSON.parse(metadata[VAULT_IDS_KEY]);
    if (!Array.isArray(parsed) || parsed.length > VAULT_IDS_MAX) return [];
    const ids = [];
    for (const entry of parsed) {
      validateId(entry);
      if (ids.includes(entry)) return [];
      ids.push(entry);
    }
    return ids;
  } catch { return []; }
}

// Full-merge write: keep every existing key (including unknown ones), replace only the vault list.
export function mergeVaultIds(metadata, vaultIds) {
  return { ...(object(metadata) ? metadata : {}), [VAULT_IDS_KEY]: JSON.stringify(vaultIds) };
}

export function validateVaultIdsInput(input) {
  if (!object(input) || Object.keys(input).length !== 1 || !Object.hasOwn(input, 'vaultIds')) {
    throw new AppError('INVALID_INPUT');
  }
  if (!Array.isArray(input.vaultIds) || input.vaultIds.length > VAULT_IDS_MAX) throw new AppError('INVALID_INPUT');
  const ids = [];
  for (const entry of input.vaultIds) {
    try { validateId(entry); } catch { throw new AppError('INVALID_INPUT'); }
    if (ids.includes(entry)) throw new AppError('INVALID_INPUT');
    ids.push(entry);
  }
  // Cloud metadata values are flat strings of at most 512 code points.
  if (characterCount(JSON.stringify(ids)) > 512) throw new AppError('INVALID_INPUT');
  return ids;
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

export function normalizeAgent(agent) {
  if (!object(agent) || typeof agent.id !== 'string' || !agent.id || typeof agent.name !== 'string') {
    throw new AppError('CLOUD_ERROR');
  }
  const kind = isGroupAgent(agent) ? 'group' : 'chat';
  const vaultIds = parseVaultIds(agent.metadata);
  return { id: agent.id, name: agent.name.startsWith(PREFIX) ? agent.name.slice(PREFIX.length) : agent.name,
    avatar: parseAvatarDescription(agent.description), group: parseGroupDescription(agent.description), kind,
    ...(kind === 'group' ? { members: groupRosterIds(agent).map(botId => ({ botId, name: null, avatar: null, state: 'unknown' })) } : {}),
    // C028: only non-empty bindings emit the key; legacy cache rows read as unbound.
    ...(vaultIds.length ? { vaultIds } : {}),
    ...(agent.metadata?.qoderbot_welcome_v1 === 'enabled' ? { welcomeEnabled: true } : {}) };
}

export function isManagedAgent(agent) {
  return object(agent) && typeof agent.name === 'string' && agent.name.startsWith(PREFIX);
}

export const GROUP_MEMBERS_MAX = 10;

export function isGroupAgent(agent) {
  return object(agent) && (agent.metadata?.qoderbot_group_v1 === 'enabled' || agent.multiagent?.type === 'coordinator');
}

export function groupRosterIds(agent) {
  const entries = agent?.multiagent?.agents;
  if (!Array.isArray(entries)) return [];
  return entries.filter(entry => object(entry) && entry.type === 'agent' && typeof entry.id === 'string' && entry.id)
    .map(entry => entry.id);
}

export function assertGroupMemberEligible(agent) {
  if (!isManagedAgent(agent) || agent.archived_at || isGroupAgent(agent)) throw new AppError('GROUP_MEMBER_INVALID');
}

function normalizeMemberIds(members) {
  if (!Array.isArray(members) || members.length < 1 || members.length > GROUP_MEMBERS_MAX) {
    throw new AppError('GROUP_MEMBER_INVALID');
  }
  const ids = [];
  for (const entry of members) {
    try { validateId(entry); } catch { throw new AppError('GROUP_MEMBER_INVALID'); }
    if (ids.includes(entry)) throw new AppError('GROUP_MEMBER_INVALID');
    ids.push(entry);
  }
  return ids;
}

export function validateGroupMembersInput(input) {
  if (!object(input) || Object.keys(input).length !== 1 || !Object.hasOwn(input, 'members')) {
    throw new AppError('INVALID_INPUT');
  }
  return normalizeMemberIds(input.members);
}

const GROUP_INPUT_FIELDS = new Set(['name', 'avatar', 'operationId', 'members']);

export function validateGroupBotInput(input) {
  if (!object(input) || Object.keys(input).some(key => !GROUP_INPUT_FIELDS.has(key))
    || !Object.hasOwn(input, 'name') || !Object.hasOwn(input, 'operationId') || !Object.hasOwn(input, 'members')) {
    throw new AppError('INVALID_INPUT');
  }
  if (typeof input.name !== 'string' || !input.name.isWellFormed() || /\p{Cc}/u.test(input.name)) throw new AppError('INVALID_INPUT');
  const name = input.name.trim();
  if (!name || characterCount(name) > 100) throw new AppError('INVALID_INPUT');
  const avatar = input.avatar === undefined ? defaultAvatar() : input.avatar;
  if (!validAvatar(avatar) || Object.keys(avatar).some(key => key !== 'shape' && key !== 'color')) {
    throw new AppError('INVALID_INPUT');
  }
  if (typeof input.operationId !== 'string' || !UUID.test(input.operationId)) throw new AppError('INVALID_INPUT');
  return { name, avatar: { shape: avatar.shape, color: avatar.color }, operationId: input.operationId,
    members: normalizeMemberIds(input.members) };
}

export function buildGroupAgentBody(input, modelConfig, roster) {
  if (!object(modelConfig) || typeof modelConfig.id !== 'string' || !modelConfig.id
    || !Number.isSafeInteger(modelConfig.context_window) || modelConfig.context_window <= 0) {
    throw new AppError('MODEL_UNAVAILABLE');
  }
  if (!Array.isArray(roster) || roster.length !== input.members.length
    || roster.some((entry, index) => !object(entry) || entry.botId !== input.members[index]
      || typeof entry.name !== 'string' || !entry.name)) throw new AppError('INVALID_INPUT');
  return { name: PREFIX + input.name, model: { id: modelConfig.id, context_window: modelConfig.context_window },
    system: buildGroupSystemPrompt(roster),
    description: JSON.stringify({ ...input.avatar, group: null }),
    tools: [{ type: 'agent_toolset_20260401' }],
    multiagent: { type: 'coordinator', agents: input.members.map(id => ({ type: 'agent', id })) },
    metadata: { qoderbot_group_v1: 'enabled' } };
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

// Real QCA Agents return `model` either as an opaque string ID or as `{ id, context_window, ... }`.
export function parseAgentModel(value) {
  if (typeof value === 'string') {
    const id = value.trim();
    return id ? { id, contextWindow: null } : null;
  }
  if (object(value) && typeof value.id === 'string') {
    const id = value.id.trim();
    if (!id) return null;
    const contextWindow = Number.isSafeInteger(value.context_window) && value.context_window > 0
      ? value.context_window : null;
    return { id, contextWindow };
  }
  return null;
}

function maxContextWindowOf(entry) {
  if (!Array.isArray(entry.available_context_windows)) return null;
  const tiers = entry.available_context_windows.filter(value => Number.isSafeInteger(value) && value > 0);
  return tiers.length ? Math.max(...tiers) : null;
}

export function normalizeModelCatalog(catalog) {
  if (!object(catalog) || !Array.isArray(catalog.data)) throw new AppError('CLOUD_ERROR');
  const seen = new Set();
  const models = [];
  for (const entry of catalog.data) {
    if (!object(entry) || typeof entry.id !== 'string' || entry.is_enabled === false) continue;
    const id = entry.id.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const displayName = typeof entry.display_name === 'string' && entry.display_name.trim()
      ? entry.display_name.trim() : id;
    models.push({ id, displayName, maxContextWindow: maxContextWindowOf(entry) });
  }
  return models;
}

export function validateBotModelInput(input) {
  if (!object(input) || Object.keys(input).length !== 1 || typeof input.modelId !== 'string'
    || !input.modelId.isWellFormed() || /\p{Cc}/u.test(input.modelId)) throw new AppError('INVALID_INPUT');
  const modelId = input.modelId.trim();
  if (!modelId || characterCount(modelId) > 256) throw new AppError('INVALID_INPUT');
  return modelId;
}

// Single-model selection automatically picks the maximum available context window tier.
export function resolveModelChoice(catalog, modelId) {
  const models = normalizeModelCatalog(catalog);
  const entry = models.find(item => item.id === modelId);
  if (!entry) throw new AppError('MODEL_UNAVAILABLE');
  const cloud = entry.maxContextWindow
    ? { id: entry.id, context_window: entry.maxContextWindow } : { id: entry.id };
  return { cloud, model: { id: entry.id, contextWindow: entry.maxContextWindow } };
}

export function sameAgentModel(rawModel, target) {
  if (!target) return false;
  const parsed = parseAgentModel(rawModel);
  if (!parsed || parsed.id !== target.id) return false;
  return target.contextWindow === null || parsed.contextWindow === target.contextWindow;
}
