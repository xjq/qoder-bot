import { AppError } from './errors.mjs';
import { DEFAULT_AGENT_MODEL } from './bot-defaults.mjs';

export const SHAPES = Object.freeze(['whale', 'star', 'moon', 'wave', 'squircle', 'zed', 'hex',
  'gumdrop', 'peanut', 'saucer', 'bunny', 'kitty', 'beacon', 'plus', 'magnet', 'acorn',
  'pebbles', 'cushion', 'ring', 'gem']);
export const COLORS = Object.freeze(['black', 'brown', 'red', 'orange', 'yellow', 'green',
  'cyan', 'blue', 'violet', 'magenta', 'gray', 'aurora']);
const PREFIX = 'qoderbot_';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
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

export function normalizeAgent(agent) {
  if (!object(agent) || typeof agent.id !== 'string' || !agent.id || typeof agent.name !== 'string') {
    throw new AppError('CLOUD_ERROR');
  }
  return { id: agent.id, name: agent.name.startsWith(PREFIX) ? agent.name.slice(PREFIX.length) : agent.name,
    avatar: parseAvatarDescription(agent.description) };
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
    system, description: JSON.stringify(avatar), tools: [] };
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
