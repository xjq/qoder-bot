// 安装级外观/动效偏好存储回归（Issue #108）：独立于 PAT scope，不碰 SecureStore 与业务缓存。
jest.mock('expo-sqlite', () => {
  const { DatabaseSync } = require('node:sqlite');
  let shared: InstanceType<typeof DatabaseSync> | null = null;
  return {
    openDatabaseSync: jest.fn(() => {
      if (!shared) shared = new DatabaseSync(':memory:');
      const database = shared;
      return {
        execSync: (sql: string) => database.exec(sql),
        runSync: (sql: string, params?: unknown[]) => database.prepare(sql).run(...((params ?? []) as never[])),
        getFirstSync: (sql: string, params?: unknown[]) => database.prepare(sql).get(...((params ?? []) as never[])),
        getAllSync: (sql: string, params?: unknown[]) => database.prepare(sql).all(...((params ?? []) as never[])),
        closeSync: () => { /* Shared fixture database stays open across instances. */ },
      };
    }),
    __raw: () => shared,
    __reset: () => { shared = null; },
  };
});

import { createThemePrefStore, THEME_PREFS_KEY } from '../theme/preferences';
import { DEFAULT_PREFERENCES } from '../theme/resolver';
import { createUiPrefs } from '../business/ui-prefs';
import type { Credentials } from '../business/credentials';

const sqlite = jest.requireMock('expo-sqlite') as {
  openDatabaseSync: jest.Mock;
  __raw: () => { prepare: (sql: string) => { run: (...params: never[]) => void; get: (...params: never[]) => unknown } } | null;
  __reset: () => void;
};

const credentialsOf = (pat: string | null): Credentials & { read: jest.Mock } => ({
  read: jest.fn().mockResolvedValue(pat),
  save: jest.fn().mockResolvedValue(undefined),
  remove: jest.fn().mockResolvedValue(undefined),
});

beforeEach(() => { sqlite.__reset(); });

describe('安装级主题偏好持久化', () => {
  test('缺失时回退默认；保存后重启（新实例）恢复', () => {
    const store = createThemePrefStore();
    expect(store.load()).toEqual({ value: DEFAULT_PREFERENCES, corrupted: false });
    expect(store.save({ profile: 'console', appearance: 'dark', motion: 'off' })).toBe(true);
    expect(createThemePrefStore().load()).toEqual({ value: { profile: 'console', appearance: 'dark', motion: 'off' }, corrupted: false });
    const row = sqlite.__raw()!.prepare('SELECT key FROM app_prefs').get() as { key: string };
    expect(row.key).toBe(THEME_PREFS_KEY);
  });

  test('损坏 JSON 与非法枚举安全回退默认并标记 corrupted，不抛异常', () => {
    const store = createThemePrefStore();
    store.save(DEFAULT_PREFERENCES);
    const raw = sqlite.__raw()!;
    raw.prepare('UPDATE app_prefs SET value_json = ?').run('{broken' as never);
    expect(store.load()).toEqual({ value: DEFAULT_PREFERENCES, corrupted: true });
    raw.prepare('UPDATE app_prefs SET value_json = ?').run(JSON.stringify({ appearance: 'neon', motion: 'all' }) as never);
    expect(store.load()).toEqual({ value: DEFAULT_PREFERENCES, corrupted: true });
    raw.prepare('UPDATE app_prefs SET value_json = ?').run(JSON.stringify({ appearance: 'dark', pat: 'secret' }) as never);
    expect(store.load()).toEqual({ value: { ...DEFAULT_PREFERENCES, appearance: 'dark' }, corrupted: true });
  });

  test('写入只保存受控键；数据库不可开或写入失败返回 false', () => {
    const original = sqlite.openDatabaseSync.getMockImplementation()!;
    sqlite.openDatabaseSync.mockImplementation(() => { throw new Error('disk full'); });
    const store = createThemePrefStore();
    expect(store.load()).toEqual({ value: DEFAULT_PREFERENCES, corrupted: false });
    expect(store.save({ ...DEFAULT_PREFERENCES, appearance: 'dark' })).toBe(false);
    sqlite.openDatabaseSync.mockImplementation(original);

    const ok = createThemePrefStore();
    expect(ok.save({ ...DEFAULT_PREFERENCES, appearance: 'dark', extra: 1 } as never)).toBe(true);
    expect(ok.load().value).toEqual({ ...DEFAULT_PREFERENCES, appearance: 'dark' });
    sqlite.openDatabaseSync.mockImplementationOnce(() => { throw new Error('locked'); });
    expect(createThemePrefStore().save(DEFAULT_PREFERENCES)).toBe(false);
  });

  test('与 PAT scope 的分组折叠偏好同库不同表，互不污染', async () => {
    const theme = createThemePrefStore();
    const groups = createUiPrefs({ credentials: credentialsOf('pat-a') });
    expect(theme.save({ ...DEFAULT_PREFERENCES, appearance: 'dark' })).toBe(true);
    await groups.saveCollapsedGroups(['g-work']);
    expect(theme.load().value.appearance).toBe('dark');
    expect(await groups.loadCollapsedGroups()).toEqual(['g-work']);

    // 未配置 PAT / 断开连接不影响外观偏好；切换 PAT 也不重置外观。
    const noPat = createUiPrefs({ credentials: credentialsOf(null) });
    expect(await noPat.loadCollapsedGroups()).toEqual([]);
    expect(theme.load().value.appearance).toBe('dark');
    const otherPat = createUiPrefs({ credentials: credentialsOf('pat-b') });
    await otherPat.saveCollapsedGroups(['g-life']);
    expect(theme.load().value.appearance).toBe('dark');
    expect(await groups.loadCollapsedGroups()).toEqual(['g-work']);
  });
});