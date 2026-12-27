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
