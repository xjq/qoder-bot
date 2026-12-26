// 原生眨眼空态形象回归（Issue #108 / 设计系统 v0.2.0 §6/§7.3）。
import React from 'react';
import { Animated, AppState } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import Svg, { Path } from 'react-native-svg';
import { WorkspaceMascot } from '../components/WorkspaceMascot';
import { ThemeContext, themeOf } from '../ui/tokens';
import { tokens } from '../theme/resolver';

const BLINK = tokens.motion.blink;
const wrap = (node: React.ReactNode, staticMode = false) => (
  <ThemeContext.Provider value={themeOf(false, { static: staticMode })}>{node}</ThemeContext.Provider>
);

let appStateHandler: ((state: string) => void) | null = null;
let timingSpy: jest.SpyInstance;

// 两眼共享同一个 Animated.Value（同步眨眼）；经 timing 调用捕获该值读取当前缩放。
const eyeValue = () => {
  const call = timingSpy.mock.calls[0];
  return call ? (call[0] as unknown as { __getValue(): number }).__getValue() : 1;
};

beforeEach(() => {
  jest.useFakeTimers();
  appStateHandler = null;
  timingSpy = jest.spyOn(Animated, 'timing');
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
    appStateHandler = handler as (state: string) => void;
    return { remove: jest.fn() };
  });
});

afterEach(() => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('WorkspaceMascot 图形与无障碍', () => {
  test('88×88 原生 SVG：品牌绿本体、黑色卷须与两眼图层；装饰性不可点击且对无障碍隐藏', () => {
    const view = render(wrap(<WorkspaceMascot />));
    const svg = view.UNSAFE_getByType(Svg);
    expect(svg.props.width).toBe(88);
    expect(svg.props.height).toBe(88);
    expect(svg.props.viewBox).toBe('192 192 640 640');
    expect(svg.props.accessible).toBe(false);
    expect(svg.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(svg.props.pointerEvents).toBe('none');
    const paths = view.UNSAFE_getAllByType(Path);
    expect(paths.some(path => path.props.fill === '#2ADB5C')).toBe(true);
    expect(paths.some(path => path.props.stroke === '#000000' && path.props.strokeWidth === 30)).toBe(true);
    // 两眼图层存在且对无障碍隐藏（装饰性元素不参与可访问性树）；只计宿主实例。
    const hostEyes = (testID: string) => view.UNSAFE_root.findAll((node: { type: unknown; props: { testID?: string } }) => typeof node.type === 'string' && node.props.testID === testID);
    expect(hostEyes('mascot-eye-l')).toHaveLength(1);
    expect(hostEyes('mascot-eye-r')).toHaveLength(1);
    expect(screen.queryByTestId('workspace-mascot')).toBeNull();
    expect(screen.getByTestId('workspace-mascot', { includeHiddenElements: true })).toBeTruthy();
    expect(eyeValue()).toBe(1);
  });
});

describe('眨眼调度与静态模式', () => {
  test('非静态模式按 initialDelay 调度首次眨眼，闭合/保持/睁开后回到睁眼并安排下次', () => {
    render(wrap(<WorkspaceMascot random={() => 0.5} />));
    expect(jest.getTimerCount()).toBeGreaterThanOrEqual(1);
    act(() => { jest.advanceTimersByTime(BLINK.initialDelayMs); });
    expect(timingSpy).toHaveBeenCalled();
    // 两眼由同一个 Animated.Value 驱动：全部 timing 调用共享首个值。
    expect(timingSpy.mock.calls.every(call => call[0] === timingSpy.mock.calls[0][0])).toBe(true);
    act(() => { jest.advanceTimersByTime(BLINK.closeMs + 20); });
    expect(eyeValue()).toBeLessThan(0.5);
    act(() => { jest.advanceTimersByTime(BLINK.holdMs + BLINK.openMs + 40); });
    expect(eyeValue()).toBe(1);
    expect(jest.getTimerCount()).toBeGreaterThanOrEqual(1);
  });

  test('静态模式不调度任何定时器且保持睁眼', () => {
    render(wrap(<WorkspaceMascot />, true));
    expect(jest.getTimerCount()).toBe(0);
    expect(timingSpy).not.toHaveBeenCalled();
    act(() => { jest.advanceTimersByTime(10000); });
    expect(eyeValue()).toBe(1);
  });

  test('App 离开 active 立即停止并保持睁眼；回到 active 重新调度', () => {
    render(wrap(<WorkspaceMascot random={() => 0.5} />));
    expect(jest.getTimerCount()).toBeGreaterThanOrEqual(1);
    act(() => { appStateHandler?.('background'); });
    expect(jest.getTimerCount()).toBe(0);
    expect(eyeValue()).toBe(1);
    act(() => { jest.advanceTimersByTime(10000); });
    expect(eyeValue()).toBe(1);
    act(() => { appStateHandler?.('active'); });
    expect(jest.getTimerCount()).toBeGreaterThanOrEqual(1);
  });

  test('卸载清理定时器；20% 概率二连眨由注入随机源驱动', () => {
    const view = render(wrap(<WorkspaceMascot random={() => 0} />));
    act(() => { jest.advanceTimersByTime(BLINK.initialDelayMs); });
    act(() => { jest.advanceTimersByTime(BLINK.closeMs + BLINK.holdMs + BLINK.openMs + 40); });
    // random()=0 < doubleBlinkChance：下一次眨眼在 doubleBlinkGapMs 后而非完整间隔。
    expect(jest.getTimerCount()).toBeGreaterThanOrEqual(1);
    act(() => { jest.advanceTimersByTime(BLINK.doubleBlinkGapMs + BLINK.closeMs + 20); });
    expect(eyeValue()).toBeLessThan(0.5);
    act(() => { jest.advanceTimersByTime(BLINK.holdMs + BLINK.openMs + 60); });
    expect(eyeValue()).toBe(1);
    // 卸载后不得再调度眨眼或驱动动画（Animated 内部去抖帧除外，其回调受 alive 守卫）。
    const callsBefore = timingSpy.mock.calls.length;
    view.unmount();
    act(() => { jest.advanceTimersByTime(10000); });
    expect(timingSpy.mock.calls.length).toBe(callsBefore);
    expect(eyeValue()).toBe(1);
  });
});