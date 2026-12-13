# C001 QCA Multiagent 委派与群聊事件流能力取证

日期：2026-12-13（修订自 2026-12-05 初始候选）
编号：C001
类别：core
目标端：共享纯核心（server 根；五端消费）
状态：已发布 Issue（#58，Backlog，待架构设计）
Issue：[#58](https://github.com/xjq/qoder-bot/issues/58)
类型：能力取证
基线：84bb92c5fd2107d63dca5dec86f73c05605d9d31

## 单一目标

基于已确认的群聊产品定位（**单用户 + 多 Bot 群聊，群聊本身为一个配置 QCA 原生 `multiagent` 委派能力的独立 Coordinator Bot，支持 `@成员` 触发、Bot 自动选择是否回答与 Bot 之间互相 `@`**），核实 QCA Managed Mode `multiagent` 编排与 Session Threads 的真实云行为及契约细节，输出可复核的能力证据与边界结论，为 [C022](2026-12-13-C022-group-chat-bot-core.md) 与 [C023](2026-12-13-C023-group-chat-stream-core.md) 提供上游依据。

## 本次范围与不做

- **本次包含**：
  - 核查创建/更新带 `multiagent: { type: "coordinator", agents: [...] }` 的 Managed Agent 所需字段、校验规则、OCC `version` 更新行为及是否需要特定 `x-qoder-beta` 请求头。
  - 核查群聊 Session 发生委派时的事件模型：子 Agent（Child Agent / `sthr_*` Thread）的回复、工具活动与最终消息是直接出现在主 Session SSE/Events（带 `session_thread_id`）还是需通过 `GET /api/v1/cloud/sessions/{session_id}/threads`、`GET .../threads/{thread_id}/events` 或 `threads/{thread_id}/stream` 获取。
  - 核查成员变更边界：更新群聊 Agent 的 `multiagent.agents`（增删成员）后，既有群聊 Session 是沿用创建时快照，还是支持刷新生效；以及当某个成员 Bot 被归档后，群聊读取与委派时的实际错误/降级表现。
  - 核查 Coordinator 编排下“单 `@` 点名、自动择员、Bot 之间互相 `@` 接力及打断 `cancelSession`”的真实行为与可观测延迟/轮次特性。
  - 在 `docs/features/` 沉淀一份带日期的能力取证记录（参考 [Managed Deployment 能力证据](../../features/2026-12-05-managed-deployment-capability.md) 格式），并在 [docs/qca-ref.md](../../qca-ref.md) 补齐官方参考入口。
- **本次不做**：
  - 不实现群聊业务代码、不修改 `server/` 运行时逻辑、不升级 [docs/api-contract.md](../../api-contract.md)、不新增五端 UI 或本地群权威库。
  - 不把侧栏[Bot 分组](../../features/2026-11-29-bot-groups.md)解释为群聊实体；不扩展多人类用户账号；不替代 [C002 已有 Bot 跨独立 Session 通讯取证](2026-12-05-C002-bot-relay-capability.md)。

## 现状交叉核验

- **架构与产品定位**：[项目开发指引](../../../AGENTS.md#L5-L13)要求单用户、云端权威、独立客户端直连 QCA；将群聊建模为配置原生 `multiagent` 的独立 Managed Agent 符合现行单用户与云权威边界。
- **代码现状（均无 `multiagent` 与 `threads` 适配）**：
  - [server/bot-format.mjs](../../../server/bot-format.mjs#L96-L140) 仅构造普通单聊 Agent（已默认包含 `agent_toolset_20260401`），未声明或归一化 `multiagent` 字段。
  - [server/qca-client.mjs](../../../server/qca-client.mjs#L120-L178) 与 [server/stream.mjs](../../../server/stream.mjs#L1-L60) 未接入 `/sessions/{id}/threads*` 接口，也未解析 `session_thread_id`。
  - [server/runtime.mjs](../../../server/runtime.mjs#L178-L234) 操作白名单无群聊创建、成员更新或子线程查询入口。
- **公开上游依据**：QCA 公开文档已说明 Agent 支持 `multiagent`（`type: "coordinator"` + `agents` 列表，委派普通子 Agent 需携带 `agent_toolset_20260401`），以及 Session Threads（`sthr_*`、`session_thread_id`、`GET /sessions/{id}/threads`、`GET .../threads/{thread_id}/events`、`Stream thread events`）。上述细节尚未在仓库执行真实云探针取证。

## 前置依赖与冲突

- **真实云资源与费用授权**：执行真实云探针（创建临时测试 Agent/Session 并随后归档清理）须另获用户对 PAT、云资源与费用的明确授权；未获授权前仅可整理公开文档核对与合成夹具，不得静默访问真实云。
- **下游依赖**：本片结论直接决定 [C022 群聊 Bot 与成员核心](2026-12-13-C022-group-chat-bot-core.md) 与 [C023 群聊多成员对话流核心](2026-12-13-C023-group-chat-stream-core.md) 的上游请求头、事件解析与成员热更新策略；证据不足的项必须明确记为限制或阻塞，禁止臆测。
- **与旧候选关系**：本修订版取代 2026-12-05 初始占位版 C001，下游由 [C022](2026-12-13-C022-group-chat-bot-core.md)、[C023](2026-12-13-C023-group-chat-stream-core.md) 与 [C161–C165](2026-12-13-C161-group-chat-web.md) 承接（原只读占位 `C101–C105` 已移除）。

## 独立验证

- **创建与更新取证**：使用获批测试 PAT 创建两个普通成员 Agent 与一个 `multiagent.type = "coordinator"` 群聊 Agent，记录实际请求体、响应体、是否要求 `x-qoder-beta` 及 OCC `version` 更新 `multiagent.agents` 的结果。
- **委派与事件流取证**：在群聊 Session 发送“指定 `@` 某成员”、“不 `@` 由 Coordinator 自动择员”、“引导成员互相 `@`”三类测试消息，记录主 Session SSE/List Events 与 `GET /sessions/{id}/threads` + `threads/{thread_id}/events` 的原始结构（脱敏后留档），确认 `session_thread_id` 与发言归属映射方式。
- **成员变更与取消取证**：在既有群聊 Session 存在时更新 `multiagent.agents` 增删成员，验证既有 Session 与新 Session 的生效差异；测试委派进行中调用 `POST /sessions/{id}/cancel` 是否一并停止子 Thread。
- **归档容错与清理**：归档其中一个成员 Agent 后观察群聊读取与发送行为；取证完成后归档清理全部临时测试资源，确保测试账号无残留。
- **验证边界**：若仅完成公开文档核对未获真云探针授权，必须如实标明“真实云未取证”，不得宣称本片已通过真云验收。本次仅产出候选规划文档，未执行任何云操作。

## 完成判定

产出可复核的 QCA Multiagent 委派与 Thread 事件流能力证据文档（明确 `multiagent` schema、beta 头要求、主/子线程事件归属、成员变更与取消行为、成员归档边界及已确认限制），并清理临时测试资源，即判定本取证切片完成。
不以实现群聊核心代码或五端 UI 作为本片完成条件。
