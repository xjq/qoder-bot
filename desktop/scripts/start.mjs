import { spawn } from 'node:child_process';
import { constants } from 'node:os';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureElectronRuntime } from './electron-runtime.mjs';

const defaultDesktopRoot = resolve(fileURLToPath(new URL('../', import.meta.url)));
const launchError = () => Object.assign(new Error('Unable to launch the verified Electron runtime.'), { code: 'ELECTRON_LAUNCH_FAILED' });

export async function launchDesktop({
  desktopRoot = defaultDesktopRoot,
  ensureRuntime = ensureElectronRuntime,
  spawnImpl = spawn,
  env = process.env,
  signals = process,
} = {}) {
  desktopRoot = resolve(desktopRoot);
  let child;
  let interruptedSignal = null;
  let rejectLaunch;
  const controller = new AbortController();
  const interrupt = signal => {
    interruptedSignal ??= signal;
    controller.abort();
    if (child && child.exitCode === null && child.signalCode === null) {
      try { child.kill(signal); } catch { rejectLaunch?.(launchError()); }
    }
  };
  const onInterrupt = () => interrupt('SIGINT');
  const onTerminate = () => interrupt('SIGTERM');
  signals.on('SIGINT', onInterrupt);
  signals.on('SIGTERM', onTerminate);
  try {
    let executable;
    try {
      executable = await ensureRuntime({ signal: controller.signal });
    } catch (error) {
      if (interruptedSignal) return { code: null, signal: interruptedSignal };
      throw error;
    }
    if (interruptedSignal) return { code: null, signal: interruptedSignal };
    if (typeof executable !== 'string' || !isAbsolute(executable)) throw launchError();
    const childEnv = Object.fromEntries(Object.entries(env).filter(([key]) =>
      !['ELECTRON_RUN_AS_NODE', 'CHROME_CRASHPAD_PIPE_NAME'].includes(key.toUpperCase())));
    return await new Promise((resolve, reject) => {
      rejectLaunch = reject;
      try {
        child = spawnImpl(executable, [desktopRoot], { cwd: desktopRoot, stdio: 'inherit', windowsHide: false, env: childEnv });
      } catch {
        reject(launchError());
        return;
      }
      child.once('error', () => reject(launchError()));
      child.once('close', (code, signal) => resolve(interruptedSignal
        ? { code: null, signal: interruptedSignal }
        : { code, signal }));
    });
  } finally {
    signals.removeListener('SIGINT', onInterrupt);
    signals.removeListener('SIGTERM', onTerminate);
  }
}

const isCLI = process.argv[1] && (process.platform === 'win32'
  ? resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()
  : resolve(process.argv[1]) === fileURLToPath(import.meta.url));

if (isCLI) {
  try {
    const { code, signal } = await launchDesktop();
    if (signal) {
      // Windows cannot re-raise POSIX termination signals; preserve the conventional status.
      process.exitCode = 128 + (constants.signals[signal] ?? 1);
      if (process.platform !== 'win32') process.kill(process.pid, signal);
    } else {
      process.exitCode = code ?? 1;
    }
  } catch (error) {
    const code = typeof error.code === 'string' && /^ELECTRON_(?:RUNTIME_[A-Z]+|LAUNCH_FAILED)$/.test(error.code) ? error.code : 'ELECTRON_LAUNCH_FAILED';
    console.error(`Unable to start QoderBot (${code}). Check the installed Electron package and LOCALAPPDATA/QoderBot/runtime cache; no source-tree fallback was used.`);
    process.exitCode = 1;
  }
}
