import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const workspace = fileURLToPath(new URL('../../', import.meta.url));
const protection = {
  isEncryptionAvailable: () => true,
  encryptString: value => Buffer.from([...Buffer.from(value)].map(byte => byte ^ 0xa5)),
  decryptString: value => Buffer.from([...value].map(byte => byte ^ 0xa5)).toString(),
};

function cloud() {
  const calls = [];
  return {
    calls,
    fetchImpl: async (url, options) => {
      calls.push({ method: options.method, path: new URL(url).pathname });
      const path = new URL(url).pathname;
      let data;
      if (path.endsWith('/agents')) data = [];
      else if (path.endsWith('/environments')) data = [{ id: 'env_test', name: 'qoder-bot-env', config: { type: 'cloud' }, created_at: '2026-01-01T00:00:00Z' }];
      else throw new Error('Unexpected synthetic request');
      return new Response(JSON.stringify({ data, has_more: false, next_page: null, first_id: data[0]?.id ?? null, last_id: data.at(-1)?.id ?? null }), { headers: { 'Content-Type': 'application/json' } });
    },
  };
}

test('桌面可信业务独立配置、只读重启恢复和主动断开，不使用旧明文库', async t => {
  const { createDesktopRuntime } = await import('../src/runtime.mjs');
  const directory = await mkdtemp(join(tmpdir(), 'qoderbot-desktop-business-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const upstream = cloud();
  const options = { businessRoot: workspace, dataDirectory: directory, safeStorage: protection, fetchImpl: upstream.fetchImpl };
  let runtime = await createDesktopRuntime(options);
  t.after(() => runtime.shutdown());
  assert.equal((await runtime.execute('getConfig')).data.configured, false);
  const configured = await runtime.execute('configure', { pat: 'synthetic-runtime-pat' });
  assert.equal(configured.data.configured, true);
  assert.equal('pat' in configured.data, false);
  const files = await readdir(join(directory, 'client-v1', 'secure'));
  assert.equal(files.length, 1);
  assert.equal((await readFile(join(directory, 'client-v1', 'secure', files[0]))).includes(Buffer.from('synthetic-runtime-pat')), false);
  await runtime.shutdown();
  upstream.calls.length = 0;
  runtime = await createDesktopRuntime(options);
  const restored = await runtime.execute('getConfig');
  assert.equal(restored.data.configured, true);
  assert.notEqual(restored.revision, configured.revision);
  assert.equal(upstream.calls.every(call => call.method === 'GET'), true);
  await runtime.execute('disconnect');
  assert.equal((await runtime.execute('getConfig')).data.configured, false);
  assert.equal((await readdir(join(directory, 'client-v1', 'secure'))).length, 0);
});

test('系统加密不可用时拒绝启动业务，不回退明文', async () => {
  const { createDesktopRuntime } = await import('../src/runtime.mjs');
  await assert.rejects(createDesktopRuntime({ businessRoot: workspace, dataDirectory: 'unused',
    safeStorage: { isEncryptionAvailable: () => false } }), { code: 'CACHE_ERROR' });
});
