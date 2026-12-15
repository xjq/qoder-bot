import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';
import { sha256Hex } from './sha256';
import type { Credentials } from './credentials';

export interface UiPrefs {
  loadCollapsedGroups(): Promise<string[]>;
  saveCollapsedGroups(keys: string[]): Promise<void>;
}

export function createUiPrefs({ credentials }: { credentials: Credentials }): UiPrefs {
  let database: SQLiteDatabase | null = null;
  const open = () => {
    if (database) return database;
    let db: SQLiteDatabase | undefined;
    try {
      db = openDatabaseSync('qoderbot-ui-prefs.sqlite');
      db.execSync(`
        PRAGMA journal_mode = WAL;
        PRAGMA busy_timeout = 5000;
        CREATE TABLE IF NOT EXISTS ui_prefs (scope TEXT PRIMARY KEY, value_json TEXT NOT NULL);
      `);
    } catch {
      try { db?.closeSync(); } catch { /* Preserve the sanitized degrade path. */ }
      throw new Error('UI_PREFS_UNAVAILABLE');
    }
    database = db;
    return db;
  };
  const parseKeys = (json: string): string[] => {
    try {
      const value: unknown = JSON.parse(json);
      return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
    } catch { return []; }
  };
  return {
    async loadCollapsedGroups() {
      try {
        const pat = await credentials.read();
        if (!pat) return [];
        const row = open().getFirstSync<{ value_json: string }>('SELECT value_json FROM ui_prefs WHERE scope = ?', [sha256Hex(pat)]);
        return row ? parseKeys(row.value_json) : [];
      } catch { return []; }
    },
    async saveCollapsedGroups(keys) {
      try {
        const pat = await credentials.read();
        if (!pat) return;
        const unique = [...new Set(keys.filter(key => typeof key === 'string'))];
        open().runSync(`INSERT INTO ui_prefs (scope, value_json) VALUES (?, ?)
          ON CONFLICT(scope) DO UPDATE SET value_json = excluded.value_json`, [sha256Hex(pat), JSON.stringify(unique)]);
      } catch { /* UI prefs are non-authoritative; degrade silently to default expanded. */ }
    },
  };
}