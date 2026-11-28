import test from 'node:test';
import assert from 'node:assert/strict';
import { Server, createServer } from 'node:http';
import { once } from 'node:events';
import { api, withServer } from './helpers.mjs';

test('a kernel-assigned Fetch forbidden port is released before any browser-compatible request', async t => {
  const original = Server.prototype.listen;
  let first = true;
  const ports = [];
  t.mock.method(Server.prototype, 'listen', function (port, ...rest) {
    if (first && port === 0) { first = false; port = 10080; }
    this.once('listening', () => ports.push(this.address().port));
    return original.call(this, port, ...rest);
  });
  const app = (req, res) => { res.setHeader('Content-Type', 'application/json'); res.end('{"status":"ok"}'); };
  app.locals = {};
  await withServer(app, async origin => {
    assert.deepEqual((await api(origin, '/api/health')).data, { status: 'ok' });
    assert.notEqual(new URL(origin).port, '10080');
    const reclaimed = createServer();
    try {
      original.call(reclaimed, 10080, '127.0.0.1');
      await once(reclaimed, 'listening');
    } finally { await new Promise(resolve => reclaimed.close(resolve)); }
  });
  assert.equal(ports[0], 10080);
  assert.ok(ports.length >= 2);
});
