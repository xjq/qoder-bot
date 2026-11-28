import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AppError } from './errors.mjs';

export function createCredentialStore(cacheDir) {
  const withDatabase = (action, { create = false, readOnly = false } = {}) => {
    let database;
    try {
      const path = join(cacheDir, 'config.sqlite');
      if (!create && !existsSync(path)) return null;
      if (create) mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
      database = new DatabaseSync(path, { readOnly });
      database.exec('PRAGMA busy_timeout = 1000;');
      if (!readOnly) database.exec('PRAGMA secure_delete = ON;');
      if (create) database.exec('CREATE TABLE IF NOT EXISTS credentials (id INTEGER PRIMARY KEY CHECK (id = 1), pat TEXT NOT NULL);');
      try { return action(database); }
      finally { database.close(); database = null; }
    } catch {
      try { database?.close(); } catch {}
      throw new AppError('CACHE_ERROR');
    }
  };
  return {
    read() {
      const pat = withDatabase(database => database.prepare('SELECT pat FROM credentials WHERE id = 1').get()?.pat ?? null, { readOnly: true });
      if (pat !== null && (typeof pat !== 'string' || !pat.trim() || pat !== pat.trim() || /[\r\n]/.test(pat) || [...pat].length > 16000)) throw new AppError('CACHE_ERROR');
      return pat;
    },
    save(pat) {
      withDatabase(database => database.prepare('INSERT INTO credentials (id, pat) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET pat = excluded.pat').run(pat), { create: true });
    },
    remove() {
      withDatabase(database => database.prepare('DELETE FROM credentials WHERE id = 1').run());
    },
  };
}
