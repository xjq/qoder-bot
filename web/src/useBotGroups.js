import { useEffect, useRef, useState } from 'react';
import { apiRequest, ApiError } from './api.js';

const sameGroup = (left, right) => (left?.id || null) === (right?.id || null) && (left?.name || null) === (right?.name || null);
const unknownError = () => new ApiError('UPDATE_OUTCOME_UNKNOWN', '分组更新结果待确认，请先核对云端分组', { status: 502 });

export function useBotGroups(revision, onUpdated, onBusinessError, onArchived) {
  const [moving, setMoving] = useState(null);
  const movingRef = useRef(null);
  const dialogGeneration = useRef(0);
  const open = bot => { dialogGeneration.current++; movingRef.current = bot; setMoving(bot); };
  const close = () => { dialogGeneration.current++; movingRef.current = null; setMoving(null); };
  const closeOwnedDialog = (owner, id) => {
    if (dialogGeneration.current === owner && movingRef.current?.id === id) close();
  };
  const [moves, setMoves] = useState({});
  const movesRef = useRef({});
  const revisionRef = useRef(revision);
  revisionRef.current = revision;
  const controllers = useRef(new Set());
  useEffect(() => {
    movesRef.current = {}; setMoves({}); dialogGeneration.current++; movingRef.current = null; setMoving(null);
    return () => { for (const controller of controllers.current) controller.abort(); controllers.current.clear(); };
  }, [revision]);
  const record = (id, value) => {
    const next = value ? { ...movesRef.current, [id]: value } : { ...movesRef.current };
    if (!value) delete next[id];
    movesRef.current = next; setMoves(next);
  };
  const current = (captured, controller) => revisionRef.current === captured && !controller.signal.aborted;
  const confirmed = (response, bot, group) => response?.bot?.id === bot.id && typeof response.bot.name === 'string'
    && response.bot.avatar && Object.hasOwn(response.bot, 'group') && sameGroup(response.bot.group, group);
  const move = async (bot, group) => {
    if (!revision || ['pending', 'unknown'].includes(movesRef.current[bot.id]?.status) || sameGroup(bot.group, group)) return;
    const captured = revision;
    const owner = dialogGeneration.current;
    const controller = new AbortController(); controllers.current.add(controller);
    record(bot.id, { status: 'pending', group });
    try {
      const response = await apiRequest(`/api/bots/${encodeURIComponent(bot.id)}/group`, { method: 'POST', body: { group }, revision: captured, signal: controller.signal });
      if (!current(captured, controller)) return;
      if (!confirmed(response, bot, group)) throw unknownError();
      record(bot.id, null); onUpdated(response.bot, response.cacheWarning);
      closeOwnedDialog(owner, bot.id);
    } catch (error) {
      if (!current(captured, controller)) return;
      const uncertain = !error.status || error.code === 'UPDATE_OUTCOME_UNKNOWN' || error.status >= 500 || (error.status >= 200 && error.status < 300);
      record(bot.id, { group, status: uncertain ? 'unknown' : 'failed', error: uncertain ? unknownError() : error });
      if (dialogGeneration.current === owner && (!movingRef.current || movingRef.current.id === bot.id)) {
        movingRef.current = bot; setMoving(bot);
      }
      onBusinessError(error, captured);
    } finally { controllers.current.delete(controller); }
  };
  const check = async bot => {
    const pending = movesRef.current[bot.id];
    if (!revision || pending?.status !== 'unknown') return;
    const captured = revision;
    const owner = dialogGeneration.current;
    const controller = new AbortController(); controllers.current.add(controller);
    record(bot.id, { ...pending, status: 'pending' });
    try {
      const response = await apiRequest(`/api/bots/${encodeURIComponent(bot.id)}/group/check`, { method: 'POST', body: { group: pending.group }, revision: captured, signal: controller.signal });
      if (!current(captured, controller)) return;
      if (response?.bot?.id === bot.id && response.archived === true) {
        record(bot.id, null); onArchived(bot.id); closeOwnedDialog(owner, bot.id); return;
      }
      if (response?.confirmed !== true || response?.archived !== false || !confirmed(response, bot, pending.group)) {
        record(bot.id, { ...pending, error: new ApiError('UPDATE_OUTCOME_UNKNOWN', '尚未确认目标分组，请稍后再次核对；不会自动重发移动', { status: 502 }) });
        return;
      }
      record(bot.id, null); onUpdated(response.bot, response.cacheWarning); closeOwnedDialog(owner, bot.id);
    } catch (error) {
      if (!current(captured, controller)) return;
      record(bot.id, { ...pending, error: new ApiError('UPDATE_OUTCOME_UNKNOWN', `无法核对分组：${error.message}`, { status: 502 }) });
      onBusinessError(error, captured);
    } finally { controllers.current.delete(controller); }
  };
  const state = moving ? moves[moving.id] : null;
  return { moving, open, close, move, check,
    busy: state?.status === 'pending', error: state?.error,
    unknown: state?.status === 'unknown' || (state?.status === 'pending' && Boolean(state.error)),
    movingIds: Object.keys(moves).filter(id => ['pending', 'unknown'].includes(moves[id].status)) };
}
