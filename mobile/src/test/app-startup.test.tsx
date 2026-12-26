jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('../business/mobile-owner', () => ({ createMobileOwner: jest.fn() }));
// 主题偏好存储在启动测试中走降级路径（默认外观）：不依赖真实 SQLite 原生模块。
jest.mock('expo-sqlite', () => ({ openDatabaseSync: jest.fn(() => { throw new Error('sqlite unavailable in startup test'); }) }));

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import App from '../../App';
import { createMobileOwner } from '../business/mobile-owner';
import type { ConfigState } from '../business/types';

function startup() {
  let resolve!: (state: ConfigState) => void;
  let reject!: (error: unknown) => void;
  const pending = new Promise<ConfigState>((yes, no) => { resolve = yes; reject = no; });
  const owner = {
    init: jest.fn(() => pending),
    reconcile: jest.fn(() => pending),
    onConfig: jest.fn(() => () => undefined),
    shutdown: jest.fn(async () => undefined),
  };
  (createMobileOwner as jest.Mock).mockReturnValue(owner);
  return { owner, resolve, reject };
}

test('启动等待提示使用 Android 原生支持的文本角色与非打断播报', () => {
  startup();
  render(<App />);
  const waiting = screen.getByText('正在检查并自动恢复连接…');
  expect(waiting.props.accessibilityRole).toBe('text');
  expect(waiting.props.accessibilityLiveRegion).toBe('polite');
});

test('未保存凭据时启动检查完成进入配置页', async () => {
  const { resolve } = startup();
  render(<App />);
  await act(async () => {
    resolve({ configured: false, revision: 'startup-revision', sync: { status: 'none', lastSyncedAt: null } });
  });
  expect(screen.getByText('连接配置')).toBeTruthy();
  expect(screen.getByLabelText('PAT').props.value).toBe('');
  expect(screen.getByRole('button', { name: '验证并连接' })).toBeDisabled();
});

test('启动检查失败仍以原生安全角色显示脱敏状态并可重试', async () => {
  const { owner, reject } = startup();
  render(<App />);
  await act(async () => {
    reject(Object.assign(new Error('private native detail'), { code: 'CACHE_ERROR' }));
  });
  const failure = screen.getByText('连接检查失败：本地缓存异常');
  expect(failure.props.accessibilityRole).toBe('text');
  expect(failure.props.accessibilityLiveRegion).toBe('polite');
  expect(screen.queryByText(/private native detail/)).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: '重试连接检查' }));
  await act(async () => undefined);
  expect(owner.init).toHaveBeenCalledTimes(2);
});
