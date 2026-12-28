import { useCallback, useEffect, useReducer, useRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import type { BusinessOwner } from '../business/owner';
import { toUiError, unknownOutcome } from '../business/errors';
import { releaseAttachments, type AttachmentPicker } from '../business/attachment-picker';
import type {
  CacheInfo, DraftAttachment, FileAttachmentInput, ImageAttachmentInput, ErrorPayload, HistoryPage, Message, Session, StreamFrame, TimelinePage, Welcome,
} from '../business/types';
import { aggregateAttachmentError } from './attachments';

export interface UiMessage extends Message { streaming?: boolean; interrupted?: boolean }

export interface ChatState {
  messages: UiMessage[];
  draft: string;
  status: Session['status'];
  connection: 'loading' | 'syncing' | 'ready' | 'reconnecting' | 'error';
  error: ErrorPayload | null;
  welcome: Welcome | null;
  cache: CacheInfo | null;
  nextPage: string | null;
  timelineReady: boolean;
  cursor: string | null;
  anchors: Record<string, string | null>;
  hasAnchor: boolean;
  recoveryAnchor: string | null;
  seenIds: string[];
  terminatedIds: string[];
  submitting: boolean;
  turnPending: boolean;
  canceling: boolean;
  cancelHttp: boolean;
  completedSinceSend: boolean;
  statusKnown: boolean;
  readOnly: boolean;
  attachments: DraftAttachment[];
  attachError: string | null;
  picking: boolean;
}

const initial: ChatState = {
  messages: [], draft: '', status: 'idle', connection: 'loading', error: null, welcome: null,
  cache: null, nextPage: null, timelineReady: false, cursor: null, anchors: {}, hasAnchor: false, recoveryAnchor: null,
  seenIds: [], terminatedIds: [], submitting: false, turnPending: false, canceling: false,
  cancelHttp: false, completedSinceSend: false, statusKnown: false, readOnly: false,
  attachments: [], attachError: null, picking: false,
};

const temporary = (message: UiMessage) => message.streaming === true || message.interrupted === true;

const upsert = (messages: UiMessage[], message: UiMessage) => {
  const at = messages.findIndex(item => item.id === message.id);
  if (at < 0) return [...messages, message];
  return messages.map((item, index) => index === at ? { ...item, ...message } : item);
};

export const mergeWelcome = (previous: Welcome | null, latest: Welcome | null | undefined, confirmed = false) => {
  if (!latest || previous?.status === 'sent'
    || (!confirmed && previous?.status === 'unknown' && latest.status === 'pending')) return previous;
  return latest;
};

const mergeHistory = (current: UiMessage[], items: UiMessage[], first: boolean, hasHistory: boolean) => {
  const historyById = new Map(items.map(item => [item.id, item]));
  const messages = current.map((item) => {
    const incoming = historyById.get(item.id);
    if (!incoming) return item;
    return temporary(item) ? incoming : item;
  });
  const positions = new Map(messages.map((item, index) => [item.id, index]));
  if (!first || !items.some(item => positions.has(item.id))) {
    const additions = items.filter(item => !positions.has(item.id));
    return first && hasHistory ? [...messages, ...additions] : [...additions, ...messages];
  }
  const merged: UiMessage[] = [];
  let offset = 0;
  for (const item of items) {
    const index = positions.get(item.id);
    if (index === undefined) merged.push(item);
    else if (index >= offset) {
      merged.push(...messages.slice(offset, index + 1));
      offset = index + 1;
    }
  }
  return [...merged, ...messages.slice(offset)];
};

export type ChatAction =
  | { type: 'reset'; status?: Session['status']; welcome?: Welcome | null }
  | { type: 'history.loaded'; payload: HistoryPage; first: boolean }
  | { type: 'timeline.loaded'; payload: TimelinePage; first: boolean }
  | { type: 'welcome.synced'; welcome?: Welcome | null; confirmed?: boolean }
  | { type: 'status.synced'; status: Session['status']; releasePending?: boolean }
  | { type: 'connection.changed'; connection: ChatState['connection']; error?: ErrorPayload | null; readOnly?: boolean }
  | { type: 'error.changed'; error: ErrorPayload | null }
  | { type: 'draft.changed'; draft: string }
  | { type: 'picking.changed'; picking: boolean }
  | { type: 'attachments.added'; items: DraftAttachment[]; clearError?: boolean }
  | { type: 'attachment.removed'; id: string }
  | { type: 'attachError.changed'; error: string | null }
  | { type: 'send.started' }
  // attachmentIds is optional so earlier callers and fixtures keep the original contract.
  | { type: 'send.accepted'; message: Message; draft: string; attachmentIds?: string[] }
  | { type: 'send.failed'; unknown: boolean; error: ErrorPayload }
  | { type: 'cancel.started' } | { type: 'cancel.accepted' } | { type: 'cancel.failed'; unknown: boolean; error: ErrorPayload }
  | { type: 'cancel.confirmed'; status: Session['status'] }
  | { type: 'stream.event'; frame: StreamFrame };

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case 'reset':
      return { ...initial, status: action.status ?? 'idle', welcome: action.welcome ?? null };
    case 'welcome.synced':
      return { ...state, welcome: mergeWelcome(state.welcome, action.welcome, action.confirmed) };
    case 'draft.changed':
      return { ...state, draft: action.draft };
    case 'picking.changed':
      return { ...state, picking: action.picking };
    case 'attachments.added':
      return { ...state, attachments: [...state.attachments, ...action.items], attachError: action.clearError ? null : state.attachError };
    case 'attachment.removed':
      return { ...state, attachments: state.attachments.filter(item => item.id !== action.id) };
    case 'attachError.changed':
      return { ...state, attachError: action.error };
    case 'history.loaded': {
      const page = action.payload;
      const messages = mergeHistory(state.messages, page.items, action.first, state.cache !== null);
      const anchors = { ...state.anchors };
      for (const item of page.items) delete anchors[item.id];
      return {
        ...state,
        messages,
        nextPage: page.nextPage,
        timelineReady: false,
        cache: page.cache ?? state.cache,
        welcome: mergeWelcome(state.welcome, page.session.welcome),
        anchors,
        hasAnchor: Object.keys(anchors).length > 0,
        recoveryAnchor: Object.values(anchors)[0] ?? null,
        cursor: action.first && state.cursor === null && !state.hasAnchor ? page.latestEventId : state.cursor,
        status: action.first && !state.statusKnown ? page.session.status : state.status,
        seenIds: [...new Set([...state.seenIds, ...page.items.map(item => item.id)])],
        terminatedIds: state.terminatedIds.filter(id => !page.items.some(item => item.id === id)),
      };
    }
    case 'timeline.loaded': {
      const page = action.payload;
      // Cross-session snapshot merges by shared IDs; live messages stay at the tail and the
      // merged local token replaces the single-session cursor for "load older" only.
      const messages = mergeHistory(state.messages, page.items, action.first, false);
      const anchors = { ...state.anchors };
      for (const item of page.items) delete anchors[item.id];
      return {
        ...state,
        messages,
        nextPage: page.nextPage,
        timelineReady: true,
        anchors,
        hasAnchor: Object.keys(anchors).length > 0,
        recoveryAnchor: Object.values(anchors)[0] ?? null,
        seenIds: [...new Set([...state.seenIds, ...page.items.map(item => item.id)])],
        terminatedIds: state.terminatedIds.filter(id => !page.items.some(item => item.id === id)),
      };
    }
    case 'connection.changed':
      return {
        ...state,
        connection: action.connection,
        error: action.error === undefined ? state.error : action.error,
        readOnly: action.readOnly ?? (action.connection === 'ready' ? false : state.readOnly),
        messages: ['reconnecting', 'error'].includes(action.connection)
          ? state.messages.filter(message => !temporary(message)) : state.messages,
      };
    case 'error.changed':
      return { ...state, error: action.error };
    case 'status.synced':
      return {
        ...state,
        status: action.status,
        statusKnown: true,
        turnPending: action.status === 'idle' && action.releasePending ? false : state.turnPending,
      };
    case 'send.started':
      return { ...state, submitting: true, turnPending: true, completedSinceSend: false, error: null };
    case 'send.accepted':
      return {
        ...state,
        submitting: false,
        messages: upsert(state.messages, action.message),
        draft: state.draft === action.draft ? '' : state.draft,
        attachments: action.attachmentIds === undefined ? state.attachments
          : state.attachments.filter(item => !action.attachmentIds?.includes(item.id)),
        attachError: null,
        turnPending: !state.completedSinceSend,
      };
    case 'send.failed':
      return { ...state, submitting: false, turnPending: action.unknown, error: action.error };
    case 'cancel.started':
      return { ...state, canceling: true, cancelHttp: false, error: null };
    case 'cancel.accepted':
      return { ...state, cancelHttp: true };
    case 'cancel.confirmed': {
      if (!state.cancelHttp || action.status !== 'idle') {
        return { ...state, canceling: action.status !== 'idle', cancelHttp: false, status: action.status };
      }
      const terminatedIds = [...new Set([
        ...state.terminatedIds,
        ...Object.keys(state.anchors),
        ...state.messages.filter(temporary).map(message => message.id),
      ])];
      return {
        ...state,
        canceling: false,
        cancelHttp: false,
        turnPending: false,
        status: 'idle',
        messages: state.messages
          .filter(message => !temporary(message) || message.text.length > 0)
          .map(message => temporary(message) ? { ...message, streaming: false, interrupted: true } : message),
        terminatedIds,
        anchors: {},
        hasAnchor: false,
        recoveryAnchor: null,
      };
    }
    case 'cancel.failed':
      return { ...state, canceling: action.unknown, error: action.error };
    case 'stream.event': {
      const { frame } = action;
      const { event, frameId } = frame;
      if (frameId && state.seenIds.includes(frameId)) return state;
      const next = frameId
        ? { ...state, cursor: frameId, seenIds: [...state.seenIds, frameId] }
        : state;
      switch (event.type) {
        case 'ready':
          return { ...next, connection: 'syncing', error: null };
        case 'message.start':
        case 'message.delta': {
          const messageId = event.messageId as string;
          if (state.seenIds.includes(messageId) || state.terminatedIds.includes(messageId)) return state;
          const previous = state.messages.find(item => item.id === messageId);
          const text = event.type === 'message.start' ? '' : `${previous?.text ?? ''}${event.text ?? ''}`;
          const anchors = Object.hasOwn(state.anchors, messageId)
            ? { ...state.anchors }
            : { ...state.anchors, [messageId]: state.hasAnchor ? state.recoveryAnchor : state.cursor };
          return {
            ...next,
            anchors,
            hasAnchor: true,
            recoveryAnchor: Object.values(anchors)[0] ?? null,
            messages: upsert(state.messages, {
              id: messageId, sessionId: event.sessionId, role: 'assistant', text,
              images: [], createdAt: null, speaker: null, streaming: true,
            }),
            turnPending: true,
          };
        }
        case 'message.complete': {
          const message = event.message as Message;
          const anchors = { ...state.anchors };
          delete anchors[message.id];
          return {
            ...next,
            messages: state.messages.some(item => item.id === message.id)
              ? state.messages.map(item => item.id === message.id ? message : item)
              : [...state.messages, message],
            anchors,
            hasAnchor: Object.keys(anchors).length > 0,
            recoveryAnchor: Object.values(anchors)[0] ?? null,
            terminatedIds: state.terminatedIds.filter(id => id !== message.id),
          };
        }
        case 'session.status': {
          const archived = event.archived === true;
          const status: Session['status'] = archived ? 'unavailable'
            : event.status === 'canceling' ? 'running' : (event.status as Session['status']);
          return {
            ...next,
            status,
            statusKnown: true,
            turnPending: status === 'idle' ? false : state.turnPending,
            completedSinceSend: status === 'idle' && state.turnPending ? true : state.completedSinceSend,
          };
        }
        case 'error': {
          const error = event.error as ErrorPayload;
          // A zero-member-reply turn is a turn-level notice: keep the live connection
          // and never cache Coordinator text (C023 red line).
          if (error.code === 'GROUP_NO_MEMBER_REPLY') return { ...next, error };
          return {
            ...next,
            error,
            connection: error.code === 'CACHE_ERROR' ? state.connection
              : error.retryable ? 'reconnecting' : 'error',
          };
        }
        default:
          return next;
      }
    }
    default:
      return state;
  }
}

const delay = (milliseconds: number, signal: AbortSignal) => new Promise<void>((resolve) => {
  const timer = setTimeout(done, milliseconds);
  function done() { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); }
  signal.addEventListener('abort', done, { once: true });
  if (signal.aborted) done();
});

export interface ChatController {
  state: ChatState;
  send: (mentions?: string[]) => Promise<void>;
  pickImage: () => Promise<void>;
  pickFile: () => Promise<void>;
  removeAttachment: (id: string) => Promise<void>;
  cancel: () => Promise<void>;
  loadOlder: () => Promise<void>;
  resync: () => void;
  setDraft: (draft: string) => void;
  confirmWelcome: (welcome: Welcome) => void;
}

export function useChatSession(
  owner: BusinessOwner,
  session: Session | null,
  revision: string | null,
  blocked: boolean,
  onWelcome: (welcome: Welcome) => void,
  onRotated?: (newSessionId: string) => void,
  picker?: AttachmentPicker | null,
  /** Issue #127: a routine changed in the cloud during this stream; the caller refreshes its list. */
  onRoutineChanged?: () => void,
): ChatController {
  const [state, dispatch] = useReducer(chatReducer, initial);
  const stateRef = useRef(state);
  stateRef.current = state;
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;
  const welcomeListener = useRef(onWelcome);
  welcomeListener.current = onWelcome;
  const rotatedListener = useRef(onRotated);
  rotatedListener.current = onRotated;
  const routineListener = useRef(onRoutineChanged);
  routineListener.current = onRoutineChanged;
  // C025: the draft and its attachments survive the seamless session rotation.
  const rotatedDraft = useRef<string | null>(null);
  const rotatedAttachments = useRef<DraftAttachment[] | null>(null);
  // Identity of the session view that owns in-flight picks, reads, uploads and temporary copies.
  // Rebuilt on every session or configuration change; its cleanup aborts and releases everything
  // the previous view owned so results can never land in another session.
  const sessionCtxRef = useRef<{ sessionId: string | null; revision: string | null; controller: AbortController } | null>(null);
  const [restartToken, rerun] = useReducer((value: number) => value + 1, 0);
  const active = useStateActive();

  const commit = useCallback((action: ChatAction) => {
    stateRef.current = chatReducer(stateRef.current, action);
    dispatch(action);
  }, []);

  // Draft and already loaded messages survive background/foreground restarts.
  useEffect(() => {
    const context = { sessionId: session?.id ?? null, revision: revision ?? null, controller: new AbortController() };
    sessionCtxRef.current = context;
    const carried = rotatedAttachments.current;
    dispatch({ type: 'reset', status: session?.status, welcome: session?.welcome ?? null });
    if (rotatedDraft.current !== null) {
      dispatch({ type: 'draft.changed', draft: rotatedDraft.current });
      rotatedDraft.current = null;
    }
    if (carried) {
      dispatch({ type: 'attachments.added', items: carried });
      rotatedAttachments.current = null;
    }
    return () => {
      context.controller.abort();
      if (sessionCtxRef.current === context) sessionCtxRef.current = null;
      // A seamless rotation keeps the draft attachments for the rotated session; a real switch
      // releases every temporary copy of the view that just went away.
      const rotating = rotatedDraft.current !== null;
      if (rotating) rotatedAttachments.current = stateRef.current.attachments;
      else void releaseAttachments(picker, stateRef.current.attachments);
    };
  }, [session?.id, revision, picker]);

  useEffect(() => {
    if (!stateRef.current.cancelHttp || stateRef.current.status !== 'idle' || !session) return;
    void owner.getSession(session.id).then((result) => {
      const latest = result.data.session;
      commit({ type: 'cancel.confirmed', status: latest.archived ? 'unavailable' : latest.status });
    }).catch(() => undefined);
  }, [state.cancelHttp, state.status, session?.id, owner, commit]);

  useEffect(() => {
    if (!session || !revision || !active) return;
    const sessionId = session.id;
    const botId = session.botId;
    const controller = new AbortController();
    void run();
    return () => {
      controller.abort();
      owner.abortSubscription();
    };

    async function run() {
      let attempt = 0;
      let cursorReset = false;
      let rotated = false;
      // Foreground/resync revalidates history and session state before sending.
      commit({ type: 'connection.changed', connection: 'loading' });
      while (!controller.signal.aborted) {
        let readyError: unknown = null;
        try {
          const page = (await owner.getHistory(sessionId)).data;
          if (controller.signal.aborted) return;
          if (page.session.archived || page.session.status === 'unavailable') {
            throw Object.assign(new Error('unavailable'), { code: 'SESSION_UNAVAILABLE' });
          }
          commit({ type: 'history.loaded', payload: page, first: true });
          if (page.cache?.stale) {
            commit({
              type: 'connection.changed', connection: 'error', readOnly: true,
              error: toUiError(Object.assign(new Error('stale'), { code: 'CLOUD_ERROR' })),
            });
            return;
          }
          try {
            const timeline = (await owner.getTimeline(botId)).data;
            if (controller.signal.aborted) return;
            commit({ type: 'timeline.loaded', payload: timeline, first: true });
          } catch (error) {
            if (controller.signal.aborted) return;
            commit({ type: 'error.changed', error: toUiError(error) });
          }
          const currentState = stateRef.current;
          const cursor = cursorReset ? page.latestEventId
            : currentState.hasAnchor ? currentState.recoveryAnchor : currentState.cursor;
          await owner.subscribeSession(sessionId, cursor, {
            onEvent(frame) {
              if (controller.signal.aborted) return false;
              const event = frame.event;
              if (event.type === 'session.rotated' && typeof event.newSessionId === 'string' && event.newSessionId) {
                // C025: the server ends this stream; the screen reloads the rotated session.
                rotated = true;
                rotatedDraft.current = stateRef.current.draft;
                rotatedListener.current?.(event.newSessionId);
                owner.abortSubscription();
                return false;
              }
              if (event.type === 'ready') {
                commit({ type: 'connection.changed', connection: 'syncing' });
                void owner.getSession(sessionId).then((result) => {
                  if (controller.signal.aborted) return;
                  const latest = result.data.session;
                  if (latest.archived || latest.status === 'unavailable') {
                    throw Object.assign(new Error('unavailable'), { code: 'SESSION_UNAVAILABLE' });
                  }
                  commit({ type: 'status.synced', status: latest.status });
                  commit({ type: 'welcome.synced', welcome: latest.welcome ?? null });
                  if (latest.welcome) welcomeListener.current(latest.welcome);
                  commit({ type: 'connection.changed', connection: 'ready', error: null });
                  attempt = 0; cursorReset = false;
                }).catch((error) => { readyError = error; owner.abortSubscription(); });
                return;
              }
              commit({ type: 'stream.event', frame });
              if (event.type === 'routine.result') routineListener.current?.();
              if (event.type === 'session.status' && event.archived) {
                throw Object.assign(new Error('archived'), { code: 'BOT_ARCHIVED' });
              }
            },
          });
          if (readyError) throw readyError;
          if (rotated || controller.signal.aborted) return;
          commit({ type: 'connection.changed', connection: 'reconnecting' });
        } catch (error) {
          if (rotated || controller.signal.aborted) return;
          const ui = toUiError(readyError ?? error);
          if (!cursorReset && ['INVALID_INPUT', 'SESSION_NOT_FOUND'].includes(ui.code) && stateRef.current.cursor) {
            cursorReset = true;
            continue;
          }
          if (!ui.retryable && ui.code !== 'CONFIG_CHANGED') {
            commit({ type: 'connection.changed', connection: 'error', error: ui });
            return;
          }
          commit({ type: 'connection.changed', connection: 'reconnecting', error: ui });
        }
        await delay(Math.min(1000 * 2 ** attempt++, 15000), controller.signal);
      }
    }
  }, [owner, session?.id, revision, active, restartToken, commit]);

  // True only while the caller still owns the view that started the operation.
  const owns = (context: { controller: AbortController } | null) => context !== null
    && context === sessionCtxRef.current && !context.controller.signal.aborted;

  const pickAttachment = async (kind: 'image' | 'file') => {
    const now = stateRef.current;
    const context = sessionCtxRef.current;
    if (!picker || !session || !context || now.picking || now.submitting || now.canceling) return;
    commit({ type: 'picking.changed', picking: true });
    let picked: DraftAttachment[] | null = null;
    try {
      picked = await (kind === 'image' ? picker.pickImage() : picker.pickFile());
    } catch {
      if (owns(context)) commit({ type: 'attachError.changed', error: '无法读取所选附件' });
    } finally {
      // The view changed while the system picker was open: drop the result and its copies.
      if (!owns(context)) void releaseAttachments(picker, picked ?? []);
      else commit({ type: 'picking.changed', picking: false });
    }
    // A canceled picker changes nothing: no error, no draft change, nothing to send.
    if (picked === null || !owns(context)) return;
    commit({ type: 'attachments.added', items: picked, clearError: true });
  };

  const removeAttachment = async (id: string) => {
    const removed = stateRef.current.attachments.find(item => item.id === id);
    if (!removed) return;
    commit({ type: 'attachment.removed', id });
    await picker?.release(removed);
  };

  const send = async (mentions?: string[]) => {
    const now = stateRef.current;
    const target = session;
    if (!target || blockedRef.current || now.readOnly || now.connection !== 'ready' || now.status !== 'idle'
      || now.submitting || now.turnPending || now.canceling || now.picking
      || ['pending', 'unknown'].includes(now.welcome?.status ?? '')) return;
    const draft = now.draft;
    const text = draft.trim();
    // Attachments may travel alone, but every one of them must have passed its checks.
    const attachments = now.attachments;
    if ((!text && attachments.length === 0) || text.length > 20000) return;
    if (attachments.some(item => item.error !== null) || aggregateAttachmentError(attachments) !== null) return;
    const roster = mentions?.length ? [...new Set(mentions)] : undefined;
    // A view without a live context is on its way out: nothing may be sent from it.
    const context = sessionCtxRef.current;
    if (context === null || !owns(context)) return;
    const signal = context.controller.signal;
    const submitted = [...attachments];
    const images: ImageAttachmentInput[] = [];
    const files: FileAttachmentInput[] = [];
    commit({ type: 'send.started' });
    try {
      for (const item of submitted) {
        if (!owns(context) || !picker) return;
        const buffer = await picker.readBytes(item, signal);
        if (!owns(context)) return;
        if (item.kind === 'image') images.push({ buffer, filename: item.name });
        else files.push({ buffer, filename: item.name, mimeType: item.mimeType });
      }
      const result = submitted.length === 0
        ? (roster ? await owner.sendMessage(target.id, text, roster) : await owner.sendMessage(target.id, text))
        : await owner.sendMessage(target.id, text, {
          ...(roster ? { mentions: roster } : {}),
          ...(images.length ? { images } : {}),
          ...(files.length ? { files } : {}),
          signal,
        });
      // The view was left or replaced mid-flight: the outcome belongs to the old session only.
      if (!owns(context)) return;
      commit({ type: 'send.accepted', message: result.data.userMessage, draft, attachmentIds: submitted.map(item => item.id) });
      if (submitted.length) void releaseAttachments(picker, submitted);
      if (result.cacheWarning) {
        commit({ type: 'error.changed', error: toUiError(Object.assign(new Error('cache'), { code: 'CACHE_ERROR' })) });
      }
    } catch (error) {
      if (!owns(context)) return;
      // A definite rejection keeps the draft and its attachments; an unknown outcome keeps them
      // and the send lock, and is never retried automatically.
      const failure = toUiError(error);
      commit({ type: 'send.failed', unknown: unknownOutcome(failure.code), error: failure });
    }
    // The part lists are handed to the owner by reference; they are not mutated here afterwards.
  };

  const cancel = async () => {
    const now = stateRef.current;
    const target = session;
    if (!target || now.connection !== 'ready' || now.canceling || now.submitting
      || (now.status !== 'running' && !now.turnPending)) return;
    commit({ type: 'cancel.started' });
    try {
      await owner.cancelSession(target.id);
      commit({ type: 'cancel.accepted' });
      const latest = (await owner.getSession(target.id)).data.session;
      commit({ type: 'cancel.confirmed', status: latest.archived ? 'unavailable' : latest.status });
    } catch (error) {
      const failure = toUiError(error);
      commit({ type: 'cancel.failed', unknown: unknownOutcome(failure.code), error: failure });
    }
  };

  const loadOlder = async () => {
    const now = stateRef.current;
    const target = session;
    if (!target || !now.nextPage) return;
    try {
      if (now.timelineReady) {
        const page = (await owner.getTimeline(target.botId, now.nextPage)).data;
        commit({ type: 'timeline.loaded', payload: page, first: false });
      } else {
        const page = (await owner.getHistory(target.id, now.nextPage)).data;
        commit({ type: 'history.loaded', payload: page, first: false });
      }
    } catch (error) {
      commit({ type: 'error.changed', error: toUiError(error) });
    }
  };

  const resync = () => { rerun(); };

  return {
    state,
    send,
    pickImage: () => pickAttachment('image'),
    pickFile: () => pickAttachment('file'),
    removeAttachment,
    cancel,
    loadOlder,
    resync,
    setDraft: draft => commit({ type: 'draft.changed', draft }),
    confirmWelcome: welcome => commit({ type: 'welcome.synced', welcome, confirmed: true }),
  };
}

function useStateActive() {
  const [active, setActive] = useReducer((_value: boolean, next: AppStateStatus) => next === 'active',
    AppState.currentState !== 'background');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', setActive);
    return () => subscription.remove();
  }, []);
  return active;
}