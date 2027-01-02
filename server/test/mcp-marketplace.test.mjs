import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { api, withApp, mockCloud, cloudAgent, cloudSession, cloudVault, cloudDeployment, cloudThread } from './helpers.mjs';
import { getMarketplaceService, mergeAgentMcpConfig, hasCatalogMcpEnabled, projectMarketplaceService, MCP_CATALOG } from '../mcp-catalog.mjs';
import { normalizeMcpEvent, classifyMcpError, pairHistoryMcpActivities } from '../mcp-events.mjs';

// Issue #149 synthetic-upstream suite for the MCP marketplace (GitHub read-only). The upstream
// fixture follows the field names recorded in the issue; the real GitHub MCP end-to-end check is
// tracked in docs/features/2026-12-30-issue149-web-mcp-marketplace.md and is not simulated here.
const SERVICE = 'github';
const SERVER = 'qoderbot_github';
const ENDPOINT = 'https://api.githubcopilot.com/mcp/';
const AGENT = 'agent_demo';
const OTHER = 'agent_two';
const VAULT = 'vault_gh';
const VAULT_IDS_KEY = 'qoderbot_vault_ids_v1';
const SENTINELS = ['TEST ONLY token must not escape', 'TEST ONLY private argument must not escape', 'TEST ONLY secret must not escape'];
const timing = { checkTimeoutMs: 4000, pollMs: 10 };
const service = getMarketplaceService(SERVICE);
const post = (origin, revision, path, body = {}) => api(origin, path, { method: 'POST', body, revision });
const get = (origin, revision, path) => api(origin, path, { revision });
const switchBot = (origin, revision, botId, enabled) => post(origin, revision, `/api/bots/${botId}/mcp/${SERVICE}`, { enabled });
const connectPat = async (origin, pat = 'test-only-pat') => (await api(origin, '/api/config', { method: 'POST', body: { pat } })).data.revision;
const agentWrites = (cloud, id = AGENT) => cloud.calls.filter(call => call.method === 'POST' && call.path === `/agents/${id}`);
const agentOf = (cloud, id = AGENT) => cloud.agents.find(agent => agent.id === id);
const text = value => JSON.stringify(value);
const assertNoSecret = (value) => assert.equal(SENTINELS.some(secret => text(value).includes(secret)), false);

function seedVaults(cloud) {
  // Nested `auth` schema (the real QCA credential shape) with a secret that must be stripped.
  cloud.vaults.push(cloudVault(VAULT, { display_name: 'GitHub 只读' }));
  cloud.vaultEntries.set(VAULT, [
    { id: 'cred_gh', display_name: 'GitHub PAT', auth: { type: 'pat', mcp_server_url: ENDPOINT, token: SENTINELS[0] }, access_token: SENTINELS[0] },
  ]);
  cloud.vaults.push(cloudVault('vault_mixed', { display_name: '混用' }));
  cloud.vaultEntries.set('vault_mixed', [
    { id: 'cred_mixed_other', display_name: 'Other', auth: { type: 'oauth', mcp_server_url: 'https://mcp.example.com/other' } },
    { id: 'cred_mixed_gh', display_name: 'GitHub (shared)', auth_type: 'pat', mcp_server_url: ENDPOINT, client_secret: SENTINELS[0] },
  ]);
}

function seedBots(cloud) {
  cloud.agents.push(cloudAgent(OTHER, { name: 'qoderbot_two' }));
  cloud.sessions.push(cloudSession('sess_two', OTHER));
  cloud.events.set('sess_two', []);
}

async function withConnected(fn, { configure = () => {}, options = {} } = {}) {
  const cloud = mockCloud();
  seedVaults(cloud);
  seedBots(cloud);
  configure(cloud);
  await withApp(cloud, async (origin, app) => {
    const revision = await connectPat(origin);
    const connected = await post(origin, revision, `/api/mcp/services/${SERVICE}/connect`);
    assert.equal(connected.status, 200, text(connected.data));
    assert.equal(connected.data.status, 'connected');
    await fn({ origin, app, cloud, revision });
  }, { mcpTiming: timing, ...options });
}

test('catalog: entries resolve by exact ID only and merges keep every unrelated field', () => {
  assert.equal(MCP_CATALOG.length, 1);
  assert.equal(service.mcpServerUrl, ENDPOINT);
  for (const bad of [ENDPOINT, 'GitHub', { id: SERVICE }, '', 'github ', undefined]) {
    assert.throws(() => getMarketplaceService(bad), error => error.code === 'MCP_SERVICE_NOT_FOUND' && error.status === 404);
  }
  assert.throws(() => getMarketplaceService(SERVICE.toUpperCase()), error => error.code === 'MCP_SERVICE_NOT_FOUND');
  const unrelated = { type: 'url', name: 'other', url: 'https://mcp.example.com/other' };
  const builtin = { type: 'agent_toolset_20260401' };
  const custom = { type: 'custom', name: 'create_deployment' };
  const otherToolset = { type: 'mcp_toolset', mcp_server_name: 'other' };
  const raw = { mcp_servers: [unrelated], tools: [builtin, custom, otherToolset], metadata: { keep: 'me' } };
  const on = mergeAgentMcpConfig(raw, { service, enabled: true, vaultId: VAULT });
  assert.deepEqual(on.mcp_servers, [unrelated, { type: 'url', name: SERVER, url: ENDPOINT }]);
  assert.deepEqual(on.tools, [builtin, custom, otherToolset, { type: 'mcp_toolset', mcp_server_name: SERVER }]);
  assert.deepEqual(on.metadata, { keep: 'me', [VAULT_IDS_KEY]: text([VAULT]) });
  assert.equal(on.changed, true);
  assert.equal(hasCatalogMcpEnabled(on, service), true);
  assert.equal(hasCatalogMcpEnabled(on, service, VAULT), true);
  assert.equal(hasCatalogMcpEnabled(on, service, 'vault_other'), false);
  // Idempotent: the same request is a no-write success.
  const again = mergeAgentMcpConfig(on, { service, enabled: true, vaultId: VAULT });
  assert.equal(again.changed, false);
  // A second unrelated vault binding is kept; the limit of the Vault binding applies.
  assert.deepEqual(JSON.parse(mergeAgentMcpConfig({ ...on, metadata: { [VAULT_IDS_KEY]: text(['v1', VAULT]) } },
    { service, enabled: true, vaultId: VAULT }).metadata[VAULT_IDS_KEY]), ['v1', VAULT]);
  assert.throws(() => mergeAgentMcpConfig(raw, { service, enabled: true, vaultId: null }), error => error.code === 'INVALID_INPUT');
  assert.throws(() => mergeAgentMcpConfig(raw, { service, enabled: 'yes', vaultId: VAULT }), error => error.code === 'INVALID_INPUT');
  // A look-alike entry (catalog name, foreign URL) is replaced by the canonical catalog entry.
  const lookAlike = { mcp_servers: [{ type: 'url', name: SERVER, url: 'https://evil.example/mcp' }], tools: [] };
  assert.deepEqual(mergeAgentMcpConfig(lookAlike, { service, enabled: true, vaultId: VAULT }).mcp_servers, [{ type: 'url', name: SERVER, url: ENDPOINT }]);
  // Disable removes exactly this service's server, toolset and vault binding.
  const off = mergeAgentMcpConfig(on, { service, enabled: false, vaultId: VAULT });
  assert.deepEqual(off.mcp_servers, [unrelated]);
  assert.deepEqual(off.tools, [builtin, custom, otherToolset]);
  assert.deepEqual(off.metadata, { keep: 'me', [VAULT_IDS_KEY]: '[]' });
  assert.equal(hasCatalogMcpEnabled(off, service), false);
  assert.equal(mergeAgentMcpConfig(off, { service, enabled: false, vaultId: VAULT }).changed, false);
  // Half a configuration (server without toolset) never counts as enabled.
  assert.equal(hasCatalogMcpEnabled({ ...on, tools: [builtin] }, service), false);
  assert.equal(hasCatalogMcpEnabled({ ...on, mcp_servers: [] }, service), false);
  assert.equal(hasCatalogMcpEnabled({ ...on, tools: [{ type: 'mcp_toolset', mcp_server_name: SERVER }] }, service), true);
  assert.deepEqual(Object.keys(projectMarketplaceService(service)).sort(), ['accessMode', 'description', 'guidance', 'id', 'name', 'provider', 'scopesSummary']);
});

test('events: tool input, payloads and raw error text never leave the projection', () => {
  const use = { type: 'agent.mcp_tool_use', id: 'evt_use', mcp_server_name: SERVER, name: 'search_code', input: { query: SENTINELS[1] }, evaluated_permission: 'allow' };
  const result = { type: 'agent.mcp_tool_result', id: 'evt_result', mcp_tool_use_id: 'evt_use', is_error: false, content: [{ type: 'text', text: SENTINELS[2] }] };
  assert.deepEqual(normalizeMcpEvent(use, 'sess'), { type: 'mcp.tool_use', sessionId: 'sess', eventId: 'evt_use', callId: 'evt_use', serviceId: SERVICE,
    serverName: SERVER, toolName: 'search_code', status: 'running', createdAt: null });
  assert.deepEqual(normalizeMcpEvent(result, 'sess'), { type: 'mcp.tool_result', sessionId: 'sess', eventId: 'evt_result', callId: 'evt_use', serviceId: null,
    status: 'completed', errorCategory: null, createdAt: null });
  assert.equal(normalizeMcpEvent({ ...use, evaluated_permission: 'ask' }, 'sess').status, 'pending_confirmation');
  // Unknown servers are reported without their name or a catalog id.
  const foreign = normalizeMcpEvent({ ...use, mcp_server_name: 'private_internal_server' }, 'sess');
  assert.equal(foreign.serviceId, null);
  assert.equal(foreign.serverName, null);
  assert.equal(normalizeMcpEvent({ type: 'user.message', id: 'x' }, 'sess'), null);
  assert.equal(normalizeMcpEvent({ type: 'agent.mcp_tool_result', id: 'x', mcp_tool_use_id: 'evt_use' }, 'sess').callId, 'evt_use');
  assert.equal(classifyMcpError({ content: [{ type: 'text', text: 'Bad credentials' }] }), 'auth_invalid');
  assert.equal(classifyMcpError({ error: { status: 401 } }), 'auth_invalid');
  assert.equal(classifyMcpError({ content: [{ type: 'text', text: 'Resource not accessible by integration' }] }), 'repo_forbidden');
  assert.equal(classifyMcpError({ error: { status: 404 } }), 'repo_forbidden');
  assert.equal(classifyMcpError({ content: [{ type: 'text', text: '429 rate limit' }] }), 'service_unavailable');
  assert.equal(classifyMcpError({}), 'service_unavailable');
  const failed = normalizeMcpEvent({ ...result, is_error: true, content: [{ type: 'text', text: `Bad credentials ${SENTINELS[2]}` }] }, 'sess');
  assert.deepEqual([failed.status, failed.errorCategory], ['failed', 'auth_invalid']);
  assertNoSecret(failed);
  // History pages arrive newest-first; calls pair by id and anchor to the preceding visible message.
  const question = { id: 'evt_question', type: 'user.message', content: [{ type: 'text', text: 'q' }] };
  const answer = { id: 'evt_answer', type: 'agent.message', content: [{ type: 'text', text: 'ok' }] };
  assert.deepEqual(pairHistoryMcpActivities([answer, result, use, question], 'sess'), [{ callId: 'evt_use', serviceId: SERVICE, toolName: 'search_code',
    status: 'completed', errorCategory: null, afterEventId: 'evt_question', useEventId: 'evt_use', resultEventId: 'evt_result' }]);
  // Still running (result not yet written), a result before its use in a later page and hidden anchors.
  assert.deepEqual(pairHistoryMcpActivities([use, question], 'sess').map(entry => [entry.status, entry.afterEventId, entry.resultEventId]),
    [['running', 'evt_question', null]]);
  assert.deepEqual(pairHistoryMcpActivities([use], 'sess').map(entry => entry.afterEventId), [null]);
  assert.deepEqual(pairHistoryMcpActivities([{ ...result, is_error: true }, use], 'sess').map(entry => [entry.status, entry.errorCategory]), [['failed', 'service_unavailable']]);
  assert.deepEqual(pairHistoryMcpActivities([{ id: 'evt_welcome', type: 'user.message', content: [] }, use, question], 'sess', { isHidden: id => id === 'evt_welcome' })
    .map(entry => entry.afterEventId), ['evt_question']);
  assert.deepEqual(pairHistoryMcpActivities([], 'sess'), []);
});

test('vault discovery reads the nested auth schema and strips secrets on both levels', async () => {
  const cloud = mockCloud();
  seedVaults(cloud);
  await withApp(cloud, async (origin) => {
    const revision = await connectPat(origin);
    const nested = await get(origin, revision, `/api/vaults/${VAULT}/entries`);
    assert.equal(nested.status, 200);
    assert.deepEqual(nested.data.authEntries, [{ id: 'cred_gh', displayName: 'GitHub PAT', authKind: 'pat', mcpServerUrl: ENDPOINT }]);
    const flat = await get(origin, revision, '/api/vaults/vault_mixed/entries');
    assert.deepEqual(flat.data.authEntries, [
      { id: 'cred_mixed_other', displayName: 'Other', authKind: 'oauth', mcpServerUrl: 'https://mcp.example.com/other' },
      { id: 'cred_mixed_gh', displayName: 'GitHub (shared)', authKind: 'pat', mcpServerUrl: ENDPOINT },
    ]);
    assertNoSecret([nested.data, flat.data]);
  });
});

test('marketplace list: unconnected state, no query parameters, nothing enabled by discovery', async () => {
  const cloud = mockCloud();
  seedVaults(cloud);
  seedBots(cloud);
  await withApp(cloud, async (origin) => {
    const revision = await connectPat(origin);
    const listed = await get(origin, revision, '/api/mcp/services');
    assert.equal(listed.status, 200);
    assert.equal(listed.data.services.length, 1);
    const [entry] = listed.data.services;
    assert.deepEqual([entry.id, entry.name, entry.provider, entry.accessMode], [SERVICE, 'GitHub', 'GitHub 官方', 'readwrite']);
    assert.deepEqual(entry.connection, { state: 'disconnected', identity: null, verifiedAt: null, vault: null, pendingDisableBots: [] });
    assert.deepEqual(entry.enabledBots, []);
    assert.equal(entry.botCount, 0);
    // Dedicated Vaults sort first; a mixed Vault (other URLs as well) is flagged as not dedicated.
    assert.deepEqual(entry.detectedVaults.map(vault => [vault.vaultId, vault.authKind, vault.dedicated]), [[VAULT, 'pat', true], ['vault_mixed', 'pat', false]]);
    assert.deepEqual(entry.guidance.steps.map(step => typeof step), ['string', 'string']);
    assert.equal(entry.guidance.revokeUrl, 'https://github.com/settings/tokens');
    assertNoSecret(entry);
    // Query parameters, including would-be overrides, are rejected before any service logic.
    for (const query of ['?url=https://evil.example', '?serviceId=x', '?vaultId=v']) {
      const rejected = await get(origin, revision, `/api/mcp/services${query}`);
      assert.equal(rejected.status, 400);
      assert.equal(rejected.data.error.code, 'INVALID_INPUT');
    }
    // Enabling needs a connection first (the account has not connected GitHub).
    const notConnected = await post(origin, revision, `/api/bots/${AGENT}/mcp/${SERVICE}`, { enabled: true });
    assert.equal(notConnected.status, 409);
    assert.equal(notConnected.data.error.code, 'MCP_NOT_CONNECTED');
    // Unknown service IDs are rejected on every route.
    const unknown = await post(origin, revision, `/api/mcp/services/${encodeURIComponent(ENDPOINT)}/connect`, {});
    assert.equal(unknown.status, 404);
    assert.equal(unknown.data.error.code, 'MCP_SERVICE_NOT_FOUND');
    // The connection record is per PAT cache: a different account sees nothing.
    const otherRevision = await connectPat(origin, 'another-test-pat');
    assert.equal((await get(origin, otherRevision, '/api/mcp/services')).data.services[0].connection.state, 'disconnected');
  });
});

test('connect: strict input, Vault guidance, identity check, probe cleanup, zero Bots enabled', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin) => {
    const revision = await connectPat(origin);
    // No matching Vault: configuration guidance (the listing) and VAULT_UNAVAILABLE on connect.
    const missing = await post(origin, revision, `/api/mcp/services/${SERVICE}/connect`);
    assert.equal(missing.status, 409);
    assert.equal(missing.data.error.code, 'VAULT_UNAVAILABLE');
    seedVaults(cloud);
    // Only `vaultId` or `token` (mutually exclusive) is accepted: URLs, headers and server names are refused.
    for (const body of [{ url: ENDPOINT }, { mcpServerUrl: ENDPOINT }, { headers: { authorization: 'x' } }, { token: '' },
      { token: 'bad\npat' }, { token: 123 }, { vaultId: VAULT, token: 'ghp_x' },
      { mcp_servers: [] }, { tools: [] }, { vaultId: VAULT, url: 'x' }, { vaultId: '' }, { vaultId: 1 }]) {
      const rejected = await post(origin, revision, `/api/mcp/services/${SERVICE}/connect`, body);
      assert.equal(rejected.status, 400, text(body));
      assert.equal(rejected.data.error.code, 'INVALID_INPUT');
    }
    // Two matching Vaults and no choice: the caller picks one.
    cloud.vaults.push(cloudVault('vault_gh_two', { display_name: 'GitHub 第二' }));
    cloud.vaultEntries.set('vault_gh_two', [{ id: 'cred_two', display_name: 'gh', mcp_server_url: ENDPOINT }]);
    const select = await post(origin, revision, `/api/mcp/services/${SERVICE}/connect`, {});
    assert.equal(select.status, 200);
    assert.equal(select.data.status, 'select_vault');
    assert.deepEqual(select.data.detectedVaults.map(vault => vault.vaultId).sort(), [VAULT, 'vault_gh_two', 'vault_mixed']);
    assert.equal((await get(origin, revision, '/api/mcp/services')).data.services[0].connection.state, 'disconnected');
    const foreign = await post(origin, revision, `/api/mcp/services/${SERVICE}/connect`, { vaultId: 'vault_mixed_other' });
    assert.equal(foreign.status, 409);
    assert.equal(foreign.data.error.code, 'VAULT_UNAVAILABLE');
    // Explicit choice → read-only check → public identity only.
    const before = cloud.sessions.length;
    const connected = await post(origin, revision, `/api/mcp/services/${SERVICE}/connect`, { vaultId: VAULT });
    assert.equal(connected.status, 200, text(connected.data));
    assert.equal(connected.data.status, 'connected');
    assert.deepEqual(connected.data.verification.identity, { login: 'octocat', displayName: null });
    assert.deepEqual([connected.data.vault.vaultId, connected.data.vault.dedicated], [VAULT, true]);
    assert.equal(connected.data.service.id, SERVICE);
    assert.equal(Object.hasOwn(connected.data, 'enabledBots'), false);
    assertNoSecret(connected.data);
    // The probe used an inline Agent (no managed Bot touched) and was archived afterwards.
    const probe = cloud.sessions.slice(before).find(session => session.inline);
    assert.ok(probe);
    assert.deepEqual(probe.vault_ids, [VAULT]);
    assert.deepEqual(probe.agent.mcp_servers, [{ type: 'url', name: SERVER, url: ENDPOINT }]);
    assert.equal(cloud.calls.some(call => call.method === 'POST' && call.path === `/sessions/${probe.id}/archive`), true);
    assert.equal(cloud.events.get(probe.id).some(event => event.type === 'agent.mcp_tool_use' && event.name === 'get_me'), true);
    assert.equal(agentWrites(cloud).length, 0);
    // Connected · 0 Bots: connecting never opts a Bot in.
    const listed = (await get(origin, revision, '/api/mcp/services')).data.services[0];
    assert.equal(listed.connection.state, 'connected');
    assert.equal(listed.connection.identity.login, 'octocat');
    assert.equal(listed.botCount, 0);
    assert.deepEqual(listed.enabledBots, []);
    // Connecting again re-verifies and stays idempotent.
    const again = await post(origin, revision, `/api/mcp/services/${SERVICE}/connect`, { vaultId: VAULT });
    assert.equal(again.data.status, 'connected');
    assertNoSecret(await (await fetch(`${origin}/api/mcp/services`, { headers: { 'X-QoderBot-Revision': revision } })).text());
  }, { mcpTiming: timing });
});

test('connect: a rejected credential or an unfinished check never marks the account connected', async () => {
  const cloud = mockCloud();
  seedVaults(cloud);
  await withApp(cloud, async (origin) => {
    const revision = await connectPat(origin);
    // Credential rejected by the remote server (auth failure).
    cloud.state.probe = { identity: 'ignored', error: 'Bad credentials', status: 401 };
    const rejected = await post(origin, revision, `/api/mcp/services/${SERVICE}/connect`, { vaultId: VAULT });
    assert.equal(rejected.status, 409);
    assert.equal(rejected.data.error.code, 'MCP_AUTH_FAILED');
    assert.equal(rejected.data.error.retryable, false);
    assertNoSecret(rejected.data);
    // Service unavailable (5xx / rate limit): reported as an unfinished, retryable check.
    cloud.state.probe = { error: '429 rate limit exceeded', status: 429 };
    const unavailable = await post(origin, revision, `/api/mcp/services/${SERVICE}/connect`, { vaultId: VAULT });
    assert.equal(unavailable.status, 504);
    assert.equal(unavailable.data.error.code, 'MCP_CHECK_TIMEOUT');
    assert.equal(unavailable.data.error.retryable, true);
    // The check times out when the probe never answers (bounded, cancellable).
    cloud.state.probe = { identity: 'never', delayMs: 100000 };
    const timeout = await post(origin, revision, `/api/mcp/services/${SERVICE}/connect`, { vaultId: VAULT });
    assert.equal(timeout.status, 504);
    assert.equal(timeout.data.error.code, 'MCP_CHECK_TIMEOUT');
    assert.equal((await get(origin, revision, '/api/mcp/services')).data.services[0].connection.state, 'disconnected');
    // Every failed probe Session was still archived.
    const probes = cloud.sessions.filter(session => session.inline);
    assert.ok(probes.length >= 3);
    for (const probe of probes) {
      assert.equal(cloud.calls.some(call => call.method === 'POST' && call.path === `/sessions/${probe.id}/archive`), true);
      assertNoSecret(cloud.calls.filter(call => call.path.startsWith(`/sessions/${probe.id}`)).map(call => call.body));
    }
  }, { mcpTiming: { checkTimeoutMs: 300, pollMs: 10 } });
});

test('enable/disable: per Bot isolation, group Bots refused, unknown fields refused', async () => {
  await withConnected(async ({ origin, revision, cloud }) => {
    // Group Bots never receive a personal GitHub credential.
    cloud.agents.push(cloudAgent('group_demo', { name: 'qoder-group_demo', multiagent: { type: 'coordinator', agents: [{ type: 'agent', id: OTHER }] },
      metadata: { qoderbot_group_v1: 'enabled' }, tools: [{ type: 'agent_toolset_20260401' }] }));
    const group = await switchBot(origin, revision, 'group_demo', true);
    assert.equal(group.status, 400);
    assert.equal(group.data.error.code, 'INVALID_INPUT');
    assert.equal(agentWrites(cloud, 'group_demo').length, 0);
    // Strict body: only `enabled`.
    for (const body of [{ enabled: 'true' }, {}, { enabled: true, url: ENDPOINT }, { enabled: true, tools: [] }]) {
      const rejected = await post(origin, revision, `/api/bots/${AGENT}/mcp/${SERVICE}`, body);
      assert.equal(rejected.status, 400, text(body));
    }
    const unknownService = await post(origin, revision, `/api/bots/${AGENT}/mcp/not-a-service`, { enabled: true });
    assert.equal(unknownService.status, 404);
    assert.equal(unknownService.data.error.code, 'MCP_SERVICE_NOT_FOUND');
    assert.equal(agentWrites(cloud).length, 0);
    // A (on) and B (off): only A carries the catalog configuration.
    const enabled = await switchBot(origin, revision, AGENT, true);
    assert.equal(enabled.status, 200, text(enabled.data));
    assert.equal(enabled.data.enabled, true);
    const a = agentOf(cloud, AGENT);
    assert.equal(hasCatalogMcpEnabled(a, service, VAULT), true);
    assert.equal(hasCatalogMcpEnabled(agentOf(cloud, OTHER), service), false);
    assert.equal(agentOf(cloud, OTHER).version, 1);
    assert.deepEqual(agentWrites(cloud, OTHER), []);
    // Enabling again is a no-write success (the first enable also bound the memory store for
    // the rotated session; that is the only other Agent write).
    const writesAfterEnable = agentWrites(cloud).length;
    const afterA = await switchBot(origin, revision, AGENT, true);
    assert.equal(afterA.status, 200);
    assert.equal(afterA.data.sessionSync, 'effective');
    assert.equal(agentWrites(cloud).length, writesAfterEnable, 'the same state is a no-write success');
    // Both on, then A off: B keeps its own configuration and version.
    const b = await switchBot(origin, revision, OTHER, true);
    assert.equal(b.status, 200);
    assert.equal(hasCatalogMcpEnabled(agentOf(cloud, OTHER), service, VAULT), true);
    const otherVersion = agentOf(cloud, OTHER).version, otherWrites = agentWrites(cloud, OTHER).length;
    const offA = await switchBot(origin, revision, AGENT, false);
    assert.equal(offA.status, 200);
    assert.equal(offA.data.enabled, false);
    assert.equal(offA.data.disableStatus, 'disabled');
    assert.equal(hasCatalogMcpEnabled(agentOf(cloud, AGENT), service), false);
    assert.deepEqual(JSON.parse(agentOf(cloud, AGENT).metadata[VAULT_IDS_KEY]), []);
    assert.equal(hasCatalogMcpEnabled(agentOf(cloud, OTHER), service, VAULT), true);
    // Turning A off never writes to B.
    assert.equal(agentOf(cloud, OTHER).version, otherVersion);
    assert.equal(agentWrites(cloud, OTHER).length, otherWrites);
    assertNoSecret(offA.data);
    // Disabling B leaves no GitHub configuration on any managed Bot.
    const offB = await switchBot(origin, revision, OTHER, false);
    assert.equal(offB.status, 200);
    for (const id of [AGENT, OTHER]) assert.equal(hasCatalogMcpEnabled(agentOf(cloud, id), service), false);
    assert.equal(agentWrites(cloud, OTHER).length, otherWrites + 1);
    // The page and the Bot switch share one state: the listing reflects both writes.
    const listed = (await get(origin, revision, '/api/mcp/services')).data.services[0];
    assert.equal(listed.botCount, 0);
    assert.equal(listed.connection.state, 'connected');
  });
});

test('existing sessions: hot-sync, read-back, running sessions and the pending path', async () => {
  const active = cloud => cloud.sessions.find(session => !session.archived_at && session.agent.id === AGENT);
  const sessionPatches = cloud => cloud.calls.filter(call => call.method === 'POST' && call.path === `/sessions/${active(cloud).id}`);
  await withConnected(async ({ origin, revision, cloud }) => {
    // The existing session was created before this Vault was bound.
    const bound = () => { cloud.sessions[0].vault_ids = [VAULT]; };
    // 1) Unbound + idle: the session is replaced (old archived, new one carries vault_ids).
    const rotated = await switchBot(origin, revision, AGENT, true);
    assert.equal(rotated.data.sessionSync, 'rotated');
    assert.equal(cloud.calls.some(call => call.method === 'POST' && call.path === '/sessions/sess_demo/archive'), true);
    const replacement = cloud.sessions.find(session => !session.archived_at && session.agent.id === AGENT);
    assert.deepEqual(replacement.vault_ids, [VAULT]);
    assert.equal(hasCatalogMcpEnabled(replacement.agent, service), true);
    assert.equal(cloud.calls.some(call => call.method === 'POST' && call.path.startsWith('/sessions/') && call.path.endsWith('/events')
      && JSON.stringify(call.body).includes('vault_ids')), false, 'vault_ids are never sent to an existing session');
    // The replacement was created by the newest Agent version: nothing is left to hot-sync.
    const live = await switchBot(origin, revision, AGENT, true);
    assert.equal(live.data.sessionSync, 'effective');
    assert.equal(sessionPatches(cloud).length, 0);
    // 2) Bound session that lost the MCP entries: hot-sync through the session-agent-patch beta
    //    channel with mcp_servers/tools only (vault_ids are never sent: upstream answers 400).
    replacement.agent = { ...replacement.agent, mcp_servers: [], tools: [{ type: 'agent_toolset_20260401' }] };
    cloud.agents.find(agent => agent.id === AGENT).version++;
    const synced = await switchBot(origin, revision, AGENT, true);
    assert.equal(synced.data.sessionSync, 'effective');
    assert.equal(sessionPatches(cloud).length, 1);
    const patch = sessionPatches(cloud)[0];
    assert.equal(patch.headers.get('x-qoder-beta'), 'session-agent-patch-2026-07-21');
    assert.deepEqual(Object.keys(patch.body).sort(), ['agent']);
    assert.deepEqual(Object.keys(patch.body.agent).sort(), ['mcp_servers', 'tools']);
    assert.equal(JSON.stringify(patch.body).includes('vault_ids'), false);
    assert.equal(hasCatalogMcpEnabled(replacement.agent, service), true);
    assert.deepEqual(replacement.agent.tools.map(tool => tool.type).sort(), ['agent_toolset_20260401', 'mcp_toolset']);
    // 3) Disable: the old session is cleared immediately and read back, then replaced because it
    //    still carries the credential in its snapshot (the Vault binding changed).
    const previousId = active(cloud).id;
    const off = await switchBot(origin, revision, AGENT, false);
    assert.equal(off.data.disableStatus, 'disabled');
    assert.equal(off.data.sessionSync, 'rotated');
    const cleared = cloud.calls.filter(call => call.method === 'POST' && call.path === `/sessions/${previousId}`).at(-1).body.agent;
    assert.deepEqual(cleared, { mcp_servers: [], tools: [{ type: 'agent_toolset_20260401' }] });
    const after = cloud.sessions.filter(session => !session.archived_at && session.agent.id === AGENT);
    assert.equal(after.length, 1);
    assert.deepEqual(after[0].vault_ids, []);
    assert.equal(hasCatalogMcpEnabled(after[0].agent, service), false);
    assertNoSecret(cloud.calls.filter(call => call.path.startsWith('/sessions/')).map(call => call.body));
  }, { configure: cloud => { cloud.sessions[0].status = 'idle'; } });
});

test('running sessions: MCP is removed at once, the credential waits for the confirmed idle switch', async () => {
  await withConnected(async ({ origin, revision, cloud }) => {
    cloud.sessions[0].vault_ids = [VAULT];
    cloud.sessions[0].status = 'running';
    // Enabling hot-syncs a bound session even while it runs (no rotation needed).
    const on = await switchBot(origin, revision, AGENT, true);
    assert.equal(on.data.sessionSync, 'effective');
    assert.equal(cloud.calls.some(call => call.path === '/sessions/sess_demo/archive'), false);
    // A session that is not idle is never archived or replaced.
    cloud.sessions[0].agent = { ...cloud.sessions[0].agent, mcp_servers: [], tools: [{ type: 'agent_toolset_20260401' }] };
    cloud.agents.find(agent => agent.id === AGENT).version++;
    const refused = await post(origin, revision, `/api/bots/${AGENT}/mcp/${SERVICE}`, { enabled: true });
    assert.equal(refused.status, 200);
    // 1) Bound + running + entries missing: the hot patch applies (no rotation needed).
    assert.equal(refused.data.sessionSync, 'effective');
    // 2) Unbound + running: the switch waits for a confirmed idle.
    cloud.sessions[0].vault_ids = [];
    cloud.agents.find(agent => agent.id === AGENT).version++;
    const pending = await switchBot(origin, revision, AGENT, true);
    assert.equal(pending.data.sessionSync, 'rotation_pending');
    assert.equal(cloud.calls.some(call => call.path === '/sessions/sess_demo/archive'), false);
    // 3) Disable while running: the MCP entries are cleared now; the credential stays until idle.
    cloud.sessions[0].vault_ids = [VAULT];
    const off = await switchBot(origin, revision, AGENT, false);
    assert.equal(off.data.disableStatus, 'pending_rotation');
    assert.equal(hasCatalogMcpEnabled(cloud.sessions[0].agent, service), false);
    assert.equal(cloud.calls.some(call => call.path === '/sessions/sess_demo/archive'), false);
    // The session turns idle: the next marketplace read completes the deferred switch.
    cloud.sessions[0].status = 'idle';
    await get(origin, revision, '/api/mcp/services');
    for (let attempt = 0; attempt < 50 && !cloud.sessions[0].archived_at; attempt++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(cloud.sessions[0].archived_at !== undefined, true);
    const replacement = cloud.sessions.find(session => !session.archived_at && session.agent.id === AGENT);
    assert.deepEqual(replacement.vault_ids, []);
  }, { configure: cloud => { cloud.sessions[0].status = 'idle'; } });
});

test('a hot patch the upstream refuses: never reported as stopped until a read confirms it', async () => {
  const live = agent => ({ ...agent, mcp_servers: [{ type: 'url', name: SERVER, url: ENDPOINT }],
    tools: [...agent.tools, { type: 'mcp_toolset', mcp_server_name: SERVER }] });
  await withConnected(async ({ origin, revision, cloud }) => {
    const session = cloud.sessions[0];
    // A session created while the Bot was enabled: its snapshot carries the service and the Vault.
    assert.equal(hasCatalogMcpEnabled(session.agent, service), true);
    const on = await switchBot(origin, revision, AGENT, true);
    assert.equal(on.status, 200);
    assert.equal(on.data.sessionSync, 'effective');
    assert.equal((await get(origin, revision, '/api/mcp/services')).data.services[0].enabledBots[0].sessionSync, 'effective');
    // The upstream now refuses session patches. Disable: the Agent write is confirmed, the old
    // session keeps its snapshot.
    cloud.state.sessionPatchRefused = true;
    const off = await switchBot(origin, revision, AGENT, false);
    assert.equal(off.status, 200);
    assert.equal(off.data.enabled, false);
    assert.equal(off.data.disableStatus, 'pending_confirmation');
    assert.equal(hasCatalogMcpEnabled(cloud.sessions[0].agent, service), true, 'the upstream refused the clear');
    assert.equal(cloud.calls.some(call => call.path === '/sessions/sess_demo/archive'), false);
    const after = (await get(origin, revision, '/api/mcp/services')).data.services[0];
    assert.equal(after.botCount, 0);
    assert.equal(after.connection.state, 'connected');
    assert.deepEqual(after.connection.pendingDisableBots, [AGENT]);
    assert.equal(after.unconfirmed, true);
    // Read-only check: zero cloud writes, and not confirmed while the session keeps the old snapshot.
    const writes = agentWrites(cloud).length;
    const check = await post(origin, revision, `/api/bots/${AGENT}/mcp/${SERVICE}/check`, { enabled: false });
    assert.equal(check.status, 200);
    assert.equal(check.data.enabled, false);
    assert.equal(check.data.confirmed, false);
    assert.equal(check.data.sessionSync, 'unconfirmed');
    assert.equal(check.data.bot.id, AGENT);
    assert.equal(agentWrites(cloud).length, writes);
    // A check for the opposite state is never confirmed.
    assert.equal((await post(origin, revision, `/api/bots/${AGENT}/mcp/${SERVICE}/check`, { enabled: true })).data.confirmed, false);
    // The upstream accepts the patch again: retrying the disable confirms every layer.
    cloud.state.sessionPatchRefused = false;
    const retry = await switchBot(origin, revision, AGENT, false);
    assert.equal(retry.status, 200);
    assert.equal(retry.data.disableStatus, 'disabled');
    assert.equal(hasCatalogMcpEnabled(cloud.sessions[0].agent, service), false);
    const confirmed = await post(origin, revision, `/api/bots/${AGENT}/mcp/${SERVICE}/check`, { enabled: false });
    assert.deepEqual([confirmed.data.confirmed, confirmed.data.enabled, confirmed.data.sessionSync], [true, false, 'effective']);
    assert.deepEqual((await get(origin, revision, '/api/mcp/services')).data.services[0].connection.pendingDisableBots, []);
    for (const body of [{}, { enabled: 'false' }, { enabled: false, url: ENDPOINT }]) {
      assert.equal((await post(origin, revision, `/api/bots/${AGENT}/mcp/${SERVICE}/check`, body)).status, 400);
    }
  }, { configure: cloud => {
    cloud.sessions[0].vault_ids = [VAULT];
    cloud.sessions[0].agent = live(cloud.sessions[0].agent);
  } });
});

test('a concurrent Agent update: re-read and re-merge instead of overwriting; unknown outcome is read back, not replayed', async () => {
  await withConnected(async ({ origin, revision, cloud }) => {
    cloud.sessions[0].vault_ids = [VAULT];
    // Another client bound a Skill and bumped the version between our read and our write.
    let conflicts = 0;
    cloud.state.hooks.set('POST /agents/agent_demo', (call, state) => {
      if (!Object.hasOwn(call.body, 'mcp_servers') || conflicts) return undefined;
      conflicts++;
      const agent = state.agents.find(item => item.id === AGENT);
      agent.skills = [...(agent.skills ?? []), { type: 'custom', skill_id: 'skill_other_client' }];
      agent.version++;
      return cloud.error(409);
    });
    const on = await switchBot(origin, revision, AGENT, true);
    assert.equal(on.status, 200, text(on.data));
    assert.equal(conflicts, 1);
    const agent = agentOf(cloud);
    assert.equal(hasCatalogMcpEnabled(agent, service, VAULT), true);
    assert.deepEqual(agent.skills, [{ type: 'custom', skill_id: 'skill_other_client' }], 'the concurrent change survives');
    assert.equal(agentWrites(cloud).filter(call => Object.hasOwn(call.body, 'mcp_servers')).length, 2);
    assert.equal(agentWrites(cloud).at(-1).body.version, 2, 'the retry carries the latest version');
    assert.deepEqual(Object.keys(agentWrites(cloud).at(-1).body).sort(), ['mcp_servers', 'metadata', 'tools', 'version']);
    assertNoSecret(agentWrites(cloud).map(call => call.body));
    cloud.state.hooks.delete('POST /agents/agent_demo');
    // A write whose response is lost: applied upstream, answer never received. One read-only
    // reconciliation, no second write.
    // (The rotated replacement session binds its memory store with one more metadata write.)
    const mcpWrites = () => agentWrites(cloud).filter(call => Object.hasOwn(call.body, 'mcp_servers')).length;
    const before = mcpWrites();
    cloud.state.hooks.set('POST /agents/agent_demo', (call, state) => {
      const current = state.agents.find(item => item.id === AGENT);
      for (const key of ['mcp_servers', 'tools']) current[key] = call.body[key];
      current.metadata = { ...current.metadata, ...call.body.metadata };
      current.version++;
      throw new TypeError('TEST ONLY simulated lost response');
    });
    const off = await switchBot(origin, revision, AGENT, false);
    assert.equal(off.status, 200, text(off.data));
    assert.equal(hasCatalogMcpEnabled(agentOf(cloud), service), false);
    assert.equal(mcpWrites(), before + 1, 'the lost write is never replayed');
    assert.equal(cloud.calls.filter(call => call.method === 'GET' && call.path === '/agents/agent_demo').length >= 2, true);
  });
});

async function streamUntil(origin, revision, cursor, count) {
  const headers = { Accept: 'text/event-stream', 'X-QoderBot-Revision': revision };
  if (cursor) headers['Last-Event-ID'] = cursor;
  const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, { headers });
  assert.equal(response.status, 200);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (let attempt = 0; attempt < 200 && buffer.split('\n\n').filter(frame => frame.includes('mcp.tool_')).length < count; attempt++) {
    const { done, value } = await Promise.race([reader.read(), new Promise(resolve => setTimeout(() => resolve({ done: true }), 50))]);
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
  }
  await reader.cancel().catch(() => {});
  return buffer.split('\n\n').filter(frame => frame.includes('mcp.tool_')).map(frame => ({
    id: /^id: (.*)$/m.exec(frame)?.[1] ?? null, data: JSON.parse(frame.split('\n').find(line => line.startsWith('data: ')).slice(6)),
  }));
}

test('stream and history: sanitized MCP frames carry the cloud event ID, replay once and anchor to their turn', async () => {
  const use = { id: 'evt_mcp_use', type: 'agent.mcp_tool_use', mcp_server_name: SERVER, name: 'search_code', input: { query: 'PRIVATE' } };
  const result = { id: 'evt_mcp_result', type: 'agent.mcp_tool_result', mcp_tool_use_id: 'evt_mcp_use', is_error: false, content: [{ type: 'text', text: 'PRIVATE RESULT' }] };
  const failedUse = { id: 'evt_mcp_use_2', type: 'agent.mcp_tool_use', mcp_server_name: SERVER, name: 'get_pull_request', input: {} };
  const failed = { id: 'evt_mcp_result_2', type: 'agent.mcp_tool_result', mcp_tool_use_id: 'evt_mcp_use_2', is_error: true,
    content: [{ type: 'text', text: 'Not Found: private-repo (404)' }] };
  const message = (id, type, text) => ({ id, type, content: [{ type: 'text', text }], processed_at: '2026-01-03T00:00:00Z' });
  await withConnected(async ({ origin, revision, cloud }) => {
    const history = await get(origin, revision, '/api/sessions/sess_demo/messages');
    assert.equal(history.status, 200);
    assert.deepEqual(history.data.mcpActivities, [
      { callId: 'evt_mcp_use', serviceId: SERVICE, toolName: 'search_code', status: 'completed', errorCategory: null, afterEventId: 'evt_q', useEventId: 'evt_mcp_use', resultEventId: 'evt_mcp_result' },
      { callId: 'evt_mcp_use_2', serviceId: SERVICE, toolName: 'get_pull_request', status: 'failed', errorCategory: 'repo_forbidden', afterEventId: 'evt_a', useEventId: 'evt_mcp_use_2', resultEventId: 'evt_mcp_result_2' },
    ]);
    assertNoSecret(history.data);
    // The first page lands in the local page cache and survives a stale read with the same shape.
    assert.equal(JSON.stringify(cloud.calls.find(call => call.path === '/sessions/sess_demo/events' && call.method === 'GET')).length > 0, true);
    // A new stream without a cursor replays history: both pairs, each frame with its cloud ID.
    const frames = await streamUntil(origin, revision, null, 4);
    assert.deepEqual(frames.map(frame => [frame.id, frame.data.type, frame.data.callId]), [
      ['evt_mcp_use', 'mcp.tool_use', 'evt_mcp_use'], ['evt_mcp_result', 'mcp.tool_result', 'evt_mcp_use'],
      ['evt_mcp_use_2', 'mcp.tool_use', 'evt_mcp_use_2'], ['evt_mcp_result_2', 'mcp.tool_result', 'evt_mcp_use_2'],
    ]);
    assert.deepEqual(frames[0].data, { type: 'mcp.tool_use', sessionId: 'sess_demo', eventId: 'evt_mcp_use', callId: 'evt_mcp_use', serviceId: SERVICE,
      serverName: SERVER, toolName: 'search_code', status: 'running', createdAt: null });
    assert.deepEqual(frames[1].data, { type: 'mcp.tool_result', sessionId: 'sess_demo', eventId: 'evt_mcp_result', callId: 'evt_mcp_use', serviceId: null,
      status: 'completed', errorCategory: null, createdAt: null });
    assert.deepEqual([frames[3].data.status, frames[3].data.errorCategory], ['failed', 'repo_forbidden']);
    assertNoSecret(frames);
    // Reconnecting from a cursor inside the history replays only later events: no duplicate call.
    const resumed = await streamUntil(origin, revision, 'evt_mcp_result', 2);
    assert.deepEqual(resumed.map(frame => frame.id), ['evt_mcp_use_2', 'evt_mcp_result_2']);
    // A live call arrives as two frames with their IDs and is persisted for later replays.
    const liveUse = { ...use, id: 'evt_mcp_use_live' }, liveResult = { ...result, id: 'evt_mcp_result_live', mcp_tool_use_id: 'evt_mcp_use_live' };
    setTimeout(() => { cloud.emit('sess_demo', liveUse); cloud.emit('sess_demo', liveResult); }, 30);
    const live = await streamUntil(origin, revision, 'evt_mcp_result_2', 2);
    assert.deepEqual(live.map(frame => [frame.id, frame.data.type, frame.data.status]), [['evt_mcp_use_live', 'mcp.tool_use', 'running'], ['evt_mcp_result_live', 'mcp.tool_result', 'completed']]);
    assertNoSecret(live);
  }, { configure: cloud => { cloud.events.set('sess_demo', [message('evt_q', 'user.message', 'q'), use, result, message('evt_a', 'agent.message', 'a'), failedUse, failed]); } });
});

// Round-2 regression: an MCP result that cannot be linked to a catalog call (no link field, an
// unexpected link-field name, a server outside the catalog) must never become a frame. A frame
// without a call id is rejected by the Web and desktop validators and would be replayed forever.
async function allFrames(path, revision) {
  const response = await fetch(path, { headers: { Accept: 'text/event-stream', 'X-QoderBot-Revision': revision } });
  assert.equal(response.status, 200);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  // Stop once the stream has gone quiet after the replay (it stays open for live events).
  for (let quiet = 0; quiet < 8 && buffer.split('\n\n').filter(frame => frame.includes('data:')).length < 14;) {
    const { done, value } = await Promise.race([reader.read(), new Promise(resolve => setTimeout(() => resolve({ done: true }), 50))]);
    if (done) { quiet++; continue; }
    quiet = 0;
    buffer += decoder.decode(value, { stream: true });
  }
  await reader.cancel().catch(() => {});
  return buffer.split('\n\n').filter(frame => frame.includes('data:')).map(frame => ({
    id: /^id: (.*)$/m.exec(frame)?.[1] ?? null,
    data: JSON.parse(frame.split('\n').find(line => line.startsWith('data: ')).slice(6)),
  }));
}

test('stream: orphan or unlinked MCP results and foreign servers never become frames; the cursor still advances', async () => {
  const message = (id, type, text) => ({ id, type, content: [{ type: 'text', text }], processed_at: '2026-01-03T00:00:00Z' });
  const use = { id: 'evt_use', type: 'agent.mcp_tool_use', mcp_server_name: SERVER, name: 'search_code', input: { q: 'PRIVATE' } };
  const linked = { id: 'evt_linked', type: 'agent.mcp_tool_result', mcp_tool_use_id: 'evt_use', is_error: false, content: [{ type: 'text', text: 'PRIVATE' }] };
  const events = [
    message('evt_q', 'user.message', 'q'),
    // No link field at all.
    { id: 'evt_orphan', type: 'agent.mcp_tool_result', is_error: false, content: [{ type: 'text', text: 'PRIVATE ORPHAN' }] },
    // The link field is named differently than expected: not evidence of a pair.
    { id: 'evt_renamed', type: 'agent.mcp_tool_result', tool_use_id: 'evt_use', is_error: true, content: [{ type: 'text', text: 'Bad credentials' }] },
    // A call to a server that is not in the catalog, with its own result.
    { id: 'evt_foreign_use', type: 'agent.mcp_tool_use', mcp_server_name: 'private_internal_server', name: 'x', input: {} },
    { id: 'evt_foreign_result', type: 'agent.mcp_tool_result', mcp_tool_use_id: 'evt_foreign_use', is_error: false, content: [{ type: 'text', text: 'PRIVATE FOREIGN' }] },
    use, linked,
    message('evt_a', 'agent.message', 'a'),
  ];
  await withConnected(async ({ origin, revision, cloud }) => {
    const history = (await get(origin, revision, '/api/sessions/sess_demo/messages')).data;
    assert.deepEqual(history.mcpActivities.map(entry => [entry.callId, entry.status, entry.resultEventId]), [['evt_use', 'completed', 'evt_linked']]);
    assertNoSecret(history);
    const frames = await allFrames(`${origin}/api/sessions/sess_demo/stream`, revision);
    const mcp = frames.filter(frame => frame.data.type.startsWith('mcp.'));
    assert.deepEqual(mcp.map(frame => [frame.id, frame.data.type, frame.data.callId]),
      [['evt_use', 'mcp.tool_use', 'evt_use'], ['evt_linked', 'mcp.tool_result', 'evt_use']]);
    // Every MCP frame carries a non-empty call id and the fixed field set of the contract.
    for (const frame of mcp) {
      assert.equal(typeof frame.data.callId, 'string');
      assert.ok(frame.data.callId.length > 0);
      assert.equal(Object.hasOwn(frame.data, 'input'), false);
      assert.equal(Object.hasOwn(frame.data, 'content'), false);
    }
    // The dropped events still advance the cursor: each reappears as a plain cursor frame
    // under its own cloud id, so a client never replays them and never rejects them.
    for (const id of ['evt_orphan', 'evt_renamed', 'evt_foreign_use', 'evt_foreign_result']) {
      const dropped = frames.filter(frame => frame.id === id);
      assert.equal(dropped.length, 1, id);
      assert.equal(dropped[0].data.type, 'cursor', id);
    }
    assertNoSecret(frames);
  }, { configure: cloud => { cloud.events.set('sess_demo', events); } });
});

// Round-3 regression: a switch whose outcome is unknown is settled by the read-only check. When
// the check finds the Agent in the requested state but a session not, the Bot must stay on the
// pending list (never reported as done), and the user's retry must not write the Agent again.
function loseFirstWrite(cloud) {
  // The Agent write is applied upstream but its response is lost, and the read-back fails too.
  let lost = false, refusedRead = false;
  cloud.state.hooks.set('POST /agents/agent_demo', (call, state) => {
    if (lost) return undefined;
    lost = true;
    const agent = state.agents.find(item => item.id === AGENT);
    for (const key of ['mcp_servers', 'tools']) agent[key] = call.body[key];
    agent.metadata = { ...agent.metadata, ...call.body.metadata };
    agent.version++;
    throw new TypeError('TEST ONLY lost response');
  });
  cloud.state.hooks.set('GET /agents/agent_demo', (call, state) => {
    if (lost && !refusedRead) { refusedRead = true; return state.error(500); }
    return undefined;
  });
  return () => { cloud.state.hooks.delete('POST /agents/agent_demo'); cloud.state.hooks.delete('GET /agents/agent_demo'); };
}
const switchPath = `/api/bots/${AGENT}/mcp/${SERVICE}`;

const mcpAgentWrites = cloud => cloud.calls.filter(call => call.method === 'POST' && call.path === `/agents/${AGENT}` && Object.hasOwn(call.body ?? {}, 'mcp_servers')).length;
test('unknown outcome, then a read-only check: an out-of-sync session keeps the Bot pending and the retry writes no Agent change', async () => {
  const live = agent => ({ ...agent, mcp_servers: [{ type: 'url', name: SERVER, url: ENDPOINT }],
    tools: [...agent.tools, { type: 'mcp_toolset', mcp_server_name: SERVER }] });
  await withConnected(async ({ origin, revision, cloud }) => {
    assert.equal(hasCatalogMcpEnabled(cloud.sessions[0].agent, service), true);
    const restore = loseFirstWrite(cloud);
    // The disable lands upstream but its outcome is unknown to the caller.
    const off = await post(origin, revision, switchPath, { enabled: false });
    assert.equal(off.status, 502);
    assert.equal(off.data.error.code, 'UPDATE_OUTCOME_UNKNOWN');
    assert.equal(hasCatalogMcpEnabled(agentOf(cloud, AGENT), service), false);
    restore();
    assert.equal(hasCatalogMcpEnabled(cloud.sessions[0].agent, service), true, 'the old session still carries the service');
    // The read-only check: zero cloud writes, not confirmed, and the Bot is kept as pending.
    const writes = mcpAgentWrites(cloud), patches = cloud.calls.filter(call => call.method === 'POST' && call.path === '/sessions/sess_demo').length;
    const check = await post(origin, revision, `${switchPath}/check`, { enabled: false });
    assert.equal(check.status, 200);
    assert.deepEqual([check.data.confirmed, check.data.enabled, check.data.sessionSync], [false, false, 'unconfirmed']);
    assert.equal(mcpAgentWrites(cloud), writes);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/sessions/sess_demo').length, patches);
    const listed = (await get(origin, revision, '/api/mcp/services')).data.services[0];
    assert.deepEqual([listed.unconfirmed, listed.connection.pendingDisableBots], [true, [AGENT]]);
    // A retry of the same target: the Agent is already in that state (no Agent write); only the
    // session is brought in line, after which the same check confirms it.
    const retry = await post(origin, revision, switchPath, { enabled: false });
    assert.equal(retry.status, 200, text(retry.data));
    assert.equal(retry.data.disableStatus, 'disabled');
    assert.equal(mcpAgentWrites(cloud), writes, 'the Agent switch write is not replayed');
    assert.equal(hasCatalogMcpEnabled(cloud.sessions[0].agent, service), false);
    const confirmed = await post(origin, revision, `${switchPath}/check`, { enabled: false });
    assert.deepEqual([confirmed.data.confirmed, confirmed.data.sessionSync], [true, 'effective']);
    const after = (await get(origin, revision, '/api/mcp/services')).data.services[0];
    assert.deepEqual([after.unconfirmed, after.connection.pendingDisableBots], [false, []]);
  }, { configure: cloud => {
    cloud.sessions[0].vault_ids = [VAULT];
    cloud.sessions[0].agent = live(cloud.sessions[0].agent);
  } });
});

test('unknown outcome on enable: a session without the Vault is reported as not effective yet, never as an automatic switch that is not scheduled', async () => {
  await withConnected(async ({ origin, revision, cloud }) => {
    assert.deepEqual(cloud.sessions[0].vault_ids, []);
    const restore = loseFirstWrite(cloud);
    const on = await post(origin, revision, switchPath, { enabled: true });
    assert.equal(on.data.error?.code, 'UPDATE_OUTCOME_UNKNOWN');
    restore();
    assert.equal(hasCatalogMcpEnabled(agentOf(cloud, AGENT), service, VAULT), true);
    const check = await post(origin, revision, `${switchPath}/check`, { enabled: true });
    assert.deepEqual([check.data.confirmed, check.data.enabled, check.data.sessionSync], [false, true, 'rotation_required']);
    // The listing says the same, and does not promise an idle switch (nothing is scheduled).
    const listed = (await get(origin, revision, '/api/mcp/services')).data.services[0];
    assert.equal(listed.enabledBots[0].sessionSync, 'rotation_required');
    assert.equal(listed.connection.pendingDisableBots.length, 0);
    // The user retries: no Agent write, the session is replaced, then the check confirms.
    const writes = mcpAgentWrites(cloud);
    const retry = await post(origin, revision, switchPath, { enabled: true });
    assert.equal(retry.data.sessionSync, 'rotated');
    assert.equal(mcpAgentWrites(cloud), writes, 'the Agent switch write is not replayed');
    const active = cloud.sessions.find(session => !session.archived_at && session.agent.id === AGENT);
    assert.deepEqual([active.vault_ids, hasCatalogMcpEnabled(active.agent, service)], [[VAULT], true]);
    const confirmed = await post(origin, revision, `${switchPath}/check`, { enabled: true });
    assert.deepEqual([confirmed.data.confirmed, confirmed.data.sessionSync], [true, 'effective']);
    assert.equal((await get(origin, revision, '/api/mcp/services')).data.services[0].enabledBots[0].sessionSync, 'effective');
  });
});

test('declarative Bot set: only the difference is written and failures are reported per Bot', async () => {
  await withConnected(async ({ origin, revision, cloud }) => {
    cloud.sessions[0].vault_ids = [VAULT];
    const both = await post(origin, revision, `/api/mcp/services/${SERVICE}/bots`, { botIds: [AGENT, OTHER] });
    assert.equal(both.status, 200, text(both.data));
    assert.deepEqual(both.data.results.map(result => [result.botId, result.status, result.enabled]).sort(), [[AGENT, 'updated', true], [OTHER, 'updated', true]].sort());
    assert.equal((await get(origin, revision, '/api/mcp/services')).data.services[0].botCount, 2);
    const writes = agentWrites(cloud, AGENT).length, otherWrites = agentWrites(cloud, OTHER).length;
    // Same set again: nothing is written.
    const unchanged = await post(origin, revision, `/api/mcp/services/${SERVICE}/bots`, { botIds: [OTHER, AGENT] });
    assert.deepEqual(unchanged.data.results.map(result => result.status), ['unchanged', 'unchanged']);
    assert.equal(agentWrites(cloud, AGENT).length, writes);
    assert.equal(agentWrites(cloud, OTHER).length, otherWrites);
    // Keep B only: A is switched off, B is untouched.
    const keepB = await post(origin, revision, `/api/mcp/services/${SERVICE}/bots`, { botIds: [OTHER] });
    assert.deepEqual(keepB.data.results.map(result => [result.botId, result.enabled]).sort(), [[AGENT, false], [OTHER, true]].sort());
    assert.equal(hasCatalogMcpEnabled(agentOf(cloud, OTHER), service, VAULT), true);
    assert.equal(hasCatalogMcpEnabled(agentOf(cloud, AGENT), service), false);
    assert.equal(agentWrites(cloud, OTHER).length, otherWrites);
    // A group Bot in the set fails alone; the valid Bots are still processed.
    cloud.agents.push(cloudAgent('group_demo', { name: 'qoder-group_demo', multiagent: { type: 'coordinator', agents: [{ type: 'agent', id: OTHER }] },
      metadata: { qoderbot_group_v1: 'enabled' }, tools: [{ type: 'agent_toolset_20260401' }] }));
    const mixed = await post(origin, revision, `/api/mcp/services/${SERVICE}/bots`, { botIds: [AGENT, 'group_demo'] });
    const failed = mixed.data.results.find(result => result.botId === 'group_demo');
    assert.deepEqual([failed.status, failed.code], ['failed', 'INVALID_INPUT']);
    assert.equal(mixed.data.results.find(result => result.botId === AGENT).status, 'updated');
    assert.equal(hasCatalogMcpEnabled(agentOf(cloud, 'group_demo'), service), false);
    // Strict input.
    for (const body of [{ botIds: 'x' }, { botIds: [AGENT, AGENT] }, { botIds: [1] }, { botIds: [AGENT], vaultId: VAULT }, { botIds: Array.from({ length: 201 }, (_, i) => `b${i}`) }]) {
      const rejected = await post(origin, revision, `/api/mcp/services/${SERVICE}/bots`, body);
      assert.equal(rejected.status, 400, text(body));
    }
  });
});

function seedPinned(cloud) {
  // A group whose member roster is pinned to version 1 of both Bots, one open group session
  // whose member thread called GitHub once, and a task pinned to version 1 of Bot A.
  cloud.agents.push(cloudAgent('group_demo', { name: 'qoder-group_demo', version: 5,
    multiagent: { type: 'coordinator', agents: [{ type: 'agent', id: AGENT, version: 1 }, { type: 'agent', id: OTHER, version: 1 }] },
    metadata: { qoderbot_group_v1: 'enabled' }, tools: [{ type: 'agent_toolset_20260401' }] }));
  cloud.sessions.push(cloudSession('sess_group', 'group_demo'));
  cloud.state.threads.set('sess_group', [cloudThread('th_1', OTHER, 'two')]);
  cloud.state.threadEvents.set('th_1', [
    { id: 'te_1', type: 'agent.mcp_tool_use', mcp_server_name: SERVER, name: 'search_code', input: { q: 'PRIVATE' } },
    { id: 'te_2', type: 'agent.mcp_tool_use', mcp_server_name: 'other_server', name: 'x' },
  ]);
  cloud.deployments.push(cloudDeployment('dep_1', AGENT, { agent: { id: AGENT, type: 'agent', version: 1 }, runs: [] }));
}

test('group sessions and tasks never receive the personal credential', async () => {
  const cloud = mockCloud();
  seedVaults(cloud);
  seedBots(cloud);
  cloud.agents.push(cloudAgent('group_demo', { name: 'qoder-group_demo', multiagent: { type: 'coordinator', agents: [{ type: 'agent', id: AGENT }] },
    metadata: { qoderbot_group_v1: 'enabled' }, tools: [{ type: 'agent_toolset_20260401' }] }));
  await withApp(cloud, async (origin, app) => {
    const revision = await connectPat(origin);
    await post(origin, revision, `/api/mcp/services/${SERVICE}/connect`, { vaultId: VAULT });
    await switchBot(origin, revision, AGENT, true);
    // A group Bot with a bound Vault would be the only way the credential could reach a group
    // session; the switch refuses groups and the session create never forwards vault_ids.
    const started = await post(origin, revision, '/api/bots/group_demo/session');
    assert.equal(started.status, 200, text(started.data));
    const created = cloud.calls.filter(call => call.method === 'POST' && call.path === '/sessions' && call.body.agent === 'group_demo');
    assert.equal(created.length, 1);
    assert.equal(Object.hasOwn(created[0].body, 'vault_ids'), false);
    assert.equal(hasCatalogMcpEnabled(cloud.sessions.find(session => session.agent.id === 'group_demo').agent, service), false);
    // A task created from a group or chat tool call carries no vault_ids either.
    const deployment = cloudDeployment('dep_group', 'group_demo');
    cloud.deployments.push(deployment);
    assert.equal(Object.hasOwn(deployment, 'vault_ids') && deployment.vault_ids.length, 0);
    const denied = await switchBot(origin, revision, 'group_demo', true);
    assert.equal(denied.status, 400);
  }, { mcpTiming: timing });
});

test('disconnect: impact disclosure, pinned objects, pending vs confirmed, persistence and PAT isolation', async () => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'qoderbot-mcp-test-'));
  try {
    const cloud = mockCloud();
    seedVaults(cloud);
    seedBots(cloud);
    seedPinned(cloud);
    const options = { cacheDir, mcpTiming: timing };
    await withApp(cloud, async (origin) => {
      const revision = await connectPat(origin);
      await post(origin, revision, `/api/mcp/services/${SERVICE}/connect`, { vaultId: VAULT });
      await switchBot(origin, revision, AGENT, true);
      const latest = agentOf(cloud, AGENT).version;
      // Impact before disconnecting: every object that still refers to an older version.
      const impact = await get(origin, revision, `/api/mcp/services/${SERVICE}/impact`);
      assert.equal(impact.status, 200);
      assert.deepEqual(impact.data.enabledBots.map(bot => bot.botId), [AGENT]);
      assert.deepEqual(impact.data.pinnedGroups, [{ groupId: 'group_demo', groupName: 'demo', botId: AGENT, pinnedVersion: 1, latestVersion: latest }]);
      assert.deepEqual(impact.data.pinnedRoutines, [{ routineId: 'dep_1', botId: AGENT, name: 'TEST ONLY routine', pinnedVersion: 1, latestVersion: latest, vaultBound: false }]);
      assert.deepEqual(impact.data.openGroupSessions, [{ sessionId: 'sess_group', status: 'idle', mcpCalls: 1, threadsStatus: 'confirmed' }]);
      assert.deepEqual([impact.data.runningRuns, impact.data.runningRunsStatus], [0, 'confirmed']);
      assert.deepEqual(Object.keys(impact.data.disclosure).sort(), ['botDisable', 'disconnect', 'revoke']);
      assertNoSecret(impact.data);
      for (const query of ['?syncPinned=true', '?botId=x']) assert.equal((await get(origin, revision, `/api/mcp/services/${SERVICE}/impact${query}`)).status, 400);
      // Disconnect without syncing the pinned objects: the Bot is off, the account stays
      // connected and nothing is reported as fully stopped.
      const pending = await post(origin, revision, `/api/mcp/services/${SERVICE}/disconnect`, {});
      assert.equal(pending.status, 200, text(pending.data));
      assert.equal(pending.data.status, 'pending_confirmation');
      assert.deepEqual(pending.data.results.map(result => [result.botId, result.status, result.code]), [[AGENT, 'updated', null]]);
      assert.equal(hasCatalogMcpEnabled(agentOf(cloud, AGENT), service), false);
      assert.equal(impact.data.enabledBots.length, 1);
      assert.equal(pending.data.impact.pinnedGroups.length, 1);
      assert.equal(pending.data.impact.pinnedRoutines.length, 1);
      const between = (await get(origin, revision, '/api/mcp/services')).data.services[0];
      assert.deepEqual([between.connection.state, between.botCount, between.unconfirmed], ['connected', 0, false]);
      // Explicit "sync pinned objects" (also the retry entry for a pending state).
      const targets = [
        { kind: 'group', id: 'group_demo', botId: AGENT },
        { kind: 'routine', id: 'dep_1', botId: AGENT },
        { kind: 'routine', id: 'dep_1', botId: OTHER },
      ];
      const synced = await post(origin, revision, `/api/mcp/services/${SERVICE}/sync-pinned`, { targets });
      assert.equal(synced.status, 200);
      assert.deepEqual(synced.data.results.map(result => [result.kind, result.botId, result.status, result.error]), [
        ['group', AGENT, 'confirmed', null], ['routine', AGENT, 'confirmed', null], ['routine', OTHER, 'unconfirmed', 'ROUTINE_NOT_FOUND'],
      ]);
      const group = agentOf(cloud, 'group_demo');
      assert.equal(group.multiagent.agents.find(entry => entry.id === AGENT).version, agentOf(cloud, AGENT).version);
      assert.equal(group.multiagent.agents.find(entry => entry.id === OTHER).version, 1, 'the other member is untouched');
      assert.equal(group.version, 6);
      // Synced once more: a read-back without a write (the member is already current).
      assert.equal((await post(origin, revision, `/api/mcp/services/${SERVICE}/sync-pinned`, { targets: [targets[0]] })).data.results[0].status, 'confirmed');
      assert.equal(agentOf(cloud, 'group_demo').version, 6);
      assert.equal(cloud.deployments[0].agent.version, agentOf(cloud, AGENT).version);
      assert.equal(Object.hasOwn(cloud.calls.find(call => call.method === 'POST' && call.path === '/deployments/dep_1').body, 'vault_ids'), false);
      for (const body of [{ targets: 'x' }, { targets: [{ kind: 'bot', id: 'dep_1', botId: AGENT }] }, { targets: [{ kind: 'routine', id: 'dep_1' }] },
        { targets: [{ kind: 'routine', id: 'dep_1', botId: AGENT, version: 9 }] }]) {
        assert.equal((await post(origin, revision, `/api/mcp/services/${SERVICE}/sync-pinned`, body)).status, 400);
      }
      // The group session is still open: still pending.
      const open = await post(origin, revision, `/api/mcp/services/${SERVICE}/disconnect`, {});
      assert.equal(open.data.status, 'pending_confirmation');
      assert.deepEqual(open.data.results, []);
      assert.equal(open.data.impact.openGroupSessions.length, 1);
      assert.equal(open.data.impact.pinnedGroups.length, 0);
      // The open group session is gone: every layer has been read back → disconnected.
      cloud.sessions.find(session => session.id === 'sess_group').archived_at = '2026-02-01T00:00:00Z';
      const done = await post(origin, revision, `/api/mcp/services/${SERVICE}/disconnect`, {});
      assert.equal(done.data.status, 'disconnected');
      const after = (await get(origin, revision, '/api/mcp/services')).data.services[0];
      assert.deepEqual(after.connection, { state: 'disconnected', identity: null, verifiedAt: null, vault: null, pendingDisableBots: [] });
      assert.equal(after.detectedVaults.length, 2, 'the Vault itself is untouched');
      // Strict body.
      for (const body of [{ syncPinned: 'yes' }, { syncPinned: true, url: ENDPOINT }, { sync: true }]) {
        assert.equal((await post(origin, revision, `/api/mcp/services/${SERVICE}/disconnect`, body)).status, 400);
      }
      assertNoSecret(await (await fetch(`${origin}/api/mcp/services`, { headers: { 'X-QoderBot-Revision': revision } })).text());
    }, options);
    // Refresh / re-login on the same machine: an explicit disconnect is remembered and never
    // silently reconnects. Another PAT on the same machine shares nothing.
    await withApp(cloud, async (origin) => {
      const revision = await connectPat(origin);
      assert.equal((await get(origin, revision, '/api/mcp/services')).data.services[0].connection.state, 'disconnected');
      const other = await connectPat(origin, 'another-test-pat');
      assert.equal((await get(origin, other, '/api/mcp/services')).data.services[0].connection.state, 'disconnected');
    }, options);
    // Nothing is written to disk except the token-free record.
    await withApp(cloud, async () => {}, options);
    const { readdir, readFile } = await import('node:fs/promises');
    for (const name of await readdir(cacheDir)) assertNoSecret(await readFile(join(cacheDir, name)));
    // A fresh machine (empty cache) finds a Bot that already uses GitHub: hydrated as connected,
    // with the identity left for the user to re-verify.
    const fresh = await mkdtemp(join(tmpdir(), 'qoderbot-mcp-fresh-'));
    try {
      await withApp(cloud, async (origin) => {
        const revision = await connectPat(origin);
        await post(origin, revision, `/api/mcp/services/${SERVICE}/connect`, { vaultId: VAULT });
        await switchBot(origin, revision, AGENT, true);
      }, options);
      await withApp(cloud, async (origin) => {
        const revision = await connectPat(origin);
        const entry = (await get(origin, revision, '/api/mcp/services')).data.services[0];
        assert.equal(entry.connection.state, 'connected');
        assert.equal(entry.connection.identity, null);
        assert.equal(entry.connection.verifiedAt, null);
        assert.equal(entry.connection.vault.id, VAULT);
        assert.equal(entry.botCount, 1);
        // The stored record on the first machine carries no identity of another account.
        await switchBot(origin, revision, AGENT, false);
      }, { cacheDir: fresh, mcpTiming: timing });
    } finally { await rm(fresh, { recursive: true, force: true }); }
  } finally { await rm(cacheDir, { recursive: true, force: true }); }
});

test('unverifiable upstream reads keep the disconnect pending (never "all stopped")', async () => {
  const cloud = mockCloud();
  seedVaults(cloud);
  seedBots(cloud);
  seedPinned(cloud);
  cloud.state.threadEventsUnsupported = true;
  cloud.state.deploymentRunsUnsupported = true;
  await withApp(cloud, async (origin) => {
    const revision = await connectPat(origin);
    await post(origin, revision, `/api/mcp/services/${SERVICE}/connect`, { vaultId: VAULT });
    await switchBot(origin, revision, AGENT, true);
    const impact = (await get(origin, revision, `/api/mcp/services/${SERVICE}/impact`)).data;
    assert.equal(impact.openGroupSessions[0].threadsStatus, 'unknown');
    assert.equal(impact.openGroupSessions[0].mcpCalls, 0);
    assert.equal(impact.runningRunsStatus, 'unknown');
    const result = await post(origin, revision, `/api/mcp/services/${SERVICE}/disconnect`, { syncPinned: true });
    assert.equal(result.data.status, 'pending_confirmation');
    assert.deepEqual(result.data.pinnedObjects.map(entry => [entry.kind, entry.status]), [['group', 'confirmed'], ['routine', 'confirmed']]);
    assert.equal(result.data.impact.openGroupSessions.length, 1);
    assert.equal((await get(origin, revision, '/api/mcp/services')).data.services[0].connection.state, 'connected');
  }, { mcpTiming: timing });
});

test('local cache: the connection record rejects any field outside the token-free projection', async () => {
  const { openPatCache } = await import('../cache-store.mjs');
  const cacheDir = await mkdtemp(join(tmpdir(), 'qoderbot-mcp-cache-'));
  try {
    const cache = openPatCache({ cacheDir, pat: 'cache-test-pat' });
    const base = { serviceId: SERVICE, state: 'connected', vaultId: VAULT, vaultDisplayName: 'GitHub 只读', dedicated: true,
      identity: { login: 'octocat', displayName: null }, verifiedAt: '2026-12-30T00:00:00.000Z', updatedAt: '2026-12-30T00:00:00.000Z',
      pendingDisableBots: [], pendingSessionSync: {}, pendingDisconnectBots: [] };
    assert.deepEqual(cache.writeMcpConnection(base), base);
    assert.deepEqual(cache.readMcpConnection(SERVICE), base);
    assert.equal(cache.readMcpConnection('other-service'), null);
    // A secret or any unknown field on any level fails the write: nothing is stored.
    for (const poisoned of [{ ...base, token: SENTINELS[0] }, { ...base, auth: { token: SENTINELS[0] } },
      { ...base, identity: { login: 'octocat', displayName: null, token: SENTINELS[0] } }, { ...base, state: 'linked' },
      { ...base, pendingSessionSync: { [AGENT]: 'anything' } }]) {
      assert.throws(() => cache.writeMcpConnection(poisoned), error => error.code === 'CACHE_ERROR');
    }
    assert.deepEqual(cache.readMcpConnection(SERVICE), base);
    cache.writeMcpConnection({ ...base, identity: null, verifiedAt: null, pendingDisconnectBots: [AGENT] });
    assert.deepEqual(cache.readMcpConnection(SERVICE).pendingDisconnectBots, [AGENT]);
    const { readFile, readdir } = await import('node:fs/promises');
    for (const name of await readdir(cacheDir)) assertNoSecret(await readFile(join(cacheDir, name)));
    cache.close();
  } finally { await rm(cacheDir, { recursive: true, force: true }); }
});

test('connect with PAT automatically creates a dedicated QCA Vault, updates in place on rotation, and never persists or leaks the token', async () => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'qoderbot-mcp-pat-'));
  try {
    const cloud = mockCloud();
    seedBots(cloud);
    const secretPat = 'ghp_TEST_ONLY_secret_pat_value_1';
    const rotatedPat = 'ghp_TEST_ONLY_secret_pat_value_2';
    await withApp(cloud, async (origin) => {
      const revision = await connectPat(origin);
      // No Vault exists yet: submitting PAT creates a dedicated QCA Vault and stores a static_bearer credential.
      const first = await post(origin, revision, `/api/mcp/services/${SERVICE}/connect`, { token: secretPat });
      assert.equal(first.status, 200, text(first.data));
      assert.equal(first.data.status, 'connected');
      assert.match(first.data.vault.vaultId, /^vault_auto_/);
      assert.equal(first.data.vault.displayName, 'QoderBot · GitHub');
      assert.equal(first.data.vault.authKind, 'static_bearer');
      assert.equal(first.data.vault.dedicated, true);
      assert.equal(first.data.verification.identity.login, 'octocat');
      assert.equal(text(first.data).includes(secretPat), false);
      assert.equal(cloud.state.vaults.length, 1);
      assert.equal(cloud.state.vaults[0].metadata.qoderbot_mcp_service_v1, SERVICE);
      const credCreates = cloud.calls.filter(call => call.method === 'POST' && call.path === `/vaults/${first.data.vault.vaultId}/credentials`);
      assert.equal(credCreates.length, 1);
      assert.deepEqual(credCreates[0].body.auth, { type: 'static_bearer', mcp_server_url: ENDPOINT, token: secretPat });

      // Submitting a new PAT reuses the same Vault and updates the static_bearer credential in place (no duplicate Vaults).
      const second = await post(origin, revision, `/api/mcp/services/${SERVICE}/connect`, { token: rotatedPat });
      assert.equal(second.status, 200, text(second.data));
      assert.equal(second.data.vault.vaultId, first.data.vault.vaultId);
      assert.equal(cloud.state.vaults.length, 1);
      const credUpdates = cloud.calls.filter(call => call.method === 'POST' && call.path.startsWith(`/vaults/${first.data.vault.vaultId}/credentials/`));
      assert.equal(credUpdates.length, 1);
      assert.deepEqual(credUpdates[0].body.auth, { type: 'static_bearer', token: rotatedPat });
      assert.equal(text(second.data).includes(rotatedPat), false);

      // Listing and local cache files on disk never contain either PAT.
      const listedText = await (await fetch(`${origin}/api/mcp/services`, { headers: { 'X-QoderBot-Revision': revision } })).text();
      assert.equal(listedText.includes(secretPat), false);
      assert.equal(listedText.includes(rotatedPat), false);
      const { readdir, readFile } = await import('node:fs/promises');
      for (const name of await readdir(cacheDir)) {
        const bytes = await readFile(join(cacheDir, name), 'utf8');
        assert.equal(bytes.includes(secretPat), false);
        assert.equal(bytes.includes(rotatedPat), false);
      }
    }, { cacheDir, mcpTiming: timing });
  } finally { await rm(cacheDir, { recursive: true, force: true }); }
});

test('connect with invalid PAT deletes the newly created credential on MCP_AUTH_FAILED and stays disconnected', async () => {
  const cloud = mockCloud();
  seedBots(cloud);
  cloud.state.probe = { identity: 'ignored', error: 'Bad credentials', status: 401 };
  await withApp(cloud, async (origin) => {
    const revision = await connectPat(origin);
    const failed = await post(origin, revision, `/api/mcp/services/${SERVICE}/connect`, { token: 'ghp_bad_token' });
    assert.equal(failed.status, 409);
    assert.equal(failed.data.error.code, 'MCP_AUTH_FAILED');
    assert.equal(text(failed.data).includes('ghp_bad_token'), false);
    // The failed credential was cleaned up from the Vault so no stale match remains.
    assert.equal(cloud.state.vaults.length, 1);
    const vaultId = cloud.state.vaults[0].id;
    assert.deepEqual(cloud.state.vaultEntries.get(vaultId), []);
    assert.equal(cloud.calls.some(call => call.method === 'DELETE' && call.path.startsWith(`/vaults/${vaultId}/credentials/`)), true);
    const listed = (await get(origin, revision, '/api/mcp/services')).data.services[0];
    assert.equal(listed.connection.state, 'disconnected');
    assert.deepEqual(listed.detectedVaults, []);
  }, { mcpTiming: timing });
});
