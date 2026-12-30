import { AppError } from './errors.mjs';
import { DEFAULT_AGENT_MODEL } from './bot-defaults.mjs';
import { validateId } from './validation.mjs';
import { buildGroupSystemPrompt } from './group-prompt.mjs';

export const SHAPES = Object.freeze(['whale', 'star', 'moon', 'wave', 'squircle', 'zed', 'hex',
  'gumdrop', 'peanut', 'saucer', 'bunny', 'kitty', 'beacon', 'plus', 'magnet', 'acorn',
  'pebbles', 'cushion', 'ring', 'gem']);
export const COLORS = Object.freeze(['black', 'brown', 'red', 'orange', 'yellow', 'green',
  'cyan', 'blue', 'violet', 'magenta', 'gray', 'aurora']);
// Cloud-side names of managed Agents. A chat Bot is `qoderbot_<display name>`; a group
// (coordinator) Bot created since Issue #130 is `qoder-group_<display name>`. The display
// name is the only user-visible part: it is stored once, after a single leading prefix.
// Group Bots created before Issue #130 keep their historical `qoderbot_` cloud name until
// they are renamed; recovery and sync never rewrite it (read-only boundary).
export const CHAT_NAME_PREFIX = 'qoderbot_';
export const GROUP_NAME_PREFIX = 'qoder-group_';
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
// Issue #148: cross-session Bot relay. Two client-executed custom tools let a single-chat Bot
// list the account's other single-chat Bots and send one plain-text message to one of them.
export const LIST_PEER_BOTS_TOOL_NAME = 'list_peer_bots';
export const LIST_PEER_BOTS_TOOL = Object.freeze({
  type: 'custom', name: LIST_PEER_BOTS_TOOL_NAME,
  description: 'List other available single-chat bots under the current account that you can send a message to. Call this before send_bot_message to obtain the exact targetBotId.',
  input_schema: { type: 'object', properties: {}, additionalProperties: false },
});
export const SEND_BOT_MESSAGE_TOOL_NAME = 'send_bot_message';
export const SEND_BOT_MESSAGE_TOOL = Object.freeze({
  type: 'custom', name: SEND_BOT_MESSAGE_TOOL_NAME,
  description: 'Send a one-way text message to another single-chat bot independent session. Call ONLY when the user explicitly asks to send a message to another bot. You MUST call list_peer_bots first to get the exact targetBotId. If multiple bots share the same name and the user did not disambiguate, ask the user to clarify instead of guessing. Do not call recursively or forward messages received from another bot.',
  input_schema: {
    type: 'object',
    properties: {
      targetBotId: { type: 'string', description: 'Exact botId returned by list_peer_bots.' },
      message: { type: 'string', description: 'Plain text message to deliver (1-8000 Unicode characters).' },
    },
    required: ['targetBotId', 'message'],
    additionalProperties: false,
  },
});
export const RELAY_TOOLS = Object.freeze([LIST_PEER_BOTS_TOOL, SEND_BOT_MESSAGE_TOOL]);
// A tool is declared when an entry of the same type and name is already present; everything
// else in the list (built-in toolsets, other custom tools) is kept untouched and in order.
const hasTool = (tools, tool) => tools.some(entry => object(entry) && entry.type === tool.type && entry.name === tool.name);
export function missingRelayTools(tools) {
  const list = Array.isArray(tools) ? tools : [];
  return RELAY_TOOLS.filter(tool => !hasTool(list, tool));
}
export function mergeRelayTools(tools) {
  const list = Array.isArray(tools) ? tools : [];
  return [...list, ...missingRelayTools(list)];
}
// Layered origin marking of a relayed message (probe 2026-12-30, Issue #148): the
// user.message carries a first line the target model can read, and the cloud itself stores an
// adjacent system.message (a type a human chat never emits) holding the authoritative record.
export const RELAY_META_PREFIX = '[QODERBOT_RELAY_META] ';
const RELAY_USER_PREFIX = /^\[来自 Bot「[^\r\n]*」的消息\]\r?\n/;
const plainObject = value => object(value) && !Array.isArray(value);
export function formatRelayUserText(sourceName, message) {
  return `[来自 Bot「${sourceName}」的消息]\n${message}`;
}
export function hasRelayUserPrefix(text) {
  return typeof text === 'string' && RELAY_USER_PREFIX.test(text);
}
// Only called once the adjacent system.message has been verified: a hand-typed look-alike
// first line stays visible as ordinary text. The name inside is not compared, so a renamed
// source Bot does not break its own history.
export function stripRelayUserPrefix(text) {
  return text.replace(RELAY_USER_PREFIX, '');
}
export function formatRelayMetaText({ fromBotId, fromBotName, opId, hop }) {
  return `${RELAY_META_PREFIX}${JSON.stringify({ v: 1, fromBotId, fromBotName, opId, hop })}`;
}
export function parseRelayMetaEvent(rawEvent) {
  if (!plainObject(rawEvent) || rawEvent.type !== 'system.message' || !Array.isArray(rawEvent.content)) return null;
  const blocks = rawEvent.content.filter(block => plainObject(block) && block.type === 'text');
  if (!blocks.length || blocks.some(block => typeof block.text !== 'string')) return null;
  const text = blocks.map(block => block.text).join('');
  if (!text.startsWith(RELAY_META_PREFIX)) return null;
  let meta;
  try { meta = JSON.parse(text.slice(RELAY_META_PREFIX.length)); } catch { return null; }
  // Exactly the five recorded fields: anything else is not a record this client wrote.
  if (!plainObject(meta) || Object.keys(meta).length !== 5
    || Object.keys(meta).some(key => !['v', 'fromBotId', 'fromBotName', 'opId', 'hop'].includes(key))
    || meta.v !== 1 || typeof meta.fromBotId !== 'string' || !meta.fromBotId
    || typeof meta.fromBotName !== 'string' || typeof meta.opId !== 'string' || !meta.opId
    || !Number.isSafeInteger(meta.hop) || meta.hop < 1) return null;
  return { v: 1, fromBotId: meta.fromBotId, fromBotName: meta.fromBotName, opId: meta.opId, hop: meta.hop };
}
// Authoritative sender projection. The live name and avatar come from the current PAT cache;
// an archived source is flagged from the local archive index; an unknown source keeps only
// what the cloud record itself carries.
export function resolveRelaySender(meta, cache, cacheWarning = null) {
  const fallback = { kind: 'bot', botId: meta.fromBotId, name: meta.fromBotName, avatar: null, archived: false };
  if (!cache) return fallback;
  try {
    const cached = cache.readBot(meta.fromBotId);
    if (cached) return { kind: 'bot', botId: meta.fromBotId, name: cached.name, avatar: cached.avatar, archived: false };
    if (cache.isBotArchived(meta.fromBotId)) return { ...fallback, archived: true };
  } catch { cacheWarning?.(); }
  return fallback;
}
const INPUT_FIELDS = new Set(['name', 'system', 'avatar', 'operationId', 'modelId']);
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

// A group write body is exactly `[name]`: a group's system prompt embeds the member
// roster and must never be derived from, or rewritten by, a rename (C022).
export function buildAgentNameUpdate(agent, name) {
  if (isGroupAgent(agent)) return { name: GROUP_NAME_PREFIX + name };
  const defaultSystem = value => `你是${value}，可以完成各种各样的任务。`;
  return { name: CHAT_NAME_PREFIX + name,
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
  return { id: agent.id, name: stripAgentPrefix(agent.name, kind === 'group'),
    avatar: parseAvatarDescription(agent.description), group: parseGroupDescription(agent.description), kind,
    ...(kind === 'group' ? { members: groupRosterIds(agent).map(botId => ({ botId, name: null, avatar: null, state: 'unknown' })) } : {}),
    // C028: only non-empty bindings emit the key; legacy cache rows read as unbound.
    ...(vaultIds.length ? { vaultIds } : {}),
    ...(agent.metadata?.qoderbot_welcome_v1 === 'enabled' ? { welcomeEnabled: true } : {}) };
}

// Removes exactly one leading prefix from a cloud name, by the structured kind:
// a chat Bot only loses `qoderbot_`; a group Bot loses `qoder-group_`, or the historical
// `qoderbot_` it was created with. The prefixes are never stripped in cascade and a name
// without a leading prefix is kept as is (Agents read by ID need no prefix).
function stripAgentPrefix(name, group) {
  if (group) {
    if (name.startsWith(GROUP_NAME_PREFIX)) return name.slice(GROUP_NAME_PREFIX.length);
  } else if (!name.startsWith(CHAT_NAME_PREFIX)) return name;
  return name.startsWith(CHAT_NAME_PREFIX) ? name.slice(CHAT_NAME_PREFIX.length) : name;
}

// A managed Agent is a `qoderbot_` Agent, or a `qoder-group_` Agent that is a group by
// its structured signals (metadata / multiagent), never by its name. A foreign
// `qoder-group_` Agent without those signals is not managed.
export function isManagedAgent(agent) {
  return object(agent) && typeof agent.name === 'string'
    && (agent.name.startsWith(CHAT_NAME_PREFIX)
      || (isGroupAgent(agent) && agent.name.startsWith(GROUP_NAME_PREFIX)));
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
  // Issue #134: a group has no avatar of its own; its description always carries the inert
  // default. A legacy client may still send `avatar`: it is validated against the whitelist
  // (so a hostile value is still rejected) and then ignored.
  const avatar = input.avatar;
  if (avatar !== undefined && (!validAvatar(avatar) || Object.keys(avatar).some(key => key !== 'shape' && key !== 'color'))) {
    throw new AppError('INVALID_INPUT');
  }
  if (typeof input.operationId !== 'string' || !UUID.test(input.operationId)) throw new AppError('INVALID_INPUT');
  return { name, avatar: defaultAvatar(), operationId: input.operationId,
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
  return { name: GROUP_NAME_PREFIX + input.name, model: { id: modelConfig.id, context_window: modelConfig.context_window },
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
  // Issue #120: an optional opaque catalog id. It is only ever resolved against the live
  // catalog server-side; raw upstream model/context_window overrides stay rejected.
  if (input.modelId !== undefined) result.modelId = validateModelId(input.modelId);
  return result;
}

// A catalog id is passed through exactly as listed: an opaque string of 1..256 well-formed
// characters without control characters or leading/trailing whitespace.
export function validateModelId(value) {
  if (typeof value !== 'string' || !value || value.length > 256 || !value.isWellFormed()
    || /\p{Cc}/u.test(value) || value.trim() !== value) throw new AppError('INVALID_INPUT');
  return value;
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
  return { name: CHAT_NAME_PREFIX + name, model: { id: modelConfig.id, context_window: modelConfig.context_window },
    system, description: JSON.stringify({ ...avatar, group: null }),
    tools: [{ type: 'agent_toolset_20260401' }, ROUTINE_TOOL, SKILL_TOOL, LIST_PEER_BOTS_TOOL, SEND_BOT_MESSAGE_TOOL] };
}

export function matchesAgentModel(agentModel, targetModel = DEFAULT_AGENT_MODEL) {
  if (!object(targetModel) || typeof targetModel.id !== 'string' || !targetModel.id
    || !Number.isSafeInteger(targetModel.context_window) || targetModel.context_window <= 0) return false;
  // A legacy shorthand (a bare id string) never counts as matching: after migration every
  // managed Agent carries an explicit {id, context_window}. Read-only extension fields on
  // the cloud object (for example effective_context_window) are tolerated.
  return object(agentModel) && agentModel.id === targetModel.id
    && agentModel.context_window === targetModel.context_window;
}

// Catalog ids and display names are compared case- and separator-insensitively
// ("Qwen4-Max", "qwen4 max" and "qwen4max" name the same entry).
const modelKey = (value) => typeof value === 'string' ? value.toLowerCase().replace(/[^a-z0-9]/g, '') : null;

// Resolves the default model against the current PAT's catalog and returns the exact value to
// send upstream. Never falls back to another model or a lower tier.
export function validateDefaultModel(catalog, modelConfig = DEFAULT_AGENT_MODEL) {
  if (!object(modelConfig) || typeof modelConfig.id !== 'string' || !modelConfig.id
    || modelConfig.name !== undefined && (typeof modelConfig.name !== 'string' || !modelConfig.name.trim())
    || !Number.isSafeInteger(modelConfig.context_window) || modelConfig.context_window <= 0) {
    throw new AppError('MODEL_UNAVAILABLE');
  }
  if (!object(catalog) || !Array.isArray(catalog.data)) throw new AppError('CLOUD_ERROR');
  const id = modelKey(modelConfig.id);
  // A catalog may identify the model by a product-style id or only by its display name.
  const name = modelConfig.name === undefined ? null : modelKey(modelConfig.name);
  const matches = catalog.data.filter((entry) => object(entry) && entry.is_enabled !== false
    && (modelKey(entry.id) === id || name !== null && modelKey(entry.display_name) === name));
  if (!matches.length) throw new AppError('MODEL_UNAVAILABLE');
  // Two different catalog entries for one target would mean guessing which one the Bot gets.
  if (new Set(matches.map(entry => entry.id)).size !== 1) throw new AppError('MODEL_UNAVAILABLE');
  const model = matches[0];
  const context = modelConfig.context_window;
  if (!Array.isArray(model.available_context_windows)
    || !model.available_context_windows.includes(context)) throw new AppError('CONTEXT_WINDOW_UNSUPPORTED');
  return { id: model.id, context_window: context };
}

// The tier sent upstream for a user-selected model: the 1M tier when the entry offers it (the
// same tier as the default model), otherwise the largest tier it offers. `max_input_tokens` is
// never consulted. Entries without a positive safe-integer tier are not selectable.
function maxContextWindowOf(entry) {
  const windows = Array.isArray(entry.available_context_windows) ? entry.available_context_windows : [];
  let max = null;
  for (const window of windows) {
    if (Number.isSafeInteger(window) && window > (max ?? 0)) max = window;
  }
  return max;
}

function selectModelContextWindow(entry, max = maxContextWindowOf(entry)) {
  return max !== null && entry.available_context_windows.includes(DEFAULT_AGENT_MODEL.context_window)
    ? DEFAULT_AGENT_MODEL.context_window : max;
}

// Issue #120: whitelist projection of the current PAT's model catalog for the creation dialog.
// Keeps upstream order and the first usable enabled entry per id; drops disabled, malformed and
// tier-less entries and every other upstream field. `defaultModelId` is the resolved id of the
// default model when it is itself selectable, otherwise null (other models stay selectable).
export function projectModelCatalog(catalog) {
  if (!object(catalog) || !Array.isArray(catalog.data)) throw new AppError('CLOUD_ERROR');
  const items = [], seen = new Set();
  for (const entry of catalog.data) {
    if (!object(entry) || typeof entry.id !== 'string' || !entry.id || entry.is_enabled === false || seen.has(entry.id)) continue;
    const maxContextWindow = maxContextWindowOf(entry);
    if (maxContextWindow === null) continue;
    seen.add(entry.id);
    items.push({ id: entry.id,
      displayName: typeof entry.display_name === 'string' && entry.display_name.trim() ? entry.display_name.trim() : entry.id,
      contextWindow: selectModelContextWindow(entry, maxContextWindow), maxContextWindow });
  }
  let defaultModelId = null;
  try {
    const resolved = validateDefaultModel(catalog);
    if (items.some(item => item.id === resolved.id)) defaultModelId = resolved.id;
  } catch (error) {
    if (error.code !== 'MODEL_UNAVAILABLE' && error.code !== 'CONTEXT_WINDOW_UNSUPPORTED') throw error;
  }
  return { items, defaultModelId };
}

// Model for a new chat Bot. Without `modelId` the default model semantics are unchanged. With
// `modelId` the id must match one enabled, tier-capable catalog entry exactly: no fuzzy
// matching and never a silent fallback to the default model or another tier.
export function resolveBotModel(catalog, modelId) {
  if (modelId === undefined) return validateDefaultModel(catalog);
  if (!object(catalog) || !Array.isArray(catalog.data)) throw new AppError('CLOUD_ERROR');
  const matches = catalog.data.filter(entry => object(entry) && entry.id === modelId && entry.is_enabled !== false);
  if (!matches.length) throw new AppError('MODEL_UNAVAILABLE');
  for (const entry of matches) {
    const context_window = selectModelContextWindow(entry);
    if (context_window !== null) return { id: entry.id, context_window };
  }
  throw new AppError('CONTEXT_WINDOW_UNSUPPORTED');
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

export function validateBotModelInput(input) {
  if (!object(input) || Object.keys(input).length !== 1 || !Object.hasOwn(input, 'modelId')) {
    throw new AppError('INVALID_INPUT');
  }
  return validateModelId(input.modelId);
}

// Single-model selection automatically picks the maximum available positive safe-integer context
// window tier; enabled entries without any valid tier fail with CONTEXT_WINDOW_UNSUPPORTED.
export function resolveModelChoice(catalog, modelId) {
  if (!object(catalog) || !Array.isArray(catalog.data)) throw new AppError('CLOUD_ERROR');
  const matches = catalog.data.filter(entry => object(entry) && entry.id === modelId && entry.is_enabled !== false);
  if (!matches.length) throw new AppError('MODEL_UNAVAILABLE');
  for (const entry of matches) {
    const contextWindow = maxContextWindowOf(entry);
    if (contextWindow !== null) {
      return {
        cloud: { id: entry.id, context_window: contextWindow },
        model: { id: entry.id, contextWindow },
      };
    }
  }
  throw new AppError('CONTEXT_WINDOW_UNSUPPORTED');
}

export function sameAgentModel(rawModel, target) {
  if (!target) return false;
  const parsed = parseAgentModel(rawModel);
  if (!parsed || parsed.id !== target.id) return false;
  return target.contextWindow === null || parsed.contextWindow === target.contextWindow;
}
