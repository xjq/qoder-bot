import assert from 'node:assert/strict';
import { createServer, request as requestHttp } from 'node:http';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createFrontendServer } from '../src/http.mjs';

async function fixture(t, handler) {
  const root = await mkdtemp(join(tmpdir(), 'qoderbot-desktop-'));
  await writeFile(join(root, 'index.html'), '<!doctype html><title>QoderBot test page</title>');
  await mkdir(join(root, 'assets'));
  await writeFile(join(root, 'assets', 'app.js'), 'export const ready = true;');
  const backend = createServer(handler || ((req, res) => { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { code: 'BOT_NOT_FOUND' } })); }));
  await new Promise(resolve => backend.listen(0, '127.0.0.1', resolve));
  const backendUrl = `http://127.0.0.1:${backend.address().port}`;
  const frontend = await createFrontendServer({ root, backendUrl, port: 0 });
  t.after(async () => { await frontend.close(); backend.closeAllConnections(); await new Promise(resolve => backend.close(resolve)); await rm(root, { recursive: true, force: true }); });
  return { ...frontend, root, backendUrl };
}

test('静态前端与SPA路由正常，API错误不回退为HTML', async t => {
  const frontend = await fixture(t);
  assert.match(await (await fetch(frontend.url)).text(), /QoderBot test page/);
  assert.match(await (await fetch(`${frontend.url}/chat/example`)).text(), /QoderBot test page/);
  const response = await fetch(`${frontend.url}/api/bots/missing`);
  assert.equal(response.status, 404);
  assert.match(response.headers.get('Content-Type'), /application\/json/);
  assert.equal((await response.json()).error.code, 'BOT_NOT_FOUND');
  const asset = await fetch(`${frontend.url}/assets/app.js`);
  assert.match(asset.headers.get('Content-Type'), /javascript/);
  assert.equal((await fetch(`${frontend.url}/assets/missing.js`)).status, 404);
});

test('拒绝非法Host和跨源写请求，不将其转发到后端', async t => {
  let received = 0;
  const frontend = await fixture(t, (req, res) => { received++; res.end('ok'); });
  const invalidHost = await new Promise((resolve, reject) => {
    const request = requestHttp(`${frontend.url}/api/config`, { headers: { Host: 'attacker.test' } }, response => { response.resume(); resolve(response.statusCode); });
    request.once('error', reject); request.end();
  });
  assert.equal(invalidHost, 403);
  assert.equal((await fetch(`${frontend.url}/api/config`, { method: 'POST', headers: { Origin: 'https://attacker.test', 'Content-Type': 'application/json' }, body: '{}' })).status, 403);
  assert.equal(received, 0);
});

test('本地写请求保留JSON、revision及原始Origin', async t => {
  let observed;
  const frontend = await fixture(t, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    observed = { url: req.url, headers: req.headers, body: JSON.parse(body) };
    res.writeHead(200, { 'Content-Type': 'application/json', 'X-QoderBot-Revision': 'r' }); res.end('{"configured":true}');
  });
  const response = await fetch(`${frontend.url}/api/config`, { method: 'POST', headers: { Origin: frontend.url, 'Content-Type': 'application/json', 'X-QoderBot-Client': 'web', 'X-QoderBot-Revision': 'r' }, body: '{"pat":"demo-pat-a"}' });
  assert.equal(response.status, 200);
  assert.equal(observed.headers.origin, frontend.url);
  assert.equal(observed.headers['x-qoderbot-revision'], 'r');
  assert.equal(observed.headers['x-qoderbot-client'], 'web');
  assert.equal(observed.body.pat, 'demo-pat-a');
});

test('SSE逐块转发，取消读取后关闭上游连接', async t => {
  let closed;
  const disconnected = new Promise(resolve => { closed = resolve; });
  const frontend = await fixture(t, (req, res) => {
    res.once('close', closed);
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
    res.write('event: qoderbot\ndata: {"type":"ready"}\n\n');
  });
  const controller = new AbortController();
  const response = await fetch(`${frontend.url}/api/sessions/s/stream`, { signal: controller.signal });
  const reader = response.body.getReader();
  const first = await reader.read();
  assert.match(new TextDecoder().decode(first.value), /ready/);
  controller.abort();
  await reader.cancel().catch(() => {});
  await disconnected;
});

test('拒绝目录穿越与静态资源写入', async t => {
  const frontend = await fixture(t);
  assert.equal((await fetch(`${frontend.url}/%2e%2e%2foutside.txt`)).status, 403);
  assert.equal((await fetch(`${frontend.url}/index.html`, { method: 'POST', body: 'bad' })).status, 405);
});
