import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { api, reserveFetchPort } from './helpers.mjs';

async function startBackend(dir) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const reserved = await reserveFetchPort();
    // The child must own the actual server.mjs listener, so release just before
    // spawning and retry only an address-bind failure in this unavoidable gap.
    await reserved.release();
    const child = spawn(process.execPath, ['server.mjs'], {
      cwd: fileURLToPath(new URL('../', import.meta.url)),
      env: { ...process.env, HOST: '127.0.0.1', PORT: String(reserved.port), QODERBOT_CACHE_DIR: dir },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const exited = once(child, 'exit');
    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk.toString(); });
    try {
      const origin = await new Promise((resolve, reject) => {
        let output = '';
        const timer = setTimeout(() => reject(new Error('Backend did not announce a listening address')), 5000);
        child.stdout.on('data', chunk => {
          output += chunk.toString();
          const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
          if (match) { clearTimeout(timer); resolve(match[0]); }
        });
        child.once('error', error => { clearTimeout(timer); reject(error); });
        child.once('exit', code => { clearTimeout(timer); reject(new Error(`Backend exited before listening: ${code}`)); });
      });
      assert.equal(new URL(origin).port, String(reserved.port));
      return { child, exited, origin };
    } catch (error) {
      if (child.exitCode == null) child.kill('SIGTERM');
      await exited;
      if (!stderr.includes('Backend could not listen') || attempt === 7) throw error;
    }
  }
}

test('standalone start file listens on loopback and serves unconfigured health/config/401', { timeout: 10000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'qoderbot-startup-test-'));
  let started;
  try {
    started = await startBackend(dir);
    const { origin } = started;
    assert.deepEqual((await api(origin, '/api/health')).data, { status: 'ok' });
    assert.equal((await api(origin, '/api/config')).data.configured, false);
    const protectedResult = await api(origin, '/api/bots');
    assert.equal(protectedResult.status, 401);
    assert.equal(protectedResult.data.error.code, 'PAT_REQUIRED');
  } finally {
    if (started) {
      if (started.child.exitCode == null) started.child.kill('SIGTERM');
      await started.exited;
    }
    await rm(dir, { recursive: true, force: true });
  }
});
