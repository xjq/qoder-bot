# 基于 QCA 的 MCP 市场设计方案

> 设计文档（候选功能规划），非实现。与 Vault/C028 底座、Agent `mcp_servers`、`mcp_toolset` 能力对齐。

## 1. 背景与目标

QCA Managed Agent 已支持 MCP：Agent 顶层 `mcp_servers:[{name,type,url}]`，工具通过 `mcp_toolset` 引用 `mcp_server_name`；认证通过 Vault `static_bearer` 凭据（`mcp_server_url` 必须与 Agent 的 MCP server URL 匹配），Session 创建时注入 `vault_ids`。当前 qoder-bot 仅做 Vault 只读发现与 Bot 绑定，未提供 MCP server 选择/配置（C181–C185 明确排除）。目标：在 qoder-bot 中引入「MCP 市场」，让用户浏览/搜索 MCP 服务器模板、一键绑定到 Bot/Agent，并自动处理 Vault 凭据与 URL 匹配，形成端到端垂直闭环（Web 优先）。

## 2. QCA 能力约束（不可绕过）

- Agent `mcp_servers` 为数组全量替换（更新时），每个条目 `{name,type,url}`；`tools` 中 `mcp_toolset` 引用 `mcp_server_name`。
- Vault 凭据 `static_bearer`：`mcp_server_url` 必须与 Agent `mcp_servers[].url` 完全一致；凭据秘密 write-only，不可回读。
- Session 创建时平台对 Agent 声明的 MCP server 做工具发现；不可达/未授权导致 Session 创建失败。
- Bot 创建时 qoder-bot 固定 `tools:[{type:'agent_toolset_20260401'}]`，不接受 MCP 覆盖；MCP 绑定需在 Bot 创建后通过 Agent 更新（OCC）完成，或在会话层注入。

## 3. 产品形态

- **MCP 市场页**：分类/搜索 MCP 服务器模板（名称、描述、图标、所需 scopes、官方/社区标签、安装数）。
- **MCP 详情页**：展示 server URL、认证方式（static_bearer / OAuth 预留）、所需 env、风险提示、一键「添加到 Bot」。
- **Bot 绑定抽屉**：在 Bot 详情页管理已绑定 MCP servers，增删改，保存时 OCC 更新 Agent `mcp_servers` 与对应 `mcp_toolset`，并校验 Vault 凭据匹配。
- **凭据录入向导**：为每个 MCP server 选择/创建 Vault 与 credential（token 输入，write-only），严格脱敏。

## 4. 数据模型

### 4.1 市场目录（本地/服务端缓存）

```ts
interface McpMarketItem {
  id: string;               // 市场条目 ID
  name: string;             // 唯一 server name 建议
  displayName: string;
  description: string;
  category: string;
  iconUrl: string;
  serverUrlTemplate: string; // 可含占位符
  authKind: 'static_bearer' | 'oauth' | 'none';
  requiredScopes: string[];
  verified: boolean;        // 官方验证
  sourceUrl: string;
}
```

市场目录可来自静态 JSON + 远程更新（GitHub raw / 自建），本地 SQLite 缓存，版本化。

### 4.2 Bot 绑定扩展

Bot 对象新增可选 `mcpServerIds: string[]`（市场条目 ID）或直接存储 `mcp_servers` 快照；权威落位云 Agent `mcp_servers` 与 `tools`（追加 `mcp_toolset`）。Vault 绑定复用 C028 `vaultIds`，但 credential 的 `mcp_server_url` 必须与绑定 server URL 匹配。

### 4.3 Vault 匹配校验

服务端提供只读核对：对给定 Bot 的 `mcp_servers` 与绑定 `vaultIds`，检查每个 server URL 是否存在对应 credential（`mcp_server_url` 精确匹配）；缺失则返回 `MCP_CREDENTIAL_MISSING`，提示用户录入。

## 5. 核心流程

### 5.1 添加 MCP 到 Bot

1. 用户在市场选择条目 → 前端调用 `POST /api/bots/:botId/mcp`（新路由）`{marketItemId, serverUrl?, vaultId?, credentialToken?}`。
2. 服务端：
   - 解析市场条目，确定最终 `serverUrl`（模板渲染/用户覆盖）。
   - 生成唯一 `name`（marketItemId slug + 短 hash，避免 Agent 内重复）。
   - OCC 读取当前 Agent version。
   - 若提供 `credentialToken`：在指定/新建 Vault 创建 `static_bearer` credential（`mcp_server_url=serverUrl`），记录 vaultId。
   - 更新 Agent：`mcp_servers` 追加 `{name,type:'url',url:serverUrl}`；`tools` 追加 `{type:'mcp_toolset',mcp_server_name:name}`（保留现有 tools）；`vault_ids` 合并。
   - 返回更新后 Bot。
3. 若 Vault 凭据缺失/URL 不匹配：拒绝并返回 `MCP_CREDENTIAL_MISSING`，不写 Agent。

### 5.2 移除 MCP

`DELETE /api/bots/:botId/mcp/:name`：OCC 更新 Agent，从 `mcp_servers` 与 `tools` 移除对应条目；Vault 凭据保留（用户可手动清理）。

### 5.3 会话创建

沿用 C028：Bot `vaultIds` 非空时 `POST /sessions` 透传 `vault_ids`；Agent 声明的 MCP server 触发工具发现，失败则 Session 创建失败并返回 `VAULT_UNAVAILABLE` 类错误（新增 `MCP_DISCOVERY_FAILED`）。

## 6. 安全与脱敏

- 凭据 token 仅在写入 Vault 时传输，服务端不落库、不回显、不记日志。
- 市场条目 URL 必须 HTTPS；禁止内网/localhost（SSRF 防护）。
- `mcp_server_url` 与 Agent URL 精确匹配校验在服务端完成。
- 前端渲染 URL/名称纯文本，防 XSS。

## 7. API 契约新增（v20 候选）

- `GET /api/mcp/market?page,query,category` → `{items:[McpMarketItem], nextPage}`
- `GET /api/mcp/market/:id` → McpMarketItem
- `GET /api/bots/:botId/mcp` → `{mcpServers:[{name,url,vaultMatched,credentialId?}]}`
- `POST /api/bots/:botId/mcp` → `{bot, mcpServer}`
- `DELETE /api/bots/:botId/mcp/:name` → `{bot}`
- `POST /api/bots/:botId/mcp/check` → 只读核对 `{results:[{name,url,matched,missingVault}]}`

错误码：`MCP_CREDENTIAL_MISSING`、`MCP_DISCOVERY_FAILED`、`MCP_NAME_CONFLICT`、`MCP_URL_INVALID`。

## 8. 分阶段交付（Web 优先）

- **Phase 0 能力取证**：真实云验证 MCP 工具发现失败语义、OAuth 是否支持、多 server 并存；产出取证文档。
- **Phase 1 共享核心**：市场目录加载/缓存、Bot MCP 绑定 OCC 更新、Vault 匹配校验、错误码。
- **Phase 2 Web UI**：市场页、详情、Bot 绑定抽屉、凭据向导。
- **Phase 3 五端 UI**：按 C181–C185 模式分别落地（Windows → macOS，Android → iOS）。

## 9. 与现有功能的关系

- 依赖 C028 Vault 底座（vaultIds、只读发现、脱敏）。
- 不修改 Bot 创建契约（创建时仍不接受 MCP 覆盖）。
- Deployment `vault_ids` 透传仍留待后续专项（C028 明确排除）。
- OAuth 预留：QCA 当前仅 `static_bearer`，OAuth 留待 QCA 支持后再做。

## 10. 风险与未决

- QCA MCP 工具发现失败是否可重试、错误码粒度未知（需 Phase 0 取证）。
- 市场目录数据源与审核机制未定（官方/社区）。
- 多 MCP server 时 Agent `tools` 全量替换的并发安全（沿用名称/分组写互斥纪律）。
- 凭据轮换：删除+重建，需 UI 明确提示。
