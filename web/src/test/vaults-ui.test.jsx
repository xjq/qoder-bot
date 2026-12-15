import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { http, HttpResponse, delay } from 'msw';
import App from '../App.jsx';
import { apiRequest } from '../api.js';
import { resetMockState, setScenario } from '../mocks/handlers.js';
import { server } from './mock-server.js';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => { resetMockState(); vi.stubEnv('MODE', 'mock'); });
afterEach(() => { server.resetHandlers(); resetMockState(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });
afterAll(() => server.close());

const starId = 'agent_mock_a_star';
const starName = '星星助手 A';
const bunnyName = '灵感兔 A';
const teamVault = 'vault_mock_a_team';
const personalVault = 'vault_mock_a_personal';
const hostileVault = 'vault_mock_a_hostile';
const teamLabel = '选择 Vault 团队凭据 A';
const personalLabel = '选择 Vault 个人凭据 A';

async function connect(user) {
  render(<App />);
  await user.type(await screen.findByLabelText('Qoder PAT'), 'demo-pat-a');
  await user.click(screen.getByRole('button', { name: '连接' }));
  await screen.findAllByRole('button', { name: /打开 Bot/ });
}
// Pre-configured identity so direct binding writes land before the Bot list projection loads.
async function configureAndBind(vaultIds, scenario = 'normal') {
  resetMockState(scenario);
  const { revision } = await apiRequest('/api/config', { method: 'POST', body: { pat: 'demo-pat-a' } });
  await apiRequest(`/api/bots/${starId}/vaults`, { method: 'POST', revision, body: { vaultIds } });
  render(<App />);
  await screen.findAllByRole('button', { name: /打开 Bot/ });
}
async function openVaults(user, botName = starName) {
  await user.click(screen.getByRole('button', { name: `Bot ${botName} 操作` }));
  await user.click(screen.getByRole('menuitem', { name: '管理 Vaults…' }));
  return screen.findByRole('dialog', { name: '管理 Vaults' });
}
const vaultRow = (dialog, label) => within(dialog).getByLabelText(label).closest('.qb-vault-item');
const postPaths = () => {
  const paths = [];
  const observe = ({ request }) => { if (request.method === 'POST') paths.push(new URL(request.url).pathname); };
  server.events.on('request:start', observe);
  return { paths, stop: () => server.events.removeListener('request:start', observe) };
};

describe('C181 入口、列表与保存', () => {
  it('侧栏三点菜单提供管理 Vaults 入口，加载白名单列表与生效边界提示', async () => {
    const user = userEvent.setup();
    await connect(user);
    const dialog = await openVaults(user);
    await within(dialog).findByLabelText(teamLabel);
    expect(within(dialog).getByLabelText(teamLabel)).not.toBeChecked();
    expect(within(dialog).getByLabelText(personalLabel)).not.toBeChecked();
    expect(within(dialog).getByText(/仅对之后新建的会话生效/)).toBeInTheDocument();
    expect(within(dialog).getByText(/当前会话沿用创建时快照/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '保存绑定' })).toBeDisabled();
    expect(within(dialog).queryByRole('button', { name: '加载更多 Vaults' })).toBeNull();
    expect(within(dialog).getByText(teamVault)).toBeInTheDocument();
  });

  it('勾选保存提交声明式全量集合，当前会话草稿与历史零重建，空数组清空', async () => {
    const user = userEvent.setup();
    await connect(user);
    await user.click(screen.getByRole('button', { name: `打开 Bot ${starName}` }));
    const input = await screen.findByRole('textbox', { name: '消息' });
    await waitFor(() => expect(input).not.toBeDisabled());
    await screen.findByText('从一个小目标开始。');
    await user.type(input, '草稿保留');
    const dialog = await openVaults(user);
    await within(dialog).findByLabelText(teamLabel);
    await user.click(within(dialog).getByLabelText(teamLabel));
    expect(within(dialog).getByRole('button', { name: '保存绑定' })).not.toBeDisabled();
    const { paths, stop } = postPaths();
    try {
      await user.click(within(dialog).getByRole('button', { name: '保存绑定' }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: '管理 Vaults' })).toBeNull());
      expect(paths.filter(path => path.endsWith('/vaults'))).toHaveLength(1);
    } finally { stop(); }
    expect(screen.getByRole('textbox', { name: '消息' })).toHaveValue('草稿保留');
    expect(screen.getByText('从一个小目标开始。')).toBeInTheDocument();
    const reopened = await openVaults(user);
    expect(await within(reopened).findByLabelText(teamLabel)).toBeChecked();
    await user.click(within(reopened).getByLabelText(teamLabel));
    await user.click(within(reopened).getByRole('button', { name: '保存绑定' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '管理 Vaults' })).toBeNull());
    const cleared = await openVaults(user);
    expect(await within(cleared).findByLabelText(teamLabel)).not.toBeChecked();
    expect(screen.getByRole('textbox', { name: '消息' })).toHaveValue('草稿保留');
  });

  it('群聊 Bot 同样提供 Vault 入口（Agent 级能力与群聊正交）', async () => {
    resetMockState('group-chat');
    const user = userEvent.setup();
    await connect(user);
    const dialog = await openVaults(user, '研发群 A');
    await within(dialog).findByLabelText(teamLabel);
    expect(within(dialog).getByText(/「研发群 A」/)).toBeInTheDocument();
  });

  it('保存在途防重复提交：按钮禁用且只发一次写请求', async () => {
    server.use(http.post(/\/api\/bots\/[^/]+\/vaults$/, async () => {
      await delay(250);
      return HttpResponse.json({ bot: { id: starId, name: starName, avatar: { shape: 'star', color: 'blue' }, group: null, kind: 'chat', vaultIds: [teamVault] } });
    }));
    const user = userEvent.setup();
    await connect(user);
    const dialog = await openVaults(user);
    await within(dialog).findByLabelText(teamLabel);
    await user.click(within(dialog).getByLabelText(teamLabel));
    const { paths, stop } = postPaths();
    try {
      await user.click(within(dialog).getByRole('button', { name: '保存绑定' }));
      expect(within(dialog).getByRole('button', { name: '正在保存' })).toBeDisabled();
      await user.click(within(dialog).getByRole('button', { name: '正在保存' }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: '管理 Vaults' })).toBeNull());
      expect(paths.filter(path => path.endsWith('/vaults'))).toHaveLength(1);
    } finally { stop(); }
  });
});

describe('C181 冲突与未知纪律', () => {
  it('OCC 冲突保留勾选草稿零自动重试，显式重读云端绑定才丢弃草稿', async () => {
    const user = userEvent.setup();
    await connect(user);
    const dialog = await openVaults(user);
    await within(dialog).findByLabelText(teamLabel);
    await user.click(within(dialog).getByLabelText(teamLabel));
    setScenario('vault-conflict');
    const { paths, stop } = postPaths();
    try {
      await user.click(within(dialog).getByRole('button', { name: '保存绑定' }));
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('Bot 已被其他客户端更新');
      expect(within(dialog).getByLabelText(teamLabel)).toBeChecked();
      expect(within(dialog).queryByRole('button', { name: '核对 Vaults' })).toBeNull();
      expect(paths.filter(path => path.endsWith('/vaults'))).toHaveLength(1);
      setScenario('normal');
      await user.click(within(dialog).getByRole('button', { name: '重新读取云端绑定（丢弃草稿）' }));
      await waitFor(() => expect(within(dialog).getByLabelText(teamLabel)).not.toBeChecked());
      expect(within(dialog).getByRole('button', { name: '保存绑定' })).toBeDisabled();
      expect(paths.filter(path => path.endsWith('/vaults'))).toHaveLength(1);
    } finally { stop(); }
  });

  it('结果未知仅一次只读核对，确认后关闭弹窗且零写重放', async () => {
    const user = userEvent.setup();
    await connect(user);
    const dialog = await openVaults(user);
    await within(dialog).findByLabelText(teamLabel);
    setScenario('vault-unknown');
    await user.click(within(dialog).getByLabelText(teamLabel));
    await user.click(within(dialog).getByRole('button', { name: '保存绑定' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Vault 绑定更新结果待确认');
    const check = within(dialog).getByRole('button', { name: '核对 Vaults' });
    setScenario('normal');
    const { paths, stop } = postPaths();
    try {
      await user.click(check);
      await waitFor(() => expect(screen.queryByRole('dialog', { name: '管理 Vaults' })).toBeNull());
      expect(paths.filter(path => path.endsWith('/vaults/check'))).toHaveLength(1);
      expect(paths.filter(path => path.endsWith('/vaults'))).toHaveLength(0);
    } finally { stop(); }
    const reopened = await openVaults(user);
    expect(await within(reopened).findByLabelText(teamLabel)).toBeChecked();
  });

  it('核对未确认时保持 unknown 态并可再次核对，不自动重发绑定', async () => {
    server.use(http.post(/\/api\/bots\/[^/]+\/vaults\/check$/, () => HttpResponse.json({ bot: { id: starId }, archived: false, confirmed: false })));
    const user = userEvent.setup();
    await connect(user);
    const dialog = await openVaults(user);
    await within(dialog).findByLabelText(teamLabel);
    setScenario('vault-unknown');
    await user.click(within(dialog).getByLabelText(teamLabel));
    await user.click(within(dialog).getByRole('button', { name: '保存绑定' }));
    await within(dialog).findByRole('alert');
    setScenario('normal');
    await user.click(within(dialog).getByRole('button', { name: '核对 Vaults' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('尚未确认目标 Vault 绑定');
    expect(screen.getByRole('dialog', { name: '管理 Vaults' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '核对 Vaults' })).not.toBeDisabled();
  });

  it('核对发现 Bot 已归档时走既有归档分支移除列表项', async () => {
    server.use(http.post(/\/api\/bots\/[^/]+\/vaults\/check$/, () => HttpResponse.json({ bot: { id: starId }, archived: true, confirmed: false })));
    const user = userEvent.setup();
    await connect(user);
    const dialog = await openVaults(user);
    await within(dialog).findByLabelText(teamLabel);
    setScenario('vault-unknown');
    await user.click(within(dialog).getByLabelText(teamLabel));
    await user.click(within(dialog).getByRole('button', { name: '保存绑定' }));
    await within(dialog).findByRole('alert');
    await user.click(within(dialog).getByRole('button', { name: '核对 Vaults' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '管理 Vaults' })).toBeNull());
    expect(screen.queryByRole('button', { name: `打开 Bot ${starName}` })).toBeNull();
  });

  it('在途未知时菜单显示核对 Vaults 并互斥其它元数据操作', async () => {
    const user = userEvent.setup();
    await connect(user);
    const dialog = await openVaults(user);
    await within(dialog).findByLabelText(teamLabel);
    setScenario('vault-unknown');
    await user.click(within(dialog).getByLabelText(teamLabel));
    await user.click(within(dialog).getByRole('button', { name: '保存绑定' }));
    await within(dialog).findByRole('alert');
    await user.click(within(dialog).getByRole('button', { name: '取消' }));
    await user.click(screen.getByRole('button', { name: `Bot ${starName} 操作` }));
    expect(screen.getByRole('menuitem', { name: '核对 Vaults…' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: '重命名' })).toBeDisabled();
    expect(screen.getByRole('menuitem', { name: '移至…' })).toBeDisabled();
    expect(screen.getByRole('menuitem', { name: '删除 Bot' })).toBeDisabled();
    await user.click(screen.getByRole('menuitem', { name: '核对 Vaults…' }));
    const reopened = await screen.findByRole('dialog', { name: '管理 Vaults' });
    expect(within(reopened).getByRole('button', { name: '核对 Vaults' })).toBeInTheDocument();
  });
});

describe('C181 分页、失效 ID 与空态', () => {
  it('多页发现契约：不透明令牌透传、完整覆盖、非法令牌拒绝与摘要分页', async () => {
    resetMockState('vault-multipage');
    const { revision } = await apiRequest('/api/config', { method: 'POST', body: { pat: 'demo-pat-a' } });
    const ids = [];
    let token = null;
    let pages = 0;
    do {
      const page = await apiRequest(token === null ? '/api/vaults' : `/api/vaults?page=${encodeURIComponent(token)}`, { revision });
      pages++;
      for (const item of page.vaultItems) {
        expect(Object.keys(item).sort()).toEqual(['createdAt', 'displayName', 'id', 'updatedAt']);
        ids.push(item.id);
      }
      token = page.nextPage;
    } while (token !== null);
    expect(pages).toBe(3);
    expect(new Set(ids)).toEqual(new Set([teamVault, personalVault, hostileVault]));
    await expect(apiRequest('/api/vaults?page=bogus-token', { revision })).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
    const first = await apiRequest(`/api/vaults/${hostileVault}/entries`, { revision });
    expect(first.authEntries).toHaveLength(2);
    expect(typeof first.nextPage).toBe('string');
    const second = await apiRequest(`/api/vaults/${hostileVault}/entries?page=${encodeURIComponent(first.nextPage)}`, { revision });
    expect(second.authEntries).toHaveLength(1);
    expect(second.nextPage).toBeNull();
  });

  it('部分加载不断言已移除，完整加载后标记未知/已移除且保存保全量集合', async () => {
    const user = userEvent.setup();
    await configureAndBind(['vault_removed_x', teamVault], 'vault-multipage');
    const dialog = await openVaults(user);
    await within(dialog).findByLabelText('保留绑定 vault_removed_x');
    expect(within(dialog).getByLabelText('保留绑定 vault_removed_x')).toBeChecked();
    expect(within(dialog).getByLabelText(`保留绑定 ${teamVault}`)).toBeChecked();
    expect(within(dialog).getAllByText('未在已加载页中找到')).toHaveLength(2);
    expect(within(dialog).queryByText('未知/已移除')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: '加载更多 Vaults' }));
    await within(dialog).findByLabelText(personalLabel);
    await user.click(within(dialog).getByRole('button', { name: '加载更多 Vaults' }));
    await within(dialog).findByLabelText(teamLabel);
    expect(within(dialog).queryByRole('button', { name: '加载更多 Vaults' })).toBeNull();
    expect(within(dialog).getByText('未知/已移除')).toBeInTheDocument();
    expect(within(dialog).queryByText('未在已加载页中找到')).toBeNull();
    await user.click(within(dialog).getByLabelText(personalLabel));
    const bodies = [];
    const observe = async ({ request }) => {
      if (request.method === 'POST' && new URL(request.url).pathname.endsWith('/vaults')) bodies.push(await request.clone().json());
    };
    server.events.on('request:start', observe);
    try {
      await user.click(within(dialog).getByRole('button', { name: '保存绑定' }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: '管理 Vaults' })).toBeNull());
      await waitFor(() => expect(bodies).toHaveLength(1));
      expect(new Set(bodies[0].vaultIds)).toEqual(new Set(['vault_removed_x', teamVault, personalVault]));
    } finally { server.events.removeListener('request:start', observe); }
  });

  it('空态提示先在 QCA 平台配置，仍允许解绑失效 ID 提交空数组', async () => {
    const user = userEvent.setup();
    await configureAndBind(['vault_removed_x']);
    server.use(http.get(/\/api\/vaults$/, () => HttpResponse.json({ vaultItems: [], nextPage: null })));
    const dialog = await openVaults(user);
    await within(dialog).findByText('QCA 平台暂无可用 Vault，请先在 QCA 平台配置。');
    expect(within(dialog).getByText('未知/已移除')).toBeInTheDocument();
    await user.click(within(dialog).getByLabelText('保留绑定 vault_removed_x'));
    const bodies = [];
    const observe = async ({ request }) => {
      if (request.method === 'POST' && new URL(request.url).pathname.endsWith('/vaults')) bodies.push(await request.clone().json());
    };
    server.events.on('request:start', observe);
    try {
      await user.click(within(dialog).getByRole('button', { name: '保存绑定' }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: '管理 Vaults' })).toBeNull());
      await waitFor(() => expect(bodies).toHaveLength(1));
      expect(bodies[0].vaultIds).toEqual([]);
    } finally { server.events.removeListener('request:start', observe); }
    const reopened = await openVaults(user);
    await within(reopened).findByText('QCA 平台暂无可用 Vault，请先在 QCA 平台配置。');
    expect(within(reopened).queryByLabelText('保留绑定 vault_removed_x')).toBeNull();
  });

  it('列表加载失败保留勾选草稿，重新加载只重试只读发现', async () => {
    const user = userEvent.setup();
    await configureAndBind([teamVault]);
    server.use(http.get(/\/api\/vaults$/, () => HttpResponse.json({ error: { code: 'CLOUD_ERROR', message: '服务暂时不可用', retryable: true } }, { status: 502 }), { once: true }));
    const dialog = await openVaults(user);
    await within(dialog).findByRole('alert');
    expect(within(dialog).getByLabelText(`保留绑定 ${teamVault}`)).toBeChecked();
    await user.click(within(dialog).getByRole('button', { name: '重新加载' }));
    expect(await within(dialog).findByLabelText(teamLabel)).toBeChecked();
  });
});

describe('C181 凭据摘要与安全渲染', () => {
  it('摘要按行懒加载：折叠不请求，展开才读，重开不重复请求', async () => {
    const user = userEvent.setup();
    await connect(user);
    const gets = [];
    const observe = ({ request }) => { if (request.method === 'GET') gets.push(new URL(request.url).pathname); };
    server.events.on('request:start', observe);
    try {
      const dialog = await openVaults(user);
      await within(dialog).findByLabelText(teamLabel);
      expect(gets.filter(path => path.includes('/entries'))).toHaveLength(0);
      const row = vaultRow(dialog, teamLabel);
      await user.click(within(row).getByRole('button', { name: '凭据摘要' }));
      await within(row).findByText('共 1 条凭据（仅元数据，不含任何秘密正文）');
      expect(within(row).getByText('GitHub MCP')).toBeInTheDocument();
      expect(within(row).getByText('oauth')).toBeInTheDocument();
      expect(within(row).getByText('https://mcp.example.com/github')).toBeInTheDocument();
      expect(row.querySelector('a')).toBeNull();
      expect(gets.filter(path => path.includes('/entries'))).toHaveLength(1);
      await user.click(within(row).getByRole('button', { name: '凭据摘要' }));
      await user.click(within(row).getByRole('button', { name: '凭据摘要' }));
      await within(row).findByText('共 1 条凭据（仅元数据，不含任何秘密正文）');
      expect(gets.filter(path => path.includes('/entries'))).toHaveLength(1);
    } finally { server.events.removeListener('request:start', observe); }
  });

  it('多页摘要跟随分页至末尾取准确条目数', async () => {
    const user = userEvent.setup();
    await configureAndBind([], 'vault-multipage');
    const gets = [];
    const observe = ({ request }) => { if (request.method === 'GET') gets.push(new URL(request.url).pathname); };
    server.events.on('request:start', observe);
    try {
      const dialog = await openVaults(user);
      const row = vaultRow(dialog, `选择 Vault <script>alert(1)</script>保险库`);
      await user.click(within(row).getByRole('button', { name: '凭据摘要' }));
      await within(row).findByText('共 3 条凭据（仅元数据，不含任何秘密正文）');
      expect(gets.filter(path => path.includes(`/api/vaults/${hostileVault}/entries`))).toHaveLength(2);
    } finally { server.events.removeListener('request:start', observe); }
  });

  it('VAULT_UNAVAILABLE 仅行级降级，不阻断其它行与保存', async () => {
    server.use(http.get(/\/api\/vaults\/vault_mock_a_team\/entries$/, () => HttpResponse.json({ error: { code: 'VAULT_UNAVAILABLE', message: 'Vault 不可用，请核对 Bot 的 Vault 绑定与云端状态', retryable: false } }, { status: 409 })));
    const user = userEvent.setup();
    await connect(user);
    const dialog = await openVaults(user);
    await within(dialog).findByLabelText(teamLabel);
    const teamRow = vaultRow(dialog, teamLabel);
    await user.click(within(teamRow).getByRole('button', { name: '凭据摘要' }));
    await within(teamRow).findByRole('alert');
    expect(within(teamRow).getByRole('alert')).toHaveTextContent('Vault 不可用');
    const personalRow = vaultRow(dialog, personalLabel);
    await user.click(within(personalRow).getByRole('button', { name: '凭据摘要' }));
    await within(personalRow).findByText('共 0 条凭据（仅元数据，不含任何秘密正文）');
    await user.click(within(dialog).getByLabelText(personalLabel));
    expect(within(dialog).getByRole('button', { name: '保存绑定' })).not.toBeDisabled();
    await user.click(within(dialog).getByRole('button', { name: '保存绑定' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '管理 Vaults' })).toBeNull());
  });

  it('恶意 displayName 与 mcpServerUrl 只按纯文本渲染，不产生可执行节点或链接', async () => {
    const user = userEvent.setup();
    await configureAndBind([], 'vault-multipage');
    const dialog = await openVaults(user);
    const hostileLabel = '选择 Vault <script>alert(1)</script>保险库';
    await within(dialog).findByLabelText(hostileLabel);
    expect(document.querySelector('script')).toBeNull();
    const row = vaultRow(dialog, hostileLabel);
    await user.click(within(row).getByRole('button', { name: '凭据摘要' }));
    await within(row).findByText('共 3 条凭据（仅元数据，不含任何秘密正文）');
    expect(document.querySelector('script')).toBeNull();
    expect(document.querySelector('img[src="x"]')).toBeNull();
    expect(within(row).getByText('<img src=x onerror=alert(1)>凭据')).toBeInTheDocument();
    expect(within(row).getByText('https://mcp.example.com/<script>alert(1)</script>')).toBeInTheDocument();
    expect(row.querySelector('a')).toBeNull();
  });
});

describe('C181 身份隔离', () => {
  it('切换 Bot 与切换 PAT 后弹窗勾选与列表完全隔离', async () => {
    const user = userEvent.setup();
    await configureAndBind([teamVault]);
    const dialog = await openVaults(user);
    expect(await within(dialog).findByLabelText(teamLabel)).toBeChecked();
    await user.click(within(dialog).getByRole('button', { name: '取消' }));
    const bunnyDialog = await openVaults(user, bunnyName);
    await within(bunnyDialog).findByLabelText(teamLabel);
    expect(within(bunnyDialog).getByLabelText(teamLabel)).not.toBeChecked();
    expect(within(bunnyDialog).getByText(/「灵感兔 A」/)).toBeInTheDocument();
    await user.click(within(bunnyDialog).getByRole('button', { name: '取消' }));
    await user.click(screen.getByRole('button', { name: '连接设置' }));
    await user.click(screen.getByRole('button', { name: '断开连接' }));
    await user.type(await screen.findByLabelText('Qoder PAT'), 'demo-pat-b');
    await user.click(screen.getByRole('button', { name: '连接' }));
    await screen.findAllByRole('button', { name: /打开 Bot/ });
    const bDialog = await openVaults(user, '星星助手 B');
    await within(bDialog).findByLabelText('选择 Vault 团队凭据 B');
    expect(within(bDialog).getByLabelText('选择 Vault 团队凭据 B')).not.toBeChecked();
    expect(within(bDialog).queryByText('团队凭据 A')).toBeNull();
    expect(within(bDialog).queryByText(teamVault)).toBeNull();
  });
});