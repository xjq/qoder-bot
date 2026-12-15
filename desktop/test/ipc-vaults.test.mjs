import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';

// C028: desktop restricted-IPC vault transport. The BUSINESS whitelist and input validation
// are additive; PRIVATE_KEYS stripping must never be relaxed for the new surfaces.
const origin = 'http://127.0.0.1:8088';
async function setup(t, data = { value: 'normalized' }) {
  const window = new EventEmitter();
  window.isDestroyed = () => false;
  const wc = new EventEmitter();
  wc.isDestroyed = () => false;
  wc.mainFrame = { url: `${origin}/index.html` };
  window.webContents = wc;
  const handlers = new Map();
  const ipcMain = { handle(channel, handler) { handlers.set(channel, handler); }, removeHandler(channel) { handlers.delete(channel); } };
  const calls = [];
  const runtime = {
    async execute(method, input, options) { calls.push({ method, input, options }); return { data, revision: 'rev-one' }; },
    subscribe: () => Promise.resolve(),
  };
  const { installBusinessIpc } = await import('../src/ipc.mjs');
  const installed = installBusinessIpc({ ipcMain, runtime, getWindow: () => window, origin });
  t.after(() => installed.close());
  const event = () => ({ sender: window.webContents, senderFrame: window.webContents.mainFrame });
  const business = (method, input = {}) => handlers.get(`qoderbot:${method}`)(event(), { requestId: randomUUID(), revision: 'rev-one', input });
  return { calls, business, handlers };
}
function rejected(result, code = 'INVALID_INPUT') {
  assert.equal(result.ok, false);
  assert.equal(result.error.code, code);
}

test('vault methods are registered and dispatch the exact validated input to the shared runtime', async t => {
  const f = await setup(t);
  for (const method of ['listVaults', 'listVaultAuthEntries', 'updateBotVaults', 'checkBotVaults']) {
    assert.ok(f.handlers.has(`qoderbot:${method}`), `${method} channel must exist`);
  }
  assert.equal((await f.business('listVaults', {})).ok, true);
  assert.equal(f.calls.at(-1).method, 'listVaults');
  assert.deepEqual(f.calls.at(-1).input, {});
  assert.equal(f.calls.at(-1).options.revision, 'rev-one');
  await f.business('listVaults', { page: 'offset:100' });
  assert.deepEqual(f.calls.at(-1).input, { page: 'offset:100' });
  await f.business('listVaultAuthEntries', { vaultId: 'vault_1' });
  assert.deepEqual(f.calls.at(-1).input, { vaultId: 'vault_1' });
  await f.business('updateBotVaults', { botId: 'agent_demo', vaultIds: ['vault_1', 'vault_2'] });
  assert.deepEqual(f.calls.at(-1).input, { botId: 'agent_demo', vaultIds: ['vault_1', 'vault_2'] });
  await f.business('checkBotVaults', { botId: 'agent_demo', vaultIds: [] });
  assert.deepEqual(f.calls.at(-1).input, { botId: 'agent_demo', vaultIds: [] });
  assert.equal(f.calls.length, 5);
});

test('vault input validation rejects malformed ids, duplicates, over-limit lists and extra fields', async t => {
  const f = await setup(t);
  const overLimit = Array.from({ length: 21 }, (_, index) => `vault_${index}`);
  const badInputs = [
    ['listVaultAuthEntries', { vaultId: 'bad id' }],
    ['listVaultAuthEntries', { vaultId: 'a/b' }],
    ['listVaultAuthEntries', {}],
    ['listVaultAuthEntries', { vaultId: 'vault_1', extra: 1 }],
    ['updateBotVaults', { botId: 'agent_demo', vaultIds: 'vault_1' }],
    ['updateBotVaults', { botId: 'agent_demo', vaultIds: [1] }],
    ['updateBotVaults', { botId: 'agent_demo', vaultIds: [''] }],
    ['updateBotVaults', { botId: 'agent_demo', vaultIds: ['bad id'] }],
    ['updateBotVaults', { botId: 'agent_demo', vaultIds: ['vault_1', 'vault_1'] }],
    ['updateBotVaults', { botId: 'agent_demo', vaultIds: overLimit }],
    ['updateBotVaults', { botId: 'agent_demo', vaultIds: ['vault_1'], version: 2 }],
    ['updateBotVaults', { botId: 'bad id', vaultIds: [] }],
    ['checkBotVaults', { botId: 'agent_demo', vaultIds: ['vault_1', 'vault_1'] }],
    ['listVaults', { page: 42 }],
    ['listVaults', { vaultId: 'vault_1' }],
  ];
  for (const [method, input] of badInputs) rejected(await f.business(method, input));
  assert.equal(f.calls.length, 0);
  // Exactly 20 unique IDs and the empty clearing list are accepted.
  const twenty = Array.from({ length: 20 }, (_, index) => `vault_${index}`);
  assert.equal((await f.business('updateBotVaults', { botId: 'agent_demo', vaultIds: twenty })).ok, true);
  assert.equal((await f.business('updateBotVaults', { botId: 'agent_demo', vaultIds: [] })).ok, true);
});

test('safe vault projections pass publicData while private key names stay rejected', async t => {
  const safe = await setup(t, {
    vaultItems: [{ id: 'vault_1', displayName: '团队凭据', createdAt: '2026-12-15T00:00:00Z', updatedAt: null }],
    nextPage: null,
  });
  const listed = await safe.business('listVaults', {});
  assert.equal(listed.ok, true);
  assert.deepEqual(listed.data.vaultItems, [{ id: 'vault_1', displayName: '团队凭据', createdAt: '2026-12-15T00:00:00Z', updatedAt: null }]);
  const entries = await setup(t, { authEntries: [{ id: 'cred_1', displayName: 'GitHub MCP', authKind: 'oauth', mcpServerUrl: 'https://mcp.example.com' }], nextPage: null });
  assert.equal((await entries.business('listVaultAuthEntries', { vaultId: 'vault_1' })).ok, true);
  const bound = await setup(t, { bot: { id: 'agent_demo', name: 'demo', vaultIds: ['vault_1'] } });
  const updated = await bound.business('updateBotVaults', { botId: 'agent_demo', vaultIds: ['vault_1'] });
  assert.equal(updated.ok, true);
  assert.deepEqual(updated.data.bot.vaultIds, ['vault_1']);
  for (const privateKey of ['credentials', 'credential', 'token', 'accessToken', 'refreshToken', 'raw', 'description']) {
    const leaky = await setup(t, { [privateKey]: 'TEST ONLY secret' });
    rejected(await leaky.business('listVaults', {}), 'CLOUD_ERROR');
  }
  const nested = await setup(t, { vaultItems: [{ id: 'vault_1', token: 'TEST ONLY secret' }] });
  rejected(await nested.business('listVaults', {}), 'CLOUD_ERROR');
});