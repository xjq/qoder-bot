import { AppError } from './errors.mjs';
import { parseVaultIds, mergeVaultIds, validateVaultIdsInput, VAULT_IDS_KEY } from './bot-format.mjs';

// Issue #149: the trusted MCP marketplace catalog. QoderBot decides which entries exist and
// what they point at; nothing in a request can add, replace or override an entry (no URL,
// header, tool list or server name is ever read from client input). The values are frozen and
// every consumer resolves an entry by exact ID only.
const GITHUB_URL = 'https://api.githubcopilot.com/mcp/';
const GITHUB_NAME = 'qoderbot_github';
const characterCount = value => [...value].length;

export const MCP_CATALOG = Object.freeze([Object.freeze({
  id: 'github',
  name: 'GitHub',
  provider: 'GitHub 官方',
  accessMode: 'readwrite',
  mcpServerName: GITHUB_NAME,
  mcpServerUrl: GITHUB_URL,
  description: '连接 GitHub 仓库、代码、Issue 与 PR，支持读写操作（具体权限由 PAT 决定）。',
  scopesSummary: Object.freeze([
    '读取与修改有权限访问的仓库元数据与文件',
    '搜索、创建与评论 Issue 与 Pull Request',
    '读取提交记录、评审评论并管理分支与 PR',
    '实际可执行范围受所填 PAT 的权限约束',
  ]),
  // Static, token-free guidance: the user provides a PAT that QoderBot forwards directly to
  // a dedicated QCA Vault as a write-only static_bearer credential.
  guidance: Object.freeze({
    steps: Object.freeze([
      '在 GitHub「Settings → Developer settings → Personal access tokens」创建一个按需授权的令牌。',
      '在下方直接填入该 PAT 并点击「连接 GitHub」，QoderBot 将自动创建专用 QCA Vault 写入凭据并完成连接检查。',
    ]),
    revokeUrl: 'https://github.com/settings/tokens',
  }),
})]);

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// Exact whitelisted ID lookup. Anything else (unknown ID, URL, object, ...) is rejected; the
// request never supplies the service definition.
export function getMarketplaceService(serviceId) {
  const service = typeof serviceId === 'string' ? MCP_CATALOG.find(entry => entry.id === serviceId) : null;
  if (!service) throw new AppError('MCP_SERVICE_NOT_FOUND');
  return service;
}

// A cloud Agent MCP entry belongs to a catalog service only by the exact catalog name or URL.
export function isCatalogMcpServer(entry, service) {
  return object(entry) && entry.type === 'url'
    && (entry.url === service.mcpServerUrl || entry.name === service.mcpServerName);
}

const serverKey = entry => JSON.stringify([entry?.type ?? null, entry?.name ?? null, entry?.url ?? null]);
const toolKey = entry => JSON.stringify(entry === null || typeof entry !== 'object' ? entry
  : [entry.type ?? null, entry.mcp_server_name ?? null, entry.name ?? null, entry.skill_id ?? null]);

// True only when both halves of the configuration are present: the url server and the toolset
// that exposes it. An optional vault binding is checked as well.
export function hasCatalogMcpEnabled(rawAgent, service, expectedVaultId = null) {
  if (!object(rawAgent) || !Array.isArray(rawAgent.mcp_servers) || !Array.isArray(rawAgent.tools)) return false;
  if (!rawAgent.mcp_servers.some(entry => isCatalogMcpServer(entry, service))) return false;
  if (!rawAgent.tools.some(entry => object(entry) && entry.type === 'mcp_toolset' && entry.mcp_server_name === service.mcpServerName)) return false;
  return expectedVaultId === null || parseVaultIds(rawAgent.metadata).includes(expectedVaultId);
}

// Full-merge write: every unrelated server, built-in toolset, custom tool, skill toolset, other
// vault binding and metadata key is kept as read; only this service's own entries change.
export function mergeAgentMcpConfig(rawAgent, { service, enabled, vaultId = null }) {
  if (!object(rawAgent) || typeof service?.mcpServerName !== 'string' || typeof service?.mcpServerUrl !== 'string') throw new AppError('INVALID_INPUT');
  if (typeof enabled !== 'boolean') throw new AppError('INVALID_INPUT');
  if (enabled && (typeof vaultId !== 'string' || !vaultId)) throw new AppError('INVALID_INPUT');
  const servers = Array.isArray(rawAgent.mcp_servers) ? rawAgent.mcp_servers : [];
  const tools = Array.isArray(rawAgent.tools) ? rawAgent.tools : [];
  const keptServers = servers.filter(entry => !isCatalogMcpServer(entry, service));
  const keptTools = tools.filter(entry => !(object(entry) && entry.type === 'mcp_toolset' && entry.mcp_server_name === service.mcpServerName));
  const current = parseVaultIds(rawAgent.metadata);
  let vaultIds = current.filter(id => id !== vaultId);
  let nextServers, nextTools;
  if (enabled) {
    nextServers = [...keptServers, { type: 'url', name: service.mcpServerName, url: service.mcpServerUrl }];
    nextTools = [...keptTools, { type: 'mcp_toolset', mcp_server_name: service.mcpServerName }];
    vaultIds = [...vaultIds, vaultId];
  } else {
    nextServers = keptServers;
    nextTools = keptTools;
  }
  // Same limits as the Vault binding write: at most VAULT_IDS_MAX ids, each value <= 512 code points.
  const vaultList = validateVaultIdsInput({ vaultIds });
  const metadata = mergeVaultIds(rawAgent.metadata, vaultList);
  return {
    mcp_servers: nextServers,
    tools: nextTools,
    metadata,
    // False when the cloud Agent already carries exactly this configuration (no-write success).
    changed: JSON.stringify(servers.map(serverKey)) !== JSON.stringify(nextServers.map(serverKey))
      || JSON.stringify(tools.map(toolKey)) !== JSON.stringify(nextTools.map(toolKey))
      || current.includes(vaultId) !== vaultIds.includes(vaultId)
      || rawAgent.metadata?.[VAULT_IDS_KEY] !== metadata[VAULT_IDS_KEY],
  };
}

// Public, token-free projection of a catalog entry.
export function projectMarketplaceService(service) {
  return { id: service.id, name: service.name, provider: service.provider, accessMode: service.accessMode,
    description: service.description, scopesSummary: [...service.scopesSummary],
    guidance: { steps: [...service.guidance.steps], revokeUrl: service.guidance.revokeUrl } };
}
