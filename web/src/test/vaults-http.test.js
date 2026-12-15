import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { server } from './mock-server.js';
import { resetMockState } from '../mocks/handlers.js';
import { apiRequest } from '../api.js';

// C028/v19 additive contract fixtures: the mock BFF exposes the vault discovery and binding
// routes with whitelisted projections only. The Vault UI itself belongs to C181.
const starId = 'agent_mock_a_star';
const teamVault = 'vault_mock_a_team';
let revision;

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(async () => {
  resetMockState();
  ({ revision } = await apiRequest('/api/config', { method: 'POST', body: { pat: 'demo-pat-a' } }));
});
afterEach(() => { server.resetHandlers(); resetMockState(); });
afterAll(() => server.close());

const bind = (vaultIds, botId = starId) => apiRequest(`/api/bots/${botId}/vaults`, { method: 'POST', revision, body: { vaultIds } });
const check = (vaultIds, botId = starId) => apiRequest(`/api/bots/${botId}/vaults/check`, { method: 'POST', revision, body: { vaultIds } });

describe('vault discovery fixtures (v19)', () => {
  it('lists whitelisted vault projections without secret fields', async () => {
    const page = await apiRequest('/api/vaults', { revision });
    expect(page.nextPage).toBeNull();
    expect(page.vaultItems.length).toBeGreaterThan(0);
    for (const item of page.vaultItems) {
      expect(Object.keys(item).sort()).toEqual(['createdAt', 'displayName', 'id', 'updatedAt']);
    }
    expect(JSON.stringify(page)).not.toMatch(/token|client_secret|credentials/i);
  });

  it('reads sanitized credential metadata for a known vault', async () => {
    const page = await apiRequest(`/api/vaults/${teamVault}/entries`, { revision });
    expect(page.authEntries.length).toBeGreaterThan(0);
    for (const entry of page.authEntries) {
      expect(Object.keys(entry).sort()).toEqual(['authKind', 'displayName', 'id', 'mcpServerUrl']);
    }
  });

  it('reports VAULT_UNAVAILABLE for a missing vault', async () => {
    await expect(apiRequest('/api/vaults/vault_missing/entries', { revision }))
      .rejects.toMatchObject({ code: 'VAULT_UNAVAILABLE', status: 409, retryable: false });
  });
});

describe('bot vault binding fixtures (v19)', () => {
  it('binds a declarative list, projects vaultIds and confirms read-only', async () => {
    const updated = await bind([teamVault]);
    expect(updated.bot.vaultIds).toEqual([teamVault]);
    const confirmed = await check([teamVault]);
    expect(confirmed).toMatchObject({ archived: false, confirmed: true });
    expect(confirmed.bot.vaultIds).toEqual([teamVault]);
    const wrongTarget = await check(['vault_other']);
    expect(wrongTarget.confirmed).toBe(false);
  });

  it('check without a local observation never confirms', async () => {
    const result = await check([teamVault]);
    expect(result.confirmed).toBe(false);
  });

  it('clears the binding with the empty list and omits the projection key', async () => {
    await bind([teamVault]);
    const cleared = await bind([]);
    expect(cleared.bot.vaultIds).toBeUndefined();
    const confirmed = await check([]);
    expect(confirmed.confirmed).toBe(true);
  });

  it('rejects duplicates, over-limit lists and extra fields', async () => {
    await expect(bind([teamVault, teamVault])).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
    const overLimit = Array.from({ length: 21 }, (_, index) => `vault_${index}`);
    await expect(bind(overLimit)).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
    await expect(apiRequest(`/api/bots/${starId}/vaults`, { method: 'POST', revision, body: { vaultIds: [teamVault], version: 2 } }))
      .rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
  });

  it('keeps the binding bot-scoped: another bot stays unbound', async () => {
    await bind([teamVault]);
    const other = await apiRequest('/api/bots/agent_mock_a_bunny', { revision });
    expect(other.bot.vaultIds).toBeUndefined();
  });
});