import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import App from '../App.jsx';
import { GroupAvatar, EntityAvatar } from '../components/GroupAvatar.jsx';
import { resetMockState } from '../mocks/handlers.js';
import { avatarMarkup } from '../avatar.js';
import { server } from './mock-server.js';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => { resetMockState('group-chat'); vi.stubEnv('MODE', 'mock'); });
afterEach(() => { server.resetHandlers(); resetMockState(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });
afterAll(() => server.close());

const groupName = '研发群 A';
const starName = '星星助手 A';
const bunnyName = '灵感兔 A';
const retiredName = '退休猫 A';
const whaleName = '备选鲸 A';
const HOSTILE = '<script>globalThis.__x=1</script>';
const groupId = 'agent_mock_a_group';

const look = (botId, shape, color) => ({ botId, name: botId, avatar: { shape, color } });
const collage = container => container.querySelector('.qb-group-avatar');
const ids = container => [...container.querySelectorAll('[id]')].map(element => element.id);

async function connect(user) {
  render(<App />);
  await user.type(await screen.findByLabelText('Qoder PAT'), 'demo-pat-a');
  await user.click(screen.getByRole('button', { name: '连接' }));
  await screen.findAllByRole('button', { name: /打开 Bot/ });
}
const sidebarCollage = (name = groupName) => within(screen.getByRole('complementary', { name: 'Bot侧栏' }))
  .getByRole('img', { name: `${name}头像` });
const pillCollage = (name = groupName) => collage(screen.getByRole('button', { name: `${name} 属性` }));
const tilesOf = mark => ({ count: mark.getAttribute('data-tiles'),
  drawn: mark.querySelectorAll('.qb-group-avatar-tile').length,
  placeholders: mark.querySelectorAll('.qb-group-avatar-fallback').length });

// Every reference inside a tile's SVG (its clipPath or aurora gradient) must resolve to a
// definition of that same tile, and no id may be shared by two tiles or two collages on the page.
function expectLocalDefinitions(container) {
  const all = ids(container);
  expect(new Set(all).size).toBe(all.length);
  for (const svg of container.querySelectorAll('.qb-group-avatar-tile svg')) {
    const own = [...svg.querySelectorAll('[id]')].map(element => element.id);
    const references = [...svg.querySelectorAll('[mask], [clip-path], [fill]')].flatMap(element => ['mask', 'clip-path', 'fill']
      .map(attribute => element.getAttribute(attribute))).filter(value => value?.startsWith('url(#'));
    expect(references.length).toBeGreaterThan(0);
    for (const reference of references) expect(own).toContain(reference.slice(5, -1));
  }
}

// The fixture characters as the DOM serialises them (the same path a tile's markup takes).
const FIXTURE_AVATARS = {
  star: { shape: 'star', color: 'blue' }, bunny: { shape: 'bunny', color: 'orange' },
  whale: { shape: 'whale', color: 'cyan' }, kitty: { shape: 'kitty', color: 'gray' },
};
const serialized = markup => { const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.innerHTML = markup; return svg.innerHTML; };
const FIXTURE_MARKUP = new Map(Object.entries(FIXTURE_AVATARS).map(([name, avatar]) => [name, serialized(avatarMarkup(avatar, 'ID'))]));
// Which fixture character each drawn tile shows, in roster order; null is a placeholder.
function shapesOf(mark) {
  return [...mark.querySelectorAll('.qb-group-avatar-tile, .qb-group-avatar-fallback')].map(tile => {
    const svg = tile.querySelector('svg');
    if (!svg) return null;
    const markup = svg.innerHTML.replace(/group[a-zA-Z0-9_-]*_t\d+/g, 'ID');
    return [...FIXTURE_MARKUP].find(([, reference]) => reference === markup)?.[0] ?? '?';
  });
}

describe('GroupAvatar 组件', () => {
  it('空群只显示群聊占位图标，不伪造任何角色头像', () => {
    const { container } = render(<GroupAvatar members={[]} size={64} label="新群聊头像" />);
    const empty = screen.getByRole('img', { name: '新群聊头像' });
    expect(tilesOf(empty)).toEqual({ count: '0', drawn: 0, placeholders: 0 });
    expect(empty.querySelector('.qb-group-avatar-empty svg')).not.toBeNull();
    expect(container.querySelectorAll('.qb-group-avatar-tile, .bt-mark, script').length).toBe(0);
    expect(empty).toHaveStyle({ width: '64px', height: '64px' });
    expect(empty.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });

  it('1–9 个成员按宫格落位，同页多个拼接的 mask 与渐变 ID 全局唯一', () => {
    const shapes = ['whale', 'star', 'moon', 'bunny', 'kitty', 'gem', 'hex', 'ring', 'peanut'];
    // Odd positions are aurora members, so every collage of two or more has a gradient.
    const members = shapes.map((shape, index) => look(`agent_${index}`, shape, index % 2 ? 'aurora' : 'blue'));
    const bots = members.map(member => ({ id: member.botId, kind: 'chat', avatar: member.avatar }));
    for (let count = 1; count <= 9; count++) {
      // The second collage repeats the first, but its second member has no avatar of its
      // own and takes it from the loaded Bot list.
      const withoutSecond = members.slice(0, count).map((member, index) => index === 1 ? { ...member, avatar: null } : member);
      const { container, unmount } = render(<><GroupAvatar members={members.slice(0, count)} label="甲群头像" />
        <GroupAvatar members={withoutSecond} bots={bots} label="乙群头像" /></>);
      const [first, second] = screen.getAllByRole('img', { name: /群头像$/ });
      for (const mark of [first, second]) expect(tilesOf(mark)).toEqual({ count: String(count), drawn: count, placeholders: 0 });
      expect(container.querySelectorAll('linearGradient').length).toBe(Math.floor(count / 2) * 2);
      const drawn = [...first.querySelectorAll('.qb-group-avatar-tile svg')];
      expect(drawn).toHaveLength(count);
      // Tiles sit at their own rectangle: no two tiles share a position.
      const places = [...first.querySelectorAll('.qb-group-avatar-tile')].map(tile => `${tile.style.left},${tile.style.top}`);
      expect(new Set(places).size).toBe(count);
      expectLocalDefinitions(container);
      expect(within(first).queryByRole('img')).toBeNull();
      unmount();
    }
  });

  it('缺失头像的成员渲染中性占位点，恶意头像字段被拦截且不注入脚本', () => {
    const members = [look('agent_a', 'star', 'blue'), { botId: 'agent_b', name: 'b', avatar: null },
      { botId: 'agent_c', name: 'c', avatar: { shape: HOSTILE, color: 'red' } },
      { botId: 'agent_d', name: 'd', avatar: { shape: 'star', color: HOSTILE } }];
    const { container } = render(<GroupAvatar members={members} label="恶意群" />);
    expect(tilesOf(screen.getByRole('img', { name: '恶意群' }))).toEqual({ count: '4', drawn: 1, placeholders: 3 });
    expect(container.querySelector('script')).toBeNull();
    expect(container.innerHTML.includes(HOSTILE)).toBe(false);
    expect(container.innerHTML.includes('onload')).toBe(false);
  });

  it('无标签时对辅助技术隐藏；普通单聊 Bot 保持原单头像 DOM', () => {
    const { container } = render(<><GroupAvatar members={[look('agent_a', 'star', 'blue')]} label="" />
      <EntityAvatar bot={{ id: 'agent_b', kind: 'chat', avatar: { shape: 'gem', color: 'violet' } }} size={22} label="" />
      <EntityAvatar bot={{ id: 'agent_c', kind: 'group', avatar: { shape: 'gem', color: 'violet' }, members: [look('agent_a', 'star', 'blue')] }} size={22} label="群" /></>);
    expect(tilesOf(screen.getByRole('img', { name: '群' }))).toEqual({ count: '1', drawn: 1, placeholders: 0 });
    expect(container.querySelectorAll('.qb-group-avatar[aria-hidden="true"]').length).toBe(1);
    const single = container.querySelector('.bt-mark');
    expect(single).toHaveAttribute('data-shape', 'gem');
    expect(single.querySelector('clipPath')).not.toBeNull();
    expect(container.querySelectorAll('.qb-group-avatar').length).toBe(2);
  });
});

describe('Issue #134 群聊拼接头像', () => {
  it('新建群聊弹窗没有头像选择器，预览随勾选实时拼接，提交体不带 avatar', async () => {
    const bodies = [];
    // Records the creation body, then falls through to the mock handler by returning nothing.
    server.use(http.post(/\/api\/bots\/group$/, async ({ request }) => { bodies.push(await request.clone().json()); }));
    const user = userEvent.setup();
    await connect(user);
    await user.click(screen.getByRole('button', { name: '新建群聊' }));
    const dialog = screen.getByRole('dialog', { name: '新建群聊' });
    expect(within(dialog).queryByRole('button', { name: /^头像形状/ })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: /^头像颜色/ })).toBeNull();
    expect(within(dialog).getByText('群聊头像由成员头像自动拼接')).toBeInTheDocument();
    const preview = () => within(dialog).getByRole('img', { name: `${screen.getByLabelText('群聊名字').value.trim() || '新群聊'}头像` });
    expect(tilesOf(preview())).toEqual({ count: '0', drawn: 0, placeholders: 0 });
    await user.type(within(dialog).getByLabelText('群聊名字'), '周末计划群');
    expect(within(dialog).queryByRole('img', { name: '新群聊头像' })).toBeNull();
    // 勾选、取消、再勾选：只有拼接头像随之变化。
    await user.click(within(dialog).getByLabelText(`选择成员 ${starName}`));
    expect(tilesOf(preview())).toEqual({ count: '1', drawn: 1, placeholders: 0 });
    await user.click(within(dialog).getByLabelText(`选择成员 ${starName}`));
    expect(tilesOf(preview())).toEqual({ count: '0', drawn: 0, placeholders: 0 });
    await user.click(within(dialog).getByLabelText(`选择成员 ${starName}`));
    await user.click(within(dialog).getByRole('button', { name: '加载更多 Bot' }));
    await user.click(await within(dialog).findByLabelText(`选择成员 ${bunnyName}`));
    expect(tilesOf(preview())).toEqual({ count: '2', drawn: 2, placeholders: 0 });
    expectLocalDefinitions(dialog);
    await user.click(within(dialog).getByRole('button', { name: '创建群聊' }));
    await screen.findByRole('button', { name: '打开 Bot 周末计划群' });
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).not.toHaveProperty('avatar');
    expect(bodies[0]).toMatchObject({ name: '周末计划群', members: [expect.any(String), expect.any(String)], operationId: expect.any(String) });
  });

  it('新建普通单聊 Bot 仍保留完整头像选择', async () => {
    const user = userEvent.setup();
    await connect(user);
    await user.click(screen.getByRole('button', { name: '新建 Bot' }));
    const dialog = screen.getByRole('dialog', { name: '新建 Bot' });
    expect(within(dialog).getByRole('button', { name: '头像形状 star' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(dialog).getByRole('button', { name: '头像颜色 blue' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(dialog).getByRole('button', { name: '头像形状 gem' })).toBeInTheDocument();
    expect(within(dialog).queryByText('群聊头像由成员头像自动拼接')).toBeNull();
  });

  it('侧栏、顶部胶囊与属性面板头部以成员拼接呈现群聊并忽略云端旧头像；单聊 Bot 不变', async () => {
    const user = userEvent.setup();
    await connect(user);
    const row = screen.getByRole('button', { name: `打开 Bot ${groupName}` }).closest('.qb-bot-row');
    const mark = within(row).getByRole('img', { name: `${groupName}头像` });
    expect(collage(row)).toBe(mark);
    // The cloud description of this group still holds a self-chosen gem/violet avatar: it
    // is never rendered. The archived member has no avatar in the list summary, so it is a
    // neutral placeholder until the authoritative roster arrives.
    expect(tilesOf(mark)).toEqual({ count: '3', drawn: 2, placeholders: 1 });
    expect(mark.querySelector('[data-shape="gem"]')).toBeNull();
    expectLocalDefinitions(mark);
    const chatRow = screen.getByRole('button', { name: `打开 Bot ${starName}` }).closest('.qb-bot-row');
    expect(chatRow.querySelector('.bt-mark')).toHaveAttribute('data-shape', 'star');
    expect(chatRow.querySelector('.qb-group-avatar')).toBeNull();

    await user.click(screen.getByRole('button', { name: `打开 Bot ${groupName}` }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).toBeInTheDocument());
    expect(pillCollage()).toHaveAttribute('aria-hidden', 'true');
    expectLocalDefinitions(screen.getByRole('button', { name: `${groupName} 属性` }));

    // The authoritative roster fills the archived member's real avatar without changing the
    // number of tiles, in every place the group is shown.
    await waitFor(() => expect(tilesOf(pillCollage())).toEqual({ count: '3', drawn: 3, placeholders: 0 }));
    expect(tilesOf(sidebarCollage())).toEqual({ count: '3', drawn: 3, placeholders: 0 });

    await user.click(screen.getByRole('button', { name: `${groupName} 属性` }));
    const panel = await screen.findByRole('complementary', { name: '群聊属性' });
    const hero = within(panel).getByRole('img', { name: `${groupName}头像` });
    expect(collage(panel)).toBe(hero);
    expect(tilesOf(hero)).toEqual({ count: '3', drawn: 3, placeholders: 0 });
    expectLocalDefinitions(hero);
    // Member rows in the panel keep their single avatar.
    expect(within(panel).getByRole('img', { name: `${retiredName}头像` }).closest('.bt-mark')).toHaveAttribute('data-shape', 'kitty');
    expect(within(panel).getByRole('img', { name: `${starName}头像` }).closest('.bt-mark')).toHaveAttribute('data-shape', 'star');
    expect(panel.querySelector('[data-shape="gem"]')).toBeNull();
    expect(new Set(ids(document.body)).size).toBe(ids(document.body).length);
  });

  it('折叠态侧栏同样使用拼接头像', async () => {
    const user = userEvent.setup();
    await connect(user);
    await user.click(screen.getByRole('button', { name: '折叠或展开侧栏' }));
    const rail = screen.getByRole('complementary', { name: 'Bot侧栏' });
    expect(tilesOf(within(rail).getByRole('img', { name: `${groupName}头像` }))).toEqual({ count: '3', drawn: 2, placeholders: 1 });
    expectLocalDefinitions(rail);
    expect(within(rail).getByRole('img', { name: `${starName}头像` })).toHaveAttribute('data-shape', 'star');
    await user.click(screen.getByRole('button', { name: '折叠或展开侧栏' }));
    const chatRow = screen.getByRole('button', { name: `打开 Bot ${starName}` }).closest('.qb-bot-row');
    expect(chatRow.querySelector('.bt-mark')).toHaveAttribute('data-shape', 'star');
    expect(chatRow.querySelector('.qb-group-avatar')).toBeNull();
  });

  it('新建群聊后侧栏、顶部胶囊与开始会话页立即按所选成员拼接', async () => {
    const user = userEvent.setup();
    await connect(user);
    const name = '拼接头像群';
    await user.click(screen.getByRole('button', { name: '新建群聊' }));
    const dialog = screen.getByRole('dialog', { name: '新建群聊' });
    await user.type(within(dialog).getByLabelText('群聊名字'), name);
    await user.click(within(dialog).getByLabelText(`选择成员 ${starName}`));
    await user.click(within(dialog).getByRole('button', { name: '加载更多 Bot' }));
    await user.click(await within(dialog).findByLabelText(`选择成员 ${bunnyName}`));
    await user.click(within(dialog).getByRole('button', { name: '创建群聊' }));
    await screen.findByRole('button', { name: `打开 Bot ${name}` });
    expect(tilesOf(sidebarCollage(name))).toEqual({ count: '2', drawn: 2, placeholders: 0 });
    expect(shapesOf(sidebarCollage(name)).sort()).toEqual(['bunny', 'star']);
    expect(tilesOf(pillCollage(name))).toEqual({ count: '2', drawn: 2, placeholders: 0 });
    await screen.findByRole('button', { name: '开始对话' });
    const start = document.querySelector('.qb-session-start');
    const startMark = within(start).getByRole('img', { name: `${name}头像` });
    expect(collage(start)).toBe(startMark);
    expect(tilesOf(startMark)).toEqual({ count: '2', drawn: 2, placeholders: 0 });
    expectLocalDefinitions(start);
    expect(start.querySelector('.bt-mark')).toBeNull();
    expect(within(start).queryByRole('button', { name: '重试欢迎初始化' })).toBeNull();
  });

  it('保存群成员后，侧栏、顶部胶囊与属性面板的拼接头像随最新成员更新', async () => {
    const user = userEvent.setup();
    await connect(user);
    await user.click(screen.getByRole('button', { name: `打开 Bot ${groupName}` }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).toBeInTheDocument());
    await waitFor(() => expect(tilesOf(sidebarCollage())).toEqual({ count: '3', drawn: 3, placeholders: 0 }));
    fireEvent.contextMenu(screen.getByRole('button', { name: `打开 Bot ${groupName}` }), { clientX: 160, clientY: 240 });
    await user.click(screen.getByRole('menuitem', { name: '群成员…' }));
    const dialog = await screen.findByRole('dialog', { name: '群成员' });
    await within(dialog).findByLabelText(`保留成员 ${starName}`);
    await user.click(within(dialog).getByRole('button', { name: '加载更多 Bot' }));
    await user.click(await within(dialog).findByLabelText(`添加成员 ${whaleName}`));
    await user.click(within(dialog).getByLabelText(`保留成员 ${bunnyName}`));
    await user.click(within(dialog).getByRole('button', { name: '保存成员' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '群成员' })).toBeNull());
    // The declarative update keeps star, drops bunny and the archived member, adds whale.
    await waitFor(() => expect(shapesOf(sidebarCollage())).toEqual(['star', 'whale']));
    expect(tilesOf(sidebarCollage())).toEqual({ count: '2', drawn: 2, placeholders: 0 });
    expectLocalDefinitions(sidebarCollage());
    await waitFor(() => expect(shapesOf(pillCollage())).toEqual(['star', 'whale']));
    await user.click(screen.getByRole('button', { name: `${groupName} 属性` }));
    const panel = await screen.findByRole('complementary', { name: '群聊属性' });
    await waitFor(() => expect(within(panel).getByRole('img', { name: `${whaleName}头像` })).toBeInTheDocument());
    expect(within(panel).queryByRole('img', { name: `${bunnyName}头像` })).toBeNull();
    await waitFor(() => expect(shapesOf(within(panel).getByRole('img', { name: `${groupName}头像` }))).toEqual(['star', 'whale']));
    expect(new Set(ids(document.body)).size).toBe(ids(document.body).length);
  });

  it('权威名录中的恶意头像字段被拦截为中性占位，零脚本注入', async () => {
    const roster = { members: [
      { botId: 'agent_hostile_a', name: '外来甲', avatar: { shape: HOSTILE, color: 'blue' }, archived: false },
      { botId: 'agent_hostile_b', name: '外来乙', avatar: { shape: 'bunny', color: HOSTILE }, archived: false },
      { botId: 'agent_mock_a_star', name: starName, avatar: { shape: HOSTILE, color: HOSTILE }, archived: false },
    ] };
    server.use(http.get(/\/api\/bots\/[^/]+\/members$/, ({ request }) => {
      if (decodeURIComponent(new URL(request.url).pathname.split('/')[3]) !== groupId) return undefined;
      return HttpResponse.json(roster, { headers: { 'X-QoderBot-Revision': request.headers.get('X-QoderBot-Revision') } });
    }));
    const user = userEvent.setup();
    await connect(user);
    await user.click(screen.getByRole('button', { name: `打开 Bot ${groupName}` }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息' })).toBeInTheDocument());
    await waitFor(() => expect(tilesOf(sidebarCollage())).toEqual({ count: '3', drawn: 1, placeholders: 2 }));
    // The two unknown members stay neutral placeholders; the third resolves to the loaded
    // Bot's whitelisted avatar, never to the hostile roster field.
    expect(shapesOf(sidebarCollage())).toEqual([null, null, 'star']);
    expectLocalDefinitions(sidebarCollage());
    expect(tilesOf(pillCollage())).toEqual({ count: '3', drawn: 1, placeholders: 2 });
    expect(document.body.innerHTML.includes(HOSTILE)).toBe(false);
    expect(globalThis.__x).toBeUndefined();
  });
});
