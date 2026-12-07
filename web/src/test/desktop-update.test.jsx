import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { apiRequest } from '../api.js';
import { ConfigDialog } from '../components/ConfigDialog.jsx';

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

it('桌面设置显示应用更新区，downloaded 态可确认重启安装', async () => {
  const getUpdateState = vi.fn(async () => ok(state({ state: 'downloaded', version: '0.2.0', progress: 100 })));
  const installUpdate = vi.fn(async () => ok(state({ state: 'installing', version: '0.2.0', progress: 100 })));
  vi.stubGlobal('qoderbot', { getUpdateState, checkForUpdates: vi.fn(), installUpdate });
  render(<ConfigDialog configured onSubmit={vi.fn()} onClose={vi.fn()} />);
  await waitFor(() => expect(screen.getByText(/应用更新/)).toBeTruthy());
  expect(screen.getByText(/当前版本 0\.1\.0，新版本 0\.2\.0/)).toBeTruthy();
  expect(screen.getByText(/SmartScreen/)).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: '重启安装新版本' }));
  await waitFor(() => expect(installUpdate).toHaveBeenCalledWith({}, { requestId: expect.any(String), revision: undefined }));
});

it('桌面检查更新按钮走 checkForUpdates，错误态展示脱敏文案', async () => {
  const checkForUpdates = vi.fn(async () => ok(state({ state: 'checking' })));
  const getUpdateState = vi.fn(async () => ok(state({ state: 'error', errorCode: 'UPDATE_CHECKSUM_MISMATCH' })));
  vi.stubGlobal('qoderbot', { getUpdateState, checkForUpdates, installUpdate: vi.fn() });
  render(<ConfigDialog configured onSubmit={vi.fn()} onClose={vi.fn()} />);
  await waitFor(() => expect(screen.getByText(/更新包 sha512 校验失败，已拒绝安装。/)).toBeTruthy());
  expect(screen.queryByRole('button', { name: '重启安装新版本' })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: '检查更新' }));
  await waitFor(() => expect(checkForUpdates).toHaveBeenCalled());
});

it('服务器形态设置不渲染应用更新区', async () => {
  vi.stubGlobal('qoderbot', undefined);
  render(<ConfigDialog configured onSubmit={vi.fn()} onClose={vi.fn()} />);
  expect(screen.queryByText(/应用更新/)).toBeNull();
  expect(screen.queryByRole('button', { name: '检查更新' })).toBeNull();
});