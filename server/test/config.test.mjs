import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { request } from 'node:http';
import { api, withApp, mockCloud, deferred } from './helpers.mjs';

const connect = (origin, pat = 'test-only-pat') => api(origin, '/api/config', { method: 'POST', body: { pat } });

test('malformed candidate verification cannot create an environment before valid metadata', async () => {
  const cloud = mockCloud(); cloud.environments.length = 0;
  cloud.hooks.set('GET /agents', () => cloud.json({ data: null, has_more: false }));
  await withApp(cloud, async origin => {
    const result = await connect(origin);
    assert.equal(result.status, 502);
    assert.equal((await api(origin, '/api/config')).data.configured, false);
    assert.equal(cloud.calls.some(call => call.path === '/environments'), false);
  });
});

test('same PAT atomic replacement keeps the new handle open and metadata failure preserves it', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app) => {
    const first = await connect(origin);
    const oldCache = app.locals.configStore.snapshot().cache;
    const second = await connect(origin);
    assert.notEqual(first.data.revision, second.data.revision);
    assert.throws(() => oldCache.listBots(), error => error.code === 'CACHE_ERROR');
    const current = app.locals.configStore.snapshot().cache;
    assert.equal(current.listBots().length, 1);
    assert.notEqual(oldCache, current); assert.equal(oldCache.id, current.id);
    cloud.hooks.set('GET /sessions', () => cloud.error(503));
    const failed = await connect(origin, 'candidate-sync-failure');
    assert.equal(failed.status, 502);
    assert.equal(app.locals.configStore.snapshot().cache, current);
    assert.equal((await api(origin, '/api/config')).data.revision, second.data.revision);
    assert.equal(cloud.calls.some(call => call.path === '/models'), false);
  });
});

test('configuration precedence follows header receipt, not completion of delayed JSON bodies', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app) => {
    const active = await connect(origin);
    const entered = deferred();
    const originalHandle = app.handle;
    app.handle = function(req, res, ...args) {
      if (req.url === '/api/config' && req.method === 'POST') entered.resolve();
      return originalHandle.call(this, req, res, ...args);
    };
    let resolve, reject;
    const result = new Promise((yes, no) => { resolve = yes; reject = no; });
    const pending = request(`${origin}/api/config`, { method: 'POST', headers: {
      'Content-Type': 'application/json', 'X-QoderBot-Client': 'web',
    } }, res => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    pending.on('error', reject);
    pending.flushHeaders();
    await entered.promise;
    const disconnected = await api(origin, '/api/config', { method: 'DELETE' });
    pending.end(JSON.stringify({ pat: 'late-body-test-pat' }));
    assert.equal(await result, 409);
    const state = (await api(origin, '/api/config')).data;
    assert.equal(state.configured, false); assert.notEqual(state.revision, active.data.revision);
    assert.equal(cloud.calls.some(call => call.headers.get('authorization') === 'Bearer late-body-test-pat'), false);
  });
});

test('delayed DELETE body cannot clear a configuration received after its headers', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app) => {
    await connect(origin);
    const entered = deferred(), result = deferred();
    const originalHandle = app.handle;
    app.handle = function(req, res, ...args) {
      const handled = originalHandle.call(this, req, res, ...args);
      if (req.url === '/api/config' && req.method === 'DELETE') entered.resolve();
      return handled;
    };
    const pending = request(`${origin}/api/config`, { method: 'DELETE', headers: {
      'Content-Type': 'application/json', 'X-QoderBot-Client': 'web', 'Content-Length': '2',
    } }, res => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => result.resolve({ status: res.statusCode, body }));
    });
    pending.on('error', result.reject);
    try {
      pending.flushHeaders();
      await entered.promise;
      const newer = await connect(origin, 'newer-than-delete-test-pat');
      assert.equal(newer.status, 200);
      pending.end('{}');
      const stale = await result.promise;
      assert.equal(stale.status, 409);
      assert.equal(JSON.parse(stale.body).error.code, 'CONFIG_CHANGED');
      const state = (await api(origin, '/api/config')).data;
      assert.equal(state.configured, true);
      assert.equal(state.revision, newer.data.revision);
    } finally { pending.destroy(); }
  });
});

test('DELETE headers immediately invalidate an in-flight candidate before the DELETE body arrives', async () => {
  const cloud = mockCloud(), verifying = deferred(), release = deferred();
  cloud.hooks.set('GET /agents', async call => {
    if (call.headers.get('authorization') === 'Bearer pending-before-delete-test-pat') {
      verifying.resolve(); await release.promise;
    }
  });
  await withApp(cloud, async (origin, app) => {
    const candidate = connect(origin, 'pending-before-delete-test-pat');
    await verifying.promise;
    const entered = deferred(), result = deferred();
    const originalHandle = app.handle;
    app.handle = function(req, res, ...args) {
      const handled = originalHandle.call(this, req, res, ...args);
      if (req.url === '/api/config' && req.method === 'DELETE') entered.resolve();
      return handled;
    };
    const pending = request(`${origin}/api/config`, { method: 'DELETE', headers: {
      'Content-Type': 'application/json', 'X-QoderBot-Client': 'web', 'Content-Length': '2',
    } }, res => { res.resume(); res.on('end', () => result.resolve({ status: res.statusCode, revision: res.headers['x-qoderbot-revision'] })); });
    pending.on('error', result.reject);
    try {
      pending.flushHeaders();
      await entered.promise;
      const call = cloud.calls.find(call => call.headers.get('authorization') === 'Bearer pending-before-delete-test-pat');
      assert.equal(call.signal.aborted, true);
      release.resolve();
      assert.equal((await candidate).data.error.code, 'CONFIG_CHANGED');
      pending.end('{}');
      const disconnected = await result.promise;
      assert.equal(disconnected.status, 204);
      assert.equal(disconnected.revision, (await api(origin, '/api/config')).data.revision);
      assert.equal((await api(origin, '/api/config', { method: 'DELETE' })).status, 204);
    } finally { release.resolve(); pending.destroy(); await candidate; }
  });
});

test('two candidate configurations finishing in reverse order activate only the newest PAT', async () => {
  const cloud = mockCloud(); const entered = deferred(), release = deferred();
  cloud.hooks.set('GET /agents', async call => {
    if (call.headers.get('authorization') === 'Bearer first-candidate') { entered.resolve(); await release.promise; }
  });
  await withApp(cloud, async origin => {
    const first = connect(origin, 'first-candidate');
    await entered.promise;
    try {
      const second = await connect(origin, 'second-candidate');
      assert.equal(second.status, 200);
      release.resolve();
      assert.equal((await first).status, 409);
      assert.equal((await api(origin, '/api/config')).data.revision, second.data.revision);
    } finally { release.resolve(); }
  });
});

test('a late unauthorized response from an old revision cannot disconnect the newer PAT', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const old = await connect(origin, 'old-test-pat');
    const entered = deferred(), release = deferred();
    cloud.hooks.set('GET /agents', async call => {
      if (call.headers.get('authorization') === 'Bearer old-test-pat') { entered.resolve(); await release.promise; return cloud.error(401); }
    });
    const oldRead = api(origin, '/api/bots', { revision: old.data.revision });
    await entered.promise;
    try {
      const newer = await connect(origin, 'new-test-pat');
      assert.equal(newer.status, 200);
      release.resolve(); await oldRead;
      const state = (await api(origin, '/api/config')).data;
      assert.equal(state.configured, true);
      assert.equal(state.revision, newer.data.revision);
    } finally { release.resolve(); }
  });
});

test('same PAT reuses cache file, different PAT isolates files, restart automatically revalidates saved PAT', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app, cacheDir) => {
    const first = await connect(origin, 'cache-pat-a');
    assert.equal(first.status, 200);
    await api(origin, '/api/config', { method: 'DELETE' });
    const filesA = (await readdir(cacheDir)).filter(name => /^[a-f0-9]{64}\.sqlite$/.test(name));
    assert.equal(filesA.length, 1);
    assert.equal((await connect(origin, 'cache-pat-a')).status, 200);
    assert.deepEqual((await readdir(cacheDir)).filter(name => /^[a-f0-9]{64}\.sqlite$/.test(name)), filesA);
    assert.equal((await connect(origin, 'cache-pat-b')).status, 200);
    assert.equal((await readdir(cacheDir)).filter(name => /^[a-f0-9]{64}\.sqlite$/.test(name)).length, 2);
    await app.locals.shutdown();
    const { createApp } = await import('../app.mjs');
    const restarted = createApp({ fetchImpl: cloud.fetch, cacheDir });
    const { withServer } = await import('./helpers.mjs');
    await withServer(restarted, async secondOrigin => {
      assert.equal((await api(secondOrigin, '/api/config')).data.configured, true);
      assert.equal(restarted.locals.configStore.snapshot().pat, 'cache-pat-b');
    });
  });
});

test('current PAT401 disconnects and returns no cached data; explicit403 preserves config', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const active = await connect(origin);
    cloud.hooks.set('GET /agents', () => cloud.error(403));
    assert.equal((await api(origin, '/api/bots', { revision: active.data.revision })).status, 403);
    assert.equal((await api(origin, '/api/config')).data.configured, true);
    cloud.hooks.set('GET /agents', () => cloud.error(401));
    const rejected = await api(origin, '/api/bots', { revision: active.data.revision });
    assert.equal(rejected.status, 401);
    assert.equal((await api(origin, '/api/config')).data.configured, false);
  });
});

test('health/config work without PAT; protected API returns JSON401 and no upstream requests', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    assert.deepEqual((await api(origin, '/api/health')).data, { status: 'ok' });
    const state = await api(origin, '/api/config');
    assert.deepEqual(Object.keys(state.data).sort(), ['configured', 'revision', 'sync']);
    assert.equal(state.data.configured, false);
    assert.deepEqual(state.data.sync, { status: 'none', lastSyncedAt: null });
    assert.equal(state.headers.get('cache-control'), 'no-store');
    const bots = await api(origin, '/api/bots');
    assert.equal(bots.status, 401);
    assert.equal(bots.data.error.code, 'PAT_REQUIRED');
    assert.equal(cloud.calls.length, 0);
    assert.equal((await api(origin, '/api/not-a-route')).status, 404);
  });
});

test('verified PAT activates only after metadata sync; failed candidate preserves revision and cache', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app, cacheDir) => {
    const active = await connect(origin);
    assert.equal(active.status, 200);
    assert.equal(active.data.configured, true);
    assert.equal(active.data.sync.status, 'ready');
    const candidate = await connect(origin, 'invalid-test-pat');
    assert.equal(candidate.status, 401);
    const current = await api(origin, '/api/config');
    assert.equal(current.data.revision, active.data.revision);
    assert.equal(current.data.configured, true);
    assert.ok(!(JSON.stringify(current.data) + JSON.stringify(candidate.data)).includes('test-only-pat'));
    assert.equal(cloud.calls.some(call => call.path.endsWith('/events')), false);
    for (const name of await readdir(cacheDir)) {
      if (!/^[a-f0-9]{64}\.sqlite$/.test(name)) continue;
      const bytes = await readFile(join(cacheDir, name));
      assert.equal(bytes.includes(Buffer.from('test-only-pat')), false);
    }
    const stale = await api(origin, '/api/bots', { revision: 'old-revision' });
    assert.equal(stale.status, 409);
    assert.equal(stale.data.error.code, 'CONFIG_CHANGED');
  });
});

test('disconnect invalidates a delayed candidate and never revives configuration', async () => {
  const cloud = mockCloud();
  const entered = deferred(), release = deferred();
  cloud.hooks.set('GET /agents', async call => {
    if (call.headers.get('authorization') === 'Bearer delayed-test-pat') {
      entered.resolve(); await release.promise;
    }
  });
  await withApp(cloud, async origin => {
    const original = await connect(origin);
    const pending = connect(origin, 'delayed-test-pat');
    await entered.promise;
    try {
      const disconnected = await api(origin, '/api/config', { method: 'DELETE' });
      assert.equal(disconnected.status, 204);
      const oldCall = cloud.calls.find(call => call.headers.get('authorization') === 'Bearer delayed-test-pat');
      assert.equal(oldCall.signal.aborted, true);
      release.resolve();
      const result = await pending;
      assert.equal(result.status, 409);
      const state = (await api(origin, '/api/config')).data;
      assert.equal(state.configured, false);
      assert.notEqual(state.revision, original.data.revision);
      assert.equal((await api(origin, '/api/config', { method: 'DELETE' })).status, 204);
    } finally { release.resolve(); }
  });
});

test('invalid config input is rejected before any cloud work', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    for (const pat of ['', '   ', 'abc\r\ndef', 'x'.repeat(16001), 42]) {
      const result = await api(origin, '/api/config', { method: 'POST', body: { pat } });
      assert.equal(result.status, 400);
      assert.equal(result.data.error.code, 'INVALID_INPUT');
    }
    assert.equal(cloud.calls.length, 0);
  });
});
