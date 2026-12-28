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
import { cloudDeployment, mockCloud, realCatalogEntry } from '../../../server/test/helpers.mjs';
import App from '../App.jsx';

// Issue #127: the real renderer App on top of the real preload bridge and the real restricted IPC
// and shared runtime, against a simulated QCA. The renderer has no HTTP at all here, so every
// request the properties panel makes is proven to cross the fixed IPC operations.
const root = resolve(process.cwd(), '..');
const ULTRA = 'mode-8a8dd030c1ac46eab434e59b9b9a951a';
afterEach(() => vi.unstubAllGlobals());

async function boot() {
  const cloud = mockCloud();
  cloud.state.models.push(realCatalogEntry(ULTRA, '旗舰（Ultra）'));
  cloud.state.deployments.push(cloudDeployment('dep_demo', 'agent_demo', { name: '每日早报' }));
  const directory = await mkdtemp(join(tmpdir(), 'qoderbot-renderer-properties-'));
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
    window: { addEventListener() {} }, document: { documentElement: { dataset: {} } }, process: { platform: 'win32' } });
  const forbiddenFetch = vi.fn(() => { throw new Error('Renderer must not access HTTP or QCA'); });
  vi.stubGlobal('fetch', forbiddenFetch);
  return { cloud, forbiddenFetch };
}

async function connect(user) {
  render(<App />);
  await user.type(await screen.findByLabelText('Qoder PAT'), 'synthetic-ipc-pat');
  await user.click(screen.getByRole('button', { name: '连接', exact: true }));
}

async function openChat(user) {
  await user.click(await screen.findByRole('button', { name: /^打开 Bot / }));
  const composer = await screen.findByRole('textbox', { name: '消息' });
  await waitFor(() => expect(composer).not.toBeDisabled());
  return composer;
}

it('桌面端顶部 Bot 胶囊经受限 IPC 展开属性面板：模型切换、会话热同步与只读核对', async t => {
  const { cloud, forbiddenFetch } = await boot();
  const user = userEvent.setup();
  await connect(user);
  const composer = await openChat(user);
  await user.type(composer, '保留这段草稿');

  const pill = screen.getByRole('button', { name: / 属性$/ });
  expect(pill).toHaveAttribute('aria-expanded', 'false');
  await user.click(pill);
  expect(pill).toHaveAttribute('aria-expanded', 'true');
  const panel = await screen.findByRole('complementary', { name: 'Bot 属性' });
  expect(within(panel).getByText('云端已连接')).toBeInTheDocument();

  // The current model and the catalog come through getBotModel / listModels.
  expect(await within(panel).findByText('Qwen4-Max')).toBeInTheDocument();
  await user.click(within(panel).getByRole('button', { name: '选择模型' }));
  const listbox = within(panel).getByRole('listbox', { name: '可选模型' });
  expect(within(listbox).getAllByText('自动最大上下文 1M')).toHaveLength(2);
  await user.click(within(listbox).getByRole('option', { name: /旗舰（Ultra）/ }));

  expect(await within(panel).findByText('模型已切换并同步至当前会话')).toBeInTheDocument();
  expect(within(panel).getByText('旗舰（Ultra）')).toBeInTheDocument();
  const agentWrites = cloud.state.calls.filter(call => call.method === 'POST' && call.path === '/agents/agent_demo');
  expect(agentWrites).toHaveLength(1);
  expect(agentWrites[0].body.model.id).toBe(ULTRA);
  const sessionWrites = cloud.state.calls.filter(call => call.method === 'POST' && call.path === '/sessions/sess_demo');
  expect(sessionWrites).toHaveLength(1);
  expect(sessionWrites[0].headers.get('x-qoder-beta')).toBe('session-agent-patch-2026-07-21');

  // The renderer never fell back to the HTTP BFF for any of it, and the draft survived.
  expect(forbiddenFetch).not.toHaveBeenCalled();
  expect(composer).toHaveValue('保留这段草稿');

  // Escape from the conversation area (focus inside the main region) closes the panel and hands
  // focus back to the pill.
  composer.focus();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('complementary', { name: 'Bot 属性' })).toBeNull();
  expect(document.activeElement).toBe(pill);
  expect(composer).toHaveValue('保留这段草稿');
});

it('桌面端定时任务经受限 IPC 读取、分页与启停，结果未知走只读核对', async t => {
  const { cloud, forbiddenFetch } = await boot();
  cloud.state.deployments.push(cloudDeployment('dep_second', 'agent_demo', { name: '每周回顾' }));
  const user = userEvent.setup();
  await connect(user);
  await openChat(user);
  await user.click(screen.getByRole('button', { name: / 属性$/ }));
  const panel = await screen.findByRole('complementary', { name: 'Bot 属性' });
  expect(await within(panel).findByText('每日早报')).toBeInTheDocument();
  expect(await within(panel).findByText('每周回顾')).toBeInTheDocument();
  expect(within(panel).getByText('在对话中用自然语言创建或修改定时任务；重新开启仅恢复后续计划，不补跑。')).toBeInTheDocument();
  expect(within(panel).queryByRole('button', { name: /新建定时任务/ })).toBeNull();

  const pause = await within(panel).findByRole('switch', { name: '暂停定时任务 每日早报' });
  expect(pause).toHaveAttribute('aria-checked', 'true');
  // An upstream failure on the write leaves the outcome unknown: only a read-only check follows.
  cloud.hooks.set('POST /deployments/dep_demo/pause', () => cloud.error(502));
  await user.click(pause);
  expect(await within(panel).findByText(/启停结果待确认/)).toBeInTheDocument();
  expect(within(panel).getByRole('button', { name: '核对状态' })).toBeInTheDocument();
  cloud.hooks.delete('POST /deployments/dep_demo/pause');
  await user.click(within(panel).getByRole('button', { name: '核对状态' }));
  // The cloud never applied the pause, so the check reports the change as unconfirmed and the
  // routine stays enabled; the pause itself was sent exactly once.
  expect(await within(panel).findByText('云端状态尚未确认目标变更，请稍后再次核对')).toBeInTheDocument();
  expect(cloud.state.deployments.find(item => item.id === 'dep_demo').status).toBe('active');
  expect(cloud.state.calls.filter(call => call.path === '/deployments/dep_demo/pause')).toHaveLength(1);

  // A clean write on another routine goes through and the switch follows the cloud state.
  await user.click(within(panel).getByRole('switch', { name: '暂停定时任务 每周回顾' }));
  expect(await within(panel).findByText('已暂停定时任务，后续计划不再触发')).toBeInTheDocument();
  expect(cloud.state.deployments.find(item => item.id === 'dep_second').status).toBe('paused');
  expect(within(panel).getByRole('switch', { name: '开启定时任务 每周回顾' })).toHaveAttribute('aria-checked', 'false');
  await user.click(within(panel).getByRole('switch', { name: '开启定时任务 每周回顾' }));
  expect(await within(panel).findByText('已开启定时任务，仅恢复后续计划，不补跑停用期间任务')).toBeInTheDocument();
  expect(cloud.state.deployments.find(item => item.id === 'dep_second').status).toBe('active');
  expect(forbiddenFetch).not.toHaveBeenCalled();
});

it('桌面端缺少任一属性桥接能力时不显示顶部胶囊，也不回退 HTTP', async t => {
  await boot();
  // The shell predates the panel: every other bridge method stays, the eight panel operations are gone.
  const bridge = globalThis.qoderbot;
  vi.stubGlobal('qoderbot', Object.freeze(Object.fromEntries(Object.entries(bridge).filter(([name]) => ![
    'listModels', 'getBotModel', 'updateBotModel', 'checkBotModel', 'listRoutines', 'pauseRoutine', 'resumeRoutine', 'checkRoutine',
  ].includes(name)))));
  const user = userEvent.setup();
  await connect(user);
  await openChat(user);
  expect(screen.queryByRole('button', { name: / 属性$/ })).toBeNull();
  expect(globalThis.fetch).not.toHaveBeenCalled();
});
