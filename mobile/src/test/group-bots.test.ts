jest.mock('expo-crypto', () => ({ randomUUID: () => '11111111-1111-4111-8111-111111111111' }));

import { BusinessOwner } from '../business/owner';
import type { Bot, ConfigState, CreateGroupBotResult, GroupMembersCheck, GroupMembersResult, GroupMembersUpdate } from '../business/types';

const config = (revision: string): ConfigState => ({
  configured: true, revision, sync: { status: 'ok', lastSyncedAt: null },
});

const groupBot: Bot = {
  id: 'agent_group', name: '研发群', avatar: { shape: 'star', color: 'blue' }, group: null, kind: 'group',
  members: [
    { botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, state: 'active' },
    { botId: 'agent_bob', name: null, avatar: null, state: 'archived' },
  ],
};

function setup() {
  const execute = jest.fn();
  const subscribe = jest.fn();
  const shutdown = jest.fn().mockResolvedValue(undefined);
  const owner = new BusinessOwner({ execute, subscribe, shutdown } as never);
  return { owner, execute };
}

async function connected() {
  const fixture = setup();
  fixture.execute.mockResolvedValueOnce({ data: config('r1'), revision: 'r1' });
  await fixture.owner.init();
  return fixture;
}

describe('mobile group chat business operations', () => {
  test('createGroupBot sends the validated roster input and adopts the group projection', async () => {
    const { owner, execute } = await connected();
    const result: CreateGroupBotResult = { bot: groupBot };
    execute.mockResolvedValueOnce({ data: result, revision: 'r1' });
    await expect(owner.createGroupBot('研发群', ['agent_alice', 'agent_bob'], '33333333-3333-4333-8333-333333333333'))
      .resolves.toMatchObject({ data: { bot: { kind: 'group', members: [{ botId: 'agent_alice', state: 'active' }, { botId: 'agent_bob', state: 'archived' }] } } });
    expect(execute).toHaveBeenLastCalledWith('createGroupBot', {
      name: '研发群', members: ['agent_alice', 'agent_bob'],
      operationId: '33333333-3333-4333-8333-333333333333',
    }, { revision: 'r1' });
    // Issue #136: the group has no avatar of its own, so nothing of the kind is submitted.
    const [method, input] = execute.mock.calls.at(-1);
    expect(method).toBe('createGroupBot');
    expect(input).not.toHaveProperty('avatar');
    expect(input).not.toHaveProperty('modelId');
  });

  test('getGroupMembers reads the authoritative roster including archived members', async () => {
    const { owner, execute } = await connected();
    const result: GroupMembersResult = { members: [
      { botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, archived: false },
      { botId: 'agent_bob', name: 'bob', avatar: { shape: 'star', color: 'blue' }, archived: true },
    ] };
    execute.mockResolvedValueOnce({ data: result, revision: 'r1' });
    await expect(owner.getGroupMembers('agent_group')).resolves.toMatchObject({ data: result });
    expect(execute).toHaveBeenLastCalledWith('getGroupMembers', { botId: 'agent_group' }, { revision: 'r1' });
  });

  test('updateGroupMembers submits the declarative full target set', async () => {
    const { owner, execute } = await connected();
    const result: GroupMembersUpdate = { bot: { ...groupBot, members: [{ botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, state: 'active' }] } };
    execute.mockResolvedValueOnce({ data: result, revision: 'r1' });
    await expect(owner.updateGroupMembers('agent_group', ['agent_alice'])).resolves.toMatchObject({ data: { bot: { kind: 'group' } } });
    expect(execute).toHaveBeenLastCalledWith('updateGroupMembers', { botId: 'agent_group', members: ['agent_alice'] }, { revision: 'r1' });
  });

  test('checkGroupMembers is read-only and surfaces the confirmed flag', async () => {
    const { owner, execute } = await connected();
    const result: GroupMembersCheck = { bot: groupBot, archived: false, confirmed: true };
    execute.mockResolvedValueOnce({ data: result, revision: 'r1' });
    await expect(owner.checkGroupMembers('agent_group', ['agent_alice', 'agent_bob'])).resolves.toMatchObject({ data: { confirmed: true, archived: false } });
    expect(execute).toHaveBeenLastCalledWith('checkGroupMembers', { botId: 'agent_group', members: ['agent_alice', 'agent_bob'] }, { revision: 'r1' });
  });

  test('single chat bots keep kind chat without members', async () => {
    const { owner, execute } = await connected();
    const chatBot: Bot = { id: 'agent_demo', name: '小星', avatar: { shape: 'star', color: 'blue' }, group: null, kind: 'chat' };
    execute.mockResolvedValueOnce({ data: { items: [chatBot], nextPage: null, previews: {} }, revision: 'r1' });
    const page = await owner.listBots();
    expect(page.data.items[0].kind).toBe('chat');
    expect(page.data.items[0].members).toBeUndefined();
  });
});