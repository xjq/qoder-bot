import { spawn } from 'node:child_process';

export async function startBackend({ runtime, entry, environment = {}, signal }) {
  if (signal?.aborted) throw new DOMException('本地后端启动已取消', 'AbortError');
  const child = spawn(runtime, [entry], { env: { ...process.env, HOST: '127.0.0.1', PORT: '4000', ...environment }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  child.stderr.resume();
  let closing;
  const close = () => {
    if (closing) return closing;
    closing = new Promise(resolve => {
      if (child.exitCode !== null || child.signalCode !== null || !child.pid) { resolve(); return; }
      const timeout = setTimeout(() => child.kill('SIGKILL'), 5000);
      child.once('exit', () => { clearTimeout(timeout); resolve(); });
      child.kill('SIGTERM');
    });
    return closing;
  };
  const startup = new AbortController();
  const abort = () => startup.abort(signal?.reason);
  signal?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(() => startup.abort(), 15000);
  try {
    const url = await new Promise((resolve, reject) => {
      let buffer = '';
      let checking = false;
      const aborted = () => reject(new DOMException('本地后端启动已取消', 'AbortError'));
      startup.signal.addEventListener('abort', aborted, { once: true });
      child.once('error', () => reject(new Error('本地后端启动失败')));
      child.once('exit', () => reject(new Error('本地后端启动失败')));
      child.stdout.on('data', chunk => {
        if (checking) return;
        buffer = (buffer + chunk.toString()).slice(-4096);
        const match = /^http:\/\/127\.0\.0\.1:(\d+)\r?$/m.exec(buffer);
        if (!match) return;
        const expected = Number(environment.PORT ?? 4000);
        if (Number(match[1]) < 1 || Number(match[1]) > 65535 || (expected !== 0 && Number(match[1]) !== expected)) return;
        checking = true;
        const address = `http://127.0.0.1:${match[1]}`;
        fetch(`${address}/api/health`, { signal: startup.signal, redirect: 'error', cache: 'no-store' }).then(async response => {
          if (!response.ok || (await response.json()).status !== 'ok' || child.exitCode !== null || child.signalCode !== null) throw new Error('本地后端启动失败');
          startup.signal.removeEventListener('abort', aborted);
          resolve(address);
        }).catch(() => reject(new Error('本地后端启动失败')));
      });
      if (startup.signal.aborted) aborted();
    });
    return { url, process: child, close };
  } catch (error) {
    await close();
    throw error;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}
