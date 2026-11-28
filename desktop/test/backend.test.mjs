import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { startBackend } from '../src/backend.mjs';

async function entry(t, text) {
  const directory = await mkdtemp(join(tmpdir(), 'qoderbot-backend-child-'));
  const filename = join(directory, 'backend.mjs');
  await writeFile(filename, text);
  t.after(() => rm(directory, { recursive: true, force: true }));
  return filename;
}

test('仅在自有后端报告启动后提供地址，退出时结束子进程', async t => {
  const filename = await entry(t, `import {createServer} from 'node:http'; const server=createServer((req,res)=>{res.setHeader('Content-Type','application/json');res.end('{"status":"ok"}');});server.listen(0,'127.0.0.1',()=>console.log('http://127.0.0.1:'+server.address().port));process.once('SIGTERM',()=>server.close());`);
  const backend = await startBackend({ runtime: process.execPath, entry: filename, environment: { PORT: '0' } });
  t.after(() => backend.close());
  assert.match(backend.url, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal((await (await fetch(`${backend.url}/api/health`)).json()).status, 'ok');
  await backend.close();
  assert.equal(backend.process.exitCode !== null || backend.process.signalCode !== null, true);
});

test('窗口在启动期退出时取消自有后端，不留下待连接进程', async t => {
  const filename = await entry(t, `setInterval(()=>{},1000);`);
  const controller = new AbortController();
  const starting = startBackend({ runtime: process.execPath, entry: filename, signal: controller.signal });
  controller.abort();
  await assert.rejects(starting, { name: 'AbortError' });
});

test('启动失败时拒绝连接，不误用已有外部服务', async t => {
  const filename = await entry(t, `process.stderr.write('synthetic error');process.exit(1);`);
  await assert.rejects(startBackend({ runtime: process.execPath, entry: filename }), /本地后端启动失败/);
});

test('后端输出的任意外部URL不能成为前端目标', async t => {
  const filename = await entry(t, `console.log('https://attacker.test');process.exit(0);`);
  await assert.rejects(startBackend({ runtime: process.execPath, entry: filename }), /本地后端启动失败/);
});
