import { AppError } from './errors.mjs';

export function createConfigStore(credentials, { randomUUID = () => crypto.randomUUID() } = {}) {
  let state = { pat: null, revision: randomUUID(), cache: null, sync: { status: 'none', lastSyncedAt: null } };
  let sequence = 0;
  const candidates = new Map();
  const requests = new Set();
  // Async platform stores cannot be aborted: serialize writes and re-check the
  // candidate inside the queue so a superseded save never starts after a newer one.
  let credentialWrites = Promise.resolve();
  const writeCredential = action => {
    const next = credentialWrites.then(action, action);
    credentialWrites = next.then(() => undefined, () => undefined);
    return next;
  };
  const invalidateCandidates = () => {
    for (const candidate of candidates.values()) candidate.controller.abort();
    candidates.clear();
  };
  const cancelRequests = () => {
    for (const controller of requests) controller.abort();
    requests.clear();
  };
  const close = cache => { try { cache?.close(); } catch { /* Already detached; never disclose database errors. */ } };
  return {
    snapshot: () => ({ ...state, sync: { ...state.sync } }),
    beginChange() {
      invalidateCandidates();
      const changeId = ++sequence;
      const revision = state.revision;
      const controller = new AbortController();
      const candidate = { changeId, revision, controller,
        isCurrent: () => sequence === changeId && state.revision === revision && candidates.has(changeId) };
      candidates.set(changeId, candidate);
      return candidate;
    },
    finishChange(changeId) { candidates.delete(changeId); },
    async activate(changeId, { pat, cache, sync }) {
      const candidate = candidates.get(changeId);
      if (!candidate?.isCurrent()) throw new AppError('CONFIG_CHANGED');
      await writeCredential(async () => {
        if (!candidate.isCurrent()) throw new AppError('CONFIG_CHANGED');
        await credentials.save(pat);
      });
      if (!candidate.isCurrent()) throw new AppError('CONFIG_CHANGED');
      const previous = state.cache;
      state = { pat, cache, sync: { ...sync }, revision: randomUUID() };
      candidates.delete(changeId);
      cancelRequests();
      if (previous !== cache) close(previous);
      return this.snapshot();
    },
    async clear(changeId, { forget = true } = {}) {
      if (changeId !== undefined && !candidates.get(changeId)?.isCurrent()) throw new AppError('CONFIG_CHANGED');
      ++sequence;
      invalidateCandidates();
      const previous = state.cache;
      state = { pat: null, revision: randomUUID(), cache: null, sync: { status: 'none', lastSyncedAt: null } };
      cancelRequests();
      close(previous);
      if (forget) await writeCredential(() => credentials.remove());
      return this.snapshot();
    },
    registerAbort(controller, revision) {
      if (revision !== state.revision || !state.pat) controller.abort();
      else requests.add(controller);
      return () => requests.delete(controller);
    },
    markStale(revision) {
      if (revision === state.revision && state.pat) state.sync = { ...state.sync, status: 'stale' };
    },
  };
}
