import { AppError, asAppError } from './errors.mjs';

const DEFAULT_BASE = 'https://api.qoder.com/api/v1/cloud';
export const SESSION_AGENT_PATCH_BETA = 'session-agent-patch-2026-07-21';
const BODY_NETWORK_CODES = new Set(['UND_ERR_SOCKET', 'UND_ERR_BODY_TIMEOUT', 'ECONNRESET', 'ETIMEDOUT']);
const unknownCode = (operation) => ({
  createAgent: 'CREATE_OUTCOME_UNKNOWN', createSession: 'CREATE_OUTCOME_UNKNOWN',
  createEnvironment: 'ENVIRONMENT_CREATE_UNKNOWN', sendMessage: 'SEND_OUTCOME_UNKNOWN',
  sendCustomToolResult: 'SEND_OUTCOME_UNKNOWN',
  cancelSession: 'CANCEL_OUTCOME_UNKNOWN', archiveAgent: 'DELETE_OUTCOME_UNKNOWN',
  updateAgent: 'UPDATE_OUTCOME_UNKNOWN', updateSession: 'UPDATE_OUTCOME_UNKNOWN',
  createDeployment: 'CREATE_OUTCOME_UNKNOWN', updateDeployment: 'UPDATE_OUTCOME_UNKNOWN',
  pauseDeployment: 'UPDATE_OUTCOME_UNKNOWN', unpauseDeployment: 'UPDATE_OUTCOME_UNKNOWN',
  archiveDeployment: 'DELETE_OUTCOME_UNKNOWN', createSkill: 'SKILL_CREATE_OUTCOME_UNKNOWN',
  createGroupAgent: 'CREATE_OUTCOME_UNKNOWN', updateAgentMultiagent: 'UPDATE_OUTCOME_UNKNOWN',
  createMemoryStore: 'MEMORY_STORE_CREATE_UNKNOWN', createInlineSession: 'CREATE_OUTCOME_UNKNOWN',
  createVault: 'CREATE_OUTCOME_UNKNOWN', createVaultCredential: 'CREATE_OUTCOME_UNKNOWN',
  updateVaultCredential: 'UPDATE_OUTCOME_UNKNOWN',
  createDream: 'DREAM_CREATE_OUTCOME_UNKNOWN', archiveSession: 'SESSION_ARCHIVE_OUTCOME_UNKNOWN',
})[operation];

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const SESSION_AGENT_FIELDS = new Set(['model', 'mcp_servers', 'tools']);
function segment(value) {
  if (typeof value !== 'string' || !value || value === '.' || value === '..') throw new AppError('INVALID_INPUT');
  try { return encodeURIComponent(value); } catch { throw new AppError('INVALID_INPUT'); }
}

function pagination(page, extra = {}) {
  const params = new URLSearchParams({ limit: '100', ...extra });
  if (page !== undefined && page !== null) {
    if (typeof page !== 'string') throw new AppError('INVALID_INPUT');
    params.set('page', page);
  }
  return `?${params}`;
}

function httpError(response, operation, resource, vaultBound = false) {
  const status = response.status;
  if (status === 401) return new AppError('PAT_INVALID');
  if (status === 403) return new AppError('CLOUD_FORBIDDEN');
  // C028: a well-formed session create carrying vault_ids that upstream rejects with 400/404 is
  // attributed to an unavailable vault (heuristic: error bodies are never read). Bindings stay intact.
  if (vaultBound && operation === 'createSession' && (status === 400 || status === 404)) return new AppError('VAULT_UNAVAILABLE');
  // C001 real-cloud evidence: referencing a missing/archived member in a multiagent
  // create/update returns 404 not_found_error (official docs wrongly say 400).
  if (status === 404 && (operation === 'createGroupAgent' || operation === 'updateAgentMultiagent')) {
    return new AppError('GROUP_MEMBER_INVALID');
  }
  if (status === 404) return new AppError(resource === 'agent' ? 'BOT_NOT_FOUND'
    : resource === 'session' ? 'SESSION_NOT_FOUND' : resource === 'deployment' ? 'ROUTINE_NOT_FOUND'
      : resource === 'vault' ? 'VAULT_UNAVAILABLE'
        : resource === 'file' || resource === 'skill' || resource === 'memory_store' || resource === 'dream' ? 'CLOUD_ERROR' : 'DEFAULT_ENVIRONMENT_UNAVAILABLE');
  if (status === 429) return new AppError('CLOUD_RATE_LIMIT', { retryAfter: response.headers?.get('retry-after') });
  if (status === 400) return new AppError('INVALID_INPUT');
  // A skill package over the upstream size limit is a definite rejection, not an unknown outcome.
  if (status === 413 && operation === 'createSkill') return new AppError('INVALID_INPUT');
  if (status === 409) return new AppError(operation === 'sendMessage' ? 'SESSION_BUSY'
    : operation === 'createDream' ? 'DREAM_BUSY'
    : operation === 'updateAgent' || operation === 'updateAgentMultiagent' ? 'BOT_UPDATE_CONFLICT'
      : operation === 'archiveAgent' ? 'BOT_BUSY'
        : ['updateDeployment', 'pauseDeployment', 'unpauseDeployment'].includes(operation) ? 'UPDATE_OUTCOME_UNKNOWN'
          : operation === 'archiveDeployment' ? 'DELETE_OUTCOME_UNKNOWN'
            : resource === 'session' ? 'SESSION_UNAVAILABLE'
              : resource === 'environment' ? 'DEFAULT_ENVIRONMENT_UNAVAILABLE' : 'CLOUD_ERROR');
  if (status >= 500 && status <= 599) {
    const unknown = unknownCode(operation);
    return unknown ? new AppError(unknown) : new AppError('CLOUD_ERROR', { retryable: true });
  }
  return new AppError('CLOUD_ERROR');
}

export function createQcaClient({ fetchImpl = fetch, baseUrl = DEFAULT_BASE, pat, signal, timeoutMs = 30000, encodeFileUpload } = {}) {
  let base;
  try {
    if (encodeFileUpload !== undefined && typeof encodeFileUpload !== 'function') throw new Error();
    const parsed = new URL(baseUrl);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new Error();
    }
    base = parsed.href.replace(/\/+$/, '');
    if (typeof fetchImpl !== 'function' || !Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error();
  } catch { throw new AppError('INVALID_INPUT'); }

  async function request(path, { operation, resource, method = 'GET', input, formData, operationId, stream = false, cursor, vaultBound = false, timeoutMs: perRequestTimeout, rawBody, contentType, extraHeaders } = {}) {
    if (typeof pat !== 'string' || !pat.trim()) throw new AppError('PAT_REQUIRED');
    if (signal?.aborted) throw new AppError('CONFIG_CHANGED');
    const controller = new AbortController();
    const requestSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    let timedOut = false;
    let submitted = false;
    let phase = 'fetch';
    const abortError = () => submitted && unknownCode(operation) ? new AppError(unknownCode(operation))
      : new AppError(timedOut ? 'CLOUD_TIMEOUT' : 'CONFIG_CHANGED');
    let onAbort;
    const interrupted = new Promise((resolve, reject) => {
      onAbort = () => reject(abortError());
      requestSignal.addEventListener('abort', onAbort, { once: true });
    });
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, perRequestTimeout ?? timeoutMs);
    try {
      const headers = new Headers({ authorization: `Bearer ${pat}`, accept: stream ? 'text/event-stream' : 'application/json' });
      if (input !== undefined) headers.set('content-type', 'application/json');
      else if (contentType !== undefined) headers.set('content-type', contentType);
      if (operationId !== undefined) headers.set('idempotency-key', operationId);
      if (cursor !== undefined && cursor !== null) headers.set('last-event-id', cursor);
      if (extraHeaders && typeof extraHeaders === 'object') {
        for (const [key, value] of Object.entries(extraHeaders)) headers.set(key, value);
      }
      const init = { method, headers, signal: requestSignal, redirect: 'error' };
      if (input !== undefined) init.body = JSON.stringify(input);
      else if (formData !== undefined) init.body = formData;
      else if (rawBody !== undefined) init.body = rawBody;
      return await Promise.race([interrupted, (async () => {
        submitted = true;
        const response = await fetchImpl(base + path, init);
        if (requestSignal.aborted) {
          try { Promise.resolve(response.body?.cancel()).catch(() => {}); } catch { /* The interrupted request owns no body. */ }
          throw abortError();
        }
        if (!response.ok) {
          // Never read or retain error bodies; they may contain credentials or user payloads.
          const error = httpError(response, operation, resource, vaultBound);
          try { Promise.resolve(response.body?.cancel()).catch(() => {}); } catch { /* The safe HTTP error wins. */ }
          throw error;
        }
        if (stream) return response;
        if (response.status === 204) return null;
        phase = 'body';
        const data = await response.json();
        return operation === 'cancelSession' ? { status: response.status, data } : data;
      })()]);
    } catch (error) {
      if (error instanceof AppError) throw asAppError(error);
      if (requestSignal.aborted) throw abortError();
      if (submitted && unknownCode(operation)) throw new AppError(unknownCode(operation));
      const retryable = submitted && (phase === 'fetch' || (method === 'GET'
        && !(error instanceof SyntaxError) && BODY_NETWORK_CODES.has(error?.cause?.code)));
      throw new AppError(submitted ? 'CLOUD_ERROR' : 'INVALID_INPUT', { retryable });
    } finally {
      clearTimeout(timer);
      requestSignal.removeEventListener('abort', onAbort);
      // For SSE, the composed signal remains connected to the caller after headers arrive.
    }
  }

  return Object.freeze({
    listModels: () => request('/models', { operation: 'listModels' }),
    listEnvironments: async (page) => request('/environments' + pagination(page), { resource: 'environment' }),
    createEnvironment: (input) => request('/environments', { operation: 'createEnvironment', resource: 'environment', method: 'POST', input }),
    listAgents: async (page) => request('/agents' + pagination(page), { resource: 'agent' }),
    createAgent: (input, { operationId } = {}) => request('/agents', { operation: 'createAgent', resource: 'agent', method: 'POST', input, operationId }),
    createGroupAgent: (input, { operationId } = {}) => request('/agents', { operation: 'createGroupAgent', resource: 'agent', method: 'POST', input, operationId }),
    getAgent: async (id) => request('/agents/' + segment(id), { resource: 'agent' }),
    updateAgentDescription: async (id, description, version) => request('/agents/' + segment(id),
      { operation: 'updateAgent', resource: 'agent', method: 'POST', input: { description, version } }),
    updateAgentName: async (id, fields, version) => request('/agents/' + segment(id),
      { operation: 'updateAgent', resource: 'agent', method: 'POST', input: { ...fields, version } }),
    // Issue #114: partial model update. Only {model, version} is sent; name/description/system/
    // tools/skills/multiagent/metadata are never resent (a group roster holding an archived
    // member must not be re-validated upstream). No Idempotency-Key, no implicit retry.
    updateAgentModel: async (id, model, version) => {
      if (!model || typeof model !== 'object' || Array.isArray(model)
        || typeof model.id !== 'string' || !model.id
        || !Number.isSafeInteger(model.context_window) || model.context_window <= 0
        || !Number.isSafeInteger(version) || version <= 0) throw new AppError('INVALID_INPUT');
      return request('/agents/' + segment(id), {
        operation: 'updateAgent', resource: 'agent', method: 'POST',
        input: { model: { id: model.id, context_window: model.context_window }, version },
      });
    },
    // Partial update: only {multiagent, system, version}; description/tools/skills/metadata stay untouched.
    updateAgentMultiagent: async (id, fields, version) => request('/agents/' + segment(id),
      { operation: 'updateAgentMultiagent', resource: 'agent', method: 'POST', input: { ...fields, version } }),
    archiveAgent: async (id) => request('/agents/' + segment(id) + '/archive', { operation: 'archiveAgent', resource: 'agent', method: 'POST' }),
    listSessions: async (agentId, page, { includeArchived = false } = {}) => {
      if (typeof agentId !== 'string' || !agentId) throw new AppError('INVALID_INPUT');
      return request('/sessions' + pagination(page, { agent_id: agentId, order: 'desc', include_archived: String(includeArchived === true) }),
        { resource: 'session' });
    },
    createSession: (agentId, environmentId, metadata, resources, vaultIds) => {
      if (vaultIds !== undefined && (!Array.isArray(vaultIds) || vaultIds.some(id => typeof id !== 'string' || !id))) throw new AppError('INVALID_INPUT');
      return request('/sessions', { operation: 'createSession', resource: 'session', method: 'POST',
        vaultBound: Array.isArray(vaultIds) && vaultIds.length > 0,
        input: { agent: agentId, environment_id: environmentId, ...(metadata ? { metadata } : {}), ...(resources ? { resources } : {}),
          ...(vaultIds?.length ? { vault_ids: vaultIds } : {}) } });
    },
    updateSessionMetadata: (id, metadata) => request('/sessions/' + segment(id),
      { operation: 'updateSession', resource: 'session', method: 'POST', input: { metadata } }),
    // Issue #148 (probe 2026-12-30): an existing Session accepts a direct `agent.tools`
    // replacement without the beta header; every tool is resent, so callers merge first.
    updateSessionTools: (id, tools) => {
      if (!Array.isArray(tools) || tools.some(tool => !tool || typeof tool !== 'object' || typeof tool.type !== 'string')) {
        throw new AppError('INVALID_INPUT');
      }
      return request('/sessions/' + segment(id), { operation: 'updateSession', resource: 'session', method: 'POST', input: { agent: { tools } } });
    },
    updateAgentTools: async (id, tools, version) => request('/agents/' + segment(id),
      { operation: 'updateAgent', resource: 'agent', method: 'POST', input: { tools, version } }),
    updateSessionModel: (id, model) => request('/sessions/' + segment(id),
      { operation: 'updateSession', resource: 'session', method: 'POST',
        extraHeaders: { 'x-qoder-beta': SESSION_AGENT_PATCH_BETA },
        input: { agent: { model } } }),
    getSession: async (id) => request('/sessions/' + segment(id), { resource: 'session' }),
    // Issue #149: session-agent-patch beta. Whitelisted partial Agent patch for an existing
    // Session: {model?, mcp_servers?, tools?} only — never vault_ids (upstream rejects it with 400).
    updateSessionAgent: (id, agentPatch) => {
      if (!object(agentPatch) || !Object.keys(agentPatch).length
        || Object.keys(agentPatch).some(key => !SESSION_AGENT_FIELDS.has(key))) throw new AppError('INVALID_INPUT');
      return request('/sessions/' + segment(id), { operation: 'updateSession', resource: 'session', method: 'POST',
        extraHeaders: { 'x-qoder-beta': SESSION_AGENT_PATCH_BETA }, input: { agent: agentPatch } });
    },
    // Issue #149: short-lived inline-Agent Session (internal read-only connection probe only).
    createInlineSession: (agentConfig, environmentId, { title, metadata, vaultIds } = {}) => {
      if (!object(agentConfig) || typeof environmentId !== 'string' || !environmentId) throw new AppError('INVALID_INPUT');
      if (vaultIds !== undefined && (!Array.isArray(vaultIds) || vaultIds.length !== 1 || typeof vaultIds[0] !== 'string' || !vaultIds[0])) throw new AppError('INVALID_INPUT');
      if (metadata !== undefined && !object(metadata)) throw new AppError('INVALID_INPUT');
      return request('/sessions', { operation: 'createInlineSession', resource: 'session', method: 'POST', vaultBound: true,
        input: { agent: agentConfig, environment_id: environmentId, ...(title ? { title } : {}),
          ...(metadata ? { metadata } : {}), vault_ids: vaultIds } });
    },
    // Issue #149: Agent partial update carrying exactly the MCP configuration. No Idempotency-Key
    // and no implicit retry: an unknown outcome is reconciled by a read, never a replay.
    updateAgentMcp: (id, fields, version) => {
      if (!object(fields) || Object.keys(fields).some(key => !['mcp_servers', 'tools', 'metadata'].includes(key))
        || !Array.isArray(fields.mcp_servers) || !Array.isArray(fields.tools) || !object(fields.metadata)
        || !Number.isSafeInteger(version) || version <= 0) throw new AppError('INVALID_INPUT');
      return request('/agents/' + segment(id), { operation: 'updateAgent', resource: 'agent', method: 'POST',
        input: { mcp_servers: fields.mcp_servers, tools: fields.tools, metadata: fields.metadata, version } });
    },
    listDeploymentRuns: async (deploymentId, page = null) => {
      if (typeof deploymentId !== 'string' || !deploymentId) throw new AppError('INVALID_INPUT');
      return request('/deployments/' + segment(deploymentId) + '/runs' + pagination(page), { resource: 'deployment' });
    },
    // Issue #149: read-only member-thread history (group MCP call reconciliation).
    listThreadEvents: async (sessionId, threadId, page = null) => request('/sessions/' + segment(sessionId) + '/threads/' + segment(threadId) + '/events' + pagination(page, { order: 'desc' }),
      { resource: 'session' }),
    listEvents: async (sessionId, page) => request('/sessions/' + segment(sessionId) + '/events' + pagination(page, { order: 'desc' }),
      { resource: 'session' }),
    // C023: read-only thread roster for authoritative speaker attribution (C001 superset tolerated).
    listSessionThreads: async (sessionId, page) => request('/sessions/' + segment(sessionId) + '/threads' + pagination(page),
      { resource: 'session' }),
    uploadFile: async (buffer, filename, mimeType) => {
      // Platforms whose multipart serialization differs from the default form encoder inject
      // one that returns { body, contentType? }; without contentType the body is sent as a form.
      if (encodeFileUpload) {
        const encoded = await encodeFileUpload({ buffer, filename, mimeType });
        if (encoded === null || typeof encoded !== 'object' || !('body' in encoded)) throw new AppError('INVALID_INPUT');
        const custom = encoded.contentType === undefined ? { formData: encoded.body } : { rawBody: encoded.body, contentType: encoded.contentType };
        return request('/files', { operation: 'uploadFile', resource: 'file', method: 'POST', timeoutMs: 120000, ...custom });
      }
      const form = new FormData();
      form.append('file', new Blob([buffer], { type: mimeType }), filename);
      form.append('name', filename);
      return request('/files', { operation: 'uploadFile', resource: 'file', method: 'POST', formData: form, timeoutMs: 120000 });
    },
    addSessionResource: async (sessionId, fileId) => request('/sessions/' + segment(sessionId) + '/resources',
      { operation: 'addSessionResource', resource: 'session', method: 'POST', input: { type: 'file', file_id: fileId }, timeoutMs: 120000 }),
    sendMessage: async (sessionId, content) => request('/sessions/' + segment(sessionId) + '/events', {
      operation: 'sendMessage', resource: 'session', method: 'POST', input: { events: [{ type: 'user.message', content }] } }),
    // Issue #148: one atomic event batch on a Session (a relayed user.message immediately
    // followed by its system.message record). Same outcome mapping as sendMessage.
    sendEvents: async (sessionId, events) => request('/sessions/' + segment(sessionId) + '/events',
      { operation: 'sendMessage', resource: 'session', method: 'POST', input: { events } }),
    cancelSession: async (sessionId) => request('/sessions/' + segment(sessionId) + '/cancel',
      { operation: 'cancelSession', resource: 'session', method: 'POST' }),
    sendCustomToolResult: async (sessionId, customToolUseId, text) => request('/sessions/' + segment(sessionId) + '/events', {
      operation: 'sendCustomToolResult', resource: 'session', method: 'POST',
      input: { events: [{ type: 'user.custom_tool_result', custom_tool_use_id: customToolUseId, content: [{ type: 'text', text }] }] },
    }),
    listDeployments: async (agentId, page, { includeArchived = false } = {}) => {
      if (typeof agentId !== 'string' || !agentId) throw new AppError('INVALID_INPUT');
      return request('/deployments' + pagination(page, { agent_id: agentId, include_archived: String(includeArchived === true) }),
        { resource: 'deployment' });
    },
    createDeployment: (input) => request('/deployments', { operation: 'createDeployment', resource: 'deployment', method: 'POST', input }),
    getDeployment: async (id) => request('/deployments/' + segment(id), { resource: 'deployment' }),
    updateDeployment: (id, fields) => request('/deployments/' + segment(id),
      { operation: 'updateDeployment', resource: 'deployment', method: 'POST', input: fields }),
    pauseDeployment: (id) => request('/deployments/' + segment(id) + '/pause',
      { operation: 'pauseDeployment', resource: 'deployment', method: 'POST' }),
    unpauseDeployment: (id) => request('/deployments/' + segment(id) + '/unpause',
      { operation: 'unpauseDeployment', resource: 'deployment', method: 'POST' }),
    archiveDeployment: (id) => request('/deployments/' + segment(id) + '/archive',
      { operation: 'archiveDeployment', resource: 'deployment', method: 'POST' }),
    // QCA does not promise create idempotency for skills: no idempotency-key is sent.
    createSkill: (formData) => request('/skills', { operation: 'createSkill', resource: 'skill', method: 'POST', formData, timeoutMs: 120000 }),
    listSkills: async (page) => request('/skills' + pagination(page), { resource: 'skill' }),
    getSkill: async (id) => request('/skills/' + segment(id), { resource: 'skill' }),
    updateAgentSkills: async (id, skills, version) => request('/agents/' + segment(id),
      { operation: 'updateAgent', resource: 'agent', method: 'POST', input: { skills, version } }),
    // QCA has no memory-store create idempotency: dedupe by read-only marker reconciliation, never replay.
    createMemoryStore: (input) => request('/memory_stores', { operation: 'createMemoryStore', resource: 'memory_store', method: 'POST', input }),
    listMemoryStores: async (page) => request('/memory_stores' + pagination(page), { resource: 'memory_store' }),
    getMemoryStore: async (id) => request('/memory_stores/' + segment(id), { resource: 'memory_store' }),
    updateAgentMetadata: async (id, metadata, version) => request('/agents/' + segment(id),
      { operation: 'updateAgent', resource: 'agent', method: 'POST', input: { metadata, version } }),
    // C028: read-only vault discovery. Whitelisted non-sensitive projections happen in
    // vault-service; raw upstream items (which may carry secret fields) never escape.
    listVaults: async (page) => request('/vaults' + pagination(page), { resource: 'vault' }),
    createVault: async (input) => request('/vaults', { operation: 'createVault', resource: 'vault', method: 'POST', input }),
    listVaultAuthEntries: async (vaultId, page) => request('/vaults/' + segment(vaultId) + '/credentials' + pagination(page), { resource: 'vault' }),
    // Issue #149: write-only static_bearer credentials inside a dedicated QCA Vault (PAT is
    // forwarded over HTTPS directly to QCA and never returned, logged or cached locally).
    createVaultCredential: async (vaultId, input) => request('/vaults/' + segment(vaultId) + '/credentials',
      { operation: 'createVaultCredential', resource: 'vault', method: 'POST', input }),
    updateVaultCredential: async (vaultId, credentialId, input) => request('/vaults/' + segment(vaultId) + '/credentials/' + segment(credentialId),
      { operation: 'updateVaultCredential', resource: 'vault', method: 'POST', input }),
    deleteVaultCredential: async (vaultId, credentialId) => request('/vaults/' + segment(vaultId) + '/credentials/' + segment(credentialId),
      { operation: 'deleteVaultCredential', resource: 'vault', method: 'DELETE' }),
    // C025: Dreams require exactly one memory_store input; workspace-level mutex surfaces as 409.
    createDream: (input) => request('/dreams', { operation: 'createDream', resource: 'dream', method: 'POST', input }),
    getDream: async (id) => request('/dreams/' + segment(id), { resource: 'dream' }),
    listDreams: async (page) => request('/dreams' + pagination(page), { resource: 'dream' }),
    archiveSession: async (id) => request('/sessions/' + segment(id) + '/archive',
      { operation: 'archiveSession', resource: 'session', method: 'POST' }),
    openStream: async (sessionId, cursor) => request('/sessions/' + segment(sessionId) + '/events/stream?'
      + new URLSearchParams({ 'event_deltas[]': 'agent.message' }),
      { resource: 'session', stream: true, cursor }),
  });
}
