const failure = (code = 'CLOUD_ERROR', status = 502, retryable = false) => Object.assign(new Error('桌面业务连接失败'), { code, status, retryable });
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const aborted = () => new DOMException('本地请求已取消', 'AbortError');
const CHUNK_SIZE = 1024 * 1024;

// Attachments cross IPC as ordered raw-byte chunks; the main process reassembles and enforces limits.
async function stageAttachments(bridge, parts, requestId, revision, signal) {
  if (typeof bridge.stageAttachment !== 'function') throw failure();
  let attachmentIndex = 0;
  for (const { kind, blob } of parts) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const name = typeof blob.name === 'string' && blob.name ? blob.name : 'attachment';
    const mimeType = typeof blob.type === 'string' ? blob.type : '';
    const chunks = Math.max(1, Math.ceil(bytes.byteLength / CHUNK_SIZE));
    for (let chunkIndex = 0; chunkIndex < chunks; chunkIndex++) {
      if (signal?.aborted) throw aborted();
      const result = await bridge.stageAttachment({
        kind, attachmentIndex, chunkIndex, name, mimeType,
        bytes: bytes.subarray(chunkIndex * CHUNK_SIZE, (chunkIndex + 1) * CHUNK_SIZE),
      }, { requestId, revision });
      if (result?.ok !== true) throw failure(result?.error?.code, result?.status, result?.error?.retryable);
    }
    attachmentIndex++;
  }
}

function operationFor(url, method, body) {
  const parts = url.pathname.split('/').slice(2).map(decodeURIComponent);
  if (body !== undefined && !object(body)) throw failure('INVALID_INPUT', 400);
  if ([...url.searchParams.keys()].some(key => key !== 'page') || url.searchParams.getAll('page').length > 1) throw failure('INVALID_INPUT', 400);
  const page = url.searchParams.has('page') ? { page: url.searchParams.get('page') } : {};
  if (parts[0] === 'config' && parts.length === 1) {
    if (method === 'GET') return ['getConfig', {}];
    if (method === 'POST') return ['configure', body ?? {}];
    if (method === 'DELETE') return ['disconnect', body ?? {}];
  }
  if (parts[0] === 'environment' && parts[1] === 'default' && parts.length === 2 && method === 'POST') return ['ensureEnvironment', body ?? {}];
  // Issue #120: model catalog for the creation dialog. A desktop shell without the listModels
  // bridge is rejected below, and the dialog then keeps its model menu hidden.
  if (parts[0] === 'models' && parts.length === 1 && method === 'GET' && !url.searchParams.has('page')) return ['listModels', {}];
  if (parts[0] === 'desktop' && parts[1] === 'update') {
    if (parts.length === 2 && method === 'GET') return ['getUpdateState', {}];
    if (parts.length === 3 && parts[2] === 'check' && method === 'POST') return ['checkForUpdates', body ?? {}];
    if (parts.length === 3 && parts[2] === 'install' && method === 'POST') return ['installUpdate', body ?? {}];
  }
  if (parts[0] === 'bots') {
    if (parts.length === 1 && method === 'GET') return ['listBots', page];
    if (parts.length === 1 && method === 'POST') return ['createBot', body ?? {}];
    // C161: the fixed group-creation path must not be mistaken for a botId segment.
    if (parts.length === 2 && parts[1] === 'group' && method === 'POST') return ['createGroupBot', body ?? {}];
    if (parts[1]) {
      if (body && Object.hasOwn(body, 'botId')) throw failure('INVALID_INPUT', 400);
      const input = { botId: parts[1], ...body };
      if (parts.length === 2 && method === 'GET') return ['getBot', input];
      if (parts.length === 2 && method === 'DELETE') return ['archiveBot', input];
      if (parts.length === 3 && parts[2] === 'members' && method === 'GET') return ['getGroupMembers', input];
      if (parts.length === 3 && parts[2] === 'members' && method === 'POST') return ['updateGroupMembers', input];
      if (parts.length === 4 && parts[2] === 'members' && parts[3] === 'check' && method === 'POST') return ['checkGroupMembers', input];
      if (parts.length === 3 && parts[2] === 'session' && method === 'GET') return ['findSession', input];
      if (parts.length === 3 && parts[2] === 'session' && method === 'POST') return ['startSession', input];
      if (parts.length === 3 && parts[2] === 'messages' && method === 'GET') return ['getTimeline', { ...input, ...page }];
      if (method === 'POST' && parts.length === 3 && parts[2] === 'name') return ['renameBot', input];
      if (method === 'POST' && parts.length === 4 && parts[2] === 'name' && parts[3] === 'check') return ['checkBotName', input];
      if (method === 'POST' && parts.length === 3 && parts[2] === 'group') return ['moveBot', input];
      if (method === 'POST' && parts.length === 4 && parts[2] === 'group' && parts[3] === 'check') return ['checkBotGroup', input];
      // Issue #127: the properties panel of a single-chat Bot. Model reads and writes take no query
      // parameter; the routine list pages exactly like the timeline.
      if (!url.searchParams.has('page') && parts.length === 3 && parts[2] === 'model' && method === 'GET') return ['getBotModel', input];
      if (!url.searchParams.has('page') && parts.length === 3 && parts[2] === 'model' && method === 'POST') return ['updateBotModel', input];
      if (!url.searchParams.has('page') && parts.length === 4 && parts[2] === 'model' && parts[3] === 'check' && method === 'POST') return ['checkBotModel', input];
      if (parts.length === 3 && parts[2] === 'routines' && method === 'GET') return ['listRoutines', { ...input, ...page }];
      if (method === 'POST' && parts.length === 5 && parts[2] === 'routines' && ['pause', 'resume', 'check'].includes(parts[4]) && !url.searchParams.has('page')) {
        // The routine identity comes from the path only: a body that carries it is a mismatch, never merged.
        if (body && (Object.hasOwn(body, 'routineId') || Object.hasOwn(body, 'botId'))) throw failure('INVALID_INPUT', 400);
        return [`${parts[4]}Routine`, { botId: parts[1], routineId: parts[3], ...(body ?? {}) }];
      }
    }
  }
  if (parts[0] === 'sessions' && parts[1]) {
    if (body && Object.hasOwn(body, 'sessionId')) throw failure('INVALID_INPUT', 400);
    const input = { sessionId: parts[1], ...body };
    if (parts.length === 2 && method === 'GET') return ['getSession', input];
    if (parts.length === 3 && parts[2] === 'messages' && method === 'GET') return ['getHistory', { ...input, ...page }];
    if (parts.length === 3 && parts[2] === 'messages' && method === 'POST') return ['sendMessage', input];
    if (parts.length === 3 && parts[2] === 'cancel' && method === 'POST') return ['cancelSession', input];
  }
  throw failure('INVALID_INPUT', 400);
}

export async function requestDesktop(url, { method, body, signal, revision }) {
  if (signal?.aborted) throw aborted();
  let attachmentParts = null;
  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    const images = body.getAll('image');
    const files = body.getAll('file');
    if (images.length || files.length) {
      attachmentParts = [...images.map(blob => ({ kind: 'image', blob })), ...files.map(blob => ({ kind: 'file', blob }))];
    }
    // C161/v17: optional group mentions cross IPC as a botId array, never as raw form text.
    const rawMentions = body.get('mentions');
    const text = String(body.get('text') ?? '');
    body = { text };
    if (rawMentions !== null && rawMentions !== undefined && String(rawMentions).length) {
      let mentions;
      try { mentions = JSON.parse(String(rawMentions)); } catch { throw failure('INVALID_INPUT', 400); }
      if (!Array.isArray(mentions) || mentions.some(entry => typeof entry !== 'string')) throw failure('INVALID_INPUT', 400);
      if (mentions.length) body.mentions = mentions;
    }
  }
  const [operation, input] = operationFor(url, method.toUpperCase(), body);
  const bridge = globalThis.qoderbot;
  if (typeof bridge?.[operation] !== 'function') throw failure();
  const requestId = crypto.randomUUID();
  if (attachmentParts) {
    if (operation !== 'sendMessage') throw failure('INVALID_INPUT', 400);
    try {
      await stageAttachments(bridge, attachmentParts, requestId, revision, signal);
      if (signal?.aborted) throw aborted();
    } catch (error) {
      void Promise.resolve(bridge.abort?.({ requestId })).catch(() => {});
      throw error;
    }
  }
  return new Promise((resolve, reject) => {
    const abort = () => {
      reject(aborted());
      void Promise.resolve(bridge.abort?.({ requestId })).catch(() => {});
    };
    signal?.addEventListener('abort', abort, { once: true });
    try {
      Promise.resolve(bridge[operation](input, { requestId, revision })).then(resolve, reject)
        .finally(() => signal?.removeEventListener('abort', abort));
    } catch (error) {
      signal?.removeEventListener('abort', abort);
      reject(error);
    }
  });
}

export async function subscribeDesktop(sessionId, { cursor, signal, revision, onEvent }) {
  if (signal?.aborted) return;
  const bridge = globalThis.qoderbot;
  if (['subscribe', 'onStream', 'unsubscribe', 'acknowledge'].some(name => typeof bridge?.[name] !== 'function')) throw failure();
  const subscriptionId = crypto.randomUUID();
  let sequence = 0;
  let settled = false;
  let unsubscribeListener;
  return new Promise((resolve, reject) => {
    const finish = error => {
      if (settled) return;
      settled = true;
      unsubscribeListener?.();
      signal?.removeEventListener('abort', abort);
      void Promise.resolve(bridge.unsubscribe({ subscriptionId })).catch(() => {});
      if (error) reject(error); else resolve();
    };
    const abort = () => finish();
    unsubscribeListener = bridge.onStream(packet => {
      if (settled || packet?.subscriptionId !== subscriptionId || packet.revision !== revision || packet.sessionId !== sessionId) return;
      try {
        if (packet.kind === 'heartbeat') return;
        if (packet.kind === 'end') {
          if (!object(packet.result) || typeof packet.result.ok !== 'boolean') throw failure();
          finish(packet.result.ok ? undefined : failure(packet.result.error?.code, packet.result.status, packet.result.error?.retryable));
          return;
        }
        if (packet.kind !== 'frame' || packet.sequence !== sequence + 1 || !object(packet.frame)
          || (packet.frame.frameId !== null && typeof packet.frame.frameId !== 'string')) throw failure();
        onEvent(packet.frame);
        sequence = packet.sequence;
        void Promise.resolve(bridge.acknowledge({ subscriptionId, sequence })).then(result => {
          if (result?.ok !== true) finish(failure());
        }, () => finish(failure()));
      } catch (error) { finish(error); }
    });
    signal?.addEventListener('abort', abort, { once: true });
    try {
      Promise.resolve(bridge.subscribe({ sessionId, ...(cursor ? { cursor } : {}) }, { subscriptionId, revision })).then(result => {
        if (result?.ok !== true) finish(failure(result?.error?.code, result?.status, result?.error?.retryable));
      }, () => finish(failure()));
    } catch { finish(failure()); }
  });
}
