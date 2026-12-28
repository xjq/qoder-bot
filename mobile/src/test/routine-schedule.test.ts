// Issue #127: display-only formatters of the properties panel.
import { formatContextWindow, formatNextRun, formatRoutineSchedule } from '../business/routine-schedule';

describe('定时任务与上下文显示辅助函数', () => {
  test('上下文窗口按 K/M 缩写，非法或缺失返回 null', () => {
    expect(formatContextWindow(1000000)).toBe('1M');
    expect(formatContextWindow(204000)).toBe('204K');
    expect(formatContextWindow(1500)).toBe('1.5K');
    expect(formatContextWindow(512)).toBe('512');
    expect(formatContextWindow(null)).toBeNull();
    expect(formatContextWindow(undefined)).toBeNull();
    expect(formatContextWindow(0)).toBeNull();
    expect(formatContextWindow(-5)).toBeNull();
  });

  test('常见 5 位 Cron 转为中文摘要，复杂表达式保持原样并附带时区', () => {
    expect(formatRoutineSchedule('0 9 * * *', 'Asia/Shanghai')).toBe('每天 09:00 · Asia/Shanghai');
    expect(formatRoutineSchedule('0 18 * * 5', 'Asia/Shanghai')).toBe('每周五 18:00 · Asia/Shanghai');
    expect(formatRoutineSchedule('15 8 * * 1-5', 'UTC')).toBe('工作日 08:15 · UTC');
    expect(formatRoutineSchedule('0 0 1 * *', '')).toBe('每月 1 日 00:00');
    expect(formatRoutineSchedule('*/5 * * * *', '')).toBe('每 5 分钟');
    expect(formatRoutineSchedule('0 */2 * * *', '')).toBe('每 2 小时');
    expect(formatRoutineSchedule('30 4 1,15 * 0', 'UTC')).toBe('30 4 1,15 * 0 · UTC');
    expect(formatRoutineSchedule('', '')).toBe('周期未知');
    expect(formatRoutineSchedule('0 99 * * *', '')).toBe('0 99 * * *');
  });

  test('不在本地编造下次执行时间：暂停、缺失或非法时间戳如实提示', () => {
    expect(formatNextRun({ enabled: false, upcomingRunsAt: [], timezone: '' })).toBe('已暂停');
    expect(formatNextRun({ enabled: true, upcomingRunsAt: [], timezone: '' })).toBe('下次执行时间未知');
    expect(formatNextRun({ enabled: true, upcomingRunsAt: ['not-a-time'], timezone: '' })).toBe('下次执行时间未知');
    expect(formatNextRun(null)).toBe('');
    expect(formatNextRun({ enabled: true, upcomingRunsAt: ['2030-01-01T00:00:00Z'], timezone: 'UTC' })).toMatch(/^下次：/);
  });

  test('设备或引擎不支持的时区回退为云端原值', () => {
    const format = jest.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => { throw new RangeError('unsupported time zone'); });
    try {
      expect(formatNextRun({ enabled: true, upcomingRunsAt: ['2030-01-01T00:00:00Z'], timezone: 'Mars/Olympus' })).toBe('下次：2030-01-01T00:00:00Z');
    } finally { format.mockRestore(); }
  });
});
