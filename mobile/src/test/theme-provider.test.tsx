// 主题状态源与设置页「外观」分区回归（Issue #108）。
// 本套件注入内存偏好存储，expo-sqlite 仅满足模块导入链，不被实际调用。
jest.mock('expo-sqlite', () => ({ openDatabaseSync: jest.fn(() => { throw new Error('unused: store injected'); }) }));

import React from 'react';
import { AccessibilityInfo, StatusBar, Text, useColorScheme } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../theme/ThemeProvider';
import type { ThemePrefStore } from '../theme/preferences';
import { AppearanceSection } from '../components/AppearanceSection';
import { ConfigScreen } from '../screens/ConfigScreen';
import { DEFAULT_PREFERENCES, type ThemePreferences } from '../theme/resolver';
import { useTheme } from '../ui/tokens';

function fakeStore(initial: Partial<ThemePreferences> = {}, writable = true) {
  let value: ThemePreferences = { ...DEFAULT_PREFERENCES, ...initial };
  const store: ThemePrefStore & { save: jest.Mock; load: jest.Mock } = {
    load: jest.fn(() => ({ value, corrupted: false })),
    save: jest.fn((next: ThemePreferences) => {
      if (!writable) return false;
      value = next;
      return true;
    }),
  };
  return store;
}

function Probe() {
  const theme = useTheme();
  return <Text>{`${theme.mode}|${theme.static}|${theme.saved}|${theme.preferences.appearance}|${theme.preferences.motion}`}</Text>;
}

const statusBar = () => screen.UNSAFE_root.findAllByType(StatusBar)[0];

afterEach(() => {
  jest.mocked(useColorScheme).mockReturnValue('light');
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
});

describe('ThemeProvider 组合本地偏好与系统信号', () => {
  test('启动同步读取安装级偏好；StatusBar 与画布色随模式切换', async () => {
    const store = fakeStore({ appearance: 'dark' });
    render(<ThemeProvider store={store}><Probe /></ThemeProvider>);
    expect(store.load).toHaveBeenCalledTimes(1);
    expect(screen.getByText('dark|false|true|dark|system')).toBeOnTheScreen();
    expect(statusBar().props.barStyle).toBe('light-content');
    expect(statusBar().props.backgroundColor).toBe('#171716');
    await act(async () => undefined);
  });

  test('系统深浅仅影响跟随系统模式；显式浅色/深色不受系统影响', async () => {
    jest.mocked(useColorScheme).mockReturnValue('dark');
    const view = render(<ThemeProvider store={fakeStore()}><Probe /></ThemeProvider>);
    expect(screen.getByText('dark|false|true|system|system')).toBeOnTheScreen();
    expect(statusBar().props.backgroundColor).toBe('#171716');
    view.unmount();
    render(<ThemeProvider store={fakeStore({ appearance: 'light' })}><Probe /></ThemeProvider>);
    expect(screen.getByText('light|false|true|light|system')).toBeOnTheScreen();
    expect(statusBar().props.backgroundColor).toBe('#FFFFFF');
    await act(async () => undefined);
  });

  test('系统减少动态效果生效时进入静态模式；订阅在卸载时解除', async () => {
    jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);
    const remove = jest.fn();
    jest.mocked(AccessibilityInfo.addEventListener).mockImplementationOnce(((_event: string, handler: (value: boolean) => void) => {
      handler(true);
      return { remove };
    }) as never);
    const view = render(<ThemeProvider store={fakeStore()}><Probe /></ThemeProvider>);
    await act(async () => undefined);
    expect(screen.getByText('light|true|true|system|system')).toBeOnTheScreen();
    view.unmount();
    expect(remove).toHaveBeenCalled();
  });

  test('切换外观即时持久化且不重建子树（会话/草稿宿主保持挂载）', async () => {
    const store = fakeStore();
    let mounted = 0;
    function Host() {
      React.useEffect(() => { mounted++; return () => { mounted--; }; }, []);
      return <AppearanceSection />;
    }
    render(<ThemeProvider store={store}><Host /></ThemeProvider>);
    fireEvent.press(screen.getByRole('radio', { name: '深色' }));
    expect(store.save).toHaveBeenCalledWith({ ...DEFAULT_PREFERENCES, appearance: 'dark' });
    expect(mounted).toBe(1);
    fireEvent.press(screen.getByRole('radio', { name: '关闭动效' }));
    expect(store.save).toHaveBeenLastCalledWith({ ...DEFAULT_PREFERENCES, appearance: 'dark', motion: 'off' });
    expect(mounted).toBe(1);
    await act(async () => undefined);
  });

  test('写入失败如实透出 saved=false，当次选择仍生效', async () => {
    const store = fakeStore({}, false);
    render(<ThemeProvider store={store}><AppearanceSection /></ThemeProvider>);
    fireEvent.press(screen.getByRole('radio', { name: '深色' }));
    expect(screen.getByRole('radio', { name: '深色' })).toBeChecked();
    expect(screen.getByRole('alert')).toHaveTextContent('外观偏好未能写入本地存储，本次选择仅在当前会话有效。');
    await act(async () => undefined);
  });
});

describe('AppearanceSection 分段控件', () => {
  test('外观三档与动效两档以 radio 呈现，选中态可访问', () => {
    const view = render(<ThemeProvider store={fakeStore()}><AppearanceSection /></ThemeProvider>);
    const groups = view.UNSAFE_root.findAll((node: { type: unknown; props: { accessibilityRole?: string } }) => typeof node.type === 'string' && node.props.accessibilityRole === 'radiogroup');
    expect(groups.map((node: { props: { accessibilityLabel?: string } }) => node.props.accessibilityLabel)).toEqual(['外观模式', '动态效果']);
    expect(screen.getAllByRole('radio')).toHaveLength(5);
    expect(screen.getAllByRole('radio', { name: '跟随系统' })).toHaveLength(2);
    expect(screen.getByRole('radio', { name: '浅色' })).not.toBeChecked();
    expect(screen.getAllByRole('radio', { name: '跟随系统' })[0]).toBeChecked();
  });

  test('系统已开启减少动态效果时展示说明文案', async () => {
    jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);
    render(<ThemeProvider store={fakeStore()}><AppearanceSection /></ThemeProvider>);
    await act(async () => undefined);
    expect(screen.getByText('系统已开启「减少动态效果」，当前以静态模式显示。')).toBeOnTheScreen();
  });

  test('设置页无论是否已连接都渲染外观分区，且位于更新区块之前', () => {
    const base = { busy: false, error: null, onConnect: jest.fn(), onDisconnect: jest.fn() };
    const insets = { top: 24, right: 0, bottom: 34, left: 0 };
    const view = render(
      <SafeAreaInsetsContext.Provider value={insets}>
        <ThemeProvider store={fakeStore()}>
          <ConfigScreen {...base} configured={false} updateSection={<Text>update-slot</Text>} />
        </ThemeProvider>
      </SafeAreaInsetsContext.Provider>,
    );
    expect(screen.getByText('外观')).toBeOnTheScreen();
    expect(screen.getByText('连接配置')).toBeOnTheScreen();
    const texts = view.UNSAFE_root.findAllByType(Text).map((node: { props: { children?: unknown } }) => node.props.children);
    expect(texts.indexOf('外观')).toBeLessThan(texts.indexOf('update-slot'));
    expect(screen.getByRole('radio', { name: '深色' })).toBeOnTheScreen();
    view.unmount();
    render(
      <SafeAreaInsetsContext.Provider value={insets}>
        <ThemeProvider store={fakeStore()}>
          <ConfigScreen {...base} configured onConnect={jest.fn()} />
        </ThemeProvider>
      </SafeAreaInsetsContext.Provider>,
    );
    expect(screen.getByText('外观')).toBeOnTheScreen();
    expect(screen.getByRole('radio', { name: '深色' })).toBeOnTheScreen();
  });
});