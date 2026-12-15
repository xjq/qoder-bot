# C028 Bot 绑定 QCA Vault 与会话注入共享核心

日期：2026-12-16
编号：C028
类别：core
目标端：共享纯核心（server 根；服务器版 BFF / 桌面 IPC / 移动 App 内业务层传输适配）
状态：已发布 Issue（#91，Backlog，待架构设计）
Issue：[#91](https://github.com/xjq/qoder-bot/issues/91)
类型：新增
基线：84bb92c5fd2107d63dca5dec86f73c05605d9d31

## 单一目标

在共享纯核心一次实现「只读发现当前 PAT 在 QCA 平台已配置的 Vaults（及脱敏凭据元数据）、在云端持久化保存单个 Bot 绑定的 `vaultIds`、并在该 Bot 创建新 Session 时自动注入 `vault_ids`」的最小闭环，并向服务器版 BFF、桌面受限 IPC 与移动 App 内业务层提供统一传输适配与严格脱敏边界。
为后续 Bot 接入 QCA 平台 MCP 奠定凭据容器底座，不在本片内创建/修改 Vault 秘密或绑定 MCP server。

## 本次范围与不做

- **本次包含**：
  - **QCA Vaults 只读发现**：在 [server/qca-client.mjs](../../../server/qca-client.mjs) 接入 `GET /api/v1/cloud/vaults` 与 `GET /api/v1/cloud/vaults/{vault_id}/credentials`（支持完整分页与脱敏投影），仅返回白名单非敏感元数据（如 Vault 的 `id`、`displayName`、`createdAt`/`updatedAt`；凭据的 `id`、`displayName`、`authType`、`mcpServerUrl`），严禁透传任何 secret/token/raw 字段。
  - **Bot 级 Vault 绑定（云端权威 + OCC 保护）**：
    - 在云端 Agent 持久化承载该 Bot 已绑定的 `vaultIds`（具体落位在 `Agent.description` JSON 扩展字段或 `Agent.metadata` 键，由架构设计结合长度上限与兼容性定案），归一化到 `Bot` 视图投影与 SQLite 缓存。
    - 提供设置/更新指定 Bot `vaultIds` 的共享核心操作：校验 `vaultIds` 为合法 ID 数组、去重并遵守 QCA 上限；写前读取最新云 Agent 与 OCC `version`，复用 [server/bot-service.mjs](../../../server/bot-service.mjs) 同 Bot 元数据互斥（与重命名、分组、归档互斥，不阻断聊天），保留头像、分组、提示词、模型、工具与未知字段；提供未知结果只读核对能力（禁止自动重放写请求）。
  - **新 Session 自动注入 `vault_ids`**：扩展 [server/qca-client.mjs](../../../server/qca-client.mjs#L137-L138) `createSession` 与 [server/session-service.mjs](../../../server/session-service.mjs) 创建会话流程，当 Bot 已绑定非空 `vaultIds` 时在 `POST /api/v1/cloud/sessions` 中透传 `vault_ids`；既有 Session 保持不变，不自动重建、迁移或打断当前轮。
  - **传输适配与安全脱敏**：
    - 服务器版 BFF：在 [docs/api-contract.md](../../api-contract.md) 统一升级契约版本并新增路由（列出 Vaults / 凭据元数据、更新 Bot `vaultIds`、未知结果只读核对）；
    - 桌面端：在 [desktop/src/ipc.mjs](../../../desktop/src/ipc.mjs) `BUSINESS` 白名单与私有键剥离校验中注册对应方法与输入校验（注意 [L29](../../../desktop/src/ipc.mjs#L29) `PRIVATE_KEYS` 拦截 `credentials?`，须在架构设计中采用合规脱敏字段名，不放松私有键防护）；
    - 移动端：在 [mobile/src/business/types.ts](../../../mobile/src/business/types.ts) 与 App 内业务层补齐类型与方法；三端各自维护独立 fixture。
- **本次不做**：
  - 不做 Vault 或 Credential 的创建、编辑、删除、归档，不在 QoderBot 内录入、回读、缓存或传输任何第三方 token/secret，不做 MCP OAuth 授权流程（秘密存储与撤销安全边界归 [A004](../auxiliary/2026-12-05-A004-vault-boundary.md)，单连接器授权取证归 [C009](2026-12-05-C009-connector-auth-capability.md)）。
  - 不做 `Agent.mcp_servers` / `mcp_toolset` 绑定或 MCP 工具调用（留待后续 MCP 候选叠加在本片底座之上）。
  - 不修改[Bot 创建](../../features/2026-11-29-bot-creation.md)「仅名字与可选头像」规则，不在创建 Bot 弹窗增加 Vault 字段；不修改[固定提示词](../../features/2026-11-29-system-prompt.md)与[默认模型](../../features/2026-11-29-default-model.md)政策。
  - 不做五端界面交互与视觉验收（归 [C181](2026-12-16-C181-bot-vault-binding-web.md)–[C185](2026-12-16-C185-bot-vault-binding-ios.md)）；不自动重建或打断既有 Session；不切换 Forward identity。

## 现状交叉核验

- **架构与安全边界**：[项目开发指引](../../../AGENTS.md#L7-L13)规定单用户 Managed Agent、云端权威、不采用 Forward identity；[跨端架构](../../features/2026-11-30-multi-platform-architecture.md)规定共享核心位于 `server/` 根；[凭据持久化](../../features/2026-11-29-credential-storage.md)与 [desktop/src/ipc.mjs](../../../desktop/src/ipc.mjs#L29) 严格限制敏感键泄漏。
- **代码现状（均无 Vault 能力）**：
  - [server/qca-client.mjs](../../../server/qca-client.mjs#L120-L178) 无 `/vaults` 或 `/vaults/{vault_id}/credentials` 方法，`createSession`（[L137-L138](../../../server/qca-client.mjs#L137-L138)）仅传 `agent`、`environment_id`、`metadata`，未传 `vault_ids`。
  - [server/bot-format.mjs](../../../server/bot-format.mjs#L96-L103) `normalizeAgent` 仅投影 `id`/`name`/`avatar`/`group`/`welcomeEnabled`，不含 `vaultIds`。
  - [server/bot-service.mjs](../../../server/bot-service.mjs#L10-L37) 已有同 Bot 元数据写互斥、OCC `version` 校验与未知结果只读核对模式，可复用扩展。
  - [server/runtime.mjs](../../../server/runtime.mjs#L178-L234)、[desktop/src/ipc.mjs](../../../desktop/src/ipc.mjs#L4-L18)、[mobile/src/business/types.ts](../../../mobile/src/business/types.ts#L1-L77) 与 [docs/api-contract.md](../../api-contract.md) 均无 Vault 相关接口或类型。
- **既有候选关系**：
  - [A004 业务密钥存储与撤销边界取证](../auxiliary/2026-12-05-A004-vault-boundary.md) 与 [C009 单连接器授权取证](2026-12-05-C009-connector-auth-capability.md) 聚焦秘密录入、授权与撤销边界；本片只消费 QCA 平台既有 Vault 的非敏感元数据与 ID 绑定，不触碰秘密正文，两者边界清晰不冲突。
- **公开上游依据**：QCA Managed Mode 公开文档提供 `GET /api/v1/cloud/vaults`、`GET /api/v1/cloud/vaults/{vault_id}/credentials`（API 响应不返回 `token`/`access_token`/`refresh_token`/`client_secret`），以及 `POST /api/v1/cloud/sessions` 的 `vault_ids` 参数（及 `POST /api/v1/cloud/deployments` 的 `vault_ids`）。上述端点尚未在本仓库执行真实云探针取证。

## 前置依赖与冲突

- **架构设计阶段须明确核对的边界**：
  1. **Bot 绑定 `vaultIds` 的云端存储落位**：在 `Agent.description` JSON（与 `avatar`/`group` 共存，需注意 2048 字符上限与旧 JSON 兼容）还是 `Agent.metadata` 字符串键（如 `qoderbot_vault_ids_v1`）持久化，须评估长度上限、OCC `version` 联动及与 [Bot 分组](../../features/2026-11-29-bot-groups.md) 的写互斥。
  2. **既有 Session 与 Deployment 的生效语义**：明确修改 `vaultIds` 后仅对新建 Session 生效（保留既有 Session 快照、不自动重建），还是可选调用 `POST /api/v1/cloud/sessions/{id}`；同时明确该 Bot 后续通过 `C018` 创建定时任务（`POST /deployments`）时是否同步透传 `vault_ids`（或留待后续专项）。
  3. **已失效/已删除 Vault 的降级处理**：当 Bot 绑定的某个 `vaultId` 在 QCA 平台已被删除或无权访问导致 `createSession` 拒绝时，核心必须返回明确可识别错误，不静默清空用户绑定，也不循环重试。
  4. **脱敏字段命名与 `PRIVATE_KEYS` 兼容**：桌面 IPC [desktop/src/ipc.mjs](../../../desktop/src/ipc.mjs#L29) 禁止响应中出现 `credential`/`credentials`/`token` 等键名；设计中应使用脱敏安全键名（如 `vaultItems` / `authEntries` / `authKind`）并保持 `PRIVATE_KEYS` 不降级。
- **契约与授权**：实施时 BFF 契约仅在 [docs/api-contract.md](../../api-contract.md) 统一升级版本并同步各端独立 fixture；真实云 Vault 访问与 Session 创建探针须另获明确授权。

## 独立验证

- **黄金路径（合成上游 + 专用临时目录）**：
  - `listVaults` 完整分页拉取多页 Vault 与指定 Vault 的脱敏凭据元数据，确认 `token`/`access_token`/`refresh_token`/`client_secret` 等敏感字段即使出现在模拟上游也被彻底剥离；
  - 对 Bot A 绑定 `[vault_1, vault_2]`，验证先读最新 Agent `version` 再提交更新，原有 `name`/`avatar`/`group`/`system`/`tools` 无损保留，`Bot` 投影与缓存正确返回 `vaultIds`；
  - 为 Bot A 创建新 Session 时，验证 `POST /sessions` 请求体准确携带 `vault_ids: ['vault_1', 'vault_2']`；未绑定 Vault 的 Bot 创建 Session 时不附带无效字段或按契约传空。
- **失败与冲突**：注入 409 OCC 冲突、401/403、非法/重复/超限 `vaultIds`、目标 Bot 已归档，以及新 Session 因上游 Vault 不存在返回 400/404；预期明确报错、不自动重试写、不静默清空绑定。
- **未知结果与只读核对**：注入更新 `vaultIds` 响应丢失或 5xx 返回 `UPDATE_OUTCOME_UNKNOWN`，验证不自动重发写请求，调用只读核对时按基准 `version` 与云端实际 `vaultIds` 精确判定，零云写。
- **既有 Session 保护与身份隔离**：修改正在运行的 Bot 的 `vaultIds` 时，确认既有 Session/SSE/草稿零重建、零打断；在途期间切换 PAT、归档 Bot 或发生 `CONFIG_CHANGED`，迟到回执全部丢弃，跨 PAT 零串扰。
- **三端传输与回归**：分别在 `server`、`desktop`（IPC 白名单与 `PRIVATE_KEYS` 校验）、`mobile`（App 内业务层独立 fixture 与 `typecheck`）运行 [AGENTS 验证命令](../../../AGENTS.md#L165-L170)。
- **验证边界**：合成上游通过仅证明共享核心与三端传输适配正确，不代表真实 QCA 云端 Vaults 权限、Session 运行时注入或五端 UI 交互已验收。本次仅产出候选规划文档，未执行测试或任何云操作。

## 完成判定

共享纯核心（`server/` 根）完成 Vaults/凭据元数据只读发现、Bot `vaultIds` 云端绑定与只读核对、新 Session `vault_ids` 自动注入、脱敏与身份隔离，以及 BFF 契约、桌面受限 IPC、移动 App 内业务层独立 fixture 回归全部通过，即判定 C028 完成。
不以五端 UI（C181–C185）、Vault 秘密创建/OAuth/撤销（A004/C009）、Agent MCP server 绑定或真实云实测作为本片完成条件。
