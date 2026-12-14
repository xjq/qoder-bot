import { useEffect, useRef, useState } from 'react';
import { DEFAULT_AVATAR } from '../avatar.js';
import { apiRequest } from '../api.js';
import { randomUUID } from '../uuid.js';
import { GROUP_MEMBERS_MAX, memberCandidates, toggleMember, validGroupName } from '../group-chat.js';
import { BotAvatar } from './BotAvatar.jsx';
import { AvatarPicker } from './AvatarPicker.jsx';
import { Dialog } from './Dialog.jsx';

// C161: group creation consumes POST /api/bots/group (v16). No local pseudo group is ever
// kept: an unknown outcome only offers the read-only Bot list check, never a replay.
export function CreateGroupDialog({ revision, bots = [], nextPage, loading, onLoadMore, onCreated, onChecked, onClose, onBusinessError }) {
  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState({ ...DEFAULT_AVATAR });
  const [selected, setSelected] = useState([]);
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
  const candidates = memberCandidates(bots);
  const members = selected.filter(id => candidates.some(bot => bot.id === id));
  const nameOk = validGroupName(name);
  const membersOk = members.length >= 1 && members.length <= GROUP_MEMBERS_MAX;
  const enabled = nameOk && membersOk && !resultUnknown;
  const reset = () => { operation.current = randomUUID(); setError(null); };
  const editName = value => { if (resultUnknown) return; setName(value); reset(); };
  const editAvatar = value => { if (resultUnknown) return; setAvatar(value); reset(); };
  const editMembers = value => { if (resultUnknown) return; setSelected(value); reset(); };
  const checkList = async () => {
    const signal = controller.current?.signal;
    if (!resultUnknown || pending.current || !signal || signal.aborted) return;
    const active = () => controller.current?.signal === signal && !signal.aborted;
    pending.current = true; setBusy(true); setChecking(true);
    try {
      const page = await apiRequest('/api/bots', { revision, signal });
      if (!active()) return;
      onChecked?.(page, revision);
      setError({ code: 'CREATE_OUTCOME_UNKNOWN', message: '已核对 Bot 列表，群聊创建结果仍待确认；不会按同名判断成功或自动重发', retryable: false });
    } catch (failure) {
      if (!active()) return;
      setError({ code: 'CREATE_OUTCOME_UNKNOWN', message: `无法核对 Bot 列表：${failure.message}；群聊创建结果仍待确认`, retryable: false });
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
      const result = await apiRequest('/api/bots/group', { method: 'POST', revision, signal, body: { name: trimmed, avatar, operationId: operation.current, members } });
      if (active()) onCreated(result.bot, result.cacheWarning);
    } catch (failure) {
      if (!active()) return;
      const unknown = !failure.status || failure.status >= 500 || (failure.status >= 200 && failure.status < 300);
      setError(unknown ? { code: 'CREATE_OUTCOME_UNKNOWN', message: '群聊创建结果待确认，请先同步 Bot 列表，勿直接重试', retryable: false } : failure);
      onBusinessError?.(failure, revision);
    } finally { if (active()) { pending.current = false; setBusy(false); } }
  };
  return <Dialog title="新建群聊" onClose={onClose} busy={busy} initialFocus={nameInput} className="qb-create-dialog"><form className="qb-form" onSubmit={submit} onKeyDown={event => { if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault(); }}>
    <div className="bt-create-preview"><BotAvatar avatar={avatar} size={64} /><span className="bt-create-name">{trimmed || '新群聊'}</span></div>
    <label className="bt-field"><span className="bt-field-label">群聊名字</span><input className="bt-input" aria-label="群聊名字" ref={nameInput} value={name} onChange={event => editName(event.target.value)} disabled={busy || resultUnknown} maxLength={100} /></label>
    <AvatarPicker value={avatar} onChange={editAvatar} disabled={busy || resultUnknown} />
    <div className="qb-member-block">
      <span className="bt-field-label">初始成员（{members.length}/{GROUP_MEMBERS_MAX}，至少 1 个）</span>
      <div className="qb-member-choices" role="group" aria-label="选择初始成员">
        {!candidates.length && <p className="qb-note">还没有可选的普通 Bot，请先创建 Bot 再建群。</p>}
        {candidates.map(bot => <label key={bot.id} className="qb-member-choice">
          <input type="checkbox" aria-label={`选择成员 ${bot.name}`} checked={members.includes(bot.id)} disabled={busy || resultUnknown} onChange={() => editMembers(toggleMember(selected, bot.id))} />
          <BotAvatar avatar={bot.avatar} size={24} label={`${bot.name}头像`} /><span className="qb-member-name">{bot.name}</span>
        </label>)}
      </div>
      {nextPage && <button type="button" className="qb-secondary" disabled={loading || busy || resultUnknown} onClick={() => void onLoadMore?.()}>加载更多 Bot</button>}
      <p className="qb-note">只能选择当前账号下未归档的普通 Bot；群聊不能再作为成员。成员变更只对之后新建的会话生效。</p>
    </div>
    {!nameOk && trimmed.length > 0 && <p role="alert" className="qb-error">群名需为 1–100 个字符，且不含控制字符</p>}
    {error && <p role="alert" className="qb-error">{error.message}</p>}
    {resultUnknown && <button type="button" className="qb-secondary" disabled={busy} onClick={() => void checkList()}>{checking ? '正在核对 Bot 列表' : '核对 Bot 列表'}</button>}
    <div className="qb-dialog-actions"><button type="button" className="qb-secondary" disabled={busy} onClick={onClose}>取消</button><button type="submit" className="qb-primary" disabled={busy || !enabled}>{busy && !checking ? '正在创建' : '创建群聊'}</button></div>
  </form></Dialog>;
}