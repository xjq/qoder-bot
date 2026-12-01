import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, copyFile, readFile, access, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const exists = path => access(path).then(() => true, () => false);

test('桌面构建只包含界面、共用核心与缓存适配，不复制HTTP BFF或外部Node', async t => {
  const root = await mkdtemp(join(tmpdir(), 'qoderbot-ipc-build-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const directory of ['desktop/scripts', 'desktop/node_modules/electron', 'web/dist/assets', 'web/licenses', 'server']) await mkdir(join(root, directory), { recursive: true });
  await copyFile(fileURLToPath(new URL('../scripts/prepare-runtime.mjs', import.meta.url)), join(root, 'desktop/scripts/prepare-runtime.mjs'));
  await writeFile(join(root, 'desktop/node_modules/electron/package.json'), '{"version":"45.5.0"}');
  await writeFile(join(root, 'web/dist/index.html'), '<title>fixture</title>');
  await writeFile(join(root, 'web/dist/assets/app.js'), 'export const source = true;');
  await writeFile(join(root, 'web/THIRD_PARTY_NOTICES.txt'), 'fixture notices');
  await writeFile(join(root, 'web/licenses/fixture.txt'), 'fixture license');
  for (const name of ['bot-defaults', 'bot-format', 'bot-service', 'cache-shape', 'config-store', 'environment-service', 'errors', 'qca-client', 'session-service', 'sync-service', 'stream', 'validation']) {
    await writeFile(join(root, `server/${name}.mjs`), 'export const fixtureModule = true;');
  }
  await writeFile(join(root, 'server/runtime.mjs'), 'export const fixture = true;');
  await writeFile(join(root, 'server/cache-store.mjs'), 'export const cache = true;');
  await writeFile(join(root, 'server/server.mjs'), 'throw new Error("must not bundle");');
  const result = spawnSync(process.execPath, [join(root, 'desktop/scripts/prepare-runtime.mjs')], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(await exists(join(root, 'desktop/build/runtime/node.exe')), false);
  assert.equal(await exists(join(root, 'desktop/build/business/server/server.mjs')), false);
  assert.equal(await exists(join(root, 'desktop/build/business/server/node_modules')), false);
  assert.equal(await readFile(join(root, 'desktop/build/business/server/runtime.mjs'), 'utf8'), 'export const fixture = true;');
  assert.equal(await readFile(join(root, 'desktop/build/business/server/cache-store.mjs'), 'utf8'), 'export const cache = true;');
  assert.equal(await readFile(join(root, 'desktop/build/frontend/THIRD_PARTY_NOTICES.txt'), 'utf8'), 'fixture notices');
  const manifest = JSON.parse(await readFile(join(root, 'desktop/build/manifest.json'), 'utf8'));
  assert.equal(manifest.transport, 'ipc');
  assert.equal(manifest.credentialStorage, 'safeStorage');
  assert.equal(manifest.electron, '45.5.0');
});
