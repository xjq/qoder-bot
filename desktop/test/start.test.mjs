import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const launcherModule = () => import('../scripts/start.mjs');

function childProcess() {
  const child = new EventEmitter();
  child.exitCode = null;
  child.signalCode = null;
  child.kills = [];
  child.kill = signal => { child.kills.push(signal); return true; };
  child.finish = (code, signal = null) => {
    child.exitCode = code;
    child.signalCode = signal;
    child.emit('exit', code, signal);
    child.emit('close', code, signal);
  };
  return child;
}

async function setup(t, extra = {}) {
  const root = await mkdtemp(join(tmpdir(), "qoder start ' & tests-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const child = childProcess();
  const signals = new EventEmitter();
  const calls = [];
  const exe = join(root, 'Local App Data', 'electron.exe');
  const options = {
    desktopRoot: root, ensureRuntime: async () => exe,
    spawnImpl: (...args) => { calls.push(args); return child; },
    env: { QODERBOT_DATA_DIR: join(root, 'new isolated data'), PATH: 'test-path' }, signals,
    ...extra,
  };
  return { root, child, signals, calls, exe, options };
}

async function started(f) {
  for (let count = 0; count < 10 && !f.calls.length; count++) await Promise.resolve();
  assert.equal(f.calls.length, 1, 'launcher should have spawned exactly one child');
}

function noSignalListeners(signals) {
  assert.equal(signals.listenerCount('SIGINT'), 0);
  assert.equal(signals.listenerCount('SIGTERM'), 0);
}

test('launcher directly spawns the ensured absolute exe with desktopRoot, safe options and child-only env', async t => {
  const { launchDesktop } = await launcherModule();
  const originalEnv = { ELECTRON_RUN_AS_NODE: '1', CHROME_CRASHPAD_PIPE_NAME: 'unsafe',
    electron_run_as_node: '1', Chrome_Crashpad_Pipe_Name: 'unsafe',
    QODERBOT_DATA_DIR: 'isolated data', OTHER_VARIABLE: 'keep' };
  const before = { ...originalEnv };
  const f = await setup(t, { env: originalEnv });
  const result = launchDesktop(f.options);
  await started(f);
  assert.deepEqual(f.calls[0], [f.exe, [f.root], {
    cwd: f.root, stdio: 'inherit', windowsHide: false,
    env: { QODERBOT_DATA_DIR: 'isolated data', OTHER_VARIABLE: 'keep' },
  }]);
  assert.deepEqual(originalEnv, before);
  f.child.finish(0);
  assert.deepEqual(await result, { code: 0, signal: null });
  noSignalListeners(f.signals);
});

for (const code of [0, 7, 1]) {
  test(`launcher preserves child exit code ${code} and removes only its listeners`, async t => {
    const { launchDesktop } = await launcherModule();
    const f = await setup(t);
    const unrelated = () => {};
    f.signals.on('SIGINT', unrelated);
    const result = launchDesktop(f.options);
    await started(f);
    f.child.finish(code);
    assert.deepEqual(await result, { code, signal: null });
    assert.deepEqual(f.signals.listeners('SIGINT'), [unrelated]);
    assert.equal(f.child.kills.length, 0);
  });
}

test('launcher reports an independently signaled child without masking its signal', async t => {
  const { launchDesktop } = await launcherModule();
  const f = await setup(t);
  const result = launchDesktop(f.options);
  await started(f);
  f.child.finish(null, 'SIGTERM');
  assert.deepEqual(await result, { code: null, signal: 'SIGTERM' });
  noSignalListeners(f.signals);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  test(`user ${signal} terminates only the owned child and propagates interruption even if Windows exits with a code`, async t => {
    const { launchDesktop } = await launcherModule();
    const f = await setup(t);
    const result = launchDesktop(f.options);
    await started(f);
    f.signals.emit(signal);
    assert.deepEqual(f.child.kills, [signal]);
    f.child.finish(1);
    assert.deepEqual(await result, { code: null, signal });
    noSignalListeners(f.signals);
  });
}

test('interrupt while ensuring runtime never launches a new child afterwards', async t => {
  const { launchDesktop } = await launcherModule();
  let release;
  const ready = new Promise(resolve => { release = resolve; });
  const f = await setup(t, { ensureRuntime: () => ready });
  const result = launchDesktop(f.options);
  f.signals.emit('SIGINT');
  release(f.exe);
  assert.deepEqual(await result, { code: null, signal: 'SIGINT' });
  assert.equal(f.calls.length, 0);
  noSignalListeners(f.signals);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  test(`repeated signal ${signal} is forwarded while the owned child remains alive`, async t => {
    const { launchDesktop } = await launcherModule();
    const f = await setup(t);
    const result = launchDesktop(f.options);
    await started(f);
    f.signals.emit(signal);
    f.signals.emit(signal);
    f.signals.emit(signal === 'SIGINT' ? 'SIGTERM' : 'SIGINT');
    try {
      assert.deepEqual(f.child.kills, [signal, signal, signal === 'SIGINT' ? 'SIGTERM' : 'SIGINT']);
    } finally {
      f.child.finish(1);
    }
    assert.deepEqual(await result, { code: null, signal });
    noSignalListeners(f.signals);
  });

  test(`preparation abort rejects promptly but launcher preserves the original ${signal}`, async t => {
    const { launchDesktop } = await launcherModule();
    let preparationSignal;
    let rejectPreparation;
    const f = await setup(t, { ensureRuntime: (options = {}) => {
      preparationSignal = options.signal;
      return new Promise((_, reject) => {
        rejectPreparation = reject;
        preparationSignal?.addEventListener('abort', () => reject(preparationSignal.reason), { once: true });
      });
    } });
    const unrelated = () => {};
    f.signals.on(signal, unrelated);
    const result = launchDesktop(f.options);
    // Attach before emitting: an abort rejection must be consumed by the launcher.
    const observed = result.then(value => ({ value }), error => ({ error }));
    try {
      f.signals.emit(signal);
      f.signals.emit(signal === 'SIGINT' ? 'SIGTERM' : 'SIGINT');
      let timer;
      const outcome = await Promise.race([observed, new Promise(resolve => {
        timer = setTimeout(() => resolve({ timeout: true }), 500);
      })]);
      clearTimeout(timer);
      assert.deepEqual(outcome, { value: { code: null, signal } }, 'interrupted preparation must finish without waiting for runtime download');
      assert.equal(preparationSignal.aborted, true);
      assert.equal(f.calls.length, 0);
      assert.deepEqual(f.signals.listeners(signal), [unrelated]);
      assert.equal(f.signals.listenerCount(signal === 'SIGINT' ? 'SIGTERM' : 'SIGINT'), 0);
    } finally {
      rejectPreparation(new DOMException('Test cleanup', 'AbortError'));
      await observed;
    }
  });

  test(`preparation failure after ${signal} is interruption, not generic error status`, async t => {
    const { launchDesktop } = await launcherModule();
    let rejectPreparation;
    const f = await setup(t, { ensureRuntime: () => new Promise((_, reject) => { rejectPreparation = reject; }) });
    const result = launchDesktop(f.options);
    const observed = result.then(value => ({ value }), error => ({ error }));
    f.signals.emit(signal);
    rejectPreparation(new Error('provider failed while aborting'));
    assert.deepEqual(await observed, { value: { code: null, signal } });
    assert.equal(f.calls.length, 0);
    noSignalListeners(f.signals);
  });
}

test('runtime errors prevent all child execution and leave no signal handlers', async t => {
  const { launchDesktop } = await launcherModule();
  const error = Object.assign(new Error('invalid runtime cache'), { code: 'ELECTRON_RUNTIME_INVALID' });
  const f = await setup(t, { ensureRuntime: async () => { throw error; } });
  await assert.rejects(launchDesktop(f.options), { code: 'ELECTRON_RUNTIME_INVALID' });
  assert.equal(f.calls.length, 0);
  noSignalListeners(f.signals);
});

for (const failure of ['throw', 'event']) {
  test(`spawn ${failure} failure is sanitized and cleans signal handlers`, async t => {
    const { launchDesktop } = await launcherModule();
    const f = await setup(t);
    if (failure === 'throw') f.options.spawnImpl = () => { throw new Error('external sensitive diagnostics'); };
    const result = launchDesktop(f.options);
    if (failure === 'event') {
      await started(f);
      f.child.emit('error', new Error('external sensitive diagnostics'));
    }
    await assert.rejects(result, error => error.code === 'ELECTRON_LAUNCH_FAILED' && !error.message.includes('external sensitive diagnostics'));
    noSignalListeners(f.signals);
  });
}

test('relative runtime executable is refused rather than resolved from source tree', async t => {
  const { launchDesktop } = await launcherModule();
  const f = await setup(t, { ensureRuntime: async () => 'node_modules/electron/dist/electron.exe' });
  await assert.rejects(launchDesktop(f.options), { code: 'ELECTRON_LAUNCH_FAILED' });
  assert.equal(f.calls.length, 0);
  noSignalListeners(f.signals);
});

test('importing launcher has no startup side effects', async () => {
  const url = new URL('../scripts/start.mjs', import.meta.url).href;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(url)}); console.log('import-only');`], {
    encoding: 'utf8', timeout: 5000, env: { ...process.env, LOCALAPPDATA: '' },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'import-only');
});

test('default launcher root is the desktop package, not the caller cwd', async t => {
  const { launchDesktop } = await launcherModule();
  const f = await setup(t);
  delete f.options.desktopRoot;
  const result = launchDesktop(f.options);
  await started(f);
  const expected = fileURLToPath(new URL('../', import.meta.url));
  assert.equal(f.calls[0][1].length, 1);
  assert.equal(resolve(f.calls[0][1][0]), resolve(expected));
  assert.equal(resolve(f.calls[0][2].cwd), resolve(expected));
  f.child.finish(0);
  await result;
});
