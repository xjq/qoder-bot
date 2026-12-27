import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { apiRequest } from '../api.js';
import { ConfigDialog } from '../components/ConfigDialog.jsx';
import { UpdateDialog } from '../components/UpdateDialog.jsx';

afterEach(() => vi.unstubAllGlobals());

const state = (patch = {}) => ({ state: 'idle', currentVersion: '0.1.0', version: null, progress: null, errorCode: null, ...patch });
const ok = data => ({ ok: true, data });

it.each([
  ['/api/desktop/update', 'GET', undefined, 'getUpdateState'],
  ['/api/desktop/update/check', 'POST', {}, 'checkForUpdates'],
  ['/api/desktop/update/install', 'POST', {}, 'installUpdate'],
])('桌面 %s %s 只映射固定更新入口且不访问 HTTP BFF', async (path, method, body, operation) => {
  const call = vi.fn(async () => ok(state()));
  const fetch = vi.fn(() => { throw new Error('不得访问 HTTP BFF'); });
  vi.stubGlobal('qoderbot', { [operation]: call });
  vi.stubGlobal('fetch', fetch);
  expect(await apiRequest(path, { method, body })).toEqual(state());
  expect(call).toHaveBeenCalledWith({}, { requestId: expect.any(String), revision: undefined });
  expect(fetch).not.toHaveBeenCalled();
});

it.each([
  ['/api/desktop/update', 'GET'],
  ['/api/desktop/update/check', 'POST'],
  ['/api/desktop/update/install', 'POST'],
])('服务器形态 %s %s 明确 UNSUPPORTED 且不发网络请求', async (path, method) => {
  vi.stubGlobal('qoderbot', undefined);
  const fetch = vi.fn(() => { throw new Error('服务器 BFF 不提供更新路径'); });
  vi.stubGlobal('fetch', fetch);
  const error = await apiRequest(path, { method, body: method === 'POST' ? {} : undefined }).catch(value => value);
  expect(error).toMatchObject({ code: 'UNSUPPORTED', status: 404, retryable: false });
  expect(fetch).not.toHaveBeenCalled();
});

it('未知更新子路径与非对象请求体在桌面分流被拒绝', async () => {
  const call = vi.fn();
  vi.stubGlobal('qoderbot', { getUpdateState: call, checkForUpdates: call, installUpdate: call });
  for (const [path, method, body] of [
    ['/api/desktop/update/other', 'POST', {}],
    ['/api/desktop/update', 'POST', {}],
    ['/api/desktop/update/check', 'GET', undefined],
    ['/api/desktop/update/check', 'POST', 'evil'],
  ]) {
    const error = await apiRequest(path, { method, body }).catch(value => value);
    expect(error).toMatchObject({ code: 'INVALID_INPUT', status: 400 });
  }
  expect(call).not.toHaveBeenCalled();
});

const okState = (patch = {}) => ({ ok: true, data: state(patch) });

it('桌面更新小窗打开时只读取本机更新状态：downloaded 态不自动检查，可直接重启安装', async () => {
  const getUpdateState = vi.fn(async () => okState({ state: 'downloaded', version: '0.2.0', progress: 100 }));
  const checkForUpdates = vi.fn(async () => okState({ state: 'checking' }));
  const installUpdate = vi.fn(async () => okState({ state: 'installing', version: '0.2.0', progress: 100 }));
  vi.stubGlobal('qoderbot', { getUpdateState, checkForUpdates, installUpdate });
  const onClose = vi.fn();
  render(<UpdateDialog onClose={onClose} />);
  const dialog = await screen.findByRole('dialog', { name: '应用更新' });
  expect(within(dialog).getByText(/当前版本 0\.1\.0，新版本 0\.2\.0/)).toBeInTheDocument();
  expect(within(dialog).getByText(/新版本已下载并通过 sha512 校验/)).toBeInTheDocument();
  expect(within(dialog).getByText(/SmartScreen/)).toBeInTheDocument();
  expect(checkForUpdates).not.toHaveBeenCalled();
  expect(installUpdate).not.toHaveBeenCalled();
  await userEvent.click(within(dialog).getByRole('button', { name: '重启安装新版本' }));
  await waitFor(() => expect(installUpdate).toHaveBeenCalledWith({}, { requestId: expect.any(String), revision: undefined }));
  expect(checkForUpdates).not.toHaveBeenCalled();
  await userEvent.click(within(dialog).getByRole('button', { name: '关闭对话框' }));
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('桌面小窗的「检查更新」走 checkForUpdates，错误态展示脱敏文案且不提供重启安装', async () => {
  const checkForUpdates = vi.fn(async () => okState({ state: 'checking' }));
  const getUpdateState = vi.fn(async () => okState({ state: 'error', errorCode: 'UPDATE_CHECKSUM_MISMATCH' }));
  vi.stubGlobal('qoderbot', { getUpdateState, checkForUpdates, installUpdate: vi.fn() });
  render(<UpdateDialog onClose={vi.fn()} />);
  expect(await screen.findByText(/更新包 sha512 校验失败，已拒绝安装。/)).toBeInTheDocument();
  // 更新状态自身的错误只以脱敏文案呈现，原始错误码不外露。
  expect(screen.queryByText(/UPDATE_CHECKSUM_MISMATCH/)).toBeNull();
  expect(screen.queryByRole('button', { name: '重启安装新版本' })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: '检查更新' }));
  await waitFor(() => expect(checkForUpdates).toHaveBeenCalledWith({}, { requestId: expect.any(String), revision: undefined }));
});

it('桌面 IPC 读取失败时展示原始错误文案，不回退到 HTTP BFF', async () => {
  const fetch = vi.fn(() => { throw new Error('不得访问 HTTP BFF'); });
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('qoderbot', { getUpdateState: vi.fn(async () => { throw new Error('update bridge offline'); }), checkForUpdates: vi.fn(), installUpdate: vi.fn() });
  render(<UpdateDialog onClose={vi.fn()} />);
  // 桥接异常经 apiRequest 归一为脱敏的安全错误，不回显原始消息。
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(screen.queryByText(/update bridge offline/)).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it('未连接的强制连接弹窗在桌面端仍保留应用更新入口', async () => {
  const getUpdateState = vi.fn(async () => okState({ state: 'idle' }));
  vi.stubGlobal('qoderbot', { getUpdateState, checkForUpdates: vi.fn(), installUpdate: vi.fn() });
  render(<ConfigDialog configured={false} onSubmit={vi.fn()} />);
  await waitFor(() => expect(screen.getByRole('heading', { name: '应用更新' })).toBeInTheDocument());
  expect(screen.getByRole('button', { name: '检查更新' })).toBeInTheDocument();
});

it('已连接的「更新 PAT」小窗与服务器形态均不渲染应用更新区', () => {
  vi.stubGlobal('qoderbot', undefined);
  render(<ConfigDialog configured onSubmit={vi.fn()} onClose={vi.fn()} />);
  expect(screen.queryByText(/应用更新/)).toBeNull();
  expect(screen.queryByRole('button', { name: '检查更新' })).toBeNull();
});
