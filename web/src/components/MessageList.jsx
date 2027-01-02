import { Fragment, useLayoutEffect, useRef } from 'react';
import { MarkdownView } from './MarkdownView.jsx';
import { BotAvatar } from './BotAvatar.jsx';

// Issue #149: sanitized status of the GitHub calls of one turn. Only fixed texts are shown:
// tool input, result payloads and raw error text never reach the client.
const ACTIVITY_TEXT = {
  running: '正在调用 GitHub…',
  pending_confirmation: 'GitHub 操作待确认',
  completed: '已调用 GitHub',
  auth_invalid: 'GitHub 令牌无效或已过期',
  repo_forbidden: '无权访问该仓库或仓库不存在，请确认授权范围',
  service_unavailable: 'GitHub 服务暂不可用，稍后可重试，当前仍可正常聊天',
};
export function mcpActivityText(activity) {
  return activity.status === 'failed' ? ACTIVITY_TEXT[activity.errorCategory] ?? ACTIVITY_TEXT.service_unavailable : ACTIVITY_TEXT[activity.status];
}
export function McpActivityRow({ activities, onOpenMcp }) {
  if (!activities.length) return null;
  return <div className="qb-mcp-activity" role="status">
    {activities.map(activity => <span key={activity.callId} className="qb-mcp-chip" data-status={activity.status} data-error={activity.errorCategory ?? undefined}>
      {mcpActivityText(activity)}
      {activity.status === 'failed' && activity.errorCategory === 'auth_invalid' && onOpenMcp
        ? <button type="button" className="qb-props-link" onClick={onOpenMcp}>前往 MCP 市场</button> : null}
    </span>)}
  </div>;
}

// v22: outcome of one message this Bot relayed to another Bot. A compact status line, not a
// bubble: the Bot's own confirmation reply above is the durable record.
function RelayStrip({ item, onViewBot, onCheckRelay }) {
  const name = item.target?.name || '目标 Bot';
  const httpBff = globalThis.qoderbot === undefined;
  return <div className="qb-relay-strip" data-status={item.status} role="status">
    {item.target && <BotAvatar avatar={item.target.avatar} size={18} label="" />}
    {item.status === 'sent' && <span className="qb-relay-text">已发送给 {name} · 「{item.preview}」</span>}
    {item.status === 'failed' && <span className="qb-relay-text">未能发送给 {name} · {item.error?.message}</span>}
    {item.status === 'unknown' && <span className="qb-relay-text">发往 {name} 的结果待确认</span>}
    {item.status === 'sent' && item.target && <button type="button" className="qb-relay-action" onClick={() => void onViewBot(item.target.botId)}>查看对话</button>}
    {item.status === 'unknown' && item.target && httpBff
      && <button type="button" className="qb-relay-action" disabled={item.checking} onClick={() => void onCheckRelay(item)}>{item.checking ? '正在核对' : '核对结果'}</button>}
  </div>;
}

export function MessageList({ messages, nextPage, onLoadOlder, mcpActivities = [], onOpenMcp = null, relayResults = [], onViewBot = () => {}, onCheckRelay = () => {} }) {
  // Each MCP activity is anchored to the message of its turn; one turn may hold several calls.
  const mcpAnchored = new Map();
  for (const activity of mcpActivities) {
    const key = activity.afterEventId ?? null;
    if (!mcpAnchored.has(key)) mcpAnchored.set(key, []);
    mcpAnchored.get(key).push(activity);
  }
  const mcpRow = key => <McpActivityRow key={`mcp:${key ?? 'start'}`} activities={mcpAnchored.get(key) ?? []} onOpenMcp={onOpenMcp} />;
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
  // Each outcome is drawn right after the message that was last when it arrived; one without
  // such an anchor (older history not loaded) is drawn at the end.
  const anchored = new Map();
  const trailing = [];
  for (const item of relayResults) {
    if (item.afterMessageId && messages.some(message => message.id === item.afterMessageId)) {
      anchored.set(item.afterMessageId, [...(anchored.get(item.afterMessageId) ?? []), item]);
    } else trailing.push(item);
  }
  const strips = messageId => (anchored.get(messageId) ?? []).map(item =>
    <RelayStrip key={`relay:${item.eventId}`} item={item} onViewBot={onViewBot} onCheckRelay={onCheckRelay} />);
  const moved = () => {
    const element = scroll.current;
    pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 64;
    previous.current.top = element.scrollTop;
    previous.current.height = element.scrollHeight;
  };
  return <div ref={scroll} className="dsb-scroll" onScroll={moved}><div className="dsb-column"><div className="dsb-flow" role="log" aria-label="聊天消息" aria-live="polite">
    {nextPage && <button type="button" className="qb-load-older" onClick={() => void onLoadOlder()}>加载更早消息</button>}
    {!messages.length && <div className="qb-empty-chat">开始你的第一轮对话</div>}
    {mcpAnchored.has(null) && mcpRow(null)}
    {messages.map(message => <Fragment key={message.id}>
      {message.interrupted && !message.text && !message.images?.length ? null : message.role === 'user' && message.sender?.kind === 'bot'
        // v22: a turn relayed from another Bot. It entered this conversation as a user turn, so it
        // keeps plain-text rendering, with an origin header instead of the right-hand user bubble.
        ? <div className="qb-relay-in-row" data-message-id={message.id} data-sender="bot">
          <div className="qb-speaker" data-archived={message.sender.archived || undefined}><BotAvatar avatar={message.sender.avatar} size={20} label="" /><span className="qb-speaker-name">来自 {message.sender.name}</span>{message.sender.archived && <span className="qb-speaker-archived">已归档</span>}</div>
          <div className="qb-relay-in-bubble">{message.images?.length > 0 && <div className="qb-msg-images">{message.images.map((image, index) => image.data && ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(image.mediaType)
            ? <img key={index} className="qb-msg-image" src={`data:${image.mediaType};base64,${image.data}`} alt="附件图片" />
            : <div key={index} className="qb-img-placeholder">[图片] 离线，同步后可查看</div>)}</div>}{message.text ? <div className="md_markdown qb-plaintext">{message.text}</div> : null}</div>
          {strips(message.id)}
        </div>
        : message.role === 'user'
        // The outcome line follows the instruction message, before the Bot's confirmation reply;
        // the human message's own row and DOM are untouched.
        ? <><div className="bt-urow" data-message-id={message.id}><div className="bt-ububble">{message.images?.length > 0 && <div className="qb-msg-images">{message.images.map((image, index) => image.data && ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(image.mediaType)
          ? <img key={index} className="qb-msg-image" src={`data:${image.mediaType};base64,${image.data}`} alt="附件图片" />
          : <div key={index} className="qb-img-placeholder">[图片] 离线，同步后可查看</div>)}</div>}{message.text ? <div className="md_markdown qb-plaintext">{message.text}</div> : null}</div></div>{strips(message.id)}</>
        : <div className="bt-astack" data-message-id={message.id} data-speaker={message.speaker ? 'member' : undefined}>{message.speaker && <div className="qb-speaker" data-archived={message.speaker.archived || undefined}><BotAvatar avatar={message.speaker.avatar} size={20} label={`${message.speaker.name || '成员'}头像`} /><span className="qb-speaker-name">{message.speaker.name || '成员'}</span>{message.speaker.archived && <span className="qb-speaker-archived">已归档</span>}</div>}<div className="bt-msg"><div className="bt-msg-line"><div className="bt-bubble" aria-busy={message.streaming || undefined}><MarkdownView text={message.text || (message.streaming ? '正在生成…' : '')} />{message.interrupted && <div className="qb-interrupted">已打断（未确认完整消息）</div>}</div></div></div>{strips(message.id)}</div>}
      {mcpAnchored.has(message.id) && mcpRow(message.id)}
    </Fragment>)}
    {trailing.map(item => <RelayStrip key={`relay:${item.eventId}`} item={item} onViewBot={onViewBot} onCheckRelay={onCheckRelay} />)}
  </div></div></div>;
}

