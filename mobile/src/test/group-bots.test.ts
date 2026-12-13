import { createBusinessRuntime } from '../../../server/runtime.mjs';
import { AppError } from '../../../server/errors.mjs';
import type { Bot, GroupMember } from '../business/types';

const operationId = '11111111-1111-4111-8111-111111111111';
const aliceId = 'agent_mobile_alice';
const bobId = 'agent_mobile_bob';
const carolId = 'agent_mobile_carol';

interface CloudAgent {
  id: string; type: string; name: string; description: string; system: string;
  tools: { type: string }[]; metadata: Record<string, string>; version: number;
  archived_at: string | null; skills?: { type: string; skill_id: string }[];
  multiagent?: { type: string; agents: { type: string; id: string; version?: number }[] };
}

function memberAgent(id: string, name: string): CloudAgent {
  return { id, type: 'agent', name: `qoderbot_${name}`, description: '{"shape":"star","color":"blue","group":null}',
    system: 'TEST ONLY', tools: [{ type: 'agent_toolset_20260401' }], metadata: {}, version: 1, archived_at: null };
}

function groupAgent(members: string[]): CloudAgent {
  return { ...memberAgent('agent_mobile_group', '移动群'),
    description: '{"shape":"moon","color":"cyan","group":null}',
    metadata: { qoderbot_group_v1: 'enabled' },
    multiagent: { type: 'coordinator', agents: members.map(id => ({ type: 'agent', id, version: 1 })) },
    system: `TEST ONLY group prompt ${members.join(',')}` };
}

function memoryCache() {
  const pages = new Map<string, unknown>();
  const bots = new Map<string, unknown>();
  const archived = new Set<string>();
  let generation = 0;
  return {
    id: 'cache-mobile-group',
    get generation() { return generation; },
    applyMetadata(incoming: { id: string }[]) { for (const bot of incoming) bots.set(bot.id, bot); generation++; },
    savePage(scope: string, value: unknown) { pages.set(scope, value); },
    readPage(scope: string) { return pages.get(scope) ?? null; },
    upsertBot(bot: { id: string }) { bots.set(bot.id, bot); },
    readBot(id: string) { return bots.get(id) ?? null; },
    upsertSession() {}, readSession() { return null; }, listSessions() { return []; },
    markBotArchived(id: string) { archived.add(id); bots.delete(id); generation++; },
    isBotArchived(id: string) { return archived.has(id); },
    upsertMessages() {}, listMessages() { return []; }, close() {},
  };
}

function cloudClient(state: { agents: CloudAgent[]; updateError?: 'conflict' | 'lost' | 'unapplied' }) {
  const writes: { method: string; input?: unknown; operationId?: string; version?: number }[] = [];
  const find = (id: string) => state.agents.find(agent => agent.id === id);
  return {
    writes,
    listAgents: async () => ({ data: state.agents.filter(agent => !agent.archived_at), has_more: false }),
    listSessions: async () => ({ data: [], has_more: false }),
    listEnvironments: async () => ({ data: [{ id: 'env_default', name: 'qoder-bot-env', config: { type: 'cloud' }, archived_at: null, created_at: '2026-01-01T00:00:00Z' }], has_more: false }),
    listModels: async () => ({ data: [{ id: 'auto', type: 'model', is_enabled: true, available_context_windows: [200000, 400000, 1000000] }], has_more: false }),
    getAgent: async (id: string) => {
      const agent = find(id);
      if (!agent) throw new AppError('BOT_NOT_FOUND');
      return structuredClone(agent);
    },
    createAgent: async (input: Record<string, unknown>, options: { operationId?: string } = {}) => {
      writes.push({ method: 'createAgent', input, operationId: options.operationId });
      const agent = { ...input, id: `agent_mobile_created_${writes.length}`, type: 'agent', version: 1, archived_at: null } as unknown as CloudAgent;
      if (agent.multiagent) {
        agent.multiagent = { type: 'coordinator', agents: agent.multiagent.agents.map(entry => ({ type: 'agent', id: entry.id, version: find(entry.id)?.version ?? 1 })) };
      }
      state.agents.push(agent);
      return structuredClone(agent);
    },
    updateAgentMultiagent: async (id: string, fields: { multiagent: CloudAgent['multiagent']; system: string }, version: number) => {
      writes.push({ method: 'updateAgentMultiagent', input: fields, version });
      const agent = find(id);
      if (!agent) throw new AppError('BOT_NOT_FOUND');
      if (state.updateError === 'conflict' || version !== agent.version) throw new AppError('BOT_UPDATE_CONFLICT');
      if (state.updateError === 'unapplied') throw new AppError('UPDATE_OUTCOME_UNKNOWN');
      agent.multiagent = { type: 'coordinator', agents: (fields.multiagent?.agents ?? []).map(entry => ({ type: 'agent', id: entry.id, version: find(entry.id)?.version ?? 1 })) };
      agent.system = fields.system;
      agent.version++;
      if (state.updateError === 'lost') throw new AppError('UPDATE_OUTCOME_UNKNOWN');
      return structuredClone(agent);
    },
    archiveAgent: async (id: string) => {
      const agent = find(id);
      if (!agent) throw new AppError('BOT_NOT_FOUND');
      agent.archived_at = '2026-12-13T00:00:00Z';
      return structuredClone(agent);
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

const connect = async (runtime: any) => (await runtime.execute('configure', { pat: 'mobile-pat' })).revision;

describe('mobile App-internal group chat fixture', () => {
  test('createGroupBot verifies members, sends the coordinator body once and projects kind/members', async () => {
    const state = { agents: [memberAgent(aliceId, 'alice'), memberAgent(bobId, 'bob')] };
    const client = cloudClient(state);
    const runtime = runtimeWith(client);
    const revision = await connect(runtime);
    const result = await runtime.execute('createGroupBot', { name: '移动群', avatar: { shape: 'moon', color: 'cyan' }, operationId, members: [aliceId, bobId] }, { revision });
    const bot = result.data.bot as Bot;
    expect(bot.kind).toBe('group');
    expect(bot.name).toBe('移动群');
    expect(bot.members).toEqual([
      { botId: aliceId, name: 'alice', avatar: { shape: 'star', color: 'blue' }, state: 'active' },
      { botId: bobId, name: 'bob', avatar: { shape: 'star', color: 'blue' }, state: 'active' },
    ]);
    const create = client.writes.find(write => write.method === 'createAgent');
    expect(create?.operationId).toBe(operationId);
    const input = create?.input as Record<string, any>;
    expect(input.multiagent).toEqual({ type: 'coordinator', agents: [{ type: 'agent', id: aliceId }, { type: 'agent', id: bobId }] });
    expect(input.tools).toEqual([{ type: 'agent_toolset_20260401' }]);
    expect(input.metadata).toEqual({ qoderbot_group_v1: 'enabled' });
    expect(input.system).toContain('send_to_agent');
    expect(input.system).toContain(aliceId);
    expect(client.writes.filter(write => write.method === 'createAgent')).toHaveLength(1);
    const listed = await runtime.execute('listBots', {}, { revision });
    const listedGroup = (listed.data.items as Bot[]).find(item => item.id === bot.id);
    expect(listedGroup?.kind).toBe('group');
    expect((listed.data.items as Bot[]).filter(item => item.id !== bot.id).every(item => item.kind === 'chat')).toBe(true);
    await runtime.shutdown();
  });

  test('duplicate, missing, archived and nested members are rejected before any cloud write', async () => {
    const group = groupAgent([aliceId, bobId]);
    const archived = memberAgent(carolId, 'carol');
    archived.archived_at = '2026-12-01T00:00:00Z';
    const state = { agents: [memberAgent(aliceId, 'alice'), memberAgent(bobId, 'bob'), archived, group] };
    const client = cloudClient(state);
    const runtime = runtimeWith(client);
    const revision = await connect(runtime);
    for (const members of [[aliceId, aliceId], ['agent_mobile_missing'], [carolId], [group.id], []]) {
      await expect(runtime.execute('createGroupBot', { name: '移动群', operationId, members }, { revision }))
        .rejects.toMatchObject({ code: 'GROUP_MEMBER_INVALID' });
    }
    await expect(runtime.execute('createGroupBot', { name: '移动群', operationId, members: [aliceId], system: 'override' }, { revision }))
      .rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(client.writes).toEqual([]);
    await runtime.shutdown();
  });

  test('getGroupMembers reads the authoritative roster including archived members', async () => {
    const archivedBob = memberAgent(bobId, 'bob');
    archivedBob.archived_at = '2026-12-13T00:00:00Z';
    const state = { agents: [memberAgent(aliceId, 'alice'), archivedBob, groupAgent([aliceId, bobId])] };
    const client = cloudClient(state);
    const runtime = runtimeWith(client);
    const revision = await connect(runtime);
    const result = await runtime.execute('getGroupMembers', { botId: 'agent_mobile_group' }, { revision });
    expect(result.data.members).toEqual([
      { botId: aliceId, name: 'alice', avatar: { shape: 'star', color: 'blue' }, archived: false },
      { botId: bobId, name: 'bob', avatar: { shape: 'star', color: 'blue' }, archived: true },
    ] satisfies GroupMember[]);
    await expect(runtime.execute('getGroupMembers', { botId: aliceId }, { revision }))
      .rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await runtime.shutdown();
  });

  test('updateGroupMembers replaces the roster with a partial OCC write and preserves other fields', async () => {
    const group = groupAgent([aliceId, bobId]);
    group.skills = [{ type: 'custom', skill_id: 'skill_seed' }];
    const state = { agents: [memberAgent(aliceId, 'alice'), memberAgent(bobId, 'bob'), memberAgent(carolId, 'carol'), group] };
    const client = cloudClient(state);
    const runtime = runtimeWith(client);
    const revision = await connect(runtime);
    const result = await runtime.execute('updateGroupMembers', { botId: group.id, members: [aliceId, carolId] }, { revision });
    expect((result.data.bot as Bot).members?.map(member => member.botId)).toEqual([aliceId, carolId]);
    const write = client.writes.find(entry => entry.method === 'updateAgentMultiagent');
    expect(Object.keys(write?.input as object).sort()).toEqual(['multiagent', 'system']);
    expect(write?.version).toBe(1);
    expect(group.version).toBe(2);
    expect(group.skills).toEqual([{ type: 'custom', skill_id: 'skill_seed' }]);
    expect(group.description).toBe('{"shape":"moon","color":"cyan","group":null}');
    expect(group.metadata).toEqual({ qoderbot_group_v1: 'enabled' });
    const writesBefore = client.writes.length;
    const noWrite = await runtime.execute('updateGroupMembers', { botId: group.id, members: [carolId, aliceId] }, { revision });
    expect(noWrite.data.bot.members).toHaveLength(2);
    expect(client.writes.length).toBe(writesBefore);
    const checked = await runtime.execute('checkGroupMembers', { botId: group.id, members: [aliceId, carolId] }, { revision });
    expect(checked.data).toMatchObject({ archived: false, confirmed: true });
    const wrongTarget = await runtime.execute('checkGroupMembers', { botId: group.id, members: [aliceId] }, { revision });
    expect(wrongTarget.data.confirmed).toBe(false);
    await runtime.shutdown();
  });

  test('conflict is explicit without retry; a lost response is confirmed by read-only reread; an unapplied write stays unknown', async () => {
    const group = groupAgent([aliceId, bobId]);
    const state: { agents: CloudAgent[]; updateError?: 'conflict' | 'lost' | 'unapplied' } =
      { agents: [memberAgent(aliceId, 'alice'), memberAgent(bobId, 'bob'), memberAgent(carolId, 'carol'), group] };
    const client = cloudClient(state);
    const runtime = runtimeWith(client);
    const revision = await connect(runtime);
    state.updateError = 'conflict';
    await expect(runtime.execute('updateGroupMembers', { botId: group.id, members: [aliceId, carolId] }, { revision }))
      .rejects.toMatchObject({ code: 'BOT_UPDATE_CONFLICT' });
    expect(client.writes.filter(entry => entry.method === 'updateAgentMultiagent')).toHaveLength(1);
    state.updateError = 'lost';
    const recovered = await runtime.execute('updateGroupMembers', { botId: group.id, members: [aliceId, carolId] }, { revision });
    expect((recovered.data.bot as Bot).members?.map(member => member.botId)).toEqual([aliceId, carolId]);
    state.updateError = 'unapplied';
    await expect(runtime.execute('updateGroupMembers', { botId: group.id, members: [bobId, carolId] }, { revision }))
      .rejects.toMatchObject({ code: 'UPDATE_OUTCOME_UNKNOWN', retryable: false });
    const unknownCheck = await runtime.execute('checkGroupMembers', { botId: group.id, members: [bobId, carolId] }, { revision });
    expect(unknownCheck.data.confirmed).toBe(false);
    await runtime.shutdown();
  });

  test('checkGroupMembers without a local observation never confirms and archiving the group keeps members untouched', async () => {
    const group = groupAgent([aliceId, bobId]);
    const state = { agents: [memberAgent(aliceId, 'alice'), memberAgent(bobId, 'bob'), group] };
    const client = cloudClient(state);
    const runtime = runtimeWith(client);
    const revision = await connect(runtime);
    const noObservation = await runtime.execute('checkGroupMembers', { botId: group.id, members: [aliceId, bobId] }, { revision });
    expect(noObservation.data).toMatchObject({ archived: false, confirmed: false });
    const archived = await runtime.execute('archiveBot', { botId: group.id }, { revision });
    expect(archived.data).toEqual({ botId: group.id, archived: true });
    expect(find(state, aliceId)?.archived_at).toBeNull();
    expect(find(state, bobId)?.archived_at).toBeNull();
    const afterArchive = await runtime.execute('checkGroupMembers', { botId: group.id, members: [aliceId, bobId] }, { revision });
    expect(afterArchive.data).toMatchObject({ archived: true, confirmed: false });
    await runtime.shutdown();
  });
});

function find(state: { agents: CloudAgent[] }, id: string) {
  return state.agents.find(agent => agent.id === id);
}