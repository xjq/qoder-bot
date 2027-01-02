export const SCENARIOS = Object.freeze([
  'normal', 'slow-reply', 'empty', 'no-environment', 'pat-invalid', 'candidate-invalid',
  'rate-limit', 'disconnect', 'archived', 'cache-stale', 'sync-failed',
  'config-changed', 'config-delayed', 'cache-error', 'cache-unavailable',
  'environment-unavailable', 'environment-create-unknown', 'model-unavailable',
  'context-window-unsupported', 'create-unknown', 'delete-unknown',
  'models-empty', 'models-unavailable',
  'send-unknown', 'cancel-unknown', 'session-unavailable',
  'welcome-pending', 'welcome-no-session', 'welcome-unknown', 'welcome-rejected',
  'group-chat', 'group-no-reply', 'group-member-conflict', 'group-member-unknown', 'group-slow-reply',
  'model-update-conflict', 'model-update-unknown', 'model-session-sync-failed', 'routine-toggle-unknown',
  // Issue #148: cross-Bot relay (sent / target busy / outcome unknown, confirmed by a read-only check).
  'bot-relay', 'bot-relay-busy', 'bot-relay-unknown',
  // Issue #149: MCP market (GitHub read-only).
  'mcp-unavailable-vault', 'mcp-auth-failed', 'mcp-check-timeout', 'mcp-update-unknown', 'mcp-disable-pending',
  'mcp-repo-forbidden', 'mcp-service-unavailable', 'mcp-check-unconfirmed',
]);

let currentScenario = 'normal';

// Selection changes fault injection only; resetMockState rebuilds synthetic identities.
export function setScenario(name) {
  if (!SCENARIOS.includes(name)) throw new Error('Unknown mock scenario');
  currentScenario = name;
}

export function getScenario() {
  return currentScenario;
}
