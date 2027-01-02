# Web 自建 MCP 市场：GitHub 只读服务（Issue #149）

本文记录 Issue #149 的交付范围、实现要点与验收状态。接口格式以 [接口契约 v23](../api-contract.md) 为准，共享核心定位见 [共享业务核心](../core.md)，前端定位见 [Web 前端](../web.md)。

## 1. 范围

Web 端提供由 QoderBot 维护的 **MCP 市场**，首期上架 **GitHub 官方远程服务**（完整读写端点 `https://api.githubcopilot.com/mcp/`，具体权限受用户所填 PAT 约束）。用户连接一次，按需给多个单聊 Bot 启用，在对话中读写仓库、搜索代码、处理 Issue 与 PR、汇总提交，并能逐 Bot 关闭或解除连接。

- **复用**：C028 的 Vault 发现与 `qoderbot_vault_ids_v1` 绑定编码、`bot-service` 的 per-Bot 元数据互斥与「未知结果只读核对」范式、`session-agent-patch-2026-07-21` 热更新通道、C025 的空闲轮换与 `session.rotated` 无感切换链路。
- **不在首期**：用户自定义 MCP、导入 JSON 或命令、逐工具权限、市场管理后台、搜索排行、阿里云服务，以及桌面端和移动端的市场界面（仅做打包白名单与 SSE 帧白名单的兼容同步）。

## 2. 实现要点

### 2.1 受信目录（`server/mcp-catalog.mjs`）

- 目录随产品内置并冻结，首期仅 `github` 一条：名称、提供方、读写模式（`readwrite`）、写入 Agent 的固定服务名 `qoderbot_github` 与端点地址 `https://api.githubcopilot.com/mcp/`、用途说明、访问范围和静态配置引导。
- 服务端只按**精确 ID** 解析条目；未知 ID 返回 `MCP_SERVICE_NOT_FOUND`。请求体采用字段白名单，任何 URL、自定义头、服务名或工具列表都会被拒绝；`connect` 接受只写 `token` 时仅实时转发写入 QCA Vault（`static_bearer`），绝不落盘、缓存或回传。
- 合并写入为全量合并：保留其他 MCP 服务、内置工具集、自定义工具、其他工具集、其他 Vault 绑定与全部无关 metadata 键，只增删本服务的 `mcp_servers` 项、`mcp_toolset` 项与对应 Vault 绑定。

### 2.2 编排（`server/mcp-service.mjs`）

- **PAT 直连与自动建 Vault**：用户在管理页直接输入 GitHub Personal Access Token（PAT）并点击「连接 GitHub」，调用 `POST /api/mcp/services/:serviceId/connect`（`{ token }`）。后端自动复用或调用 QCA `POST /vaults` 创建专用 Vault（标记 `metadata.qoderbot_mcp_service_v1`），将 PAT 以 `static_bearer` 写入或原地更新该 Vault 凭据（无需跳转 OAuth 网页，也无需服务端配置 OAuth App 环境变量或用户手动建 Vault）。PAT 仅在内存中转发给 QCA，绝不落本地缓存、日志或响应；若新建凭据校验失败（`MCP_AUTH_FAILED`），自动删除该无效凭据。
- **连接检查**：创建一个短生命周期的 inline Agent 探针会话，只读调用一次 `get_me`，在有界时间内等待配对的工具结果；成功后仅在内存提取公开的 `login`，随后归档探针会话。连接本身**不启用任何 Bot**。
- **本地记录**：每个 PAT 独立缓存中保存一条不含令牌的连接记录（状态、Vault 引用、公开身份、待确认项）。写入前经白名单投影，出现任何未知字段或凭据字段即拒绝落盘。
- **按 Bot 启停**：仅允许未归档的单聊 Bot；群聊一律拒绝。Agent 写入使用 OCC 版本，冲突时重读并重新合并一次，结果未知时只读核对、不重放写入。
- **既有会话**：开启时，已绑定该 Vault 的会话经热更新通道同步 `mcp_servers` 与 `tools`（不发送 `vault_ids`）；未绑定的会话在确认空闲后安全轮换为携带新绑定的新会话。关闭时先热清空并回读确认，再对仍持有该 Vault 的会话登记空闲轮换。
- **固定版本对象**：停用或断开前扫描引用了受影响 Bot 旧版本的群聊成员与定时任务、已打开的群会话（含成员线程中的 MCP 调用）和运行中的任务；提供「同步更新」并逐一回读确认。
- **断开账号**：先停用全部受影响 Bot，再按用户选择同步固定版本对象；只有 Bot、活动会话与固定版本对象全部回读确认后才返回 `disconnected`，否则返回 `pending_confirmation` 及逐项清单。

### 2.3 事件脱敏（`server/mcp-events.mjs`）

上游 `agent.mcp_tool_use` / `agent.mcp_tool_result` 被归一化为 `mcp.tool_use` / `mcp.tool_result` 帧：工具入参、结果载荷和错误原文在服务端即被丢弃，失败只输出固定三类之一（令牌失效、仓库无权访问、服务暂不可用）。实时流与历史回放共用同一条规则（`projectMcpCall`）：只有服务名属于内置目录的调用才会形成帧，结果帧只在其对应调用已出现在同一连接或同一历史页时才下发。缺少关联 ID、关联 ID 无法对应已知调用（包括上游关联字段名与预期不符的情况）以及目录外服务的结果都不形成 MCP 帧，只推进游标，因此客户端不会收到没有调用 ID 的帧，也不会因校验失败而反复重放。历史接口附带按调用配对的 `mcpActivities`，每条锚定到所属消息轮次。

### 2.4 Web 前端

- 侧栏保留原「新建 Bot」「新建群聊」两个独立按钮不折叠；浏览器服务器版在底栏设置按钮旁提供独立的「MCP 市场」图标按钮（设置菜单不增加入口，桌面壳不渲染市场按钮）。
- 市场弹窗包含首页（简洁 GitHub 卡片，仅展示名称、简短一句话说明、连接状态与操作按钮，不展示额外审核说明脚注）、连接与管理、断开确认三个视图。
- 单聊 Bot 属性面板在「定时任务」之后提供唯一的 GitHub 开关，与市场页共用 `useMcpMarketplace` 状态；未连接时引导连接，检查通过后仅为发起操作的 Bot 开启。
- 聊天区在所属消息轮次内显示轻量状态条；失败后不阻塞继续对话。

### 2.5 结果未知时的只读核对

开关写入结果未知（`UPDATE_OUTCOME_UNKNOWN` 或传输故障）时，市场页与属性面板都把该 Bot 的开关锁定并只提供「核对状态」。核对只调用只读接口 `POST /api/bots/:botId/mcp/:serviceId/check`，不重放写请求。核对的结果分三种：

- Agent 与全部活动会话都符合目标：显示已开启或已关闭。
- Agent 符合目标但有活动会话未同步：不显示为已完成。服务端只读地把该 Bot 保持或登记在待确认名单（本地连接记录，零云写），界面显示「停用待确认」、说明旧会话仍可能使用 GitHub 查询，并提供「重试同步」。
- 会话需要切换但并没有轮换任务在等待：状态为 `rotation_required`，界面提示当前会话未生效并提供「重试同步」，不会显示「将在空闲后自动切换」。

「重试同步」是用户的一次显式操作：Agent 已符合目标时不再写入 Agent，只同步会话（热更新或登记空闲轮换）。核对请求本身失败时保持「待核对」，仍只提供重试核对。

### 2.6 连接成功后的管理视图

已连接时管理页只显示只读检查得到的身份、凭据来源和「重新检查连接」，不再显示 Vault 选择或配置引导；这两者只出现在未连接状态。

### 2.7 「停用待确认」的归属

属性面板的「停用待确认」只反映当前 Bot 自己的状态（当前 Bot 的会话未能确认，或当前 Bot 的停用仍在待确认名单中），不使用账号级的待确认名单；其他 Bot 面板不受影响。

## 3. 验收状态

| 验收项 | 状态 | 证据 |
|---|---|---|
| 侧栏「＋」菜单打开市场，连接、选择 Bot、关闭、断开；状态在市场页与属性面板之间一致；切换账号后隔离 | 自动化通过 | `web/src/test/mcp-marketplace.test.jsx`、`server/test/mcp-marketplace.test.mjs`（按 PAT 缓存隔离、显式断开后不自动重连） |
| 服务端拒绝自定义配置；目录、元数据、缓存、聊天事件中零令牌与原始载荷 | 自动化通过 | 同上：未知 ID、URL、头、令牌、工具列表均被拒绝；响应、上游调用记录与磁盘文件经哨兵字符串检查 |
| 用专用授权读取有权访问的私有仓库并核对 PR 编号与链接 | **未执行** | 见第 4 节 |
| Bot 独立启停：A 开 B 关时仅 A 可查询；都开启后关闭 A，B 不受影响 | 自动化通过（合成上游） | `server/test/mcp-marketplace.test.mjs`「enable/disable」用例 |
| 旧会话、新会话、空闲轮换、群聊成员与固定版本任务的停用、同步与「停用待确认」 | 自动化通过（合成上游） | 同上「existing sessions」「running sessions」「hot patch refused」「disconnect」用例 |
| 结果未知时只读核对不重放写入；「停用待确认」按 Bot 归属 | 自动化通过 | `web/src/test/mcp-marketplace.test.jsx`：核对只请求 `/check`，未受影响的 Bot 面板不显示待确认 |
| 已连接后不显示配置引导；核对发现会话未同步时保留「停用待确认」并提供重试同步 | 自动化通过 | `web/src/test/mcp-marketplace.test.jsx`（已连接视图、核对发现未同步、重试同步）；`server/test/mcp-marketplace.test.mjs` 两条「unknown outcome」用例 |
| 无法配对的 MCP 结果（缺少关联 ID、字段名不符、目录外服务）不形成帧，聊天流不中断 | 自动化通过（合成上游） | `server/test/mcp-marketplace.test.mjs`「stream: orphan or unlinked MCP results」、`web/src/test/mcp-chat-activity.test.jsx` |
| 认证失败、并发更新、SSE 重连与历史回放均有明确状态且不重复 | 自动化通过（合成上游） | 同上「connect」「concurrent Agent update」「stream and history」用例；`web/src/test/mcp-chat-activity.test.jsx` |

真实浏览器检查（模拟服务）：使用 Playwright 驱动的无头 Chromium 打开 `npm --prefix web run dev:mock`，依次完成「连接 PAT → 侧栏「＋」菜单（三项并列）→ 打开市场 → 连接并检查（显示 `@octocat`，已连接 · 0 个 Bot 使用，两个开关均未开启）→ 仅开启一个 Bot → 断开确认页显示受影响数量与三层说明 → 对话中出现「已通过 GitHub 只读查询」且状态条位于提问与回答之间 → 属性面板开关为开启并可在面板关闭 → 重新打开市场后状态一致 → 断开成功 → 市场回到未连接」。整个过程无页面脚本报错，页面文本中不含令牌或载荷哨兵字符串。该检查使用的是 MSW 模拟服务，**不是**真实云端或真实 GitHub MCP，不能替代第 4 节的验证。

四端自检：`npm --prefix server test`、`npm --prefix web test -- --run`、`npm --prefix web run build`、`npm --prefix desktop test`、`npm --prefix mobile test -- --runInBand`、`npm --prefix mobile run typecheck`。

## 4. 真实 GitHub MCP 验证记录

**截至本次交付，真实 GitHub MCP 端到端验证尚未执行。** 开发环境没有可用的专用 GitHub 只读令牌，QCA 测试账号下也没有指向 GitHub 只读端点的 Vault（独立测试的真实后端检查同样只到达配置引导），因此本文件不包含任何真实云端结果；上表「合成上游」仅说明代码在按 Issue 所记录字段名构造的上游模拟下的行为，不等同于真实云端验收。

待具备条件后按以下步骤执行并回填结果：

1. 在 QCA 控制台创建指向 `https://api.githubcopilot.com/mcp/readonly` 的专用 Vault，使用最小权限的只读令牌。
2. 浏览器打开 MCP 市场，执行「连接并检查」，记录返回的 GitHub 身份与 Vault 名称。
3. 为 Bot A 开启、Bot B 保持关闭，在 A 的对话中发送「汇总这个仓库最近 7 天合并的 PR，按功能分组并附上原始链接」，核对 PR 编号与链接；在 B 的对话中确认不可查询。
4. 读取一个有权访问的私有仓库，再读取一个范围外的私有仓库，确认后者被归为「无权访问该仓库」；确认没有写入类工具可用。
5. 关闭 A，确认 B（已开启）仍可查询。
6. 依次覆盖：开启前已存在的旧会话、运行中的会话（应显示「待当前会话空闲后自动切换」）、固定旧版成员的群聊与固定旧版的定时任务。
7. 断开账号并复核受影响清单，最后在 GitHub 撤销令牌。

### 4.1 依赖真实云端确认的上游行为

以下行为按 Issue 的实测记录或公开文档实现，本次未在真实云端复核；若与实际不符，需要相应调整：

| 行为 | 当前实现 | 不符时的表现 |
|---|---|---|
| 探针会话使用 inline Agent 定义（`POST /sessions` 的 `agent` 为对象） | 仅发送模型、系统提示、工具集与 MCP 服务 | 「连接并检查」返回 `MCP_CHECK_TIMEOUT`，不会误标为已连接 |
| 既有会话可经 `session-agent-patch` 热更新 `mcp_servers` 与 `tools` | 发送 `{agent:{mcp_servers,tools}}`，不带 `vault_ids` | 热更新失败后回读；开启时回退为空闲轮换，关闭时标记「停用待确认」 |
| 定时任务可通过更新 `agent.version` 跟随最新版本 | 写入最新版本并回读比对 | 该任务显示为未确认，断开保持「待确认」 |
| 群聊可通过成员 `version` 固定到最新版本 | 写入最新版本并回读比对 | 该群聊显示为未确认，断开保持「待确认」 |
| 成员线程事件与任务运行记录接口可用 | 用于核对群会话内的 MCP 调用与运行中任务 | 记为「无法确认」，断开保持「待确认」 |
| MCP 事件字段名（`mcp_tool_use_id`、`is_error`、`mcp_server_name`、`evaluated_permission`） | 按 Issue 记录的字段名解析 | 聊天中不显示状态条；不影响对话本身 |

## 5. 后续候选

搜索排行、阿里云 MCP 服务上架、桌面端与移动端市场界面，以及浏览器 OAuth 连接，均需先取证再另行立项。
