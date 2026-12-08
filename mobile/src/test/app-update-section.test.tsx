// D407 (Issue #27): pure presentational update block + ConfigScreen optional slot.
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { AppUpdateSection } from '../components/AppUpdateSection';
import { ConfigScreen } from '../screens/ConfigScreen';
import type { UpdateState } from '../business/app-update';

const candidate = {
  versionName: '0.2.0',
  versionCode: 3,
  sizeBytes: 80_000_000,
  manifest: { versionCode: 3, url: 'https://api.github.com/repos/xjq/qoder-bot/releases/assets/12345', sha256: 'cd'.repeat(32) },
};

function state(patch: Partial<UpdateState>): UpdateState {
  return { phase: 'idle', candidate: null, error: null, upToDate: false, ...patch };
}

function setup(s: UpdateState, handlers = { onCheck: jest.fn(), onConfirmDownload: jest.fn(), onConfirmInstall: jest.fn() }) {
  render(<AppUpdateSection state={s} versionName="0.1.0" versionCode={2} {...handlers} />);
  return handlers;
}

test('展示当前版本名与版本号', () => {
  setup(state({}));
  expect(screen.getByText('当前版本 0.1.0（2）')).toBeTruthy();
});

test('idle 未检查时提供检查更新按钮并触发 onCheck', () => {
  const h = setup(state({}));
  fireEvent.press(screen.getByRole('button', { name: '检查更新' }));
  expect(h.onCheck).toHaveBeenCalledTimes(1);
});

test('upToDate 显示已是最新且按钮为重新检查', () => {
  setup(state({ upToDate: true }));
  expect(screen.getByText('已是最新版本')).toBeTruthy();
  expect(screen.getByRole('button', { name: '重新检查' })).toBeTruthy();
});

test('checking/downloading/verifying 以相位文案呈现且无百分比、按钮禁用', () => {
  for (const phase of ['checking', 'downloading', 'verifying'] as const) {
    const { unmount } = render(<AppUpdateSection state={state({ phase })} versionName="0.1.0" versionCode={2}
      onCheck={jest.fn()} onConfirmDownload={jest.fn()} onConfirmInstall={jest.fn()} />);
    const label = phase === 'checking' ? '正在检查更新…' : phase === 'downloading' ? '正在下载更新…' : '正在校验更新包…';
    expect(screen.getByText(label)).toBeTruthy();
    expect(screen.queryByText(/%/)).toBeNull();
    expect(screen.getByRole('button', { name: '检查更新' })).toBeDisabled();
    unmount();
  }
});

test('available 展示新版本信息并以下载更新触发 confirmDownload（确认门槛一）', () => {
  const h = setup(state({ phase: 'available', candidate }));
  expect(screen.getByText('发现新版本 0.2.0（3）')).toBeTruthy();
  expect(screen.getByText('大小 80.0 MB')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: '下载更新' }));
  expect(h.onConfirmDownload).toHaveBeenCalledTimes(1);
  expect(h.onConfirmInstall).not.toHaveBeenCalled();
});

test('ready 以安装更新触发 confirmInstall（确认门槛二）', () => {
  const h = setup(state({ phase: 'ready', candidate }));
  fireEvent.press(screen.getByRole('button', { name: '安装更新' }));
  expect(h.onConfirmInstall).toHaveBeenCalledTimes(1);
  expect(h.onConfirmDownload).not.toHaveBeenCalled();
});

test('installing 终态显示已交接系统安装器', () => {
  setup(state({ phase: 'installing', candidate }));
  expect(screen.getByText('已交由系统安装器处理')).toBeTruthy();
});

test('failed 展示已脱敏静态文案并可重新检查，不泄露原始错误', () => {
  const h = setup(state({ phase: 'failed', error: { code: 'UPDATE_HASH_MISMATCH', message: '更新包校验失败，已删除' } }));
  const alert = screen.getByText('更新包校验失败，已删除');
  expect(alert.props.accessibilityRole).toBe('alert');
  fireEvent.press(screen.getByRole('button', { name: '重新检查' }));
  expect(h.onCheck).toHaveBeenCalledTimes(1);
});

test('sizeBytes 缺失时不渲染大小行', () => {
  setup(state({ phase: 'available', candidate: { ...candidate, sizeBytes: null } }));
  expect(screen.queryByText(/大小/)).toBeNull();
});

describe('ConfigScreen 可选 slot 保持纯展示', () => {
  const base = { onConnect: jest.fn(async () => true), configured: true, onDisconnect: jest.fn(), busy: false, error: null };
  test('传入 updateSection 时原样渲染', () => {
    render(<ConfigScreen {...base} updateSection={<AppUpdateSection state={state({})} versionName="0.1.0" versionCode={2}
      onCheck={jest.fn()} onConfirmDownload={jest.fn()} onConfirmInstall={jest.fn()} />} />);
    expect(screen.getByText('应用更新')).toBeTruthy();
  });
  test('未传入时不渲染更新区块（iOS 零入口）', () => {
    render(<ConfigScreen {...base} />);
    expect(screen.queryByText('应用更新')).toBeNull();
  });
});