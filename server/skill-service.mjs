import { AppError, asAppError } from './errors.mjs';
import { SKILL_TOOL_NAME } from './bot-format.mjs';
import { assertCurrent, collectPages } from './sync-service.mjs';

const SKILL_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const INPUT_FIELDS = new Set(['name', 'description', 'content']);
const EXPLICIT_CODES = new Set(['INVALID_INPUT', 'CLOUD_FORBIDDEN', 'CLOUD_RATE_LIMIT',
  'PAT_INVALID', 'PAT_REQUIRED', 'CONFIG_CHANGED', 'BOT_ARCHIVED']);
const IDENTITY_CODES = new Set(['CONFIG_CHANGED', 'PAT_INVALID', 'PAT_REQUIRED', 'BOT_ARCHIVED']);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const cloudError = () => new AppError('CLOUD_ERROR');
const characterCount = value => [...value].length;

function skillName(value) {
  if (typeof value !== 'string' || !SKILL_NAME.test(value)) throw new AppError('INVALID_INPUT');
  return value;
}

function skillDescription(value) {
  if (typeof value !== 'string' || !value.isWellFormed() || /\p{Cc}/u.test(value)) throw new AppError('INVALID_INPUT');
  const description = value.trim();
  if (!description || characterCount(description) > 1024) throw new AppError('INVALID_INPUT');
  return description;
}

function skillContent(value) {
  if (typeof value !== 'string' || !value.isWellFormed() || value.includes('\0') || !value.trim()
    || characterCount(value) > 20000) throw new AppError('INVALID_INPUT');
  return value;
}

function validateCreateInput(value) {
  if (!object(value) || Reflect.ownKeys(value).some(key => typeof key !== 'string' || !INPUT_FIELDS.has(key))) {
    throw new AppError('INVALID_INPUT');
  }
  for (const key of INPUT_FIELDS) if (!Object.hasOwn(value, key)) throw new AppError('INVALID_INPUT');
  return { name: skillName(value.name), description: skillDescription(value.description), content: skillContent(value.content) };
}

function toolEventId(value) {
  if (typeof value !== 'string' || !value || value.length > 512 || /[\r\n\0]/.test(value)) throw new AppError('INVALID_INPUT');
  return value;
}

// Single bare-file tree part: the only top-level directory equals the frontmatter name.
// description is emitted as a JSON string, which is a safe YAML double-quoted scalar.
function skillForm(fields, operationId) {
  const markdown = `---\nname: ${fields.name}\ndescription: ${JSON.stringify(fields.description)}\n---\n\n${fields.content}\n`;
  const form = new FormData();
  form.append('files', new Blob([markdown], { type: 'text/markdown' }), `${fields.name}/SKILL.md`);
  form.append('metadata', JSON.stringify({ qoderbot_skill_op: operationId }));
  return form;
}

function normalizeSkill(raw) {
  if (!object(raw) || typeof raw.id !== 'string' || !raw.id.startsWith('skill_') || raw.type !== 'skill'
    || typeof raw.display_title !== 'string' || !raw.display_title) throw cloudError();
  return { id: raw.id, name: raw.display_title,
    metadata: object(raw.metadata) && Object.values(raw.metadata).every(value => typeof value === 'string') ? raw.metadata : {} };
}

export function createSkillService({ botService } = {}) {
  const creating = new Map();
  const explicit = error => EXPLICIT_CODES.has(asAppError(error).code);
  const readClient = (context, action) => context.withFreshClient ? context.withFreshClient(action) : action(context.client);
  // QCA has no skill create idempotency: read back by association metadata only, never replay.
  const readbackCreate = async (context, operationId, name) => {
    try {
      return await readClient(context, async client => {
        const pages = await collectPages(page => client.listSkills(page), context);
        const matches = [];
        for (const raw of pages) {
          let normalized;
          try { normalized = normalizeSkill(raw); } catch { continue; }
          if (normalized.metadata.qoderbot_skill_op !== operationId) continue;
          if (name !== undefined && normalized.name !== name) continue;
          matches.push(normalized);
        }
        return matches.length === 1 ? matches[0] : null;
      });
    } catch (error) {
      assertCurrent(context);
      if (explicit(error)) throw asAppError(error);
      return null;
    }
  };
  const createFromToolCall = async (context, botId, call) => {
    if (!object(call) || call.name !== SKILL_TOOL_NAME) throw new AppError('INVALID_INPUT');
    const operationId = toolEventId(call.id);
    const fields = validateCreateInput(call.input);
    const key = JSON.stringify([context.cache.id, context.revision, botId, operationId]);
    const existing = creating.get(key);
    if (existing) { const result = await existing; assertCurrent(context); return result; }
    const promise = (async () => {
      await botService.assertLive(context, botId);
      assertCurrent(context);
      let normalized;
      try {
        const raw = await context.client.createSkill(skillForm(fields, operationId));
        assertCurrent(context);
        try { normalized = normalizeSkill(raw); } catch { throw new AppError('SKILL_CREATE_OUTCOME_UNKNOWN'); }
      } catch (error) {
        assertCurrent(context);
        if (explicit(error)) throw asAppError(error);
        normalized = await readbackCreate(context, operationId);
        if (!normalized) throw new AppError('SKILL_CREATE_OUTCOME_UNKNOWN');
      }
      const skill = { id: normalized.id, name: normalized.name };
      try {
        await botService.bindBotSkill(context, botId, skill.id);
        assertCurrent(context);
      } catch (error) {
        assertCurrent(context);
        const safe = asAppError(error);
        if (IDENTITY_CODES.has(safe.code)) throw safe;
        // The skill exists: expose it truthfully, never re-create or auto-retry the bind.
        if (safe.code === 'UPDATE_OUTCOME_UNKNOWN') return { status: 'unknown', skill, error: safe };
        return { status: 'created_unbound', skill, error: safe };
      }
      return { status: 'created', skill, error: null };
    })();
    creating.set(key, promise);
    try { const result = await promise; assertCurrent(context); return result; }
    finally { if (creating.get(key) === promise) creating.delete(key); }
  };
  const checkSkillCreate = async (context, botId, operationId, name) => {
    toolEventId(operationId);
    const expected = name === undefined ? undefined : skillName(name);
    const found = await readbackCreate(context, operationId, expected);
    if (!found) return { status: 'unknown', skill: null };
    const skill = { id: found.id, name: found.name };
    let raw;
    try {
      raw = await readClient(context, async client => {
        assertCurrent(context);
        const agent = await client.getAgent(botId);
        assertCurrent(context);
        return agent;
      });
    } catch (error) {
      assertCurrent(context);
      if (explicit(error)) throw asAppError(error);
      return { status: 'unknown', skill };
    }
    if (raw?.id !== botId || raw.archived_at) return { status: 'unknown', skill };
    const bound = Array.isArray(raw.skills) && raw.skills.some(entry => object(entry) && entry.skill_id === found.id);
    return { status: bound ? 'confirmed' : 'created_unbound', skill };
  };
  return { toolName: SKILL_TOOL_NAME, createFromToolCall, checkSkillCreate,
    shutdown() { creating.clear(); } };
}