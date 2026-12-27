const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];

function pad2(value) {
  return String(value).padStart(2, '0');
}

export function formatContextWindow(tokens) {
  if (!Number.isSafeInteger(tokens) || tokens <= 0) return null;
  if (tokens >= 1000000 && tokens % 1000000 === 0) return `${tokens / 1000000}M`;
  if (tokens >= 1000000) return `${+(tokens / 1000000).toFixed(1)}M`;
  if (tokens >= 1000 && tokens % 1000 === 0) return `${tokens / 1000}K`;
  if (tokens >= 1000) return `${+(tokens / 1000).toFixed(1)}K`;
  return String(tokens);
}

// Display-only formatter for standard 5-field cron schedules; complex expressions stay literal.
export function formatRoutineSchedule(cron, timezone) {
  const parts = typeof cron === 'string' ? cron.trim().split(/\s+/) : [];
  let summary = typeof cron === 'string' && cron.trim() ? cron.trim() : '周期未知';
  if (parts.length === 5) {
    const [min, hour, dom, month, dow] = parts;
    const isNum = text => /^\d+$/.test(text);
    const minute = isNum(min) ? Number(min) : null;
    const hr = isNum(hour) ? Number(hour) : null;
    const validTime = minute !== null && minute <= 59 && hr !== null && hr <= 23;
    if (validTime && month === '*') {
      const time = `${pad2(hr)}:${pad2(minute)}`;
      if (dom === '*' && dow === '*') summary = `每天 ${time}`;
      else if (dom === '*' && dow === '1-5') summary = `工作日 ${time}`;
      else if (dom === '*' && /^[0-7]$/.test(dow)) summary = `每${WEEKDAYS[Number(dow)]} ${time}`;
      else if (isNum(dom) && Number(dom) >= 1 && Number(dom) <= 31 && dow === '*') summary = `每月 ${Number(dom)} 日 ${time}`;
    } else if (/^\*\/(\d+)$/.test(min) && hour === '*' && dom === '*' && month === '*' && dow === '*') {
      summary = `每 ${RegExp.$1} 分钟`;
    } else if (minute !== null && minute <= 59 && /^\*\/(\d+)$/.test(hour) && dom === '*' && month === '*' && dow === '*') {
      summary = `每 ${RegExp.$1} 小时`;
    }
  }
  return timezone ? `${summary} · ${timezone}` : summary;
}

// Never invent cloud run times locally: only format timestamps explicitly returned by the cloud.
export function formatNextRun(routine) {
  if (!routine) return '';
  if (!routine.enabled) return '已暂停';
  const next = Array.isArray(routine.upcomingRunsAt) ? routine.upcomingRunsAt[0] : null;
  if (typeof next !== 'string' || !Number.isFinite(Date.parse(next))) return '下次执行时间未知';
  try {
    const formatter = new Intl.DateTimeFormat('zh-CN', {
      ...(routine.timezone ? { timeZone: routine.timezone } : {}),
      month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
    });
    return `下次：${formatter.format(new Date(next))}`;
  } catch {
    return `下次：${next}`;
  }
}
