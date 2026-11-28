import { useLayoutEffect, useRef } from 'react';
import { ArrowUpIcon } from '../dsbot-ui/icons.jsx';

export function Composer({ draft, onDraft, onSend, onCancel, ready, busy, canceling }) {
  const composing = useRef(false);
  const field = useRef(null);
  useLayoutEffect(() => {
    const element = field.current;
    element.style.height = 'auto';
    element.style.height = `${element.scrollHeight}px`;
  }, [draft]);
  const canSend = ready && !busy && !canceling && draft.trim().length > 0 && draft.trim().length <= 20000;
  const keyDown = event => {
    if (event.key !== 'Enter' || event.shiftKey || composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (canSend) void onSend();
  };
  return <div className="dsb-composer-root"><div className="dsb-composer-wrap"><div className="dsb-composer" data-composer-card="" data-multiline={draft.includes('\n') || undefined}>
    <div className="dsb-composer-input" data-input-scroll=""><textarea ref={field} data-composer-input="" aria-label="消息" placeholder="输入消息…" value={draft} onChange={event => onDraft(event.target.value)} onKeyDown={keyDown} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} disabled={!ready || canceling} rows={1} /></div>
    <div className="dsb-composer-trailing">{busy || canceling
      ? <button type="button" className="qb-stop" aria-label={canceling ? '正在打断' : '打断对话'} disabled={!ready || canceling} onClick={() => void onCancel()}><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="2" width="8" height="8" rx="2" fill="currentColor" /></svg>{canceling ? '正在打断' : '打断对话'}</button>
      : <button type="button" className="dsb-send" aria-label="发送" disabled={!canSend} onClick={() => void onSend()}><ArrowUpIcon /></button>}</div>
  </div>{draft.trim().length > 20000 && <p role="alert" className="qb-error">消息最多 20000 字符</p>}<p className="qb-composer-note">Enter 发送 · Shift+Enter 换行</p></div></div>;
}
