// Issue #114: the default model for new Bots (chat and group) and the target for migrating
// existing ones. The 1M tier is 1000000 tokens, not 1048576.
//
// Real-account catalog evidence (2026-12-27, E2E run 52095149785): catalog ids are opaque
// `mode-<32 hex>` values, not product names. The entry displayed as "Qwen4-Max" is
// `mode-6b51c5e2eee3482b95357e47b3509642` (enabled, tiers up to 1000000). The catalog no longer
// lists `auto`, the previous default, although existing Bots still carry it. A literal id
// therefore cannot be trusted to exist: the default is resolved against the current PAT's
// catalog on every use, by id first (catalogs that use product-style ids) and then by the
// human-readable display_name. See docs/features/2026-11-29-default-model.md.
export const DEFAULT_AGENT_MODEL_NAME = 'Qwen4-Max';
export const DEFAULT_AGENT_MODEL = Object.freeze({
  id: 'qwen4max', name: DEFAULT_AGENT_MODEL_NAME, context_window: 1000000,
});
