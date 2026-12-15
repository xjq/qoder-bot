# 2026-12-16 Bot 绑定 QCA Vault 与会话注入共享核心（C028 归档）

原规划编号：C028（core）。原 plan：`docs/plans/core/2026-12-16-C028-bot-vault-binding-core.md`（本记录落库后已移除，下游引用统一指向本文）。
Issue：[#91](https://github.com/xjq/qoder-bot/issues/91)；PR：[#97](https://github.com/xjq/qoder-bot/pull/97)（`Closes #91`，分支 `core/c028-bot-vault-binding`）。
合并状态：以 merge commit `999a56f9650ccff5e5efe89bf47c65a2629d0496` 合入 master（2026-12-15T17:32:16Z），验收 head `7d35f4d8a38b263c2bb627eca635827aca6a41c6`，设计核对基线 `2ee7634`，plan 基线 `84bb92c`。未发布产品版本，未部署公网。
完成判定：**满足原 plan 口径**（共享纯核心完成 Vaults/凭据元数据只读发现、Bot `vaultIds` 云端绑定与只读核对、新 Session `vault_ids` 自动注入含轮换路径、脱敏与身份隔离，BFF 契约 v19 与三端传输适配回归全部通过即完成；明确不以五端 UI、Vault 秘密/OAuth、MCP 绑定或真实云实测为完成条件），按整片完结归档。

## 实际交付范围

共享纯核心（`server/` 根）一次实现「只读发现当前 PAT 在 QCA 已配置的 Vaults 及脱敏凭据元数据 → 云端持久化单个 Bot 绑定的 `vaultIds`（OCC 保护）→ 该 Bot 新建 Session 时自动注入 `vault_ids`」最小闭环，为后续 MCP 接入奠定凭据容器底座：

- **云客户端**：`listVaults(page)` / `listVaultAuthEntries(vaultId, page)`（GET `/vaults`、`/vaults/{id}/credentials`，完整分页）；`createSession` 增第 5 可选参 `vaultIds`，仅非空透传 `vault_ids`，无绑定/空绑定请求体逐字节不变；vault 承载建会话被上游 400/404 拒绝 → `VAULT_UNAVAILABLE`（不读上游错误正文的启发式归因，设计定案 3）。
- **绑定落位（设计定案 1）**：云 Agent metadata 键 `qoderbot_vault_ids_v1`，JSON 编码 ID 数组字符串，≤20 个 ID 且序列化 ≤512 码点（保守默认，上游精确上限未探针取证）；`parseVaultIds` 缺失/非法读未绑定、`mergeVaultIds` 全量合并保留未知键、`validateVaultIdsInput` 拒重复/超限/非法；`normalizeAgent` 仅非空投影 `vaultIds`，旧缓存行兼容读取不强制重建。
- **绑定原语**：`updateBotVaults` / `checkBotVaults` 逐行复用 `bindBotMemoryStore` 范式——同 Bot `metadataMutation` 互斥（与重命名/分组/Skill/Memory Store 共用，不阻断聊天）、写前读最新 OCC `version`、同绑定（含同为空）幂等零写、`UPDATE_OUTCOME_UNKNOWN` 新客户端只读核对不重放、保留 name/avatar/group/system/tools/skills 与未知 metadata 键；空数组幂等清空。
- **只读发现与脱敏（设计定案 4）**：新 `vault-service.mjs` 白名单投影 Vault `{id,displayName,createdAt,updatedAt}`、凭据元数据 `{id,displayName,authKind,mcpServerUrl}`（上游 `authType` 归一为 `authKind`）；集合键 `vaultItems`/`authEntries` 规避桌面 `PRIVATE_KEYS` 敏感键名，防护不降级；云权威页透传（上游每页 100），零本地缓存表、无 stale 回退；即使上游注入 `token`/`access_token`/`refresh_token`/`client_secret` 也彻底剥离。
- **会话注入（设计定案 2）**：`startSession` 与 C025 轮换替换两处新建 Session 路径注入 `vault_ids`（轮换在创建时新鲜读取绑定）；既有 Session 保留创建时快照，零重建、零迁移、零打断；复用既有会话不补注入。
- **契约 v19（additive，唯一来源 docs/api-contract.md）**：新增 `GET /api/vaults?page`、`GET /api/vaults/:vaultId/entries?page`、`POST /api/bots/:botId/vaults`、`POST /api/bots/:botId/vaults/check`；`Bot` 增可选 `vaultIds:[string]`；错误表增 `VAULT_UNAVAILABLE`(409, retryable:false)。v18 及其余接口/SSE 帧零改动。
- **桌面受限 IPC**：`BUSINESS` 白名单注册四方法 + 输入校验（`vaultId` 走 `id()`，`vaultIds` 逐项 `id()`/拒重/≤20）；preload 具名表纯加法 + 通道防漂移断言；`PRIVATE_KEYS` 与 `publicData` 逐键剥离零降级；打包清单补 vault-service。
- **移动 App 内业务层**：`types.ts` 增 Vault/AuthEntry/VaultPage/AuthEntryPage/BotVaultsUpdate/BotVaultsCheck 与 `Bot.vaultIds?`；`owner.ts` 四方法薄传输适配。
- **Web**：仅契约/fixture 加法（mock handlers/fixtures 四路由与脱敏形状、api.js 错误文案），UI 归 C181。

## 行为与边界（实现与 UI 不得伪称）

- 本片不创建/编辑/删除/归档 Vault 或 Credential，不录入、回读、缓存或传输任何第三方秘密正文（归 A004/C009）；不做 MCP OAuth、不绑定 `Agent.mcp_servers`/`mcp_toolset`；不透传 Deployment `vault_ids`（C018 路径不动，留待后续专项）。
- 不改 Bot 创建「仅名字与可选头像」规则、固定提示词与默认模型政策；不在创建弹窗加 Vault 字段；五端 UI 归 C181–C185。
- 绑定更新声明式全量、重复 ID 拒绝（INVALID_INPUT）、空数组幂等清空；409→`BOT_UPDATE_CONFLICT` 零自动重试；响应丢失/5xx→`UPDATE_OUTCOME_UNKNOWN` 只走 check 只读核对，绝不自动重放写。
- 失效/已删除 Vault：建会话明确报 `VAULT_UNAVAILABLE`，绑定保持原样，不静默清空、不循环重试；发现侧 401/403→`PAT_INVALID`/`CLOUD_FORBIDDEN`，不存在 Vault→`VAULT_UNAVAILABLE`。
- 既有 Session/SSE/草稿零重建零打断；在途切 PAT/归档 Bot/`CONFIG_CHANGED` 迟到回执全丢弃，跨 PAT 零串扰（沿用 per-cache.id 守卫）。
- `VAULT_UNAVAILABLE` 对 vault 承载建会话 400/404 为启发式归因（客户端纪律不读上游错误正文），不保证精确归因。

## 实现定位

- `server/vault-service.mjs`：:13 `projectVault`、:19 `projectAuthEntry` 白名单脱敏；:26/:31 分页发现编排（云权威页透传，零缓存）。
- `server/bot-format.mjs`：:104 `VAULT_IDS_KEY`；:107 `parseVaultIds`；:123 `mergeVaultIds`；:127 `validateVaultIdsInput`；:187 `normalizeAgent` 非空投影。
- `server/bot-service.mjs`：:385 `updateBotVaults`、:439 `checkBotVaults`（互斥/OCC/幂等/未知只读核对）。
- `server/qca-client.mjs`：:33-39 `httpError` vaultBound 启发式归因；:159-161 `createSession` 第 5 参仅非空透传；:216-217 `listVaults`/`listVaultAuthEntries`。
- `server/session-service.mjs:212-216`：新建分支注入 `bot.vaultIds`；`server/context-rotation-service.mjs:162-167`：轮换创建时新鲜 `parseVaultIds` 注入。
- `server/cache-shape.mjs:25-43`：`projectBot` 兼容旧行，非空出键。
- `server/errors.mjs:23`：`VAULT_UNAVAILABLE`(409)。
- `server/runtime.mjs`：:8/:51 装配、:237-238 方法表、:255-256 输入白名单、:264 vaultId 校验；`server/routes/vaults.mjs`（两发现路由）、`server/routes/bots.mjs:40-43`（绑定/核对路由）、`server/app.mjs:16/:60` 装配。
- `desktop/src/ipc.mjs:21-22/:61/:77`：BUSINESS 四方法与输入校验；`desktop/src/preload.cjs` 具名表加法；`desktop/scripts/prepare-runtime.mjs:19` 打包清单。
- `mobile/src/business/types.ts`（Vault/AuthEntry 等类型与 `Bot.vaultIds?`）、`mobile/src/business/owner.ts:143-150` 四方法。
- `docs/api-contract.md`：契约 v19（:9-11 版本说明、:78-79 绑定/核对路由、:82 session 注入语义、:97-98 发现路由、:112 Vault 口径段）。
- 测试：`server/test/vaults.test.mjs`（21 例）、`desktop/test/ipc-vaults.test.mjs`（3 例）、`mobile/src/test/vaults.test.ts`（7 例）、`web/src/test/vaults-http.test.js`（8 例 fixture 契约）；`server/test/core-boundary.test.mjs` 纯模块清单同步。

## 测试与验收记录

**开发自测（2026-12-16，PR #97 声明，合成上游）**：server 604/604、desktop 255/255 + build、web 585/585 + build、mobile 530/530 + typecheck；既有测试零弱化（仅方法表/打包清单/夹具桩/core 边界清单加法同步）。

**QA 独立验证（2026-12-16，Linux x64，Node v26.3.0）**：结论 **通过（PASS）**。报告见 [Issue #91 测试报告评论](https://github.com/xjq/qoder-bot/issues/91#issuecomment-7743351788)（同发 PR #97）。

- CI gate 引用（不重复跑四端单测）：[CI 运行 49596558348](https://github.com/xjq/qoder-bot/actions/runs/49596558348)，head `7d35f4d` 全绿。
- 共享核心真实 BFF loopback HTTP 端到端 **18/18 PASS**（V1–V17 含 V12b：多页发现与秘密剥离/凭据元数据归一/绑定黄金路径 OCC 与字段保留/新会话注入与未绑定不附带/C025 轮换新鲜读取/409 冲突零重试/401 与 403/输入校验/归档零云写/失效 Vault VAULT_UNAVAILABLE/发现侧错误/未知结果与半成功只读核对不重放/核对边界/既有会话保护/CONFIG_CHANGED 身份隔离/幂等清空/逐字节兼容）。
- 桌面受限 IPC 真实全链路集成 **4/4 PASS**（D1–D4：真实 `installBusinessIpc`+`publicData` 接真实共享 runtime，四方法注册/绑定落云与核对/IPC 层输入校验零云写/秘密键全链路剥离）；PRIVATE_KEYS 正则代码级核对未降级。
- 移动业务层为薄传输适配，代码级核对与设计一致，回归由 CI 绿覆盖；共享核心语义已由真实 BFF 取证。
- 设计四定案与契约 v19 additive 逐条代码级核对一致（报告第三节）。
- 证据目录（QA 操作机本地，不入库）：`/home/xjq/.qoderwake-cn/data/public-projects/proj_c1d6c2a9/qa-outputs/qoder-bot/20261216-010500-pr97/`（QA 脚本、结果 JSON、日志、验收矩阵与测试计划）。
- 无 UI 改动，截图不适用。

**人工结论（2026-12-16）**：人工批准合入，PR #97 以 merge commit `999a56f` 合入 master，Issue #91 由 `Closes #91` 自动关闭。

## 未验证面与剩余范围

- **真实 QCA 云端未验**：Vaults 权限/分页真实形状、Session 运行时 `vault_ids` 注入实效与真实云费用——合成上游按公开文档形状，真实云探针须另行授权，不在本片完成判定内。
- **五端 UI 交互**：归 [C181](../plans/core/2026-12-16-C181-bot-vault-binding-web.md)–[C185](../plans/core/2026-12-16-C185-bot-vault-binding-ios.md)（#92–#96，候选），本片无 UI 改动。
- **Vault 秘密创建/OAuth/撤销**归 A004/C009；**MCP server 绑定**与 **Deployment `vault_ids` 透传**留待后续专项。
- **上游精确上限**：≤20 个 ID 且序列化 ≤512 码点为保守默认（QCA 精确上限未探针取证），随后续探针定案。
- 桌面/移动真机窗口回归未在本片执行（无 UI 变更，桌面真实 IPC 全链路已集成取证，打包闭包/typecheck 由 CI 覆盖）；沿用各端既有待验项。
- 本归档不等于产品发布；公网部署与发布需另行授权。

## 关联

- [Issue #91](https://github.com/xjq/qoder-bot/issues/91) · [PR #97](https://github.com/xjq/qoder-bot/pull/97) · [架构设计评论](https://github.com/xjq/qoder-bot/issues/91#issuecomment-7741953872) · [接口契约 v19](../api-contract.md)
- 同范式先例：[C024 Bot 专属 Memory Store 绑定](2026-12-13-C024-bot-memory-store-core.md)（metadata 绑定指针 + 全量合并写 + 互斥/OCC/只读核对不重放）；[C025 上下文水位与无感轮换](2026-12-14-C025-context-dream-session-rotation-core.md)（轮换替换路径随本片注入当前绑定）。
- 下游：C181–C185 五端 Vault UI（#92–#96）消费本片发现/绑定/核对能力；#92/#95 前置 #91 已合入并由自动化解锁，#93/#94/#96 仍待其余前置。
- 并行边界候选：A004 业务密钥存储与撤销边界取证、C009 单连接器授权取证（秘密正文边界，与本片只读元数据 + ID 绑定不冲突）。