// 安装级外观/动效偏好存储（跨平台设计系统 v0.2.0）。
// 独立于 PAT scope：不读取 credentials / expo-secure-store，也不触碰业务缓存数据库；
// 未配置 PAT、切换 PAT、断开连接或重建业务缓存时偏好保持有效且互不污染。
// 与分组折叠偏好共用 qoderbot-ui-prefs.sqlite 文件，但使用独立的 app_prefs 表与固定主键。
import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';
import { DEFAULT_PREFERENCES, normalizePreferences, type ThemePreferences } from './resolver';

export const THEME_PREFS_KEY = 'theme_v1';

export interface ThemePrefStore {
  /** 缺失或损坏数据安全回退默认值，不抛异常；corrupted 标记存储内容是否非法。 */
  load(): { value: ThemePreferences; corrupted: boolean };
  /** 写入失败返回 false，由设置页展示明确提示；当次运行仍使用内存中的临时选择。 */
  save(value: ThemePreferences): boolean;
}

export function createThemePrefStore(): ThemePrefStore {
  let database: SQLiteDatabase | null = null;
  const open = (): SQLiteDatabase | null => {
    if (database) return database;
    let db: SQLiteDatabase | undefined;
    try {
      db = openDatabaseSync('qoderbot-ui-prefs.sqlite');
      db.execSync(`
        PRAGMA journal_mode = WAL;
        PRAGMA busy_timeout = 5000;
        CREATE TABLE IF NOT EXISTS app_prefs (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
      `);
    } catch {
      try { db?.closeSync(); } catch { /* 保持降级路径不抛异常。 */ }
      return null;
    }
    database = db;
    return db;
  };
  return {
    load() {
      try {
        const db = open();
        if (!db) return { value: DEFAULT_PREFERENCES, corrupted: false };
        const row = db.getFirstSync<{ value_json: string }>('SELECT value_json FROM app_prefs WHERE key = ?', [THEME_PREFS_KEY]);
        if (!row) return { value: DEFAULT_PREFERENCES, corrupted: false };
        let parsed: unknown;
        try { parsed = JSON.parse(row.value_json); } catch { return { value: DEFAULT_PREFERENCES, corrupted: true }; }
        const { value, valid } = normalizePreferences(parsed);
        return { value, corrupted: !valid };
      } catch { return { value: DEFAULT_PREFERENCES, corrupted: false }; }
    },
    save(value) {
      try {
        const db = open();
        if (!db) return false;
        db.runSync(`INSERT INTO app_prefs (key, value_json) VALUES (?, ?)
          ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
        [THEME_PREFS_KEY, JSON.stringify(normalizePreferences(value).value)]);
        return true;
      } catch { return false; }
    },
  };
}