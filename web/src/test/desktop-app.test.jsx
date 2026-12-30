import { afterEach, expect, it, vi } from 'vitest';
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
import { LIST_PEER_BOTS_TOOL, SEND_BOT_MESSAGE_TOOL } from '../../../server/bot-format.mjs';
import { createDesktopCredentials } from '../../../desktop/src/credentials.mjs';
import { installBusinessIpc } from '../../../desktop/src/ipc.mjs';
import App from '../App.jsx';

const root = resolve(process.cwd(), '..');
afterEach(() => vi.unstubAllGlobals());

it('真实界面通过preload和受限IPC完成配置、历史、两轮聊天与断开', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'qoderbot-renderer-ipc-'));
  // Issue #148: a current single-chat Agent already declares the relay tools, so sending
  // makes no legacy tool-upgrade write (exactly the two message POSTs below).
  const agent = { id: 'agent_test', name: 'qoderbot_桌面助手', description: '{"shape":"star","color":"blue"}', model: 'auto', version: 1, archived_at: null, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
    tools: [{ type: 'agent_toolset_20260401' }, LIST_PEER_BOTS_TOOL, SEND_BOT_MESSAGE_TOOL] };
  const session = { id: 'session_test', agent, environment_id: 'env_test', status: 'idle', archived_at: null, metadata: {}, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' };
  const messages = [];
  const subscribers = new Set();
  const calls = [];
  const page = data => Response.json({ data, has_more: false, next_page: null, first_id: data[0]?.id ?? null, last_id: data.at(-1)?.id ?? null });
  const fetchImpl = async (url, options) => {
    const path = new URL(url).pathname.replace('/api/v1/cloud', '');
    calls.push({ path, method: options.method });
    if (path === '/agents') return page([agent]);
    if (path === '/environments') return page([{ id: 'env_test', name: 'qoder-bot-env', config: { type: 'cloud' }, archived_at: null }]);
    if (path === '/sessions') return page([session]);
    if (path === '/agents/agent_test') return Response.json(agent);
    if (path === '/sessions/session_test') return Response.json(session);
    if (path === '/sessions/session_test/events/stream') {
      let stream;
      return new Response(new ReadableStream({ start(controller) { stream = controller; subscribers.add(controller); }, cancel() { subscribers.delete(stream); } }), { headers: { 'Content-Type': 'text/event-stream' } });
    }
    if (path === '/sessions/session_test/events' && options.method === 'GET') return page([...messages].reverse());
    if (path === '/sessions/session_test/events' && options.method === 'POST') {
      const text = JSON.parse(options.body).events[0].content[0].text;
      const user = { id: `user_${messages.length}`, type: 'user.message', content: [{ type: 'text', text }], created_at: '2026-01-01T00:00:00Z' };
      const answer = { id: `answer_${messages.length}`, type: 'agent.message', content: [{ type: 'text', text: `桌面回复：${text}` }], created_at: '2026-01-01T00:00:01Z' };
      messages.push(user, answer);
      for (const controller of subscribers) {
        for (const event of [user, answer, { id: `idle_${messages.length}`, type: 'session.status_idle' }]) controller.enqueue(new TextEncoder().encode(`id: ${event.id}\ndata: ${JSON.stringify(event)}\n\n`));
      }
      return page([user]);
    }
    throw new Error('Unexpected synthetic cloud request');
  };
  const runtime = createBusinessRuntime({
    credentials: createDesktopCredentials({ directory: join(directory, 'secure'), safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: text => Buffer.from([...Buffer.from(text)].map(byte => byte ^ 0xa5)),
      decryptString: buffer => Buffer.from([...buffer].map(byte => byte ^ 0xa5)).toString(),
    } }),
    openCache: pat => openPatCache({ cacheDir: join(directory, 'cache'), pat }),
    clientFor: (pat, signal, timeoutMs) => createQcaClient({ pat, signal, timeoutMs, fetchImpl }),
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
  const invoke = (channel, payload) => handlers.get(channel)({ sender: window.webContents, senderFrame: window.webContents.mainFrame }, structuredClone(payload));
  const preload = await readFile(join(root, 'desktop/src/preload.cjs'), 'utf8');
  runInNewContext(preload, { require: () => ({ contextBridge: { exposeInMainWorld: (_name, bridge) => vi.stubGlobal('qoderbot', bridge) },
    ipcRenderer: { invoke, on: (channel, listener) => renderer.on(channel, listener), removeListener: (channel, listener) => renderer.removeListener(channel, listener) } }),
    window: { addEventListener() {} }, document: { documentElement: { dataset: {} } }, process: { platform: 'win32' } });
  const forbiddenFetch = vi.fn(() => { throw new Error('Renderer must not access HTTP or QCA'); });
  vi.stubGlobal('fetch', forbiddenFetch);
  let unmount;
  try {
    ({ unmount } = render(<App />));
    expect(await screen.findByText(/系统保护加密/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Qoder PAT'), 'synthetic-ipc-pat');
    await userEvent.click(screen.getByRole('button', { name: '连接', exact: true }));
    await userEvent.click(await screen.findByRole('button', { name: '打开 Bot 桌面助手' }));
    const composer = await screen.findByRole('textbox', { name: '消息' });
    await waitFor(() => expect(composer).not.toBeDisabled());
    for (const text of ['第一轮', '第二轮']) {
      await userEvent.type(composer, text);
      await userEvent.click(screen.getByRole('button', { name: '发送' }));
      expect(await within(screen.getByRole('log', { name: '聊天消息' })).findByText(`桌面回复：${text}`)).toBeInTheDocument();
      await waitFor(() => expect(composer).not.toBeDisabled());
    }
    await userEvent.click(screen.getByRole('button', { name: '设置' }));
    await userEvent.click(screen.getByRole('menuitem', { name: '更新 PAT' }));
    expect(screen.getByLabelText('Qoder PAT')).toHaveValue('');
    await userEvent.click(screen.getByRole('button', { name: '关闭对话框' }));
    await userEvent.click(screen.getByRole('button', { name: '设置' }));
    expect(screen.getByRole('menuitem', { name: '检查更新' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('menuitem', { name: '断开连接' }));
    expect(await screen.findByLabelText('Qoder PAT')).toHaveValue('');
    expect(screen.queryByText('桌面回复：第一轮')).toBeNull();
    expect(forbiddenFetch).not.toHaveBeenCalled();
    expect(calls.filter(call => call.method === 'POST')).toHaveLength(2);
  } finally {
    unmount?.();
    ipc.close();
    await runtime.shutdown();
    await rm(directory, { recursive: true, force: true });
  }
});
