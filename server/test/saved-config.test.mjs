import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../app.mjs';
import { api, withApp, withServer, mockCloud, deferred } from './helpers.mjs';

const connect = (origin, pat = 'saved-test-only-pat') => api(origin, '/api/config', { method: 'POST', body: { pat } });
function savedPat(cacheDir) {
  const database = new DatabaseSync(join(cacheDir, 'config.sqlite'), { readOnly: true });
  try { return database.prepare('SELECT pat FROM credentials WHERE id = 1').get()?.pat ?? null; }
  finally { database.close(); }
}

function rejectWrites(cacheDir, action) {
  const database = new DatabaseSync(join(cacheDir, 'config.sqlite'));
  try { database.exec(`CREATE TRIGGER reject_credentials BEFORE ${action} ON credentials BEGIN SELECT RAISE(ABORT, 'TEST ONLY secret diagnostic'); END;`); }
  finally { database.close(); }
}

test('successful configuration saves normalized plaintext PAT only in the private configuration database', async () => {
  await withApp(mockCloud(), async (origin, app, cacheDir) => {
    const connected = await connect(origin, '  saved-test-only-pat  ');
    assert.equal(connected.status, 200);
    assert.ok((await readdir(cacheDir)).includes('config.sqlite'));
    assert.equal(savedPat(cacheDir), 'saved-test-only-pat');
    const publicConfig = await api(origin, '/api/config');
    assert.deepEqual(Object.keys(publicConfig.data).sort(), ['configured', 'revision', 'sync']);
    assert.equal(JSON.stringify(publicConfig.data).includes('saved-test-only-pat'), false);
    for (const name of await readdir(cacheDir)) {
      if (/^[a-f0-9]{64}\.sqlite/.test(name)) {
        assert.equal((await readFile(join(cacheDir, name))).includes(Buffer.from('saved-test-only-pat')), false);
      }
    }
  });
});

test('shutdown retains PAT and restart validates it automatically without another configuration POST', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app, cacheDir) => {
    const first = await connect(origin);
    await app.locals.shutdown();
    const before = cloud.calls.length;
    const restarted = createApp({ fetchImpl: cloud.fetch, cacheDir });
    await withServer(restarted, async secondOrigin => {
      const restored = await api(secondOrigin, '/api/config');
      assert.equal(restored.status, 200);
      assert.equal(restored.data.configured, true);
      assert.equal(restored.data.sync.status, 'ready');
      assert.notEqual(restored.data.revision, first.data.revision);
      assert.equal(savedPat(cacheDir), 'saved-test-only-pat');
      assert.ok(cloud.calls.slice(before).some(call => call.path === '/agents' && call.headers.get('authorization') === 'Bearer saved-test-only-pat'));
      assert.equal(cloud.calls.slice(before).some(call => call.method === 'POST'), false);
    });
  });
});

test('disconnect forgets saved PAT, retains history files and stays disconnected after restart', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app, cacheDir) => {
    assert.equal((await connect(origin)).status, 200);
    const cache = app.locals.configStore.snapshot().cache;
    const files = (await readdir(cacheDir)).filter(name => /^[a-f0-9]{64}\.sqlite$/.test(name));
    assert.equal((await api(origin, '/api/config', { method: 'DELETE' })).status, 204);
    assert.ok((await readdir(cacheDir)).includes('config.sqlite'));
    assert.equal(savedPat(cacheDir), null);
    assert.deepEqual((await readdir(cacheDir)).filter(name => /^[a-f0-9]{64}\.sqlite$/.test(name)), files);
    assert.throws(() => cache.listBots(), { code: 'CACHE_ERROR' });
    const bytes = await readFile(join(cacheDir, 'config.sqlite'));
    assert.equal(bytes.includes(Buffer.from('saved-test-only-pat')), false);
    assert.equal((await api(origin, '/api/config', { method: 'DELETE' })).status, 204);
    await app.locals.shutdown();
    const before = cloud.calls.length;
    await withServer(createApp({ fetchImpl: cloud.fetch, cacheDir }), async secondOrigin => {
      assert.equal((await api(secondOrigin, '/api/config')).data.configured, false);
      assert.equal(cloud.calls.length, before);
    });
  });
});

test('failed candidate validation or synchronization preserves the previously saved PAT', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app, cacheDir) => {
    await connect(origin);
    assert.ok((await readdir(cacheDir)).includes('config.sqlite'));
    assert.equal((await connect(origin, 'invalid-test-pat')).status, 401);
    assert.equal(savedPat(cacheDir), 'saved-test-only-pat');
    cloud.hooks.set('GET /sessions', () => cloud.error(503));
    assert.equal((await connect(origin, 'failed-sync-test-pat')).status, 502);
    assert.equal(savedPat(cacheDir), 'saved-test-only-pat');
    cloud.hooks.clear();
    await app.locals.shutdown();
    await withServer(createApp({ fetchImpl: cloud.fetch, cacheDir }), async secondOrigin => {
      assert.equal((await api(secondOrigin, '/api/config')).data.configured, true);
      assert.equal(savedPat(cacheDir), 'saved-test-only-pat');
    });
  });
});

test('saving a replacement PAT failure cannot activate it or overwrite the previous saved configuration', async () => {
  await withApp(mockCloud(), async (origin, app, cacheDir) => {
    const original = await connect(origin);
    assert.ok((await readdir(cacheDir)).includes('config.sqlite'));
    rejectWrites(cacheDir, 'UPDATE');
    const result = await connect(origin, 'replacement-test-only-pat');
    assert.equal(result.status, 503);
    assert.equal(result.data.error.code, 'CACHE_ERROR');
    assert.equal(JSON.stringify(result.data).includes('secret diagnostic'), false);
    assert.equal((await api(origin, '/api/config')).data.revision, original.data.revision);
    assert.equal(app.locals.configStore.snapshot().pat, 'saved-test-only-pat');
    assert.equal(savedPat(cacheDir), 'saved-test-only-pat');
  });
});

test('failed credential deletion returns an error rather than claiming the PAT was forgotten', async () => {
  await withApp(mockCloud(), async (origin, app, cacheDir) => {
    await connect(origin);
    assert.ok((await readdir(cacheDir)).includes('config.sqlite'));
    rejectWrites(cacheDir, 'DELETE');
    const result = await api(origin, '/api/config', { method: 'DELETE' });
    assert.equal(result.status, 503);
    assert.equal(result.data.error.code, 'CACHE_ERROR');
    assert.equal(savedPat(cacheDir), 'saved-test-only-pat');
    assert.equal((await api(origin, '/api/config')).data.configured, false);
  });
});

test('a rejected manual candidate after startup failure does not disable later saved PAT recovery', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app, cacheDir) => {
    await connect(origin);
    await app.locals.shutdown();
    cloud.hooks.set('GET /agents', () => cloud.error(503));
    await withServer(createApp({ fetchImpl: cloud.fetch, cacheDir }), async secondOrigin => {
      assert.equal((await api(secondOrigin, '/api/config')).status, 502);
      assert.equal((await connect(secondOrigin, 'invalid-test-pat')).status, 401);
      assert.equal(savedPat(cacheDir), 'saved-test-only-pat');
      cloud.hooks.clear();
      const recovered = await api(secondOrigin, '/api/config');
      assert.equal(recovered.status, 200);
      assert.equal(recovered.data.configured, true);
      assert.equal(savedPat(cacheDir), 'saved-test-only-pat');
    });
  });
});

test('a rejected manual candidate before the first configuration GET can still recover the saved PAT', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app, cacheDir) => {
    await connect(origin);
    await app.locals.shutdown();
    const failedRestore = deferred();
    cloud.hooks.set('GET /agents', () => { failedRestore.resolve(); return cloud.error(503); });
    await withServer(createApp({ fetchImpl: cloud.fetch, cacheDir }), async secondOrigin => {
      await failedRestore.promise;
      await new Promise(resolve => setImmediate(resolve));
      assert.equal((await connect(secondOrigin, 'invalid-test-pat')).status, 401);
      cloud.hooks.clear();
      const recovered = await api(secondOrigin, '/api/config');
      assert.equal(recovered.data.configured, true);
      assert.equal(savedPat(cacheDir), 'saved-test-only-pat');
    });
  });
});

test('configuration GET during a manual candidate after startup failure cannot cancel that candidate', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app, cacheDir) => {
    await connect(origin);
    await app.locals.shutdown();
    cloud.hooks.set('GET /agents', () => cloud.error(503));
    await withServer(createApp({ fetchImpl: cloud.fetch, cacheDir }), async secondOrigin => {
      assert.equal((await api(secondOrigin, '/api/config')).status, 502);
      const entered = deferred(), release = deferred();
      cloud.hooks.set('GET /agents', async call => {
        if (call.headers.get('authorization') === 'Bearer newer-manual-test-pat') { entered.resolve(); await release.promise; }
      });
      const manual = connect(secondOrigin, 'newer-manual-test-pat');
      try {
        await entered.promise;
        assert.equal((await api(secondOrigin, '/api/config')).data.configured, false);
        const call = cloud.calls.find(call => call.headers.get('authorization') === 'Bearer newer-manual-test-pat');
        assert.equal(call.signal.aborted, false);
        release.resolve();
        assert.equal((await manual).status, 200);
        assert.equal(savedPat(cacheDir), 'newer-manual-test-pat');
      } finally { release.resolve(); await manual; }
    });
  });
});

test('temporary startup failure retains PAT and a later configuration GET retries read-only recovery', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app, cacheDir) => {
    await connect(origin);
    await app.locals.shutdown();
    cloud.hooks.set('GET /agents', () => cloud.error(503));
    await withServer(createApp({ fetchImpl: cloud.fetch, cacheDir }), async secondOrigin => {
      const failed = await api(secondOrigin, '/api/config');
      assert.equal(failed.status, 502);
      assert.equal(savedPat(cacheDir), 'saved-test-only-pat');
      assert.equal((await api(secondOrigin, '/api/bots')).status, 401);
      cloud.hooks.clear();
      const recovered = await api(secondOrigin, '/api/config');
      assert.equal(recovered.status, 200);
      assert.equal(recovered.data.configured, true);
    });
  });
});

test('startup invalid PAT is forgotten and cannot be used to expose cached business data', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app, cacheDir) => {
    await connect(origin);
    await app.locals.shutdown();
    cloud.hooks.set('GET /agents', () => cloud.error(401));
    await withServer(createApp({ fetchImpl: cloud.fetch, cacheDir }), async secondOrigin => {
      const result = await api(secondOrigin, '/api/config');
      assert.equal(result.status, 401);
      assert.equal(savedPat(cacheDir), null);
      assert.equal((await api(secondOrigin, '/api/config')).data.configured, false);
      assert.equal((await api(secondOrigin, '/api/bots')).status, 401);
    });
  });
});

test('disconnect during startup recovery prevents late validation from restoring a saved PAT', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app, cacheDir) => {
    await connect(origin);
    await app.locals.shutdown();
    const entered = deferred(), release = deferred();
    cloud.hooks.set('GET /agents', async () => { entered.resolve(); await release.promise; });
    await withServer(createApp({ fetchImpl: cloud.fetch, cacheDir }), async secondOrigin => {
      const checking = api(secondOrigin, '/api/config');
      try {
        await entered.promise;
        assert.equal((await api(secondOrigin, '/api/config', { method: 'DELETE' })).status, 204);
        release.resolve();
        assert.equal((await checking).data.configured, false);
        assert.equal(savedPat(cacheDir), null);
      } finally { release.resolve(); await checking; }
    });
  });
});

test('business PAT401 with a credential deletion failure still clears memory and returns a sanitized error', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app, cacheDir) => {
    const active = await connect(origin);
    rejectWrites(cacheDir, 'DELETE');
    cloud.hooks.set('GET /agents', () => cloud.error(401));
    const result = await api(origin, '/api/bots', { revision: active.data.revision });
    assert.equal(result.status, 503);
    assert.equal(result.data.error.code, 'CACHE_ERROR');
    assert.equal(JSON.stringify(result.data).includes('secret diagnostic'), false);
    assert.equal(app.locals.configStore.snapshot().pat, null);
  });
});

test('current business PAT401 forgets persisted credentials but candidate401 does not', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app, cacheDir) => {
    const active = await connect(origin);
    assert.ok((await readdir(cacheDir)).includes('config.sqlite'));
    cloud.hooks.set('GET /agents', () => cloud.error(401));
    assert.equal((await api(origin, '/api/bots', { revision: active.data.revision })).status, 401);
    assert.equal(savedPat(cacheDir), null);
    assert.equal((await api(origin, '/api/config')).data.configured, false);
  });
});
