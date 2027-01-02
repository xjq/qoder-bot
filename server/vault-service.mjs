import { AppError } from './errors.mjs';
import { assertCurrent, cloudPage } from './sync-service.mjs';
import { validateId } from './validation.mjs';

// C028: read-only discovery of the current PAT's QCA Vaults and their non-sensitive credential
// metadata. Cloud-authoritative, page passthrough, zero local cache tables. The whitelist
// projections below are the only escape path: secret fields (token/access_token/refresh_token/
// client_secret/raw...) are never projected, even when upstream items carry them.
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const textOrNull = value => typeof value === 'string' ? value : null;
const isoOrNull = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;

export function projectVault(raw) {
  if (!object(raw) || typeof raw.id !== 'string' || !raw.id) throw new AppError('CLOUD_ERROR');
  return { id: raw.id, displayName: textOrNull(raw.display_name),
    createdAt: isoOrNull(raw.created_at), updatedAt: isoOrNull(raw.updated_at) };
}

export function projectAuthEntry(raw) {
  if (!object(raw) || typeof raw.id !== 'string' || !raw.id) throw new AppError('CLOUD_ERROR');
  // Issue #149: QCA's actual credential schema nests type and mcp_server_url under `auth`; the
  // historical flat fields stay supported. Both are read, and nothing else is: a token,
  // access_token, refresh_token, client_secret or raw payload on either level is dropped here.
  const auth = object(raw.auth) ? raw.auth : {};
  return { id: raw.id, displayName: textOrNull(raw.display_name),
    authKind: textOrNull(auth.type ?? raw.auth_type), mcpServerUrl: textOrNull(auth.mcp_server_url ?? raw.mcp_server_url) };
}

export function createVaultService() {
  const listVaults = async (context, page = null) => {
    const raw = cloudPage(await context.client.listVaults(page));
    assertCurrent(context);
    return { vaultItems: raw.data.map(projectVault), nextPage: raw.nextPage };
  };
  const listVaultAuthEntries = async (context, vaultId, page = null) => {
    validateId(vaultId);
    const raw = cloudPage(await context.client.listVaultAuthEntries(vaultId, page));
    assertCurrent(context);
    return { authEntries: raw.data.map(projectAuthEntry), nextPage: raw.nextPage };
  };
  return { listVaults, listVaultAuthEntries, shutdown() {} };
}