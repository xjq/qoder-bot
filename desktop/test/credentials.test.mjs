import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, readdirSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Deliberately fake encryption: verifies the storage boundary, NOT Windows DPAPI.
const first = 'synthetic-pat-one';
const second = 'synthetic-pat-two';
function fakeStorage(overrides = {}) {
  return {
    isEncryptionAvailable: () => true,
    encryptString: value => Buffer.from([...Buffer.from(value)].map(byte => byte ^ 0xa5)),
    decryptString: value => Buffer.from([...value].map(byte => byte ^ 0xa5)).toString('utf8'),
    ...overrides,
  };
}
async function setup(t, safeStorage = fakeStorage()) {
  const root = mkdtempSync(join(tmpdir(), 'qoderbot-credentials-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { createDesktopCredentials } = await import('../src/credentials.mjs');
  const directory = join(root, 'secure');
  return { root, directory, store: createDesktopCredentials({ directory, safeStorage }) };
}
function cacheError(action) {
  assert.throws(action, error => error.code === 'CACHE_ERROR' && !String(error).includes(first));
}

test('missing singleton is null; save stores encrypted bytes and survives recreation', async t => {
  const { directory, store } = await setup(t);
  assert.equal(store.read(), null);
  store.save(first);
  assert.ok(Buffer.isBuffer(readFileSync(join(directory, 'pat.bin'))));
  assert.equal(readFileSync(join(directory, 'pat.bin')).includes(first), false);
  const { createDesktopCredentials } = await import('../src/credentials.mjs');
  assert.equal(createDesktopCredentials({ directory, safeStorage: fakeStorage() }).read(), first);
  store.save(second);
  assert.equal(store.read(), second);
  assert.deepEqual(readdirSync(directory), ['pat.bin']);
  store.remove();
  assert.equal(store.read(), null);
  store.remove();
});

test('unavailable protection never activates an in-memory or plaintext credential', async t => {
  const { directory, store } = await setup(t, fakeStorage({ isEncryptionAvailable: () => false }));
  cacheError(() => store.read());
  cacheError(() => store.save(first));
  assert.equal(existsSync(join(directory, 'pat.bin')), false);
});

test('invalid PATs are rejected before writing', async t => {
  const { store } = await setup(t);
  for (const pat of ['', ' ', 'with space', 'bad\npat', 'x'.repeat(32769), null, {}, Buffer.from(first)]) {
    cacheError(() => store.save(pat));
  }
  assert.equal(store.read(), null);
});

test('encryption failure preserves the old singleton and removes task temporary files', async t => {
  let fail = false;
  const storage = fakeStorage({ encryptString(value) {
    if (fail) throw new Error(first);
    return fakeStorage().encryptString(value);
  } });
  const { directory, store } = await setup(t, storage);
  store.save(first); fail = true;
  cacheError(() => store.save(second));
  assert.equal(store.read(), first);
  assert.deepEqual(readdirSync(directory), ['pat.bin']);
});

test('non-Buffer encryption output is refused', async t => {
  const { store } = await setup(t, fakeStorage({ encryptString: () => first }));
  cacheError(() => store.save(first));
  assert.equal(store.read(), null);
});

test('corrupt ciphertext and invalid decrypted PAT report only CACHE_ERROR', async t => {
  const { directory, store } = await setup(t, fakeStorage({ decryptString: () => { throw new Error(first); } }));
  mkdirSync(directory); writeFileSync(join(directory, 'pat.bin'), Buffer.from('corrupt'));
  cacheError(() => store.read());
  const { createDesktopCredentials } = await import('../src/credentials.mjs');
  const invalid = createDesktopCredentials({ directory, safeStorage: fakeStorage({ decryptString: () => 'bad\npat' }) });
  cacheError(() => invalid.read());
});

test('write path failure is sanitized without touching other files', async t => {
  const { root } = await setup(t);
  const directory = join(root, 'blocked'); writeFileSync(directory, 'unrelated');
  const { createDesktopCredentials } = await import('../src/credentials.mjs');
  const store = createDesktopCredentials({ directory, safeStorage: fakeStorage() });
  cacheError(() => store.save(first));
  assert.equal(readFileSync(directory, 'utf8'), 'unrelated');
});

test('rename failure cleans temporary ciphertext and does not replace the existing destination', async t => {
  const { directory, store } = await setup(t);
  mkdirSync(join(directory, 'pat.bin'), { recursive: true });
  writeFileSync(join(directory, 'pat.bin', 'sentinel'), 'old');
  cacheError(() => store.save(first));
  assert.deepEqual(readdirSync(directory), ['pat.bin']);
  assert.equal(readFileSync(join(directory, 'pat.bin', 'sentinel'), 'utf8'), 'old');
});

test('partial ciphertext write failure cleans its own temp and preserves the previous PAT', async t => {
  const { directory, store } = await setup(t); store.save(first);
  const realWrite = fs.writeFileSync;
  t.mock.method(fs, 'writeFileSync', (file, data, options) => {
    realWrite(file, data, options);
    throw new Error(first);
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  cacheError(() => store.save(second));
  assert.equal(store.read(), first);
  assert.deepEqual(readdirSync(directory), ['pat.bin']);
});

test('failed replacement rename preserves an existing readable ciphertext singleton', async t => {
  const { directory, store } = await setup(t); store.save(first);
  t.mock.method(fs, 'renameSync', () => { throw new Error(first); });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  cacheError(() => store.save(second));
  assert.equal(store.read(), first);
  assert.deepEqual(readdirSync(directory), ['pat.bin']);
});

test('deletion failure is not reported as successful disconnect', async t => {
  const { directory, store } = await setup(t);
  mkdirSync(join(directory, 'pat.bin'), { recursive: true });
  cacheError(() => store.remove());
  assert.equal(existsSync(join(directory, 'pat.bin')), true);
});
