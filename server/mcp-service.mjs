import { AppError, asAppError } from './errors.mjs';
import { assertCurrent, cloudPage, collectPages } from './sync-service.mjs';
import { CHAT_NAME_PREFIX, GROUP_NAME_PREFIX, isGroupAgent, isManagedAgent, normalizeAgent, parseVaultIds, validateDefaultModel } from './bot-format.mjs';
import { MCP_CATALOG, getMarketplaceService, hasCatalogMcpEnabled, mergeAgentMcpConfig, projectMarketplaceService } from './mcp-catalog.mjs';
import { classifyMcpError } from './mcp-events.mjs';
import { ensureDefaultEnvironment as defaultEnsure } from './environment-service.mjs';
import { validateId, validateObject, validatePat } from './validation.mjs';
import { projectAuthEntry } from './vault-service.mjs';

// Issue #149: MCP marketplace orchestration (GitHub read-only first). Cloud-authoritative per
// request: every read re-lists Vaults, credentials and Agents of the current PAT. The only
// local state is a token-free connection record per PAT cache and service (state, Vault
// reference, public GitHub identity, bookkeeping). When the user submits a PAT on connect,
// QoderBot forwards it directly to a dedicated QCA Vault as a write-only `static_bearer`
// credential and never stores, caches, logs or returns the token or any raw tool payload.
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const ABORT_CODES = new Set(['CONFIG_CHANGED', 'PAT_INVALID', 'PAT_REQUIRED']);
const ACTIVE = new Set(['idle', 'running', 'rescheduling']);
const INPUT_MAX = 200;
const PROBE_TITLE = 'qoderbot-mcp-connection-check';
const PROBE_SYSTEM = 'You verify one MCP connection. Call exactly the requested tool once and reply with only the result it returned. Never call any other tool and never guess.';
const PROBE_PROMPT = 'Call the get_me tool of the GitHub MCP server once, then reply with only the JSON it returned.';
const IDENTITY_LOGIN = /^[A-Za-z0-9-]{1,39}$/;
const MCP_VAULT_MARKER_KEY = 'qoderbot_mcp_service_v1';
// Three-layer disclosure shown before an account is disconnected (static, token-free text).
const DISCLOSURE = Object.freeze({
  botDisable: '停用 Bot：关闭 GitHub 服务后，该 Bot 的新会话不再能访问 GitHub；仍开启的 Bot 不受影响。',
  disconnect: '解除连接：QoderBot 忘记此 GitHub 身份，并停用所有正在使用它的 Bot。QCA Vault 与其中的凭据不会被删除。',
  revoke: '在 GitHub 撤销令牌：只有撤销令牌才会让已泄露或不再需要的凭据彻底失效。请前往 GitHub 的令牌设置页操作，QoderBot 不会代为撤销。',
});
const delay = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) { reject(new AppError('CONFIG_CHANGED')); return; }
  const onAbort = () => { clearTimeout(timer); reject(new AppError('CONFIG_CHANGED')); };
  const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
  signal?.addEventListener('abort', onAbort, { once: true });
});

// ---- request input whitelists: no URL, header, token, server name or tool list is ever accepted.
const botIdsInput = input => {
  validateObject(input, ['botIds']);
  if (!Array.isArray(input.botIds) || input.botIds.length > INPUT_MAX) throw new AppError('INVALID_INPUT');
  const ids = [];
  for (const entry of input.botIds) {
    validateId(entry);
    if (ids.includes(entry)) throw new AppError('INVALID_INPUT');
    ids.push(entry);
  }
  return ids;
};
const targetsInput = input => {
  validateObject(input, ['targets']);
  if (!Array.isArray(input.targets) || input.targets.length > INPUT_MAX) throw new AppError('INVALID_INPUT');
  return input.targets.map(target => {
    validateObject(target, ['kind', 'id', 'botId']);
    if (!['group', 'routine'].includes(target.kind)) throw new AppError('INVALID_INPUT');
    validateId(target.id); validateId(target.botId);
    return { kind: target.kind, id: target.id, botId: target.botId };
  });
};
const optionalBoolean = (input, key) => {
  validateObject(input, [key]);
  if (input[key] !== undefined && typeof input[key] !== 'boolean') throw new AppError('INVALID_INPUT');
  return input[key] === true;
};
const connectInput = input => {
  validateObject(input, ['vaultId', 'token']);
  if (input.vaultId !== undefined && input.token !== undefined) throw new AppError('INVALID_INPUT');
  if (input.token !== undefined) return { vaultId: null, token: validatePat(input.token) };
  if (input.vaultId === undefined) return { vaultId: null, token: null };
  validateId(input.vaultId);
  return { vaultId: input.vaultId, token: null };
};

export function createMcpService({ botService, rotationService = null, ensureDefaultEnvironment = defaultEnsure,
  timing = {} } = {}) {
  const checkTimeoutMs = timing.checkTimeoutMs ?? 30000;
  const pollMs = timing.pollMs ?? 1000;
  // In-memory mirror keyed by [cache id, service id]: the fallback for caches without the
  // mcp_connections accessors, and the source of truth for the rest of this server run.
  const memory = new Map();
  const observations = new Map();
  const recordKey = (context, serviceId) => JSON.stringify([context.cache.id, serviceId]);
  const observationKey = (context, botId) => JSON.stringify([context.cache.id, botId]);
  const readRecord = (context, serviceId) => {
    let stored = null;
    try { stored = context.cache?.readMcpConnection?.(serviceId) ?? null; } catch { context.cacheWarning?.(); }
    return stored ?? memory.get(recordKey(context, serviceId)) ?? null;
  };
  const writeRecord = (context, record) => {
    const safe = { serviceId: record.serviceId, state: record.state, vaultId: record.vaultId ?? null,
      vaultDisplayName: record.vaultDisplayName ?? null, dedicated: record.dedicated === true,
      identity: record.identity ?? null, verifiedAt: record.verifiedAt ?? null, updatedAt: new Date().toISOString(),
      pendingDisableBots: [...new Set(record.pendingDisableBots ?? [])], pendingSessionSync: { ...(record.pendingSessionSync ?? {}) },
      pendingDisconnectBots: [...new Set(record.pendingDisconnectBots ?? [])] };
    memory.set(recordKey(context, safe.serviceId), safe);
    try { context.cache?.writeMcpConnection?.(safe); } catch { context.cacheWarning?.(); }
    return safe;
  };
  const persist = (context, patch) => writeRecord(context, { ...readRecord(context, patch.serviceId), ...patch });

  const readAgent = async (context, agentId, client = context.client) => {
    const raw = await client.getAgent(agentId);
    assertCurrent(context);
    if (raw?.id !== agentId) throw new AppError('CLOUD_ERROR');
    return raw;
  };
  const displayName = (agent, kind) => (kind === 'group' ? [GROUP_NAME_PREFIX, CHAT_NAME_PREFIX] : [CHAT_NAME_PREFIX])
    .reduce((name, prefix) => name.startsWith(prefix) ? name.slice(prefix.length) : name, agent.name);
  const chatBots = agents => agents.filter(agent => agent && !agent.archived_at && isManagedAgent(agent) && !isGroupAgent(agent)
    && typeof agent.id === 'string' && agent.id);
  const activeSessions = (context, botId) => collectPages(page => context.client.listSessions(botId, page), context)
    .then(sessions => sessions.filter(raw => raw && ACTIVE.has(raw.status)));
  const versionOf = agent => Number.isSafeInteger(agent?.version) && agent.version > 0 ? agent.version : null;

  // ---- Vault discovery: Vaults whose credentials point exactly at the catalog service URL.
  const detectVaults = async (context, service) => {
    const vaults = await collectPages(page => context.client.listVaults(page), context);
    const detected = [];
    for (const vault of vaults) {
      if (!object(vault) || vault.archived_at || typeof vault.id !== 'string' || !vault.id) continue;
      let rawEntries;
      try { rawEntries = await collectPages(page => context.client.listVaultAuthEntries(vault.id, page), context); }
      catch (error) {
        // A Vault deleted between the two reads is skipped; any other failure aborts the whole
        // read so a transient error is never reported as "no matching Vault".
        assertCurrent(context);
        if (asAppError(error).code !== 'VAULT_UNAVAILABLE') throw error;
        continue;
      }
      // Only the whitelisted projection is used: a malformed entry is skipped, a secret-bearing
      // one is reduced to {id, displayName, authKind, mcpServerUrl} before it is looked at.
      const entries = [];
      for (const raw of rawEntries) {
        try { entries.push(projectAuthEntry(raw)); } catch { /* Not evidence of a match. */ }
      }
      const urls = entries.map(entry => entry?.mcpServerUrl).filter(url => typeof url === 'string');
      const matching = entries.filter(entry => entry?.mcpServerUrl === service.mcpServerUrl);
      if (!matching.length) continue;
      detected.push({ vaultId: vault.id, vaultDisplayName: typeof vault.display_name === 'string' ? vault.display_name : null,
        authKind: matching[0].authKind ?? null, dedicated: urls.length > 0 && urls.every(url => url === service.mcpServerUrl) });
    }
    // Dedicated Vaults (every credential points at this service) are preferred, then oldest first.
    return detected.sort((a, b) => Number(b.dedicated) - Number(a.dedicated));
  };
  const publicVault = vault => ({ vaultId: vault.vaultId, displayName: vault.vaultDisplayName, authKind: vault.authKind, dedicated: vault.dedicated });

  // ---- Connection reconciliation against the live cloud state.
  const reconcile = async (context, service, detected, agents, current) => {
    const enabledAgents = chatBots(agents).filter(agent => hasCatalogMcpEnabled(agent, service));
    let record = current;
    const vaultOf = source => source?.vaultId ? detected.find(vault => vault.vaultId === source.vaultId) ?? null : null;
    if (record?.state === 'connected' && !vaultOf(record)) {
      record = persist(context, { serviceId: service.id, state: 'credential_missing' });
    } else if (!record || ['disconnected', 'credential_missing'].includes(record.state)) {
      // Fresh machine or empty cache: an already-enabled managed Bot proves a connection exists.
      // The identity is re-verified by the user (verifiedAt stays null), never guessed.
      const candidates = new Set(enabledAgents.flatMap(agent => parseVaultIds(agent.metadata)));
      const vault = detected.find(entry => candidates.has(entry.vaultId)) ?? null;
      if (enabledAgents.length) {
        const sameVault = record?.vaultId && vault?.vaultId === record.vaultId;
        record = persist(context, { serviceId: service.id, state: vault ? 'connected' : 'credential_missing',
          vaultId: vault?.vaultId ?? record?.vaultId ?? null, vaultDisplayName: vault?.vaultDisplayName ?? record?.vaultDisplayName ?? null,
          dedicated: vault?.dedicated ?? false, identity: sameVault ? record.identity ?? null : null,
          verifiedAt: sameVault ? record.verifiedAt ?? null : null });
      } else if (record?.state === 'credential_missing' && !record.vaultId) {
        record = null;
      }
    }
    // Resolved after hydration: a freshly adopted connection reports its Vault as well.
    const matching = record?.state === 'connected' ? vaultOf(record) : null;
    const liveIds = new Set(chatBots(agents).map(agent => agent.id));
    const pendingDisableBots = (record?.pendingDisableBots ?? []).filter(id => liveIds.has(id));
    const vaultId = record?.state === 'connected' ? record.vaultId : null;
    const enabledBots = [];
    for (const agent of enabledAgents) {
      const sessionSync = await sessionState(context, service, agent.id, vaultId, record?.pendingSessionSync?.[agent.id] ?? null);
      enabledBots.push({ botId: agent.id, name: displayName(agent, 'chat'), avatar: normalizeAgent(agent).avatar, enabled: true, sessionSync });
    }
    const connection = {
      state: enabledBots.length && !vaultId ? 'credential_missing' : record?.state ?? 'disconnected',
      identity: record?.identity ?? null, verifiedAt: record?.verifiedAt ?? null,
      vault: matching ? { id: matching.vaultId, displayName: matching.vaultDisplayName, dedicated: matching.dedicated } : null,
      pendingDisableBots,
    };
    return { connection, enabledBots, record };
  };
  // Derived per Bot: is the configuration live in every active session of that Bot?
  // A session without the Vault credential must be replaced. That is "pending" only while a
  // switch is really scheduled; otherwise the user has to retry the switch (the listing never
  // promises an automatic switch that nothing will perform).
  const rotationState = async (context, botId, sessionId) => rotationService?.hasVaultRotation?.(context, botId, sessionId) === true
    ? 'rotation_pending' : 'rotation_required';
  const sessionState = async (context, service, botId, vaultId, marked) => {
    const sessions = await activeSessions(context, botId);
    if (!sessions.length) return 'no_session';
    let worst = 'effective', unsynced = false;
    for (const raw of sessions) {
      const bound = vaultId !== null && Array.isArray(raw.vault_ids) && raw.vault_ids.includes(vaultId);
      if (bound && hasCatalogMcpEnabled(raw.agent, service)) continue;
      unsynced = true;
      worst = !bound && vaultId !== null ? await rotationState(context, botId, raw.id)
        : worst === 'effective' ? 'not_effective' : worst;
    }
    // A pending marker only applies while a session really is out of sync; once every session
    // matches, the live state is reported (the marker itself is cleared by a confirming check).
    if (unsynced && marked === 'unconfirmed') return 'unconfirmed';
    return worst;
  };

  const listServices = async context => {
    assertCurrent(context);
    // A Vault-change rotation deferred while a session was busy is retried on every marketplace read.
    await rotationService?.flushVaultRotations?.(context);
    return { services: await Promise.all(MCP_CATALOG.map(async service => {
      const [detected, agents] = await Promise.all([detectVaults(context, service), collectPages(page => context.client.listAgents(page), context)]);
      assertCurrent(context);
      const { connection, enabledBots } = await reconcile(context, service, detected, agents, readRecord(context, service.id));
      return { ...projectMarketplaceService(service), connection, enabledBots, botCount: enabledBots.length,
        detectedVaults: detected.map(publicVault),
        unconfirmed: connection.pendingDisableBots.length > 0 || enabledBots.some(bot => bot.sessionSync === 'unconfirmed') };
    })) };
  };

  // ---- Read-only connection check: a short-lived inline-Agent probe calls `get_me` once.
  const extractIdentity = raw => {
    const blocks = Array.isArray(raw?.content) ? raw.content.filter(block => object(block) && block.type === 'text') : [];
    for (const block of blocks) {
      let parsed = null;
      try { parsed = JSON.parse(block.text); } catch { /* Plain text answer: fall through to the pattern below. */ }
      const login = object(parsed) ? parsed.login : parsed?.login ?? null;
      if (typeof login === 'string' && IDENTITY_LOGIN.test(login)) {
        return { login, displayName: typeof parsed?.name === 'string' && parsed.name ? [...parsed.name].slice(0, 80).join('') : null };
      }
      const found = /"login"\s*:\s*"([A-Za-z0-9-]{1,39})"/.exec(typeof block.text === 'string' ? block.text : '');
      if (found) return { login: found[1], displayName: null };
    }
    return null;
  };
  const probeResult = (events, service) => {
    let use = null;
    for (const raw of events) {
      if (raw?.type !== 'agent.mcp_tool_use') continue;
      if (raw.name !== 'get_me') continue;
      if (raw.mcp_server_name !== undefined && raw.mcp_server_name !== service.mcpServerName) continue;
      use = raw;
    }
    if (!use) return null;
    const result = events.find(raw => raw?.type === 'agent.mcp_tool_result' && raw.mcp_tool_use_id === use.id);
    if (!result) return null;
    // The payload is classified/inspected here and dropped; only the identity or the category leaves.
    if (result.is_error === true) throw new AppError(classifyMcpError(result) === 'service_unavailable' ? 'MCP_CHECK_TIMEOUT' : 'MCP_AUTH_FAILED');
    return { identity: extractIdentity(result) };
  };
  const probe = async (context, service, vaultId) => {
    let sessionId = null;
    try {
      const model = validateDefaultModel(await context.client.listModels());
      assertCurrent(context);
      const environment = await ensureDefaultEnvironment(context);
      assertCurrent(context);
      const created = await context.client.createInlineSession({
        type: 'agent', model, system: PROBE_SYSTEM,
        tools: [{ type: 'mcp_toolset', mcp_server_name: service.mcpServerName }],
        mcp_servers: [{ type: 'url', name: service.mcpServerName, url: service.mcpServerUrl }],
      }, environment.id, { title: PROBE_TITLE, vaultIds: [vaultId] });
      assertCurrent(context);
      sessionId = typeof created?.id === 'string' && created.id ? created.id : null;
      if (!sessionId) throw new AppError('MCP_CHECK_TIMEOUT');
      await context.client.sendMessage(sessionId, [{ type: 'text', text: PROBE_PROMPT }]);
      assertCurrent(context);
      const deadline = Date.now() + checkTimeoutMs;
      for (;;) {
        await delay(Math.min(pollMs, Math.max(0, deadline - Date.now())), context.signal);
        assertCurrent(context);
        const page = cloudPage(await context.client.listEvents(sessionId, null));
        assertCurrent(context);
        const found = probeResult(page.data, service);
        if (found) return found;
        if (Date.now() >= deadline) throw new AppError('MCP_CHECK_TIMEOUT');
      }
    } catch (error) {
      assertCurrent(context);
      const code = asAppError(error).code;
      if (ABORT_CODES.has(code)) throw error;
      // No failure other than an explicit credential rejection marks the connection; every
      // other outcome (timeout, upstream refusal of the inline Agent, rate limit) is retryable.
      throw new AppError(code === 'MCP_AUTH_FAILED' ? 'MCP_AUTH_FAILED' : 'MCP_CHECK_TIMEOUT');
    } finally {
      // The probe never appears in any Bot's session list or merged timeline.
      if (sessionId) {
        try { await context.client.cancelSession(sessionId); } catch { /* Already idle or gone. */ }
        try { await context.client.archiveSession(sessionId); } catch { /* Read-only best effort. */ }
      }
    }
  };

  // Auto-create or reuse a QoderBot-managed dedicated QCA Vault and store the user's PAT
  // directly into QCA as a write-only `static_bearer` credential.
  const provisionVaultWithPat = async (context, service, token) => {
    const vaults = await collectPages(page => context.client.listVaults(page), context);
    assertCurrent(context);
    let target = null;
    for (const vault of vaults) {
      if (!object(vault) || vault.archived_at || typeof vault.id !== 'string' || !vault.id) continue;
      if (vault.metadata?.[MCP_VAULT_MARKER_KEY] !== service.id) continue;
      const display = typeof vault.display_name === 'string' && vault.display_name ? vault.display_name : null;
      target = { vaultId: vault.id, vaultDisplayName: display };
      break;
    }
    if (!target) {
      const vaultName = `QoderBot · ${service.name}`;
      const rawVault = await context.client.createVault({
        display_name: vaultName,
        metadata: { [MCP_VAULT_MARKER_KEY]: service.id },
      });
      assertCurrent(context);
      if (!object(rawVault) || typeof rawVault.id !== 'string' || !rawVault.id) throw new AppError('CLOUD_ERROR');
      target = {
        vaultId: rawVault.id,
        vaultDisplayName: typeof rawVault.display_name === 'string' && rawVault.display_name ? rawVault.display_name : vaultName,
      };
    }
    let existingEntries = [];
    try {
      const rawEntries = await collectPages(page => context.client.listVaultAuthEntries(target.vaultId, page), context);
      assertCurrent(context);
      for (const raw of rawEntries) {
        try { existingEntries.push(projectAuthEntry(raw)); } catch { /* Ignore malformed entry. */ }
      }
    } catch (error) {
      assertCurrent(context);
      if (asAppError(error).code !== 'VAULT_UNAVAILABLE') throw error;
    }
    const matching = existingEntries.filter(entry => entry?.mcpServerUrl === service.mcpServerUrl && typeof entry.id === 'string' && entry.id);
    const createAuth = { type: 'static_bearer', mcp_server_url: service.mcpServerUrl, token };
    const updateAuth = { type: 'static_bearer', token };
    let createdCredentialId = null;
    const existingStatic = matching.find(entry => entry.authKind === 'static_bearer');
    if (existingStatic) {
      await context.client.updateVaultCredential(target.vaultId, existingStatic.id, { auth: updateAuth });
      assertCurrent(context);
    } else {
      for (const stale of matching) {
        try { await context.client.deleteVaultCredential(target.vaultId, stale.id); } catch { /* Best effort cleanup. */ }
        assertCurrent(context);
      }
      const created = await context.client.createVaultCredential(target.vaultId, {
        auth: createAuth,
        metadata: { [MCP_VAULT_MARKER_KEY]: service.id },
      });
      assertCurrent(context);
      if (!object(created) || typeof created.id !== 'string' || !created.id) throw new AppError('CLOUD_ERROR');
      createdCredentialId = created.id;
    }
    const otherUrls = existingEntries.map(entry => entry?.mcpServerUrl).filter(url => typeof url === 'string' && url !== service.mcpServerUrl);
    return {
      vault: { vaultId: target.vaultId, vaultDisplayName: target.vaultDisplayName, authKind: 'static_bearer', dedicated: otherUrls.length === 0 },
      createdCredentialId,
    };
  };

  const connectService = async (context, serviceId, input) => {
    const { vaultId, token } = connectInput(input);
    const service = getMarketplaceService(serviceId);
    let vault = null;
    let createdCredentialId = null;
    if (token !== null) {
      const provisioned = await provisionVaultWithPat(context, service, token);
      vault = provisioned.vault;
      createdCredentialId = provisioned.createdCredentialId;
    } else {
      const detected = await detectVaults(context, service);
      assertCurrent(context);
      if (!detected.length) throw new AppError('VAULT_UNAVAILABLE');
      if (vaultId !== null) vault = detected.find(entry => entry.vaultId === vaultId) ?? null;
      else vault = detected.length === 1 ? detected[0] : detected.filter(entry => entry.dedicated).length === 1
        ? detected.find(entry => entry.dedicated) : null;
      if (vaultId !== null && !vault) throw new AppError('VAULT_UNAVAILABLE');
      if (!vault) return { status: 'select_vault', service: projectMarketplaceService(service), detectedVaults: detected.map(publicVault) };
    }
    let identity;
    try {
      ({ identity } = await probe(context, service, vault.vaultId));
      assertCurrent(context);
    } catch (error) {
      // Remove a newly created credential if the PAT failed verification so a bad token is not
      // left behind in the Vault as a match on future reads.
      if (createdCredentialId && asAppError(error).code === 'MCP_AUTH_FAILED') {
        try { await context.client.deleteVaultCredential(vault.vaultId, createdCredentialId); } catch { /* Best effort cleanup. */ }
      }
      throw error;
    }
    // Connecting never enables a Bot: the account is "connected · 0 Bots" until the user opts in.
    const record = writeRecord(context, { serviceId: service.id, state: 'connected', vaultId: vault.vaultId,
      vaultDisplayName: vault.vaultDisplayName, dedicated: vault.dedicated, identity, verifiedAt: new Date().toISOString(),
      pendingDisableBots: [], pendingSessionSync: {} });
    return { status: 'connected', service: projectMarketplaceService(service), verification: { identity, verifiedAt: record.verifiedAt },
      vault: publicVault(vault) };
  };

  // ---- Per-Bot enable/disable. Full-merge Agent write under the shared metadata mutex, OCC
  // version, one re-read-and-re-merge on conflict, read-only reconciliation on unknown outcome.
  const matchesTarget = (agent, target) => agent?.mcp_servers !== undefined && JSON.stringify(agent.mcp_servers) === JSON.stringify(target.mcp_servers)
    && JSON.stringify(agent.tools) === JSON.stringify(target.tools) && agent.metadata?.qoderbot_vault_ids_v1 === target.metadata.qoderbot_vault_ids_v1;
  const writeBotConfig = async (context, service, botId, enabled, vaultId) => botService.withMetadataMutation(context, botId, async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const raw = await readAgent(context, botId);
      assertCurrent(context);
      if (raw.archived_at) throw new AppError('BOT_ARCHIVED');
      if (isGroupAgent(raw)) throw new AppError('INVALID_INPUT');
      if (!isManagedAgent(raw)) throw new AppError('BOT_NOT_FOUND');
      const version = versionOf(raw);
      if (!version) throw new AppError('CLOUD_ERROR');
      const target = mergeAgentMcpConfig(raw, { service, enabled, vaultId });
      if (!target.changed) return { raw, noWrite: true };
      const observation = { serviceId: service.id, botId, enabled, vaultId, version, target };
      observations.set(observationKey(context, botId), observation);
      const confirmed = agent => matchesTarget(agent, target) && Number.isSafeInteger(agent.version) && agent.version >= version;
      let updated;
      try {
        updated = await context.client.updateAgentMcp(botId, { mcp_servers: target.mcp_servers, tools: target.tools, metadata: target.metadata }, version);
        assertCurrent(context);
        if (!confirmed(updated)) throw new AppError('UPDATE_OUTCOME_UNKNOWN');
      } catch (error) {
        assertCurrent(context);
        const code = asAppError(error).code;
        // A concurrent writer bumped the version: re-read the latest Agent and re-merge so no
        // other service, tool, Skill or binding is overwritten. A second conflict surfaces.
        if (code === 'BOT_UPDATE_CONFLICT' && attempt === 0) continue;
        if (code !== 'UPDATE_OUTCOME_UNKNOWN') throw error;
        try { updated = await context.withFreshClient(client => readAgent(context, botId, client)); }
        catch (readError) { assertCurrent(context); if (asAppError(readError).code === 'PAT_INVALID') throw readError; updated = null; }
        if (!confirmed(updated)) throw new AppError('UPDATE_OUTCOME_UNKNOWN');
      }
      try { context.cache.upsertBot(normalizeAgent(updated)); } catch { context.cacheWarning?.(); }
      return { raw: updated, noWrite: false };
    }
    throw new AppError('BOT_UPDATE_CONFLICT');
  });

  // Hot-sync one existing session (never its vault_ids: upstream rejects that with 400).
  const patchSession = async (context, service, raw, enabled, vaultId) => {
    const snapshot = object(raw.agent) ? raw.agent : {};
    const merged = mergeAgentMcpConfig(snapshot, { service, enabled, vaultId });
    try {
      await context.client.updateSessionAgent(raw.id, { mcp_servers: merged.mcp_servers, tools: merged.tools });
      assertCurrent(context);
    } catch (error) {
      assertCurrent(context);
      if (ABORT_CODES.has(asAppError(error).code)) throw error;
    }
    const after = await context.client.getSession(raw.id);
    assertCurrent(context);
    return enabled === hasCatalogMcpEnabled(after?.id === raw.id ? after.agent : null, service);
  };
  const rotateSession = async (context, botId, sessionId) => {
    if (!rotationService) return 'rotation_failed';
    try { return await rotationService.requestVaultRotation(context, botId, sessionId); }
    catch (error) {
      assertCurrent(context);
      if (ABORT_CODES.has(asAppError(error).code)) throw error;
      return 'rotation_failed';
    }
  };
  const syncOne = async (context, service, raw, enabled, vaultId) => {
    const bound = vaultId !== null && Array.isArray(raw.vault_ids) && raw.vault_ids.includes(vaultId);
    const live = hasCatalogMcpEnabled(raw.agent, service);
    if (enabled) {
      if (bound && live) return 'effective';
      if (bound) return await patchSession(context, service, raw, true, vaultId) ? 'effective' : 'not_effective';
      return rotateSession(context, typeof raw.agent === 'string' ? raw.agent : raw.agent.id, raw.id);
    }
    if (live && !await patchSession(context, service, raw, false, vaultId)) return 'failed';
    if (!bound) return 'cleared';
    const rotation = await rotateSession(context, typeof raw.agent === 'string' ? raw.agent : raw.agent.id, raw.id);
    return rotation === 'rotated' ? 'cleared' : rotation;
  };
  const syncSessions = async (context, service, botId, enabled, vaultId) => {
    const sessions = await activeSessions(context, botId);
    if (!sessions.length) return 'no_session';
    const states = new Set();
    for (const raw of sessions) {
      try { states.add(await syncOne(context, service, raw, enabled, vaultId)); }
      catch (error) {
        assertCurrent(context);
        if (ABORT_CODES.has(asAppError(error).code)) throw error;
        states.add('failed');
      }
    }
    if (states.has('failed')) return enabled ? 'not_effective' : 'unconfirmed';
    if (states.has('rotation_failed')) return enabled ? 'not_effective' : 'unconfirmed';
    if (states.has('not_effective')) return 'not_effective';
    if (states.has('rotation_pending')) return 'rotation_pending';
    if (states.size === 1 && states.has('effective')) return 'effective';
    return states.has('rotated') || states.has('cleared') ? 'rotated' : 'effective';
  };

  const pinnedFor = async (context, service, botIds, vaultId, { threads = false } = {}) => {
    const agents = await collectPages(page => context.client.listAgents(page), context);
    assertCurrent(context);
    const latest = new Map(chatBots(agents).map(agent => [agent.id, versionOf(agent)]));
    const targets = botIds.filter(id => latest.has(id));
    const pinnedGroups = [], memberGroups = new Set();
    for (const group of agents) {
      if (!group || group.archived_at || !isGroupAgent(group)) continue;
      for (const entry of Array.isArray(group.multiagent?.agents) ? group.multiagent.agents : []) {
        if (!object(entry) || entry.type !== 'agent' || !targets.includes(entry.id)) continue;
        // Every group with an affected member is checked for open sessions: an open session keeps
        // its creation-time roster even after the member version was synced.
        if (typeof group.id === 'string' && group.id) memberGroups.add(group.id);
        const pinnedVersion = Number.isSafeInteger(entry.version) ? entry.version : null;
        const target = latest.get(entry.id);
        if (pinnedVersion === null || pinnedVersion < target) {
          pinnedGroups.push({ groupId: group.id, groupName: displayName(group, 'group'), botId: entry.id, pinnedVersion, latestVersion: target });
        }
      }
    }
    const pinnedRoutines = [];
    for (const botId of targets) {
      const deployments = await collectPages(page => context.client.listDeployments(botId, page), context);
      assertCurrent(context);
      for (const raw of deployments) {
        if (!object(raw) || raw.archived_at || typeof raw.id !== 'string' || !raw.id) continue;
        const owner = typeof raw.agent === 'string' ? raw.agent : raw.agent?.id;
        if (owner !== botId) continue;
        const pinnedVersion = Number.isSafeInteger(raw.agent?.version) ? raw.agent.version : null;
        const vaultBound = vaultId !== null && Array.isArray(raw.vault_ids) && raw.vault_ids.includes(vaultId);
        if (pinnedVersion === null || pinnedVersion < latest.get(botId) || vaultBound) {
          pinnedRoutines.push({ routineId: raw.id, botId, name: typeof raw.name === 'string' ? raw.name : null,
            pinnedVersion, latestVersion: latest.get(botId), vaultBound });
        }
      }
    }
    const openGroupSessions = [];
    let runningRuns = 0, runningRunsStatus = 'confirmed';
    if (threads) {
      for (const groupId of [...memberGroups].slice(0, 10)) {
        const sessions = await activeSessions(context, groupId);
        for (const raw of sessions.slice(0, 5)) {
          const entry = { sessionId: raw.id, status: raw.status, mcpCalls: 0, threadsStatus: 'confirmed' };
          try {
            const threadsRaw = await collectPages(page => context.client.listSessionThreads(raw.id, page), context);
            for (const thread of threadsRaw.slice(0, 10)) {
              if (!object(thread) || typeof thread.id !== 'string' || !thread.id) continue;
              const page = cloudPage(await context.client.listThreadEvents(raw.id, thread.id, null));
              entry.mcpCalls += page.data.filter(event => event?.type === 'agent.mcp_tool_use' && event.mcp_server_name === service.mcpServerName).length;
            }
          } catch (error) {
            assertCurrent(context);
            if (ABORT_CODES.has(asAppError(error).code)) throw error;
            entry.threadsStatus = 'unknown';
          }
          openGroupSessions.push(entry);
        }
      }
      for (const routine of pinnedRoutines.slice(0, 20)) {
        try {
          const runs = await collectPages(page => context.client.listDeploymentRuns(routine.routineId, page), context);
          runningRuns += runs.filter(run => run?.status === 'running').length;
        } catch (error) {
          assertCurrent(context);
          if (ABORT_CODES.has(asAppError(error).code)) throw error;
          runningRunsStatus = 'unknown';
        }
      }
    }
    assertCurrent(context);
    return { pinnedGroups, pinnedRoutines, openGroupSessions, runningRuns, runningRunsStatus };
  };

  const setBotMcp = async (context, serviceId, botId, enabled) => {
    const service = getMarketplaceService(serviceId);
    validateId(botId);
    const record = readRecord(context, service.id);
    const vaultId = record?.state === 'connected' ? record.vaultId : null;
    if (enabled && !vaultId) throw new AppError('MCP_NOT_CONNECTED');
    await writeBotConfig(context, service, botId, enabled, vaultId);
    assertCurrent(context);
    const sessionSync = await syncSessions(context, service, botId, enabled, vaultId);
    // Only a disable that could not be read back is kept as "pending confirmation"; a pending
    // rotation is tracked live from the session list and needs no marker.
    if (record) {
      const pendingSessionSync = { ...(record.pendingSessionSync ?? {}) };
      if (!enabled && sessionSync === 'unconfirmed') pendingSessionSync[botId] = 'unconfirmed';
      else delete pendingSessionSync[botId];
      persist(context, { serviceId: service.id,
        pendingDisableBots: enabled ? (record.pendingDisableBots ?? []).filter(id => id !== botId)
          : [...new Set([...(record.pendingDisableBots ?? []), ...(sessionSync === 'unconfirmed' ? [botId] : [])])],
        pendingSessionSync });
    }
    const pinned = await pinnedFor(context, service, [botId], vaultId);
    const { bot } = await botService.getBotState(context, botId);
    return { bot, serviceId: service.id, enabled, sessionSync, disableStatus: enabled ? null
      : sessionSync === 'unconfirmed' ? 'pending_confirmation' : sessionSync === 'rotation_pending' ? 'pending_rotation' : 'disabled',
      pinnedObjects: { pinnedGroups: pinned.pinnedGroups, pinnedRoutines: pinned.pinnedRoutines } };
  };

  // Read-only reconciliation after an unknown update outcome: zero cloud writes.
  const checkBotMcp = async (context, serviceId, botId, input) => {
    const service = getMarketplaceService(serviceId);
    validateId(botId);
    if (typeof input?.enabled !== 'boolean') throw new AppError('INVALID_INPUT');
    const enabled = input.enabled;
    const raw = await readAgent(context, botId);
    const record = readRecord(context, service.id);
    const vaultId = record?.state === 'connected' ? record.vaultId : null;
    const archived = Boolean(raw.archived_at);
    const live = hasCatalogMcpEnabled(raw, service);
    const bound = vaultId !== null && parseVaultIds(raw.metadata).includes(vaultId);
    // Same reading as the switch itself: a session that still offers the service, or that lost
    // it while it should have it, is not in the requested state; a session that only still holds
    // (or lacks) the Vault credential waits for the idle switch and cannot call the service wrongly.
    let unconfirmed = false, rotationPending = false, rotationRequired = false, sessionCount = 0;
    if (!archived) {
      for (const session of await activeSessions(context, botId)) {
        sessionCount++;
        const sessionBound = vaultId !== null && Array.isArray(session.vault_ids) && session.vault_ids.includes(vaultId);
        const sessionLive = hasCatalogMcpEnabled(session.agent, service);
        // Off: a session that still offers the service is not in the requested state. On: only a
        // session that holds the Vault but not the service is; one without the Vault simply
        // waits for the idle switch (it cannot have the service yet).
        if (sessionLive !== enabled && (!enabled || sessionBound)) unconfirmed = true;
        else if (sessionBound !== enabled) {
          if (await rotationState(context, botId, session.id) === 'rotation_pending') rotationPending = true; else rotationRequired = true;
        }
      }
    }
    const sessionSync = archived || sessionCount === 0 ? 'no_session' : unconfirmed ? 'unconfirmed'
      : rotationPending ? 'rotation_pending' : rotationRequired ? 'rotation_required' : 'effective';
    const matches = !archived && live === enabled && (!enabled || bound);
    // Confirmed only when the Agent and every active session match the requested state: an
    // Agent write that landed while an old session still carries the old snapshot is not "stopped".
    const confirmed = matches && !unconfirmed && !rotationPending && !rotationRequired;
    const observations2 = observationKey(context, botId);
    if (confirmed) {
      observations.delete(observations2);
      const stale = record && (record.pendingDisableBots.includes(botId) || Object.hasOwn(record.pendingSessionSync, botId));
      if (stale) {
        const pendingSessionSync = { ...record.pendingSessionSync };
        delete pendingSessionSync[botId];
        persist(context, { serviceId: service.id, pendingDisableBots: record.pendingDisableBots.filter(id => id !== botId), pendingSessionSync });
      }
    } else if (matches && unconfirmed) {
      // Read-only: no cloud write. The Agent is in the requested state but a session is not, so
      // this Bot is kept on the pending list until a later check or retry confirms it — the
      // market and the panel keep showing "停用待确认" instead of reporting it as done.
      persist(context, { serviceId: service.id,
        pendingSessionSync: { ...(record?.pendingSessionSync ?? {}), [botId]: 'unconfirmed' },
        // A Bot that is being switched off needs the credential cleaned from its sessions; one
        // that is being switched on only needs the service added (it cannot leak anything yet).
        pendingDisableBots: enabled ? (record?.pendingDisableBots ?? []).filter(id => id !== botId)
          : [...new Set([...(record?.pendingDisableBots ?? []), botId])] });
    } else if (matches && rotationPending && record && record.pendingSessionSync[botId] === 'unconfirmed') {
      // The session now only waits for the idle switch: the stronger marker no longer applies.
      const pendingSessionSync = { ...record.pendingSessionSync };
      delete pendingSessionSync[botId];
      persist(context, { serviceId: service.id, pendingSessionSync });
    }
    const pinned = await pinnedFor(context, service, [botId], vaultId);
    let bot = null;
    try { bot = normalizeAgent(raw); } catch { bot = null; }
    return { bot, archived, confirmed, enabled: live, sessionSync,
      pinnedObjects: { pinnedGroups: pinned.pinnedGroups, pinnedRoutines: pinned.pinnedRoutines } };
  };

  // Declarative Bot set: only the difference with the live cloud state is written.
  const applyServiceBots = async (context, serviceId, input) => {
    const botIds = botIdsInput(input);
    const service = getMarketplaceService(serviceId);
    const agents = await collectPages(page => context.client.listAgents(page), context);
    assertCurrent(context);
    const current = new Set(chatBots(agents).filter(agent => hasCatalogMcpEnabled(agent, service)).map(agent => agent.id));
    const results = [];
    for (const botId of new Set([...botIds, ...current])) {
      const enabled = botIds.includes(botId);
      if (enabled === current.has(botId)) { results.push({ botId, status: 'unchanged', enabled, sessionSync: null, code: null }); continue; }
      try {
        const result = await setBotMcp(context, service.id, botId, enabled);
        results.push({ botId, status: 'updated', enabled, sessionSync: result.sessionSync, code: null });
      } catch (error) {
        assertCurrent(context);
        const code = asAppError(error).code;
        if (ABORT_CODES.has(code)) throw error;
        results.push({ botId, status: 'failed', enabled, sessionSync: null, code });
      }
    }
    assertCurrent(context);
    return { service: projectMarketplaceService(service), results };
  };

  // Objects that still reference an older version of an affected Bot, or an open group
  // session / running task that must be checked separately before anything is called "stopped".
  const inspectImpact = async (context, serviceId, { affected = [] } = {}) => {
    const service = getMarketplaceService(serviceId);
    const [detected, agents] = await Promise.all([detectVaults(context, service), collectPages(page => context.client.listAgents(page), context)]);
    assertCurrent(context);
    const { connection, enabledBots } = await reconcile(context, service, detected, agents, readRecord(context, service.id));
    const vaultId = connection.vault?.id ?? null;
    // After a disconnect the affected Bots are already off: they are passed in explicitly, as
    // the pinned objects that referenced their older versions must still be listed.
    const targets = [...new Set([...affected, ...enabledBots.map(bot => bot.botId), ...connection.pendingDisableBots,
      ...(readRecord(context, service.id)?.pendingDisconnectBots ?? [])])];
    const pinned = targets.length ? await pinnedFor(context, service, targets, vaultId, { threads: true })
      : { pinnedGroups: [], pinnedRoutines: [], openGroupSessions: [], runningRuns: 0, runningRunsStatus: 'confirmed' };
    return { enabledBots, ...pinned, disclosure: DISCLOSURE };
  };

  const syncPinnedObjects = async (context, serviceId, input) => {
    const targets = targetsInput(input);
    const service = getMarketplaceService(serviceId);
    const agents = await collectPages(page => context.client.listAgents(page), context);
    assertCurrent(context);
    const latest = new Map(chatBots(agents).map(agent => [agent.id, versionOf(agent)]));
    const vaultId = readRecord(context, service.id)?.vaultId ?? null;
    const results = [];
    for (const target of targets) {
      const version = latest.get(target.botId);
      if (!version) { results.push({ ...target, status: 'unconfirmed', error: 'BOT_NOT_FOUND' }); continue; }
      try { results.push({ ...target, ...(await syncOnePinned(context, target, version, vaultId)) }); }
      catch (error) {
        assertCurrent(context);
        const code = asAppError(error).code;
        if (ABORT_CODES.has(code)) throw error;
        results.push({ ...target, status: 'unconfirmed', error: code });
      }
    }
    assertCurrent(context);
    return { results, service: projectMarketplaceService(service) };
  };
  // One pinned object → the latest version of its member Bot. The fresh read (never the write's
  // echo) decides; an unknown write outcome is never replayed.
  const syncOnePinned = async (context, target, version, vaultId) => {
    if (target.kind === 'group') {
      return botService.withMetadataMutation(context, target.id, async () => {
        const group = await readAgent(context, target.id);
        assertCurrent(context);
        if (group.archived_at || !isGroupAgent(group)) throw new AppError('GROUP_MEMBER_INVALID');
        const groupVersion = versionOf(group);
        if (!groupVersion) throw new AppError('CLOUD_ERROR');
        const members = Array.isArray(group.multiagent?.agents) ? group.multiagent.agents : [];
        const member = members.find(entry => object(entry) && entry.type === 'agent' && entry.id === target.botId);
        if (!member) throw new AppError('GROUP_MEMBER_INVALID');
        const synced = agent => Array.isArray(agent?.multiagent?.agents)
          && agent.multiagent.agents.some(entry => entry?.id === target.botId && entry.version === version);
        if (member.version !== version) {
          const multiagent = { ...group.multiagent, agents: members.map(entry => entry === member ? { ...entry, version } : entry) };
          try {
            const updated = await context.client.updateAgentMultiagent(target.id, { multiagent }, groupVersion);
            assertCurrent(context);
            if (!synced(updated)) throw new AppError('UPDATE_OUTCOME_UNKNOWN');
          } catch (error) {
            assertCurrent(context);
            if (!['UPDATE_OUTCOME_UNKNOWN', 'BOT_UPDATE_CONFLICT'].includes(asAppError(error).code)) throw error;
          }
        }
        return { status: synced(await readAgent(context, target.id)) ? 'confirmed' : 'unconfirmed', error: null };
      });
    }
    const routine = await context.client.getDeployment(target.id);
    assertCurrent(context);
    const owner = typeof routine?.agent === 'string' ? routine.agent : routine?.agent?.id;
    if (routine?.id !== target.id || owner !== target.botId || routine.archived_at) throw new AppError('ROUTINE_NOT_FOUND');
    const vaultIds = Array.isArray(routine.vault_ids) ? routine.vault_ids : [];
    const vaultBound = vaultId !== null && vaultIds.includes(vaultId);
    if (routine.agent?.version !== version || vaultBound) {
      try {
        await context.client.updateDeployment(target.id, { agent: { type: 'agent', id: target.botId, version },
          ...(vaultBound ? { vault_ids: vaultIds.filter(id => id !== vaultId) } : {}) });
        assertCurrent(context);
      } catch (error) {
        assertCurrent(context);
        if (asAppError(error).code !== 'UPDATE_OUTCOME_UNKNOWN') throw error;
      }
    }
    const after = await context.client.getDeployment(target.id);
    assertCurrent(context);
    const stillBound = vaultId !== null && Array.isArray(after?.vault_ids) && after.vault_ids.includes(vaultId);
    return { status: after?.id === target.id && after.agent?.version === version && !stillBound ? 'confirmed' : 'unconfirmed', error: null };
  };

  // Disconnect = disable every affected Bot, optionally move pinned objects to the new version,
  // then forget the connection. "disconnected" is reported only when every Bot, every active
  // session and every pinned object has been read back; anything else stays pending.
  const disconnectService = async (context, serviceId, input) => {
    const syncPinned = optionalBoolean(input, 'syncPinned');
    const service = getMarketplaceService(serviceId);
    const agents = await collectPages(page => context.client.listAgents(page), context);
    assertCurrent(context);
    const results = [];
    const record = readRecord(context, service.id);
    const affected = chatBots(agents).filter(agent => hasCatalogMcpEnabled(agent, service)).map(agent => agent.id);
    for (const botId of affected) {
      try {
        const { sessionSync } = await setBotMcp(context, service.id, botId, false);
        results.push({ botId, status: 'updated', sessionSync, code: null });
      } catch (error) {
        assertCurrent(context);
        const code = asAppError(error).code;
        if (ABORT_CODES.has(code)) throw error;
        results.push({ botId, status: 'failed', sessionSync: null, code });
      }
    }
    let impact = await inspectImpact(context, service.id, { affected });
    let pinnedObjects = null;
    if (syncPinned) {
      const targets = [...impact.pinnedGroups.map(entry => ({ kind: 'group', id: entry.groupId, botId: entry.botId })),
        ...impact.pinnedRoutines.map(entry => ({ kind: 'routine', id: entry.routineId, botId: entry.botId }))];
      if (targets.length) pinnedObjects = (await syncPinnedObjects(context, service.id, { targets })).results;
      impact = await inspectImpact(context, service.id, { affected });
    }
    const botsConfirmed = results.every(result => result.status === 'updated' && ['effective', 'no_session', 'rotated'].includes(result.sessionSync));
    const pinnedClear = impact.pinnedGroups.length === 0 && impact.pinnedRoutines.length === 0;
    const idle = impact.openGroupSessions.length === 0
      && (impact.pinnedRoutines.length === 0 || impact.runningRuns === 0 && impact.runningRunsStatus === 'confirmed');
    const confirmed = botsConfirmed && impact.enabledBots.length === 0 && pinnedClear && idle;
    if (confirmed) {
      writeRecord(context, { serviceId: service.id, state: 'disconnected', vaultId: null, vaultDisplayName: null, dedicated: false,
        identity: null, verifiedAt: null, pendingDisableBots: [], pendingSessionSync: {}, pendingDisconnectBots: [] });
    } else if (record || affected.length) {
      // Remember what this pending disconnect touched, so a retry still inspects the same objects.
      persist(context, { serviceId: service.id, pendingDisconnectBots: [...new Set([...(record?.pendingDisconnectBots ?? []), ...affected])] });
    }
    assertCurrent(context);
    return { status: confirmed ? 'disconnected' : 'pending_confirmation', results, pinnedObjects, impact,
      service: projectMarketplaceService(service) };
  };

  return { listServices, connectService, setBotMcp, checkBotMcp, applyServiceBots, inspectImpact, syncPinnedObjects, disconnectService,
    shutdown() { memory.clear(); observations.clear(); } };
}
