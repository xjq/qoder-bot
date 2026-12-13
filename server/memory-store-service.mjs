import { AppError, asAppError } from './errors.mjs';
import { assertCurrent, collectPages } from './sync-service.mjs';
import { parseMemoryStorePointer, validateMemoryStoreId, MEMORY_STORE_AGENT_KEY } from './bot-format.mjs';

const EXPLICIT_CODES = new Set(['INVALID_INPUT', 'CLOUD_FORBIDDEN', 'CLOUD_RATE_LIMIT',
  'PAT_INVALID', 'PAT_REQUIRED', 'CONFIG_CHANGED', 'BOT_ARCHIVED', 'BOT_NOT_FOUND']);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function normalizeMemoryStore(raw) {
  if (!object(raw) || typeof raw.id !== 'string' || !raw.id.startsWith('memstore_') || raw.type !== 'memory_store'
    || typeof raw.name !== 'string' || !raw.name) throw new AppError('CLOUD_ERROR');
  return { id: raw.id, name: raw.name, archived: Boolean(raw.archived_at),
    metadata: object(raw.metadata) && Object.values(raw.metadata).every(value => typeof value === 'string') ? raw.metadata : {} };
}

// C024: per-bot dedicated QCA Memory Store binding. Cloud Agent metadata is the only authority;
// no local memory store is ever fabricated. Internal capability only — no HTTP route.
export function createMemoryStoreService({ botService } = {}) {
  const explicit = error => EXPLICIT_CODES.has(asAppError(error).code);
  const readClient = (context, action) => context.withFreshClient ? context.withFreshClient(action) : action(context.client);
  // QCA has no memory-store create idempotency: read back by the stable agent marker only, never replay.
  const readbackByAgent = async (context, botId) => {
    try {
      return await readClient(context, async client => {
        const pages = await collectPages(page => client.listMemoryStores(page), context);
        const matches = [];
        for (const raw of pages) {
          let store;
          try { store = normalizeMemoryStore(raw); } catch { continue; }
          if (store.archived || store.metadata[MEMORY_STORE_AGENT_KEY] !== botId) continue;
          matches.push(store);
        }
        return matches.length === 1 ? matches[0] : null;
      });
    } catch (error) {
      assertCurrent(context);
      if (explicit(error)) throw asAppError(error);
      return null;
    }
  };
  // Called by startSession inside withBotMutation; the starts coalescing map plus the bot
  // mutation guard already dedupe concurrent initialization for the same bot.
  const ensureBinding = async (context, botId) => {
    assertCurrent(context);
    if (botService.archivedLocally(context, botId)) throw new AppError('BOT_ARCHIVED');
    const raw = await context.client.getAgent(botId);
    assertCurrent(context);
    if (raw?.id !== botId) throw new AppError('CLOUD_ERROR');
    if (raw.archived_at) throw new AppError('BOT_ARCHIVED');
    const existing = parseMemoryStorePointer(raw.metadata);
    // Trust the cloud pointer: zero extra cloud writes. A store invalidated upstream surfaces
    // as an explicit session-create error; never auto-rebuild a second store.
    if (existing) return existing;
    // Reconcile first: a previous half-success may already have created the store.
    let store = await readbackByAgent(context, botId);
    if (!store) {
      try {
        const response = await context.client.createMemoryStore({
          name: `qoderbot-memory-${botId}`, metadata: { [MEMORY_STORE_AGENT_KEY]: botId },
        });
        assertCurrent(context);
        store = normalizeMemoryStore(response);
      } catch (error) {
        assertCurrent(context);
        if (explicit(error)) throw asAppError(error);
        const found = await readbackByAgent(context, botId);
        if (!found) throw new AppError('MEMORY_STORE_CREATE_UNKNOWN');
        store = found;
      }
    }
    assertCurrent(context);
    try {
      await botService.bindBotMemoryStore(context, botId, store.id);
      assertCurrent(context);
    } catch (error) {
      assertCurrent(context);
      const safe = asAppError(error);
      if (safe.code === 'UPDATE_OUTCOME_UNKNOWN') throw new AppError('MEMORY_STORE_BIND_UNKNOWN');
      throw safe;
    }
    return store.id;
  };
  // Internal pointer switch for C025 Dream copy-on-write. The old store is never archived here.
  const switchBinding = async (context, botId, newStoreId, { expectedCurrentId } = {}) => {
    validateMemoryStoreId(newStoreId);
    assertCurrent(context);
    const raw = await context.client.getMemoryStore(newStoreId);
    assertCurrent(context);
    let store;
    try { store = normalizeMemoryStore(raw); } catch { throw new AppError('CLOUD_ERROR'); }
    if (store.id !== newStoreId || store.archived) throw new AppError('CLOUD_ERROR');
    await botService.bindBotMemoryStore(context, botId, newStoreId, { expectedCurrentId });
    assertCurrent(context);
    return { storeId: newStoreId };
  };
  return { ensureBinding, switchBinding, shutdown() {} };
}