import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';
import { sha256Hex } from './sha256';
import { AppError } from '../../../server/errors.mjs';
import {
  object, string, projectBot, projectSession, projectMessage, projectPage,
} from '../../../server/cache-shape.mjs';

const HIDDEN = Symbol('hidden');

export function openPatCache({ pat }: { cacheDir?: string; pat?: string } = {}) {
  if (typeof pat !== 'string' || !pat.trim()) throw new AppError('PAT_REQUIRED');
  let database: SQLiteDatabase | undefined;
  const id = sha256Hex(pat);
  try {
    database = openDatabaseSync(`qoderbot-pat-${id}.sqlite`);
    database.execSync(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS bots (id TEXT PRIMARY KEY, payload_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS archived_bots (bot_id TEXT PRIMARY KEY, archived_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY, bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE, payload_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS sessions_bot_id ON sessions(bot_id);
      CREATE TABLE IF NOT EXISTS messages (
        session_id TEXT NOT NULL, event_id TEXT NOT NULL, payload_json TEXT NOT NULL,
        PRIMARY KEY (session_id, event_id)
      );
      CREATE TABLE IF NOT EXISTS pages (
        scope TEXT PRIMARY KEY, items_json TEXT NOT NULL, next_page TEXT,
        latest_event_id TEXT, synced_at TEXT NOT NULL, page_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sync_state (scope TEXT PRIMARY KEY, last_synced_at TEXT NOT NULL);
    `);
  } catch {
    try { database?.closeSync(); } catch { /* Preserve the sanitized open error. */ }
    throw new AppError('CACHE_ERROR');
  }
  const db = database;

  let closed = false;
  let generation = 0;
  const guard = <T>(action: () => T): T => {
    if (closed) throw new AppError('CACHE_ERROR');
    try { return action(); } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError('CACHE_ERROR');
    }
  };
  const transaction = <T>(action: () => T, invalidate = false): T => guard(() => {
    db.execSync('BEGIN IMMEDIATE');
    try {
      const result = action();
      if (invalidate) db.execSync('DELETE FROM pages');
      db.execSync('COMMIT');
      if (invalidate) generation++;
      return result;
    } catch {
      try { db.execSync('ROLLBACK'); } catch { /* Do not expose SQLite diagnostics. */ }
      throw new AppError('CACHE_ERROR');
    }
  });
  const archived = (botId: string) =>
    Boolean(db.getFirstSync<{ present: number }>('SELECT 1 AS present FROM archived_bots WHERE bot_id = ?', [botId]));
  const putBot = (bot: { id: string }) => db.runSync(
    'INSERT INTO bots (id, payload_json) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json',
    [bot.id, JSON.stringify(bot)]);
  const putSession = (session: { id: string; botId: string }) => db.runSync(
    `INSERT INTO sessions (id, bot_id, payload_json) VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET bot_id = excluded.bot_id, payload_json = excluded.payload_json`,
    [session.id, session.botId, JSON.stringify(session)]);
  const readBot = (botId: string) => {
    const row = db.getFirstSync<{ payload_json: string }>(`SELECT b.payload_json FROM bots b
      WHERE b.id = ? AND NOT EXISTS (SELECT 1 FROM archived_bots a WHERE a.bot_id = b.id)`, [botId]);
    return row ? projectBot(JSON.parse(row.payload_json)) : null;
  };
  const readSession = (sessionId: string) => {
    const row = db.getFirstSync<{ payload_json: string }>(`SELECT s.payload_json FROM sessions s JOIN bots b ON b.id = s.bot_id
      WHERE s.id = ? AND NOT EXISTS (SELECT 1 FROM archived_bots a WHERE a.bot_id = s.bot_id)`, [sessionId]);
    return row ? JSON.parse(row.payload_json) : null;
  };
  const filterPage = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(filterPage).filter((item) => item !== HIDDEN);
    if (!object(value)) return value;
    const record = value as Record<string, unknown>;
    // C023: speaker attribution is opaque metadata; archived members' messages stay visible.
    const keys = Object.keys(record);
    if (keys.length === 4 && keys.every(key => ['botId', 'name', 'avatar', 'archived'].includes(key))) return value;
    // Issue #148: same for a relay sender ({kind, botId, name, avatar, archived}): archiving the
    // source Bot later must not hide the receiving Bot's history.
    if (keys.length === 5 && record.kind === 'bot' && keys.every(key => ['kind', 'botId', 'name', 'avatar', 'archived'].includes(key))) return value;
    if ((typeof record.botId === 'string' && archived(record.botId))
      || (typeof record.id === 'string' && object(record.avatar) && archived(record.id))
      || (typeof record.id === 'string' && typeof record.botId === 'string'
        && typeof record.environmentId === 'string' && !readSession(record.id))
      || (typeof record.sessionId === 'string' && record.role && !readSession(record.sessionId))) return HIDDEN;
    const filtered: Record<string, unknown> = {};
    for (const [field, item] of Object.entries(record)) {
      const next = filterPage(item);
      if (next === HIDDEN) return HIDDEN;
      filtered[field] = next;
    }
    return filtered;
  };

  return Object.freeze({
    id,
    get generation() { return guard(() => generation); },
    applyMetadata(bots: unknown[], sessions: unknown[], syncedAt: unknown) {
      return transaction(() => {
        if (!Array.isArray(bots) || !Array.isArray(sessions)) throw new AppError('CACHE_ERROR');
        string(syncedAt);
        db.execSync('DELETE FROM sessions; DELETE FROM bots;');
        for (const value of bots) {
          const bot = projectBot(value);
          if (!archived(bot.id)) putBot(bot);
        }
        for (const value of sessions) {
          const session = projectSession(value);
          if (!archived(session.botId)) putSession(session);
        }
        db.runSync(`INSERT INTO sync_state (scope, last_synced_at) VALUES (?, ?)
          ON CONFLICT(scope) DO UPDATE SET last_synced_at = excluded.last_synced_at`, ['metadata', syncedAt as string]);
      }, true);
    },
    upsertBot(value: unknown) {
      return guard(() => {
        const bot = projectBot(value);
        if (archived(bot.id)) return;
        return transaction(() => putBot(bot), true);
      });
    },
    upsertSession(value: unknown) {
      return guard(() => {
        const session = projectSession(value);
        if (archived(session.botId)) return;
        return transaction(() => putSession(session), true);
      });
    },
    markBotArchived(botId: unknown, archivedAt: unknown = new Date().toISOString()) {
      return transaction(() => {
        string(botId);
        string(archivedAt);
        db.runSync('INSERT INTO archived_bots (bot_id, archived_at) VALUES (?, ?) ON CONFLICT(bot_id) DO NOTHING',
          [botId as string, archivedAt as string]);
        db.runSync('DELETE FROM sessions WHERE bot_id = ?', [botId as string]);
        db.runSync('DELETE FROM bots WHERE id = ?', [botId as string]);
      }, true);
    },
    isBotArchived(botId: unknown) {
      return guard(() => archived(string(botId)));
    },
    upsertMessages(sessionId: unknown, items: unknown) {
      return transaction(() => {
        string(sessionId);
        if (!Array.isArray(items)) throw new AppError('CACHE_ERROR');
        // Messages intentionally have no cascading FK: removed session indexes must not erase history.
        if (!readSession(sessionId as string)) return;
        for (const value of items) {
          const message = projectMessage(value);
          if (message.sessionId !== sessionId) throw new AppError('CACHE_ERROR');
          db.runSync(`INSERT INTO messages (session_id, event_id, payload_json) VALUES (?, ?, ?)
            ON CONFLICT(session_id, event_id) DO UPDATE SET payload_json = excluded.payload_json`,
            [sessionId as string, message.id, JSON.stringify(message)]);
        }
      });
    },
    savePage(scope: unknown, value: unknown) {
      return transaction(() => {
        string(scope);
        const page = projectPage(value) as Record<string, unknown>;
        if (!object(page)) throw new AppError('CACHE_ERROR');
        const cache = page.cache as { syncedAt?: string } | undefined;
        db.runSync(`INSERT INTO pages (scope, items_json, next_page, latest_event_id, synced_at, page_json)
          VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(scope) DO UPDATE SET
          items_json = excluded.items_json, next_page = excluded.next_page,
          latest_event_id = excluded.latest_event_id, synced_at = excluded.synced_at, page_json = excluded.page_json`,
          [scope as string, JSON.stringify(page.items ?? []),
            typeof page.nextPage === 'string' ? page.nextPage : null,
            typeof page.latestEventId === 'string' ? page.latestEventId : null,
            typeof cache?.syncedAt === 'string' ? cache.syncedAt : typeof page.syncedAt === 'string' ? page.syncedAt : '',
            JSON.stringify(page)]);
      });
    },
    readPage(scope: unknown) {
      return guard(() => {
        const row = db.getFirstSync<{ page_json: string }>('SELECT page_json FROM pages WHERE scope = ?', [string(scope)]);
        if (!row) return null;
        const page = filterPage(projectPage(JSON.parse(row.page_json)));
        return page === HIDDEN ? null : page;
      });
    },
    readBot(botId: unknown) { return guard(() => readBot(string(botId))); },
    readSession(sessionId: unknown) { return guard(() => readSession(string(sessionId))); },
    listBots() {
      return guard(() => db.getAllSync<{ payload_json: string }>(`SELECT b.payload_json FROM bots b
        WHERE NOT EXISTS (SELECT 1 FROM archived_bots a WHERE a.bot_id = b.id) ORDER BY b.rowid`)
        .map(row => projectBot(JSON.parse(row.payload_json))));
    },
    listSessions(botId: unknown) {
      return guard(() => db.getAllSync<{ payload_json: string }>(`SELECT s.payload_json FROM sessions s JOIN bots b ON b.id = s.bot_id
        WHERE s.bot_id = ? AND NOT EXISTS (SELECT 1 FROM archived_bots a WHERE a.bot_id = s.bot_id) ORDER BY s.rowid`,
      [string(botId)]).map(row => JSON.parse(row.payload_json)));
    },
    listMessages(sessionId: unknown) {
      return guard(() => {
        string(sessionId);
        if (!readSession(sessionId as string)) return [];
        return db.getAllSync<{ payload_json: string }>('SELECT payload_json FROM messages WHERE session_id = ? ORDER BY rowid',
          [sessionId as string]).map(row => JSON.parse(row.payload_json));
      });
    },
    close() {
      if (closed) return;
      try { db.closeSync(); closed = true; } catch { throw new AppError('CACHE_ERROR'); }
    },
  });
}