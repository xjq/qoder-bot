import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AppError } from './errors.mjs';
import { SHAPES, COLORS, normalizeBotGroup } from './bot-format.mjs';

const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
function string(value) {
  if (typeof value !== 'string' || !value) throw new AppError('CACHE_ERROR');
  return value;
}
function projectBot(value) {
  if (!object(value) || typeof value.name !== 'string') throw new AppError('CACHE_ERROR');
  const avatar = value.avatar;
  return { id: string(value.id), name: value.name,
    avatar: object(avatar) && SHAPES.includes(avatar.shape) && COLORS.includes(avatar.color)
      ? { shape: avatar.shape, color: avatar.color } : { shape: 'star', color: 'blue' },
    group: normalizeBotGroup(value.group), ...(value.welcomeEnabled === true ? { welcomeEnabled: true } : {}) };
}
function projectSession(value) {
  if (!object(value)) throw new AppError('CACHE_ERROR');
  const status = value.status === 'idle' ? 'idle'
    : ['running', 'rescheduling'].includes(value.status) ? 'running' : 'unavailable';
  const welcome = value.welcome;
  if (welcome !== undefined && (!object(welcome) || !['pending', 'unknown', 'sent'].includes(welcome.status)
    || (welcome.status === 'sent' ? typeof welcome.messageId !== 'string' || !welcome.messageId : welcome.messageId !== null))) {
    throw new AppError('CACHE_ERROR');
  }
  return { id: string(value.id), botId: string(value.botId), environmentId: string(value.environmentId),
    status, archived: value.archived === true,
    ...(welcome ? { welcome: { status: welcome.status, messageId: welcome.messageId } } : {}) };
}
function projectMessage(value) {
  if (!object(value) || !['user', 'assistant'].includes(value.role) || typeof value.text !== 'string') {
    throw new AppError('CACHE_ERROR');
  }
  return { id: string(value.id), sessionId: string(value.sessionId), role: value.role, text: value.text,
    images: Array.isArray(value.images) ? value.images.map(image => ({
      mediaType: typeof image?.mediaType === 'string' ? image.mediaType : null,
      sizeBytes: Number.isSafeInteger(image?.sizeBytes) ? image.sizeBytes : null,
      data: null,
    })) : [],
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : null };
}
function nullableString(value) {
  if (value !== null && typeof value !== 'string') throw new AppError('CACHE_ERROR');
  return value;
}
function boolean(value) {
  if (typeof value !== 'boolean') throw new AppError('CACHE_ERROR');
  return value;
}
// Pages accept normalized resources, never raw objects repaired into a different shape.
function projectPageBot(value) {
  if (!object(value) || !object(value.avatar)
    || !SHAPES.includes(value.avatar.shape) || !COLORS.includes(value.avatar.color)) {
    throw new AppError('CACHE_ERROR');
  }
  return projectBot(value);
}
function projectPageSession(value) {
  if (!object(value) || !['idle', 'running', 'unavailable'].includes(value.status)) {
    throw new AppError('CACHE_ERROR');
  }
  boolean(value.archived);
  return projectSession(value);
}
function projectPageMessage(value) {
  if (!object(value)) throw new AppError('CACHE_ERROR');
  nullableString(value.createdAt);
  return projectMessage(value);
}
function projectItems(value) {
  if (!Array.isArray(value)) throw new AppError('CACHE_ERROR');
  return Array.from(value, (item) => {
    if (!object(item)) throw new AppError('CACHE_ERROR');
    if (Object.hasOwn(item, 'sessionId') && Object.hasOwn(item, 'role')) return projectPageMessage(item);
    if (Object.hasOwn(item, 'botId') && Object.hasOwn(item, 'environmentId')) return projectPageSession(item);
    if (Object.hasOwn(item, 'avatar')) return projectPageBot(item);
    throw new AppError('CACHE_ERROR');
  });
}
function projectEnvironment(value) {
  if (!object(value)) throw new AppError('CACHE_ERROR');
  return { id: string(value.id), name: string(value.name) };
}
function projectCache(value) {
  if (!object(value) || !['cloud', 'cache'].includes(value.source)) throw new AppError('CACHE_ERROR');
  return { source: value.source, syncedAt: nullableString(value.syncedAt), stale: boolean(value.stale) };
}
function projectCursor(value) {
  if (typeof value === 'string') return value;
  if (!object(value) || typeof value.eventId !== 'string') throw new AppError('CACHE_ERROR');
  return { eventId: value.eventId };
}
const PAGE_PROJECTORS = {
  items: projectItems,
  nextPage: nullableString,
  latestEventId: nullableString,
  session: (value) => value === null ? null : projectPageSession(value),
  bot: projectPageBot,
  environment: projectEnvironment,
  cache: projectCache,
  cursor: projectCursor,
  sessionId: string,
  botId: string,
  archived: boolean,
  status: (value) => {
    if (value !== 'canceling') throw new AppError('CACHE_ERROR');
    return value;
  },
  userMessage: projectPageMessage,
};
function projectPage(value) {
  if (!object(value)) throw new AppError('CACHE_ERROR');
  const result = {};
  for (const [field, project] of Object.entries(PAGE_PROJECTORS)) {
    if (Object.hasOwn(value, field)) result[field] = project(value[field]);
  }
  return result;
}

export function openPatCache({ cacheDir, pat } = {}) {
  if (typeof pat !== 'string' || !pat.trim()) throw new AppError('PAT_REQUIRED');
  let database;
  let id;
  try {
    if (typeof cacheDir !== 'string' || !cacheDir) throw new Error();
    id = createHash('sha256').update(pat).digest('hex');
    mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
    database = new DatabaseSync(join(cacheDir, `${id}.sqlite`));
    database.exec(`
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
    try { database?.close(); } catch { /* Preserve the sanitized open error. */ }
    throw new AppError('CACHE_ERROR');
  }

  let closed = false;
  let generation = 0;
  const guard = (action) => {
    if (closed) throw new AppError('CACHE_ERROR');
    try { return action(); } catch { throw new AppError('CACHE_ERROR'); }
  };
  const transaction = (action, invalidate = false) => guard(() => {
    database.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      if (invalidate) database.exec('DELETE FROM pages');
      database.exec('COMMIT');
      if (invalidate) generation++;
      return result;
    } catch {
      try { database.exec('ROLLBACK'); } catch { /* Do not expose SQLite diagnostics. */ }
      throw new AppError('CACHE_ERROR');
    }
  });
  const archived = (botId) => Boolean(database.prepare('SELECT 1 FROM archived_bots WHERE bot_id = ?').get(botId));
  const putBot = (bot) => database.prepare(`INSERT INTO bots (id, payload_json) VALUES (?, ?)
    ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json`).run(bot.id, JSON.stringify(bot));
  const putSession = (session) => database.prepare(`INSERT INTO sessions (id, bot_id, payload_json) VALUES (?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET bot_id = excluded.bot_id, payload_json = excluded.payload_json`)
    .run(session.id, session.botId, JSON.stringify(session));
  const readBot = (botId) => {
    const row = database.prepare(`SELECT b.payload_json FROM bots b
      WHERE b.id = ? AND NOT EXISTS (SELECT 1 FROM archived_bots a WHERE a.bot_id = b.id)`).get(botId);
    return row ? projectBot(JSON.parse(row.payload_json)) : null;
  };
  const readSession = (sessionId) => {
    const row = database.prepare(`SELECT s.payload_json FROM sessions s JOIN bots b ON b.id = s.bot_id
      WHERE s.id = ? AND NOT EXISTS (SELECT 1 FROM archived_bots a WHERE a.bot_id = s.bot_id)`).get(sessionId);
    return row ? JSON.parse(row.payload_json) : null;
  };
  const HIDDEN = Symbol('hidden');
  const filterPage = (value) => {
    if (Array.isArray(value)) return value.map(filterPage).filter((item) => item !== HIDDEN);
    if (!object(value)) return value;
    if ((typeof value.botId === 'string' && archived(value.botId))
      || (typeof value.id === 'string' && object(value.avatar) && archived(value.id))
      || (typeof value.id === 'string' && typeof value.botId === 'string'
        && typeof value.environmentId === 'string' && !readSession(value.id))
      || (typeof value.sessionId === 'string' && value.role && !readSession(value.sessionId))) return HIDDEN;
    const filtered = {};
    for (const [field, item] of Object.entries(value)) {
      const next = filterPage(item);
      if (next === HIDDEN) return HIDDEN;
      filtered[field] = next;
    }
    return filtered;
  };

  return Object.freeze({
    id,
    get generation() { return guard(() => generation); },
    applyMetadata(bots, sessions, syncedAt) {
      return transaction(() => {
        if (!Array.isArray(bots) || !Array.isArray(sessions)) throw new AppError('CACHE_ERROR');
        string(syncedAt);
        database.exec('DELETE FROM sessions; DELETE FROM bots;');
        for (const value of bots) {
          const bot = projectBot(value);
          if (!archived(bot.id)) putBot(bot);
        }
        for (const value of sessions) {
          const session = projectSession(value);
          if (!archived(session.botId)) putSession(session);
        }
        database.prepare(`INSERT INTO sync_state (scope, last_synced_at) VALUES (?, ?)
          ON CONFLICT(scope) DO UPDATE SET last_synced_at = excluded.last_synced_at`).run('metadata', syncedAt);
      }, true);
    },
    upsertBot(value) {
      return guard(() => {
        const bot = projectBot(value);
        if (archived(bot.id)) return;
        return transaction(() => putBot(bot), true);
      });
    },
    upsertSession(value) {
      return guard(() => {
        const session = projectSession(value);
        if (archived(session.botId)) return;
        return transaction(() => putSession(session), true);
      });
    },
    markBotArchived(botId, archivedAt = new Date().toISOString()) {
      return transaction(() => {
        string(botId);
        string(archivedAt);
        database.prepare('INSERT INTO archived_bots (bot_id, archived_at) VALUES (?, ?) ON CONFLICT(bot_id) DO NOTHING')
          .run(botId, archivedAt);
        database.prepare('DELETE FROM sessions WHERE bot_id = ?').run(botId);
        database.prepare('DELETE FROM bots WHERE id = ?').run(botId);
      }, true);
    },
    isBotArchived(botId) { return guard(() => archived(string(botId))); },
    upsertMessages(sessionId, items) {
      return transaction(() => {
        string(sessionId);
        if (!Array.isArray(items)) throw new AppError('CACHE_ERROR');
        // Messages intentionally have no cascading FK: removed session indexes must not erase history.
        if (!readSession(sessionId)) return;
        const put = database.prepare(`INSERT INTO messages (session_id, event_id, payload_json) VALUES (?, ?, ?)
          ON CONFLICT(session_id, event_id) DO UPDATE SET payload_json = excluded.payload_json`);
        for (const value of items) {
          const message = projectMessage(value);
          if (message.sessionId !== sessionId) throw new AppError('CACHE_ERROR');
          put.run(sessionId, message.id, JSON.stringify(message));
        }
      });
    },
    savePage(scope, value) {
      return transaction(() => {
        string(scope);
        const page = projectPage(value);
        if (!object(page)) throw new AppError('CACHE_ERROR');
        database.prepare(`INSERT INTO pages (scope, items_json, next_page, latest_event_id, synced_at, page_json)
          VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(scope) DO UPDATE SET
          items_json = excluded.items_json, next_page = excluded.next_page,
          latest_event_id = excluded.latest_event_id, synced_at = excluded.synced_at, page_json = excluded.page_json`)
          .run(scope, JSON.stringify(page.items ?? []), typeof page.nextPage === 'string' ? page.nextPage : null,
            typeof page.latestEventId === 'string' ? page.latestEventId : null,
            typeof page.cache?.syncedAt === 'string' ? page.cache.syncedAt : typeof page.syncedAt === 'string' ? page.syncedAt : '',
            JSON.stringify(page));
      });
    },
    readPage(scope) {
      return guard(() => {
        const row = database.prepare('SELECT page_json FROM pages WHERE scope = ?').get(string(scope));
        if (!row) return null;
        const page = filterPage(projectPage(JSON.parse(row.page_json)));
        return page === HIDDEN ? null : page;
      });
    },
    readBot(botId) { return guard(() => readBot(string(botId))); },
    readSession(sessionId) { return guard(() => readSession(string(sessionId))); },
    listBots() {
      return guard(() => database.prepare(`SELECT b.payload_json FROM bots b
        WHERE NOT EXISTS (SELECT 1 FROM archived_bots a WHERE a.bot_id = b.id) ORDER BY b.rowid`)
        .all().map((row) => projectBot(JSON.parse(row.payload_json))));
    },
    listSessions(botId) {
      return guard(() => database.prepare(`SELECT s.payload_json FROM sessions s JOIN bots b ON b.id = s.bot_id
        WHERE s.bot_id = ? AND NOT EXISTS (SELECT 1 FROM archived_bots a WHERE a.bot_id = s.bot_id) ORDER BY s.rowid`)
        .all(string(botId)).map((row) => JSON.parse(row.payload_json)));
    },
    listMessages(sessionId) {
      return guard(() => {
        string(sessionId);
        if (!readSession(sessionId)) return [];
        return database.prepare('SELECT payload_json FROM messages WHERE session_id = ? ORDER BY rowid')
          .all(sessionId).map((row) => JSON.parse(row.payload_json));
      });
    },
    close() {
      if (closed) return;
      try { database.close(); closed = true; } catch { throw new AppError('CACHE_ERROR'); }
    },
  });
}
