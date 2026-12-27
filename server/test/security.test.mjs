import test from 'node:test';
import assert from 'node:assert/strict';
import { api, withApp, mockCloud } from './helpers.mjs';
import { request } from 'node:http';

// Node 24 fetch replaces a supplied Host; raw HTTP is needed to exercise the rebinding boundary.
function rawApi(origin, path, headers, body = { pat: 'test-only-pat' }) {
  return new Promise((resolve, reject) => {
    const req = request(`${origin}${path}`, { method: 'POST', headers: {
      'Content-Type': 'application/json', 'X-QoderBot-Client': 'web', ...headers,
    } }, res => {
      let text = '';
      res.on('data', chunk => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, data: JSON.parse(text) }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
}

test('Host validates loopback literals and valid ports; allowed origins never permit wildcard CORS', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    for (const host of ['localhost.attacker.invalid', '127.0.0.1.attacker.invalid', 'localhost:0', 'localhost:65536', 'localhost:bad', 'user@localhost']) {
      assert.equal((await rawApi(origin, '/api/config', { Host: host })).status, 403);
    }
    for (const host of ['localhost:4000', '127.0.0.1:8080', '[::1]:5173']) {
      assert.equal((await rawApi(origin, '/api/config', { Host: host }, { pat: '' })).status, 400);
    }
    assert.equal(cloud.calls.length, 0);
  });
  await withApp(cloud, async origin => {
    assert.equal((await api(origin, '/api/health', { headers: { Origin: '*' } })).status, 403);
  }, { allowedOrigins: ['*'] });
});

test('rejects untrusted Host/Origin and cross-site writes before cloud access', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    for (const headers of [{ Host: 'attacker.invalid' }, { Origin: 'https://attacker.invalid' }, { Origin: 'null' }]) {
      const result = await rawApi(origin, '/api/config', headers);
      assert.equal(result.status, 403);
      assert.equal(result.data.error.code, 'FORBIDDEN_ORIGIN');
    }
    const badMarker = await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' }, headers: { 'X-QoderBot-Client': 'evil' } });
    assert.equal(badMarker.status, 400);
    assert.equal(cloud.calls.length, 0);
  });
});

test('malformed/oversized JSON returns safe JSON400 without body leakage', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    for (const body of ['{"pat":"secret"', JSON.stringify({ pat: 'private-token'.repeat(4000) }), '[]']) {
      const response = await fetch(`${origin}/api/config`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-QoderBot-Client': 'web' }, body });
      assert.equal(response.status, 400);
      const result = await response.json();
      assert.equal(result.error.code, 'INVALID_INPUT');
      assert.equal(JSON.stringify(result).includes('private-token'), false);
      assert.equal(JSON.stringify(result).includes('SyntaxError'), false);
    }
    assert.equal(cloud.calls.length, 0);
  });
});

test('the model catalog is business-protected and the removed environment selection API stays absent', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    // Issue #120: GET /api/models is a business route. Without a configured PAT it answers
    // PAT_REQUIRED and never reaches the cloud; the environment selection API is still absent.
    for (const path of ['/api/models', '/api/environments']) {
      const result = await api(origin, path);
      assert.equal(result.status, path === '/api/models' ? 401 : 404);
      assert.equal(result.data.error.code, path === '/api/models' ? 'PAT_REQUIRED' : 'INVALID_INPUT');
    }
    assert.equal(cloud.calls.length, 0);
  });
});
