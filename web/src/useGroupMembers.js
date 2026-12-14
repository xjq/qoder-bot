import { useEffect, useRef, useState } from 'react';
import { apiRequest, ApiError } from './api.js';
import { sameIdSet } from './group-chat.js';

const unknownError = () => new ApiError('UPDATE_OUTCOME_UNKNOWN', '群成员更新结果待确认，请先核对云端名录', { status: 502 });

// C161: authoritative roster read + declarative full-set member update (v16). Mirrors the
// revision/controller isolation of useBotGroups; an unknown write is only ever read back,
// never replayed, and existing Sessions keep their creation-time snapshot.
export function useGroupMembers(revision, onUpdated, onBusinessError, onArchived) {
  const [managing, setManaging] = useState(null);
  const managingRef = useRef(null);
  const dialogGeneration = useRef(0);
  const [roster, setRoster] = useState(null);
  const [rosterError, setRosterError] = useState(null);
  const [rosterLoading, setRosterLoading] = useState(false);
  const rosterEpoch = useRef(0);
  const [writes, setWrites] = useState({});
  const writesRef = useRef({});
  const revisionRef = useRef(revision);
  revisionRef.current = revision;
  const controllers = useRef(new Set());
  useEffect(() => {
    writesRef.current = {}; setWrites({}); dialogGeneration.current++; rosterEpoch.current++;
    managingRef.current = null; setManaging(null); setRoster(null); setRosterError(null); setRosterLoading(false);
    return () => { for (const controller of controllers.current) controller.abort(); controllers.current.clear(); };
  }, [revision]);
  const record = (id, value) => {
    const next = { ...writesRef.current };
    if (value) next[id] = value; else delete next[id];
    writesRef.current = next; setWrites(next);
  };
  const current = (captured, controller) => revisionRef.current === captured && !controller.signal.aborted;
  const close = () => {
    dialogGeneration.current++; rosterEpoch.current++;
    managingRef.current = null; setManaging(null); setRoster(null); setRosterError(null); setRosterLoading(false);
  };
  const closeOwnedDialog = (owner, id) => { if (dialogGeneration.current === owner && managingRef.current?.id === id) close(); };
  const loadRoster = async bot => {
    const captured = revisionRef.current;
    if (!captured || !bot) return;
    const epoch = ++rosterEpoch.current;
    const controller = new AbortController(); controllers.current.add(controller);
    setRosterLoading(true); setRosterError(null);
    try {
      const response = await apiRequest(`/api/bots/${encodeURIComponent(bot.id)}/members`, { revision: captured, signal: controller.signal });
      if (!current(captured, controller) || epoch !== rosterEpoch.current) return;
      if (!Array.isArray(response?.members)) throw new ApiError('CLOUD_ERROR', '群成员名录格式异常，请重新读取', { status: 502, retryable: true });
      setRoster(response.members);
    } catch (error) {
      if (!current(captured, controller) || epoch !== rosterEpoch.current) return;
      setRoster(null); setRosterError(error); onBusinessError(error, captured);
    } finally {
      controllers.current.delete(controller);
      if (epoch === rosterEpoch.current && revisionRef.current === captured) setRosterLoading(false);
    }
  };
  const open = bot => {
    dialogGeneration.current++;
    managingRef.current = bot; setManaging(bot); setRoster(null);
    void loadRoster(bot);
  };
  const confirmed = (response, bot, members) => response?.bot?.id === bot.id && response.bot.kind === 'group'
    && Array.isArray(response.bot.members) && sameIdSet(response.bot.members.map(member => member.botId), members);
  const update = async (bot, members) => {
    if (!revision || ['pending', 'unknown'].includes(writesRef.current[bot.id]?.status)) return;
    const captured = revision;
    const owner = dialogGeneration.current;
    const controller = new AbortController(); controllers.current.add(controller);
    record(bot.id, { status: 'pending', members });
    try {
      const response = await apiRequest(`/api/bots/${encodeURIComponent(bot.id)}/members`, { method: 'POST', body: { members }, revision: captured, signal: controller.signal });
      if (!current(captured, controller)) return;
      if (!confirmed(response, bot, members)) throw unknownError();
      record(bot.id, null); onUpdated(response.bot, response.cacheWarning); closeOwnedDialog(owner, bot.id);
    } catch (error) {
      if (!current(captured, controller)) return;
      const uncertain = !error.status || error.code === 'UPDATE_OUTCOME_UNKNOWN' || error.status >= 500 || (error.status >= 200 && error.status < 300);
      record(bot.id, { members, status: uncertain ? 'unknown' : 'failed', error: uncertain ? unknownError() : error });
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
      const response = await apiRequest(`/api/bots/${encodeURIComponent(bot.id)}/members/check`, { method: 'POST', body: { members: pending.members }, revision: captured, signal: controller.signal });
      if (!current(captured, controller)) return;
      if (response?.bot?.id === bot.id && response.archived === true) {
        record(bot.id, null); onArchived(bot.id); closeOwnedDialog(owner, bot.id); return;
      }
      if (response?.confirmed !== true || response?.archived !== false || !confirmed(response, bot, pending.members)) {
        record(bot.id, { ...pending, error: new ApiError('UPDATE_OUTCOME_UNKNOWN', '尚未确认目标群成员，请稍后再次核对；不会自动重发成员更新', { status: 502 }) });
        return;
      }
      record(bot.id, null); onUpdated(response.bot, response.cacheWarning); closeOwnedDialog(owner, bot.id);
    } catch (error) {
      if (!current(captured, controller)) return;
      record(bot.id, { ...pending, error: new ApiError('UPDATE_OUTCOME_UNKNOWN', `无法核对群成员：${error.message}`, { status: 502 }) });
      onBusinessError(error, captured);
    } finally { controllers.current.delete(controller); }
  };
  const state = managing ? writes[managing.id] : null;
  return {
    managing, open, close, update, check,
    reload: () => { if (managingRef.current) void loadRoster(managingRef.current); },
    roster, rosterLoading, rosterError,
    busy: state?.status === 'pending', error: state?.error,
    unknown: state?.status === 'unknown' || (state?.status === 'pending' && Boolean(state.error)),
    pendingIds: Object.keys(writes).filter(id => ['pending', 'unknown'].includes(writes[id].status)),
  };
}