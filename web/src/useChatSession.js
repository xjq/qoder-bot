import { useCallback, useEffect, useReducer, useRef } from 'react';
import { apiRequest } from './api.js';
import { chatReducer, initialChatState } from './chat-state.js';
import { subscribeSession } from './sse.js';
import { releaseAttachment } from './attachments.js';
import { mentionsForDraft } from './group-chat.js';

const delay = (milliseconds, signal) => new Promise(resolve => {
  const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
  const timer = setTimeout(done, milliseconds);
  signal.addEventListener('abort', done, { once: true });
  if (signal.aborted) done();
});
const unknown = error => error.code?.endsWith('OUTCOME_UNKNOWN') || !error.status || error.status >= 500 || (error.status >= 200 && error.status < 300);
const outcome = (code, message) => Object.assign(new Error(message), { code, retryable: false });
const persistentError = error => error?.code?.endsWith('OUTCOME_UNKNOWN') || error?.code === 'CACHE_ERROR';

export function useChatSession(session, revision, blocked = false, { onRotated = null, restoreDraft = null, onRestoreDone = null, onRoutineChanged = null, onBotMessageResult = null } = {}) {
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;
  const rotationRef = useRef({ onRotated, restoreDraft, onRestoreDone, onRoutineChanged, onBotMessageResult });
  rotationRef.current = { onRotated, restoreDraft, onRestoreDone, onRoutineChanged, onBotMessageResult };
  const [state, dispatch] = useReducer(chatReducer, initialChatState);
  const stateRef = useRef(state);
  const current = useRef(null);
  const generation = useRef(0);
  const commit = useCallback(action => {
    stateRef.current = chatReducer(stateRef.current, action);
    dispatch(action);
  }, []);
  const active = context => current.current === context && !context.controller.signal.aborted;
  const request = (context, path, options = {}) => apiRequest(path, { ...options, signal: context.controller.signal, revision: context.revision });
  const sessionPath = context => `/api/sessions/${encodeURIComponent(context.session.id)}`;
  const timelinePath = context => `/api/bots/${encodeURIComponent(context.session.botId)}/messages`;
  const loadTimeline = async (context, first) => {
    try {
      const timeline = await request(context, timelinePath(context));
      if (!active(context)) return;
      commit({ type: 'timeline.loaded', payload: timeline, first });
      if (timeline.cache?.stale) {
        commit({ type: 'error.changed', error: Object.assign(new Error('其他会话历史暂不完整，恢复网络后同步补齐'), { code: 'CLOUD_ERROR', retryable: true, status: 502 }) });
      }
    } catch (error) {
      if (active(context)) commit({ type: 'error.changed', error });
    }
  };

  const confirmCancellation = async context => {
    if (!active(context) || context.confirming || !stateRef.current.cancelHttp) return;
    context.confirming = true;
    const statusEpoch = ++context.statusEpoch;
    try {
      const { session: latest } = await request(context, sessionPath(context));
      if (active(context) && context.statusEpoch === statusEpoch && stateRef.current.cancelHttp) {
        const status = latest.archived ? 'unavailable' : latest.status;
        commit({ type: 'status.synced', status });
        commit({ type: 'cancel.confirmed', status });
      }
    } catch (error) {
      if (active(context) && context.statusEpoch === statusEpoch) commit({ type: 'error.changed', error });
    } finally { context.confirming = false; }
  };

  useEffect(() => {
    const context = { session, revision, generation: ++generation.current, controller: new AbortController(), confirming: false, statusEpoch: 0, actionError: null };
    current.current = context;
    commit({ type: 'reset', status: session?.status, welcome: session?.welcome });
    if (!session || !revision) return () => { context.controller.abort(); };
    // C025: a rotation remount restores the draft the user was typing on the old session.
    const { restoreDraft: draft, onRestoreDone: restoreDone } = rotationRef.current;
    if (draft !== null && draft !== undefined) {
      commit({ type: 'draft.changed', draft });
      restoreDone?.();
    }
    const start = async () => {
      let attempt = 0;
      let cursorReset = false;
      while (active(context)) {
        try {
          const history = await request(context, `${sessionPath(context)}/messages`);
          if (!active(context)) return;
          if (history.session.archived || history.session.status === 'unavailable') throw outcome('SESSION_UNAVAILABLE', '该会话已不可用，历史仍保留');
          commit({ type: 'history.loaded', payload: history, first: true });
          if (history.cache?.stale) throw Object.assign(new Error('当前显示离线缓存，请恢复网络后同步'), { code: 'CLOUD_ERROR', retryable: true, status: 502 });
          await loadTimeline(context, true);
          if (!active(context)) return;
          const streamController = new AbortController();
          const abortStream = () => streamController.abort();
          context.controller.signal.addEventListener('abort', abortStream, { once: true });
          let readyPromise;
          let readyFailure;
          const cursor = cursorReset ? history.latestEventId : stateRef.current.hasAnchor ? stateRef.current.recoveryAnchor : stateRef.current.cursor;
          try {
            await subscribeSession(session.id, {
              cursor, revision, signal: streamController.signal,
              onEvent(payload) {
                if (!active(context) || streamController.signal.aborted) return;
                const event = payload.event;
                if (event.type === 'session.rotated') {
                  // C025: the server ends this stream after the rotated frame; the owner
                  // switches to the new session, which rebuilds this effect from scratch.
                  context.rotated = true;
                  rotationRef.current.onRotated?.(event.newSessionId);
                  streamController.abort();
                  return;
                }
                if (event.type === 'ready') {
                  commit({ type: 'connection.changed', connection: 'syncing' });
                  const statusEpoch = ++context.statusEpoch;
                  readyPromise = request(context, sessionPath(context)).then(({ session: latest }) => {
                    if (!active(context) || streamController.signal.aborted) return;
                    if (context.statusEpoch === statusEpoch) {
                      if (latest.archived || latest.status === 'unavailable') throw outcome('SESSION_UNAVAILABLE', '该会话已不可用');
                      commit({ type: 'status.synced', status: latest.status });
                      commit({ type: 'welcome.synced', welcome: latest.welcome });
                    }
                    const error = stateRef.current.error;
                    commit({ type: 'connection.changed', connection: 'ready', error: persistentError(error) ? error : context.actionError });
                    attempt = 0; cursorReset = false;
                  }).catch(error => { readyFailure = error; streamController.abort(); });
                  return;
                }
                if (['message.start', 'message.delta', 'message.complete', 'session.status'].includes(event.type)) context.statusEpoch++;
                if (event.type === 'routine.result') rotationRef.current.onRoutineChanged?.(event);
                // v22: the outcome is recorded beside the conversation; the owner may flag the
                // target Bot as unread. The frame also advances the cursor like any other event.
                if (event.type === 'bot_message.result') {
                  commit({ type: 'relay.result', event });
                  rotationRef.current.onBotMessageResult?.(event);
                }
                if (event.type === 'error' && persistentError(event.error)) context.actionError = event.error;
                commit({ type: 'stream.event', payload });
                if (event.type === 'session.status' && event.status === 'idle' && stateRef.current.cancelHttp) void confirmCancellation(context);
                if (event.type === 'error' && !['CACHE_ERROR', 'GROUP_NO_MEMBER_REPLY'].includes(event.error.code)) throw Object.assign(new Error(event.error.message), event.error);
              },
            });
            await readyPromise;
            if (readyFailure) throw readyFailure;
          } finally {
            context.controller.signal.removeEventListener('abort', abortStream);
            streamController.abort();
          }
          if (!active(context) || context.rotated) return;
          commit({ type: 'connection.changed', connection: 'reconnecting' });
        } catch (error) {
          if (!active(context)) return;
          let resyncAllowed = false;
          if (!cursorReset && [400, 404].includes(error.status) && stateRef.current.cursor) {
            try {
              await request(context, sessionPath(context));
              cursorReset = true;
              resyncAllowed = true;
            } catch (sessionError) { error = sessionError; }
          }
          if (!active(context)) return;
          if (error.retryable === false && !resyncAllowed) {
            context.stoppedError = error.code;
            commit({ type: 'connection.changed', connection: 'error', error });
            return;
          }
          commit({ type: 'connection.changed', connection: 'reconnecting', error });
        }
        await delay(Math.min(1000 * 2 ** attempt++, 15000), context.controller.signal);
      }
    };
    context.restart = start;
    void start();
    return () => { stateRef.current.attachments.forEach(releaseAttachment); context.controller.abort(); };
  }, [session?.id, revision, commit]);

  useEffect(() => {
    if (current.current?.session?.id === session?.id) commit({ type: 'welcome.synced', welcome: session?.welcome });
  }, [session?.id, session?.welcome?.status, session?.welcome?.messageId, commit]);

  const send = async () => {
    const context = current.current;
    const now = stateRef.current;
    if (['pending', 'unknown'].includes(now.welcome?.status) || blockedRef.current || !context?.session || !active(context) || now.connection !== 'ready' || now.status !== 'idle' || now.submitting || now.turnPending || now.canceling) return;
    const draft = now.draft;
    const text = draft.trim();
    const attachments = now.attachments;
    if ((!text && !attachments.length) || text.length > 20000 || attachments.some(attachment => attachment.error)) return;
    context.statusEpoch++;
    context.actionError = null;
    commit({ type: 'send.started' });
    try {
      const form = new FormData();
      form.append('text', text);
      // v17: only group chats carry mentions; picked members whose `@名` was deleted are dropped.
      const mentions = mentionsForDraft(now.mentions, text);
      if (mentions.length) form.append('mentions', JSON.stringify(mentions));
      for (const attachment of attachments) form.append(attachment.kind === 'image' ? 'image' : 'file', attachment.file, attachment.name);
      const response = await request(context, `${sessionPath(context)}/messages`, { method: 'POST', body: form });
      if (active(context)) {
        commit({ type: 'send.accepted', message: response.userMessage, draft });
        if (response.cacheWarning) {
          context.actionError = outcome('CACHE_ERROR', '云端已接收消息，本地缓存写入失败');
          commit({ type: 'error.changed', error: context.actionError });
        }
      }
    } catch (error) {
      if (active(context)) {
        const isUnknown = unknown(error);
        const failure = isUnknown ? outcome('SEND_OUTCOME_UNKNOWN', '发送结果待确认，请先同步历史，勿直接重发') : error;
        context.actionError = persistentError(failure) ? failure : null;
        commit({ type: 'send.failed', unknown: isUnknown, error: failure });
      }
    }
  };
  const cancel = async () => {
    const context = current.current;
    const now = stateRef.current;
    if (!context?.session || !active(context) || now.connection !== 'ready' || now.canceling || now.submitting || (now.status !== 'running' && !now.turnPending)) return;
    context.statusEpoch++;
    context.actionError = null;
    commit({ type: 'cancel.started' });
    try {
      await request(context, `${sessionPath(context)}/cancel`, { method: 'POST', body: {} });
      if (!active(context)) return;
      commit({ type: 'cancel.accepted' });
      await confirmCancellation(context);
    } catch (error) {
      if (active(context)) {
        const isUnknown = unknown(error);
        const failure = isUnknown ? outcome('CANCEL_OUTCOME_UNKNOWN', '打断结果待确认，请同步会话状态') : error;
        context.actionError = persistentError(failure) ? failure : null;
        commit({ type: 'cancel.failed', unknown: isUnknown, error: failure });
      }
    }
  };
  // v22: read-only confirmation of a relay whose outcome is still unknown. Never re-sends.
  const checkRelay = async item => {
    const context = current.current;
    const now = stateRef.current;
    const known = (now.relayResults ?? []).find(entry => entry.eventId === item?.eventId);
    if (!known || known.status !== 'unknown' || known.checking || !known.target?.botId || !context?.session
      || !active(context) || now.connection === 'error') return;
    commit({ type: 'relay.check.started', eventId: known.eventId });
    try {
      const result = await request(context, `/api/bots/${encodeURIComponent(context.session.botId)}/relay/check`,
        { method: 'POST', body: { operationId: known.eventId, targetBotId: known.target.botId } });
      if (!active(context)) return;
      const confirmed = result?.status === 'confirmed';
      commit({ type: 'relay.checked', eventId: known.eventId, status: confirmed ? 'confirmed' : 'unknown',
        targetSessionId: result?.targetSessionId ?? null, targetMessageId: result?.targetMessageId ?? null });
      if (confirmed) rotationRef.current.onBotMessageResult?.({ ...known, status: 'sent', targetSessionId: result.targetSessionId, targetMessageId: result.targetMessageId });
    } catch (error) {
      if (active(context)) commit({ type: 'relay.check.failed', eventId: known.eventId });
    }
  };
  const loadOlder = async () => {
    const context = current.current;
    if (!context?.session || !active(context) || !stateRef.current.nextPage || context.loadingOlder) return;
    context.loadingOlder = true;
    const merged = stateRef.current.timelineReady;
    try {
      const path = merged
        ? `${timelinePath(context)}?page=${encodeURIComponent(stateRef.current.nextPage)}`
        : `${sessionPath(context)}/messages?page=${encodeURIComponent(stateRef.current.nextPage)}`;
      const history = await request(context, path);
      if (active(context)) commit({ type: merged ? 'timeline.loaded' : 'history.loaded', payload: history, first: false });
    } catch (error) { if (active(context)) commit({ type: 'error.changed', error }); }
    finally { context.loadingOlder = false; }
  };
  const resync = async () => {
    const context = current.current;
    if (!context?.session || !active(context)) return;
    const statusEpoch = ++context.statusEpoch;
    try {
      const history = await request(context, `${sessionPath(context)}/messages`);
      if (!active(context)) return;
      // History merges by ID even when its status snapshot predates a new turn.
      commit({ type: 'history.loaded', payload: { ...history, session: { ...history.session, status: stateRef.current.status } }, first: true });
      await loadTimeline(context, true);
      if (!active(context)) return;
      const { session: latest } = await request(context, sessionPath(context));
      if (active(context) && context.statusEpoch === statusEpoch) {
        commit({ type: 'status.synced', status: latest.archived ? 'unavailable' : latest.status, releasePending: true });
        commit({ type: 'welcome.synced', welcome: latest.welcome });
        if (stateRef.current.cancelHttp) await confirmCancellation(context);
        if (context.stoppedError === 'SEND_OUTCOME_UNKNOWN' && latest.welcome?.status === 'sent'
          && !latest.archived && latest.status !== 'unavailable') {
          context.stoppedError = null;
          if (context.actionError?.code === 'SEND_OUTCOME_UNKNOWN') context.actionError = null;
          commit({ type: 'connection.changed', connection: 'loading', error: context.actionError });
          void context.restart();
        }
      }
    } catch (error) { if (active(context) && context.statusEpoch === statusEpoch) commit({ type: 'error.changed', error }); }
  };
  return { ...state, send, cancel, loadOlder, resync, checkRelay, confirmWelcome: welcome => commit({ type: 'welcome.synced', welcome, confirmed: true }), setDraft: draft => commit({ type: 'draft.changed', draft }), setMentions: mentions => commit({ type: 'mentions.changed', mentions }), setAttachments: attachments => commit({ type: 'attachments.changed', attachments }) };
}
