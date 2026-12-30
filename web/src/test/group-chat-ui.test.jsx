import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import App from '../App.jsx';
import { MessageList } from '../components/MessageList.jsx';
import { resetMockState, setScenario } from '../mocks/handlers.js';
import { server } from './mock-server.js';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => { resetMockState('group-chat'); vi.stubEnv('MODE', 'mock'); });
afterEach(() => { server.resetHandlers(); resetMockState(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });
afterAll(() => server.close());

const groupName = '研发群 A';
const starName = '星星助手 A';
const bunnyName = '灵感兔 A';
const retiredName = '退休猫 A';

async function connect(user) {
  render(<App />);
  await user.type(await screen.findByLabelText('Qoder PAT'), 'demo-pat-a');
  await user.click(screen.getByRole('button', { name: '连接' }));
  await screen.findAllByRole('button', { name: /打开 Bot/ });
}
async function openGroup(user) {
  await user.click(screen.getByRole('button', { name: `打开 Bot ${groupName}` }));
  const input = await screen.findByRole('textbox', { name: '消息' });
  await waitFor(() => expect(input).not.toBeDisabled());
  return input;
}
// 设计 v0.1.2 取消工作区顶栏：群成员入口位于侧栏该群聊行的右键菜单。
async function openMembers(user) {
  fireEvent.contextMenu(screen.getByRole('button', { name: `打开 Bot ${groupName}` }), { clientX: 160, clientY: 240 });
  await user.click(screen.getByRole('menuitem', { name: '群成员…' }));
}
const log = () => screen.getByRole('log', { name: '聊天消息' });
const speakers = () => [...log().querySelectorAll('.qb-speaker')];
const sendAndWait = async (user, input, text) => {
  const before = log().querySelectorAll('[data-message-id]').length;
  await user.type(input, `${text}{Enter}`);
  await waitFor(() => expect(log().querySelectorAll('[data-message-id]').length).toBeGreaterThan(before), { timeout: 4000 });
  await waitFor(() => expect(screen.queryByRole('button', { name: '打断对话' })).toBeNull(), { timeout: 4000 });
  await waitFor(() => expect(screen.getByRole('button', { name: '发送' })).toBeInTheDocument());
};

describe('C161 侧栏群聊标识与入口', () => {
  it('群聊行带明确徽记，加号仍只创建普通 Bot，另设独立新建群聊入口', async () => {
    const user = userEvent.setup();
    await connect(user);
    const row = screen.getByRole('button', { name: `打开 Bot ${groupName}` }).closest('.qb-bot-row');
    expect(row).toHaveAttribute('data-kind', 'group');
    expect(within(row).getByText('群聊')).toBeInTheDocument();
    const chatRow = screen.getByRole('button', { name: `打开 Bot ${starName}` }).closest('.qb-bot-row');
    expect(chatRow).not.toHaveAttribute('data-kind');
    expect(within(chatRow).queryByText('群聊')).toBeNull();
    await user.click(screen.getByRole('button', { name: '新建 Bot' }));
    expect(screen.getByRole('dialog', { name: '新建 Bot' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '新建群聊' })).toBeNull();
    await user.click(screen.getByRole('button', { name: '取消' }));
    await user.click(screen.getByRole('button', { name: '新建群聊' }));
    expect(screen.getByRole('dialog', { name: '新建群聊' })).toBeInTheDocument();
  });

  it('折叠态仍提供新建群聊入口，群聊可归入侧栏分组且菜单含群成员', async () => {
    const user = userEvent.setup();
    await connect(user);
    fireEvent.contextMenu(screen.getByRole('button', { name: `打开 Bot ${groupName}` }), { clientX: 160, clientY: 240 });
    expect(screen.getByRole('menuitem', { name: '群成员…' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: '重命名' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: '移至…' })).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: '移至…' }));
    await user.click(screen.getByRole('button', { name: '创建新分组…' }));
    await user.type(screen.getByPlaceholderText('例如：工作'), '项目组');
    await user.click(screen.getByRole('button', { name: '创建并移入' }));
    await screen.findByRole('region', { name: '分组 项目组' });
    expect(screen.getByRole('button', { name: `打开 Bot ${groupName}` })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '折叠或展开侧栏' }));
    expect(screen.getByRole('button', { name: '新建群聊' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新建 Bot' })).toBeInTheDocument();
  });

  it('普通单聊 Bot 菜单不含群成员，输入 @ 不弹成员列表', async () => {
    const user = userEvent.setup();
    await connect(user);
    await user.click(screen.getByRole('button', { name: `打开 Bot ${starName}` }));
    const input = await screen.findByRole('textbox', { name: '消息' });
    await waitFor(() => expect(input).not.toBeDisabled());
    fireEvent.contextMenu(screen.getByRole('button', { name: `打开 Bot ${starName}` }), { clientX: 160, clientY: 240 });
    expect(screen.queryByRole('menuitem', { name: '群成员…' })).toBeNull();
    await user.keyboard('{Escape}');
    await user.type(input, '@');
    expect(screen.queryByRole('listbox', { name: '选择群成员' })).toBeNull();
    expect(log().querySelectorAll('.qb-speaker')).toHaveLength(0);
  });
});

describe('C161 群聊时间线与发言归属', () => {
  it('成员消息渲染头像与昵称，接力连续展示，归档成员降级，user 与单聊无头栏', async () => {
    const user = userEvent.setup();
    await connect(user);
    await openGroup(user);
    await screen.findByText('我也说一句：记得带水。');
    await user.click(screen.getByRole('button', { name: '加载更早消息' }));
    await screen.findByText('我建议先去公园。');
    await user.click(screen.getByRole('button', { name: '加载更早消息' }));
    await screen.findByText('大家一起想想周末计划');
    const names = speakers().map(node => node.querySelector('.qb-speaker-name').textContent);
    expect(names).toEqual([starName, bunnyName, starName, retiredName]);
    expect(speakers().every(node => node.querySelector('.bt-mark'))).toBe(true);
    const archived = speakers().at(-1);
    expect(archived).toHaveAttribute('data-archived', 'true');
    expect(within(archived).getByText('已归档')).toBeInTheDocument();
    const userRow = [...log().querySelectorAll('[data-message-id]')].find(node => node.classList.contains('bt-urow'));
    expect(userRow.querySelector('.qb-speaker')).toBeNull();
    expect(log().querySelector('[data-speaker="member"]')).not.toBeNull();
  });

  it('加载更早消息保留发言归属，切换普通 Bot 再切回不串话', async () => {
    const user = userEvent.setup();
    await connect(user);
    await openGroup(user);
    await screen.findByText('我也说一句：记得带水。');
    const before = speakers().length;
    await user.click(screen.getByRole('button', { name: '加载更早消息' }));
    await screen.findByText('我建议先去公园。');
    await user.click(screen.getByRole('button', { name: '加载更早消息' }));
    await screen.findByText('大家一起想想周末计划');
    expect(speakers().length).toBeGreaterThan(before);
    expect(speakers().map(node => node.querySelector('.qb-speaker-name').textContent)).toContain(bunnyName);
    await user.click(screen.getByRole('button', { name: `打开 Bot ${starName}` }));
    await screen.findByText('从一个小目标开始。');
    expect(log().querySelectorAll('.qb-speaker')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: `打开 Bot ${groupName}` }));
    await screen.findByText('我也说一句：记得带水。');
    expect(speakers().length).toBeGreaterThan(0);
  });

  it('成员并发回复不拼入同一气泡，每条 complete 独立归属', async () => {
    const user = userEvent.setup();
    await connect(user);
    const input = await openGroup(user);
    await sendAndWait(user, input, '再来一轮');
    const rows = [...log().querySelectorAll('.bt-astack')];
    const lastTwo = rows.slice(-2);
    expect(lastTwo.map(row => row.querySelector('.qb-speaker-name').textContent)).toEqual([starName, bunnyName]);
    expect(lastTwo[0]).toHaveTextContent('的合成群聊回复。');
    expect(lastTwo[1]).toHaveTextContent('的合成群聊回复（接力）。');
    expect(lastTwo[0].dataset.messageId).not.toBe(lastTwo[1].dataset.messageId);
    expect(log().querySelector('[aria-busy="true"]')).toBeNull();
  });

  it('群名、昵称与发言文本只按受控方式渲染，不产生可执行节点', () => {
    const hostile = '<img src=x onerror=alert(1)>';
    render(<MessageList messages={[{
      id: 'm1', sessionId: 's', role: 'assistant', text: `<script>alert(1)</script>${hostile}`, images: [], createdAt: null,
      speaker: { botId: 'agent_x', name: hostile, avatar: { shape: 'star', color: 'blue' }, archived: false },
    }]} />);
    expect(document.querySelector('script')).toBeNull();
    expect(document.querySelector('img[src="x"]')).toBeNull();
    expect(log().querySelector('.qb-speaker-name').textContent).toBe(hostile);
    expect(log().querySelector('.md_markdown').textContent).toContain('<script>alert(1)</script>');
  });
});

describe('C161 @成员补全与点名发送', () => {
  it('输入 @ 弹出名录，键盘上下与 Enter 插入 @显示名 与尾随空格', async () => {
    const user = userEvent.setup();
    await connect(user);
    const input = await openGroup(user);
    await user.type(input, '@');
    const list = await screen.findByRole('listbox', { name: '选择群成员' });
    const options = within(list).getAllByRole('option');
    expect(options.map(option => option.querySelector('.qb-mention-name').textContent)).toEqual([starName, bunnyName, retiredName]);
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowDown}');
    expect(within(list).getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowUp}');
    expect(within(list).getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{Enter}');
    expect(input).toHaveValue(`@${starName} `);
    expect(screen.queryByRole('listbox', { name: '选择群成员' })).toBeNull();
    expect(input).toHaveFocus();
  });

  it('按查询过滤、Tab 与点击插入、Esc 关闭，空白后再次触发', async () => {
    const user = userEvent.setup();
    await connect(user);
    const input = await openGroup(user);
    await user.type(input, '@灵感');
    const list = await screen.findByRole('listbox', { name: '选择群成员' });
    expect(within(list).getAllByRole('option')).toHaveLength(1);
    await user.keyboard('{Tab}');
    expect(input).toHaveValue(`@${bunnyName} `);
    await user.type(input, '一起 @');
    await screen.findByRole('listbox', { name: '选择群成员' });
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox', { name: '选择群成员' })).toBeNull();
    await user.type(input, '退休');
    const again = await screen.findByRole('listbox', { name: '选择群成员' });
    await user.click(within(again).getAllByRole('option')[0]);
    expect(input).toHaveValue(`@${bunnyName} 一起 @${retiredName} `);
  });

  it('IME 组合期间不触发补全，组合结束后恢复', async () => {
    const user = userEvent.setup();
    await connect(user);
    const input = await openGroup(user);
    fireEvent.compositionStart(input);
    await user.type(input, '@');
    expect(screen.queryByRole('listbox', { name: '选择群成员' })).toBeNull();
    fireEvent.compositionEnd(input);
    await screen.findByRole('listbox', { name: '选择群成员' });
  });

  it('弹窗打开时进入 IME 组合即收起，组合确认 Enter 不选中成员也不发送', async () => {
    const user = userEvent.setup();
    await connect(user);
    const input = await openGroup(user);
    await user.type(input, '@');
    await screen.findByRole('listbox', { name: '选择群成员' });
    const before = log().querySelectorAll('[data-message-id]').length;
    fireEvent.compositionStart(input);
    expect(screen.queryByRole('listbox', { name: '选择群成员' })).toBeNull();
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229, isComposing: true });
    fireEvent.compositionEnd(input);
    await screen.findByRole('listbox', { name: '选择群成员' });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(input).toHaveValue('@');
    expect(log().querySelectorAll('[data-message-id]').length).toBe(before);
    await user.keyboard('{Enter}');
    expect(input).toHaveValue(`@${starName} `);
    expect(log().querySelectorAll('[data-message-id]').length).toBe(before);
  });

  it('点名发送携带 mentions 并只由被点名成员回复，不带 @ 时自动择员', async () => {
    const user = userEvent.setup();
    await connect(user);
    const input = await openGroup(user);
    await user.type(input, '@');
    await screen.findByRole('listbox', { name: '选择群成员' });
    await user.keyboard('{Enter}');
    await user.type(input, '只请你回答');
    await sendAndWait(user, input, '');
    await waitFor(() => expect([...log().querySelectorAll('.bt-urow')].at(-1).textContent).toContain('[群聊点名] @星星助手 A（botId: agent_mock_a_star）'));
    const rows = [...log().querySelectorAll('.bt-astack')];
    expect(rows.at(-1).querySelector('.qb-speaker-name').textContent).toBe(starName);
    expect(rows.at(-1)).toHaveTextContent('的合成群聊回复。');
    expect(rows.at(-1)).not.toHaveTextContent('接力');
    await sendAndWait(user, input, '大家一起回答');
    const after = [...log().querySelectorAll('.bt-astack')];
    expect(after.slice(-2).map(row => row.querySelector('.qb-speaker-name').textContent)).toEqual([starName, bunnyName]);
  });

  it('删除已插入的 @ 后不再携带该成员点名', async () => {
    const user = userEvent.setup();
    await connect(user);
    const input = await openGroup(user);
    await user.type(input, '@');
    await screen.findByRole('listbox', { name: '选择群成员' });
    await user.keyboard('{Enter}');
    await user.clear(input);
    await user.type(input, '不点名直接问');
    await sendAndWait(user, input, '');
    expect(screen.queryByText(/\[群聊点名\]/)).toBeNull();
    const rows = [...log().querySelectorAll('.bt-astack')];
    expect(rows.slice(-2).map(row => row.querySelector('.qb-speaker-name').textContent)).toEqual([starName, bunnyName]);
  });
});

describe('C161 创建群聊', () => {
  it('填写群名并勾选成员后创建，新群进入显式开始会话路径且无欢迎引导', async () => {
    const user = userEvent.setup();
    await connect(user);
    await user.click(screen.getByRole('button', { name: '新建群聊' }));
    const dialog = screen.getByRole('dialog', { name: '新建群聊' });
    expect(within(dialog).getByRole('button', { name: '创建群聊' })).toBeDisabled();
    await user.type(within(dialog).getByLabelText('群聊名字'), '周末计划群');
    expect(within(dialog).getByRole('button', { name: '创建群聊' })).toBeDisabled();
    await user.click(within(dialog).getByLabelText(`选择成员 ${starName}`));
    expect(within(dialog).getByRole('button', { name: '创建群聊' })).not.toBeDisabled();
    await user.click(within(dialog).getByRole('button', { name: '创建群聊' }));
    await screen.findByRole('button', { name: '打开 Bot 周末计划群' });
    expect(screen.queryByRole('dialog', { name: '新建群聊' })).toBeNull();
    expect(screen.queryByRole('button', { name: '重试欢迎初始化' })).toBeNull();
    await user.click(screen.getByRole('button', { name: '开始对话' }));
    const input = await screen.findByRole('textbox', { name: '消息' });
    await waitFor(() => expect(input).not.toBeDisabled());
    expect(screen.queryByText(/你好，我是/)).toBeNull();
    const row = screen.getByRole('button', { name: '打开 Bot 周末计划群' }).closest('.qb-bot-row');
    expect(row).toHaveAttribute('data-kind', 'group');
  });

  it('成员候选排除群聊自身，分页未完成时提供加载更多而不断言缺失', async () => {
    const user = userEvent.setup();
    await connect(user);
    await user.click(screen.getByRole('button', { name: '新建群聊' }));
    const dialog = screen.getByRole('dialog', { name: '新建群聊' });
    expect(within(dialog).queryByLabelText(`选择成员 ${groupName}`)).toBeNull();
    expect(within(dialog).queryByLabelText(`选择成员 ${retiredName}`)).toBeNull();
    expect(within(dialog).getByLabelText(`选择成员 ${starName}`)).toBeInTheDocument();
    expect(within(dialog).queryByLabelText(`选择成员 ${bunnyName}`)).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: '加载更多 Bot' }));
    expect(await within(dialog).findByLabelText(`选择成员 ${bunnyName}`)).toBeInTheDocument();
  });

  it('创建结果未知只允许只读核对 Bot 列表，不残留本地伪群也不自动重发', async () => {
    setScenario('create-unknown');
    const user = userEvent.setup();
    await connect(user);
    await user.click(screen.getByRole('button', { name: '新建群聊' }));
    const dialog = screen.getByRole('dialog', { name: '新建群聊' });
    await user.type(within(dialog).getByLabelText('群聊名字'), '未知群');
    await user.click(within(dialog).getByLabelText(`选择成员 ${starName}`));
    await user.click(within(dialog).getByRole('button', { name: '创建群聊' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('群聊创建结果待确认');
    expect(within(dialog).getByRole('button', { name: '创建群聊' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: '打开 Bot 未知群' })).toBeNull();
    setScenario('group-chat');
    await user.click(within(dialog).getByRole('button', { name: '核对 Bot 列表' }));
    await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent('已核对 Bot 列表'));
    expect(within(dialog).getByRole('button', { name: '创建群聊' })).toBeDisabled();
  });
});

describe('C161 群成员管理', () => {
  it('读取权威名录并展示归档徽记，移出成员后声明式全量提交', async () => {
    const user = userEvent.setup();
    await connect(user);
    await openGroup(user);
    await openMembers(user);
    const dialog = await screen.findByRole('dialog', { name: '群成员' });
    await within(dialog).findByLabelText(`保留成员 ${starName}`);
    expect(within(dialog).getByLabelText(`保留成员 ${bunnyName}`)).toBeChecked();
    expect(within(dialog).getByText(retiredName)).toBeInTheDocument();
    expect(within(dialog).getAllByText('已归档').length).toBeGreaterThan(0);
    expect(within(dialog).queryByLabelText(`保留成员 ${retiredName}`)).toBeNull();
    expect(within(dialog).getByRole('button', { name: '保存成员' })).toBeDisabled();
    expect(within(dialog).getByText(/只对之后新建的会话生效/)).toBeInTheDocument();
    await user.click(within(dialog).getByLabelText(`保留成员 ${bunnyName}`));
    expect(within(dialog).getByRole('button', { name: '保存成员' })).not.toBeDisabled();
    await user.click(within(dialog).getByRole('button', { name: '保存成员' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '群成员' })).toBeNull());
    await openMembers(user);
    const reopened = await screen.findByRole('dialog', { name: '群成员' });
    await within(reopened).findByLabelText(`保留成员 ${starName}`);
    expect(within(reopened).queryByLabelText(`保留成员 ${bunnyName}`)).toBeNull();
  });

  it('添加未入群普通 Bot 后提交，成员上限与下限校验生效', async () => {
    const user = userEvent.setup();
    await connect(user);
    await openGroup(user);
    await openMembers(user);
    const dialog = await screen.findByRole('dialog', { name: '群成员' });
    await within(dialog).findByLabelText(`保留成员 ${starName}`);
    expect(within(dialog).queryByLabelText('添加成员 备选鲸 A')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: '加载更多 Bot' }));
    const added = await within(dialog).findByLabelText('添加成员 备选鲸 A');
    expect(added).not.toBeChecked();
    await user.click(added);
    expect(within(dialog).getByRole('button', { name: '保存成员' })).not.toBeDisabled();
    await user.click(within(dialog).getByLabelText(`保留成员 ${starName}`));
    await user.click(within(dialog).getByLabelText(`保留成员 ${bunnyName}`));
    await user.click(within(dialog).getByLabelText('添加成员 备选鲸 A'));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('成员需为 1–10 个');
    expect(within(dialog).getByRole('button', { name: '保存成员' })).toBeDisabled();
    await user.click(within(dialog).getByLabelText(`保留成员 ${starName}`));
    await user.click(within(dialog).getByLabelText('添加成员 备选鲸 A'));
    expect(within(dialog).getByRole('button', { name: '保存成员' })).not.toBeDisabled();
    await user.click(within(dialog).getByRole('button', { name: '保存成员' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '群成员' })).toBeNull());
    await openMembers(user);
    const reopened = await screen.findByRole('dialog', { name: '群成员' });
    expect(await within(reopened).findByLabelText('保留成员 备选鲸 A')).toBeChecked();
    expect(within(reopened).queryByLabelText(`保留成员 ${bunnyName}`)).toBeNull();
  });

  it('OCC 冲突明确提示且零自动重试', async () => {
    const user = userEvent.setup();
    await connect(user);
    await openGroup(user);
    await openMembers(user);
    const dialog = await screen.findByRole('dialog', { name: '群成员' });
    await within(dialog).findByLabelText(`保留成员 ${starName}`);
    setScenario('group-member-conflict');
    await user.click(within(dialog).getByLabelText(`保留成员 ${bunnyName}`));
    await user.click(within(dialog).getByRole('button', { name: '保存成员' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Bot 已被其他客户端更新');
    expect(within(dialog).queryByRole('button', { name: '核对群成员' })).toBeNull();
    expect(screen.getByRole('dialog', { name: '群成员' })).toBeInTheDocument();
  });

  it('结果未知只走只读核对，确认后关闭弹窗且不重发更新', async () => {
    const user = userEvent.setup();
    await connect(user);
    await openGroup(user);
    await openMembers(user);
    const dialog = await screen.findByRole('dialog', { name: '群成员' });
    await within(dialog).findByLabelText(`保留成员 ${starName}`);
    setScenario('group-member-unknown');
    await user.click(within(dialog).getByLabelText(`保留成员 ${bunnyName}`));
    await user.click(within(dialog).getByRole('button', { name: '保存成员' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('群成员更新结果待确认');
    const check = within(dialog).getByRole('button', { name: '核对群成员' });
    setScenario('group-chat');
    const posts = [];
    const observe = ({ request }) => { if (request.method === 'POST') posts.push(new URL(request.url).pathname); };
    server.events.on('request:start', observe);
    try {
      await user.click(check);
      await waitFor(() => expect(screen.queryByRole('dialog', { name: '群成员' })).toBeNull());
      expect(posts.filter(path => path.endsWith('/members/check'))).toHaveLength(1);
      expect(posts.filter(path => path.endsWith('/members'))).toHaveLength(0);
    } finally { server.events.removeListener('request:start', observe); }
  });
});

describe('C161 打断、零发言兜底与身份隔离', () => {
  it('运行中打断保持正在打断态，云 idle 后可继续同会话发送', async () => {
    resetMockState('group-slow-reply');
    const user = userEvent.setup();
    await connect(user);
    const input = await openGroup(user);
    await user.type(input, '打断这一轮{Enter}');
    const stop = await screen.findByRole('button', { name: '打断对话' });
    await user.click(stop);
    expect(await screen.findByRole('button', { name: '正在打断' })).toBeDisabled();
    await waitFor(() => expect(screen.getByRole('button', { name: '发送' })).toBeInTheDocument(), { timeout: 4000 });
    expect(input).not.toBeDisabled();
    expect(screen.queryByRole('button', { name: '正在打断' })).toBeNull();
    await sendAndWait(user, input, '继续下一轮');
    expect([...log().querySelectorAll('.bt-astack')].at(-1).querySelector('.qb-speaker-name')).not.toBeNull();
  });

  it('整轮零成员发言显示脱敏提示但连接保持可用，可继续发送', async () => {
    resetMockState('group-no-reply');
    const user = userEvent.setup();
    await connect(user);
    const input = await openGroup(user);
    await user.type(input, '有人吗{Enter}');
    expect(await screen.findByText('本轮没有群成员发言，请确认 @ 的成员在当前会话名录内，或新建会话后重试')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '同步历史与状态' })).toBeNull();
    await waitFor(() => expect(input).not.toBeDisabled());
    expect(screen.queryByText('云端已连接')).toBeNull();
    setScenario('group-chat');
    await sendAndWait(user, input, '再问一次');
    expect(screen.queryByText('本轮没有群成员发言，请确认 @ 的成员在当前会话名录内，或新建会话后重试')).toBeNull();
    expect([...log().querySelectorAll('.bt-astack')].at(-1).querySelector('.qb-speaker-name')).not.toBeNull();
  });

  it('切换 PAT 后旧群聊与旧名录不再生效，新身份独立', async () => {
    const user = userEvent.setup();
    await connect(user);
    await openGroup(user);
    await screen.findByText('我也说一句：记得带水。');
    await user.click(screen.getByRole('button', { name: '设置' }));
    await user.click(screen.getByRole('menuitem', { name: '断开连接' }));
    await user.type(await screen.findByLabelText('Qoder PAT'), 'demo-pat-b');
    await user.click(screen.getByRole('button', { name: '连接' }));
    await screen.findAllByRole('button', { name: /打开 Bot/ });
    expect(screen.queryByRole('button', { name: `打开 Bot ${groupName}` })).toBeNull();
    expect(screen.queryByText('我也说一句：记得带水。')).toBeNull();
    expect(screen.getByRole('button', { name: `打开 Bot 研发群 B` })).toBeInTheDocument();
  });

  it('名录响应中的恶意昵称只作为文本渲染，不注入节点', async () => {
    const hostile = '<img src=x onerror=alert(1)>';
    server.use(http.get(/\/api\/bots\/[^/]+\/members$/, () => HttpResponse.json({
      members: [{ botId: 'agent_mock_a_star', name: hostile, avatar: { shape: 'star', color: 'blue' }, archived: false }],
    }, { headers: { 'Cache-Control': 'no-store' } })));
    const user = userEvent.setup();
    await connect(user);
    const input = await openGroup(user);
    await user.type(input, '@');
    const list = await screen.findByRole('listbox', { name: '选择群成员' });
    expect(within(list).getByRole('option').querySelector('.qb-mention-name').textContent).toBe(hostile);
    expect(document.querySelector('img[src="x"]')).toBeNull();
    expect(document.querySelector('script')).toBeNull();
  });
});