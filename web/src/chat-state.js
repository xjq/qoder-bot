export const initialChatState = {
  messages: [], draft: '', attachments: [], mentions: [], status: 'idle', connection: 'loading', error: null, welcome: null,
  cursor: null, recoveryAnchor: null, hasAnchor: false, anchors: {}, seenIds: [], terminatedIds: [],
  nextPage: null, timelineReady: false, cache: null, submitting: false, turnPending: false,
  canceling: false, cancelHttp: false, completedSinceSend: false, statusKnown: false,
  // v22: live outcomes of messages this Bot relayed to another Bot. Kept for the open view
  // only (the Bot's own confirmation reply is the durable record); each is shown right after
  // the message that was last when it arrived.
  relayResults: [],
  // v23: sanitized GitHub MCP calls, each anchored to the message of its turn.
  mcpActivities: [],
};

// One record per call id: a tool-use frame creates it, the matching result frame completes it.
// Replayed frames (reconnect, history reload) merge into the existing record instead of
// adding a second one, so a call is never shown twice.
export function mergeMcpActivities(current, incoming) {
  const merged = new Map(current.map(activity => [activity.callId, activity]));
  for (const activity of incoming) {
    const previous = merged.get(activity.callId);
    const next = previous ? { ...previous }
      : { callId: activity.callId, serviceId: null, toolName: null, status: 'running', errorCategory: null, afterEventId: null, useEventId: null, resultEventId: null };
    for (const key of ['serviceId', 'toolName', 'afterEventId', 'useEventId', 'resultEventId']) {
      if (activity[key] !== undefined && activity[key] !== null) next[key] = activity[key];
    }
    // A call only moves forward: a replayed tool-use frame never reopens a finished call.
    const finished = activity.status === 'completed' || activity.status === 'failed';
    if (!previous || finished) {
      next.status = activity.status;
      next.errorCategory = activity.errorCategory ?? null;
    }
    merged.set(activity.callId, next);
  }
  return [...merged.values()];
}
const lastMessageId = messages => messages.filter(message => !temporary(message)).at(-1)?.id ?? null;
const activityFromFrame = (event, anchor) => event.type === 'mcp.tool_use'
  ? { callId: event.callId, serviceId: event.serviceId, toolName: event.toolName, status: event.status, useEventId: event.eventId, afterEventId: anchor }
  : { callId: event.callId, status: event.status, errorCategory: event.errorCategory, resultEventId: event.eventId, afterEventId: anchor };

const mergeImages = (previous, next) => {
  if (!Array.isArray(next?.images) || !Array.isArray(previous?.images)) return next;
  return { ...next, images: next.images.map((image, index) => image.data === null && previous.images[index]?.data
    ? { ...image, data: previous.images[index].data, mediaType: image.mediaType ?? previous.images[index].mediaType }
    : image) };
};

const upsert = (messages, message) => {
  const index = messages.findIndex(item => item.id === message.id);
  if (index < 0) return [...messages, message];
  return messages.map((item, at) => at === index ? mergeImages(item, message) : item);
};

const temporary = message => message.streaming || message.interrupted;

const mergeHistory = (current, items, first, hasHistory) => {
  const historyById = new Map(items.map(item => [item.id, item]));
  const messages = current.map(item => {
    const incoming = historyById.get(item.id);
    if (!incoming) return item;
    if (temporary(item)) return incoming;
    return Array.isArray(incoming.images) ? { ...item, images: mergeImages(item, incoming).images } : item;
  });
  const positions = new Map(messages.map((item, index) => [item.id, index]));
  if (!first || !items.some(item => positions.has(item.id))) {
    const additions = items.filter(item => !positions.has(item.id));
    return first && hasHistory ? [...messages, ...additions] : [...additions, ...messages];
  }
  // Shared IDs locate the page without sorting opaque IDs or moving existing live messages.
  const merged = [];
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

// Initialization advances only; older HTTP snapshots cannot make an unknown send retryable.
export function mergeWelcome(previous, latest, confirmed = false) {
  if (!latest || previous?.status === 'sent' || (!confirmed && previous?.status === 'unknown' && latest.status === 'pending')) return previous || null;
  return latest;
}

export function chatReducer(state, action) {
  switch (action.type) {
    case 'reset': return { ...initialChatState, status: action.status || 'idle', welcome: action.welcome || null };
    case 'welcome.synced': return { ...state, welcome: mergeWelcome(state.welcome, action.welcome, action.confirmed) };
    case 'draft.changed': return { ...state, draft: action.draft };
    case 'attachments.changed': return { ...state, attachments: action.attachments };
    case 'mentions.changed': return { ...state, mentions: action.mentions };
    case 'history.loaded': {
      const page = action.payload;
      const messages = mergeHistory(state.messages, page.items, action.first, state.cache !== null);
      const anchors = { ...state.anchors };
      for (const item of page.items) delete anchors[item.id];
      return {
        ...state, messages, nextPage: page.nextPage, timelineReady: false, cache: page.cache,
        welcome: mergeWelcome(state.welcome, page.session.welcome),
        anchors, hasAnchor: Object.keys(anchors).length > 0, recoveryAnchor: Object.values(anchors)[0] ?? null,
        cursor: action.first && state.cursor === null && !state.hasAnchor ? page.latestEventId : state.cursor,
        status: action.first && !state.statusKnown ? page.session.status : state.status,
        seenIds: [...new Set([...state.seenIds, ...page.items.map(item => item.id)])],
        terminatedIds: state.terminatedIds.filter(id => !page.items.some(item => item.id === id)),
        mcpActivities: mergeMcpActivities(state.mcpActivities, page.mcpActivities ?? []),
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
        ...state, messages, nextPage: page.nextPage, timelineReady: true,
        anchors, hasAnchor: Object.keys(anchors).length > 0, recoveryAnchor: Object.values(anchors)[0] ?? null,
        seenIds: [...new Set([...state.seenIds, ...page.items.map(item => item.id)])],
        terminatedIds: state.terminatedIds.filter(id => !page.items.some(item => item.id === id)),
      };
    }
    case 'connection.changed': return {
      ...state, connection: action.connection, error: action.error === undefined ? state.error : action.error,
      messages: ['reconnecting', 'error'].includes(action.connection) ? state.messages.filter(message => !temporary(message)) : state.messages,
    };
    case 'error.changed': return { ...state, error: action.error };
    case 'relay.result': {
      const { type, sessionId, ...result } = action.event;
      const results = state.relayResults ?? [];
      if (results.some(item => item.eventId === result.eventId)) return state;
      // Anchored to the instruction the user typed for it, so the line sits between that
      // message and the Bot's confirmation reply even once the reply has started streaming.
      const afterMessageId = state.messages.findLast(message => message.role === 'user' && !message.sender)?.id
        ?? state.messages[state.messages.length - 1]?.id ?? null;
      return { ...state, relayResults: [...results, { ...result, afterMessageId, checking: false }] };
    }
    case 'relay.check.started':
      return { ...state, relayResults: (state.relayResults ?? []).map(item => item.eventId === action.eventId ? { ...item, checking: true } : item) };
    case 'relay.checked':
      return { ...state, relayResults: (state.relayResults ?? []).map(item => item.eventId !== action.eventId ? item
        : { ...item, checking: false, ...(action.status === 'confirmed' ? { status: 'sent', error: null, targetSessionId: action.targetSessionId, targetMessageId: action.targetMessageId } : {}) }) };
    case 'relay.check.failed':
      return { ...state, relayResults: (state.relayResults ?? []).map(item => item.eventId === action.eventId ? { ...item, checking: false } : item) };
    case 'status.synced': return { ...state, status: action.status, statusKnown: true, turnPending: action.status === 'idle' && action.releasePending ? false : state.turnPending };
    case 'send.started': return { ...state, submitting: true, turnPending: true, completedSinceSend: false, error: null };
    case 'send.accepted': return {
      ...state, submitting: false,
      messages: state.messages.some(item => item.id === action.message.id && !temporary(item))
        ? state.messages.map(item => item.id === action.message.id && Array.isArray(action.message.images)
          ? { ...item, images: mergeImages(item, action.message).images } : item)
        : upsert(state.messages, action.message),
      draft: state.draft === action.draft ? '' : state.draft,
      attachments: state.draft === action.draft ? [] : state.attachments,
      mentions: state.draft === action.draft ? [] : state.mentions,
      turnPending: !state.completedSinceSend,
    };
    case 'send.failed': return { ...state, submitting: false, turnPending: action.unknown === true, error: action.error };
    case 'cancel.started': return { ...state, canceling: true, cancelHttp: false, error: null };
    case 'cancel.accepted': return { ...state, cancelHttp: true };
    case 'cancel.confirmed': {
      if (!state.cancelHttp || action.status !== 'idle') return state;
      // Remember unfinished IDs even after disconnect removed their bubbles; they are not final/seen IDs.
      const terminatedIds = [...new Set([...state.terminatedIds, ...Object.keys(state.anchors), ...state.messages.filter(temporary).map(message => message.id)])];
      return {
        ...state, canceling: false, cancelHttp: false, turnPending: false, status: 'idle',
        messages: state.messages.filter(message => !temporary(message) || message.text.length > 0 || message.images?.length > 0)
          .map(message => temporary(message) ? { ...message, streaming: false, interrupted: true } : message),
        terminatedIds, anchors: {}, hasAnchor: false, recoveryAnchor: null,
      };
    }
    case 'cancel.failed': return { ...state, canceling: action.unknown === true, error: action.error };
    case 'stream.event': {
      const { event, frameId } = action.payload;
      if (frameId && state.seenIds.includes(frameId)) return state;
      let next = frameId ? { ...state, cursor: frameId, seenIds: [...state.seenIds, frameId] } : state;
      switch (event.type) {
        case 'ready': return { ...next, connection: 'ready', error: null };
        case 'message.start': case 'message.delta': {
          if (state.seenIds.includes(event.messageId) || state.terminatedIds.includes(event.messageId)) return state;
          const previous = state.messages.find(item => item.id === event.messageId);
          const text = event.type === 'message.start' ? '' : (previous?.text || '') + event.text;
          const anchors = Object.hasOwn(state.anchors, event.messageId)
            ? { ...state.anchors }
            : { ...state.anchors, [event.messageId]: state.hasAnchor ? state.recoveryAnchor : state.cursor };
          return {
            ...next, anchors, hasAnchor: true, recoveryAnchor: Object.values(anchors)[0],
            messages: upsert(state.messages, { id: event.messageId, sessionId: event.sessionId, role: 'assistant', text, createdAt: null, speaker: null, streaming: true }),
            turnPending: true,
          };
        }
        case 'message.complete': {
          const anchors = { ...state.anchors };
          delete anchors[event.message.id];
          return { ...next, messages: upsert(state.messages, event.message), anchors, hasAnchor: Object.keys(anchors).length > 0, recoveryAnchor: Object.values(anchors)[0] ?? null, terminatedIds: state.terminatedIds.filter(id => id !== event.message.id) };
        }
        case 'session.status': return {
          ...next, status: event.archived ? 'unavailable' : event.status, statusKnown: true,
          turnPending: event.status === 'idle' ? false : state.turnPending,
          completedSinceSend: event.status === 'idle' && state.turnPending ? true : state.completedSinceSend,
        };
        case 'mcp.tool_use': case 'mcp.tool_result': {
          // Defensive mirror of the server rule: only a catalog service's call is shown, and a
          // result only completes a call already on screen. Anything else just advances the cursor.
          const known = state.mcpActivities.some(activity => activity.callId === event.callId);
          if (event.type === 'mcp.tool_use' ? event.serviceId === null : !known) return next;
          return { ...next, mcpActivities: mergeMcpActivities(state.mcpActivities, [activityFromFrame(event, lastMessageId(state.messages))]) };
        }
        case 'error': {
          // v17 GROUP_NO_MEMBER_REPLY is a per-round sanitized notice written after the idle
          // frame while the stream stays open: it must not stop reconnection or block sending.
          const notice = event.error.code === 'CACHE_ERROR' || event.error.code === 'GROUP_NO_MEMBER_REPLY';
          return { ...next, error: event.error, connection: notice ? state.connection : event.error.retryable ? 'reconnecting' : 'error' };
        }
        default: return next;
      }
    }
    default: return state;
  }
}
