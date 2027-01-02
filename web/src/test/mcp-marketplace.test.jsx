import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App.jsx';
import { server } from './mock-server.js';
import { resetMockState, setScenario } from '../mocks/handlers.js';

// Issue #149: Web MCP market (GitHub read-only) against the MSW contract mock.
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => {
  resetMockState('normal');
  vi.stubEnv('MODE', 'mock');
});
afterEach(() => { server.resetHandlers(); resetMockState('normal'); vi.unstubAllEnvs(); vi.restoreAllMocks(); });
afterAll(() => server.close());

const STAR = '星星助手 A';
const BUNNY = '灵感兔 A';
const TEST_GH_PAT = 'ghp_test_only_readonly_pat';
const switchName = (bot, on) => `${on ? '关闭' : '开启'} ${bot} 的 GitHub 服务`;

async function connect(user) {
  render(<App />);
  await user.type(await screen.findByLabelText('Qoder PAT'), 'demo-pat-a');
  await user.click(screen.getByRole('button', { name: '连接', exact: true }));
  await screen.findAllByRole('button', { name: /打开 Bot/ });
}
async function openMarket(user) {
  await user.click(within(document.querySelector('.dsb-side-foot')).getByRole('button', { name: 'MCP 市场', exact: true }));
  return screen.findByRole('dialog', { name: 'MCP 市场' });
}
async function submitGithubPat(user, dialog, pat = TEST_GH_PAT) {
  const input = await within(dialog).findByLabelText('GitHub Personal Access Token (PAT)');
  await user.clear(input);
  await user.type(input, pat);
  await user.click(within(dialog).getByRole('button', { name: '连接 GitHub' }));
}
async function connectGithub(user, dialog, pat = TEST_GH_PAT) {
  await user.click(within(dialog).getByRole('button', { name: '连接 GitHub' }));
  await submitGithubPat(user, dialog, pat);
  await within(dialog).findByText(/@octocat/);
}
// The properties panel stays open across Bot switches: open it only when it is closed.
const openPanel = async (user, bot) => {
  await user.click(screen.getByRole('button', { name: `打开 Bot ${bot}` }));
  const pill = screen.getByRole('button', { name: `${bot} 属性` });
  if (pill.getAttribute('aria-expanded') !== 'true') await user.click(pill);
  return screen.findByRole('complementary', { name: 'Bot 属性' });
};
const openStar = user => openPanel(user, STAR);

describe('侧栏 MCP 市场入口', () => {
  it('MCP 市场独立按钮位于底栏设置按钮旁，不折叠新建 Bot 和新建群聊，设置菜单不增加入口', async () => {
    const user = userEvent.setup();
    await connect(user);
    expect(screen.getByRole('button', { name: '新建 Bot', exact: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新建群聊', exact: true })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '新建', exact: true })).toBeNull();
    const footer = document.querySelector('.dsb-side-foot');
    const mcpButton = within(footer).getByRole('button', { name: 'MCP 市场', exact: true });
    const settingsButton = within(footer).getByRole('button', { name: '设置' });
    expect(mcpButton.compareDocumentPosition(settingsButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // 设置菜单没有 MCP 入口。
    await user.click(settingsButton);
    expect(screen.queryByRole('menuitem', { name: /MCP/ })).toBeNull();
    await user.keyboard('{Escape}');
  });

  it('折叠态仍保留新建 Bot、新建群聊与底栏 MCP 市场独立按钮', async () => {
    const user = userEvent.setup();
    await connect(user);
    await user.click(screen.getByRole('button', { name: '折叠或展开侧栏' }));
    expect(screen.getByRole('button', { name: '新建 Bot', exact: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新建群聊', exact: true })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'MCP 市场', exact: true }));
    expect(await screen.findByRole('dialog', { name: 'MCP 市场' })).toBeInTheDocument();
  });
});

describe('MCP 市场', () => {
  it('首页卡片仅展示名称与简短一句话说明，无审核说明脚注；连接检查显示身份，默认不启用任何 Bot', async () => {
    const user = userEvent.setup();
    await connect(user);
    const dialog = await openMarket(user);
    expect(dialog).toHaveClass('qb-mcp-dialog');
    expect(within(dialog).getAllByRole('article')).toHaveLength(1);
    expect(within(dialog).getByRole('heading', { name: 'GitHub' })).toBeInTheDocument();
    expect(within(dialog).getByText(/连接 GitHub 仓库、代码、Issue 与 PR/)).toBeInTheDocument();
    expect(within(dialog).queryByText('GitHub 官方')).toBeNull();
    expect(within(dialog).queryByText('只读')).toBeNull();
    expect(within(dialog).queryByText(/市场中的服务由 QoderBot 审核后上架/)).toBeNull();
    expect(within(dialog).queryByRole('list')).toBeNull();
    expect(within(dialog).getByText('未连接')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /导入|自定义|排行/ })).toBeNull();
    await connectGithub(user, dialog);
    expect(dialog.textContent).not.toMatch(/\/\/\s*Connected|(^|\s)\/\//);
    expect(within(dialog).getByText('已连接 · 0 个 Bot 使用')).toBeInTheDocument();
    // 已连接后隐藏 PAT 表单，提供「更换 PAT」与「重新检查连接」。
    expect(within(dialog).queryByLabelText('GitHub Personal Access Token (PAT)')).toBeNull();
    expect(within(dialog).getByRole('button', { name: '更换 PAT' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '重新检查连接' })).toBeInTheDocument();
    expect(within(dialog).queryByText(/^0$/)).toBeNull();
    expect(within(dialog).queryByText(/在 QCA 控制台新建/)).toBeNull();
    const switches = within(dialog).getAllByRole('switch');
    expect(switches.length).toBeGreaterThan(1);
    for (const item of switches) expect(item).toHaveAttribute('aria-checked', 'false');
  });

  it('无现有 Vault 时输入 GitHub PAT 直接自动建 Vault 并完成连接，不弹出网页窗口，支持更换 PAT', async () => {
    const user = userEvent.setup();
    const openSpy = vi.spyOn(window, 'open');
    resetMockState('mcp-unavailable-vault');
    await connect(user);
    const dialog = await openMarket(user);
    await user.click(within(dialog).getByRole('button', { name: '连接 GitHub' }));
    expect(within(dialog).queryByText(/在 QCA 控制台新建/)).toBeNull();
    expect(within(dialog).getByRole('button', { name: '连接 GitHub' })).toBeDisabled();
    await submitGithubPat(user, dialog);
    await within(dialog).findByText(/@octocat/);
    expect(openSpy).not.toHaveBeenCalled();
    expect(within(dialog).getByText('已连接 · 0 个 Bot 使用')).toBeInTheDocument();
    // 点击「更换 PAT」可原地输入新令牌并验证。
    await user.click(within(dialog).getByRole('button', { name: '更换 PAT' }));
    const rotateInput = await within(dialog).findByLabelText('GitHub Personal Access Token (PAT)');
    await user.type(rotateInput, 'ghp_rotated_readonly_pat');
    await user.click(within(dialog).getByRole('button', { name: '保存并验证' }));
    await waitFor(() => expect(within(dialog).queryByLabelText('GitHub Personal Access Token (PAT)')).toBeNull());
    expect(within(dialog).getByText(/@octocat/)).toBeInTheDocument();
  });

  it.each([
    ['mcp-auth-failed', 'GitHub PAT 无效、已过期或权限不足', '未连接'],
    ['mcp-check-timeout', '未在限定时间内完成', '未连接'],
  ])('场景 %s：PAT 校验失败给出明确结果，不显示为已连接', async (scenario, message) => {
    const user = userEvent.setup();
    resetMockState(scenario);
    await connect(user);
    const dialog = await openMarket(user);
    await user.click(within(dialog).getByRole('button', { name: '连接 GitHub' }));
    await submitGithubPat(user, dialog);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(message);
    expect(within(dialog).queryByText(/@octocat/)).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: '返回' }));
    expect(within(dialog).getByText('未连接')).toBeInTheDocument();
  });

  it('市场页与属性面板共用同一状态；关闭一个 Bot 不改变其他 Bot', async () => {
    const user = userEvent.setup();
    await connect(user);
    const dialog = await openMarket(user);
    await connectGithub(user, dialog);
    // 默认不全选：只开启「星星助手」。
    await user.click(within(dialog).getByRole('switch', { name: switchName(STAR, false) }));
    await waitFor(() => expect(within(dialog).getByRole('switch', { name: switchName(STAR, true) })).toHaveAttribute('aria-checked', 'true'));
    expect(within(dialog).getByRole('switch', { name: switchName(BUNNY, false) })).toHaveAttribute('aria-checked', 'false');
    expect(within(dialog).getByText('已连接 · 1 个 Bot 使用')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: '关闭对话框' }));
    const panel = await openStar(user);
    expect(within(panel).getByRole('switch', { name: switchName(STAR, true) })).toHaveAttribute('aria-checked', 'true');
    expect(within(panel).getByText(/当前会话已生效/)).toBeInTheDocument();
    // 再从市场开启「灵感兔」：两个 Bot 相互独立。
    const market = await openMarket(user);
    await user.click(within(market).getByRole('button', { name: '管理' }));
    await user.click(within(market).getByRole('switch', { name: switchName(BUNNY, false) }));
    await waitFor(() => expect(within(market).getByRole('switch', { name: switchName(BUNNY, true) })).toHaveAttribute('aria-checked', 'true'));
    await user.click(within(market).getByRole('button', { name: '关闭对话框' }));
    // 从属性面板关闭「星星助手」：只关闭当前 Bot。
    const bunnyPanel = await openPanel(user, BUNNY);
    expect(within(bunnyPanel).getByRole('switch', { name: switchName(BUNNY, true) })).toHaveAttribute('aria-checked', 'true');
    await user.click(within(bunnyPanel).getByRole('switch', { name: switchName(BUNNY, true) }));
    await waitFor(() => expect(within(bunnyPanel).getByRole('switch', { name: switchName(BUNNY, false) })).toHaveAttribute('aria-checked', 'false'));
    const after = await openMarket(user);
    await user.click(within(after).getByRole('button', { name: '管理' }));
    expect(within(after).getByRole('switch', { name: switchName(STAR, true) })).toHaveAttribute('aria-checked', 'true');
    expect(within(after).getByRole('switch', { name: switchName(BUNNY, false) })).toHaveAttribute('aria-checked', 'false');
    expect(within(after).getByText('已连接 · 1 个 Bot 使用')).toBeInTheDocument();
  });

  it('未连接时在属性面板开启：引导到市场，检查通过后仅为该 Bot 开启', async () => {
    const user = userEvent.setup();
    await connect(user);
    const panel = await openStar(user);
    expect(within(panel).getByText(/未连接，开启前需先在 MCP 市场连接 GitHub/)).toBeInTheDocument();
    await user.click(within(panel).getByRole('switch', { name: switchName(STAR, false) }));
    const dialog = await screen.findByRole('dialog', { name: 'MCP 市场' });
    await submitGithubPat(user, dialog);
    await within(dialog).findByText(/@octocat/);
    await waitFor(() => expect(within(dialog).getByRole('switch', { name: switchName(STAR, true) })).toHaveAttribute('aria-checked', 'true'));
    expect(within(dialog).getByRole('switch', { name: switchName(BUNNY, false) })).toHaveAttribute('aria-checked', 'false');
  });

  it('群聊的属性面板不提供 GitHub 开关', async () => {
    const user = userEvent.setup();
    resetMockState('group-chat');
    await connect(user);
    await user.click(screen.getByRole('button', { name: '打开 Bot 研发群 A' }));
    await user.click(screen.getByRole('button', { name: '研发群 A 属性' }));
    const panel = await screen.findByRole('complementary', { name: '群聊属性' });
    expect(within(panel).queryByRole('switch', { name: /GitHub/ })).toBeNull();
    expect(within(panel).queryByText('MCP 服务')).toBeNull();
  });

  // Requests seen by the mock service, so a test can prove which routes a click really hits.
  function recordRequests() {
    const seen = [];
    const listener = ({ request }) => seen.push([request.method, new URL(request.url).pathname]);
    server.events.on('request:start', listener);
    return { seen, stop: () => server.events.removeListener('request:start', listener) };
  }
  const WRITE_PATH = `/api/bots/agent_mock_a_star/mcp/github`;
  const CHECK_PATH = `${WRITE_PATH}/check`;

  it('市场页「核对状态」只调用只读核对接口，不重放写请求', async () => {
    const user = userEvent.setup();
    await connect(user);
    const dialog = await openMarket(user);
    await connectGithub(user, dialog);
    const requests = recordRequests();
    try {
      setScenario('mcp-update-unknown');
      await user.click(within(dialog).getByRole('switch', { name: switchName(STAR, false) }));
      expect(await within(dialog).findByText('更新结果待核对')).toBeInTheDocument();
      // The unknown switch is locked until it has been checked.
      expect(within(dialog).getByRole('switch', { name: switchName(STAR, false) })).toBeDisabled();
      setScenario('normal');
      const before = requests.seen.length;
      await user.click(within(dialog).getByRole('button', { name: '核对状态' }));
      await waitFor(() => expect(within(dialog).queryByText('更新结果待核对')).toBeNull());
      const afterCheck = requests.seen.slice(before);
      const posts = afterCheck.filter(([method, path]) => method === 'POST').map(([, path]) => path);
      expect(posts).toEqual([CHECK_PATH]);
      expect(afterCheck.some(([, path]) => path === WRITE_PATH)).toBe(false);
      // The read settled the outcome: the cloud does not hold the switch, and that is shown.
      expect(await within(dialog).findByText('已核对：GitHub 服务当前为关闭。如需更改，请重新操作开关。')).toBeInTheDocument();
      expect(within(dialog).getByRole('switch', { name: switchName(STAR, false) })).not.toBeDisabled();
      // Only a new, explicit action by the user writes again.
      const beforeToggle = requests.seen.length;
      await user.click(within(dialog).getByRole('switch', { name: switchName(STAR, false) }));
      await waitFor(() => expect(within(dialog).getByRole('switch', { name: switchName(STAR, true) })).toHaveAttribute('aria-checked', 'true'));
      expect(requests.seen.slice(beforeToggle).filter(([method]) => method === 'POST').map(([, path]) => path)).toEqual([WRITE_PATH]);
    } finally { requests.stop(); }
  });

  it('属性面板的「核对状态」同样只读；核对未确认时如实提示当前状态', async () => {
    const user = userEvent.setup();
    await connect(user);
    const dialog = await openMarket(user);
    await connectGithub(user, dialog);
    await user.click(within(dialog).getByRole('button', { name: '关闭对话框' }));
    const panel = await openStar(user);
    const requests = recordRequests();
    try {
      setScenario('mcp-update-unknown');
      await user.click(within(panel).getByRole('switch', { name: switchName(STAR, false) }));
      expect(await within(panel).findByText('更新结果待核对')).toBeInTheDocument();
      setScenario('normal');
      const before = requests.seen.length;
      await user.click(within(panel).getByRole('button', { name: '核对状态' }));
      await waitFor(() => expect(within(panel).queryByRole('button', { name: '核对状态' })).toBeNull());
      expect(requests.seen.slice(before).filter(([method]) => method === 'POST').map(([, path]) => path)).toEqual([CHECK_PATH]);
      expect(await within(panel).findByText('已核对：GitHub 服务当前为关闭。如需更改，请重新操作开关。')).toBeInTheDocument();
      expect(within(panel).getByRole('switch', { name: switchName(STAR, false) })).not.toBeDisabled();
    } finally { requests.stop(); }
  });

  it('核对本身失败时保持「待核对」，不把失败的读取当作结果', async () => {
    const user = userEvent.setup();
    await connect(user);
    const dialog = await openMarket(user);
    await connectGithub(user, dialog);
    setScenario('mcp-update-unknown');
    await user.click(within(dialog).getByRole('switch', { name: switchName(STAR, false) }));
    await within(dialog).findByText('更新结果待核对');
    // The read fails with a transport fault (not a definite answer).
    setScenario('rate-limit');
    await user.click(within(dialog).getByRole('button', { name: '核对状态' }));
    await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent('请求过于频繁'));
    expect(within(dialog).getByText('更新结果待核对')).toBeInTheDocument();
    expect(within(dialog).getByRole('switch', { name: switchName(STAR, false) })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: '核对状态' })).toBeInTheDocument();
  });

  it('核对发现旧会话未同步：保留「停用待确认」并提供重试同步，不显示为已关闭', async () => {
    const user = userEvent.setup();
    await connect(user);
    const dialog = await openMarket(user);
    await connectGithub(user, dialog);
    await user.click(within(dialog).getByRole('switch', { name: switchName(STAR, false) }));
    await waitFor(() => expect(within(dialog).getByRole('switch', { name: switchName(STAR, true) })).toHaveAttribute('aria-checked', 'true'));
    const requests = recordRequests();
    try {
      // The switch to off has an unknown outcome (the mock leaves the cloud unchanged), and the
      // read-only check then finds an old session out of sync with the cloud configuration.
      setScenario('mcp-update-unknown');
      await user.click(within(dialog).getByRole('switch', { name: switchName(STAR, true) }));
      await within(dialog).findByText('更新结果待核对');
      const before = requests.seen.length;
      setScenario('mcp-check-unconfirmed');
      await user.click(within(dialog).getByRole('button', { name: '核对状态' }));
      // The read is reported as what it found: not a clean "已关闭".
      expect(await within(dialog).findByText(/但旧会话尚未同步，仍可能使用 GitHub 服务/)).toBeInTheDocument();
      expect(requests.seen.slice(before).filter(([method]) => method === 'POST').map(([, path]) => path)).toEqual([CHECK_PATH]);
      expect(within(dialog).queryByText(/^已核对：GitHub 服务已开启。$/)).toBeNull();
      expect(within(dialog).queryByText('当前会话已生效')).toBeNull();
      expect(within(dialog).getAllByText('停用待确认').length).toBeGreaterThan(0);
      // The pending block lists the Bot with its own retry; the read itself wrote nothing.
      const block = within(dialog).getByRole('region', { name: '停用待确认' });
      expect(within(block).getByText(STAR)).toBeInTheDocument();
      expect(within(block).getByRole('button', { name: '重试同步' })).toBeInTheDocument();
      expect(requests.seen.slice(before).some(([, path]) => path === WRITE_PATH)).toBe(false);
      // Retry: one explicit write by the user, then the session is in sync again.
      setScenario('normal');
      const beforeRetry = requests.seen.length;
      await user.click(within(block).getByRole('button', { name: '重试同步' }));
      await waitFor(() => expect(within(dialog).queryByRole('region', { name: '停用待确认' })).toBeNull());
      expect(within(dialog).queryByText('停用待确认')).toBeNull();
      expect(within(dialog).getByText('已连接 · 1 个 Bot 使用')).toBeInTheDocument();
      expect(requests.seen.slice(beforeRetry).filter(([method]) => method === 'POST').map(([, path]) => path)).toEqual([WRITE_PATH]);
    } finally { requests.stop(); }
  });

  it('属性面板：核对发现旧会话未同步时提示并提供重试同步', async () => {
    const user = userEvent.setup();
    await connect(user);
    const dialog = await openMarket(user);
    await connectGithub(user, dialog);
    await user.click(within(dialog).getByRole('button', { name: '关闭对话框' }));
    const panel = await openStar(user);
    await user.click(within(panel).getByRole('switch', { name: switchName(STAR, false) }));
    await waitFor(() => expect(within(panel).getByRole('switch', { name: switchName(STAR, true) })).toHaveAttribute('aria-checked', 'true'));
    setScenario('mcp-update-unknown');
    await user.click(within(panel).getByRole('switch', { name: switchName(STAR, true) }));
    await within(panel).findByText('更新结果待核对');
    setScenario('mcp-check-unconfirmed');
    await user.click(within(panel).getByRole('button', { name: '核对状态' }));
    expect(await within(panel).findByText(/但旧会话尚未同步，仍可能使用 GitHub 服务/)).toBeInTheDocument();
    expect(within(panel).queryByText(/^已核对：GitHub 服务已开启。$/)).toBeNull();
    expect(within(panel).getByRole('button', { name: '重试同步' })).toBeInTheDocument();
    expect(within(panel).getByText(/停用待确认/)).toBeInTheDocument();
    setScenario('normal');
    await user.click(within(panel).getByRole('button', { name: '重试同步' }));
    await waitFor(() => expect(within(panel).queryByRole('button', { name: '重试同步' })).toBeNull());
    expect(within(panel).getByRole('switch', { name: switchName(STAR, true) })).toHaveAttribute('aria-checked', 'true');
    expect(within(panel).queryByText(/停用待确认/)).toBeNull();
  });

  it('停用待确认只属于受影响的 Bot：其他 Bot 的属性面板不显示该状态', async () => {
    const user = userEvent.setup();
    // The pending scenario marks the first single-chat Bot (星星助手) as pending.
    resetMockState('mcp-disable-pending');
    await connect(user);
    const dialog = await openMarket(user);
    // The account already has a pending disable, so the card offers 管理 instead of 连接 GitHub.
    await user.click(within(dialog).getByRole('button', { name: '管理' }));
    await submitGithubPat(user, dialog);
    await within(dialog).findByText(/@octocat/);
    const affected = await openStar(user);
    expect(await within(affected).findByText('停用待确认')).toBeInTheDocument();
    expect(within(affected).getByText(/旧会话尚未与云端配置同步/)).toBeInTheDocument();
    expect(within(affected).getByRole('button', { name: '重试同步' })).toBeInTheDocument();
    // The other Bot is not pending: neither the label nor the notice may appear in its panel.
    const other = await openPanel(user, BUNNY);
    expect(within(other).getByText(/已连接，未开启/)).toBeInTheDocument();
    expect(within(other).queryByText('停用待确认')).toBeNull();
    expect(within(other).queryByText(/旧会话尚未与云端配置同步/)).toBeNull();
    expect(within(other).queryByRole('button', { name: '重试同步' })).toBeNull();
    expect(within(other).queryByRole('button', { name: '查看受影响对象' })).toBeNull();
    expect(within(other).getByRole('switch', { name: switchName(BUNNY, false) })).not.toBeDisabled();
    // Back on the affected Bot the state is still there.
    const again = await openPanel(user, STAR);
    expect(await within(again).findByText('停用待确认')).toBeInTheDocument();
    // The market lists the same Bot by name under 停用待确认, with its own retry.
    const market = await openMarket(user);
    const block = await within(market).findByRole('region', { name: '停用待确认' });
    expect(within(block).getByText(STAR)).toBeInTheDocument();
    expect(within(block).queryByText(BUNNY)).toBeNull();
    expect(within(block).getByRole('button', { name: '重试同步' })).toBeInTheDocument();
  });

  it('断开账号：展示受影响对象与三层说明，确认后解除连接并提示在 GitHub 撤销令牌', async () => {
    const user = userEvent.setup();
    await connect(user);
    const dialog = await openMarket(user);
    await connectGithub(user, dialog);
    await user.click(within(dialog).getByRole('switch', { name: switchName(STAR, false) }));
    await waitFor(() => expect(within(dialog).getByText('已连接 · 1 个 Bot 使用')).toBeInTheDocument());
    await user.click(within(dialog).getByRole('button', { name: '断开 GitHub' }));
    const text = (await within(dialog).findByText(/将停用 1 个 Bot 的 GitHub 服务/)).textContent;
    expect(text).toContain('1');
    expect(within(dialog).getByText(/停用 Bot：/)).toBeInTheDocument();
    expect(within(dialog).getByText(/解除连接：/)).toBeInTheDocument();
    expect(within(dialog).getByText(/在 GitHub 撤销令牌：/)).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'https://github.com/settings/tokens' })).toHaveAttribute('rel', 'noopener noreferrer');
    await user.click(within(dialog).getByRole('button', { name: '断开 GitHub' }));
    expect(await within(dialog).findByText('已解除 GitHub 连接，所有 Bot 的 GitHub 服务均已停用。')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: '完成' }));
    const after = await openMarket(user);
    expect(within(after).getByText('未连接')).toBeInTheDocument();
    expect(within(after).getByRole('button', { name: '连接 GitHub' })).toBeInTheDocument();
    expect(within(after).queryByRole('button', { name: '断开 GitHub' })).toBeNull();
    expect(within(after).queryByText(/@octocat/)).toBeNull();
    await user.click(within(after).getByRole('button', { name: '关闭对话框' }));
    const starPanel = await openStar(user);
    expect(within(starPanel).getByRole('switch', { name: switchName(STAR, false) })).toHaveAttribute('aria-checked', 'false');
  });
});
