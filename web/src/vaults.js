// C181: presentation-layer vault binding helpers. The shared core owns the authoritative
// rules (OCC, metadata merge, unknown-write discipline); these only mirror the v19 input
// limits locally and never import server code (mock boundary).
export const VAULT_IDS_MAX = 20;

export function validVaultSelection(selected) {
  return Array.isArray(selected) && selected.length <= VAULT_IDS_MAX
    && selected.every(id => typeof id === 'string' && id.length > 0)
    && new Set(selected).size === selected.length;
}