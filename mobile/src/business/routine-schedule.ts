// Issue #127: display-only formatters for the Bot properties panel, mirroring
// web/src/routine-schedule.js. Nothing here invents cloud run times: a missing or invalid
// timestamp stays "unknown" and a paused routine says so.
import type { Routine } from './types';

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];

function pad2(value: number) {
  return String(value).padStart(2, '0');
}

export function formatContextWindow(tokens: number | null | undefined): string | null {
  if (!Number.isSafeInteger(tokens) || (tokens ?? 0) <= 0) return null;
  const value = tokens as number;
  if (value >= 1000000 && value % 1000000 === 0) return `${value / 1000000}M`;
  if (value >= 1000000) return `${+(value / 1000000).toFixed(1)}M`;
  if (value >= 1000 && value % 1000 === 0) return `${value / 1000}K`;
  if (value >= 1000) return `${+(value / 1000).toFixed(1)}K`;
  return String(value);
}

// Display-only formatter for standard 5-field cron schedules; complex expressions stay literal.
export function formatRoutineSchedule(cron: string, timezone: string): string {
  const parts = typeof cron === 'string' ? cron.trim().split(/\s+/) : [];
  let summary = typeof cron === 'string' && cron.trim() ? cron.trim() : '周期未知';
  if (parts.length === 5) {
    const [min, hour, dom, month, dow] = parts;
    const isNum = (text: string) => /^\d+$/.test(text);
    const minute = isNum(min) ? Number(min) : null;
    const hr = isNum(hour) ? Number(hour) : null;
    const validTime = minute !== null && minute <= 59 && hr !== null && hr <= 23;
    const everyHour = /^\*\/(\d+)$/.exec(hour);
    const everyMinute = /^\*\/(\d+)$/.exec(min);
    if (validTime && month === '*') {
      const time = `${pad2(hr as number)}:${pad2(minute as number)}`;
      if (dom === '*' && dow === '*') summary = `每天 ${time}`;
      else if (dom === '*' && dow === '1-5') summary = `工作日 ${time}`;
      else if (dom === '*' && /^[0-7]$/.test(dow)) summary = `每${WEEKDAYS[Number(dow)]} ${time}`;
      else if (isNum(dom) && Number(dom) >= 1 && Number(dom) <= 31 && dow === '*') summary = `每月 ${Number(dom)} 日 ${time}`;
    } else if (everyMinute && hour === '*' && dom === '*' && month === '*' && dow === '*') {
      summary = `每 ${everyMinute[1]} 分钟`;
    } else if (minute !== null && minute <= 59 && everyHour && dom === '*' && month === '*' && dow === '*') {
      summary = `每 ${everyHour[1]} 小时`;
    }
  }
  return timezone ? `${summary} · ${timezone}` : summary;
}

// Never invent cloud run times locally: only format timestamps explicitly returned by the cloud.
export function formatNextRun(routine: Pick<Routine, 'enabled' | 'upcomingRunsAt' | 'timezone'> | null | undefined): string {
  if (!routine) return '';
  if (!routine.enabled) return '已暂停';
  const next = Array.isArray(routine.upcomingRunsAt) ? routine.upcomingRunsAt[0] : null;
  if (typeof next !== 'string' || !Number.isFinite(Date.parse(next))) return '下次执行时间未知';
  try {
    // The device or Hermes engine may reject the time zone: fall back to the literal cloud value.
    const formatter = new Intl.DateTimeFormat('zh-CN', {
      ...(routine.timezone ? { timeZone: routine.timezone } : {}),
      month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
    });
    return `下次：${formatter.format(new Date(next))}`;
  } catch {
    return `下次：${next}`;
  }
}
