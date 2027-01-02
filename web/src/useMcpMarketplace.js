import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from './api.js';

// Issue #149: shared state of the MCP marketplace. One instance in App feeds the marketplace
// dialog and the Bot properties panel, so a switch on either side shows the same state.
// Everything is scoped to the configuration revision: a PAT change or a disconnect aborts the
// in-flight requests and drops every cached value.
export const MCP_SERVICE_ID = 'github';
const MARKET_PATH = '/api/mcp/services';
const SERVICE_PATH = `${MARKET_PATH}/${MCP_SERVICE_ID}`;

const unknownOutcome = error => error?.code === 'UPDATE_OUTCOME_UNKNOWN' || !error?.status || error.status >= 500;
const serviceOf = (services, id = MCP_SERVICE_ID) => services.find(service => service.id === id) ?? null;

export function useMcpMarketplace({ revision, supported = false, onBusinessError, refreshKey = 0 }) {
  const [services, setServices] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [pendingEnableBotId, setPendingEnableBotId] = useState(null);
  // Bots whose last switch has an unknown outcome: the panel offers a read-only check.
  const [unknown, setUnknown] = useState({});
  const [busy, setBusy] = useState(false);
  // Per Bot: groups/tasks still pinned to an older version after the last switch of that Bot.
  const [pinned, setPinned] = useState({});
  const generation = useRef(0);
  const controller = useRef(null);
  const scope = useRef({});
  scope.current = { revision, supported, onBusinessError };

  useEffect(() => {
    // A new revision (PAT changed, disconnected) starts from an empty state. Reopening the
    // market (refreshKey) only reloads: it must not drop the Bot the user wants to enable.
    controller.current?.abort();
    ++generation.current;
    setServices([]); setError(null); setPendingEnableBotId(null); setUnknown({}); setBusy(false); setPinned({});
    if (!supported || !revision) return undefined;
    const abort = new AbortController();
    controller.current = abort;
    return () => abort.abort();
  }, [revision, supported]);

  const load = useCallback(async () => {
    if (!supported || !revision) return;
    const abort = new AbortController();
    controller.current?.abort();
    controller.current = abort;
    const current = ++generation.current;
    setLoading(true);
    try {
      const value = await apiRequest(MARKET_PATH, { revision, signal: abort.signal });
      if (generation.current === current && !abort.signal.aborted) { setServices(value.services ?? []); setError(null); }
    } catch (failure) {
      if (generation.current === current && !abort.signal.aborted && failure?.name !== 'AbortError') { setError(failure); onBusinessError?.(failure, revision); }
    } finally { if (generation.current === current && !abort.signal.aborted) setLoading(false); }
  }, [revision, supported, onBusinessError]);

  // Initial read per revision, and a refresh whenever the market (re)opens.
  useEffect(() => {
    if (supported && revision) void load();
  }, [load, refreshKey]);

  const guarded = useCallback(async action => {
    if (busy) return null;
    setBusy(true);
    try { return await action(); }
    catch (failure) { if (failure?.name !== 'AbortError') onBusinessError?.(failure, revision); throw failure; }
    finally { if (scope.current.revision === revision) setBusy(false); }
  }, [busy, revision, onBusinessError]);
  const reload = () => load().catch(() => {});

  // Read-only connection check (with optional GitHub PAT or Vault ID). Connecting never
  // enables a Bot, except the one the user started from (pendingEnableBotId), and only after
  // the check has passed.
  const connect = useCallback(async input => {
    const body = typeof input === 'string' && input ? { vaultId: input }
      : input && typeof input === 'object'
        ? (typeof input.token === 'string' && input.token ? { token: input.token } : input.vaultId ? { vaultId: input.vaultId } : {})
        : {};
    const result = await guarded(async () => {
      const value = await apiRequest(`${SERVICE_PATH}/connect`, { method: 'POST', body, revision });
      if (value?.status === 'connected') {
        await reload();
        const target = pendingEnableBotId;
        setPendingEnableBotId(null);
        if (target) {
          try {
            await apiRequest(`/api/bots/${encodeURIComponent(target)}/mcp/${MCP_SERVICE_ID}`, { method: 'POST', body: { enabled: true }, revision });
            setUnknown(previous => { const next = { ...previous }; delete next[target]; return next; });
          } catch (failure) {
            if (unknownOutcome(failure)) setUnknown(previous => ({ ...previous, [target]: { enabled: true } }));
            throw failure;
          } finally { await reload(); }
        }
      } else if (value?.status === 'select_vault') await reload();
      return value ?? null;
    });
    return result;
  }, [guarded, pendingEnableBotId, revision, reload]);

  // Per-Bot switch. Turning one Bot off keeps every other Bot's authorization.
  const setBot = useCallback(async (botId, enabled) => {
    const path = `/api/bots/${encodeURIComponent(botId)}/mcp/${MCP_SERVICE_ID}`;
    const value = await guarded(async () => {
      try {
        const result = await apiRequest(path, { method: 'POST', body: { enabled }, revision });
        setUnknown(previous => { const next = { ...previous }; delete next[botId]; return next; });
        const objects = result?.pinnedObjects;
        setPinned(previous => ({ ...previous, [botId]: (objects?.pinnedGroups?.length ?? 0) + (objects?.pinnedRoutines?.length ?? 0) }));
        return result;
      } catch (failure) {
        if (unknownOutcome(failure)) setUnknown(previous => ({ ...previous, [botId]: { enabled } }));
        throw failure;
      }
    });
    await reload();
    return value;
  }, [guarded, reload, revision]);

  // Read-only check after an unknown switch outcome: never repeats the write.
  const checkBot = useCallback(async (botId, enabled) => {
    const value = await guarded(() => apiRequest(`/api/bots/${encodeURIComponent(botId)}/mcp/${MCP_SERVICE_ID}/check`, { method: 'POST', body: { enabled }, revision }));
    // Any completed read settles the unknown outcome, confirmed or not: the state now shown
    // is what the cloud holds. (A failed read leaves the outcome unknown.)
    setUnknown(previous => { const next = { ...previous }; delete next[botId]; return next; });
    await reload();
    return value ?? null;
  }, [guarded, reload, revision]);

  const applyBots = useCallback(async botIds => {
    const value = await guarded(() => apiRequest(`${SERVICE_PATH}/bots`, { method: 'POST', body: { botIds }, revision }));
    await reload();
    return value ?? null;
  }, [guarded, reload, revision]);
  const impact = useCallback(() => apiRequest(`${SERVICE_PATH}/impact`, { revision }), [revision]);
  const syncPinned = useCallback(async targets => {
    const value = await guarded(() => apiRequest(`${SERVICE_PATH}/sync-pinned`, { method: 'POST', body: { targets }, revision }));
    await reload();
    return value ?? null;
  }, [guarded, reload, revision]);
  const disconnect = useCallback(async ({ syncPinned: sync = false } = {}) => {
    const value = await guarded(() => apiRequest(`${SERVICE_PATH}/disconnect`, { method: 'POST', body: { syncPinned: sync }, revision }));
    await reload();
    return value ?? null;
  }, [guarded, reload, revision]);
  // A switch on an unconnected account: the market opens, and once the check passes only this Bot is enabled.
  const requestEnable = useCallback(botId => { setPendingEnableBotId(botId); }, []);

  return {
    services, service: serviceOf(services), loading, error, load, busy, unknown,
    pendingEnableBotId, requestEnable, clearPendingEnable: () => setPendingEnableBotId(null),
    connect, setBot, checkBot, applyBots, impact, syncPinned, disconnect,
    isUnknown: botId => Boolean(unknown[botId]),
    pinnedCount: botId => pinned[botId] ?? 0,
  };
}
