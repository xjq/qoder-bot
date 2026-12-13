// C001 QCA Multiagent 能力取证公共库（Issue #58）。
// 独立探针：不 import server/ 业务层。PAT 不回显、不入证据文件。
import { appendFileSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';

export const BASE = process.env.QODER_BASE_URL || 'https://api.qoder.com/api/v1/cloud';
export const EVIDENCE_DIR = process.env.C001_EVIDENCE_DIR
  || join(process.env.HOME, '.qoderbot', 'c001-probe-evidence');
mkdirSync(EVIDENCE_DIR, { recursive: true });

export function loadPat() {
  if (process.env.QODER_PAT) return process.env.QODER_PAT;
  const dbPath = process.env.QODERBOT_PAT_DB || join(process.env.HOME, '.qoderbot/cache/pats/config.sqlite');
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const row = db.prepare('SELECT pat FROM credentials WHERE id=1').get();
  db.close();
  if (!row?.pat) throw new Error('no PAT in credential store');
  return row.pat;
}

const PAT = loadPat();
export const PAT_FINGERPRINT = createHash('sha256').update(PAT).digest('hex').slice(0, 12);

const now = () => new Date().toISOString();

export function record(entry) {
  appendFileSync(join(EVIDENCE_DIR, 'evidence.jsonl'), JSON.stringify({ t: now(), ...entry }) + '\n');
}

export function saveState(patch) {
  const file = join(EVIDENCE_DIR, 'state.json');
  const prev = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const next = { ...prev, ...patch };
  writeFileSync(file, JSON.stringify(next, null, 2));
  return next;
}

export function loadState() {
  return JSON.parse(readFileSync(join(EVIDENCE_DIR, 'state.json'), 'utf8'));
}

export async function api(label, method, path, { body, headers } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { Authorization: 'Bearer ' + PAT, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed;
  try { parsed = JSON.parse(text); } catch { parsed = text; }
  record({ kind: 'http', label, method, path, request: body ?? null, status: res.status, response: parsed });
  console.log(`[${label}] ${method} ${path} -> ${res.status}`);
  return { status: res.status, body: parsed };
}

// 打开 SSE 流并把每帧写入证据；返回 { events, close }。
export async function openSse(label, path) {
  const controller = new AbortController();
  const events = [];
  const res = await fetch(BASE + path, {
    headers: { Authorization: 'Bearer ' + PAT, Accept: 'text/event-stream' },
    signal: controller.signal,
  });
  record({ kind: 'sse_open', label, path, status: res.status });
  console.log(`[${label}] SSE open -> ${res.status}`);
  if (res.status !== 200) return { events, close: () => {}, status: res.status };
  (async () => {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          const frame = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          const dataLines = frame.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim());
          if (!dataLines.length) continue;
          let data;
          try { data = JSON.parse(dataLines.join('\n')); } catch { data = dataLines.join('\n'); }
          const entry = { kind: 'sse', label, receivedAt: now(), data };
          events.push(entry);
          record(entry);
        }
      }
    } catch (e) {
      if (e.name !== 'AbortError') record({ kind: 'sse_error', label, message: String(e) });
    }
  })();
  return { events, close: () => controller.abort(), status: res.status };
}

export async function getSession(sessionId) {
  const { body } = await api('get-session', 'GET', `/sessions/${sessionId}`);
  return body;
}

// 轮询等待 Session idle；若 stop_reason 为 requires_action 则抛错（探针不处理工具确认）。
export async function waitIdle(label, sessionId, sse, timeoutMs = 300000) {
  const start = Date.now();
  for (;;) {
    const session = await getSession(sessionId);
    if (session.status === 'idle') {
      const idles = (sse?.events || []).filter(e => e.data?.type === 'session.status_idle');
      const last = idles[idles.length - 1]?.data;
      if (last?.stop_reason?.type === 'requires_action') {
        record({ kind: 'requires_action', label, stop_reason: last.stop_reason });
        throw new Error(`${label}: session idle with requires_action (probe does not answer tool confirmations)`);
      }
      return session;
    }
    if (Date.now() - start > timeoutMs) throw new Error(`${label}: waitIdle timeout, status=${session.status}`);
    await new Promise(r => setTimeout(r, 3000));
  }
}

export async function sendUserMessage(label, sessionId, text) {
  return api(label, 'POST', `/sessions/${sessionId}/events`, {
    body: { events: [{ type: 'user.message', content: [{ type: 'text', text }] }] },
  });
}

// 全量分页拉取（limit=100，page 游标）。
export async function listAll(label, path) {
  const sep = path.includes('?') ? '&' : '?';
  const all = [];
  let page = null;
  for (;;) {
    const { status, body } = await api(label, 'GET', path + sep + 'limit=100' + (page ? `&page=${encodeURIComponent(page)}` : ''));
    if (status !== 200) return { status, data: all, error: body };
    all.push(...(body.data || []));
    if (!body.has_more || !body.next_page) return { status, data: all };
    page = body.next_page;
  }
}

// 采集会话全景：主 events + threads + 每个 thread 的 events。
export async function snapshot(label, sessionId) {
  const events = await listAll(label + ':main-events', `/sessions/${sessionId}/events?order=asc`);
  const threads = await listAll(label + ':threads', `/sessions/${sessionId}/threads`);
  const threadEvents = {};
  for (const th of threads.data) {
    threadEvents[th.id] = (await listAll(label + ':thread-events', `/sessions/${sessionId}/threads/${th.id}/events`)).data;
  }
  record({ kind: 'snapshot', label, sessionId, threads: threads.data, threadEventCounts: Object.fromEntries(Object.entries(threadEvents).map(([k, v]) => [k, v.length])) });
  return { mainEvents: events.data, threads: threads.data, threadEvents };
}

export const sleep = ms => new Promise(r => setTimeout(r, ms));