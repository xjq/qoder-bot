import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createQcaClient } from '../qca-client.mjs';
import { deferred, listenFetchSafe } from './helpers.mjs';

test('a network disconnect during JSON body reading remains a transient read failure', { timeout: 10000 }, async t => {
  const receivedHeaders = deferred();
  let bodyFailure;
  let calls = 0;
  const server = createServer(async (req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': '100' });
    res.flushHeaders();
    await receivedHeaders.promise;
    res.destroy();
  });
  await listenFetchSafe(server);
  try {
    const client = createQcaClient({
      baseUrl: `http://127.0.0.1:${server.address().port}/api/v1/cloud`, pat: 'transport-test-pat',
      fetchImpl: async (url, options) => {
        calls++;
        const response = await fetch(url, options);
        const readJson = response.json.bind(response);
        response.json = async () => {
          try { return await readJson(); } catch (error) {
            bodyFailure = { name: error.name, causeCode: error.cause?.code };
            throw error;
          }
        };
        receivedHeaders.resolve();
        return response;
      },
    });
    await assert.rejects(client.listModels(), error => {
      t.diagnostic(JSON.stringify(bodyFailure));
      assert.deepEqual(bodyFailure, { name: 'TypeError', causeCode: 'UND_ERR_SOCKET' });
      assert.equal(calls, 1);
      assert.equal(error.cause, undefined);
      assert.equal(error.code, 'CLOUD_ERROR');
      assert.equal(error.retryable, true);
      return true;
    });
  } finally {
    receivedHeaders.resolve();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

const networkCodes = ['UND_ERR_SOCKET', 'UND_ERR_BODY_TIMEOUT', 'ECONNRESET', 'ETIMEDOUT'];
for (const code of networkCodes) {
  test(`GET JSON body failure with ${code} cause is transient without automatic retries`, async () => {
    let calls = 0;
    const client = createQcaClient({ pat: 'transport-test-pat', fetchImpl: async () => {
      calls++;
      return { ok: true, json: async () => { throw new TypeError('synthetic body failure', { cause: { code } }); } };
    } });
    await assert.rejects(client.listModels(), { code: 'CLOUD_ERROR', retryable: true });
    assert.equal(calls, 1);
  });
}

const nonNetworkErrors = [
  ['unexplained TypeError', new TypeError('synthetic body failure')],
  ['decoding failure', new TypeError('synthetic body failure', { cause: { code: 'Z_DATA_ERROR' } })],
  ['invalid usage', new TypeError('synthetic body failure', { cause: { code: 'UND_ERR_INVALID_ARG' } })],
  ['direct code without a network cause', Object.assign(new TypeError('synthetic body failure'), { code: 'ECONNRESET' })],
  ['message without a network cause', new TypeError('terminated ECONNRESET')],
  ['malformed JSON even with a network cause', new SyntaxError('synthetic malformed JSON', { cause: { code: 'UND_ERR_SOCKET' } })],
  ['unexplained abort', new DOMException('synthetic abort', 'AbortError')],
];
for (const [label, failure] of nonNetworkErrors) {
  test(`GET JSON body ${label} is not transient`, async () => {
    const client = createQcaClient({ pat: 'transport-test-pat', fetchImpl: async () => ({
      ok: true, json: async () => { throw failure; },
    }) });
    await assert.rejects(client.listModels(), { code: 'CLOUD_ERROR', retryable: false });
  });
}

test('GET with an already consumed JSON body is not transient', async () => {
  const response = new Response('{"data":[]}');
  await response.json();
  const client = createQcaClient({ pat: 'transport-test-pat', fetchImpl: async () => response });
  await assert.rejects(client.listModels(), { code: 'CLOUD_ERROR', retryable: false });
});

const unknownCases = [
  ['createAgent', [{}], 'CREATE_OUTCOME_UNKNOWN'],
  ['createSession', ['a', 'e'], 'CREATE_OUTCOME_UNKNOWN'],
  ['sendMessage', ['s', 'hi'], 'SEND_OUTCOME_UNKNOWN'],
  ['cancelSession', ['s'], 'CANCEL_OUTCOME_UNKNOWN'],
  ['createEnvironment', [{}], 'ENVIRONMENT_CREATE_UNKNOWN'],
  ['archiveAgent', ['a'], 'DELETE_OUTCOME_UNKNOWN'],
  ['updateAgentDescription', ['a', '{"group":null}', 1], 'UPDATE_OUTCOME_UNKNOWN'],
  ['updateAgentModel', ['a', { id: 'qwen4max', context_window: 1000000 }, 1], 'UPDATE_OUTCOME_UNKNOWN'],
];
for (const [method, args, code] of unknownCases) {
  test(`${method} body network causes remain nonretryable unknown outcomes`, async () => {
    for (const causeCode of networkCodes) {
      let calls = 0;
      const client = createQcaClient({ pat: 'transport-test-pat', fetchImpl: async () => {
        calls++;
        return { ok: true, status: 200, json: async () => {
          throw new TypeError('synthetic body failure', { cause: { code: causeCode } });
        } };
      } });
      await assert.rejects(client[method](...args), { code, retryable: false });
      assert.equal(calls, 1);
    }
  });
}
