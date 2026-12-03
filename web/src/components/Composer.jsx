import { useLayoutEffect, useRef } from 'react';
import { ArrowUpIcon } from '../dsbot-ui/icons.jsx';

const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,.txt,.md,.csv,.json,.xml,.yaml,.yml,.toml,.ini,.conf,.cfg,.env,.log,.html,.htm,.css,.scss,.less,.js,.jsx,.ts,.tsx,.vue,.svelte,.py,.go,.rs,.java,.kt,.scala,.c,.cpp,.cc,.h,.hpp,.rb,.php,.swift,.r,.lua,.pl,.sh,.bash,.zsh,.fish,.ps1,.sql,.graphql,.gql,.proto,.dockerfile,.makefile,.gitignore,.editorconfig,.eslintrc,.prettierrc,.tex,.rst,.adoc,.org,.svg,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip,.tar,.gz,.7z,.rar,.mp3,.wav,.m4a,.flac,.ogg,.mp4,.mov,.avi,.mkv,.webm,.epub';
const ERROR_TEXT = { FILE_TOO_LARGE: '附件超过大小限制', FILE_TYPE_UNSUPPORTED: '不支持的附件类型' };

export function Composer({ draft, onDraft, onSend, onCancel, ready, busy, canceling, attachments = [], onAttach, onRemoveAttachment, attachError }) {
  const composing = useRef(false);
  const field = useRef(null);
  const picker = useRef(null);
  useLayoutEffect(() => {
    const element = field.current;
    element.style.height = 'auto';
    element.style.height = `${element.scrollHeight}px`;
  }, [draft]);
  const canSend = ready && !busy && !canceling && (draft.trim().length > 0 || attachments.length > 0)
    && draft.trim().length <= 20000 && !attachError && attachments.every(attachment => !attachment.error);
  const keyDown = event => {
    if (event.key !== 'Enter' || event.shiftKey || composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (canSend) void onSend();
  };
  const attachable = globalThis.qoderbot === undefined;
  const attachFiles = files => { if (attachable && files?.length && onAttach) onAttach([...files]); };
  const attachmentError = attachError || attachments.map(attachment => attachment.error).find(Boolean) || null;
  return <div className="dsb-composer-root"><div className="dsb-composer-wrap">
    {attachable && <div className="qb-attach-bar">
      <button type="button" className="qb-attach-btn" aria-label="添加附件" disabled={!ready || canceling} onClick={() => picker.current.click()}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 015.66 5.66l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48" /></svg>
      </button>
      <input ref={picker} type="file" multiple hidden accept={ACCEPT} onChange={event => { attachFiles(event.target.files); event.target.value = ''; }} />
      {attachments.length > 0 && <div className="qb-attach-row">{attachments.map(attachment =>
        <span key={attachment.id} className="qb-attach-chip" data-error={attachment.error || undefined}>
          {attachment.previewUrl ? <img className="qb-attach-thumb" src={attachment.previewUrl} alt="" /> : null}
          <span className="qb-attach-name">{attachment.name}</span>
          <button type="button" className="qb-attach-remove" aria-label={`移除 ${attachment.name}`} onClick={() => onRemoveAttachment(attachment.id)}>×</button>
        </span>)}</div>}
    </div>}
    <div className="dsb-composer" data-composer-card="" data-multiline={draft.includes('\n') || undefined}
      onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); attachFiles(event.dataTransfer.files); }}>
    <div className="dsb-composer-input" data-input-scroll=""><textarea ref={field} data-composer-input="" aria-label="消息" placeholder="输入消息…" value={draft} onChange={event => onDraft(event.target.value)} onKeyDown={keyDown} onPaste={event => { if (event.clipboardData?.files?.length) { event.preventDefault(); attachFiles(event.clipboardData.files); } }} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} disabled={!ready || canceling} rows={1} /></div>
    <div className="dsb-composer-trailing">{busy || canceling
      ? <button type="button" className="qb-stop" aria-label={canceling ? '正在打断' : '打断对话'} disabled={!ready || canceling} onClick={() => void onCancel()}><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="2" width="8" height="8" rx="2" fill="currentColor" /></svg>{canceling ? '正在打断' : '打断对话'}</button>
      : <button type="button" className="dsb-send" aria-label="发送" disabled={!canSend} onClick={() => void onSend()}><ArrowUpIcon /></button>}</div>
  </div>{draft.trim().length > 20000 && <p role="alert" className="qb-error">消息最多 20000 字符</p>}{attachmentError && <p role="alert" className="qb-error">{ERROR_TEXT[attachmentError] || attachmentError}</p>}<p className="qb-composer-note">Enter 发送 · Shift+Enter 换行</p></div></div>;
}