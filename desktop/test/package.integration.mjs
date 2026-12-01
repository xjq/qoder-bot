import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile, access, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import asar from '../node_modules/@electron/asar/lib/asar.js';
import { createFrontendServer } from '../src/http.mjs';

const exists = path => access(path).then(() => true, () => false);

test('Windows目录包保留独立IPC业务与许可，不包含HTTP BFF或外部Node', { timeout: 20000 }, async t => {
  if (process.platform !== 'win32') { t.skip('当前测试目标为Windows目录包'); return; }
  const packageDir = process.env.QODERBOT_PACKAGE_DIR || fileURLToPath(new URL('../dist-pack/win-unpacked/', import.meta.url));
  const resources = join(packageDir, 'resources');
  const archive = join(resources, 'app.asar');
  const files = asar.listPackage(archive).map(path => path.replaceAll('\\', '/'));
  assert.ok(files.includes('/desktop/src/main.mjs'));
  assert.ok(files.includes('/desktop/src/preload.cjs'));
  assert.ok(files.includes('/server/runtime.mjs'));
  assert.ok(files.includes('/server/cache-store.mjs'));
  assert.ok(files.includes('/server/cache-shape.mjs'));
  assert.equal(files.some(path => /(?:server\/server\.mjs|desktop\/src\/backend\.mjs|express|config\.sqlite|\.env(?:$|\/))/.test(path)), false);
  assert.equal(await exists(join(resources, 'runtime/node.exe')), false);
  assert.equal(await exists(join(resources, 'server/server.mjs')), false);
  assert.equal(await exists(join(resources, 'frontend/THIRD_PARTY_NOTICES.txt')), true);
  assert.equal(JSON.parse(asar.extractFile(archive, 'package.json').toString()).main, 'desktop/src/main.mjs');
  const manifest = JSON.parse(await readFile(join(resources, 'manifest.json'), 'utf8'));
  assert.equal(manifest.transport, 'ipc');
  assert.equal(manifest.credentialStorage, 'safeStorage');
  const frontend = await createFrontendServer({ root: join(resources, 'frontend'), port: 0 });
  t.after(() => frontend.close());
  assert.match(await (await fetch(frontend.url)).text(), /QoderBot/);
  assert.equal((await fetch(`${frontend.url}/api/config`)).status, 404);

  const directory = await mkdtemp(join(tmpdir(), 'qoderbot-package-ipc-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const probe = join(directory, 'probe.mjs');
  await writeFile(probe, `import {pathToFileURL} from 'node:url';
const {createDesktopRuntime}=await import(pathToFileURL(${JSON.stringify(join(archive, 'desktop/src/runtime.mjs'))}).href);
const runtime=await createDesktopRuntime({businessRoot:${JSON.stringify(archive)},dataDirectory:${JSON.stringify(join(directory, 'data'))},safeStorage:{isEncryptionAvailable:()=>true},fetchImpl:()=>{throw new Error('Unexpected network access')}});
const config=await runtime.execute('getConfig');
let code;try{await runtime.execute('listBots',{}, {revision:config.revision})}catch(error){code=error.code}
await runtime.shutdown();
console.log(JSON.stringify({electron:process.versions.electron,node:process.versions.node,configured:config.data.configured,secretReturned:'pat' in config.data,code}));`);
  const result = spawnSync(join(packageDir, 'QoderBot.exe'), [probe], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, cwd: directory, encoding: 'utf8', timeout: 10000 });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  const confirmation = JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1));
  assert.equal(confirmation.electron, manifest.electron);
  assert.match(confirmation.node, /^24\./);
  assert.equal(confirmation.configured, false);
  assert.equal(confirmation.secretReturned, false);
  assert.equal(confirmation.code, 'PAT_REQUIRED');
});
