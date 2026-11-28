import { useRef } from 'react';
import { Dialog } from './Dialog.jsx';

export function DeleteBotDialog({ bot, busy, error, onConfirm, onClose, onCheck }) {
  const cancel = useRef(null);
  return <Dialog title="删除 Bot" onClose={onClose} busy={busy} initialFocus={cancel}>
    <p>将归档云端 Bot「{bot.name}」，保留聊天历史。</p>
    <p className="qb-note">运行中的 Bot 不能删除。此操作不会打断任务或删除会话。</p>
    {error && <p role="alert" className="qb-error">{error.message}</p>}
    {error?.code === 'DELETE_OUTCOME_UNKNOWN' && onCheck && <button type="button" className="qb-secondary" disabled={busy} onClick={() => void onCheck()}>核对归档状态</button>}
    <div className="qb-dialog-actions"><button ref={cancel} type="button" className="qb-secondary" disabled={busy} onClick={onClose}>取消</button><button type="button" className="qb-danger-button" disabled={busy || error?.code === 'DELETE_OUTCOME_UNKNOWN'} onClick={() => void onConfirm()}>{busy ? '正在删除' : '确认删除'}</button></div>
  </Dialog>;
}
