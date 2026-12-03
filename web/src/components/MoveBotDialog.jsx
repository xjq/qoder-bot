import { useRef, useState } from 'react';
import { randomUUID } from '../uuid.js';
import { Dialog } from './Dialog.jsx';

export function MoveBotDialog({ bot, groups, onMove, onCheck, onClose, busy, error, unknown, nextPage, loading, onLoadMore }) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const input = useRef(null);
  const trimmed = name.trim();
  const invalid = !trimmed || [...trimmed].length > 50 || !name.isWellFormed() || /\p{Cc}/u.test(name) || trimmed === '未分组';
  const submit = event => {
    event.preventDefault();
    if (invalid || busy || unknown) return;
    const group = groups.find(item => item.name === trimmed) || { id: randomUUID(), name: trimmed };
    void onMove(bot, group);
  };
  return <Dialog title="移至分组" onClose={onClose}>
    <form className="qb-form" onSubmit={submit}>
      <p className="qb-note">将「{bot.name}」移入分组，不影响当前对话。</p>
      {creating ? <div className="qb-group-name"><label>分组名称<input ref={input} autoFocus value={name} onChange={event => setName(event.target.value)} disabled={busy || unknown} placeholder="例如：工作" /></label>
        <span className="qb-note">1–50 个字符；创建时会同时移入当前 Bot。</span></div>
        : <div className="qb-group-choices">
          <button type="button" className="qb-group-choice" disabled={busy || unknown || !bot.group} onClick={() => void onMove(bot, null)}>移至未分组{!bot.group && <span>当前</span>}</button>
          {groups.map(group => <button type="button" className="qb-group-choice" key={group.id} disabled={busy || unknown || bot.group?.id === group.id} onClick={() => void onMove(bot, group)}>移至 {group.name}{bot.group?.id === group.id && <span>当前</span>}</button>)}
          {nextPage && <button type="button" className="qb-secondary" disabled={loading || busy || unknown} onClick={() => void onLoadMore()}>加载更多 Bot 与分组</button>}
          <button type="button" className="qb-group-choice qb-group-new" disabled={busy || unknown} onClick={() => setCreating(true)}>创建新分组…</button>
        </div>}
      {error && <p role="alert" className="qb-error">{error.message}</p>}
      {unknown && <button type="button" className="qb-secondary" disabled={busy} onClick={() => void onCheck(bot)}>核对分组</button>}
      {busy && <p role="status" className="qb-note">正在更新云端分组…</p>}
      <div className="qb-dialog-actions">
        <button type="button" className="qb-secondary" onClick={onClose}>取消</button>
        {creating && <><button type="button" className="qb-secondary" disabled={busy || unknown} onClick={() => setCreating(false)}>返回</button><button type="submit" className="qb-primary" disabled={invalid || busy || unknown}>创建并移入</button></>}
      </div>
    </form>
  </Dialog>;
}
