import { createBusinessRuntime } from '../../../server/runtime.mjs';
import { AppError } from '../../../server/errors.mjs';

const botId = 'agent_mobile';
const agent = {
  id: botId, type: 'agent', name: 'qoderbot_mobile', description: '{"shape":"star","color":"blue","group":null}',
  system: 'TEST ONLY', tools: [], metadata: {}, version: 1, archived_at: null, updated_at: '2026-01-01T00:00:00Z',
};

interface RoutineDeployment {
  id: string;
  type: string;
  name: string;
  description: string | null;
  agent: { id: string; type: string; version: number };
  environment_id: string;
  schedule: { type: string; expression: string; timezone: string; upcoming_runs_at: string[] };
  initial_events: unknown[];
  metadata: Record<string, string>;
  resources: unknown[];
  vault_ids: string[];
  environment_variables: string;
  status: 'active' | 'paused';
  paused_reason: { type: string } | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

function deployment(): RoutineDeployment {
  return {
    id: 'dep_mobile', type: 'deployment', name: '移动任务', description: null,
    agent: { id: botId, type: 'agent', version: 1 }, environment_id: 'env_default',
    schedule: { type: 'cron', expression: '0 9 * * *', timezone: 'UTC', upcoming_runs_at: ['2030-01-01T00:00:00Z'] },
    initial_events: [{ type: 'user.message', content: [{ type: 'text', text: '移动内容' }] }],
    metadata: {}, resources: [], vault_ids: [], environment_variables: '',
    status: 'active', paused_reason: null, archived_at: null,
    created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
  };
}

function memoryCache() {
  const pages = new Map<string, unknown>();
  const bots = new Map<string, unknown>();
  let generation = 0;
  return {
    id: 'cache-mobile',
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

function cloudClient(state: { deployments: RoutineDeployment[]; tick: number }) {
  const find = (id: string) => {
    const found = state.deployments.find(item => item.id === id);
    if (!found) throw new AppError('ROUTINE_NOT_FOUND');
    return found;
  };
  const touch = (item: RoutineDeployment) => {
    state.tick++;
    item.updated_at = `2026-06-01T00:00:${String(state.tick).padStart(2, '0')}Z`;
  };
  return {
    listAgents: async () => ({ data: [agent], has_more: false }),
    listSessions: async () => ({ data: [], has_more: false }),
    listEnvironments: async () => ({ data: [{ id: 'env_default', name: 'qoder-bot-env', config: { type: 'cloud' }, archived_at: null, created_at: '2026-01-01T00:00:00Z' }], has_more: false }),
    getAgent: async (id: string) => ({ ...agent, id }),
    listDeployments: async (agentId: string, _page: unknown, options: { includeArchived?: boolean } = {}) => ({
      data: state.deployments.filter(item => item.agent.id === agentId && (options.includeArchived === true || !item.archived_at)),
      has_more: false,
    }),
    getDeployment: async (id: string) => find(id),
    updateDeployment: async (id: string, fields: Record<string, unknown>) => {
      const item = find(id);
      Object.assign(item, fields);
      touch(item);
      return item;
    },
    pauseDeployment: async (id: string) => {
      const item = find(id);
      if (item.status === 'paused') throw new AppError('UPDATE_OUTCOME_UNKNOWN');
      item.status = 'paused'; item.paused_reason = { type: 'manual' }; touch(item);
      return item;
    },
    unpauseDeployment: async (id: string) => {
      const item = find(id);
      if (item.status === 'active') throw new AppError('UPDATE_OUTCOME_UNKNOWN');
      item.status = 'active'; item.paused_reason = null;
      item.schedule.upcoming_runs_at = ['2032-01-01T00:00:00Z']; touch(item);
      return item;
    },
    archiveDeployment: async (id: string) => {
      const item = find(id);
      item.archived_at = '2026-06-02T00:00:00Z';
      item.schedule.upcoming_runs_at = [];
      touch(item);
      return item;
    },
  };
}

describe('mobile App-internal routine fixture', () => {
  let uuidSequence = 0;
  const newUuid = () => `00000000-0000-4000-8000-${String(++uuidSequence).padStart(12, '0')}`;
  test('uses the shared core for list, update, pause/resume and archive', async () => {
    const state = { deployments: [deployment()], tick: 0 };
    const runtime: any = createBusinessRuntime({
      credentials: { read: async () => 'mobile-pat', save: async () => {}, remove: async () => {} },
      openCache: () => memoryCache(),
      clientFor: () => cloudClient(state),
      randomUUID: newUuid,
      hashPrompt: async (text: string) => text,
    });
    const configured = await runtime.execute('configure', { pat: 'mobile-pat' });
    const revision = configured.revision;
    const list = await runtime.execute('listRoutines', { botId }, { revision });
    expect(list.data.items).toEqual([expect.objectContaining({ id: 'dep_mobile', content: '移动内容', enabled: true })]);
    const updated = await runtime.execute('updateRoutine', { botId, routineId: 'dep_mobile', content: '新内容' }, { revision });
    expect(updated.data.routine.content).toBe('新内容');
    const paused = await runtime.execute('pauseRoutine', { botId, routineId: 'dep_mobile' }, { revision });
    expect(paused.data.routine.enabled).toBe(false);
    const resumed = await runtime.execute('resumeRoutine', { botId, routineId: 'dep_mobile' }, { revision });
    expect(resumed.data.routine.enabled).toBe(true);
    expect(resumed.data.routine.upcomingRunsAt).toEqual(['2032-01-01T00:00:00Z']);
    const archived = await runtime.execute('archiveRoutine', { botId, routineId: 'dep_mobile' }, { revision });
    expect(archived.data).toEqual({ routineId: 'dep_mobile', archived: true });
    const after = await runtime.execute('listRoutines', { botId }, { revision });
    expect(after.data.items).toEqual([]);
    await runtime.shutdown();
  });

  test('invalid cron is rejected before the cloud client is asked to write', async () => {
    const state = { deployments: [deployment()], tick: 0 };
    let writes = 0;
    const client = cloudClient(state);
    const originalUpdate = client.updateDeployment;
    client.updateDeployment = async (...args: Parameters<typeof originalUpdate>) => { writes++; return originalUpdate(...args); };
    const runtime: any = createBusinessRuntime({
      credentials: { read: async () => 'mobile-pat', save: async () => {}, remove: async () => {} },
      openCache: () => memoryCache(), clientFor: () => client, randomUUID: newUuid, hashPrompt: async (text: string) => text,
    });
    const revision = (await runtime.execute('configure', { pat: 'mobile-pat' })).revision;
    await expect(runtime.execute('updateRoutine', { botId, routineId: 'dep_mobile', cron: 'bad' }, { revision }))
      .rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(writes).toBe(0);
    await runtime.shutdown();
  });
});