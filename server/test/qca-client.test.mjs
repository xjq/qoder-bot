import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { listenFetchSafe, deferred } from './helpers.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import { createQcaClient } from '../qca-client.mjs';
import { AppError, errorEnvelope, asAppError, isTransient } from '../errors.mjs';

test('late SSE headers from a non-cooperative fetch are canceled after local abort', async () => {
  const entered = deferred(), release = deferred(), controller = new AbortController();
  let canceled = 0;
  const client = createQcaClient({ pat: 'TEST-ONLY', signal: controller.signal, fetchImpl: async () => {
    entered.resolve(); await release.promise;
    return new Response(new ReadableStream({ cancel() { canceled++; } }), { headers: { 'content-type': 'text/event-stream' } });
  } });
  const task = client.openStream('session');
  const rejected = assert.rejects(task, { code: 'CONFIG_CHANGED' });
  await entered.promise; controller.abort(); await rejected;
  release.resolve(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(canceled, 1);
});

const pat = 'TEST-ONLY-PAT-DO-NOT-PERSIST';
const operationId = 'b936c5a0-5345-4a55-9d65-775466af1171';
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', ...headers },
});
function fixture(body = { data: [] }, status = 200, headers = {}) {
  const calls = [];
  const client = createQcaClient({ pat, fetchImpl: async (url, init) => {
    calls.push({ url: new URL(url), ...init, headers: new Headers(init.headers) });
    return json(body, status, headers);
  } });
  return { client, calls };
}
const secretFree = (error) => {
  assert.ok(error instanceof AppError);
  assert.doesNotMatch(JSON.stringify(error) + error.stack, /TEST-ONLY-PAT|upstream-secret|Authorization|Bearer/);
  assert.equal(error.cause, undefined);
};

test('requests use only the constructor base, Bearer auth and redirect:error; no PAT never fetches', async () => {
  const { client, calls } = fixture({ data: [], has_more: false });
  assert.deepEqual(await client.listModels(), { data: [], has_more: false });
  assert.equal(calls[0].url.href, 'https://api.qoder.com/api/v1/cloud/models');
  assert.equal(calls[0].headers.get('authorization'), `Bearer ${pat}`);
  assert.equal(calls[0].headers.get('accept'), 'application/json');
  assert.equal(calls[0].redirect, 'error');
  assert.equal(calls[0].method, 'GET');
  for (const missing of [undefined, '', ' ']) {
    const unconfigured = createQcaClient({ pat: missing, fetchImpl: () => assert.fail('must not fetch') });
    await assert.rejects(unconfigured.listModels(), { code: 'PAT_REQUIRED', retryable: false });
    await assert.rejects(unconfigured.createAgent({}, { operationId }), { code: 'PAT_REQUIRED' });
  }
});

test('list methods encode opaque page tokens, send limit100 and session/event orderdesc', async () => {
  const { client, calls } = fixture({ data: [], first_id: null, last_id: null, has_more: false, next_page: null });
  const page = 'https://evil.invalid/?a=1&b=2+#中';
  await client.listAgents(page);
  await client.listEnvironments(page);
  await client.listSessions('agent/中?&', page, { includeArchived: true });
  await client.listSessions('agent/中?&');
  await client.listEvents('sess/中?&', page);
  for (const call of calls) {
    assert.equal(call.url.origin, 'https://api.qoder.com');
    assert.equal(call.url.searchParams.get('limit'), '100');
  }
  for (const index of [0, 1, 2, 4]) assert.equal(calls[index].url.searchParams.get('page'), page);
  assert.equal(calls[0].url.pathname, '/api/v1/cloud/agents');
  assert.equal(calls[1].url.pathname, '/api/v1/cloud/environments');
  assert.equal(calls[2].url.searchParams.get('agent_id'), 'agent/中?&');
  assert.equal(calls[2].url.searchParams.get('include_archived'), 'true');
  assert.notEqual(calls[3].url.searchParams.get('include_archived'), 'true');
  assert.equal(calls[3].url.searchParams.has('page'), false);
  assert.equal(calls[2].url.searchParams.get('order'), 'desc');
  assert.equal(calls[4].url.pathname, '/api/v1/cloud/sessions/sess%2F%E4%B8%AD%3F%26/events');
  assert.equal(calls[4].url.searchParams.get('order'), 'desc');
});

test('Agent create transmits the exact supplied body and Idempotency-Key without implicit retries', async () => {
  const agent = { data: { id: 'agent_demo', name: 'qoderbot_abc', archived_at: null } };
  const { client, calls } = fixture(agent);
  const input = { name: 'qoderbot_abc', model: { id: 'qwen4max', context_window: 1000000 },
    system: 'TEST ONLY', description: '{"shape":"star","color":"blue","group":null}', tools: [] };
  assert.deepEqual(await client.createAgent(input, { operationId }), agent);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers.get('idempotency-key'), operationId);
  assert.equal(calls[0].headers.get('content-type'), 'application/json');
  assert.deepEqual(JSON.parse(calls[0].body), input);
  assert.equal(calls[0].method, 'POST');
});

test('Agent description update posts only description/version to the encoded Agent endpoint without idempotency', async () => {
  const { client, calls } = fixture({ id: 'agent/中?&', version: 2 });
  const description = '{"shape":"star","color":"blue","group":null}';
  assert.deepEqual(await client.updateAgentDescription('agent/中?&', description, 1), { id: 'agent/中?&', version: 2 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url.pathname, '/api/v1/cloud/agents/agent%2F%E4%B8%AD%3F%26');
  assert.deepEqual(JSON.parse(calls[0].body), { description, version: 1 });
  assert.equal(calls[0].headers.get('idempotency-key'), null);
  assert.equal(calls[0].headers.get('content-type'), 'application/json');
});

test('Agent model update posts only model/version to the encoded Agent endpoint without idempotency or retries', async () => {
  const { client, calls } = fixture({ id: 'agent/中?&', version: 3, model: { id: 'qwen4max', context_window: 1000000 } });
  assert.deepEqual(await client.updateAgentModel('agent/中?&', { id: 'qwen4max', context_window: 1000000, extra: 'dropped' }, 2),
    { id: 'agent/中?&', version: 3, model: { id: 'qwen4max', context_window: 1000000 } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url.pathname, '/api/v1/cloud/agents/agent%2F%E4%B8%AD%3F%26');
  assert.deepEqual(JSON.parse(calls[0].body), { model: { id: 'qwen4max', context_window: 1000000 }, version: 2 });
  assert.equal(calls[0].headers.get('idempotency-key'), null);
  assert.equal(calls[0].headers.get('content-type'), 'application/json');
  // Invalid model or version shapes are rejected before any request.
  const guarded = fixture({});
  for (const [model, version] of [[undefined, 1], ['qwen4max', 1], [{ id: 'qwen4max' }, 1], [{ id: '', context_window: 1000000 }, 1],
    [{ id: 'qwen4max', context_window: 0 }, 1], [{ id: 'qwen4max', context_window: '1000000' }, 1], [[], 1],
    [{ id: 'qwen4max', context_window: 1000000 }, 0], [{ id: 'qwen4max', context_window: 1000000 }, '1'], [{ id: 'qwen4max', context_window: 1000000 }, undefined]]) {
    await assert.rejects(guarded.client.updateAgentModel('agent_demo', model, version), { code: 'INVALID_INPUT' });
  }
  assert.equal(guarded.calls.length, 0);
  for (const [status, code, retryable] of [[401, 'PAT_INVALID', false], [403, 'CLOUD_FORBIDDEN', false],
    [404, 'BOT_NOT_FOUND', false], [409, 'BOT_UPDATE_CONFLICT', false], [400, 'INVALID_INPUT', false],
    [429, 'CLOUD_RATE_LIMIT', true], [500, 'UPDATE_OUTCOME_UNKNOWN', false], [502, 'UPDATE_OUTCOME_UNKNOWN', false]]) {
    let attempts = 0;
    const failing = createQcaClient({ pat: 'TEST-ONLY', fetchImpl: async (url, init) => {
      attempts++;
      assert.equal(new Headers(init.headers).get('authorization'), 'Bearer TEST-ONLY');
      return { ok: false, status, headers: new Headers({ 'content-type': 'application/json' }), body: null };
    } });
    await assert.rejects(failing.updateAgentModel('agent_demo', { id: 'qwen4max', context_window: 1000000 }, 1),
      error => error.code === code && error.retryable === retryable && !String(error.message).includes('TEST-ONLY'));
    assert.equal(attempts, 1, String(status));
  }
});

test('Session creation, send ack, cancel status and bodyless archive match the upstream contracts', async () => {
  const ack = { data: [{ id: 'evt_demo', type: 'user.message',
    content: [{ type: 'text', text: '你好' }], processed_at: '2026-05-18T15:27:11.187413896Z' }] };
  const { client, calls } = fixture(ack);
  await client.createSession('agent_demo', 'env_demo');
  assert.deepEqual(JSON.parse(calls[0].body), { agent: 'agent_demo', environment_id: 'env_demo' });
  assert.equal(calls[0].url.pathname, '/api/v1/cloud/sessions');
  assert.deepEqual(await client.sendMessage('sess_demo', [{ type: 'text', text: '你好' }]), ack);
  assert.deepEqual(JSON.parse(calls[1].body), { events: [{ type: 'user.message', content: [{ type: 'text', text: '你好' }] }] });
  assert.equal(calls[1].url.pathname, '/api/v1/cloud/sessions/sess_demo/events');
  await client.archiveAgent('agent_demo');
  assert.equal(calls[2].url.pathname, '/api/v1/cloud/agents/agent_demo/archive');
  assert.equal(calls[2].body, undefined);
  for (const status of [200, 202]) {
    const cancel = fixture({ data: { id: 'sess_demo', status: 'canceling' } }, status);
    assert.deepEqual(await cancel.client.cancelSession('sess_demo'), {
      status, data: { data: { id: 'sess_demo', status: 'canceling' } },
    });
    assert.equal(cancel.calls.length, 1);
    assert.equal(cancel.calls[0].method, 'POST');
    assert.equal(cancel.calls[0].url.pathname, '/api/v1/cloud/sessions/sess_demo/cancel');
    assert.equal(cancel.calls[0].body, undefined);
  }
  await client.createEnvironment({ name: 'qoder-bot-env', config: { type: 'cloud' } });
  assert.deepEqual(JSON.parse(calls[3].body), { name: 'qoder-bot-env', config: { type: 'cloud' } });
  await client.getAgent('id/中?&');
  await client.getSession('id/中?&');
  assert.equal(calls[4].url.pathname, '/api/v1/cloud/agents/id%2F%E4%B8%AD%3F%26');
  assert.equal(calls[5].url.pathname, '/api/v1/cloud/sessions/id%2F%E4%B8%AD%3F%26');
});

const rejectionCases = [
  [401, 'listModels', [], 'PAT_INVALID', 401, false],
  [403, 'listAgents', [], 'CLOUD_FORBIDDEN', 403, false],
  [404, 'getAgent', ['a'], 'BOT_NOT_FOUND', 404, false],
  [404, 'archiveAgent', ['a'], 'BOT_NOT_FOUND', 404, false],
  [404, 'getSession', ['s'], 'SESSION_NOT_FOUND', 404, false],
  [404, 'listEvents', ['s'], 'SESSION_NOT_FOUND', 404, false],
  [429, 'listModels', [], 'CLOUD_RATE_LIMIT', 429, true],
  [400, 'createAgent', [{}, { operationId }], 'INVALID_INPUT', 400, false],
  [409, 'sendMessage', ['s', 'hi'], 'SESSION_BUSY', 409, false],
  [409, 'archiveAgent', ['a'], 'BOT_BUSY', 409, false],
  [409, 'updateAgentDescription', ['a', '{"group":null}', 1], 'BOT_UPDATE_CONFLICT', 409, false],
  [401, 'updateAgentDescription', ['a', '{"group":null}', 1], 'PAT_INVALID', 401, false],
  [403, 'updateAgentDescription', ['a', '{"group":null}', 1], 'CLOUD_FORBIDDEN', 403, false],
  [404, 'updateAgentDescription', ['a', '{"group":null}', 1], 'BOT_NOT_FOUND', 404, false],
  [429, 'updateAgentDescription', ['a', '{"group":null}', 1], 'CLOUD_RATE_LIMIT', 429, true],
  [409, 'createSession', ['a', 'e'], 'SESSION_UNAVAILABLE', 409, false],
  [503, 'listModels', [], 'CLOUD_ERROR', 502, true],
];
for (const [status, method, args, code, localStatus, retryable] of rejectionCases) {
  test(`HTTP ${status} ${method} is safely mapped to ${code}`, async () => {
    const { client, calls } = fixture({ error: { message: `upstream-secret Authorization Bearer ${pat}` } }, status,
      { 'retry-after': '17' });
    await assert.rejects(client[method](...args), (error) => {
      secretFree(error);
      assert.equal(error.code, code);
      assert.equal(error.status, localStatus);
      assert.equal(error.retryable, retryable);
      assert.equal(isTransient(error), retryable);
      if (status === 429) assert.equal(error.retryAfter, '17');
      return true;
    });
    assert.equal(calls.length, 1);
  });
}

const unknownCases = [
  ['createAgent', [{}, { operationId }], 'CREATE_OUTCOME_UNKNOWN'],
  ['createSession', ['a', 'e'], 'CREATE_OUTCOME_UNKNOWN'],
  ['sendMessage', ['s', 'hi'], 'SEND_OUTCOME_UNKNOWN'],
  ['cancelSession', ['s'], 'CANCEL_OUTCOME_UNKNOWN'],
  ['createEnvironment', [{ name: 'qoder-bot-env', config: { type: 'cloud' } }], 'ENVIRONMENT_CREATE_UNKNOWN'],
  ['archiveAgent', ['a'], 'DELETE_OUTCOME_UNKNOWN'],
  ['updateAgentDescription', ['a', '{"group":null}', 1], 'UPDATE_OUTCOME_UNKNOWN'],
];
for (const [method, args, code] of unknownCases) {
  test(`${method}: network errors, ambiguous 5xx and damaged success bodies stay unknown`, async () => {
    for (const fetchImpl of [
      async () => { throw new TypeError(`upstream-secret ${pat}`); },
      async () => json({ error: { message: 'upstream-secret' } }, 500),
      async () => new Response('{broken upstream-secret', { status: 200 }),
      async () => ({ ok: true, status: 200, json: async () => { throw new Error('upstream-secret'); } }),
    ]) {
      let count = 0;
      const client = createQcaClient({ pat, fetchImpl: (...args) => { count++; return fetchImpl(...args); } });
      await assert.rejects(client[method](...args), (error) => {
        secretFree(error);
        assert.equal(error.code, code);
        assert.equal(error.retryable, false);
        return true;
      });
      assert.equal(count, 1);
    }
  });
}

test('ordinary timeout includes body reading even if fetch ignores abort; POST never gets a retryable timeout', async () => {
  for (const [method, args, code] of [['listModels', [], 'CLOUD_TIMEOUT'], ...unknownCases]) {
    let requestSignal;
    const client = createQcaClient({ pat, timeoutMs: 15, fetchImpl: async (url, init) => {
      requestSignal = init.signal;
      return { ok: true, status: 200, json: () => new Promise(() => {}) };
    } });
    await assert.rejects(client[method](...args), { code, retryable: code === 'CLOUD_TIMEOUT' });
    assert.equal(requestSignal.aborted, true);
  }
});

test('an explicit upstream rejection is returned without waiting for its body cancellation', async () => {
  const client = createQcaClient({ pat, timeoutMs: 15, fetchImpl: async () => ({
    ok: false, status: 401, body: { cancel: () => new Promise(() => {}) },
    json: () => assert.fail('rejected body must never be read'),
  }) });
  await assert.rejects(client.createAgent({}, { operationId }), { code: 'PAT_INVALID', retryable: false });
});

test('GET network failure is transient but malformed JSON is not', async () => {
  const network = createQcaClient({ pat, fetchImpl: async () => { throw new TypeError('upstream-secret'); } });
  await assert.rejects(network.listModels(), { code: 'CLOUD_ERROR', retryable: true });
  const malformed = createQcaClient({ pat, fetchImpl: async () => new Response('{broken') });
  await assert.rejects(malformed.listModels(), { code: 'CLOUD_ERROR', retryable: false });
});

test('caller aborts are sanitized; pre-aborted calls never submit; accepted POST abort is unknown', async () => {
  const stopped = new AbortController();
  stopped.abort(new Error(`upstream-secret ${pat}`));
  const before = createQcaClient({ pat, signal: stopped.signal, fetchImpl: () => assert.fail('already aborted') });
  await assert.rejects(before.createAgent({}, { operationId }), { code: 'CONFIG_CHANGED', retryable: false });
  for (const [method, args, code] of [['listModels', [], 'CONFIG_CHANGED'], ...unknownCases]) {
    const controller = new AbortController();
    const client = createQcaClient({ pat, signal: controller.signal, fetchImpl: async () => {
      controller.abort(new Error(`upstream-secret ${pat}`));
      return new Promise(() => {});
    } });
    await assert.rejects(client[method](...args), (error) => { secretFree(error); assert.equal(error.code, code); return true; });
  }
});

test('SSE exposes raw Response, Last-Event-ID and only times out during connection', async () => {
  let streamSignal;
  const response = new Response('data: {}\n\n', { headers: { 'content-type': 'text/event-stream' } });
  const controller = new AbortController();
  const client = createQcaClient({ pat, timeoutMs: 15, signal: controller.signal, fetchImpl: async (url, init) => {
    assert.equal(new URL(url).pathname, '/api/v1/cloud/sessions/sess%2Fx/events/stream');
    assert.deepEqual(new URL(url).searchParams.getAll('event_deltas[]'), ['agent.message']);
    const headers = new Headers(init.headers);
    assert.equal(headers.get('last-event-id'), 'evt_opaque');
    assert.equal(headers.get('accept'), 'text/event-stream');
    streamSignal = init.signal;
    return response;
  } });
  assert.equal(await client.openStream('sess/x', 'evt_opaque'), response);
  await delay(35);
  assert.equal(streamSignal.aborted, false);
  controller.abort();
  assert.equal(streamSignal.aborted, true);
  const timeout = createQcaClient({ pat, timeoutMs: 15, fetchImpl: () => new Promise(() => {}) });
  await assert.rejects(timeout.openStream('s'), { code: 'CLOUD_TIMEOUT' });
  const denied = fixture({ error: { message: 'upstream-secret' } }, 401);
  await assert.rejects(denied.client.openStream('s'), { code: 'PAT_INVALID' });
});

test('native fetch SSE body can be canceled after connection with the caller signal', async () => {
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(': connected\n\n');
  });
  await listenFetchSafe(server);
  const controller = new AbortController();
  try {
    const client = createQcaClient({ pat, signal: controller.signal,
      baseUrl: `http://127.0.0.1:${server.address().port}/api/v1/cloud` });
    const response = await client.openStream('s');
    const reader = response.body.getReader();
    await reader.read();
    controller.abort();
    await assert.rejects(reader.read(), { name: 'AbortError' });
  } finally {
    controller.abort();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('error helpers whitelist codes and messages, discard arbitrary payloads and reject false transience', () => {
  assert.deepEqual(errorEnvelope(new AppError('PAT_REQUIRED')), {
    error: { code: 'PAT_REQUIRED', message: '请先配置 PAT', retryable: false },
  });
  for (const error of [new Error(`upstream-secret ${pat}`),
    { code: 'PAT_INVALID', message: `upstream-secret ${pat}`, body: pat },
    new AppError('NOT_A_CODE', { status: 200, message: pat, retryable: true })]) {
    const safe = asAppError(error);
    secretFree(safe);
    assert.equal(safe.code, 'CLOUD_ERROR');
    assert.equal(safe.status, 502);
    assert.equal(safe.retryable, false);
  }
  const unknown = new AppError('SEND_OUTCOME_UNKNOWN', { retryable: true, status: 200 });
  assert.equal(unknown.retryable, false);
  assert.equal(unknown.status, 502);
  const poisoned = new AppError('PAT_INVALID');
  poisoned.message = `upstream-secret ${pat}`;
  poisoned.body = pat;
  secretFree(asAppError(poisoned));
  assert.doesNotMatch(JSON.stringify(errorEnvelope(poisoned)), /upstream-secret|TEST-ONLY-PAT/);
  assert.equal(new AppError('CLOUD_RATE_LIMIT', { retryAfter: 'upstream-secret' }).retryAfter, undefined);
});
