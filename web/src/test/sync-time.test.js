import { describe, expect, it } from 'vitest';
import { relativeSyncTime } from '../sync-time.js';

const now = Date.parse('2026-11-06T10:00:00Z');
const ago = ms => new Date(now - ms).toISOString();

describe('relativeSyncTime', () => {
  it.each([
    [0, '刚刚'],
    [59_000, '刚刚'],
    [60_000, '1分钟前'],
    [5 * 60_000, '5分钟前'],
    [59 * 60_000, '59分钟前'],
    [3_600_000, '1小时前'],
    [3 * 3_600_000, '3小时前'],
    [23 * 3_600_000, '23小时前'],
    [86_400_000, '1天前'],
    [3 * 86_400_000, '3天前'],
    [332 * 86_400_000, '332天前'],
    [-60_000, '刚刚'],
  ])('距今 %sms 显示 %s', (ms, label) => {
    expect(relativeSyncTime(ago(ms), now)).toBe(label);
  });
});