import { useEffect, useRef, useState } from 'react';
import { DEFAULT_AVATAR } from '../avatar.js';
import { buildSystemPrompt, BOT_SYSTEM_TEMPLATE } from '../bot-prompt.js';
import { apiRequest } from '../api.js';
import { randomUUID } from '../uuid.js';
import { BotAvatar } from './BotAvatar.jsx';
import { AvatarPicker } from './AvatarPicker.jsx';
import { Dialog } from './Dialog.jsx';

export function CreateBotDialog({ revision, onCreated, onChecked, onClose, onBusinessError, template = BOT_SYSTEM_TEMPLATE }) {
  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState({ ...DEFAULT_AVATAR });
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState(null);
  const pending = useRef(false);
  const operation = useRef(randomUUID());
  const nameInput = useRef(null);
  const controller = useRef(null);
  useEffect(() => {
    const current = new AbortController();
    controller.current = current;
    return () => current.abort();
  }, []);
  const trimmed = name.trim();
  const resultUnknown = error?.code?.endsWith('OUTCOME_UNKNOWN');
  const enabled = trimmed.length > 0 && trimmed.length <= 100 && typeof template === 'string' && !!template.trim() && !resultUnknown;
  const editName = value => { if (resultUnknown) return; setName(value); operation.current = randomUUID(); setError(null); };
  const editAvatar = value => { if (resultUnknown) return; setAvatar(value); operation.current = randomUUID(); setError(null); };
  const checkList = async () => {
    const signal = controller.current?.signal;
    if (!resultUnknown || pending.current || !signal || signal.aborted) return;
    const active = () => controller.current?.signal === signal && !signal.aborted;
    pending.current = true; setBusy(true); setChecking(true);
    try {
      const page = await apiRequest('/api/bots', { revision, signal });
      if (!active()) return;
      onChecked?.(page, revision);
      setError({ code: 'CREATE_OUTCOME_UNKNOWN', message: '已核对 Bot 列表，创建结果仍待确认；不会按同名判断成功或自动重发', retryable: false });
    } catch (failure) {
      if (!active()) return;
      setError({ code: 'CREATE_OUTCOME_UNKNOWN', message: `无法核对 Bot 列表：${failure.message}；创建结果仍待确认`, retryable: false });
      onBusinessError?.(failure, revision);
    } finally { if (active()) { pending.current = false; setBusy(false); setChecking(false); } }
  };
  const submit = async event => {
    event.preventDefault();
    const signal = controller.current?.signal;
    if (!enabled || pending.current || event.nativeEvent.isComposing || !signal || signal.aborted) return;
    const active = () => controller.current?.signal === signal && !signal.aborted;
    pending.current = true; setBusy(true); setError(null);
    try {
      const result = await apiRequest('/api/bots', { method: 'POST', revision, signal, body: { name: trimmed, avatar, system: buildSystemPrompt(trimmed, template), operationId: operation.current } });
      if (active()) onCreated(result.bot, result.cacheWarning, result);
    } catch (failure) {
      if (!active()) return;
      const unknown = !failure.status || failure.status >= 500 || (failure.status >= 200 && failure.status < 300);
      const next = unknown ? { code: 'CREATE_OUTCOME_UNKNOWN', message: '创建结果待确认，请先同步 Bot 列表，勿直接重试', retryable: false } : failure;
      setError(next);
      onBusinessError?.(failure, revision);
    } finally { if (active()) { pending.current = false; setBusy(false); } }
  };
  return <Dialog title="新建 Bot" onClose={onClose} busy={busy} initialFocus={nameInput} className="qb-create-dialog"><form className="qb-form" onSubmit={submit} onKeyDown={event => { if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault(); }}>
    <div className="bt-create-preview"><BotAvatar avatar={avatar} size={64} /><span className="bt-create-name">{trimmed || '新 Bot'}</span></div>
    <label className="bt-field"><span className="bt-field-label">Bot名字</span><input className="bt-input" aria-label="Bot名字" ref={nameInput} value={name} onChange={event => editName(event.target.value)} disabled={busy || resultUnknown} maxLength={100} /></label>
    <AvatarPicker value={avatar} onChange={editAvatar} disabled={busy || resultUnknown} />
    {typeof template !== 'string' && <p role="status" className="qb-note">固定提示词尚未配置</p>}
    {error && <p role="alert" className="qb-error">{error.message}</p>}
    {resultUnknown && <button type="button" className="qb-secondary" disabled={busy} onClick={() => void checkList()}>{checking ? '正在核对 Bot 列表' : '核对 Bot 列表'}</button>}
    <div className="qb-dialog-actions"><button type="button" className="qb-secondary" disabled={busy} onClick={onClose}>取消</button><button type="submit" className="qb-primary" disabled={busy || !enabled}>{busy && !checking ? '正在创建' : '创建'}</button></div>
  </form></Dialog>;
}
