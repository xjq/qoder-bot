import assert from 'node:assert/strict';
import { request as requestHttp } from 'node:http';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createFrontendServer } from '../src/http.mjs';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'qoderbot-desktop-static-'));
  await writeFile(join(root, 'index.html'), '<!doctype html><title>QoderBot test page</title>');
  await mkdir(join(root, 'assets'));
  await writeFile(join(root, 'assets', 'app.js'), 'export const ready = true;');
  const frontend = await createFrontendServer({ root, port: 0 });
  t.after(async () => { await frontend.close(); await rm(root, { recursive: true, force: true }); });
  return frontend;
}

test('静态前端与SPA路由正常，不提供业务HTTP入口', async t => {
  const frontend = await fixture(t);
  assert.match(await (await fetch(frontend.url)).text(), /QoderBot test page/);
  assert.match(await (await fetch(`${frontend.url}/chat/example`)).text(), /QoderBot test page/);
  for (const path of ['/api', '/api/config', '/api/sessions/s/stream']) {
    const response = await fetch(`${frontend.url}${path}`);
    assert.equal(response.status, 404);
    assert.match(response.headers.get('Content-Type'), /application\/json/);
    assert.equal((await response.json()).error.retryable, false);
  }
  const asset = await fetch(`${frontend.url}/assets/app.js`);
  assert.match(asset.headers.get('Content-Type'), /javascript/);
  assert.equal((await fetch(`${frontend.url}/assets/missing.js`)).status, 404);
});

test('拒绝非法Host和跨源请求', async t => {
  const frontend = await fixture(t);
  const invalidHost = await new Promise((resolve, reject) => {
    const request = requestHttp(`${frontend.url}/`, { headers: { Host: 'attacker.test' } }, response => { response.resume(); resolve(response.statusCode); });
    request.once('error', reject); request.end();
  });
  assert.equal(invalidHost, 403);
  assert.equal((await fetch(`${frontend.url}/api/config`, { method: 'POST', headers: { Origin: 'https://attacker.test', 'Content-Type': 'application/json' }, body: '{}' })).status, 403);
});

test('本地HTTP也不能提交PAT或发送消息', async t => {
  const frontend = await fixture(t);
  for (const path of ['/api/config', '/api/sessions/s/messages']) {
    const response = await fetch(`${frontend.url}${path}`, { method: 'POST', headers: { Origin: frontend.url, 'Content-Type': 'application/json' }, body: '{"pat":"synthetic-static-only"}' });
    assert.equal(response.status, 404);
    assert.equal((await response.json()).error.retryable, false);
  }
});

test('页面CSP禁止直接网络请求、嵌入frame与外部脚本', async t => {
  const frontend = await fixture(t);
  const response = await fetch(frontend.url);
  const csp = response.headers.get('Content-Security-Policy');
  assert.match(csp, /connect-src 'none'/);
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /frame-src 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
});

test('拒绝目录穿越与静态资源写入', async t => {
  const frontend = await fixture(t);
  assert.equal((await fetch(`${frontend.url}/%2e%2e%2foutside.txt`)).status, 403);
  assert.equal((await fetch(`${frontend.url}/index.html`, { method: 'POST', body: 'bad' })).status, 405);
});
