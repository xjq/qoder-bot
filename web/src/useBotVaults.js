import { useEffect, useRef, useState } from 'react';
import { apiRequest, ApiError } from './api.js';
import { sameIdSet } from './group-chat.js';

const unknownError = () => new ApiError('UPDATE_OUTCOME_UNKNOWN', 'Vault 绑定更新结果待确认，请先核对云端绑定', { status: 502 });

// C181: read-only vault discovery + declarative full-set binding update (v19). Mirrors the
// revision/controller isolation of useGroupMembers; an unknown write is only ever read back,
// never replayed, and existing Sessions keep their creation-time vault snapshot.
export function useBotVaults(revision, onUpdated, onBusinessError, onArchived) {
  const [managing, setManaging] = useState(null);
  const managingRef = useRef(null);
  const dialogGeneration = useRef(0);
  const [vaultItems, setVaultItems] = useState(null);
  const [nextPage, setNextPage] = useState(null);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState(null);
  const listEpoch = useRef(0);
  const [entriesByVaultId, setEntriesByVaultId] = useState({});
  const entriesRef = useRef({});
  const entriesEpoch = useRef(0);
  const [bindingLoading, setBindingLoading] = useState(false);
  const bindingEpoch = useRef(0);
  const [writes, setWrites] = useState({});
  const writesRef = useRef({});
  const revisionRef = useRef(revision);
  revisionRef.current = revision;
  const controllers = useRef(new Set());
  const reset = () => {
    dialogGeneration.current++; listEpoch.current++; entriesEpoch.current++; bindingEpoch.current++;
    managingRef.current = null; setManaging(null);
    setVaultItems(null); setNextPage(null); setListLoading(false); setListError(null);
    entriesRef.current = {}; setEntriesByVaultId({}); setBindingLoading(false);
  };
  useEffect(() => {
    writesRef.current = {}; setWrites({}); reset();
    return () => { for (const controller of controllers.current) controller.abort(); controllers.current.clear(); };
  }, [revision]);
  const record = (id, value) => {
    const next = { ...writesRef.current };
    if (value) next[id] = value; else delete next[id];
    writesRef.current = next; setWrites(next);
  };
  const current = (captured, controller) => revisionRef.current === captured && !controller.signal.aborted;
  const close = () => { reset(); };
  const closeOwnedDialog = (owner, id) => { if (dialogGeneration.current === owner && managingRef.current?.id === id) close(); };
  const loadVaults = async (bot, token = null) => {
    const captured = revisionRef.current;
    if (!captured || !bot) return;
    const epoch = ++listEpoch.current;
    const controller = new AbortController(); controllers.current.add(controller);
    setListLoading(true); setListError(null);
    try {
      const path = token === null ? '/api/vaults' : `/api/vaults?page=${encodeURIComponent(token)}`;
      const response = await apiRequest(path, { revision: captured, signal: controller.signal });
      if (!current(captured, controller) || epoch !== listEpoch.current) return;
      if (!Array.isArray(response?.vaultItems)) throw new ApiError('CLOUD_ERROR', 'Vault 列表格式异常，请重新加载', { status: 502, retryable: true });
      setVaultItems(before => token === null ? response.vaultItems : [...(before ?? []), ...response.vaultItems]);
      setNextPage(response.nextPage ?? null);
    } catch (error) {
      if (!current(captured, controller) || epoch !== listEpoch.current) return;
      setListError(error); onBusinessError(error, captured);
    } finally {
      controllers.current.delete(controller);
      if (epoch === listEpoch.current && revisionRef.current === captured) setListLoading(false);
    }
  };
  const setEntries = (vaultId, value) => {
    const next = { ...entriesRef.current };
    if (value) next[vaultId] = value; else delete next[vaultId];
    entriesRef.current = next; setEntriesByVaultId(next);
  };
  // Lazy per-vault credential summary: only an expanded row requests entries, and the
  // opaque page token is followed to the end so the count is exact (v19, upstream page 100).
  const loadEntries = async vaultId => {
    const captured = revisionRef.current;
    if (!captured || !vaultId || entriesRef.current[vaultId]?.status === 'loading') return;
    const epoch = entriesEpoch.current;
    const controller = new AbortController(); controllers.current.add(controller);
    setEntries(vaultId, { status: 'loading', entries: [] });
    try {
      let token = null;
      const all = [];
      do {
        const path = `/api/vaults/${encodeURIComponent(vaultId)}/entries${token === null ? '' : `?page=${encodeURIComponent(token)}`}`;
        const response = await apiRequest(path, { revision: captured, signal: controller.signal });
        if (!current(captured, controller) || epoch !== entriesEpoch.current) return;
        if (!Array.isArray(response?.authEntries)) throw new ApiError('CLOUD_ERROR', '凭据摘要格式异常，请重试', { status: 502, retryable: true });
        all.push(...response.authEntries);
        token = response.nextPage ?? null;
      } while (token !== null);
      setEntries(vaultId, { status: 'ready', entries: all });
    } catch (error) {
      if (!current(captured, controller) || epoch !== entriesEpoch.current) return;
      setEntries(vaultId, { status: 'error', entries: [], error });
      onBusinessError(error, captured);
    } finally { controllers.current.delete(controller); }
  };
  const open = bot => {
    dialogGeneration.current++;
    managingRef.current = bot; setManaging(bot);
    setVaultItems(null); setNextPage(null); setListError(null);
    entriesRef.current = {}; setEntriesByVaultId({});
    void loadVaults(bot);
  };
  const confirmed = (response, bot, vaultIds) => response?.bot?.id === bot.id
    && sameIdSet(response.bot.vaultIds ?? [], vaultIds);
  const update = async (bot, vaultIds) => {
    if (!revision || ['pending', 'unknown'].includes(writesRef.current[bot.id]?.status)) return;
    const captured = revision;
    const owner = dialogGeneration.current;
    const controller = new AbortController(); controllers.current.add(controller);
    record(bot.id, { status: 'pending', vaultIds });
    try {
      const response = await apiRequest(`/api/bots/${encodeURIComponent(bot.id)}/vaults`, { method: 'POST', body: { vaultIds }, revision: captured, signal: controller.signal });
      if (!current(captured, controller)) return;
      if (!confirmed(response, bot, vaultIds)) throw unknownError();
      record(bot.id, null); onUpdated(response.bot, response.cacheWarning); closeOwnedDialog(owner, bot.id);
    } catch (error) {
      if (!current(captured, controller)) return;
      const uncertain = !error.status || error.code === 'UPDATE_OUTCOME_UNKNOWN' || error.status >= 500 || (error.status >= 200 && error.status < 300);
      record(bot.id, { vaultIds, status: uncertain ? 'unknown' : 'failed', error: uncertain ? unknownError() : error });
      if (dialogGeneration.current === owner && (!managingRef.current || managingRef.current.id === bot.id)) {
        managingRef.current = bot; setManaging(bot);
      }
      onBusinessError(error, captured);
    } finally { controllers.current.delete(controller); }
  };
  const check = async bot => {
    const pending = writesRef.current[bot.id];
    if (!revision || pending?.status !== 'unknown') return;
    const captured = revision;
    const owner = dialogGeneration.current;
    const controller = new AbortController(); controllers.current.add(controller);
    record(bot.id, { ...pending, status: 'pending' });
    try {
      const response = await apiRequest(`/api/bots/${encodeURIComponent(bot.id)}/vaults/check`, { method: 'POST', body: { vaultIds: pending.vaultIds }, revision: captured, signal: controller.signal });
      if (!current(captured, controller)) return;
      if (response?.bot?.id === bot.id && response.archived === true) {
        record(bot.id, null); onArchived(bot.id); closeOwnedDialog(owner, bot.id); return;
      }
      if (response?.confirmed !== true || response?.archived !== false || !confirmed(response, bot, pending.vaultIds)) {
        record(bot.id, { ...pending, error: new ApiError('UPDATE_OUTCOME_UNKNOWN', '尚未确认目标 Vault 绑定，请稍后再次核对；不会自动重发绑定更新', { status: 502 }) });
        return;
      }
      record(bot.id, null); onUpdated(response.bot, response.cacheWarning); closeOwnedDialog(owner, bot.id);
    } catch (error) {
      if (!current(captured, controller)) return;
      record(bot.id, { ...pending, error: new ApiError('UPDATE_OUTCOME_UNKNOWN', `无法核对 Vault 绑定：${error.message}`, { status: 502 }) });
      onBusinessError(error, captured);
    } finally { controllers.current.delete(controller); }
  };
  // Explicit read-only re-read after an OCC conflict: the user's draft is discarded only by
  // this deliberate action (GET single Bot, includes archived), never by an automatic retry.
  const reloadBinding = async bot => {
    const captured = revisionRef.current;
    if (!captured || !bot || bindingLoading) return;
    const owner = dialogGeneration.current;
    const epoch = ++bindingEpoch.current;
    const controller = new AbortController(); controllers.current.add(controller);
    setBindingLoading(true);
    try {
      const response = await apiRequest(`/api/bots/${encodeURIComponent(bot.id)}`, { revision: captured, signal: controller.signal });
      if (!current(captured, controller) || epoch !== bindingEpoch.current) return;
      if (response?.bot?.id === bot.id && response.archived === true) {
        record(bot.id, null); onArchived(bot.id); closeOwnedDialog(owner, bot.id); return;
      }
      if (response?.bot?.id !== bot.id || response.archived !== false) throw new ApiError('CLOUD_ERROR', '云端 Bot 信息格式异常，请重试', { status: 502, retryable: true });
      record(bot.id, null);
      if (dialogGeneration.current === owner) { managingRef.current = response.bot; setManaging(response.bot); }
    } catch (error) {
      if (!current(captured, controller) || epoch !== bindingEpoch.current) return;
      const pending = writesRef.current[bot.id];
      record(bot.id, { vaultIds: pending?.vaultIds, status: 'failed', error });
      onBusinessError(error, captured);
    } finally {
      controllers.current.delete(controller);
      if (epoch === bindingEpoch.current && revisionRef.current === captured) setBindingLoading(false);
    }
  };
  const state = managing ? writes[managing.id] : null;
  return {
    managing, open, close, update, check, reloadBinding, loadEntries,
    loadMore: () => { if (managingRef.current && nextPage && !listLoading) void loadVaults(managingRef.current, nextPage); },
    reloadList: () => { if (managingRef.current && !listLoading) void loadVaults(managingRef.current, vaultItems === null ? null : nextPage); },
    vaultItems, nextPage, listLoading, listError, entriesByVaultId, bindingLoading,
    busy: state?.status === 'pending', error: state?.error,
    unknown: state?.status === 'unknown' || (state?.status === 'pending' && Boolean(state.error)),
    pendingIds: Object.keys(writes).filter(id => ['pending', 'unknown'].includes(writes[id].status)),
  };
}