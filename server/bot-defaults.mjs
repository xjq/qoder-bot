// Issue #114: the fixed default for new Bots (chat and group). The id and the 1M tier
// (1000000 tokens, not 1048576) must exist in the current PAT's /models catalog at
// creation time; a missing or disabled model fails explicitly, never a silent downgrade.
// Verified against a real account catalog: pending (see docs/features/2026-11-29-default-model.md).
export const DEFAULT_AGENT_MODEL = Object.freeze({ id: 'qwen4max', context_window: 1000000 });
