import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer, resolveConfig } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const configFile = fileURLToPath(new URL('../vite.config.js', import.meta.url));

test('mock模式未被浏览器拦截的API请求失败关闭，绝不访问真实代理', async t => {
  const server = await createServer({ root, configFile, mode: 'mock', logLevel: 'silent', server: { port: 0, host: '127.0.0.1', strictPort: true } });
  t.after(() => server.close());
  assert.equal(Object.keys(server.config.server.proxy || {}).length, 0, 'mock模式仍声明真实后端代理');
  await server.listen();
  const address = `http://127.0.0.1:${server.httpServer.address().port}`;
  for (const method of ['GET', 'POST']) {
    const response = await fetch(`${address}/api/config`, { method, headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-QoderBot-Client': 'web' }, ...(method === 'POST' ? { body: '{}' } : {}) });
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    const json = await response.json();
    assert.equal(json.error.code, 'CLOUD_ERROR');
    assert.equal(json.error.retryable, false);
  }
});

test('正常开发模式保留既定本地API代理，不改变后端契约', async () => {
  const config = await resolveConfig({ root, configFile, mode: 'development', logLevel: 'silent' }, 'serve');
  assert.equal(config.server.proxy['/api'].target, 'http://127.0.0.1:4000');
  assert.equal(config.server.proxy['/api'].changeOrigin, false);
});
