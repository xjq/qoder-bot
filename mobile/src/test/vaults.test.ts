jest.mock('expo-crypto', () => ({ randomUUID: () => '11111111-1111-4111-8111-111111111111' }));

import { BusinessOwner } from '../business/owner';
import type { AuthEntryPage, Bot, BotVaultsCheck, BotVaultsUpdate, ConfigState, VaultPage } from '../business/types';

const config = (revision: string): ConfigState => ({
  configured: true, revision, sync: { status: 'ok', lastSyncedAt: null },
});

const vaultBot: Bot = {
  id: 'agent_demo', name: '小星', avatar: { shape: 'star', color: 'blue' }, group: null, kind: 'chat',
  vaultIds: ['vault_1', 'vault_2'],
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

describe('mobile vault business operations (C028)', () => {
  test('listVaults reads the whitelisted cloud projection without a page token', async () => {
    const { owner, execute } = await connected();
    const result: VaultPage = {
      vaultItems: [{ id: 'vault_1', displayName: '团队凭据', createdAt: '2026-12-15T00:00:00Z', updatedAt: null }],
      nextPage: null,
    };
    execute.mockResolvedValueOnce({ data: result, revision: 'r1' });
    await expect(owner.listVaults()).resolves.toMatchObject({ data: result });
    expect(execute).toHaveBeenLastCalledWith('listVaults', {}, { revision: 'r1' });
  });

  test('listVaults forwards an opaque page token unchanged', async () => {
    const { owner, execute } = await connected();
    execute.mockResolvedValueOnce({ data: { vaultItems: [], nextPage: null }, revision: 'r1' });
    await owner.listVaults('offset:100');
    expect(execute).toHaveBeenLastCalledWith('listVaults', { page: 'offset:100' }, { revision: 'r1' });
  });

  test('listVaultAuthEntries reads sanitized credential metadata for one vault', async () => {
    const { owner, execute } = await connected();
    const result: AuthEntryPage = {
      authEntries: [{ id: 'cred_1', displayName: 'GitHub MCP', authKind: 'oauth', mcpServerUrl: 'https://mcp.example.com' }],
      nextPage: null,
    };
    execute.mockResolvedValueOnce({ data: result, revision: 'r1' });
    await expect(owner.listVaultAuthEntries('vault_1')).resolves.toMatchObject({ data: result });
    expect(execute).toHaveBeenLastCalledWith('listVaultAuthEntries', { vaultId: 'vault_1' }, { revision: 'r1' });
    execute.mockResolvedValueOnce({ data: { authEntries: [], nextPage: null }, revision: 'r1' });
    await owner.listVaultAuthEntries('vault_1', 'offset:100');
    expect(execute).toHaveBeenLastCalledWith('listVaultAuthEntries', { vaultId: 'vault_1', page: 'offset:100' }, { revision: 'r1' });
  });

  test('updateBotVaults submits the declarative full binding list and adopts the Bot projection', async () => {
    const { owner, execute } = await connected();
    const result: BotVaultsUpdate = { bot: vaultBot };
    execute.mockResolvedValueOnce({ data: result, revision: 'r1' });
    await expect(owner.updateBotVaults('agent_demo', ['vault_1', 'vault_2']))
      .resolves.toMatchObject({ data: { bot: { vaultIds: ['vault_1', 'vault_2'] } } });
    expect(execute).toHaveBeenLastCalledWith('updateBotVaults', { botId: 'agent_demo', vaultIds: ['vault_1', 'vault_2'] }, { revision: 'r1' });
  });

  test('updateBotVaults accepts the empty clearing list', async () => {
    const { owner, execute } = await connected();
    const unbound: Bot = { id: 'agent_demo', name: '小星', avatar: { shape: 'star', color: 'blue' }, group: null, kind: 'chat' };
    execute.mockResolvedValueOnce({ data: { bot: unbound }, revision: 'r1' });
    const result = await owner.updateBotVaults('agent_demo', []);
    expect(result.data.bot.vaultIds).toBeUndefined();
    expect(execute).toHaveBeenLastCalledWith('updateBotVaults', { botId: 'agent_demo', vaultIds: [] }, { revision: 'r1' });
  });

  test('checkBotVaults is read-only and surfaces the confirmed flag', async () => {
    const { owner, execute } = await connected();
    const result: BotVaultsCheck = { bot: vaultBot, archived: false, confirmed: true };
    execute.mockResolvedValueOnce({ data: result, revision: 'r1' });
    await expect(owner.checkBotVaults('agent_demo', ['vault_1', 'vault_2']))
      .resolves.toMatchObject({ data: { confirmed: true, archived: false } });
    expect(execute).toHaveBeenLastCalledWith('checkBotVaults', { botId: 'agent_demo', vaultIds: ['vault_1', 'vault_2'] }, { revision: 'r1' });
  });

  test('listBots keeps vaultIds optional: legacy unbound bots carry no key', async () => {
    const { owner, execute } = await connected();
    const legacy: Bot = { id: 'agent_legacy', name: '旧 Bot', avatar: { shape: 'star', color: 'blue' }, group: null, kind: 'chat' };
    execute.mockResolvedValueOnce({ data: { items: [legacy, vaultBot], nextPage: null, previews: {} }, revision: 'r1' });
    const page = await owner.listBots();
    expect(page.data.items[0].vaultIds).toBeUndefined();
    expect(page.data.items[1].vaultIds).toEqual(['vault_1', 'vault_2']);
  });
});