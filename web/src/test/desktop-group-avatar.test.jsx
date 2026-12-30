import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { createHash, randomUUID } from 'node:crypto';

import { createBusinessRuntime } from '../../../server/runtime.mjs';
import { openPatCache } from '../../../server/cache-store.mjs';
import { createQcaClient } from '../../../server/qca-client.mjs';
import { createDesktopCredentials } from '../../../desktop/src/credentials.mjs';
import { installBusinessIpc } from '../../../desktop/src/ipc.mjs';
import { cloudAgent, mockCloud } from '../../../server/test/helpers.mjs';
import App from '../App.jsx';
import { avatarMarkup } from '../avatar.js';

// Issue #136: the group collage of the desktop client. The real renderer App on top of the real
// preload bridge, the real restricted IPC and the real shared runtime, against a simulated QCA, on
// both platform markers. The renderer has no HTTP at all here, so every read and write behind a
// collage is proven to cross the fixed IPC operations. The collage itself is covered by
// group-avatar-ui.test.jsx; this file is the desktop chain around it.
const root = resolve(process.cwd(), '..');
const PLATFORMS = ['win32', 'darwin'];
afterEach(() => vi.unstubAllGlobals());

const chat = (id, name, shape, color) => cloudAgent(id, { name: `qoderbot_${name}`, description: JSON.stringify({ shape, color }) });
const star = chat('agent_star', '星星助手', 'star', 'blue');
const bunny = chat('agent_bunny', '灵感兔', 'bunny', 'orange');
const whale = chat('agent_whale', '备选鲸', 'whale', 'cyan');
const retired = chat('agent_retired', '退休猫', 'kitty', 'gray');
// A group created before Issue #134: its cloud description still holds the avatar it was created
// with (gem/violet) and it carries the historical `qoderbot_` name prefix.
const legacyGroup = cloudAgent('agent_group_old', {
  name: 'qoderbot_研发群', description: '{"shape":"gem","color":"violet"}', version: 3,
  tools: [{ type: 'agent_toolset_20260401' }], metadata: { qoderbot_group_v1: 'enabled' },
  multiagent: { type: 'coordinator', agents: [{ type: 'agent', id: 'agent_star', version: 1 }, { type: 'agent', id: 'agent_retired', version: 1 }] },
});

async function boot(platform) {
  const cloud = mockCloud();
  // The archived member is left out of the Bot list, so the group's list summary has no avatar
  // for it; the authoritative roster brings it back.
  cloud.state.agents.push(star, bunny, whale, { ...retired, archived_at: '2026-02-01T00:00:00Z' }, legacyGroup);
  const directory = await mkdtemp(join(tmpdir(), 'qoderbot-renderer-group-avatar-'));
  const runtime = createBusinessRuntime({
    credentials: createDesktopCredentials({ directory: join(directory, 'secure'), safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: text => Buffer.from([...Buffer.from(text)].map(byte => byte ^ 0xa5)),
      decryptString: buffer => Buffer.from([...buffer].map(byte => byte ^ 0xa5)).toString(),
    } }),
    openCache: pat => openPatCache({ cacheDir: join(directory, 'cache'), pat }),
    clientFor: (pat, signal, timeoutMs) => createQcaClient({ pat, signal, timeoutMs, fetchImpl: cloud.fetch, baseUrl: 'https://api.qoder.com/api/v1/cloud' }),
    randomUUID, hashPrompt: text => createHash('sha256').update(text).digest('hex'),
  });
  // A recording seam on the real runtime: every group-creation input the renderer sends.
  const inputs = [];
  const execute = runtime.execute.bind(runtime);
  runtime.execute = (method, input, options) => {
    if (method === 'createGroupBot') inputs.push(input);
    return execute(method, input, options);
  };
  const window = new EventEmitter();
  window.isDestroyed = () => false;
  window.webContents = new EventEmitter();
  window.webContents.isDestroyed = () => false;
  window.webContents.mainFrame = { url: 'http://127.0.0.1:8080/' };
  const renderer = new EventEmitter();
  window.webContents.send = (channel, payload) => renderer.emit(channel, {}, structuredClone(payload));
  const handlers = new Map();
  const ipcMain = { handle: (channel, handler) => handlers.set(channel, handler), removeHandler: channel => handlers.delete(channel) };
  const ipc = installBusinessIpc({ ipcMain, runtime, getWindow: () => window, origin: 'http://127.0.0.1:8080' });
  onTestFinished(async () => {
    ipc.close();
    await runtime.shutdown();
    await rm(directory, { recursive: true, force: true });
  });
  const invoke = (channel, payload) => handlers.get(channel)({ sender: window.webContents, senderFrame: window.webContents.mainFrame }, structuredClone(payload));
  const preload = await readFile(join(root, 'desktop/src/preload.cjs'), 'utf8');
  runInNewContext(preload, { require: () => ({ contextBridge: { exposeInMainWorld: (_name, bridge) => vi.stubGlobal('qoderbot', bridge) },
    ipcRenderer: { invoke, on: (channel, listener) => renderer.on(channel, listener), removeListener: (channel, listener) => renderer.removeListener(channel, listener) } }),
    window: { addEventListener() {} }, document: { documentElement: { dataset: {} } }, process: { platform } });
  // Zero HTTP fallback: any request the renderer tried to send itself would fail the test.
  const forbiddenFetch = vi.fn(() => { throw new Error('Renderer must not access HTTP or QCA'); });
  vi.stubGlobal('fetch', forbiddenFetch);
  return { cloud, inputs, forbiddenFetch };
}

async function connect(user) {
  render(<App />);
  await user.type(await screen.findByLabelText('Qoder PAT'), 'synthetic-ipc-pat');
  await user.click(screen.getByRole('button', { name: '连接', exact: true }));
  await screen.findByRole('button', { name: '打开 Bot 研发群' });
}

const collage = container => container.querySelector('.qb-group-avatar');
const tilesOf = mark => ({ count: mark.getAttribute('data-tiles'),
  drawn: mark.querySelectorAll('.qb-group-avatar-tile').length,
  placeholders: mark.querySelectorAll('.qb-group-avatar-fallback').length });
const sidebar = () => screen.getByRole('complementary', { name: 'Bot侧栏' });
const sidebarCollage = () => within(sidebar()).getByRole('img', { name: '研发群头像' });
const pillCollage = () => collage(screen.getByRole('button', { name: '研发群 属性' }));
const agentWrites = cloud => cloud.state.calls.filter(call => call.method === 'POST' && call.path === '/agents');

// The fixture characters as the DOM serialises them, ids neutralised.
const FIXTURES = [['star', star], ['bunny', bunny], ['whale', whale], ['kitty', retired]].map(([name, agent]) => {
  const holder = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  holder.innerHTML = avatarMarkup(JSON.parse(agent.description), 'ID');
  return [name, holder.innerHTML];
});
// Which fixture character each tile shows, in roster order; null is a neutral placeholder.
function shapesOf(mark) {
  return [...mark.querySelectorAll('.qb-group-avatar-tile, .qb-group-avatar-fallback')].map(tile => {
    const svg = tile.querySelector('svg');
    if (!svg) return null;
    const markup = svg.innerHTML.replace(/group[a-zA-Z0-9_-]*_t\d+/g, 'ID');
    return FIXTURES.find(([, reference]) => reference === markup)?.[0] ?? '?';
  });
}
const expectLocalDefinitions = container => {
  for (const svg of container.querySelectorAll('.qb-group-avatar-tile svg')) {
    const own = [...svg.querySelectorAll('[id]')].map(element => element.id);
    const references = [...svg.querySelectorAll('[mask], [clip-path], [fill]')].flatMap(element => ['mask', 'clip-path', 'fill']
      .map(attribute => element.getAttribute(attribute))).filter(value => value?.startsWith('url(#'));
    for (const reference of references) expect(own).toContain(reference.slice(5, -1));
  }
};

it.each(PLATFORMS)('桌面端 %s：新建群聊没有头像选择器，预览随勾选实时拼接，经 IPC 创建时提交体不带 avatar', async platform => {
  const { cloud, inputs, forbiddenFetch } = await boot(platform);
  const user = userEvent.setup();
  await connect(user);
  expect(globalThis.qoderbot.createGroupBot).toBeTypeOf('function');

  await user.click(screen.getByRole('button', { name: '新建群聊' }));
  const dialog = screen.getByRole('dialog', { name: '新建群聊' });
  expect(within(dialog).queryByRole('button', { name: /^头像形状/ })).toBeNull();
  expect(within(dialog).queryByRole('button', { name: /^头像颜色/ })).toBeNull();
  expect(within(dialog).getByText('群聊头像由成员头像自动拼接')).toBeInTheDocument();
  const preview = () => within(dialog).getByRole('img', { name: `${screen.getByLabelText('群聊名字').value.trim() || '新群聊'}头像` });
  expect(tilesOf(preview())).toEqual({ count: '0', drawn: 0, placeholders: 0 });
  expect(within(dialog).queryByText('头像与颜色')).toBeNull();
  await user.type(within(dialog).getByLabelText('群聊名字'), '周末计划群');
  expect(within(dialog).queryByRole('img', { name: '新群聊头像' })).toBeNull();
  // 勾选、取消、再勾选：只有拼接头像随之变化。
  await user.click(within(dialog).getByLabelText('选择成员 星星助手'));
  expect(tilesOf(preview())).toEqual({ count: '1', drawn: 1, placeholders: 0 });
  await user.click(within(dialog).getByLabelText('选择成员 星星助手'));
  expect(tilesOf(preview())).toEqual({ count: '0', drawn: 0, placeholders: 0 });
  await user.click(within(dialog).getByLabelText('选择成员 星星助手'));
  await user.click(within(dialog).getByLabelText('选择成员 灵感兔'));
  expect(tilesOf(preview())).toEqual({ count: '2', drawn: 2, placeholders: 0 });
  expect(shapesOf(preview())).toEqual(['star', 'bunny']);
  expectLocalDefinitions(dialog);

  await user.click(within(dialog).getByRole('button', { name: '创建群聊' }));
  await screen.findByRole('button', { name: '打开 Bot 周末计划群' });
  // One creation crossed the IPC, without an avatar; upstream wrote the default description.
  expect(inputs).toHaveLength(1);
  expect(inputs[0]).not.toHaveProperty('avatar');
  expect(inputs[0]).not.toHaveProperty('modelId');
  expect(inputs[0]).toMatchObject({ name: '周末计划群', members: ['agent_star', 'agent_bunny'], operationId: expect.any(String) });
  const writes = agentWrites(cloud);
  expect(writes).toHaveLength(1);
  expect(writes[0].body.name).toBe('qoder-group_周末计划群');
  expect(JSON.parse(writes[0].body.description)).toEqual({ shape: 'star', color: 'blue', group: null });

  // The new group shows as the collage of the two members it was created from.
  expect(tilesOf(within(sidebar()).getByRole('img', { name: '周末计划群头像' }))).toEqual({ count: '2', drawn: 2, placeholders: 0 });
  expect(shapesOf(within(sidebar()).getByRole('img', { name: '周末计划群头像' }))).toEqual(['star', 'bunny']);
  await screen.findByRole('button', { name: '开始对话' });
  const start = document.querySelector('.qb-session-start');
  const startMark = within(start).getByRole('img', { name: '周末计划群头像' });
  expect(collage(start)).toBe(startMark);
  expect(tilesOf(startMark)).toEqual({ count: '2', drawn: 2, placeholders: 0 });
  expectLocalDefinitions(start);
  expect(start.querySelector('.bt-mark')).toBeNull();
  expect(forbiddenFetch).not.toHaveBeenCalled();
});

it('桌面端 darwin：历史群聊忽略云端旧头像，侧栏（展开/折叠）、顶栏胶囊、属性面板与开始会话页均为成员拼接', async () => {
  const { cloud, forbiddenFetch } = await boot('darwin');
  const user = userEvent.setup();
  await connect(user);

  // The cloud description of this group still holds a self-chosen gem/violet avatar: it is never
  // rendered. The archived member has no avatar in the list summary, so it is a neutral
  // placeholder until the authoritative roster arrives.
  const row = screen.getByRole('button', { name: '打开 Bot 研发群' }).closest('.qb-bot-row');
  const mark = within(row).getByRole('img', { name: '研发群头像' });
  expect(collage(row)).toBe(mark);
  expect(tilesOf(mark)).toEqual({ count: '2', drawn: 1, placeholders: 1 });
  expect(shapesOf(mark)).toEqual(['star', null]);
  expect(mark.querySelector('[data-shape="gem"]')).toBeNull();
  expectLocalDefinitions(mark);
  const chatRow = screen.getByRole('button', { name: '打开 Bot 星星助手' }).closest('.qb-bot-row');
  expect(chatRow.querySelector('.bt-mark')).toHaveAttribute('data-shape', 'star');
  expect(chatRow.querySelector('.qb-group-avatar')).toBeNull();
  expect(cloud.state.agents.find(agent => agent.id === 'agent_group_old').description.includes('gem')).toBe(true);

  await user.click(screen.getByRole('button', { name: '打开 Bot 研发群' }));
  await screen.findByRole('button', { name: '开始对话' });
  expect(pillCollage()).toHaveAttribute('aria-hidden', 'true');
  expectLocalDefinitions(screen.getByRole('button', { name: '研发群 属性' }));
  const start = document.querySelector('.qb-session-start');
  const startMark = within(start).getByRole('img', { name: '研发群头像' });
  expect(collage(start)).toBe(startMark);
  expect(tilesOf(startMark)).toEqual({ count: '2', drawn: 2, placeholders: 0 });
  expect(shapesOf(startMark)).toEqual(['star', 'kitty']);

  // The authoritative roster fills the archived member's real avatar in every place.
  await waitFor(() => expect(tilesOf(pillCollage())).toEqual({ count: '2', drawn: 2, placeholders: 0 }));
  await waitFor(() => expect(tilesOf(sidebarCollage())).toEqual({ count: '2', drawn: 2, placeholders: 0 }));
  expect(shapesOf(sidebarCollage())).toEqual(['star', 'kitty']);

  // Collapsed sidebar: the rail shows the same collage.
  await user.click(screen.getByRole('button', { name: '折叠或展开侧栏' }));
  expect(tilesOf(sidebarCollage())).toEqual({ count: '2', drawn: 2, placeholders: 0 });
  expectLocalDefinitions(sidebar());
  await user.click(screen.getByRole('button', { name: '折叠或展开侧栏' }));
  expect(screen.getByRole('button', { name: '打开 Bot 星星助手' }).closest('.qb-bot-row').querySelector('.bt-mark')).toHaveAttribute('data-shape', 'star');

  // Properties panel: the header is the collage; member rows keep their single avatar.
  await user.click(screen.getByRole('button', { name: '研发群 属性' }));
  const panel = await screen.findByRole('complementary', { name: '群聊属性' });
  const hero = within(panel).getByRole('img', { name: '研发群头像' });
  expect(collage(panel)).toBe(hero);
  expect(tilesOf(hero)).toEqual({ count: '2', drawn: 2, placeholders: 0 });
  expectLocalDefinitions(hero);
  await within(panel).findByRole('img', { name: '退休猫头像' });
  expect(within(panel).getByRole('img', { name: '退休猫头像' }).closest('.bt-mark')).toHaveAttribute('data-shape', 'kitty');
  expect(within(panel).getByRole('img', { name: '星星助手头像' }).closest('.bt-mark')).toHaveAttribute('data-shape', 'star');
  expect(panel.querySelector('[data-shape="gem"]')).toBeNull();
  expect(forbiddenFetch).not.toHaveBeenCalled();
});

it('桌面端 win32：保存群成员后，侧栏、顶栏胶囊、属性面板与开始会话页的拼接头像随最新成员更新', async () => {
  const { cloud, forbiddenFetch } = await boot('win32');
  const user = userEvent.setup();
  await connect(user);
  await user.click(screen.getByRole('button', { name: '打开 Bot 研发群' }));
  await screen.findByRole('button', { name: '开始对话' });
  await waitFor(() => expect(tilesOf(sidebarCollage())).toEqual({ count: '2', drawn: 2, placeholders: 0 }));

  fireEvent.contextMenu(screen.getByRole('button', { name: `打开 Bot 研发群` }), { clientX: 160, clientY: 240 });
  await user.click(screen.getByRole('menuitem', { name: '群成员…' }));
  const dialog = await screen.findByRole('dialog', { name: '群成员' });
  await within(dialog).findByLabelText('保留成员 星星助手');
  // An archived member has no checkbox: it keeps its single avatar and leaves with the next save.
  expect(within(dialog).getByRole('img', { name: '退休猫头像' }).closest('.bt-mark')).toHaveAttribute('data-shape', 'kitty');
  expect(within(dialog).queryByLabelText('保留成员 退休猫')).toBeNull();
  await user.click(within(dialog).getByLabelText('添加成员 备选鲸'));
  await user.click(within(dialog).getByRole('button', { name: '保存成员' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '群成员' })).toBeNull());
  // The declarative update keeps 星星助手, drops the archived 退休猫 and adds 备选鲸.
  await waitFor(() => expect(shapesOf(sidebarCollage())).toEqual(['star', 'whale']));
  expect(tilesOf(sidebarCollage())).toEqual({ count: '2', drawn: 2, placeholders: 0 });
  expectLocalDefinitions(sidebar());
  await waitFor(() => expect(shapesOf(pillCollage())).toEqual(['star', 'whale']));
  await waitFor(() => expect(shapesOf(within(document.querySelector('.qb-session-start')).getByRole('img', { name: '研发群头像' }))).toEqual(['star', 'whale']));
  await user.click(screen.getByRole('button', { name: '研发群 属性' }));
  const panel = await screen.findByRole('complementary', { name: '群聊属性' });
  await waitFor(() => expect(within(panel).getByRole('img', { name: '备选鲸头像' })).toBeInTheDocument());
  expect(within(panel).queryByRole('img', { name: '退休猫头像' })).toBeNull();
  await waitFor(() => expect(shapesOf(within(panel).getByRole('img', { name: '研发群头像' }))).toEqual(['star', 'whale']));
  // The member write changed the roster only: the group description still carries the old
  // inert avatar and was never rewritten.
  const groupWrites = cloud.state.calls.filter(call => call.method === 'POST' && call.path === '/agents/agent_group_old');
  expect(groupWrites).toHaveLength(1);
  expect(groupWrites[0].body).not.toHaveProperty('description');
  expect(JSON.parse(cloud.state.agents.find(agent => agent.id === 'agent_group_old').description)).toEqual({ shape: 'gem', color: 'violet' });
  expect(new Set([...document.body.querySelectorAll('[id]')].map(element => element.id)).size).toBe(document.body.querySelectorAll('[id]').length);
  expect(forbiddenFetch).not.toHaveBeenCalled();
});
