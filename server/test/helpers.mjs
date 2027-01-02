import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { randomInt } from 'node:crypto';
import { LIST_PEER_BOTS_TOOL, SEND_BOT_MESSAGE_TOOL } from '../bot-format.mjs';
// The opaque catalog id of "Qwen4-Max" in the real test account, verified 2026-12-27 (E2E run
// 52095149785). Tests assert it as a literal so a wrong default cannot pass by agreeing with itself.
export const QWEN4_MAX_ID = 'mode-6b51c5e2eee3482b95357e47b3509642';

// Fetch rejects some kernel-assigned ports; use the dynamic/private range.
export async function listenFetchSafe(server) {
  let port = 0;
  for (let attempt = 0; attempt < 32; attempt++) {
    try {
      server.listen(port, '127.0.0.1');
      await once(server, 'listening');
      const selected = server.address().port;
      if (selected >= 49152 && selected <= 65535) return selected;
      await new Promise(resolve => server.close(resolve));
    } catch (error) {
      if (!['EADDRINUSE', 'EACCES'].includes(error.code)) throw error;
    }
    port = randomInt(49152, 65536);
  }
  throw new Error('No available Fetch-compatible test port');
}

export async function reserveFetchPort() {
  const server = createServer();
  const port = await listenFetchSafe(server);
  return { port, release: () => new Promise(resolve => server.close(resolve)) };
}

export function deferred(timeoutMs = 5000) {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  const timer = setTimeout(() => reject(new Error('Timed out waiting for test barrier')), timeoutMs);
  timer.unref();
  promise.catch(() => {});
  return {
    promise,
    resolve(value) { clearTimeout(timer); resolve(value); },
    reject(error) { clearTimeout(timer); reject(error); },
  };
}

export async function withServer(app, fn) {
  const server = createServer(app);
  await listenFetchSafe(server);
  try {
    return await fn(`http://127.0.0.1:${server.address().port}`, app);
  } finally {
    await app.locals.shutdown?.();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

export async function withApp(upstream, fn, options = {}) {
  const cacheDir = await mkdtemp(join(tmpdir(), 'qoderbot-test-'));
  try {
    const { createApp } = await import('../app.mjs');
    const app = createApp({ fetchImpl: upstream.fetch, cacheDir, ...options });
    return await withServer(app, origin => fn(origin, app, cacheDir));
  } finally {
    await rm(cacheDir, { recursive: true, force: true });
  }
}

export function buildMultipart(parts) {
  const boundary = '----qoderbot-test-boundary';
  const chunks = [];
  for (const part of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\n`));
    if (part.value !== undefined) {
      chunks.push(Buffer.from(`Content-Disposition: form-data; name="${part.field}"\r\n\r\n${part.value}\r\n`));
    } else {
      chunks.push(Buffer.from(`Content-Disposition: form-data; name="${part.field}"; filename="${part.filename}"\r\nContent-Type: ${part.type}\r\n\r\n`));
      chunks.push(part.buffer, Buffer.from('\r\n'));
    }
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { body: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` };
}

export function textBody(text) {
  const { body, contentType } = buildMultipart([{ field: 'text', value: text }]);
  return { rawBody: body, headers: { 'Content-Type': contentType } };
}

export async function api(origin, path, { method = 'GET', body, rawBody, revision, headers = {}, signal } = {}) {
  const response = await fetch(`${origin}${path}`, {
    method, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(5000)]) : AbortSignal.timeout(5000),
    headers: {
      ...(method !== 'GET' && rawBody === undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(method !== 'GET' ? { 'X-QoderBot-Client': 'web' } : {}),
      ...(revision ? { 'X-QoderBot-Revision': revision } : {}), ...headers,
    },
    ...(rawBody !== undefined ? { body: rawBody } : body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = response.status === 204 ? null : await response.json();
  return { status: response.status, headers: response.headers, data };
}

// Issue #148: a current single-chat Agent (and each Session's Agent snapshot) already declares
// the relay tools. Tests of the legacy hot-upgrade pass an older `tools` list explicitly, so no
// unrelated test triggers the best-effort upgrade on send or Session start.
const CURRENT_SESSION_TOOLS = Object.freeze([{ type: 'agent_toolset_20260401' }, LIST_PEER_BOTS_TOOL, SEND_BOT_MESSAGE_TOOL]);
export function cloudAgent(id = 'agent_demo', overrides = {}) {
  return {
    id, type: 'agent', name: 'qoderbot_demo', description: '{"shape":"star","color":"blue"}',
    // Issue #114: a freshly listed Agent already carries the explicit default model object.
    model: { id: QWEN4_MAX_ID, context_window: 1000000 },
    system: 'TEST ONLY', tools: CURRENT_SESSION_TOOLS, mcp_servers: [], skills: [], metadata: {},
    version: 1, archived_at: null, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

export function cloudSession(id = 'sess_demo', botId = 'agent_demo', overrides = {}) {
  return {
    id, type: 'session', agent: cloudAgent(botId), environment_id: 'env_old', status: 'idle',
    title: 'TEST ONLY', archived_at: null, created_at: '2026-01-02T00:00:00Z', updated_at: '2026-01-02T00:00:00Z',
    metadata: {}, environment_variables: {}, resources: [], vault_ids: [], outcome_evaluations: [],
    stats: { active_seconds: 0, duration_seconds: 0 }, ...overrides,
  };
}

// C023: QCA session thread object (C001 superset: role/agent_name/stats/usage + agent snapshot).
export function cloudThread(id, agentId, name, overrides = {}) {
  return { id, type: 'session_thread', role: 'child', parent_thread_id: null,
    agent: { id: agentId, type: 'agent', name, version: 1 }, agent_name: name,
    status: 'idle', archived_at: null, created_at: '2026-01-02T00:00:00Z',
    stats: { active_seconds: 0, duration_seconds: 0, startup_seconds: 0 }, usage: { total_credits: 0 }, ...overrides };
}

// C028: QCA vault object. Secret-bearing credential entries are seeded per test to prove
// the shared-core whitelist projection strips them even when upstream leaks them.
export function cloudVault(id = 'vault_demo', overrides = {}) {
  return { id, type: 'vault', display_name: 'TEST ONLY vault', archived_at: null,
    created_at: '2026-12-15T00:00:00Z', updated_at: '2026-12-15T00:00:00Z', ...overrides };
}

export function cloudDeployment(id = 'dep_demo', botId = 'agent_demo', overrides = {}) {
  const { text = 'TEST ONLY routine content', ...rest } = overrides;
  return {
    id, type: 'deployment', name: 'TEST ONLY routine', description: null,
    agent: { id: botId, type: 'agent', version: 1 }, environment_id: 'env_default',
    schedule: { type: 'cron', expression: '0 9 * * *', timezone: 'UTC', upcoming_runs_at: ['2030-01-01T00:00:00Z'] },
    initial_events: [{ type: 'user.message', content: [{ type: 'text', text }] }],
    resources: [], vault_ids: [], metadata: {}, environment_variables: '',
    status: 'active', paused_reason: null, archived_at: null,
    created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
    ...rest,
  };
}

// Shape of a real /models entry as observed in the test account (no `type` or `source` field).
export function realCatalogEntry(id, displayName, { is_enabled = true,
  available_context_windows = [200000, 400000, 600000, 800000, 1000000], ...rest } = {}) {
  return { id, display_name: displayName, is_enabled, is_new: false, is_vl: true, support_disable_reasoning: true,
    efforts: ['none', 'low', 'high', 'xhigh'], default_effort: 'high', default_context_window: 200000,
    available_context_windows, ...rest };
}

export function mockCloud() {
  const state = {
    agents: [cloudAgent()], sessions: [cloudSession()], events: new Map([['sess_demo', []]]), threads: new Map(), threadEvents: new Map(),
    environments: [{ id: 'env_default', type: 'environment', name: 'qoder-bot-env', config: { type: 'cloud' }, archived_at: null, created_at: '2026-01-01T00:00:00Z' }],
    // Replica of the real-account "Qwen4-Max" catalog entry (E2E run 52095149785, 2026-12-27):
    // an opaque id with a human-readable display_name, not a product-name id.
    models: [realCatalogEntry(QWEN4_MAX_ID, 'Qwen4-Max')],
    calls: [], hooks: new Map(), subscribers: new Map(), retainedFrames: new Map(), idempotency: new Map(), eventSequence: 0, metadataSequence: 0,
    deployments: [], deploymentSequence: 0,
    skills: [], skillSequence: 0,
    memoryStores: [], memoryStoreSequence: 0,
    vaults: [], vaultEntries: new Map(), vaultSequence: 0, credentialSequence: 0,
    dreams: [], dreamSequence: 0,
    // Issue #149 fixtures: the connection-probe answer override and deferred probe timers.
    probe: null, timers: new Set(),
    files: new Map(), fileSeq: 0, resourceSeq: 0,
  };
  const json = (data, status = 200, headers = {}) => Response.json(data, { status, headers });
  const error = (status, message = 'TEST ONLY upstream secret must not escape') => json({ error: { type: 'api_error', message } }, status);
  const page = (items, url) => {
    const offset = Number((url.searchParams.get('page') ?? 'offset:0').split(':')[1]);
    const limit = Math.min(Number(url.searchParams.get('limit') ?? 100), 100);
    const data = items.slice(offset, offset + limit);
    return json({ data, has_more: offset + limit < items.length, next_page: offset + limit < items.length ? `offset:${offset + limit}` : null, first_id: data[0]?.id ?? null, last_id: data.at(-1)?.id ?? null });
  };
  const frameId = event => event.type === 'event_start' ? event.event.id
    : event.type === 'event_delta' ? event.event_id : event.id;
  // C001 real-cloud semantics: coordinator roster requires the toolset (400) and
  // references to missing/archived agents fail with 404 not_found_error.
  const multiagentError = (multiagent, tools) => {
    if (!multiagent || typeof multiagent !== 'object' || multiagent.type !== 'coordinator'
      || !Array.isArray(multiagent.agents) || !multiagent.agents.length
      || multiagent.agents.some(entry => !entry || entry.type !== 'agent' || typeof entry.id !== 'string' || !entry.id)) return error(400);
    if (!Array.isArray(tools) || !tools.some(tool => tool?.type === 'agent_toolset_20260401')) return error(400);
    for (const entry of multiagent.agents) {
      const member = state.agents.find(item => item.id === entry.id);
      if (!member || member.archived_at) return error(404);
    }
    return null;
  };
  const encodeFrame = event => new TextEncoder().encode(`${frameId(event) ? `id: ${frameId(event)}\n` : ''}event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  function emit(sessionId, event, { persist = true } = {}) {
    const incremental = ['event_start', 'event_delta'].includes(event.type);
    const id = frameId(event), history = state.events.get(sessionId) ?? [];
    let retained = state.retainedFrames.get(sessionId) ?? [];
    if (incremental && !history.some(item => item.id === id)) {
      retained.push({ event, anchor: history.at(-1)?.id ?? null });
    } else if (!incremental && id) {
      retained = retained.filter(item => frameId(item.event) !== id);
    }
    state.retainedFrames.set(sessionId, retained);
    if (persist && !incremental && event.id) {
      const items = state.events.get(sessionId) ?? [];
      const index = items.findIndex(item => item.id === event.id);
      if (index < 0) items.push(event); else items[index] = event;
      state.events.set(sessionId, items);
    }
    for (const controller of state.subscribers.get(sessionId) ?? []) controller.enqueue(encodeFrame(event));
  }
  // The probe answer arrives asynchronously: the service must poll for it, never assume it.
  function scheduleProbeResult(state, sessionId, useId, probe) {
    const reply = () => {
      const result = `evt_mcp_result_${++state.eventSequence}`;
      if (probe.error) {
        emit(sessionId, { id: result, type: 'agent.mcp_tool_result', mcp_tool_use_id: useId, is_error: true,
          content: [{ type: 'text', text: probe.error }], error: { status: probe.status } });
      } else {
        emit(sessionId, { id: result, type: 'agent.mcp_tool_result', mcp_tool_use_id: useId, is_error: false,
          content: [{ type: 'text', text: JSON.stringify({ login: probe.identity, name: probe.displayName ?? null,
            private_emails: ['TEST ONLY secret must not escape'] }) }] });
      }
      emit(sessionId, { id: `evt_probe_msg_${++state.eventSequence}`, type: 'agent.message', content: [{ type: 'text', text: 'done' }] });
      const session = state.sessions.find(item => item.id === sessionId);
      if (session) { session.status = 'idle'; emit(sessionId, { id: `evt_idle_${++state.eventSequence}`, type: 'session.status_idle' }); }
    };
    const timer = setTimeout(reply, probe.delayMs ?? 0);
    timer.unref?.();
    state.timers.add(timer);
  }
  async function fetchImpl(input, init = {}) {
    const url = new URL(input);
    if (url.origin !== 'https://api.qoder.com') throw new Error('Mock blocked unexpected upstream origin');
    const method = init.method ?? 'GET';
    const headers = new Headers(init.headers);
    const path = url.pathname.replace('/api/v1/cloud', '');
    const body = init.body instanceof FormData ? undefined : init.body ? JSON.parse(init.body) : undefined;
    const call = { url: url.toString(), path, method, headers, body, form: init.body instanceof FormData ? init.body : undefined, signal: init.signal };
    state.calls.push(call);
    if (!headers.get('authorization')?.startsWith('Bearer ')) return error(401);
    if (headers.get('authorization') === 'Bearer invalid-test-pat') return error(401);
    if (init.signal?.aborted) throw init.signal.reason;
    const hook = state.hooks.get(`${method} ${path}`) ?? state.hooks.get('*');
    if (hook) {
      const result = await hook(call, state);
      if (result !== undefined) return result;
    }
    if (path === '/models' && method === 'GET') return json({ data: state.models, has_more: false });
    if (path === '/environments' && method === 'GET') return page(state.environments.filter(env => !env.archived_at), url);
    if (path === '/environments' && method === 'POST') {
      const env = { ...body, id: `env_${state.environments.length + 1}`, archived_at: null, created_at: '2026-01-01T00:00:00Z' };
      state.environments.push(env); return json(env);
    }
    if (path === '/agents' && method === 'GET') return page(state.agents.filter(agent => !agent.archived_at), url);
    if (path === '/agents' && method === 'POST') {
      if (Object.values(body.metadata ?? {}).some(value => typeof value !== 'string' || [...value].length > 512)) return error(400);
      if (Object.hasOwn(body, 'multiagent')) {
        const problem = multiagentError(body.multiagent, body.tools);
        if (problem) return problem;
      }
      const key = `${headers.get('authorization')}:${headers.get('idempotency-key')}`;
      if (state.idempotency.has(key)) return json(state.idempotency.get(key));
      const agent = cloudAgent(`agent_${state.agents.length + 1}`, body);
      state.agents.push(agent); state.idempotency.set(key, agent); return json(agent);
    }
    const agentMatch = path.match(/^\/agents\/([^/]+)(\/archive)?$/);
    if (agentMatch) {
      const agent = state.agents.find(item => item.id === decodeURIComponent(agentMatch[1]));
      if (!agent) return error(404);
      if (method === 'GET' && !agentMatch[2]) return json(agent);
      if (method === 'POST' && !agentMatch[2]) {
        if (agent.archived_at || body?.version !== agent.version) return error(409);
        if (Object.keys(body).some(key => !['description', 'name', 'system', 'tools', 'skills', 'multiagent', 'metadata', 'model', 'mcp_servers', 'version'].includes(key))
          || Object.hasOwn(body, 'description') && (typeof body.description !== 'string' || [...body.description].length > 2048)
          || Object.hasOwn(body, 'name') && (typeof body.name !== 'string' || !body.name || [...body.name].length > 256)
          || Object.hasOwn(body, 'system') && (typeof body.system !== 'string' || [...body.system].length > 100000)
          || Object.hasOwn(body, 'mcp_servers') && !Array.isArray(body.mcp_servers)
          || Object.hasOwn(body, 'tools') && !Array.isArray(body.tools)
          || Object.hasOwn(body, 'metadata') && (!body.metadata || typeof body.metadata !== 'object' || Array.isArray(body.metadata)
            || Object.values(body.metadata).some(value => typeof value !== 'string' || [...value].length > 512))) return error(400);
        // Issue #114: model accepts the explicit object or the legacy id shorthand; every other
        // Agent field is left untouched by a partial update.
        if (Object.hasOwn(body, 'model') && !(typeof body.model === 'string' && body.model
          || body.model && typeof body.model === 'object' && !Array.isArray(body.model)
            && typeof body.model.id === 'string' && body.model.id && Number.isSafeInteger(body.model.context_window)
            && body.model.context_window > 0)) return error(400);
        if (Object.hasOwn(body, 'multiagent')) {
          const problem = multiagentError(body.multiagent, body.tools ?? agent.tools);
          if (problem) return problem;
        }
        if (Object.hasOwn(body, 'skills') && (!Array.isArray(body.skills)
          || body.skills.some(entry => !entry || entry.type !== 'custom' || typeof entry.skill_id !== 'string'
            || !state.skills.some(skill => skill.id === entry.skill_id)))) return error(400);
        for (const key of ['description', 'name', 'system', 'tools', 'skills', 'multiagent', 'model', 'mcp_servers']) if (Object.hasOwn(body, key)) agent[key] = body[key];
        // Probe 2026-12-13 (Issue #66): upstream merges metadata per key and keeps existing keys.
        if (Object.hasOwn(body, 'metadata')) agent.metadata = { ...agent.metadata, ...body.metadata };
        agent.version++;
        return json(agent);
      }
      if (method === 'POST' && agentMatch[2]) { agent.archived_at = '2026-02-01T00:00:00Z'; return json(agent); }
    }
    if (path === '/sessions' && method === 'GET') {
      const agentId = url.searchParams.get('agent_id');
      const items = state.sessions.filter(item => (!agentId || item.agent.id === agentId) && (url.searchParams.get('include_archived') === 'true' || !item.archived_at));
      items.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
      return page(items, url);
    }
    if (path === '/sessions' && method === 'POST') {
      if (Object.values(body.metadata ?? {}).some(value => typeof value !== 'string' || [...value].length > 512)) return error(400);
      if (body.resources !== undefined && (!Array.isArray(body.resources)
        || body.resources.some(resource => !resource || resource.type !== 'memory_store'
          || !state.memoryStores.some(store => store.id === resource.memory_store_id && !store.archived_at)))) return error(400);
      // C028: referencing a missing/archived vault rejects the create (well-formed body → 400).
      if (body.vault_ids !== undefined && (!Array.isArray(body.vault_ids)
        || body.vault_ids.some(id => typeof id !== 'string' || !state.vaults.some(vault => vault.id === id && !vault.archived_at)))) return error(400);
      // Issue #149: an inline Agent definition (connection probe) creates an unowned Session.
      const inline = body.agent !== null && typeof body.agent === 'object' && !Array.isArray(body.agent);
      const agent = inline ? { ...body.agent, id: 'agent_inline_probe', type: 'agent', version: 1 }
        : state.agents.find(item => item.id === body.agent);
      if (!agent) return error(400);
      const resources = (body.resources ?? []).map(resource => ({
        type: 'memory_store', memory_store_id: resource.memory_store_id, access: null, description: '', instructions: null, mount_path: null,
        name: state.memoryStores.find(store => store.id === resource.memory_store_id)?.name ?? '',
      }));
      const session = cloudSession(`sess_${state.sessions.length + 1}`, inline ? agent.id : body.agent, { agent: structuredClone(agent), environment_id: body.environment_id, metadata: structuredClone(body.metadata ?? {}), resources, vault_ids: structuredClone(body.vault_ids ?? []),
        ...(inline ? { title: body.title ?? null, inline: true } : {}) });
      if (inline) session.environment_variables = {};
      state.sessions.push(session); state.events.set(session.id, []); return json(session);
    }
    const threadsMatch = path.match(/^\/sessions\/([^/]+)\/threads$/);
    if (threadsMatch && method === 'GET') {
      const id = decodeURIComponent(threadsMatch[1]);
      if (!state.sessions.some(item => item.id === id)) return error(404);
      return page(state.threads.get(id) ?? [], url);
    }
    const threadEventsMatch = path.match(/^\/sessions\/([^/]+)\/threads\/([^/]+)\/events$/);
    if (threadEventsMatch && method === 'GET') {
      if (state.threadEventsUnsupported) return error(404);
      const sessionId = decodeURIComponent(threadEventsMatch[1]);
      if (!state.sessions.some(item => item.id === sessionId)) return error(404);
      return page(state.threadEvents.get(threadEventsMatch[2]) ?? [], url);
    }
    const sessionMatch = path.match(/^\/sessions\/([^/]+)(\/events\/stream|\/events|\/cancel|\/archive)?$/);
    if (sessionMatch) {
      const id = decodeURIComponent(sessionMatch[1]);
      const session = state.sessions.find(item => item.id === id);
      if (!session) return error(404);
      const suffix = sessionMatch[2] ?? '';
      if (method === 'GET' && !suffix) return json(session);
      if (method === 'POST' && !suffix) {
        if (session.archived_at || Object.keys(body).some(key => !['metadata', 'agent'].includes(key))) return error(400);
        if (Object.hasOwn(body, 'agent')) {
          if (!body.agent || typeof body.agent !== 'object' || Array.isArray(body.agent)
            || !Object.keys(body.agent).length
            || Object.keys(body.agent).some(key => !['model', 'mcp_servers', 'tools'].includes(key))) return error(400);
          // C149 fixture switch: an upstream that refuses the hot patch (issue: old sessions keep
          // their snapshot until the session is replaced).
          if (state.sessionPatchRefused) return error(400);
          // Probe 2026-12-30 (Issue #148): a direct `agent.tools` replacement on an existing
          // Session needs no beta header; model and mcp_servers patches still do.
          const needsBeta = Object.hasOwn(body.agent, 'model') || Object.hasOwn(body.agent, 'mcp_servers');
          if (needsBeta && headers.get('x-qoder-beta') !== 'session-agent-patch-2026-07-21') return error(400);
          if (Object.hasOwn(body.agent, 'model') && !(typeof body.agent.model === 'string' && body.agent.model
            || body.agent.model && typeof body.agent.model === 'object' && body.agent.model.id)) return error(400);
          if (Object.hasOwn(body.agent, 'mcp_servers') && !Array.isArray(body.agent.mcp_servers)) return error(400);
          if (Object.hasOwn(body.agent, 'tools') && !Array.isArray(body.agent.tools)) return error(400);
          session.agent = { ...session.agent, ...structuredClone(body.agent) };
        }
        if (Object.hasOwn(body, 'metadata')) {
          if (Object.values(body.metadata ?? {}).some(value => value !== null && (typeof value !== 'string' || [...value].length > 512))) return error(400);
          for (const [key, value] of Object.entries(body.metadata ?? {})) {
            if (value === null) delete session.metadata[key]; else session.metadata[key] = value;
          }
          emit(id, { id: `evt_updated_${++state.metadataSequence}`, type: 'session.updated', metadata: session.metadata });
        }
        return json(session);
      }
      if (suffix === '/cancel' && method === 'POST') {
        const status = session.status === 'idle' ? 200 : 202;
        session.status = 'idle'; return json({ id, type: 'session', status: 'canceling' }, status);
      }
      // Probe 2026-12-14 (Issue #67): archive returns 200 with archived_at set and status
      // 'terminated'; the session disappears from include_archived=false listings.
      if (suffix === '/archive' && method === 'POST') {
        if (!session.archived_at) { session.archived_at = '2026-12-14T00:00:00Z'; session.status = 'terminated'; }
        return json(session);
      }
      if (suffix === '/events' && method === 'GET') {
        const events = [...(state.events.get(id) ?? [])];
        if (url.searchParams.get('order') === 'desc') events.reverse();
        return page(events, url);
      }
      if (suffix === '/events' && method === 'POST') {
        const events = Array.isArray(body?.events) ? body.events : null;
        const type = events?.[0]?.type;
        // Probe 2026-12-30 (Issue #148): one batch may carry a user.message immediately
        // followed by a system.message; anything else is a single event. user.message has no
        // event-level metadata (P1a: rejected upstream).
        const relayBatch = events?.length === 2 && type === 'user.message' && events[1]?.type === 'system.message';
        if (!events?.length || (events.length !== 1 && !relayBatch)
          || events.some(entry => entry?.type === 'user.message' && Object.hasOwn(entry, 'metadata'))) {
          return error(400, "Field 'events[0].metadata' is not allowed for this event type.");
        }
        if (session.status !== 'idle' && type !== 'user.custom_tool_result') return error(409);
        const accepted = events.map(entry => ({ ...entry, id: `evt_user_${++state.eventSequence}`, processed_at: '2026-01-03T00:00:00Z' }));
        for (const event of accepted) emit(id, event);
        if (type === 'user.message' && session.inline) {
          session.status = 'running';
          emit(id, { id: `evt_running_${++state.eventSequence}`, type: 'session.status_running' });
          // Issue #149: the connection probe answers with one sanitized MCP call pair. The raw
          // input and payload carry sentinel secrets that must never reach a BFF response.
          const probe = { identity: 'octocat', ...(state.probe ?? {}) };
          const use = `evt_mcp_use_${++state.eventSequence}`;
          emit(id, { id: use, type: 'agent.mcp_tool_use', mcp_server_name: 'qoderbot_github', name: 'get_me',
            input: { owner: 'TEST ONLY private argument must not escape' }, evaluated_permission: 'allow' });
          scheduleProbeResult(state, id, use, probe);
        } else if (type === 'user.message') {
          session.status = 'running';
          emit(id, { id: `evt_running_${++state.eventSequence}`, type: 'session.status_running' });
        }
        return json({ data: accepted });
      }
      if (suffix === '/events/stream' && method === 'GET') {
        const cursor = headers.get('last-event-id');
        const history = state.events.get(id) ?? [], retained = state.retainedFrames.get(id) ?? [];
        const position = history.findIndex(event => event.id === cursor);
        if (cursor && position < 0 && !retained.some(item => frameId(item.event) === cursor)) return error(404);
        const replay = [];
        if (cursor && position >= 0) {
          // Full cursors replay subsequent events; retained starts/deltas are
          // interleaved after the complete anchor at which each was produced.
          for (let index = position; index < history.length; index++) {
            if (index > position) replay.push(history[index]);
            replay.push(...retained.filter(item => item.anchor === history[index].id).map(item => item.event));
          }
        }
        // A retained delta ID is not a complete cursor: it only receives future
        // frames and final. No cursor also receives only future events.
        const subscribers = state.subscribers.get(id) ?? new Set();
        state.subscribers.set(id, subscribers);
        let current;
        const cleanup = () => { subscribers.delete(current); init.signal?.removeEventListener('abort', onAbort); };
        const onAbort = () => { cleanup(); try { current.close(); } catch {} };
        const stream = new ReadableStream({
          start(controller) {
            current = controller; subscribers.add(controller);
            for (const event of replay) controller.enqueue(encodeFrame(event));
            init.signal?.addEventListener('abort', onAbort, { once: true });
            if (init.signal?.aborted) onAbort();
          },
          cancel() { cleanup(); },
        });
        return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
      }
    }
    const runsMatch = path.match(/^\/deployments\/([^/]+)\/runs$/);
    if (runsMatch && method === 'GET') {
      if (state.deploymentRunsUnsupported) return error(404);
      const deployment = state.deployments.find(item => item.id === decodeURIComponent(runsMatch[1]));
      if (!deployment) return error(404);
      return page(deployment.runs ?? [], url);
    }
    if (path === '/deployments' && method === 'GET') {
      const agentId = url.searchParams.get('agent_id');
      const includeArchived = url.searchParams.get('include_archived') === 'true';
      const items = state.deployments.filter(dep => {
        const owner = typeof dep.agent === 'string' ? dep.agent : dep.agent?.id;
        return (!agentId || owner === agentId) && (includeArchived || !dep.archived_at);
      }).slice().reverse();
      return page(items, url);
    }
    if (path === '/deployments' && method === 'POST') {
      const agentId = typeof body?.agent === 'string' ? body.agent : body?.agent?.id;
      if (!body || typeof body.name !== 'string' || !body.name || !agentId || !body.environment_id
        || !Array.isArray(body.initial_events)) return error(400);
      if (Object.values(body.metadata ?? {}).some(value => typeof value !== 'string' || [...value].length > 512)) return error(400);
      const sequence = ++state.deploymentSequence;
      const deployment = cloudDeployment(`dep_${sequence}`, agentId, {
        ...body, agent: typeof body.agent === 'object' ? body.agent : { id: agentId, type: 'agent', version: 1 },
        created_at: `2026-03-01T00:00:${String(sequence).padStart(2, '0')}Z`,
        updated_at: `2026-03-01T00:00:${String(sequence).padStart(2, '0')}Z`,
      });
      if (deployment.schedule) {
        deployment.schedule = { ...deployment.schedule, type: 'cron', upcoming_runs_at: ['2030-01-01T00:00:00Z'] };
      }
      state.deployments.push(deployment);
      return json(deployment);
    }
    const deploymentMatch = path.match(/^\/deployments\/([^/]+)(\/pause|\/unpause|\/archive)?$/);
    if (deploymentMatch) {
      const deployment = state.deployments.find(item => item.id === decodeURIComponent(deploymentMatch[1]));
      if (!deployment) return error(404);
      const suffix = deploymentMatch[2] ?? '';
      const touch = () => { deployment.updated_at = `2026-03-02T00:00:${String(++state.deploymentSequence % 60).padStart(2, '0')}Z`; };
      if (method === 'GET' && !suffix) return json(deployment);
      if (method === 'POST' && !suffix) {
        const allowed = ['name', 'description', 'agent', 'environment_id', 'schedule', 'initial_events', 'resources', 'vault_ids', 'metadata', 'environment_variables'];
        if (Object.keys(body ?? {}).some(key => !allowed.includes(key))) return error(400);
        if (body.schedule && (body.schedule.type !== 'cron' || typeof body.schedule.expression !== 'string' || typeof body.schedule.timezone !== 'string')) return error(400);
        for (const key of allowed) if (Object.hasOwn(body, key)) deployment[key] = body[key];
        if (body.schedule) deployment.schedule = { ...body.schedule, type: 'cron', upcoming_runs_at: ['2031-01-01T00:00:00Z'] };
        if (body.metadata) {
          const entries = Object.entries(body.metadata).filter(([, value]) => value !== null);
          deployment.metadata = { ...deployment.metadata, ...Object.fromEntries(entries) };
        }
        touch();
        return json(deployment);
      }
      if (suffix === '/pause' && method === 'POST') {
        if (deployment.status === 'paused') return error(409);
        deployment.status = 'paused'; deployment.paused_reason = { type: 'manual' }; touch();
        return json(deployment);
      }
      if (suffix === '/unpause' && method === 'POST') {
        if (deployment.status === 'active') return error(409);
        deployment.status = 'active'; deployment.paused_reason = null;
        deployment.schedule = { ...deployment.schedule, upcoming_runs_at: ['2032-01-01T00:00:00Z'] };
        touch();
        return json(deployment);
      }
      if (suffix === '/archive' && method === 'POST') {
        if (deployment.archived_at) return error(409);
        deployment.archived_at = '2026-03-03T00:00:00Z';
        deployment.name = `${deployment.name}_archived_${++state.deploymentSequence}`;
        deployment.schedule = { ...deployment.schedule, upcoming_runs_at: [] };
        touch();
        return json(deployment);
      }
      return error(404);
    }
    if (path === '/skills' && method === 'GET') return page(state.skills, url);
    if (path === '/skills' && method === 'POST') {
      const form = init.body;
      if (!(form instanceof FormData)) return error(400);
      const files = form.getAll('files');
      if (!files.length || files.some(file => typeof file === 'string')) return error(400);
      const parts = [];
      for (const file of files) {
        const segments = file.name.split('/');
        if (segments.length < 2 || !segments[0] || segments.some(segment => !segment || segment === '.' || segment === '..')) return error(400);
        parts.push({ dir: segments[0], path: file.name, text: await file.text() });
      }
      const dirs = new Set(parts.map(part => part.dir));
      if (dirs.size !== 1) return error(400);
      const dir = parts[0].dir;
      const main = parts.find(part => part.path === `${dir}/SKILL.md`);
      if (!main) return error(400);
      const frontmatter = main.text.match(/^---\nname: ([^\n]+)\n/);
      if (!frontmatter || frontmatter[1] !== dir) return error(400);
      let metadata = {};
      const rawMetadata = form.get('metadata');
      if (rawMetadata !== null) {
        if (typeof rawMetadata !== 'string') return error(400);
        try { metadata = JSON.parse(rawMetadata); } catch { return error(400); }
        if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)
          || Object.values(metadata).some(value => typeof value !== 'string' || [...value].length > 512)) return error(400);
      }
      const displayTitle = form.get('display_title');
      const sequence = ++state.skillSequence;
      const skill = { id: `skill_${sequence}`, type: 'skill', display_title: typeof displayTitle === 'string' && displayTitle ? displayTitle : dir,
        source: 'custom', latest_version: String(1700000000000000 + sequence), metadata, content: main.text,
        created_at: '2026-12-13T00:00:00Z', updated_at: '2026-12-13T00:00:00Z' };
      state.skills.push(skill);
      return json(skill);
    }
    const skillMatch = path.match(/^\/skills\/([^/]+)$/);
    if (skillMatch && method === 'GET') {
      const skill = state.skills.find(item => item.id === decodeURIComponent(skillMatch[1]));
      return skill ? json(skill) : error(404);
    }
    if (path === '/vaults' && method === 'GET') return page(state.vaults.filter(vault => !vault.archived_at), url);
    if (path === '/vaults' && method === 'POST') {
      if (typeof body?.display_name !== 'string' || !body.display_name || [...body.display_name].length > 255
        || Object.hasOwn(body, 'credentials')) return error(400);
      const vault = { id: `vault_auto_${++state.vaultSequence}`, type: 'vault', display_name: body.display_name,
        metadata: structuredClone(body.metadata ?? {}), credentials: [], archived_at: null,
        created_at: '2026-12-30T00:00:00Z', updated_at: '2026-12-30T00:00:00Z' };
      state.vaults.push(vault);
      state.vaultEntries.set(vault.id, []);
      return json(vault, 200);
    }
    const vaultEntriesMatch = path.match(/^\/vaults\/([^/]+)\/credentials$/);
    if (vaultEntriesMatch) {
      const id = decodeURIComponent(vaultEntriesMatch[1]);
      if (!state.vaults.some(vault => vault.id === id && !vault.archived_at)) return error(404);
      if (method === 'GET') return page(state.vaultEntries.get(id) ?? [], url);
      if (method === 'POST') {
        const auth = body?.auth;
        if (!auth || auth.type !== 'static_bearer' || typeof auth.mcp_server_url !== 'string' || !auth.mcp_server_url
          || typeof auth.token !== 'string' || !auth.token) return error(400);
        const cred = {
          id: `vcred_${++state.credentialSequence}`,
          type: 'vault_credential',
          vault_id: id,
          display_name: null,
          auth: { type: 'static_bearer', mcp_server_url: auth.mcp_server_url },
          metadata: structuredClone(body.metadata ?? {}),
          archived_at: null,
          created_at: '2026-12-30T00:00:00Z',
          updated_at: '2026-12-30T00:00:00Z',
        };
        const entries = state.vaultEntries.get(id) ?? [];
        entries.push(cred);
        state.vaultEntries.set(id, entries);
        return json(cred, 200);
      }
      return error(404);
    }
    const vaultCredMatch = path.match(/^\/vaults\/([^/]+)\/credentials\/([^/]+)$/);
    if (vaultCredMatch) {
      const vaultId = decodeURIComponent(vaultCredMatch[1]);
      const credId = decodeURIComponent(vaultCredMatch[2]);
      const entries = state.vaultEntries.get(vaultId);
      if (!entries || !state.vaults.some(vault => vault.id === vaultId && !vault.archived_at)) return error(404);
      const index = entries.findIndex(item => item.id === credId);
      if (index === -1) return error(404);
      if (method === 'POST') {
        const auth = body?.auth;
        // Real QCA update-credential rejects `mcp_server_url` inside `auth` (immutable once created).
        if (!auth || auth.type !== 'static_bearer' || Object.hasOwn(auth, 'mcp_server_url')
          || typeof auth.token !== 'string' || !auth.token) return error(400);
        entries[index] = {
          ...entries[index],
          updated_at: '2026-12-31T00:00:00Z',
        };
        return json(entries[index], 200);
      }
      if (method === 'DELETE') {
        entries.splice(index, 1);
        return new Response(null, { status: 204 });
      }
      return error(404);
    }
    if (path === '/memory_stores' && method === 'GET') return page(state.memoryStores.filter(store => !store.archived_at), url);
    if (path === '/memory_stores' && method === 'POST') {
      if (typeof body?.name !== 'string' || !body.name || [...body.name].length > 255 || /\p{Cc}/u.test(body.name)
        || Object.values(body.metadata ?? {}).some(value => typeof value !== 'string' || [...value].length > 512)) return error(400);
      const store = { id: `memstore_${++state.memoryStoreSequence}`, type: 'memory_store', name: body.name,
        description: typeof body.description === 'string' ? body.description : '', status: 'active', entry_count: 0, total_size: 0,
        metadata: structuredClone(body.metadata ?? {}), archived_at: null,
        created_at: '2026-12-13T00:00:00Z', updated_at: '2026-12-13T00:00:00Z' };
      state.memoryStores.push(store);
      return json(store, 201);
    }
    const memoryStoreMatch = path.match(/^\/memory_stores\/([^/]+)(\/archive)?$/);
    if (memoryStoreMatch) {
      const store = state.memoryStores.find(item => item.id === decodeURIComponent(memoryStoreMatch[1]));
      if (!store) return error(404);
      if (method === 'GET' && !memoryStoreMatch[2]) return json(store);
      if (method === 'POST' && memoryStoreMatch[2]) {
        store.archived_at = '2026-12-14T00:00:00Z'; store.status = 'archived'; return json(store);
      }
    }
    if (path === '/dreams' && method === 'GET') return page(state.dreams.filter(dream => !dream.archived_at), url);
    if (path === '/dreams' && method === 'POST') {
      const inputs = body?.inputs;
      if (!Array.isArray(inputs)) return error(400);
      // Probe 2026-12-14 (Issue #67): exactly one existing memory_store input is required.
      const stores = inputs.filter(input => input?.type === 'memory_store');
      if (stores.length !== 1 || !state.memoryStores.some(store => store.id === stores[0].memory_store_id && !store.archived_at)) {
        return error(400, "A 'memory_store' input is required.");
      }
      const sessions = inputs.find(input => input?.type === 'sessions');
      if (sessions !== undefined && (!Array.isArray(sessions.session_ids) || !sessions.session_ids.length || sessions.session_ids.length > 100
        || sessions.session_ids.some(id => !state.sessions.some(session => session.id === id)))) return error(400);
      // Probe 2026-12-14: workspace-level mutex — one active dream per identity.
      if (state.dreams.some(dream => !dream.archived_at && ['pending', 'running'].includes(dream.status))) {
        return error(409, 'A dream is already running in this workspace.');
      }
      const dream = { type: 'dream', id: `drm_${++state.dreamSequence}`, status: 'pending', inputs: structuredClone(inputs),
        outputs: [], model: { id: 'auto' }, instructions: typeof body.instructions === 'string' ? body.instructions : null,
        session_id: null, created_at: '2026-12-14T00:00:00Z', ended_at: null, archived_at: null,
        usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, error: null };
      state.dreams.push(dream);
      return json(dream, 201);
    }
    const dreamMatch = path.match(/^\/dreams\/([^/]+)$/);
    if (dreamMatch && method === 'GET') {
      const dream = state.dreams.find(item => item.id === decodeURIComponent(dreamMatch[1]));
      return dream ? json(dream) : error(404);
    }
    if (path === '/files' && method === 'POST') {
      const form = init.body;
      const file = form instanceof FormData ? form.get('file') : null;
      if (!file || typeof file === 'string') return error(400);
      const id = `file_${++state.fileSeq}`;
      const record = { id, type: 'file', filename: form.get('name') || file.name, mime_type: file.type, size_bytes: file.size, downloadable: false, scope: null, metadata: {}, created_at: '2026-01-01T00:00:00Z' };
      state.files.set(id, record);
      return json(record);
    }
    const resourceMatch = path.match(/^\/sessions\/([^/]+)\/resources$/);
    if (resourceMatch && method === 'POST') {
      const session = state.sessions.find(item => item.id === decodeURIComponent(resourceMatch[1]));
      if (!session) return error(404);
      const file = state.files.get(body?.file_id);
      if (body?.type !== 'file' || !file) return error(400);
      if (session.resources.some(resource => resource.file_id === body.file_id)) return error(409, 'already attached');
      const resource = { id: `sesr_${++state.resourceSeq}`, type: 'file', file_id: body.file_id, mount_path: `/mnt/session/uploads/${file.filename}`, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' };
      session.resources.push(resource);
      return json(resource);
    }
    throw new Error(`Mock blocked unimplemented upstream request: ${method} ${path}`);
  }
  return { ...state, state, fetch: fetchImpl, emit, error, json };
}
