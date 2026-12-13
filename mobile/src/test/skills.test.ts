import { createBusinessRuntime } from '../../../server/runtime.mjs';
import { AppError } from '../../../server/errors.mjs';
import { chatReducer, type ChatState } from '../chat/useChatSession';
import type { Skill, SkillCheck, StreamFrame } from '../business/types';

const botId = 'agent_mobile';
const agent = {
  id: botId, type: 'agent', name: 'qoderbot_mobile', description: '{"shape":"star","color":"blue","group":null}',
  system: 'TEST ONLY', tools: [], metadata: {}, version: 1, archived_at: null, updated_at: '2026-01-01T00:00:00Z',
};
const validInput = { name: 'mobile-skill', description: '移动端保存技能时使用', content: '# 步骤\n移动内容。' };

interface CloudSkill { id: string; type: string; display_title: string; metadata: Record<string, string> }

function memoryCache() {
  const pages = new Map<string, unknown>();
  const bots = new Map<string, unknown>();
  let generation = 0;
  return {
    id: 'cache-mobile-skill',
    get generation() { return generation; },
    applyMetadata() { generation++; },
    savePage(scope: string, value: unknown) { pages.set(scope, value); },
    readPage(scope: string) { return pages.get(scope) ?? null; },
    upsertBot(bot: { id: string }) { bots.set(bot.id, bot); },
    readBot(id: string) { return bots.get(id) ?? null; },
    upsertSession() {}, readSession() { return null; },
    markBotArchived() {}, isBotArchived() { return false; },
    upsertMessages() {}, listMessages() { return []; }, close() {},
  };
}

function cloudClient(state: { skills: CloudSkill[]; bindings: { type: string; skill_id: string }[]; version: number; bindError?: string }) {
  const writes: string[] = [];
  return {
    writes,
    listAgents: async () => ({ data: [agent], has_more: false }),
    listSessions: async () => ({ data: [], has_more: false }),
    listEnvironments: async () => ({ data: [{ id: 'env_default', name: 'qoder-bot-env', config: { type: 'cloud' }, archived_at: null, created_at: '2026-01-01T00:00:00Z' }], has_more: false }),
    getAgent: async (id: string) => ({ ...agent, id, version: state.version, skills: state.bindings }),
    createSkill: async (form: FormData) => {
      writes.push('createSkill');
      const file = form.get('files') as Blob & { name: string };
      if (typeof file === 'string' || file.name !== `${validInput.name}/SKILL.md`) throw new AppError('INVALID_INPUT');
      const skill = { id: `skill_mobile_${state.skills.filter(item => item.id.startsWith('skill_mobile_')).length + 1}`,
        type: 'skill', display_title: validInput.name,
        metadata: JSON.parse(String(form.get('metadata'))) };
      state.skills.push(skill);
      return skill;
    },
    listSkills: async () => ({ data: state.skills, has_more: false }),
    updateAgentSkills: async (id: string, skills: { type: string; skill_id: string }[], version: number) => {
      writes.push('updateAgentSkills');
      if (state.bindError) throw new AppError(state.bindError);
      if (version !== state.version) throw new AppError('BOT_UPDATE_CONFLICT');
      state.bindings = skills;
      state.version++;
      return { ...agent, id, version: state.version, skills: state.bindings };
    },
  };
}

function runtimeWith(client: ReturnType<typeof cloudClient>) {
  let uuidSequence = 0;
  const runtime: any = createBusinessRuntime({
    credentials: { read: async () => 'mobile-pat', save: async () => {}, remove: async () => {} },
    openCache: () => memoryCache(),
    clientFor: () => client,
    randomUUID: () => `00000000-0000-4000-8000-${String(++uuidSequence).padStart(12, '0')}`,
    hashPrompt: async (text: string) => text,
  });
  return runtime;
}

describe('mobile App-internal skill fixture', () => {
  test('custom tool create binds the skill once and preserves existing bindings', async () => {
    const state = { skills: [{ id: 'skill_seed', type: 'skill', display_title: 'seed', metadata: {} }],
      bindings: [{ type: 'custom', skill_id: 'skill_seed' }], version: 1 };
    const client = cloudClient(state);
    const runtime = runtimeWith(client);
    const revision = (await runtime.execute('configure', { pat: 'mobile-pat' })).revision;
    const context = runtime.createContext({ revision });
    const result = await runtime.skillService.createFromToolCall(context, botId, { id: 'evt_mobile', name: 'create_skill', input: validInput });
    expect(result.status).toBe('created');
    expect(result.skill).toEqual({ id: 'skill_mobile_1', name: 'mobile-skill' });
    expect(state.bindings).toEqual([{ type: 'custom', skill_id: 'skill_seed' }, { type: 'custom', skill_id: 'skill_mobile_1' }]);
    expect(client.writes).toEqual(['createSkill', 'updateAgentSkills']);
    context.release();
    await runtime.shutdown();
  });

  test('bind conflict exposes created_unbound with the skill id and never re-creates', async () => {
    const state = { skills: [] as CloudSkill[], bindings: [] as { type: string; skill_id: string }[], version: 1, bindError: 'BOT_UPDATE_CONFLICT' };
    const client = cloudClient(state);
    const runtime = runtimeWith(client);
    const revision = (await runtime.execute('configure', { pat: 'mobile-pat' })).revision;
    const context = runtime.createContext({ revision });
    const result = await runtime.skillService.createFromToolCall(context, botId, { id: 'evt_half', name: 'create_skill', input: validInput });
    expect(result.status).toBe('created_unbound');
    expect(result.skill.id).toBe('skill_mobile_1');
    expect(result.error.code).toBe('BOT_UPDATE_CONFLICT');
    expect(client.writes).toEqual(['createSkill', 'updateAgentSkills']);
    context.release();
    await runtime.shutdown();
  });

  test('invalid input is rejected before any cloud write', async () => {
    const state = { skills: [] as CloudSkill[], bindings: [] as { type: string; skill_id: string }[], version: 1 };
    const client = cloudClient(state);
    const runtime = runtimeWith(client);
    const revision = (await runtime.execute('configure', { pat: 'mobile-pat' })).revision;
    const context = runtime.createContext({ revision });
    await expect(runtime.skillService.createFromToolCall(context, botId, { id: 'evt_bad', name: 'create_skill', input: { ...validInput, name: '../evil' } }))
      .rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(client.writes).toEqual([]);
    context.release();
    await runtime.shutdown();
  });

  test('checkSkillCreate is read-only and distinguishes confirmed, created_unbound and unknown', async () => {
    const state = { skills: [
      { id: 'skill_bound', type: 'skill', display_title: 'bound', metadata: { qoderbot_skill_op: 'evt_bound' } },
      { id: 'skill_free', type: 'skill', display_title: 'free', metadata: { qoderbot_skill_op: 'evt_free' } },
    ], bindings: [{ type: 'custom', skill_id: 'skill_bound' }], version: 1 };
    const client = cloudClient(state);
    const runtime = runtimeWith(client);
    const revision = (await runtime.execute('configure', { pat: 'mobile-pat' })).revision;
    const confirmed = await runtime.execute('checkSkillCreate', { botId, operationId: 'evt_bound' }, { revision });
    expect(confirmed.data).toEqual({ status: 'confirmed', skill: { id: 'skill_bound', name: 'bound' } });
    const unbound = await runtime.execute('checkSkillCreate', { botId, operationId: 'evt_free' }, { revision });
    expect(unbound.data).toEqual({ status: 'created_unbound', skill: { id: 'skill_free', name: 'free' } });
    const unknown = await runtime.execute('checkSkillCreate', { botId, operationId: 'evt_missing' }, { revision });
    expect(unknown.data).toEqual({ status: 'unknown', skill: null });
    expect(client.writes).toEqual([]);
    await runtime.shutdown();
  });

  test('chat reducer tolerates skill.result frames as cursor-only events', () => {
    let state = chatReducer({} as ChatState, { type: 'reset', status: 'idle', welcome: null });
    const skill: Skill = { id: 'skill_mobile_1', name: 'mobile-skill' };
    const frame: StreamFrame = { event: { type: 'skill.result', sessionId: 'session-1', eventId: 'evt_skill',
      status: 'created', skill, error: undefined }, frameId: 'evt_skill' };
    state = chatReducer(state, { type: 'stream.event', frame });
    expect(state.cursor).toBe('evt_skill');
    expect(state.messages).toEqual([]);
    const check: SkillCheck = { status: 'confirmed', skill };
    expect(check.status).toBe('confirmed');
  });
});