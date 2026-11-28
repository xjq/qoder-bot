import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { startBackend } from '../src/backend.mjs';
import { createFrontendServer } from '../src/http.mjs';

test('Windows包内Node与后端能在独立目录启动，本地API门禁不回退HTML', { timeout: 20000 }, async t => {
  if (process.platform !== 'win32') { t.skip('当前测试目标为Windows目录包'); return; }
  const resources = process.env.QODERBOT_PACKAGE_DIR
    ? join(process.env.QODERBOT_PACKAGE_DIR, 'resources')
    : fileURLToPath(new URL('../dist-pack/win-unpacked/resources/', import.meta.url));
  const cacheDir = await mkdtemp(join(tmpdir(), 'qoderbot-package-cache-'));
  let backend, frontend;
  try {
    backend = await startBackend({ runtime: join(resources, 'runtime', 'node.exe'), entry: join(resources, 'server', 'server.mjs'), environment: { PORT: '0', QODERBOT_CACHE_DIR: cacheDir } });
    frontend = await createFrontendServer({ root: join(resources, 'frontend'), backendUrl: backend.url, port: 0 });
    assert.match(await (await fetch(frontend.url)).text(), /QoderBot/);
    const configResponse = await fetch(`${frontend.url}/api/config`);
    assert.equal(configResponse.status, 200);
    const config = await configResponse.json();
    assert.equal(config.configured, false);
    assert.equal(config.sync.status, 'none');
    assert.equal(typeof config.revision, 'string');
    assert.equal('pat' in config, false);
    for (const method of ['GET', 'POST']) {
      const response = await fetch(`${frontend.url}/api/bots`, { method, headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-QoderBot-Client': 'web' }, ...(method === 'POST' ? { body: '{}' } : {}) });
      assert.equal(response.status, 401);
      assert.match(response.headers.get('Content-Type'), /application\/json/);
      assert.equal((await response.json()).error.code, 'PAT_REQUIRED');
    }
  } finally {
    await frontend?.close();
    await backend?.close();
    await rm(cacheDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});
