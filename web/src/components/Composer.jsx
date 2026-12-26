import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpIcon, PaperclipIcon, PlusIcon } from '../dsbot-ui/icons.jsx';
import { BotAvatar } from './BotAvatar.jsx';
import { insertMention, matchMembers, mentionQuery } from '../group-chat.js';

const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,.txt,.md,.csv,.json,.xml,.yaml,.yml,.toml,.ini,.conf,.cfg,.env,.log,.html,.htm,.css,.scss,.less,.js,.jsx,.ts,.tsx,.vue,.svelte,.py,.go,.rs,.java,.kt,.scala,.c,.cpp,.cc,.h,.hpp,.rb,.php,.swift,.r,.lua,.pl,.sh,.bash,.zsh,.fish,.ps1,.sql,.graphql,.gql,.proto,.dockerfile,.makefile,.gitignore,.editorconfig,.eslintrc,.prettierrc,.tex,.rst,.adoc,.org,.svg,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip,.tar,.gz,.7z,.rar,.mp3,.wav,.m4a,.flac,.ogg,.mp4,.mov,.avi,.mkv,.webm,.epub';
const ERROR_TEXT = { FILE_TOO_LARGE: '附件超过大小限制', FILE_TYPE_UNSUPPORTED: '不支持的附件类型' };

export function Composer({ draft, onDraft, onSend, onCancel, ready, busy, canceling, attachments = [], onAttach, onRemoveAttachment, attachError, members = [], mentions = [], onMentions }) {
  const composing = useRef(false);
  const field = useRef(null);
  const picker = useRef(null);
  const menuTrigger = useRef(null);
  const menuPanel = useRef(null);
  const caret = useRef(null);
  const [mention, setMention] = useState(null);
  const [active, setActive] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const disabled = !ready || canceling;
  useLayoutEffect(() => {
    const element = field.current;
    element.style.height = 'auto';
    element.style.height = `${element.scrollHeight}px`;
    if (caret.current !== null) {
      element.focus();
      element.setSelectionRange(caret.current, caret.current);
      caret.current = null;
    }
  }, [draft]);
  useEffect(() => { if (disabled) setMenuOpen(false); }, [disabled]);
  useEffect(() => {
    if (!menuOpen) return undefined;
    const onPointerDown = event => {
      if (menuTrigger.current?.contains(event.target) || menuPanel.current?.contains(event.target)) return;
      setMenuOpen(false);
    };
    const onKeyDown = event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setMenuOpen(false);
      menuTrigger.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);
  const choices = mention ? matchMembers(members, mention.query) : [];
  const highlighted = choices.length ? Math.min(active, choices.length - 1) : 0;
  const syncMention = element => {
    if (!members.length || composing.current) { setMention(null); return; }
    const range = mentionQuery(element.value, element.selectionStart);
    if (!range || range.query !== mention?.query) setActive(0);
    setMention(range);
  };
  const pick = member => {
    if (!mention || !member) return;
    const next = insertMention(draft, mention, member.name);
    caret.current = next.caret;
    onDraft(next.draft);
    onMentions?.([...mentions.filter(entry => entry.botId !== member.botId), { botId: member.botId, name: member.name }]);
    setMention(null);
  };
  const canSend = ready && !busy && !canceling && (draft.trim().length > 0 || attachments.length > 0)
    && draft.trim().length <= 20000 && !attachError && attachments.every(attachment => !attachment.error);
  const keyDown = event => {
    if (mention && choices.length) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        setActive((highlighted + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length);
        return;
      }
      if (event.key === 'Escape') { event.preventDefault(); setMention(null); return; }
      if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey && !composing.current && !event.nativeEvent.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        pick(choices[highlighted]);
        return;
      }
    }
    if (event.key !== 'Enter' || event.shiftKey || composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (canSend) void onSend();
  };
  const attachFiles = files => { if (files?.length && onAttach) onAttach([...files]); };
  const attachmentError = attachError || attachments.map(attachment => attachment.error).find(Boolean) || null;
  return <div className="dsb-composer-root"><div className="dsb-composer-wrap">
    {attachments.length > 0 && <div className="qb-attach-row">{attachments.map(attachment =>
      <span key={attachment.id} className="qb-attach-chip" data-error={attachment.error || undefined}>
        {attachment.previewUrl ? <img className="qb-attach-thumb" src={attachment.previewUrl} alt="" /> : null}
        <span className="qb-attach-name">{attachment.name}</span>
        <button type="button" className="qb-attach-remove" aria-label={`移除 ${attachment.name}`} onClick={() => onRemoveAttachment(attachment.id)}>×</button>
      </span>)}</div>}
    <div className="dsb-composer" data-composer-card="" data-multiline={draft.includes('\n') || undefined}
      onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); attachFiles(event.dataTransfer.files); }}>
      {mention && choices.length > 0 && <div className="qb-mention-pop" id="qb-mention-list" role="listbox" aria-label="选择群成员" onMouseDown={event => event.preventDefault()}>
        {choices.map((member, index) => <div key={member.botId} role="option" aria-selected={index === highlighted} className="qb-mention-option" data-active={index === highlighted || undefined} data-archived={member.archived || undefined} onClick={() => pick(member)}>
          <BotAvatar avatar={member.avatar} size={20} label={`${member.name}头像`} /><span className="qb-mention-name">{member.name}</span>{member.archived && <span className="qb-speaker-archived">已归档</span>}
        </div>)}
      </div>}
      {menuOpen && <div ref={menuPanel} className="qb-attach-menu" id="qb-attach-menu" role="menu" aria-label="输入操作">
        <button type="button" role="menuitem" className="qb-attach-item" onClick={() => { setMenuOpen(false); picker.current.click(); }}>
          <span className="qb-attach-item-icon"><PaperclipIcon /></span>
          <span>添加附件</span>
        </button>
      </div>}
      <div className="qb-composer-leading">
        <button ref={menuTrigger} type="button" className="qb-attach-btn" aria-label="更多操作" aria-haspopup="menu" aria-expanded={menuOpen} aria-controls={menuOpen ? 'qb-attach-menu' : undefined} disabled={disabled} onClick={() => setMenuOpen(open => !open)}>
          <PlusIcon />
        </button>
        <input ref={picker} type="file" multiple hidden accept={ACCEPT} onChange={event => { attachFiles(event.target.files); event.target.value = ''; }} />
      </div>
      <div className="dsb-composer-input" data-input-scroll=""><textarea ref={field} data-composer-input="" aria-label="消息" placeholder="输入消息…" value={draft}
        aria-expanded={mention && choices.length ? true : undefined} aria-controls={mention && choices.length ? 'qb-mention-list' : undefined}
        onChange={event => { onDraft(event.target.value); syncMention(event.target); }} onKeyDown={keyDown}
        onKeyUp={event => { if (!['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(event.key)) syncMention(event.target); }}
        onClick={event => syncMention(event.target)} onBlur={() => setMention(null)}
        onPaste={event => { if (event.clipboardData?.files?.length) { event.preventDefault(); attachFiles(event.clipboardData.files); } }}
        onCompositionStart={() => { composing.current = true; setMention(null); }} onCompositionEnd={event => { composing.current = false; syncMention(event.target); }} disabled={disabled} rows={1} /></div>
      <div className="dsb-composer-trailing">{busy || canceling
        ? <button type="button" className="qb-stop" aria-label={canceling ? '正在打断' : '打断对话'} disabled={disabled} onClick={() => void onCancel()}><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="2" width="8" height="8" rx="2" fill="currentColor" /></svg>{canceling ? '正在打断' : '打断对话'}</button>
        : <button type="button" className="dsb-send" aria-label="发送" disabled={!canSend} onClick={() => void onSend()}><ArrowUpIcon /></button>}</div>
    </div>{draft.trim().length > 20000 && <p role="alert" className="qb-error">消息最多 20000 字符</p>}{attachmentError && <p role="alert" className="qb-error">{ERROR_TEXT[attachmentError] || attachmentError}</p>}<p className="qb-composer-note">Enter 发送 · Shift+Enter 换行</p></div></div>;
}