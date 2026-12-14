import { useLayoutEffect, useRef } from 'react';
import { MarkdownView } from './MarkdownView.jsx';
import { BotAvatar } from './BotAvatar.jsx';

export function MessageList({ messages, nextPage, onLoadOlder }) {
  const scroll = useRef(null);
  const pinned = useRef(true);
  const previous = useRef({ first: null, height: 0, top: 0 });
  useLayoutEffect(() => {
    const element = scroll.current;
    const first = messages[0]?.id;
    if (previous.current.first && first !== previous.current.first) element.scrollTop = previous.current.top + element.scrollHeight - previous.current.height;
    else if (pinned.current) element.scrollTop = element.scrollHeight;
    previous.current = { first, height: element.scrollHeight, top: element.scrollTop };
  }, [messages]);
  const moved = () => {
    const element = scroll.current;
    pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 64;
    previous.current.top = element.scrollTop;
    previous.current.height = element.scrollHeight;
  };
  return <div ref={scroll} className="dsb-scroll" onScroll={moved}><div className="dsb-column"><div className="dsb-flow" role="log" aria-label="聊天消息" aria-live="polite">
    {nextPage && <button type="button" className="qb-load-older" onClick={() => void onLoadOlder()}>加载更早消息</button>}
    {!messages.length && <div className="qb-empty-chat">开始你的第一轮对话</div>}
    {messages.map(message => message.interrupted && !message.text && !message.images?.length ? null : message.role === 'user'
      ? <div key={message.id} className="bt-urow" data-message-id={message.id}><div className="bt-ububble">{message.images?.length > 0 && <div className="qb-msg-images">{message.images.map((image, index) => image.data && ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(image.mediaType)
        ? <img key={index} className="qb-msg-image" src={`data:${image.mediaType};base64,${image.data}`} alt="附件图片" />
        : <div key={index} className="qb-img-placeholder">[图片] 离线，同步后可查看</div>)}</div>}{message.text ? <div className="md_markdown qb-plaintext">{message.text}</div> : null}</div></div>
      : <div key={message.id} className="bt-astack" data-message-id={message.id} data-speaker={message.speaker ? 'member' : undefined}>{message.speaker && <div className="qb-speaker" data-archived={message.speaker.archived || undefined}><BotAvatar avatar={message.speaker.avatar} size={20} label={`${message.speaker.name || '成员'}头像`} /><span className="qb-speaker-name">{message.speaker.name || '成员'}</span>{message.speaker.archived && <span className="qb-speaker-archived">已归档</span>}</div>}<div className="bt-msg"><div className="bt-msg-line"><div className="bt-bubble" aria-busy={message.streaming || undefined}><MarkdownView text={message.text || (message.streaming ? '正在生成…' : '')} />{message.interrupted && <div className="qb-interrupted">已打断（未确认完整消息）</div>}</div></div></div></div>)}
  </div></div></div>;
}
