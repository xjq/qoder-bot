import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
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
import { AVATAR_COLORS, AVATAR_SHAPES, avatarColorCss, normalizeAvatar } from '../avatar.js';
import { geometricAvatarMarkup } from '../bot-avatars.js';

// Issue #147: the geometric Bot avatar (Issue #138) of the desktop client on both platform markers.
// The real renderer App on top of the real preload bridge, the real restricted IPC and the real
// shared runtime, against a simulated QCA. The desktop shell loads the Web build as it is, so the
// production code of desktop/src needed no change for the new avatars; this file proves the whole
// chain around them: an existing Bot in every place its avatar shows, and a Bot created through
// the dialog with a non-default shape and color. The renderer has no HTTP at all here.
const root = resolve(process.cwd(), '..');
const PLATFORMS = ['win32', 'darwin'];
const SVG_NS = 'http://www.w3.org/2000/svg';
afterEach(() => vi.unstubAllGlobals());

const chat = (id, name, shape, color) => cloudAgent(id, { name: `qoderbot_${name}`, description: JSON.stringify({ shape, color }) });
// The default look, the curl silhouette in the one color that draws its curl in white, and the
// palette whose primary slot is a gradient.
const star = chat('agent_star', '星星助手', 'star', 'blue');
const curl = chat('agent_curl', '卷卷助手', 'squircle', 'black');
const aurora = chat('agent_aurora', '极光助手', 'gem', 'aurora');
const FIXTURES = [['star', '星星助手', star], ['squircle', '卷卷助手', curl], ['gem', '极光助手', aurora]];

async function boot(platform) {
  const cloud = mockCloud();
  cloud.state.agents.push(star, curl, aurora);
  const directory = await mkdtemp(join(tmpdir(), 'qoderbot-renderer-bot-avatar-'));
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
  // A recording seam on the real runtime: every Bot creation the renderer sends.
  const inputs = [];
  const execute = runtime.execute.bind(runtime);
  runtime.execute = (method, input, options) => {
    if (method === 'createBot') inputs.push(input);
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
  await screen.findByRole('button', { name: '打开 Bot 星星助手' });
}

// The inner markup of one avatar, its own id neutralised. The aurora gradient keeps its `g` suffix
// so it stays distinct from the clipPath.
const neutralised = svg => svg.innerHTML
  .replace(/avatar[a-zA-Z0-9_-]*g(?=["')])/g, 'IDg')
  .replace(/avatar[a-zA-Z0-9_-]*/g, 'ID');
const expectedMarkup = (shape, color) => {
  const holder = document.createElementNS(SVG_NS, 'svg');
  holder.innerHTML = geometricAvatarMarkup(shape, color, 'ID');
  return holder.innerHTML;
};

// A Bot mark is the geometric avatar of its cloud description, drawn in a 100×100 box by the
// brand face (four ellipses) with local definitions it references only itself; no mask cuts the
// eyes and no ink variable of the old characters is left.
const expectGeometric = (mark, shape, color) => {
  expect(mark).toHaveAttribute('data-shape', shape);
  const svg = mark.querySelector(':scope > svg');
  expect(svg.getAttribute('viewBox')).toBe('0 0 100 100');
  expect(neutralised(svg)).toBe(expectedMarkup(shape, color));
  expect(svg.querySelectorAll('ellipse')).toHaveLength(4);
  for (const eye of svg.querySelectorAll('ellipse')) expect(eye.getAttribute('transform')).toMatch(/^rotate\(10 /);
  expect(svg.querySelector('mask')).toBeNull();
  expect(svg.innerHTML).not.toContain('var(--bt-ink-');
  const own = [...svg.querySelectorAll('[id]')].map(element => element.id);
  expect(new Set(own).size).toBe(own.length);
  const references = [...svg.querySelectorAll('[clip-path], [fill]')].flatMap(element => ['clip-path', 'fill']
    .map(attribute => element.getAttribute(attribute))).filter(value => value?.startsWith('url(#'));
  for (const reference of references) expect(own).toContain(reference.slice(5, -1));
  return svg;
};
const avatarOf = (container, label) => within(container).getByRole('img', { name: label });
const markOf = (container, label) => avatarOf(container, label).closest('.bt-mark');
// The pill's avatar is decorative next to the Bot's name, so it has no label of its own.
const pillMark = name => screen.getByRole('button', { name: `${name} 属性` }).querySelector('.qb-bot-pill .bt-mark');
const sidebar = () => screen.getByRole('complementary', { name: 'Bot侧栏' });
const rowOf = name => screen.getByRole('button', { name: `打开 Bot ${name}` }).closest('.qb-bot-row');
const sessionStart = () => document.querySelector('.qb-session-start');
// Every id on the page, ring masks included: two SVGs must never resolve each other's definitions.
const expectUniqueIds = () => {
  const ids = [...document.body.querySelectorAll('[id]')].map(element => element.id);
  expect(new Set(ids).size).toBe(ids.length);
};
const agentWrites = cloud => cloud.state.calls.filter(call => call.method === 'POST' && call.path === '/agents');

it.each(PLATFORMS)('桌面端 %s：既有单聊 Bot 在侧栏展开/折叠、顶栏胶囊、开始会话页与属性面板中渲染新版几何头像', async platform => {
  const { forbiddenFetch } = await boot(platform);
  const user = userEvent.setup();
  await connect(user);

  // Sidebar, expanded: every chat Bot shows the avatar its cloud description names.
  for (const [shape, name, agent] of FIXTURES) {
    const [look] = [JSON.parse(agent.description)];
    expectGeometric(markOf(rowOf(name), `${name}头像`), look.shape, look.color);
  }
  // The three looks this file cares about.
  // The curl silhouette in black draws its forehead curl in white; the aurora palette replaces the
  // primary slot with its three-stop gradient; the default star is electric blue.
  const curlSvg = expectGeometric(markOf(rowOf('卷卷助手'), '卷卷助手头像'), 'squircle', 'black');
  expect(curlSvg.innerHTML).toContain('fill="#32323F"');
  expect(curlSvg.innerHTML).toContain('stroke="#FFFFFF" stroke-width="30"');
  const auroraSvg = expectGeometric(markOf(rowOf('极光助手'), '极光助手头像'), 'gem', 'aurora');
  expect(auroraSvg.innerHTML).toContain('gradientUnits="userSpaceOnUse"');
  expect([...auroraSvg.querySelectorAll('stop')].map(stop => [stop.getAttribute('offset'), stop.getAttribute('stop-color')]))
    .toEqual([['0%', '#85FB72'], ['47%', '#00E1BC'], ['100%', '#2188FF']]);
  expect(auroraSvg.querySelector('[fill="#00DDBF"]')).toBeNull();
  expect(expectGeometric(markOf(rowOf('星星助手'), '星星助手头像'), 'star', 'blue').innerHTML).toContain('fill="#2456FF"');
  expectUniqueIds();

  // Each Bot's own page: the pill in the top bar and the start page under it.
  for (const [shape, name, agent] of FIXTURES) {
    const { color } = JSON.parse(agent.description);
    await user.click(screen.getByRole('button', { name: `打开 Bot ${name}` }));
    await screen.findByRole('button', { name: '开始对话' });
    expectGeometric(pillMark(name), shape, color);
    expectGeometric(markOf(sessionStart(), `${name}头像`), shape, color);
    expectUniqueIds();
  }

  // Collapsed rail: the same avatars, without the names.
  await user.click(screen.getByRole('button', { name: '折叠或展开侧栏' }));
  for (const [shape, name, agent] of FIXTURES) {
    expectGeometric(markOf(rowOf(name), `${name}头像`), shape, JSON.parse(agent.description).color);
  }
  expectUniqueIds();

  // Properties panel of the Bot that is selected: its header and nothing but the geometric mark.
  await user.click(screen.getByRole('button', { name: '极光助手 属性' }));
  const panel = await screen.findByRole('complementary', { name: 'Bot 属性' });
  expectGeometric(markOf(panel, '极光助手头像'), 'gem', 'aurora');
  expect(panel.querySelector('[data-shape="star"]')).toBeNull();
  expectUniqueIds();
  expect(forbiddenFetch).not.toHaveBeenCalled();
});

it.each(PLATFORMS)('桌面端 %s：新建 Bot 弹窗的选择器、实时预览与经 IPC 创建后的侧栏及主工作区', async platform => {
  const { cloud, inputs, forbiddenFetch } = await boot(platform);
  const user = userEvent.setup();
  await connect(user);
  await user.click(screen.getByRole('button', { name: '新建 Bot' }));
  const dialog = screen.getByRole('dialog', { name: '新建 Bot' });

  // The picker: twenty shapes, each the geometric silhouette ring around the geometric avatar in
  // the selected color, and twelve colors with the new palettes.
  const shapes = within(dialog).getAllByRole('button', { name: /^头像形状 / });
  expect(shapes.map(button => button.getAttribute('aria-label').slice(5))).toEqual([...AVATAR_SHAPES]);
  for (const button of shapes) {
    const shape = button.getAttribute('aria-label').slice(5);
    expect(button.querySelector('.bt-mark')).toHaveAttribute('aria-label', shape);
    expectGeometric(button.querySelector('.bt-mark'), shape, 'blue');
    const ring = button.querySelector('svg.bt-ring');
    expect(ring.getAttribute('viewBox')).toBe('0 0 100 100');
    // The ring is the silhouette's complete outline, hollowed by that same outline.
    // The ring is the silhouette's outline: every closed part of the shape, each drawn twice (the
    // hollowing mask and the stroked ring), with no paint layer and no brand face.
    const outlines = [...ring.querySelectorAll('path')].map(path => path.getAttribute('d'));
    expect(outlines.length).toBeGreaterThan(1);
    expect(new Set(outlines).size).toBe(outlines.length / 2);
    expect(ring.querySelectorAll('ellipse, clipPath, linearGradient')).toHaveLength(0);
  }
  const colors = within(dialog).getAllByRole('button', { name: /^头像颜色 / });
  expect(colors.map(button => button.getAttribute('aria-label').slice(5))).toEqual([...AVATAR_COLORS]);
  for (const button of colors) {
    const color = button.getAttribute('aria-label').slice(5);
    const reference = document.createElement('span');
    reference.style.background = avatarColorCss(color);
    expect(button.querySelector('span').getAttribute('style')).toBe(reference.getAttribute('style'));
  }
  expect(avatarColorCss('green')).toBe('#2ADB5C');
  expect(avatarColorCss('blue')).toBe('#2456FF');
  expect(avatarColorCss('aurora')).toBe('linear-gradient(135deg,#85FB72 0%,#00E1BC 47%,#2188FF 100%)');
  expectUniqueIds();

  // Pick a non-default shape and color: the preview, and every shape, follow at once.
  await user.click(within(dialog).getByRole('button', { name: '头像形状 squircle' }));
  await user.click(within(dialog).getByRole('button', { name: '头像颜色 aurora' }));
  expect(within(dialog).getByRole('button', { name: '头像形状 squircle' })).toHaveAttribute('aria-pressed', 'true');
  expect(within(dialog).getByRole('button', { name: '头像颜色 aurora' })).toHaveAttribute('aria-pressed', 'true');
  const preview = () => dialog.querySelector('.bt-create-preview .bt-mark');
  expectGeometric(preview(), 'squircle', 'aurora');
  for (const button of within(dialog).getAllByRole('button', { name: /^头像形状 / })) {
    expectGeometric(button.querySelector('.bt-mark'), button.getAttribute('aria-label').slice(5), 'aurora');
  }
  expectUniqueIds();

  await user.type(within(dialog).getByLabelText('Bot名字'), '新卷');
  await user.click(within(dialog).getByRole('button', { name: '创建' }));
  await screen.findByRole('button', { name: '打开 Bot 新卷' });

  // The creation crossed the IPC with the chosen look; upstream wrote it into the description.
  expect(inputs).toHaveLength(1);
  expect(inputs[0].avatar).toEqual({ shape: 'squircle', color: 'aurora' });
  expect(normalizeAvatar(inputs[0].avatar)).toEqual({ shape: 'squircle', color: 'aurora' });
  const writes = agentWrites(cloud);
  expect(writes).toHaveLength(1);
  expect(JSON.parse(writes[0].body.description)).toEqual({ shape: 'squircle', color: 'aurora', group: null });

  // The new Bot is selected at once: the sidebar, the pill of the workspace opened on it and its
  // properties panel all show the chosen avatar.
  expectGeometric(markOf(rowOf('新卷'), '新卷头像'), 'squircle', 'aurora');
  expectGeometric(pillMark('新卷'), 'squircle', 'aurora');
  await user.click(screen.getByRole('button', { name: '新卷 属性' }));
  const panel = await screen.findByRole('complementary', { name: 'Bot 属性' });
  expectGeometric(markOf(panel, '新卷头像'), 'squircle', 'aurora');
  expectUniqueIds();
  expect(forbiddenFetch).not.toHaveBeenCalled();
});
