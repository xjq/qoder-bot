# C002 / Issue #148 单聊 Bot 跨 Session 单向发消息

日期：2026-12-30（取证 2026-12-05 立项、2026-12-30 实测与交付）
编号：C002 / Issue #148
类别：core
范围：共享纯核心（`server/` 根）+ 服务器版 BFF 契约 v22 + Web 前端
基线：`df6285d81aa1c8d247d3d32308f0ded1f0eb6cdd`（`origin/master`）
合入：PR #151，merge `986f0c82455f9fffeb1075da09608b3f563c5c1c`（2026-12-30，变基合入）

## 1. 目标与结果

当前账号（同一 PAT）下的普通单聊 Bot A，在交互对话中向另一个已有普通单聊 Bot B 的独立 Session 发送一条纯文本消息。B 在自己的 Session 里独立回复，保留各自的长期记忆、上下文与对话流；A 的对话里得到一句确认回复。

本片交付了 Web 端到端闭环：共享核心、BFF 契约增量、Web 界面与自动化回归。桌面与移动端只做了兼容（接收新字段、新帧不中断既有流程），不提供新界面。

## 2. 与群聊的区别

群聊（C001 / C022 / C023 / C161–C165）是一个独立的 Coordinator Agent 在同一个群聊 Session 内经 `send_to_agent` 开子线程，成员的单聊 Session 与之隔离。本功能是跨两个独立 Session 的投递：消息进入 B 自己的 Session，B 以自己的身份和记忆回答。两者互不替代，一期也禁止把消息投递给群聊 Bot。

## 3. 已拍板的产品规则

- **互通范围**：当前 PAT 下所有未归档的普通单聊 Bot（`kind === 'chat'`）默认互通，没有逐 Bot 白名单。不能发给自己；不能发给群聊 Bot。接收方零改造：任何存量单聊 Bot 都可以直接作为接收方。
- **静默投递**：不弹审批窗，直接投递并在界面呈现状态。
- **单向异步**：消息进入 B 的 Session 并拿到云端消息 ID 即算完成，立即回告 A。不等待 B 的回复，不把 B 的回复带回 A，禁止二级转发或自动回信（`MAX_HOPS = 1`）。
- **原对话必须有回复**：投递完成后 A 在原对话生成一句简短确认（如「已发送「…」给 XX」），落云端历史，刷新不丢。
- **已知边界**：依赖客户端保持 A 的在线事件流来响应工具调用，因此只覆盖交互对话，不覆盖无人值守的定时任务。B 忙碌时直接拒收，不排队。一期只投递纯文本，不转发聊天历史、图片、附件、Vault 凭据或 PAT。

## 4. 能力取证（2026-12-30）

### 4.1 官方文档核验

1. Managed Mode 没有原生的跨 Session 通讯接口：A2A 协议接入只针对 Forward Mode；Multiagent 编排限于单 Session 内的子线程委派；Cross-Session Messaging 只是 Qoder CLI 的本地能力。
2. `user.message` 不支持事件级 `metadata`，但支持同一批次内的原子双事件 `[user.message, system.message]`；`system.message` 是公开事件类型，会出现在事件列表与事件流中。
3. 两处文档冲突由实测裁定：「更新 Session」文档写明 `POST /sessions/{id}` 可直接提交 `agent.tools` 且不需要 Beta 头，而 Agent Tools FAQ 仍写不支持；Webhook 文档称 `requires_action` 期间 `GET /sessions/{id}` 可能仍为 `running`。

### 4.2 真实云探针

环境：2026-12-30 UTC，模型 `Qwen4-Max`（`mode-6b51c5e2eee3482b95357e47b3509642`，上下文 1000000），环境 `qoder-bot-env`（`env_00wu6nwl70zr53yt2jnr`），测试 PAT 的 sha256 前 12 位指纹 `ca6ecf16fa85`（PAT 原文不落盘、不入日志）。临时资源为 Agent A `agent_0101fqse71erk51m1hsl`（`qoderbot_c002probe_a`）、Agent B `agent_0101fqt7tbpq8tkh8gr1`、Session A `sess_0101fqtq7241snejqs3v`、Session B `sess_0101fqub2qcjkzf1y8vp`。

| 探针 | 结果 | 工程结论 |
|---|---|---|
| P1a `user.message` 附 `metadata` | 400 `invalid_request_error`："Field 'events[0].metadata' is not allowed for this event type." | 排除 `user.message.metadata` 方案 |
| P1b 原子双事件 `[user.message, system.message]` | 200，返回两条事件；事件流与事件列表紧邻原样回显 `system.message`。B 的回复表明模型没有把紧随其后的 `system.message` 当作发送者线索 | `system.message` 作为不可伪造的云端存证，用于界面归属、未知结果核对与跳数判定；同时在 `user.message` 首行加来源前缀让模型知道发送者 |
| P2 既有会话热更新 `agent.tools` | 对不含 Custom Tool 的既有会话，不带任何 `x-qoder-beta` 头提交 `{agent:{tools:[…]}}` 返回 200，`agent.version` 不变，下一轮即可调用新工具 | 存量会话可以直接启用，不需要重建 |
| P3 端到端投递 | A 依次调用 `list_peer_bots`、`send_bot_message`，消息进入 B 的 Session；A 在原对话回复「已发送「今晚8点同步进度」给 c002probe_b。」，B 在自己的会话回复 | 主路径一次跑通 |
| P3/P4b `requires_action` 状态机 | 每次 `agent.custom_tool_use` 之后云端发出 `session.status_idle`（`stop_reason.type: "requires_action"`），此时 `GET /sessions/{id}` 返回 `idle`（与 Webhook 文档相反） | 事件流必须过滤这类空闲帧，否则界面会在工具执行中途闪回空闲 |
| P4a 目标运行中投递 | B 运行中时返回 409："Session is currently processing a turn. Cancel the current turn or wait for completion." | 沿用 `SESSION_BUSY` 拒收，不排队 |
| P4b 工具挂起期间取消 | 未提交工具结果时取消返回 202 并回到 `idle`，随后新消息返回 200 且模型正常回复 | 挂起期间取消或中断可以安全恢复 |
| P5 清理 | 两个 Session 与两个 Agent 全部归档并回读确认 `archived_at` 非空（2026-12-30T14:38:07Z–14:38:10Z） | 测试账号零残留 |

## 5. 实现

### 5.1 工具与来源标记

- [bot-format.mjs](../../server/bot-format.mjs) 定义 `list_peer_bots` 与 `send_bot_message`；新建单聊 Bot 的 Agent tools 内置这两个工具，群聊 Agent 不注入。`missingRelayTools` / `mergeRelayTools` 在保留既有工具与顺序的前提下补齐。
- 投递时一次提交两条事件：`user.message` 正文为 `[来自 Bot「<发送方名字>」的消息]\n<正文>`；紧随的 `system.message` 为 `[QODERBOT_RELAY_META] {"v":1,"fromBotId","fromBotName","opId","hop"}`。
- [sync-service.mjs](../../server/sync-service.mjs) 的 `normalizeEventMessages` 按时间顺序配对：只有当一条 `user.message` 的下一条事件是合法的 relay 记录时，才剥离正文首行前缀并给出 `sender`；其余情况 `sender` 为 null、正文原样保留。人类手打相同前缀无法伪造来源。`system.message` 不投影为消息。

### 5.2 共享核心

- [bot-relay-service.mjs](../../server/bot-relay-service.mjs)：`listPeerBots`、`sendBotMessage`、`checkRelayDelivery`。硬性常量 `MAX_HOPS = 1`、`MAX_RELAYS_PER_TURN = 3`、`MAX_MESSAGE_CHARS = 8000`。
- 护栏：禁止自发；目标须经精确读取确认是未归档的普通单聊 Bot；单轮配额；跳数上限（当前轮的入站消息来自另一 Bot 时拒绝）；同一工具事件只投递一次（按 PAT 缓存、revision、源 Bot、事件 ID 登记）；写入结果未知时只做一次只读核对，不自动重发；回告源 Bot 失败而目标已接收时保留消息 ID 并降级为待确认，不重发给目标。
- [session-service.mjs](../../server/session-service.mjs)：`prepareRelaySession` 选择目标最老的可用 Session，要求其空闲、未归档、没有本地发送或取消锁、欢迎已完成，否则以 `SESSION_BUSY` 拒收；没有可用 Session 时静默创建不带欢迎语的新 Session，照常挂载 Memory Store 与 Vault 绑定。`withSessionSendLock` 复用发送锁，使投递与人类消息不在目标 Session 上交错。
- [bot-service.mjs](../../server/bot-service.mjs) 的 `ensureBotRelayTools` 在既有元数据互斥与 OCC 版本下为云 Agent 补齐工具。触发点只有两个：向单聊 Bot 发送消息，以及显式新建会话。配置、启动恢复与元数据同步保持只读。补齐失败不阻断聊天。
- [stream.mjs](../../server/stream.mjs) 接管两个工具的调用，过滤 `requires_action` 空闲帧，并在实时流中把带前缀的 `user.message` 暂存至多 100ms 以等待其配对记录；没有记录时原样放出。
- 缓存投影新增可空 `sender`，归档过滤对其豁免：发送方归档后，接收方的历史仍然可见并标注已归档。

### 5.3 BFF 契约 v22

见[接口契约](../api-contract.md)：`Message.sender`、SSE 帧 `bot_message.result`、`POST /api/bots/:botId/relay/check`、错误码 `RELAY_TURN_LIMIT` 与 `RELAY_HOP_LIMIT`。

### 5.4 Web 界面

- 发送方对话：Bot 的确认回复是普通助手气泡并永久保留；实时收到结果时，在用户指令与确认回复之间显示一条紧凑状态条——成功显示「已发送给 <目标> · 「摘要」」与「查看对话」，失败显示原因，待确认提供「核对结果」只读按钮。
- 侧栏：目标 Bot 行显示主题色未读圆点，打开该 Bot 后清除；只保存在本地内存，不新增常驻连接。
- 接收方对话：来自另一 Bot 的消息渲染为带「来自 <名字>」标头的独立气泡，已归档的发送方显示「已归档」徽标。人类消息的排版与结构不变。

### 5.5 跨端兼容

桌面端打包并加载新核心模块，受限 IPC 校验并透传 `sender` 与 `bot_message.result` 帧，使投递不会中断桌面事件流；不提供「核对结果」按钮。移动端补充类型并豁免 `sender` 的归档过滤。两端均无新界面。

## 6. 验证

| 项目 | 结果 |
|---|---|
| `npm --prefix server test` | 693 条全部通过（2026-12-30，本机 Node 24）。[bot-relay.test.mjs](../../server/test/bot-relay.test.mjs) 覆盖：工具定义与合并、relay 记录严格解析、相邻配对与防伪造、`list_peer_bots` 全分页与最小投影、输入校验与各项护栏、单轮配额、跳数限制（含未观测到入站消息时的只读判定）、未知结果只读核对且不重放、同一事件只投递一次、跨 PAT 缓存与 revision 隔离、目标忙碌、原子双事件投递与目标事件流呈现、`requires_action` 空闲帧过滤、手打前缀与 100ms 暂存释放、回告失败不重发、静默创建 Session、工具挂起期间取消后恢复、存量会话与 Agent 无 Beta 头热更新、升级失败不阻断且只读路径不升级。[cache-store.test.mjs](../../server/test/cache-store.test.mjs) 覆盖 `sender` 投影与归档豁免 |
| `npm --prefix web test -- --run` | 853 条全部通过。[bot-relay.test.jsx](../../web/src/test/bot-relay.test.jsx) 覆盖契约 v22 帧校验、会话状态、发送方状态条、接收方来源标头与归档徽标、真实组件配合模拟服务的成功、忙碌与待确认闭环 |
| `npm --prefix web run build` | 通过 |
| `npm --prefix desktop test`、`npm --prefix desktop run build` | 287 条通过，构建通过 |
| `npm --prefix mobile test -- --runInBand`、`npm --prefix mobile run typecheck` | 764 条通过，类型检查通过 |
| 真实浏览器（模拟服务） | Chromium 1280×800，`dev:mock` 的 `bot-relay`、`bot-relay-busy`、`bot-relay-unknown` 三个场景：发送后状态条、确认回复与侧栏未读圆点出现；点击「查看对话」进入目标 Bot，看到来源标头消息、对方独立回复，未读圆点清除；忙碌时显示未发送且对方无消息；待确认经只读核对变为已发送。页面无脚本错误 |
| 真实云浏览器端到端 | **未执行**：本片开发环境没有可用的真实 PAT。真实云上的投递链路依据第 4 节的探针证据与模拟上游回归，尚未用本实现做浏览器端到端验证 |
| 刷新后保留 | 由服务端回归证明（投递消息写入云端历史与本地缓存，刷新后经历史接口重新读取）；模拟服务的数据只存在于页面内存，无法在浏览器里演示刷新 |

## 7. 后续

桌面（Windows、macOS）与移动端（Android、iOS）的投递状态条、来源标头与一键跳转界面，待本片合入 `master` 后另开独立 Issue。
