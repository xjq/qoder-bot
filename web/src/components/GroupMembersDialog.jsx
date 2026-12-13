import { useEffect, useState } from 'react';
import { GROUP_MEMBERS_MAX, memberCandidates, memberLabel, sameIdSet, toggleMember } from '../group-chat.js';
import { BotAvatar } from './BotAvatar.jsx';
import { Dialog } from './Dialog.jsx';

// C161: declarative full-set member management over the authoritative roster (v16).
// Archived members keep their history and badge but cannot enter a submitted target set.
export function GroupMembersDialog({ bot, roster, rosterLoading, rosterError, bots = [], nextPage, loading, onLoadMore, onUpdate, onCheck, onClose, onRetryRoster, busy, error, unknown }) {
  const [selected, setSelected] = useState([]);
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    setSelected(Array.isArray(roster) ? roster.filter(member => !member.archived).map(member => member.botId) : []);
    setTouched(false);
  }, [roster]);
  const rosterIds = Array.isArray(roster) ? roster.map(member => member.botId) : [];
  const current = Array.isArray(roster) ? roster.filter(member => !member.archived) : [];
  const archived = Array.isArray(roster) ? roster.filter(member => member.archived) : [];
  const candidates = memberCandidates(bots).filter(candidate => !rosterIds.includes(candidate.id));
  // Archived members cannot enter a submitted set, so "dirty" needs an explicit user edit:
  // merely opening the dialog must never look like a pending removal of archived members.
  const dirty = touched && Array.isArray(roster) && !sameIdSet(selected, rosterIds);
  const valid = selected.length >= 1 && selected.length <= GROUP_MEMBERS_MAX;
  const toggle = botId => { setTouched(true); setSelected(toggleMember(selected, botId)); };
  const submit = event => {
    event.preventDefault();
    if (!dirty || !valid || busy || unknown || !Array.isArray(roster)) return;
    void onUpdate(bot, selected);
  };
  return <Dialog title="群成员" onClose={onClose} busy={busy} className="qb-create-dialog">
    <form className="qb-form" onSubmit={submit}>
      <p className="qb-note">「{bot.name}」的成员变更只对之后新建的会话生效；当前会话沿用创建时的成员快照，不会被重建或打断。</p>
      {rosterLoading && <p className="qb-note" role="status">正在读取云端群成员名录…</p>}
      {rosterError && <><p role="alert" className="qb-error">{rosterError.message}</p><button type="button" className="qb-secondary" disabled={busy} onClick={() => onRetryRoster?.()}>重新读取名录</button></>}
      {Array.isArray(roster) && <>
        <div className="qb-member-block">
          <span className="bt-field-label">当前成员（{selected.length}/{GROUP_MEMBERS_MAX}）</span>
          <div className="qb-member-choices" role="group" aria-label="当前群成员">
            {!current.length && <p className="qb-note">名录中没有可提交的活跃成员。</p>}
            {current.map(member => <label key={member.botId} className="qb-member-choice">
              <input type="checkbox" aria-label={`保留成员 ${memberLabel(member)}`} checked={selected.includes(member.botId)} disabled={busy || unknown} onChange={() => toggle(member.botId)} />
              <BotAvatar avatar={member.avatar} size={24} label={`${memberLabel(member)}头像`} /><span className="qb-member-name">{memberLabel(member)}</span>
            </label>)}
          </div>
        </div>
        {archived.length > 0 && <div className="qb-member-block">
          <span className="bt-field-label">已归档成员</span>
          <div className="qb-member-choices" role="group" aria-label="已归档群成员">
            {archived.map(member => <div key={member.botId} className="qb-member-choice" data-archived="true">
              <BotAvatar avatar={member.avatar} size={24} label={`${memberLabel(member)}头像`} /><span className="qb-member-name">{memberLabel(member)}</span><span className="qb-speaker-archived">已归档</span>
            </div>)}
          </div>
          <p className="qb-note">已归档成员保留历史发言，但不能计入新的成员集合；提交变更会同时把它们移出名录。</p>
        </div>}
        <div className="qb-member-block">
          <span className="bt-field-label">添加成员</span>
          <div className="qb-member-choices" role="group" aria-label="可添加的 Bot">
            {!candidates.length && <p className="qb-note">没有其它可添加的普通 Bot。</p>}
            {candidates.map(candidate => <label key={candidate.id} className="qb-member-choice">
              <input type="checkbox" aria-label={`添加成员 ${candidate.name}`} checked={selected.includes(candidate.id)} disabled={busy || unknown} onChange={() => toggle(candidate.id)} />
              <BotAvatar avatar={candidate.avatar} size={24} label={`${candidate.name}头像`} /><span className="qb-member-name">{candidate.name}</span>
            </label>)}
          </div>
          {nextPage && <button type="button" className="qb-secondary" disabled={loading || busy || unknown} onClick={() => void onLoadMore?.()}>加载更多 Bot</button>}
        </div>
      </>}
      {!valid && Array.isArray(roster) && <p role="alert" className="qb-error">成员需为 1–{GROUP_MEMBERS_MAX} 个不重复的普通 Bot</p>}
      {error && <p role="alert" className="qb-error">{error.message}</p>}
      {unknown && <button type="button" className="qb-secondary" disabled={busy} onClick={() => void onCheck(bot)}>{busy ? '正在核对群成员' : '核对群成员'}</button>}
      {busy && !unknown && <p className="qb-note" role="status">正在更新云端群成员…</p>}
      <div className="qb-dialog-actions">
        <button type="button" className="qb-secondary" disabled={busy} onClick={onClose}>取消</button>
        <button type="submit" className="qb-primary" disabled={!dirty || !valid || busy || unknown || !Array.isArray(roster)}>{busy && !unknown ? '正在保存' : '保存成员'}</button>
      </div>
    </form>
  </Dialog>;
}