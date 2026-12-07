import { describe, expect, it } from 'vitest';
import { chatReducer, initialChatState } from '../chat-state.js';

const message = (id, text = id, role = 'assistant') => ({ id, sessionId: 's', role, text, createdAt: null });
const stream = (state, event, frameId = '') => chatReducer(state, { type: 'stream.event', payload: { event: { sessionId: 's', ...event }, frameId } });
const history = (state, items, first = true) => chatReducer(state, { type: 'history.loaded', payload: { items, nextPage: first ? 'older' : null, latestEventId: 'cursor-z', session: { status: 'idle', archived: false }, cache: { source: 'cloud', stale: false, syncedAt: null } }, first });

describe('聊天状态与恢复游标', () => {
  it('连接恢复显式null清除旧告警，不解除发送或打断未知守卫', () => {
    const state = { ...initialChatState, connection: 'reconnecting', error: { code: 'CLOUD_ERROR', message: '旧缓存' }, turnPending: true, canceling: true, cancelHttp: false };
    const next = chatReducer(state, { type: 'connection.changed', connection: 'ready', error: null });
    expect(next.error).toBeNull();
    expect(next.connection).toBe('ready');
    expect(next.turnPending).toBe(true);
    expect(next.canceling).toBe(true);
    expect(next.cancelHttp).toBe(false);
  });
  it.each(['SEND_OUTCOME_UNKNOWN', 'CACHE_ERROR'])('未显式更改告警的连接动作仍保留%s', code => {
    const error = { code, message: '待核对' };
    const state = { ...initialChatState, error, turnPending: true };
    const next = chatReducer(state, { type: 'connection.changed', connection: 'syncing' });
    expect(next.error).toBe(error);
    expect(next.turnPending).toBe(true);
  });
  it('增量逐次追加，最终全文覆盖并忽略迟到delta', () => {
    let state = history(initialChatState, []);
    state = stream(state, { type: 'message.start', messageId: 'm' });
    state = stream(state, { type: 'message.delta', messageId: 'm', text: '你' });
    state = stream(state, { type: 'message.delta', messageId: 'm', text: '好' });
    expect(state.messages[0]).toMatchObject({ text: '你好', streaming: true });
    expect(state.cursor).toBe('cursor-z');
    state = stream(state, { type: 'message.complete', message: message('m', '最终答案') }, 'm');
    state = stream(state, { type: 'message.start', messageId: 'm' });
    state = stream(state, { type: 'message.delta', messageId: 'm', text: '迟到' });
    expect(state.messages).toEqual([message('m', '最终答案')]);
  });
  it('断流清除临时气泡，但从start之前完整锚点恢复', () => {
    let state = history(initialChatState, []);
    state = stream(state, { type: 'message.start', messageId: 'm' });
    state = stream(state, { type: 'cursor' }, 'newer');
    state = chatReducer(state, { type: 'connection.changed', connection: 'reconnecting' });
    expect(state.messages).toEqual([]);
    expect(state.recoveryAnchor).toBe('cursor-z');
    expect(state.hasAnchor).toBe(true);
    state = stream(state, { type: 'message.start', messageId: 'm' });
    state = stream(state, { type: 'message.delta', messageId: 'm', text: '重建' });
    state = stream(state, { type: 'message.complete', message: message('m') }, 'm');
    expect(state.hasAnchor).toBe(false);
    expect(state.cursor).toBe('m');
  });
  it('旧分页按ID前插，不覆盖live内容或倒退游标', () => {
    let state = history(initialChatState, [message('b')]);
    state = stream(state, { type: 'message.complete', message: message('a', 'live') }, 'a');
    state = history(state, [message('old'), message('a', 'stale')], false);
    expect(state.messages.map(m => m.text)).toEqual(['old', 'b', 'live']);
    expect(state.cursor).toBe('a');
  });
  it.each([true, false])('历史完整消息替换streaming气泡并释放锚点，first=%s', first => {
    let state = history(initialChatState, []);
    state = stream(state, { type: 'message.delta', messageId: 'm', text: '残缺' });
    state = stream(state, { type: 'cursor' }, 'latest-live');
    const final = message('m', '历史完整答案');
    state = history(state, [final], first);
    expect(state.messages).toEqual([final]);
    expect(state.anchors).toEqual({});
    expect(state.hasAnchor).toBe(false);
    expect(state.recoveryAnchor).toBeNull();
    expect(state.cursor).toBe('latest-live');
    state = stream(state, { type: 'message.start', messageId: 'm' });
    state = stream(state, { type: 'message.delta', messageId: 'm', text: '迟到' });
    state = stream(state, { type: 'message.complete', message: message('m', '重放') }, 'm');
    expect(state.messages[0]).toBe(final);
    expect(state.cursor).toBe('latest-live');
  });
  it('重连已清临时文本时历史final也释放对应锚点', () => {
    let state = history(initialChatState, []);
    state = stream(state, { type: 'message.start', messageId: 'm' });
    state = chatReducer(state, { type: 'connection.changed', connection: 'reconnecting' });
    expect(state.messages).toEqual([]);
    state = history(state, [message('m')]);
    expect(state.hasAnchor).toBe(false);
    expect(state.anchors).toEqual({});
    expect(state.recoveryAnchor).toBeNull();
    expect(state.cursor).toBe('cursor-z');
  });
  it('历史final只释放对应消息锚点，其余流继续从最早完整事件恢复', () => {
    let state = history(initialChatState, []);
    state = stream(state, { type: 'message.start', messageId: 'm1' });
    state = stream(state, { type: 'cursor' }, 'later');
    state = stream(state, { type: 'message.start', messageId: 'm2' });
    state = history(state, [message('m1')]);
    expect(state.anchors).toEqual({ m2: 'cursor-z' });
    expect(state.hasAnchor).toBe(true);
    expect(state.recoveryAnchor).toBe('cursor-z');
    state = stream(state, { type: 'message.complete', message: message('m2') }, 'm2');
    expect(state.hasAnchor).toBe(false);
  });
  it('迟到首页历史位于live之前，不按ID或时间排序且保留live对象', () => {
    const live = { ...message('a', 'live'), createdAt: '2020-01-01' };
    let state = stream(initialChatState, { type: 'message.complete', message: live }, 'a');
    state = history(state, [{ ...message('z'), createdAt: '2030-01-01' }, message('a', 'stale')]);
    expect(state.messages.map(item => item.id)).toEqual(['z', 'a']);
    expect(state.messages[1]).toBe(live);
    expect(state.cursor).toBe('a');
  });
  it.each([
    ['running', '', 'idle'],
    ['running', 'running-id', 'idle'],
    ['idle', '', 'running'],
  ])('迟到历史不覆盖已经处理的SSE状态%s，frameId=%s', (status, frameId, staleStatus) => {
    let state = stream(initialChatState, { type: 'session.status', status, archived: false }, frameId);
    const action = { type: 'history.loaded', first: true, payload: { items: [], nextPage: null, latestEventId: 'old', session: { status: staleStatus }, cache: null } };
    state = chatReducer(state, action);
    expect(state.status).toBe(status);
  });
  it('迟到历史不覆盖status.synced的当前状态', () => {
    let state = chatReducer(initialChatState, { type: 'status.synced', status: 'running' });
    state = history(state, []);
    expect(state.status).toBe('running');
    state = chatReducer(state, { type: 'reset' });
    state = chatReducer(state, { type: 'history.loaded', first: true, payload: { items: [], session: { status: 'running' } } });
    expect(state.status).toBe('running');
  });
  it('已有历史的首页刷新按已知重叠位置插入新消息并保留当前顺序', () => {
    let state = history(initialChatState, [message('z')]);
    state = stream(state, { type: 'message.complete', message: message('a', 'live') }, 'a');
    state = history(state, [message('z', 'stale'), message('m'), message('a', 'stale')]);
    expect(state.messages.map(item => item.text)).toEqual(['z', 'm', 'live']);
    expect(state.cursor).toBe('a');
    state = history(state, [message('next')]);
    expect(state.messages.map(item => item.id)).toEqual(['z', 'm', 'a', 'next']);
  });
  it('历史旧完整ID重放不倒退当前cursor', () => {
    let state = stream(initialChatState, { type: 'cursor' }, 'a');
    state = history(state, [message('z')]);
    state = stream(state, { type: 'message.complete', message: message('z', 'replayed') }, 'z');
    expect(state.cursor).toBe('a');
    expect(state.messages[0].text).toBe('z');
  });
  it('迟到202保留SSE同真实ID的权威用户对象并完成发送确认', () => {
    const authoritative = { ...message('u', '权威全文', 'user'), createdAt: '2026-01-01T00:00:00Z' };
    let state = chatReducer(initialChatState, { type: 'draft.changed', draft: '草稿' });
    state = chatReducer(state, { type: 'send.started' });
    state = stream(state, { type: 'message.complete', message: authoritative }, 'u');
    state = chatReducer(state, { type: 'send.accepted', message: message('u', '草稿', 'user'), draft: '草稿' });
    expect(state.messages).toHaveLength(1);
    expect(state.messages[0]).toBe(authoritative);
    expect(state.submitting).toBe(false);
    expect(state.draft).toBe('');
    expect(state.turnPending).toBe(true);
    expect(state.cursor).toBe('u');
  });
  it('HTTP202与SSE用户事件按ID合并，不按文本去重', () => {
    let state = stream(initialChatState, { type: 'message.complete', message: message('u', '相同', 'user') }, 'u');
    state = chatReducer(state, { type: 'send.accepted', message: message('u', '相同', 'user'), draft: '相同' });
    state = stream(state, { type: 'message.complete', message: message('u2', '相同', 'user') }, 'u2');
    expect(state.messages).toHaveLength(2);
  });
  it('发送结果未知保留草稿、暂停发送并等待同步', () => {
    let state = chatReducer(initialChatState, { type: 'draft.changed', draft: '不要丢失' });
    state = chatReducer(state, { type: 'send.started' });
    state = chatReducer(state, { type: 'send.failed', error: { code: 'SEND_OUTCOME_UNKNOWN', message: '待确认' }, unknown: true });
    expect(state.draft).toBe('不要丢失');
    expect(state.turnPending).toBe(true);
    expect(state.error.code).toBe('SEND_OUTCOME_UNKNOWN');
  });
  it('回复先完成时迟到202不能恢复busy', () => {
    let state = chatReducer(initialChatState, { type: 'send.started' });
    state = stream(state, { type: 'message.complete', message: message('m') }, 'm');
    state = stream(state, { type: 'session.status', status: 'idle', archived: false }, 'idle');
    state = chatReducer(state, { type: 'send.accepted', message: message('u', 'draft', 'user'), draft: 'draft' });
    expect(state.turnPending).toBe(false);
    expect(state.status).toBe('idle');
  });
  it('确认打断且云空闲后移除空临时气泡，不伪造完整事件', () => {
    let state = history(initialChatState, []);
    state = stream(state, { type: 'message.start', messageId: 'pending' });
    state = chatReducer(state, { type: 'cancel.started' });
    state = chatReducer(state, { type: 'cancel.accepted' });
    state = chatReducer(state, { type: 'cancel.confirmed', status: 'idle' });
    expect(state.messages).toEqual([]);
    expect(state.cursor).toBe('cursor-z');
    expect(state.seenIds).not.toContain('pending');
    expect(state.hasAnchor).toBe(false);
    state = stream(state, { type: 'message.start', messageId: 'pending' });
    state = stream(state, { type: 'message.delta', messageId: 'pending', text: '迟到' });
    expect(state.messages).toEqual([]);
    state = stream(state, { type: 'message.complete', message: message('pending', '权威全文') }, 'pending');
    expect(state.messages).toEqual([message('pending', '权威全文')]);
  });
  it('没有最终事件的打断片段只临时标记，断流清除且历史全文可覆盖', () => {
    let state = history(initialChatState, []);
    state = stream(state, { type: 'message.start', messageId: 'pending' });
    state = stream(state, { type: 'message.delta', messageId: 'pending', text: '部分文本' });
    state = chatReducer(state, { type: 'cancel.started' });
    state = chatReducer(state, { type: 'cancel.accepted' });
    state = chatReducer(state, { type: 'cancel.confirmed', status: 'idle' });
    expect(state.messages[0]).toMatchObject({ text: '部分文本', streaming: false, interrupted: true });
    expect(state.seenIds).not.toContain('pending');
    const disconnected = chatReducer(state, { type: 'connection.changed', connection: 'reconnecting' });
    expect(disconnected.messages).toEqual([]);
    state = history(state, [message('pending', '最终全文')]);
    expect(state.messages).toEqual([message('pending', '最终全文')]);
  });
  it.each(['pending', '__proto__'])('已打断片段%s忽略旧start/delta，迟到final仍可收敛', id => {
    let state = history(initialChatState, []);
    state = stream(state, { type: 'message.delta', messageId: id, text: '片段' });
    state = chatReducer(state, { type: 'cancel.started' });
    state = chatReducer(state, { type: 'cancel.accepted' });
    state = chatReducer(state, { type: 'cancel.confirmed', status: 'idle' });
    state = stream(state, { type: 'message.start', messageId: id });
    state = stream(state, { type: 'message.delta', messageId: id, text: '迟到' });
    expect(state.messages[0]).toMatchObject({ text: '片段', streaming: false, interrupted: true });
    expect(state.turnPending).toBe(false);
    expect(state.cursor).toBe('cursor-z');
    expect(state.seenIds).not.toContain(id);
    const final = message(id, '完整全文');
    state = stream(state, { type: 'message.complete', message: final }, id);
    expect(state.messages).toEqual([final]);
    expect(state.cursor).toBe(id);
    expect(state.seenIds).toContain(id);
  });
  it.each([true, false])('已打断非空片段由权威历史替换，first=%s', first => {
    let state = history(initialChatState, []);
    state = stream(state, { type: 'message.delta', messageId: 'pending', text: '片段' });
    state = chatReducer(state, { type: 'cancel.started' });
    state = chatReducer(state, { type: 'cancel.accepted' });
    state = chatReducer(state, { type: 'cancel.confirmed', status: 'idle' });
    state = history(state, [message('pending', '权威全文')], first);
    expect(state.messages).toEqual([message('pending', '权威全文')]);
    state = stream(state, { type: 'message.delta', messageId: 'pending', text: '迟到' });
    expect(state.messages[0].text).toBe('权威全文');
    expect(state.cursor).toBe('cursor-z');
  });
  it('确认打断释放所有未完成锚点，下一轮只从最新完整cursor恢复', () => {
    let state = history(initialChatState, []);
    state = stream(state, { type: 'message.start', messageId: 'old' });
    state = stream(state, { type: 'cursor' }, 'complete-cursor');
    state = chatReducer(state, { type: 'connection.changed', connection: 'reconnecting' });
    state = chatReducer(state, { type: 'cancel.started' });
    state = chatReducer(state, { type: 'cancel.accepted' });
    state = chatReducer(state, { type: 'cancel.confirmed', status: 'idle' });
    expect(state.anchors).toEqual({});
    expect(state.recoveryAnchor).toBeNull();
    expect(state.hasAnchor).toBe(false);
    expect(state.cursor).toBe('complete-cursor');
    state = chatReducer(state, { type: 'send.started' });
    state = stream(state, { type: 'message.delta', messageId: 'old', text: '旧轮迟到' });
    expect(state.messages).toEqual([]);
    state = stream(state, { type: 'message.start', messageId: 'new' });
    expect(state.anchors).toEqual({ new: 'complete-cursor' });
    expect(state.recoveryAnchor).toBe('complete-cursor');
  });
  it('已final的截断回复不能标记interrupted或被断流删除', () => {
    let state = history(initialChatState, []);
    state = stream(state, { type: 'message.delta', messageId: 'done', text: '截断' });
    state = stream(state, { type: 'message.start', messageId: 'empty' });
    const final = message('done', '截断');
    state = stream(state, { type: 'message.complete', message: final }, 'done');
    state = chatReducer(state, { type: 'cancel.started' });
    state = chatReducer(state, { type: 'cancel.accepted' });
    state = chatReducer(state, { type: 'cancel.confirmed', status: 'idle' });
    expect(state.messages).toEqual([final]);
    expect(state.messages[0]).toBe(final);
    state = chatReducer(state, { type: 'connection.changed', connection: 'reconnecting' });
    expect(state.messages).toEqual([final]);
    expect(state.seenIds).toContain('done');
    expect(state.seenIds).not.toContain('empty');
    expect(state.cursor).toBe('done');
  });
  it.each(['reconnecting', 'error'])('断流%s清理streaming和interrupted但保留final', connection => {
    const final = message('done');
    let state = history(initialChatState, [final]);
    state = stream(state, { type: 'message.delta', messageId: 'old', text: '片段' });
    state = chatReducer(state, { type: 'cancel.started' });
    state = chatReducer(state, { type: 'cancel.accepted' });
    state = chatReducer(state, { type: 'cancel.confirmed', status: 'idle' });
    state = stream(state, { type: 'message.delta', messageId: 'new', text: '新片段' });
    state = chatReducer(state, { type: 'connection.changed', connection });
    expect(state.messages).toEqual([final]);
    state = stream(state, { type: 'message.delta', messageId: 'old', text: '迟到' });
    expect(state.messages).toEqual([final]);
    expect(state.anchors).toEqual({ new: 'cursor-z' });
    expect(state.seenIds).toEqual(['done']);
  });
  it.each([
    ['HTTP未确认', false, 'idle'],
    ['云仍running', true, 'running'],
    ['云不可用', true, 'unavailable'],
    ['取消结果未知', false, 'unknown'],
  ])('%s时不能清理临时消息和锚点或放行', (label, accepted, status) => {
    let state = history(initialChatState, []);
    state = stream(state, { type: 'message.delta', messageId: 'pending', text: '片段' });
    state = chatReducer(state, { type: 'cancel.started' });
    if (accepted) state = chatReducer(state, { type: 'cancel.accepted' });
    if (status === 'unknown') state = chatReducer(state, { type: 'cancel.failed', unknown: true, error: { code: 'CANCEL_OUTCOME_UNKNOWN' } });
    state = chatReducer(state, { type: 'cancel.confirmed', status: status === 'unknown' ? 'idle' : status });
    expect(state.canceling).toBe(true);
    expect(state.turnPending).toBe(true);
    expect(state.messages[0]).toMatchObject({ text: '片段', streaming: true });
    expect(state.messages[0].interrupted).toBeUndefined();
    expect(state.anchors).toEqual({ pending: 'cursor-z' });
    expect(state.hasAnchor).toBe(true);
    expect(state.cursor).toBe('cursor-z');
    expect(state.seenIds).not.toContain('pending');
  });
  it('取消HTTP未确认时旧idle不能放行', () => {
    let state = chatReducer(initialChatState, { type: 'cancel.started' });
    state = stream(state, { type: 'session.status', status: 'idle', archived: false }, 'idle');
    expect(state.canceling).toBe(true);
    state = chatReducer(state, { type: 'cancel.accepted' });
    expect(state.canceling).toBe(true);
    state = chatReducer(state, { type: 'cancel.confirmed', status: 'idle' });
    expect(state.canceling).toBe(false);
  });
  it.each(['__proto__', 'constructor', 'toString'])('不透明消息ID %s 仍保留正确恢复锚点', id => {
    let state = history(initialChatState, []);
    state = stream(state, { type: 'message.start', messageId: id });
    expect(state.recoveryAnchor).toBe('cursor-z');
    expect(Object.hasOwn(state.anchors, id)).toBe(true);
    state = stream(state, { type: 'cursor' }, 'later');
    expect(state.recoveryAnchor).toBe('cursor-z');
    state = stream(state, { type: 'message.complete', message: message(id) }, id);
    expect(state.hasAnchor).toBe(false);
  });
  it('重复完整事件不重复追加，也不倒退cursor', () => {
    let state = stream(initialChatState, { type: 'message.complete', message: message('z') }, 'z');
    state = stream(state, { type: 'cursor' }, 'a');
    state = stream(state, { type: 'message.complete', message: message('z') }, 'z');
    expect(state.messages).toHaveLength(1);
    expect(state.cursor).toBe('a');
  });
  it('合并时间线按共享ID定位跨Session消息，live游标与cache不被快照改写', () => {
    let state = history(initialChatState, [message('m1')]);
    state = stream(state, { type: 'message.start', messageId: 'live' });
    const other = { id: 'x1', sessionId: 'other-session', role: 'user', text: '其他会话', createdAt: null };
    state = chatReducer(state, { type: 'timeline.loaded', first: true, payload: { items: [other, message('m1'), { id: 'live', sessionId: 's', role: 'assistant', text: '直播完整', createdAt: null }], nextPage: 'tl1.older', cache: { source: 'cache', stale: false, syncedAt: null } } });
    expect(state.messages.map(item => item.id)).toEqual(['x1', 'm1', 'live']);
    expect(state.messages.find(item => item.id === 'live').streaming).toBeUndefined();
    expect(state.cursor).toBe('cursor-z');
    expect(state.timelineReady).toBe(true);
    expect(state.nextPage).toBe('tl1.older');
    expect(state.cache).toEqual({ source: 'cloud', stale: false, syncedAt: null });
    state = chatReducer(state, { type: 'timeline.loaded', first: false, payload: { items: [{ ...other, id: 'x0' }], nextPage: null, cache: { source: 'cache', stale: false, syncedAt: null } } });
    expect(state.messages.map(item => item.id)).toEqual(['x0', 'x1', 'm1', 'live']);
    expect(state.cursor).toBe('cursor-z');
    state = history(state, [message('m1')]);
    expect(state.timelineReady).toBe(false);
  });
});
