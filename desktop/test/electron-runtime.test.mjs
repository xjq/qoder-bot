import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import test from 'node:test';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const exists = path => access(path).then(() => true, () => false);
const runtimeModule = () => import('../scripts/electron-runtime.mjs');

async function fixture(t, { version = '45.5.0', arch = 'x64' } = {}) {
  const root = await mkdtemp(join(tmpdir(), "qoder runtime ' & $ tests-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const localAppData = join(root, 'Local App Data');
  const electronPackageDir = join(root, 'source tree', 'node_modules', 'electron');
  await mkdir(localAppData);
  await mkdir(electronPackageDir, { recursive: true });
  const archivePath = join(root, "official cache ' & $", `electron-v${version}-win32-${arch}.zip`);
  await mkdir(dirname(archivePath));
  const archive = Buffer.from(`synthetic archive ${version} ${arch}`);
  const executable = Buffer.from(`synthetic executable ${version} ${arch}`);
  await writeFile(archivePath, archive);
  const checksums = { [`electron-v${version}-win32-${arch}.zip`]: sha256(archive) };
  await writeFile(join(electronPackageDir, 'package.json'), JSON.stringify({ version, main: 'index.cjs' }));
  await writeFile(join(electronPackageDir, 'checksums.json'), JSON.stringify(checksums));
  // A present source executable must never become the Windows fallback.
  await mkdir(join(electronPackageDir, 'dist'));
  await writeFile(join(electronPackageDir, 'dist', 'electron.exe'), 'unsafe source executable');
  const downloads = [];
  const extractions = [];
  const options = {
    platform: 'win32', arch, localAppData, electronPackageDir,
    downloadArtifact: async details => { downloads.push(details); return archivePath; },
    extractArchive: async (archive, target) => {
      extractions.push({ archive, target });
      await writeFile(join(target, 'version'), version);
      await writeFile(join(target, 'electron.exe'), executable);
      await writeFile(join(target, 'support.dll'), 'synthetic support');
    },
  };
  const cacheParent = join(localAppData, 'QoderBot', 'runtime');
  const cache = join(cacheParent, `electron-${version}-win32-${arch}`);
  return { root, options, cacheParent, cache, archivePath, archive, executable, checksums, downloads, extractions };
}

test('Windows publishes a complete runtime at the fixed LocalAppData version/arch path', async t => {
  const f = await fixture(t);
  const { ensureElectronRuntime } = await runtimeModule();
  const executable = await ensureElectronRuntime(f.options);
  assert.equal(executable, join(f.cache, 'electron.exe'));
  assert.equal(isAbsolute(executable), true);
  assert.deepEqual(f.downloads, [{ version: '45.5.0', artifactName: 'electron', platform: 'win32', arch: 'x64', checksums: f.checksums }]);
  assert.equal(f.extractions[0].archive, f.archivePath);
  assert.equal(dirname(f.extractions[0].target), f.cacheParent);
  assert.notEqual(f.extractions[0].target, f.cache);
  assert.equal(await readFile(executable, 'utf8'), f.executable.toString());
  assert.equal(await readFile(join(f.cache, 'support.dll'), 'utf8'), 'synthetic support');
  assert.deepEqual(JSON.parse(await readFile(join(f.cache, 'manifest.json'), 'utf8')), {
    schemaVersion: 1, version: '45.5.0', platform: 'win32', arch: 'x64',
    archiveSHA: sha256(f.archive), exeSHA: sha256(f.executable),
  });
  assert.deepEqual(await readdir(f.cacheParent), ['electron-45.5.0-win32-x64']);
});

test('installed package version and arch have separate cache directories', async t => {
  const { ensureElectronRuntime } = await runtimeModule();
  const f = await fixture(t);
  const oldPath = await ensureElectronRuntime(f.options);
  await writeFile(join(f.options.electronPackageDir, 'package.json'), '{"version":"45.6.0"}');
  await writeFile(join(f.options.electronPackageDir, 'checksums.json'), JSON.stringify({
    'electron-v45.6.0-win32-arm64.zip': sha256(f.archive),
  }));
  const newPath = await ensureElectronRuntime({ ...f.options, arch: 'arm64', extractArchive: async (_, target) => {
    await writeFile(join(target, 'version'), '45.6.0');
    await writeFile(join(target, 'electron.exe'), 'arm64 executable');
  } });
  assert.equal(newPath, join(f.cacheParent, 'electron-45.6.0-win32-arm64', 'electron.exe'));
  assert.equal(await exists(oldPath), true);
  assert.equal(f.downloads[1].version, '45.6.0');
  assert.equal(f.downloads[1].arch, 'arm64');
});

test('a validated cache is reused without downloading or extracting', async t => {
  const { ensureElectronRuntime } = await runtimeModule();
  const f = await fixture(t);
  const first = await ensureElectronRuntime(f.options);
  const second = await ensureElectronRuntime({ ...f.options,
    downloadArtifact: () => assert.fail('valid cache must not download'),
    extractArchive: () => assert.fail('valid cache must not extract'),
  });
  assert.equal(second, first);
});

test('independent archive checksum mismatch refuses extraction and publishes nothing', async t => {
  const { ensureElectronRuntime } = await runtimeModule();
  const f = await fixture(t);
  await writeFile(f.archivePath, 'tampered zip');
  await assert.rejects(ensureElectronRuntime(f.options), { code: 'ELECTRON_RUNTIME_CHECKSUM' });
  assert.equal(f.extractions.length, 0);
  assert.equal(await exists(f.cache), false);
  assert.deepEqual(await readdir(f.cacheParent), []);
  assert.equal(await readFile(f.archivePath, 'utf8'), 'tampered zip');
});

test('failed extraction cleans only its own staging and preserves unrelated caches', async t => {
  const { ensureElectronRuntime } = await runtimeModule();
  const f = await fixture(t);
  await mkdir(join(f.cacheParent, 'other-cache'), { recursive: true });
  await writeFile(join(f.cacheParent, 'other-cache', 'keep'), 'keep');
  await assert.rejects(ensureElectronRuntime({ ...f.options, extractArchive: async (_, target) => {
    await writeFile(join(target, 'electron.exe'), 'partial');
    throw new Error('synthetic extractor failure');
  } }), { code: 'ELECTRON_RUNTIME_EXTRACT' });
  assert.equal(await exists(f.cache), false);
  assert.deepEqual(await readdir(f.cacheParent), ['other-cache']);
  assert.equal(await readFile(join(f.cacheParent, 'other-cache', 'keep'), 'utf8'), 'keep');
});

for (const mutation of ['exe', 'missing-exe', 'version', 'manifest', 'archiveSHA', 'arch']) {
  test(`damaged cache (${mutation}) is refused, never repaired or replaced with source exe`, async t => {
    const { ensureElectronRuntime } = await runtimeModule();
    const f = await fixture(t);
    await ensureElectronRuntime(f.options);
    if (mutation === 'exe') await writeFile(join(f.cache, 'electron.exe'), 'tampered');
    else if (mutation === 'missing-exe') await rm(join(f.cache, 'electron.exe'));
    else if (mutation === 'version') await writeFile(join(f.cache, 'version'), '45.0.0');
    else if (mutation === 'manifest') await writeFile(join(f.cache, 'manifest.json'), '{}');
    else {
      const manifest = JSON.parse(await readFile(join(f.cache, 'manifest.json'), 'utf8'));
      manifest[mutation] = mutation === 'arch' ? 'arm64' : '0'.repeat(64);
      await writeFile(join(f.cache, 'manifest.json'), JSON.stringify(manifest));
    }
    const before = await readdir(f.cache);
    await assert.rejects(ensureElectronRuntime({ ...f.options,
      downloadArtifact: () => assert.fail('corruption must not download'),
      extractArchive: () => assert.fail('corruption must not extract'),
    }), { code: 'ELECTRON_RUNTIME_INVALID' });
    assert.deepEqual(await readdir(f.cache), before);
  });
}

test('an unfamiliar empty destination is rejected and left untouched', async t => {
  const { ensureElectronRuntime } = await runtimeModule();
  const f = await fixture(t);
  await mkdir(f.cache, { recursive: true });
  await assert.rejects(ensureElectronRuntime(f.options), { code: 'ELECTRON_RUNTIME_INVALID' });
  assert.deepEqual(await readdir(f.cache), []);
  assert.equal(f.downloads.length, 0);
});

for (const missing of ['version', 'electron.exe', 'wrong-version']) {
  test(`extraction with ${missing} cannot publish an incomplete runtime`, async t => {
    const { ensureElectronRuntime } = await runtimeModule();
    const f = await fixture(t);
    await assert.rejects(ensureElectronRuntime({ ...f.options, extractArchive: async (_, target) => {
      if (missing !== 'version') await writeFile(join(target, 'version'), missing === 'wrong-version' ? '45.0.0' : '45.5.0');
      if (missing !== 'electron.exe') await writeFile(join(target, 'electron.exe'), f.executable);
    } }), { code: 'ELECTRON_RUNTIME_INVALID' });
    assert.equal(await exists(f.cache), false);
    assert.deepEqual(await readdir(f.cacheParent), []);
  });
}

test('concurrent preparation reuses the winner and never exposes partial target content', async t => {
  const { ensureElectronRuntime } = await runtimeModule();
  const f = await fixture(t);
  let release;
  const barrier = new Promise(resolve => { release = resolve; });
  let entered = 0;
  const options = { ...f.options, extractArchive: async (archive, target) => {
    assert.equal(await exists(f.cache), false);
    if (++entered === 2) release();
    await barrier;
    await f.options.extractArchive(archive, target);
  } };
  const results = await Promise.all([ensureElectronRuntime(options), ensureElectronRuntime(options)]);
  assert.deepEqual(results, [join(f.cache, 'electron.exe'), join(f.cache, 'electron.exe')]);
  assert.deepEqual(await readdir(f.cacheParent), ['electron-45.5.0-win32-x64']);
});

test('unfamiliar destination created during extraction is not overwritten', async t => {
  const { ensureElectronRuntime } = await runtimeModule();
  const f = await fixture(t);
  await assert.rejects(ensureElectronRuntime({ ...f.options, extractArchive: async (archive, target) => {
    await f.options.extractArchive(archive, target);
    await mkdir(f.cache);
    await writeFile(join(f.cache, 'keep'), 'unfamiliar');
  } }), { code: 'ELECTRON_RUNTIME_INVALID' });
  assert.deepEqual(await readdir(f.cache), ['keep']);
  assert.deepEqual(await readdir(f.cacheParent), ['electron-45.5.0-win32-x64']);
});

test('missing or relative LocalAppData is rejected instead of using the source tree', async t => {
  const { ensureElectronRuntime } = await runtimeModule();
  const f = await fixture(t);
  for (const localAppData of [null, '', 'relative/path']) {
    await assert.rejects(ensureElectronRuntime({ ...f.options, localAppData }), { code: 'ELECTRON_RUNTIME_LOCATION' });
  }
  assert.equal(f.downloads.length, 0);
});

test('an exact artifact checksum is mandatory before download', async t => {
  const { ensureElectronRuntime } = await runtimeModule();
  const f = await fixture(t);
  await writeFile(join(f.options.electronPackageDir, 'checksums.json'), '{"electron-v45.4.0-win32-x64.zip":"wrong"}');
  await assert.rejects(ensureElectronRuntime(f.options), { code: 'ELECTRON_RUNTIME_CHECKSUM' });
  assert.equal(f.downloads.length, 0);
});

test('non-Windows uses the installed Electron package resolver without Windows preparation', async t => {
  const { ensureElectronRuntime } = await runtimeModule();
  const f = await fixture(t);
  const sourceExecutable = join(f.options.electronPackageDir, 'dist', 'electron');
  await writeFile(join(f.options.electronPackageDir, 'index.cjs'), `module.exports = ${JSON.stringify(sourceExecutable)};`);
  assert.equal(await ensureElectronRuntime({ ...f.options, platform: 'linux', localAppData: undefined }), sourceExecutable);
  assert.equal(f.downloads.length, 0);
  assert.equal(f.extractions.length, 0);
});

test('PowerShell extraction passes hostile/spaced paths only through child env and has no permission commands', async () => {
  const { extractElectronArchive } = await runtimeModule();
  const archive = "C:\\Official Cache\\a ' ; $x &.zip";
  const target = "C:\\Local App Data\\b ' ; $y &";
  const calls = [];
  await extractElectronArchive(archive, target, { spawnImpl: (exe, args, options) => {
    calls.push({ exe, args, options });
    const child = new EventEmitter();
    queueMicrotask(() => child.emit('close', 0, null));
    return child;
  } });
  assert.equal(calls.length, 1);
  const { exe, args, options } = calls[0];
  assert.equal(exe, 'powershell.exe');
  assert.deepEqual(args.slice(0, 4), ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command']);
  assert.equal(args.length, 5);
  assert.equal(args[4], "$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory($env:QODERBOT_RUNTIME_ARCHIVE, $env:QODERBOT_RUNTIME_TARGET)");
  assert.equal(options.env.QODERBOT_RUNTIME_ARCHIVE, archive);
  assert.equal(options.env.QODERBOT_RUNTIME_TARGET, target);
  assert.equal(options.shell, undefined);
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

async function promptly(promise) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('interrupted operation did not settle promptly')), 500);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

function mockBuiltin(t, object, method, implementation) {
  const mock = t.mock.method(object, method, implementation);
  syncBuiltinESMExports();
  t.after(() => { mock.mock.restore(); syncBuiltinESMExports(); });
}

for (const provider of ['abort-aware', 'never-settles']) {
  test(`abort: hung ${provider} download is signaled, cleans owned staging and never launches UI`, async t => {
    const { ensureElectronRuntime } = await runtimeModule();
    const { launchDesktop } = await import('../scripts/start.mjs');
    const f = await fixture(t);
    const started = deferred();
    const download = deferred();
    const signals = new EventEmitter();
    const unrelated = join(f.cacheParent, '.someone-elses-staging');
    await mkdir(unrelated, { recursive: true });
    await writeFile(join(unrelated, 'keep'), 'keep');
    let downloadSignal;
    let cancelled = false;
    let spawned = false;
    const result = launchDesktop({ desktopRoot: f.root, signals,
      spawnImpl: () => { spawned = true; throw new Error('UI must not launch'); },
      ensureRuntime: ({ signal } = {}) => ensureElectronRuntime({ ...f.options, signal,
        downloadArtifact: details => {
          downloadSignal = details.downloadOptions?.signal;
          downloadSignal?.addEventListener('abort', () => {
            cancelled = true;
            if (provider === 'abort-aware') download.reject(downloadSignal.reason);
          }, { once: true });
          started.resolve();
          return download.promise;
        },
      }),
    });
    const observed = result.then(value => ({ value }), error => ({ error }));
    await started.promise;
    signals.emit('SIGINT');
    try {
      assert.deepEqual(await promptly(observed), { value: { code: null, signal: 'SIGINT' } });
      assert.equal(cancelled, true, 'the actual downloader must receive the aborted signal');
      assert.equal(downloadSignal.aborted, true);
      assert.equal(spawned, false);
      assert.deepEqual(await readdir(f.cacheParent), ['.someone-elses-staging']);
      assert.equal(await exists(f.cache), false);
      assert.equal(await readFile(f.archivePath, 'utf8'), f.archive.toString());
      assert.equal(signals.listenerCount('SIGINT'), 0);
      assert.equal(signals.listenerCount('SIGTERM'), 0);
    } finally {
      download.resolve(f.archivePath);
      await observed;
    }
  });
}

test('abort: already interrupted preparation touches no runtime location and never downloads or extracts', async t => {
  const { ensureElectronRuntime, extractElectronArchive } = await runtimeModule();
  const f = await fixture(t);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(ensureElectronRuntime({ ...f.options, localAppData: null, signal: controller.signal }), { name: 'AbortError' });
  await assert.rejects(extractElectronArchive(f.archivePath, f.root, { signal: controller.signal,
    spawnImpl: () => assert.fail('already interrupted extractor must not spawn'),
  }), { name: 'AbortError' });
  assert.equal(f.downloads.length, 0);
  assert.equal(f.extractions.length, 0);
  assert.equal(await exists(f.cacheParent), false);
});

test('abort: partial PowerShell extraction kills only its child and waits for close before staging cleanup', async t => {
  const { ensureElectronRuntime, extractElectronArchive } = await runtimeModule();
  const f = await fixture(t);
  const controller = new AbortController();
  const started = deferred();
  const child = new EventEmitter();
  const kills = [];
  child.kill = signal => { kills.push(signal); return true; };
  let staging;
  let settled = false;
  const result = ensureElectronRuntime({ ...f.options, signal: controller.signal,
    extractArchive: (archive, target, options) => extractElectronArchive(archive, target, { ...options,
      spawnImpl: (_, __, { env }) => {
        staging = env.QODERBOT_RUNTIME_TARGET;
        writeFile(join(staging, 'partial.dll'), 'partial').then(started.resolve, started.reject);
        return child;
      },
    }),
  });
  const observed = result.then(value => ({ value }), error => ({ error })).then(outcome => { settled = true; return outcome; });
  await started.promise;
  controller.abort();
  try {
    await nextTurn();
    assert.deepEqual(kills, ['SIGTERM'], 'abort must terminate the owned extractor');
    assert.equal(settled, false, 'cleanup must not race the still-running extractor');
    assert.equal(await readFile(join(staging, 'partial.dll'), 'utf8'), 'partial');
    child.emit('error', new Error('error during termination'));
    child.emit('exit', null, 'SIGTERM');
    await nextTurn();
    assert.equal(settled, false, 'error/exit is not confirmation that all child handles closed');
    assert.equal(await exists(staging), true);
    child.emit('close', null, 'SIGTERM');
    assert.equal((await promptly(observed)).error?.name, 'AbortError');
    assert.equal(await exists(staging), false);
    assert.equal(await exists(f.cache), false);
    assert.deepEqual(await readdir(f.cacheParent), []);
  } finally {
    child.emit('close', 1, null);
    await observed;
  }
});

test('abort: checksum read stream is destroyed and cancellation is not a download/checksum error', async t => {
  const { ensureElectronRuntime } = await runtimeModule();
  const f = await fixture(t);
  const controller = new AbortController();
  const opened = deferred();
  const original = fs.createReadStream;
  let stream;
  mockBuiltin(t, fs, 'createReadStream', (path, options) => {
    const result = original(path, options);
    if (path === f.archivePath) {
      stream = result;
      result._read = () => {}; // Simulate a filesystem read that never completes.
      result.once('open', opened.resolve);
    }
    return result;
  });
  const result = ensureElectronRuntime({ ...f.options, signal: controller.signal });
  const observed = result.then(value => ({ value }), error => ({ error }));
  await opened.promise;
  controller.abort();
  try {
    assert.equal((await promptly(observed)).error?.name, 'AbortError');
    assert.equal(stream.destroyed, true);
    assert.equal(f.extractions.length, 0);
    assert.deepEqual(await readdir(f.cacheParent), []);
  } finally {
    stream.destroy(new DOMException('Test cleanup', 'AbortError'));
    await observed;
  }
});

for (const boundary of ['cache-validation', 'payload-validation', 'manifest-write', 'before-rename', 'after-rename']) {
  test(`abort: ${boundary} await boundary cannot publish or return a runtime after interruption`, async t => {
    const { ensureElectronRuntime } = await runtimeModule();
    const f = await fixture(t);
    if (boundary === 'cache-validation') await ensureElectronRuntime(f.options);
    const controller = new AbortController();
    const entered = deferred();
    const release = deferred();
    let paused = false;
    let renameCalls = 0;
    const originalRename = fsPromises.rename;
    mockBuiltin(t, fsPromises, 'rename', async (...args) => {
      renameCalls++;
      const value = await originalRename(...args);
      if (boundary === 'after-rename') {
        entered.resolve();
        await release.promise;
      }
      return value;
    });
    const method = boundary === 'manifest-write' ? 'writeFile' : boundary === 'before-rename' ? 'lstat' : 'readFile';
    const original = fsPromises[method];
    mockBuiltin(t, fsPromises, method, async (path, ...args) => {
      const matches = boundary === 'cache-validation' ? path === join(f.cache, 'manifest.json')
        : boundary === 'payload-validation' ? dirname(path) !== f.cache && path.endsWith('version')
        : boundary === 'manifest-write' ? path.endsWith('manifest.json')
        : boundary === 'before-rename' ? path === f.cache && f.extractions.length > 0
        : false;
      if (!paused && matches) {
        paused = true;
        // Keep real I/O and errors, but pause its completion at the external boundary.
        const outcome = await original(path, ...args).then(value => ({ value }), error => ({ error }));
        entered.resolve();
        await release.promise;
        if (outcome.error) throw outcome.error;
        return outcome.value;
      }
      return original(path, ...args);
    });
    const result = ensureElectronRuntime({ ...f.options, signal: controller.signal });
    const observed = result.then(value => ({ value }), error => ({ error }));
    try {
      await promptly(entered.promise);
      controller.abort();
      release.resolve();
      assert.equal((await promptly(observed)).error?.name, 'AbortError');
      const keepCache = boundary === 'cache-validation' || boundary === 'after-rename';
      assert.equal(await exists(f.cache), keepCache);
      assert.equal(renameCalls, boundary === 'after-rename' ? 1 : 0);
      assert.deepEqual(await readdir(f.cacheParent), keepCache ? ['electron-45.5.0-win32-x64'] : []);
      if (keepCache) {
        assert.equal(await readFile(join(f.cache, 'electron.exe'), 'utf8'), f.executable.toString());
        // Finished legal caches survive abort and remain reusable.
        assert.equal(await ensureElectronRuntime(f.options), join(f.cache, 'electron.exe'));
      }
    } finally {
      release.resolve();
      await observed;
    }
  });
}

test('PowerShell failure is rejected without leaking external diagnostic text', async () => {
  const { extractElectronArchive } = await runtimeModule();
  for (const failure of ['error', 'exit']) {
    await assert.rejects(extractElectronArchive('archive', 'target', { spawnImpl: () => {
      const child = new EventEmitter();
      queueMicrotask(() => failure === 'error' ? child.emit('error', new Error('external sensitive diagnostic')) : child.emit('close', 1, null));
      return child;
    } }), error => error.code === 'ELECTRON_RUNTIME_EXTRACT' && !error.message.includes('external sensitive diagnostic'));
  }
});
