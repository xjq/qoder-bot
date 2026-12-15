import test from 'node:test';
import assert from 'node:assert/strict';
import { api, withApp, mockCloud, deferred, cloudAgent, cloudVault } from './helpers.mjs';
import { createQcaClient } from '../qca-client.mjs';
import { AppError } from '../errors.mjs';
import { parseVaultIds, mergeVaultIds, validateVaultIdsInput, VAULT_IDS_KEY, VAULT_IDS_MAX } from '../bot-format.mjs';
import { projectBot } from '../cache-shape.mjs';

// C028 synthetic-upstream vault suite (Issue #91). Real-cloud vault permissions and session
// runtime injection are out of scope; endpoint shapes follow the public QCA documentation.
const agentId = 'agent_demo';
const vaultKey = VAULT_IDS_KEY;
const pointerKey = 'qoderbot_memory_store_v1';
const connect = async origin => (await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } })).data.revision;
const sessionCreates = cloud => cloud.calls.filter(call => call.method === 'POST' && call.path === '/sessions');
const agentWrites = cloud => cloud.calls.filter(call => call.method === 'POST' && call.path === `/agents/${agentId}`);
const vaultListOf = cloud => cloud.agents.find(agent => agent.id === agentId)?.metadata?.[vaultKey];
const bind = (origin, revision, vaultIds) => api(origin, `/api/bots/${agentId}/vaults`, { method: 'POST', body: { vaultIds }, revision });
const check = (origin, revision, vaultIds) => api(origin, `/api/bots/${agentId}/vaults/check`, { method: 'POST', body: { vaultIds }, revision });

function seedVault(cloud, id, overrides = {}) {
  const vault = cloudVault(id, overrides);
  cloud.vaults.push(vault);
  return vault;
}
function seedEntries(cloud, vaultId, entries) {
  cloud.vaultEntries.set(vaultId, entries);
}
// A leaky upstream: secret fields ride along on every item. The whitelist must strip them.
const leakyEntry = (id, overrides = {}) => ({
  id, type: 'credential', display_name: `凭据 ${id}`, auth_type: 'oauth', mcp_server_url: `https://mcp.example.com/${id}`,
  token: 'TEST ONLY secret token', access_token: 'TEST ONLY access', refresh_token: 'TEST ONLY refresh',
  client_secret: 'TEST ONLY client secret', raw: { nested: 'TEST ONLY raw' }, ...overrides,
});
const SECRET_MARKERS = ['TEST ONLY secret token', 'TEST ONLY access', 'TEST ONLY refresh', 'TEST ONLY client secret', 'TEST ONLY raw'];
function assertNoSecrets(payload) {
  const text = JSON.stringify(payload);
  for (const marker of SECRET_MARKERS) assert.ok(!text.includes(marker), `secret leaked: ${marker}`);
  for (const key of ['token', 'access_token', 'refresh_token', 'client_secret', 'credentials', 'raw']) {
    assert.ok(!text.includes(`"${key}"`), `private key leaked: ${key}`);
  }
}

test('AC-1 discovery: full pagination collects every vault and strips injected secrets', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  for (let index = 0; index < 105; index++) {
    seedVault(cloud, `vault_${index}`, { display_name: `库 ${index}`, token: 'TEST ONLY secret token',
      ...(index === 0 ? { created_at: 'not-a-date' } : {}), ...(index === 1 ? { display_name: 42 } : {}) });
  }
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const items = [];
    let page = null;
    let hops = 0;
    do {
      const result = await api(origin, `/api/vaults${page ? `?page=${encodeURIComponent(page)}` : ''}`, { revision });
      assert.equal(result.status, 200);
      assertNoSecrets(result.data);
      for (const item of result.data.vaultItems) {
        assert.deepEqual(Object.keys(item).sort(), ['createdAt', 'displayName', 'id', 'updatedAt']);
      }
      items.push(...result.data.vaultItems);
      page = result.data.nextPage;
      hops += 1;
    } while (page);
    assert.equal(hops, 2);
    assert.equal(items.length, 105);
    assert.equal(new Set(items.map(item => item.id)).size, 105);
    assert.equal(items.find(item => item.id === 'vault_0').createdAt, null);
    assert.equal(items.find(item => item.id === 'vault_1').displayName, null);
    assert.equal(items.find(item => item.id === 'vault_2').displayName, '库 2');
  });
});

test('AC-1 discovery: credential metadata is whitelisted, secrets stripped, missing vault is VAULT_UNAVAILABLE', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  seedVault(cloud, 'vault_1');
  seedEntries(cloud, 'vault_1', [leakyEntry('cred_1'), leakyEntry('cred_2', { auth_type: null, mcp_server_url: undefined })]);
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await api(origin, '/api/vaults/vault_1/entries', { revision });
    assert.equal(result.status, 200);
    assertNoSecrets(result.data);
    assert.equal(result.data.authEntries.length, 2);
    for (const entry of result.data.authEntries) {
      assert.deepEqual(Object.keys(entry).sort(), ['authKind', 'displayName', 'id', 'mcpServerUrl']);
    }
    assert.equal(result.data.authEntries[0].authKind, 'oauth');
    assert.equal(result.data.authEntries[1].authKind, null);
    assert.equal(result.data.authEntries[1].mcpServerUrl, null);
    const missing = await api(origin, '/api/vaults/vault_gone/entries', { revision });
    assert.equal(missing.status, 409);
    assert.equal(missing.data.error.code, 'VAULT_UNAVAILABLE');
    assert.equal(missing.data.error.retryable, false);
  });
});

test('AC-1 binding: OCC write preserves name/avatar/group/system/tools/skills and unknown metadata; projection and cache carry vaultIds', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  seedVault(cloud, 'vault_1'); seedVault(cloud, 'vault_2');
  cloud.agents[0].metadata = { qoderbot_welcome_v1: 'enabled', custom_key: '保留值' };
  cloud.agents[0].description = '{"shape":"moon","color":"cyan","group":{"id":"11111111-1111-4111-8111-111111111111","name":"工作"}}';
  cloud.agents[0].skills = [{ type: 'custom', skill_id: 'skill_bound' }];
  cloud.skills.push({ id: 'skill_bound', type: 'skill', display_title: 'bound', metadata: {}, content: '---\nname: bound\n' });
  const before = structuredClone(cloud.agents[0]);
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await bind(origin, revision, ['vault_1', 'vault_2']);
    assert.equal(result.status, 200);
    assert.deepEqual(result.data.bot.vaultIds, ['vault_1', 'vault_2']);
    const agent = cloud.agents[0];
    assert.equal(agent.version, before.version + 1);
    assert.equal(vaultListOf(cloud), JSON.stringify(['vault_1', 'vault_2']));
    assert.equal(agent.metadata.custom_key, '保留值');
    assert.equal(agent.metadata.qoderbot_welcome_v1, 'enabled');
    assert.equal(agent.name, before.name);
    assert.equal(agent.system, before.system);
    assert.equal(agent.description, before.description);
    assert.deepEqual(agent.tools, before.tools);
    assert.deepEqual(agent.skills, before.skills);
    assert.equal(agent.metadata[pointerKey], before.metadata[pointerKey]);
    // The write only carried {metadata, version} — no description/name/tools/skills overwrite.
    assert.deepEqual(Object.keys(agentWrites(cloud)[0].body).sort(), ['metadata', 'version']);
    const list = await api(origin, '/api/bots', { revision });
    assert.deepEqual(list.data.items.find(bot => bot.id === agentId).vaultIds, ['vault_1', 'vault_2']);
    const got = await api(origin, `/api/bots/${agentId}`, { revision });
    assert.deepEqual(got.data.bot.vaultIds, ['vault_1', 'vault_2']);
    assert.equal(got.data.bot.group.name, '工作');
  });
});

test('AC-1 injection: a new session carries vault_ids exactly; an unbound bot omits the field', { timeout: 10000 }, async () => {
  const cloud = mockCloud(); cloud.sessions.length = 0;
  seedVault(cloud, 'vault_1'); seedVault(cloud, 'vault_2');
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    assert.equal((await bind(origin, revision, ['vault_1', 'vault_2'])).status, 200);
    const started = await api(origin, `/api/bots/${agentId}/session`, { method: 'POST', body: {}, revision });
    assert.equal(started.status, 200);
    assert.deepEqual(sessionCreates(cloud)[0].body.vault_ids, ['vault_1', 'vault_2']);
  });
  const unbound = mockCloud(); unbound.sessions.length = 0;
  await withApp(unbound, async origin => {
    const revision = await connect(origin);
    const started = await api(origin, `/api/bots/${agentId}/session`, { method: 'POST', body: {}, revision });
    assert.equal(started.status, 200);
    assert.equal(Object.hasOwn(sessionCreates(unbound)[0].body, 'vault_ids'), false);
  });
});

test('AC-1 injection: the C025 rotation replacement also carries the current vault binding', { timeout: 15000 }, async () => {
  const cloud = mockCloud();
  const store = { id: 'memstore_old', type: 'memory_store', name: `qoderbot-memory-${agentId}`, description: '', status: 'active',
    entry_count: 0, total_size: 0, metadata: { qoderbot_agent_id: agentId }, archived_at: null,
    created_at: '2026-12-13T00:00:00Z', updated_at: '2026-12-13T00:00:00Z' };
  cloud.memoryStores.push(store);
  cloud.agents[0].metadata[pointerKey] = JSON.stringify({ id: 'memstore_old' });
  seedVault(cloud, 'vault_1');
  cloud.agents[0].metadata[vaultKey] = JSON.stringify(['vault_1']);
  const text = 'x'.repeat(220 * 1024);
  cloud.events.set('sess_demo', [
    { id: 'evt_big_1', type: 'user.message', content: [{ type: 'text', text }], processed_at: '2026-01-03T00:00:01Z' },
    { id: 'evt_big_2', type: 'agent.message', content: [{ type: 'text', text }], processed_at: '2026-01-03T00:00:02Z' },
  ]);
  const fastTiming = { pollStartMs: 5, pollMaxMs: 10, pollTotalMs: 2000, failureCooldownMs: 120, busyCooldownMs: 30 };
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const response = await fetch(`${origin}/api/sessions/sess_demo/stream`,
      { headers: { 'X-QoderBot-Revision': revision }, signal: AbortSignal.timeout(10000) });
    assert.equal(response.status, 200);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const nextFrame = async () => {
      for (;;) {
        const separator = buffer.indexOf('\n\n');
        if (separator >= 0) {
          const chunk = buffer.slice(0, separator); buffer = buffer.slice(separator + 2);
          if (!chunk.includes('data:')) continue;
          return JSON.parse(chunk.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n'));
        }
        const result = await reader.read();
        if (result.done) return { ended: true };
        buffer += decoder.decode(result.value, { stream: true });
      }
    };
    const deadline = Date.now() + 8000;
    let rotated = null;
    while (Date.now() < deadline && !rotated) {
      const frame = await nextFrame();
      if (frame.ended) break;
      if (frame.type === 'session.rotated') rotated = frame;
      if (frame.type === 'ready' && cloud.dreams.length) {
        const dream = cloud.dreams[0];
        if (!cloud.memoryStores.some(item => item.id === 'memstore_new')) {
          cloud.memoryStores.push({ ...store, id: 'memstore_new', name: 'Dream output', metadata: { dream_id: dream.id, kind: 'dream_output' } });
        }
        dream.status = 'completed';
        dream.outputs = [{ type: 'memory_store', memory_store_id: 'memstore_new' }];
        dream.ended_at = '2026-12-14T00:01:00Z';
      }
    }
    assert.ok(rotated, 'rotation frame expected');
    assert.equal(sessionCreates(cloud).length, 1);
    assert.deepEqual(sessionCreates(cloud)[0].body.vault_ids, ['vault_1']);
    assert.deepEqual(sessionCreates(cloud)[0].body.resources, [{ type: 'memory_store', memory_store_id: 'memstore_new' }]);
    assert.deepEqual(sessionCreates(cloud)[0].body.metadata, {});
    reader.cancel().catch(() => {});
  }, { rotationTiming: fastTiming });
});

test('AC-2 OCC conflict: 409 surfaces BOT_UPDATE_CONFLICT with zero auto-retry and no binding change', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  seedVault(cloud, 'vault_1');
  cloud.hooks.set('POST /agents/agent_demo', () => cloud.error(409));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await bind(origin, revision, ['vault_1']);
    assert.equal(result.status, 409);
    assert.equal(result.data.error.code, 'BOT_UPDATE_CONFLICT');
    assert.equal(agentWrites(cloud).length, 1);
    assert.equal(vaultListOf(cloud), undefined);
  });
});

test('AC-2 discovery auth failures surface explicitly', { timeout: 10000 }, async () => {
  for (const [status, code] of [[401, 'PAT_INVALID'], [403, 'CLOUD_FORBIDDEN']]) {
    const cloud = mockCloud();
    cloud.hooks.set('GET /vaults', () => cloud.error(status));
    await withApp(cloud, async origin => {
      const revision = await connect(origin);
      const result = await api(origin, '/api/vaults', { revision });
      assert.equal(result.data.error.code, code);
    });
  }
});

test('AC-2 invalid vaultIds are rejected before any cloud write', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  seedVault(cloud, 'vault_1');
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const overLimit = Array.from({ length: VAULT_IDS_MAX + 1 }, (_, index) => `vault_${index}`);
    const longIds = Array.from({ length: 10 }, (_, index) => `vault_${'x'.repeat(60)}${index}`);
    const invalid = [
      {}, { vaultIds: 'vault_1' }, { vaultIds: [1] }, { vaultIds: [''] }, { vaultIds: ['bad id'] },
      { vaultIds: ['vault_1', 'vault_1'] }, { vaultIds: overLimit }, { vaultIds: longIds },
      { vaultIds: ['vault_1'], version: 3 }, { vaultIds: ['vault_1'], name: 'x' },
    ];
    for (const body of invalid) {
      const result = await api(origin, `/api/bots/${agentId}/vaults`, { method: 'POST', body, revision });
      assert.equal(result.status, 400, JSON.stringify(body));
      assert.equal(result.data.error.code, 'INVALID_INPUT');
    }
    assert.equal(agentWrites(cloud).length, 0);
    assert.equal(vaultListOf(cloud), undefined);
    // Exactly 20 short IDs is the accepted upper bound.
    const twenty = Array.from({ length: VAULT_IDS_MAX }, (_, index) => `vault_${index}`);
    assert.equal((await bind(origin, revision, twenty)).status, 200);
  });
});

test('AC-2 archived bot refuses binding with zero cloud writes', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  seedVault(cloud, 'vault_1');
  cloud.agents[0].archived_at = '2026-12-15T00:00:00Z';
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await bind(origin, revision, ['vault_1']);
    assert.equal(result.status, 410);
    assert.equal(result.data.error.code, 'BOT_ARCHIVED');
    assert.equal(agentWrites(cloud).length, 0);
  });
});

test('AC-2 unavailable vault: vault-bound session create 400/404 maps to VAULT_UNAVAILABLE, binding preserved, no replay', { timeout: 10000 }, async () => {
  for (const rejection of ['missing-vault', 'hook-404']) {
    const cloud = mockCloud(); cloud.sessions.length = 0;
    seedVault(cloud, 'vault_1');
    // Pre-bind the memory store so the C024 pointer write cannot interfere with the write count.
    cloud.memoryStores.push({ id: 'memstore_bound', type: 'memory_store', name: `qoderbot-memory-${agentId}`, description: '',
      status: 'active', entry_count: 0, total_size: 0, metadata: { qoderbot_agent_id: agentId }, archived_at: null,
      created_at: '2026-12-13T00:00:00Z', updated_at: '2026-12-13T00:00:00Z' });
    cloud.agents[0].metadata[pointerKey] = JSON.stringify({ id: 'memstore_bound' });
    if (rejection === 'hook-404') cloud.hooks.set('POST /sessions', () => cloud.error(404));
    await withApp(cloud, async origin => {
      const revision = await connect(origin);
      assert.equal((await bind(origin, revision, ['vault_1'])).status, 200);
      if (rejection === 'missing-vault') cloud.vaults.length = 0;
      const writesBefore = agentWrites(cloud).length;
      const started = await api(origin, `/api/bots/${agentId}/session`, { method: 'POST', body: {}, revision });
      assert.equal(started.status, 409);
      assert.equal(started.data.error.code, 'VAULT_UNAVAILABLE');
      assert.equal(started.data.error.retryable, false);
      assert.equal(sessionCreates(cloud).length, 1);
      assert.equal(agentWrites(cloud).length, writesBefore);
      assert.equal(vaultListOf(cloud), JSON.stringify(['vault_1']));
    });
  }
});

test('AC-3 unknown outcome: 5xx keeps UPDATE_OUTCOME_UNKNOWN, check stays unconfirmed, zero write replay', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  seedVault(cloud, 'vault_1');
  cloud.hooks.set('POST /agents/agent_demo', () => cloud.error(500));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await bind(origin, revision, ['vault_1']);
    assert.equal(result.status, 502);
    assert.equal(result.data.error.code, 'UPDATE_OUTCOME_UNKNOWN');
    assert.equal(result.data.error.retryable, false);
    assert.equal(agentWrites(cloud).length, 1);
    const unconfirmed = await check(origin, revision, ['vault_1']);
    assert.equal(unconfirmed.status, 200);
    assert.equal(unconfirmed.data.confirmed, false);
    assert.equal(unconfirmed.data.archived, false);
    assert.equal(agentWrites(cloud).length, 1);
    // A later external write (another client) lands the same binding with a higher version:
    // the read-only check now confirms precisely, still zero cloud writes from check.
    cloud.hooks.delete('POST /agents/agent_demo');
    cloud.agents[0].metadata[vaultKey] = JSON.stringify(['vault_1']);
    cloud.agents[0].version += 1;
    const confirmed = await check(origin, revision, ['vault_1']);
    assert.equal(confirmed.data.confirmed, true);
    assert.deepEqual(confirmed.data.bot.vaultIds, ['vault_1']);
    assert.equal(agentWrites(cloud).length, 1);
    const wrongTarget = await check(origin, revision, ['vault_other']);
    assert.equal(wrongTarget.data.confirmed, false);
  });
});

test('AC-3 check without a local observation never confirms', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  seedVault(cloud, 'vault_1');
  cloud.agents[0].metadata[vaultKey] = JSON.stringify(['vault_1']);
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await check(origin, revision, ['vault_1']);
    assert.equal(result.status, 200);
    assert.equal(result.data.confirmed, false);
    assert.deepEqual(result.data.bot.vaultIds, ['vault_1']);
    assert.equal(agentWrites(cloud).length, 0);
  });
});

test('AC-3 half-success: lost update response is reconciled read-only, never replayed', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  seedVault(cloud, 'vault_1');
  cloud.hooks.set('POST /agents/agent_demo', (call, state) => {
    const agent = state.agents.find(item => item.id === agentId);
    agent.metadata = { ...agent.metadata, ...call.body.metadata };
    agent.version += 1;
    throw new TypeError('TEST ONLY lost update response');
  });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await bind(origin, revision, ['vault_1']);
    assert.equal(result.status, 200);
    assert.deepEqual(result.data.bot.vaultIds, ['vault_1']);
    assert.equal(agentWrites(cloud).length, 1);
    assert.equal(vaultListOf(cloud), JSON.stringify(['vault_1']));
  });
});

test('AC-4 existing-session protection: binding a running bot never rebuilds, archives or interrupts sessions', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  seedVault(cloud, 'vault_1');
  const sessionBefore = structuredClone(cloud.sessions[0]);
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    assert.equal((await bind(origin, revision, ['vault_1'])).status, 200);
    assert.equal(cloud.calls.filter(call => call.path.startsWith('/sessions') && call.method === 'POST').length, 0);
    assert.deepEqual(cloud.sessions[0], sessionBefore);
    const found = await api(origin, `/api/bots/${agentId}/session`, { revision });
    assert.equal(found.data.session.id, 'sess_demo');
    // The existing session keeps its creation-time snapshot (no vault_ids retro-injection).
    assert.deepEqual(cloud.sessions[0].vault_ids, []);
  });
});

test('AC-4 CONFIG_CHANGED: an in-flight binding discards the late receipt and releases the mutex', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  seedVault(cloud, 'vault_1');
  const entered = deferred(), release = deferred();
  cloud.hooks.set('POST /agents/agent_demo', async () => { entered.resolve(); await release.promise; });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const pending = bind(origin, revision, ['vault_1']);
    try {
      await entered.promise;
      const second = await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } });
      assert.notEqual(second.data.revision, revision);
      release.resolve();
      const result = await pending;
      assert.equal(result.status, 409);
      assert.equal(result.data.error.code, 'CONFIG_CHANGED');
      // The mutex is released: a fresh binding under the new revision still succeeds.
      const retry = await bind(origin, second.data.revision, ['vault_1']);
      assert.equal(retry.status, 200);
      assert.deepEqual(retry.data.bot.vaultIds, ['vault_1']);
    } finally { release.resolve(); await pending.catch(() => {}); }
  });
});

test('AC-4 empty binding: unbound is idempotent no-write; clearing removes the projection and the injection', { timeout: 10000 }, async () => {
  const cloud = mockCloud(); cloud.sessions.length = 0;
  seedVault(cloud, 'vault_1');
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const first = await bind(origin, revision, []);
    assert.equal(first.status, 200);
    assert.equal(Object.hasOwn(first.data.bot, 'vaultIds'), false);
    assert.equal(agentWrites(cloud).length, 0);
    assert.equal((await bind(origin, revision, ['vault_1'])).status, 200);
    const cleared = await bind(origin, revision, []);
    assert.equal(cleared.status, 200);
    assert.equal(Object.hasOwn(cleared.data.bot, 'vaultIds'), false);
    assert.equal(vaultListOf(cloud), '[]');
    const started = await api(origin, `/api/bots/${agentId}/session`, { method: 'POST', body: {}, revision });
    assert.equal(started.status, 200);
    assert.equal(Object.hasOwn(sessionCreates(cloud)[0].body, 'vault_ids'), false);
  });
});

test('AC-5 qca-client createSession keeps the exact legacy body without a binding', async () => {
  const bodies = [];
  const client = createQcaClient({
    pat: 'test-only-pat',
    fetchImpl: async (url, init) => { bodies.push(JSON.parse(init.body)); return Response.json({ id: 'sess_x', type: 'session' }); },
  });
  await client.createSession('agent_demo', 'env_default', { qoderbot_welcome_v1: 'x' });
  assert.deepEqual(bodies[0], { agent: 'agent_demo', environment_id: 'env_default', metadata: { qoderbot_welcome_v1: 'x' } });
  await client.createSession('agent_demo', 'env_default', {}, [{ type: 'memory_store', memory_store_id: 'memstore_1' }], []);
  assert.equal(Object.hasOwn(bodies[1], 'vault_ids'), false);
  await client.createSession('agent_demo', 'env_default', {}, undefined, ['vault_1', 'vault_2']);
  assert.deepEqual(bodies[2].vault_ids, ['vault_1', 'vault_2']);
  assert.throws(() => client.createSession('agent_demo', 'env_default', {}, undefined, 'vault_1'), error => error.code === 'INVALID_INPUT');
});

test('AC-5 VAULT_UNAVAILABLE keeps the fixed 409 non-retryable envelope', () => {
  const error = new AppError('VAULT_UNAVAILABLE');
  assert.equal(error.status, 409);
  assert.equal(error.retryable, false);
});

test('edge: parse/merge/validate unit boundaries', () => {
  assert.deepEqual(parseVaultIds(undefined), []);
  assert.deepEqual(parseVaultIds({}), []);
  assert.deepEqual(parseVaultIds({ [vaultKey]: 'not-json' }), []);
  assert.deepEqual(parseVaultIds({ [vaultKey]: '{"id":"vault_1"}' }), []);
  assert.deepEqual(parseVaultIds({ [vaultKey]: '["vault_1","vault_1"]' }), []);
  assert.deepEqual(parseVaultIds({ [vaultKey]: '["bad id"]' }), []);
  assert.deepEqual(parseVaultIds({ [vaultKey]: JSON.stringify(Array.from({ length: 21 }, (_, i) => `vault_${i}`)) }), []);
  assert.deepEqual(parseVaultIds({ [vaultKey]: '["vault_1","vault_2"]' }), ['vault_1', 'vault_2']);
  assert.deepEqual(parseVaultIds({ [vaultKey]: '[]' }), []);
  const merged = mergeVaultIds({ custom: '保留', [pointerKey]: '{"id":"memstore_1"}' }, ['vault_1']);
  assert.equal(merged.custom, '保留');
  assert.equal(merged[pointerKey], '{"id":"memstore_1"}');
  assert.equal(merged[vaultKey], '["vault_1"]');
  assert.deepEqual(validateVaultIdsInput({ vaultIds: [] }), []);
  assert.throws(() => validateVaultIdsInput({ vaultIds: ['vault_1', 'vault_1'] }), error => error.code === 'INVALID_INPUT');
});

test('edge: cache projection reads legacy rows as unbound and rejects corrupt vaultIds', () => {
  const legacy = { id: 'agent_demo', name: 'demo', avatar: { shape: 'star', color: 'blue' }, group: null, kind: 'chat' };
  assert.equal(Object.hasOwn(projectBot(legacy), 'vaultIds'), false);
  assert.deepEqual(projectBot({ ...legacy, vaultIds: ['vault_1'] }).vaultIds, ['vault_1']);
  assert.throws(() => projectBot({ ...legacy, vaultIds: 'vault_1' }), error => error.code === 'CACHE_ERROR');
  assert.throws(() => projectBot({ ...legacy, vaultIds: ['vault_1', 'vault_1'] }), error => error.code === 'CACHE_ERROR');
  assert.throws(() => projectBot({ ...legacy, vaultIds: [1] }), error => error.code === 'CACHE_ERROR');
});

test('edge: normalizeAgent only emits vaultIds for a well-formed non-empty binding', async () => {
  const { normalizeAgent } = await import('../bot-format.mjs');
  const base = cloudAgent();
  assert.equal(Object.hasOwn(normalizeAgent(base), 'vaultIds'), false);
  assert.equal(Object.hasOwn(normalizeAgent({ ...base, metadata: { [vaultKey]: '["vault_1"]' } }), 'vaultIds'), true);
  assert.equal(Object.hasOwn(normalizeAgent({ ...base, metadata: { [vaultKey]: 'corrupt' } }), 'vaultIds'), false);
});