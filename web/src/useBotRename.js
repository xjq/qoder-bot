import { useEffect, useRef, useState } from 'react';
import { apiRequest, ApiError } from './api.js';
import { AVATAR_COLORS, AVATAR_SHAPES } from './avatar.js';

const unknownError = () => new ApiError('UPDATE_OUTCOME_UNKNOWN', '重命名结果待确认，请核对目标名字；不会自动重发', { status: 502 });
const confirmedBot = (bot, id, name) => bot?.id === id && bot.name === name
  && AVATAR_SHAPES.includes(bot.avatar?.shape) && AVATAR_COLORS.includes(bot.avatar?.color)
  && Object.hasOwn(bot, 'group') && (bot.group === null || (typeof bot.group?.id === 'string' && typeof bot.group?.name === 'string'))
  && (!Object.hasOwn(bot, 'welcomeEnabled') || typeof bot.welcomeEnabled === 'boolean');

export function useBotRename(revision, onUpdated, onBusinessError, onArchived, blockedIds = []) {
  const [editing, setEditing] = useState(null);
  const editingRef = useRef(null);
  const [renames, setRenames] = useState({});
  const renamesRef = useRef({});
  const revisionRef = useRef(revision);
  revisionRef.current = revision;
  const blockedRef = useRef(blockedIds);
  blockedRef.current = blockedIds;
  const controllers = useRef(new Set());
  useEffect(() => {
    editingRef.current = null; setEditing(null); renamesRef.current = {}; setRenames({});
    return () => { for (const controller of controllers.current) controller.abort(); controllers.current.clear(); };
  }, [revision]);
  const edit = value => { editingRef.current = value; setEditing(value); };
  const record = (id, value) => {
    const next = value ? { ...renamesRef.current, [id]: value } : { ...renamesRef.current };
    if (!value) delete next[id];
    renamesRef.current = next; setRenames(next);
  };
  const locked = id => blockedRef.current.includes(id) || ['pending', 'unknown'].includes(renamesRef.current[id]?.status);
  const current = (captured, controller) => revisionRef.current === captured && !controller.signal.aborted;
  const open = bot => {
    if (!revision || revisionRef.current !== revision || locked(bot.id)) return;
    const previous = Object.hasOwn(renamesRef.current, bot.id) ? renamesRef.current[bot.id] : null;
    edit({ bot, name: previous?.name ?? bot.name, error: null });
  };
  const change = name => { if (editingRef.current) edit({ ...editingRef.current, name, error: null }); };
  const cancel = () => edit(null);
  const save = async (bot, explicit = false) => {
    const editor = editingRef.current;
    if (!editor || editor.bot.id !== bot.id || !revision || revisionRef.current !== revision || locked(bot.id)) return;
    const name = editor.name.trim();
    if (!name || [...name].length > 100 || !editor.name.isWellFormed() || /\p{Cc}/u.test(editor.name)) {
      edit({ ...editor, error: new ApiError('INVALID_INPUT', '名字不能为空，最多100个Unicode字符，且不能包含控制字符或无效字符') });
      return;
    }
    edit(null);
    const previous = renamesRef.current[bot.id];
    if (name === bot.name) { record(bot.id, null); return; }
    if (!explicit && previous?.status === 'failed') { record(bot.id, { ...previous, name }); return; }
    const captured = revision;
    const controller = new AbortController(); controllers.current.add(controller);
    record(bot.id, { status: 'pending', name });
    try {
      const response = await apiRequest(`/api/bots/${encodeURIComponent(bot.id)}/name`, { method: 'POST', body: { name }, revision: captured, signal: controller.signal });
      if (!current(captured, controller)) return;
      if (!confirmedBot(response?.bot, bot.id, name)) throw unknownError();
      record(bot.id, null); onUpdated(response.bot, response.cacheWarning);
    } catch (error) {
      if (!current(captured, controller)) return;
      const uncertain = !error.status || error.code === 'UPDATE_OUTCOME_UNKNOWN' || error.status >= 500 || (error.status >= 200 && error.status < 300);
      record(bot.id, { status: uncertain ? 'unknown' : 'failed', name, error: uncertain ? unknownError() : error });
      onBusinessError(error, captured);
    } finally { controllers.current.delete(controller); }
  };
  const check = async bot => {
    const pending = renamesRef.current[bot.id];
    if (!revision || revisionRef.current !== revision || pending?.status !== 'unknown') return;
    const captured = revision;
    const controller = new AbortController(); controllers.current.add(controller);
    record(bot.id, { ...pending, status: 'pending' });
    try {
      const response = await apiRequest(`/api/bots/${encodeURIComponent(bot.id)}/name/check`, { method: 'POST', body: { name: pending.name }, revision: captured, signal: controller.signal });
      if (!current(captured, controller)) return;
      if (response?.bot?.id === bot.id && response.archived === true) {
        record(bot.id, null); onArchived(bot.id); return;
      }
      if (response?.confirmed !== true || response?.archived !== false || !confirmedBot(response.bot, bot.id, pending.name)) {
        record(bot.id, { ...pending, error: new ApiError('UPDATE_OUTCOME_UNKNOWN', '尚未确认目标名字，请稍后再次核对；不会自动重发重命名', { status: 502 }) });
        return;
      }
      record(bot.id, null); onUpdated(response.bot, response.cacheWarning);
    } catch (error) {
      if (!current(captured, controller)) return;
      record(bot.id, { ...pending, error: new ApiError('UPDATE_OUTCOME_UNKNOWN', `无法核对重命名：${error.message}`, { status: 502 }) });
      onBusinessError(error, captured);
    } finally { controllers.current.delete(controller); }
  };
  return { editing, renames, open, change, cancel, save, check, blockedIds,
    pendingIds: Object.keys(renames).filter(id => ['pending', 'unknown'].includes(renames[id].status)) };
}
