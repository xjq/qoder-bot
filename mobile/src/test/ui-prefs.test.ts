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

import { createUiPrefs } from '../business/ui-prefs';
import { sha256Hex } from '../business/sha256';
import type { Credentials } from '../business/credentials';

const sqlite = jest.requireMock('expo-sqlite') as {
  openDatabaseSync: jest.Mock;
  __raw: () => { prepare: (sql: string) => { run: (...params: never[]) => void; get: (...params: never[]) => unknown } } | null;
  __reset: () => void;
};

function credentialsOf(pat: string | null): Credentials & { read: jest.Mock } {
  return {
    read: jest.fn().mockResolvedValue(pat),
    save: jest.fn().mockResolvedValue(undefined),
    remove: jest.fn().mockResolvedValue(undefined),
  };
}

beforeEach(() => { sqlite.__reset(); });

describe('ui-prefs collapsed group persistence (Issue #78)', () => {
  test('round-trips collapsed keys under the PAT sha256 scope', async () => {
    const prefs = createUiPrefs({ credentials: credentialsOf('pat-a') });
    expect(await prefs.loadCollapsedGroups()).toEqual([]);
    await prefs.saveCollapsedGroups(['g-work', '__ungrouped__']);
    expect(await prefs.loadCollapsedGroups()).toEqual(['g-work', '__ungrouped__']);
    const row = sqlite.__raw()!.prepare('SELECT scope FROM ui_prefs').get() as { scope: string };
    expect(row.scope).toBe(sha256Hex('pat-a'));
  });

  test('isolates collapsed keys between PAT scopes', async () => {
    const prefsA = createUiPrefs({ credentials: credentialsOf('pat-a') });
    const prefsB = createUiPrefs({ credentials: credentialsOf('pat-b') });
    await prefsA.saveCollapsedGroups(['g-work']);
    expect(await prefsB.loadCollapsedGroups()).toEqual([]);
    await prefsB.saveCollapsedGroups(['g-life']);
    expect(await prefsA.loadCollapsedGroups()).toEqual(['g-work']);
    expect(await prefsB.loadCollapsedGroups()).toEqual(['g-life']);
  });

  test('reads empty and writes nothing when no PAT is configured', async () => {
    const credentials = credentialsOf(null);
    const prefs = createUiPrefs({ credentials });
    await prefs.saveCollapsedGroups(['g-work']);
    expect(await prefs.loadCollapsedGroups()).toEqual([]);
    expect(sqlite.__raw()).toBeNull();
    credentials.read.mockResolvedValue('pat-later');
    expect(await prefs.loadCollapsedGroups()).toEqual([]);
  });

  test('deduplicates keys and drops non-string entries on save', async () => {
    const prefs = createUiPrefs({ credentials: credentialsOf('pat-a') });
    await prefs.saveCollapsedGroups(['g-work', 'g-work', 42 as unknown as string, null as unknown as string]);
    expect(await prefs.loadCollapsedGroups()).toEqual(['g-work']);
  });

  test('degrades to empty on corrupted or non-array stored JSON', async () => {
    const prefs = createUiPrefs({ credentials: credentialsOf('pat-a') });
    await prefs.saveCollapsedGroups(['g-work']);
    const raw = sqlite.__raw()!;
    raw.prepare('UPDATE ui_prefs SET value_json = ?').run('{broken' as never);
    expect(await prefs.loadCollapsedGroups()).toEqual([]);
    raw.prepare('UPDATE ui_prefs SET value_json = ?').run('{"a":1}' as never);
    expect(await prefs.loadCollapsedGroups()).toEqual([]);
    raw.prepare('UPDATE ui_prefs SET value_json = ?').run('["g-work",7]' as never);
    expect(await prefs.loadCollapsedGroups()).toEqual(['g-work']);
  });

  test('degrades silently when credential reads fail', async () => {
    const credentials = credentialsOf('pat-a');
    credentials.read.mockRejectedValue(new Error('secure store unavailable'));
    const prefs = createUiPrefs({ credentials });
    expect(await prefs.loadCollapsedGroups()).toEqual([]);
    await expect(prefs.saveCollapsedGroups(['g-work'])).resolves.toBeUndefined();
  });

  test('degrades silently when the preferences database cannot open', async () => {
    sqlite.openDatabaseSync.mockImplementationOnce(() => { throw new Error('disk full'); });
    const prefs = createUiPrefs({ credentials: credentialsOf('pat-a') });
    expect(await prefs.loadCollapsedGroups()).toEqual([]);
    await expect(prefs.saveCollapsedGroups(['g-work'])).resolves.toBeUndefined();
  });
});