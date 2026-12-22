import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import type { BusinessOwner } from '../business/owner';
import type { Bot, Vault } from '../business/types';
import { HomeScreen } from '../screens/HomeScreen';
import { VaultBindingScreen } from '../screens/VaultBindingScreen';
import { ThemeContext, palette } from '../ui/tokens';

const avatar = { shape: 'star', color: 'blue' };
const vaultA: Vault = { id: 'vault_a', displayName: '团队凭据', createdAt: null, updatedAt: null };
const vaultB: Vault = { id: 'vault_b', displayName: '发布密钥', createdAt: null, updatedAt: null };
const vaultC: Vault = { id: 'vault_c', displayName: null, createdAt: null, updatedAt: null };
const chatBot: Bot = { id: 'agent_demo', name: '小星', avatar, group: null, kind: 'chat', vaultIds: ['vault_a'] };
const unboundBot: Bot = { id: 'agent_demo', name: '小星', avatar, group: null, kind: 'chat' };
const groupBot: Bot = { id: 'agent_group', name: '研发群', avatar, group: null, kind: 'group', members: [] };
const cache = { source: 'cloud' as const, syncedAt: null, stale: false };
const NOTICE = 'Vault 绑定仅对之后新建的会话生效，既有会话沿用旧配置。';

const wrap = (node: React.ReactNode) => (
  <SafeAreaInsetsContext.Provider value={{ top: 24, right: 0, bottom: 34, left: 0 }}>
    <ThemeContext.Provider value={{ dark: false, p: palette(false) }}>{node}</ThemeContext.Provider>
  </SafeAreaInsetsContext.Provider>
);

function fakeOwner() {
  const owner = {
    listBots: jest.fn().mockResolvedValue({ data: { items: [chatBot, groupBot], nextPage: null, cache, previews: {} }, revision: 'r1' }),
    ensureEnvironment: jest.fn().mockResolvedValue({ data: { environment: { id: 'env', name: 'env' } }, revision: 'r1' }),
    newOperationId: jest.fn(() => '22222222-2222-4222-8222-222222222222'),
    renameBot: jest.fn(), checkBotName: jest.fn(), moveBot: jest.fn(), checkBotGroup: jest.fn(),
    archiveBot: jest.fn(), getBot: jest.fn(), createBot: jest.fn(), createGroupBot: jest.fn(),
    loadCollapsedGroups: jest.fn().mockResolvedValue([]),
    saveCollapsedGroups: jest.fn().mockResolvedValue(undefined),
    listVaults: jest.fn().mockResolvedValue({ data: { vaultItems: [vaultA, vaultB, vaultC], nextPage: null }, revision: 'r1' }),
    listVaultAuthEntries: jest.fn().mockResolvedValue({ data: { authEntries: [
      { id: 'cred_1', displayName: 'GitHub MCP', authKind: 'oauth', mcpServerUrl: null },
    ], nextPage: null }, revision: 'r1' }),
    updateBotVaults: jest.fn(),
    checkBotVaults: jest.fn(),
    findSession: jest.fn(), startSession: jest.fn(), subscribeSession: jest.fn(),
  };
  return owner as unknown as BusinessOwner & typeof owner;
}

const renderVault = (owner: BusinessOwner, bot: Bot = chatBot, onUpdated = jest.fn(), onClose = jest.fn()) => {
  render(wrap(<VaultBindingScreen owner={owner} bot={bot} revision="r1" onClose={onClose} onUpdated={onUpdated} />));
  return { onUpdated, onClose };
};

describe('VaultBindingScreen Vault 绑定管理 (C184)', () => {
  test('常显新会话生效提示；未变更时保存禁用；已绑定行来自 Bot 投影', async () => {
    const owner = fakeOwner();
    renderVault(owner);
    await screen.findByLabelText('解绑 团队凭据');
    expect(screen.getByText(NOTICE)).toBeTruthy();
    expect(screen.getByLabelText('绑定 发布密钥')).toBeTruthy();
    expect(screen.getByLabelText('绑定 vault_c')).toBeTruthy();
    expect(screen.getByLabelText('保存 Vault 绑定').props.accessibilityState).toMatchObject({ disabled: true });
    expect(owner.listVaults).toHaveBeenCalledWith(undefined);
  });

  test('勾选绑定后显式保存提交声明式全量列表并采纳云端投影', async () => {
    const owner = fakeOwner();
    const updated: Bot = { ...chatBot, vaultIds: ['vault_a', 'vault_b'] };
    owner.updateBotVaults.mockResolvedValueOnce({ data: { bot: updated }, revision: 'r1' });
    const { onUpdated } = renderVault(owner);
    await screen.findByLabelText('绑定 发布密钥');
    fireEvent.press(screen.getByLabelText('绑定 发布密钥'));
    fireEvent.press(screen.getByLabelText('保存 Vault 绑定'));
    await waitFor(() => expect(owner.updateBotVaults).toHaveBeenCalledWith('agent_demo', ['vault_a', 'vault_b']));
    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith(updated));
    await screen.findByText('Vault 绑定已更新');
    expect(screen.getByLabelText('保存 Vault 绑定').props.accessibilityState).toMatchObject({ disabled: true });
  });

  test('解绑全部后保存空清空列表', async () => {
    const owner = fakeOwner();
    owner.updateBotVaults.mockResolvedValueOnce({ data: { bot: unboundBot }, revision: 'r1' });
    renderVault(owner);
    await screen.findByLabelText('解绑 团队凭据');
    fireEvent.press(screen.getByLabelText('解绑 团队凭据'));
    fireEvent.press(screen.getByLabelText('保存 Vault 绑定'));
    await waitFor(() => expect(owner.updateBotVaults).toHaveBeenCalledWith('agent_demo', []));
    await screen.findByText('Vault 绑定已更新');
    await screen.findByText('尚未绑定任何 Vault');
  });

  test('OCC 冲突保留勾选草稿、明确报错且不自动重试', async () => {
    const owner = fakeOwner();
    owner.updateBotVaults.mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'BOT_UPDATE_CONFLICT' }));
    renderVault(owner);
    await screen.findByLabelText('绑定 发布密钥');
    fireEvent.press(screen.getByLabelText('绑定 发布密钥'));
    fireEvent.press(screen.getByLabelText('保存 Vault 绑定'));
    await screen.findByText('Bot 已被其他客户端更新，请核对 Bot 信息');
    expect(owner.updateBotVaults).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('取消绑定 发布密钥')).toBeTruthy();
    expect(screen.getByLabelText('保存 Vault 绑定').props.accessibilityState).toMatchObject({ disabled: false });
  });

  test('结果未知进入只读核对：禁用勾选与保存，确认后采纳云端列表且不重发更新', async () => {
    const owner = fakeOwner();
    owner.updateBotVaults.mockRejectedValueOnce(Object.assign(new Error('unknown'), { code: 'UPDATE_OUTCOME_UNKNOWN' }));
    const updated: Bot = { ...chatBot, vaultIds: ['vault_a', 'vault_b'] };
    owner.checkBotVaults.mockResolvedValueOnce({ data: { bot: updated, archived: false, confirmed: true }, revision: 'r1' });
    const { onUpdated } = renderVault(owner);
    await screen.findByLabelText('绑定 发布密钥');
    fireEvent.press(screen.getByLabelText('绑定 发布密钥'));
    fireEvent.press(screen.getByLabelText('保存 Vault 绑定'));
    await screen.findByLabelText('核对 Vault 绑定');
    expect(screen.getByLabelText('保存 Vault 绑定').props.accessibilityState).toMatchObject({ disabled: true });
    fireEvent.press(screen.getByLabelText('取消绑定 发布密钥'));
    fireEvent.press(screen.getByLabelText('核对 Vault 绑定'));
    await waitFor(() => expect(owner.checkBotVaults).toHaveBeenCalledWith('agent_demo', ['vault_a', 'vault_b']));
    await screen.findByText('Vault 绑定更新已确认');
    expect(owner.updateBotVaults).toHaveBeenCalledTimes(1);
    expect(onUpdated).toHaveBeenCalledWith(updated);
    expect(screen.queryByLabelText('核对 Vault 绑定')).toBeNull();
    expect(screen.getByLabelText('解绑 发布密钥')).toBeTruthy();
  });

  test('核对未确认提示稍后再核对；Bot 已归档时关闭页面', async () => {
    const owner = fakeOwner();
    owner.updateBotVaults.mockRejectedValueOnce(Object.assign(new Error('unknown'), { code: 'UPDATE_OUTCOME_UNKNOWN' }));
    owner.checkBotVaults
      .mockResolvedValueOnce({ data: { bot: chatBot, archived: false, confirmed: false }, revision: 'r1' })
      .mockResolvedValueOnce({ data: { bot: chatBot, archived: true, confirmed: false }, revision: 'r1' });
    const { onClose } = renderVault(owner);
    await screen.findByLabelText('绑定 发布密钥');
    fireEvent.press(screen.getByLabelText('绑定 发布密钥'));
    fireEvent.press(screen.getByLabelText('保存 Vault 绑定'));
    await screen.findByLabelText('核对 Vault 绑定');
    fireEvent.press(screen.getByLabelText('核对 Vault 绑定'));
    await screen.findByText('尚未确认目标绑定，请稍后再次核对；不会自动重发更新');
    expect(owner.updateBotVaults).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getByLabelText('核对 Vault 绑定'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  test('分页追加合并去重；分页未完成不把未加载的已绑定 ID 断言为失效', async () => {
    const owner = fakeOwner();
    const partialBot: Bot = { ...chatBot, vaultIds: ['vault_a', 'vault_z'] };
    owner.listVaults
      .mockResolvedValueOnce({ data: { vaultItems: [vaultA], nextPage: 'p2' }, revision: 'r1' })
      .mockResolvedValueOnce({ data: { vaultItems: [vaultA, vaultB], nextPage: null }, revision: 'r1' });
    renderVault(owner, partialBot);
    await screen.findByLabelText('解绑 vault_z');
    expect(screen.queryByText('已失效')).toBeNull();
    fireEvent.press(screen.getByLabelText('加载更多 Vault'));
    await waitFor(() => expect(owner.listVaults).toHaveBeenCalledWith('p2'));
    await screen.findByLabelText('绑定 发布密钥');
    expect(screen.getAllByText('团队凭据')).toHaveLength(1);
    expect(screen.getByText('已失效')).toBeTruthy();
  });

  test('PAT 下无 Vault 时展示空态引导，不提供创建入口', async () => {
    const owner = fakeOwner();
    owner.listVaults.mockResolvedValue({ data: { vaultItems: [], nextPage: null }, revision: 'r1' });
    renderVault(owner, unboundBot);
    await screen.findByText('当前 PAT 下暂无 Vault，请先在 QCA 平台配置');
    expect(screen.getByText('尚未绑定任何 Vault')).toBeTruthy();
    expect(screen.queryByLabelText(/创建/)).toBeNull();
  });

  test('初始加载未完成不把已绑定 Vault 断言为失效、不显空态引导 (D1)', async () => {
    const owner = fakeOwner();
    let resolveList!: (value: { data: { vaultItems: Vault[]; nextPage: string | null }; revision: string }) => void;
    owner.listVaults.mockImplementationOnce(() => new Promise(resolve => { resolveList = resolve; }));
    renderVault(owner);
    await screen.findByText('正在读取 Vault…');
    expect(screen.getByLabelText('解绑 vault_a')).toBeTruthy();
    expect(screen.queryByText('已失效')).toBeNull();
    expect(screen.queryByText('当前 PAT 下暂无 Vault，请先在 QCA 平台配置')).toBeNull();
    resolveList({ data: { vaultItems: [vaultA], nextPage: null }, revision: 'r1' });
    await screen.findByLabelText('解绑 团队凭据');
    expect(screen.queryByText('已失效')).toBeNull();
  });

  test('列表加载失败不误标已失效、不误显空态引导，保留已绑定行与错误提示 (D1)', async () => {
    const owner = fakeOwner();
    owner.listVaults.mockRejectedValueOnce(Object.assign(new Error('timeout'), { code: 'CLOUD_TIMEOUT' }));
    renderVault(owner);
    await screen.findByText('云端请求超时');
    expect(screen.getByLabelText('解绑 vault_a')).toBeTruthy();
    expect(screen.queryByText('已失效')).toBeNull();
    expect(screen.queryByText('当前 PAT 下暂无 Vault，请先在 QCA 平台配置')).toBeNull();
    expect(screen.getByLabelText('保存 Vault 绑定').props.accessibilityState).toMatchObject({ disabled: true });
  });

  test('失效已绑定 Vault：标记已失效、含失效项保存被阻、可解绑保存、不能重新绑定', async () => {
    const owner = fakeOwner();
    const staleBot: Bot = { ...chatBot, vaultIds: ['vault_gone'] };
    owner.updateBotVaults.mockResolvedValueOnce({ data: { bot: { ...chatBot, vaultIds: ['vault_b'] } }, revision: 'r1' });
    renderVault(owner, staleBot);
    await screen.findByText('已失效');
    fireEvent.press(screen.getByLabelText('绑定 发布密钥'));
    fireEvent.press(screen.getByLabelText('保存 Vault 绑定'));
    await screen.findByText('已失效 Vault 须先移除后再保存');
    expect(owner.updateBotVaults).not.toHaveBeenCalled();
    fireEvent.press(screen.getByLabelText('解绑 vault_gone'));
    fireEvent.press(screen.getByLabelText('保留绑定 vault_gone'));
    await screen.findByText('已失效 Vault 不能重新绑定，请先移除');
    fireEvent.press(screen.getByLabelText('保存 Vault 绑定'));
    await waitFor(() => expect(owner.updateBotVaults).toHaveBeenCalledWith('agent_demo', ['vault_b']));
  });

  test('超过 20 个上限时提示且保存禁用', async () => {
    const owner = fakeOwner();
    const many: Vault[] = Array.from({ length: 21 }, (_, index) => ({
      id: `vault_${index}`, displayName: `V${index}`, createdAt: null, updatedAt: null,
    }));
    owner.listVaults.mockResolvedValue({ data: { vaultItems: many, nextPage: null }, revision: 'r1' });
    renderVault(owner, unboundBot);
    await screen.findByLabelText('绑定 V0');
    for (let index = 0; index < 21; index++) fireEvent.press(screen.getByLabelText(`绑定 V${index}`));
    expect(screen.getByText('最多绑定 20 个 Vault')).toBeTruthy();
    expect(screen.getByLabelText('保存 Vault 绑定').props.accessibilityState).toMatchObject({ disabled: true });
    expect(owner.updateBotVaults).not.toHaveBeenCalled();
  });

  test('凭据摘要按需展开加载、收起后重开不重复请求', async () => {
    const owner = fakeOwner();
    renderVault(owner);
    await screen.findByLabelText('解绑 团队凭据');
    expect(owner.listVaultAuthEntries).not.toHaveBeenCalled();
    fireEvent.press(screen.getByLabelText('凭据摘要 团队凭据'));
    await waitFor(() => expect(owner.listVaultAuthEntries).toHaveBeenCalledWith('vault_a'));
    await screen.findByText('GitHub MCP · oauth');
    fireEvent.press(screen.getByLabelText('凭据摘要 团队凭据'));
    expect(screen.queryByText('GitHub MCP · oauth')).toBeNull();
    fireEvent.press(screen.getByLabelText('凭据摘要 团队凭据'));
    await screen.findByText('GitHub MCP · oauth');
    expect(owner.listVaultAuthEntries).toHaveBeenCalledTimes(1);
  });

  test('cacheWarning 时提示本地缓存写入失败', async () => {
    const owner = fakeOwner();
    owner.updateBotVaults.mockResolvedValueOnce({ data: { bot: { ...chatBot, vaultIds: ['vault_a', 'vault_b'] } }, revision: 'r1', cacheWarning: true });
    renderVault(owner);
    await screen.findByLabelText('绑定 发布密钥');
    fireEvent.press(screen.getByLabelText('绑定 发布密钥'));
    fireEvent.press(screen.getByLabelText('保存 Vault 绑定'));
    await screen.findByText('Vault 绑定已更新，本地缓存写入失败，请刷新同步');
  });
});

describe('HomeScreen Vault 管理入口 (C184)', () => {
  const renderHome = (owner: BusinessOwner, onOpenChat = jest.fn(), revision = 'r1') => render(wrap(
    <HomeScreen owner={owner} revision={revision} onOpenChat={onOpenChat} onOpenConfig={jest.fn()} />));

  test('普通 Bot 菜单含管理 Vaults，群聊 Bot 无该入口', async () => {
    const owner = fakeOwner();
    renderHome(owner);
    await screen.findByText('小星');
    fireEvent.press(screen.getByLabelText('管理 小星'));
    fireEvent.press(screen.getByLabelText('管理 Vaults'));
    await screen.findByText(NOTICE);
    fireEvent.press(screen.getByLabelText('关闭 Vault 管理'));
    await screen.findByText('研发群');
    fireEvent.press(screen.getByLabelText('管理 研发群'));
    expect(screen.queryByLabelText('管理 Vaults')).toBeNull();
  });

  test('保存绑定后返回列表：Bot 行保持、零会话调用、不打开聊天', async () => {
    const owner = fakeOwner();
    const updated: Bot = { ...chatBot, vaultIds: ['vault_a', 'vault_b'] };
    owner.updateBotVaults.mockResolvedValueOnce({ data: { bot: updated }, revision: 'r1' });
    const onOpenChat = jest.fn();
    renderHome(owner, onOpenChat);
    await screen.findByText('小星');
    fireEvent.press(screen.getByLabelText('管理 小星'));
    fireEvent.press(screen.getByLabelText('管理 Vaults'));
    await screen.findByLabelText('绑定 发布密钥');
    fireEvent.press(screen.getByLabelText('绑定 发布密钥'));
    fireEvent.press(screen.getByLabelText('保存 Vault 绑定'));
    await screen.findByText('Vault 绑定已更新');
    fireEvent.press(screen.getByLabelText('关闭 Vault 管理'));
    await screen.findByText('小星');
    expect(onOpenChat).not.toHaveBeenCalled();
    expect(owner.findSession).not.toHaveBeenCalled();
    expect(owner.startSession).not.toHaveBeenCalled();
    expect(owner.subscribeSession).not.toHaveBeenCalled();
  });

  test('revision 变化重置 Vault 管理页回到列表', async () => {
    const owner = fakeOwner();
    const { rerender } = renderHome(owner);
    await screen.findByText('小星');
    fireEvent.press(screen.getByLabelText('管理 小星'));
    fireEvent.press(screen.getByLabelText('管理 Vaults'));
    await screen.findByText(NOTICE);
    rerender(wrap(<HomeScreen owner={owner} revision="r2" onOpenChat={jest.fn()} onOpenConfig={jest.fn()} />));
    await waitFor(() => expect(screen.queryByText(NOTICE)).toBeNull());
    await screen.findByText('小星');
  });
});
