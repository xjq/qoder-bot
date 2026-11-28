import { AppError } from './errors.mjs';
import { assertCurrent, collectPages } from './sync-service.mjs';

export const DEFAULT_ENVIRONMENT_NAME = 'qoder-bot-env';
const defaultOwner = {};
const owners = new WeakMap();

async function find(context, client = context.client) {
  const environments = await collectPages(page => client.listEnvironments(page), context);
  const named = environments.filter(env => env?.name === DEFAULT_ENVIRONMENT_NAME && !env.archived_at);
  if (named.some(env => env.config?.type !== 'cloud')) throw new AppError('DEFAULT_ENVIRONMENT_UNAVAILABLE');
  named.sort((a, b) => (Date.parse(a.created_at) || 0) - (Date.parse(b.created_at) || 0));
  if (!named.length) return null;
  if (typeof named[0].id !== 'string' || !named[0].id) throw new AppError('DEFAULT_ENVIRONMENT_UNAVAILABLE');
  return { id: named[0].id, name: DEFAULT_ENVIRONMENT_NAME };
}

export async function ensureDefaultEnvironment(context) {
  assertCurrent(context);
  // Scope locks to an application, including candidate configurations before a cache exists.
  const owner = context.environmentOwner ?? defaultOwner;
  let scope = owners.get(owner);
  if (!scope) { scope = new Map(); owners.set(owner, scope); }
  const key = context.pat ?? context.cache?.id;
  const existing = scope.get(key);
  if (existing && (!existing.context.isCurrent || existing.context.isCurrent())) {
    const result = await existing.promise;
    assertCurrent(context);
    return result;
  }
  const promise = (async () => {
    const found = await find(context);
    if (found) return found;
    // Creation has no upstream uniqueness guarantee; recheck under the local lock.
    const rechecked = await find(context);
    if (rechecked) return rechecked;
    assertCurrent(context);
    try {
      const raw = await context.client.createEnvironment({ name: DEFAULT_ENVIRONMENT_NAME, config: { type: 'cloud' } });
      assertCurrent(context);
      if (raw?.name !== DEFAULT_ENVIRONMENT_NAME || raw?.config?.type !== 'cloud' || raw.archived_at
        || typeof raw.id !== 'string' || !raw.id) throw new AppError('ENVIRONMENT_CREATE_UNKNOWN');
      return { id: raw.id, name: DEFAULT_ENVIRONMENT_NAME };
    } catch (error) {
      assertCurrent(context);
      if (error.code !== 'ENVIRONMENT_CREATE_UNKNOWN') throw error;
      let confirmed;
      try {
        confirmed = context.withFreshClient ? await context.withFreshClient(client => find(context, client)) : await find(context);
      } catch (confirmationError) {
        assertCurrent(context);
        if (confirmationError.code === 'PAT_INVALID') throw confirmationError;
      }
      if (confirmed) return confirmed;
      throw new AppError('ENVIRONMENT_CREATE_UNKNOWN');
    }
  })();
  const entry = { context, promise };
  scope.set(key, entry);
  try { const result = await promise; assertCurrent(context); return result; }
  finally { if (scope.get(key) === entry) scope.delete(key); }
}
