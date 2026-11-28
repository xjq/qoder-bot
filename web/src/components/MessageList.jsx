import { useLayoutEffect, useRef } from 'react';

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
    {messages.map(message => message.interrupted && !message.text ? null : message.role === 'user'
      ? <div key={message.id} className="bt-urow" data-message-id={message.id}><div className="bt-ububble"><div className="md_markdown qb-plaintext">{message.text}</div></div></div>
      : <div key={message.id} className="bt-astack" data-message-id={message.id}><div className="bt-msg"><div className="bt-msg-line"><div className="bt-bubble" aria-busy={message.streaming || undefined}><div className="md_markdown qb-plaintext">{message.text || (message.streaming ? '正在生成…' : '')}</div>{message.interrupted && <div className="qb-interrupted">已打断（未确认完整消息）</div>}</div></div></div></div>)}
  </div></div></div>;
}
