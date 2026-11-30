import test from 'node:test';
import assert from 'node:assert/strict';
import { createSecurityMiddleware } from '../security.mjs';
import { AppError } from '../errors.mjs';

const run = (method, path, contentType) => {
  const middleware = createSecurityMiddleware({ allowedOrigins: ['http://localhost'] });
  let passed = null;
  const req = { method, path, headers: { host: '127.0.0.1:4000', 'x-qoderbot-client': 'web', 'content-type': contentType } };
  const res = { set() {}, vary() {} };
  middleware(req, res, error => { passed = error ?? null; });
  return passed;
};

test('multipart 只放行 messages POST', () => {
  assert.equal(run('POST', '/api/sessions/sess_demo/messages', 'multipart/form-data; boundary=x'), null);
  assert.ok(run('POST', '/api/bots', 'multipart/form-data; boundary=x') instanceof AppError);
  assert.ok(run('POST', '/api/sessions/sess_demo/cancel', 'multipart/form-data; boundary=x') instanceof AppError);
  assert.ok(run('POST', '/api/sessions/sess_demo/messages', 'text/plain') instanceof AppError);
  assert.equal(run('POST', '/api/bots', 'application/json'), null);
});

test('新错误码映射固定状态', () => {
  assert.equal(new AppError('FILE_TOO_LARGE').status, 413);
  assert.equal(new AppError('FILE_TYPE_UNSUPPORTED').status, 415);
  assert.equal(new AppError('FILE_TOOLS_UNAVAILABLE').status, 409);
});