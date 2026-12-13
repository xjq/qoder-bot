# C025 静默上下文水位监测、QCA Dream 记忆整理与无感会话轮换共享核心

日期：2026-12-13
编号：C025
类别：core
目标端：共享纯核心（server 根；服务器版 BFF / 桌面 IPC / 移动 App 内业务层无感切会话适配，不新增上下文 UI）
状态：已发布 Issue（#67，Backlog，待架构设计）
Issue：[#67](https://github.com/xjq/qoder-bot/issues/67)
类型：新增
基线：84bb92c5fd2107d63dca5dec86f73c05605d9d31

## 单一目标

在共享纯核心实现「后台静默监测当前 Session 上下文水位 → 逼近上限时异步触发 QCA 原生 `Dream`（`POST /api/v1/cloud/dreams`）将对话信息整理到 `Memory Store` → 完成后无感归档旧 Session 并切换至挂载新 `Memory Store` 的新 Session」的完整闭环；全程不在任何端展示上下文进度条，结合 [C019 合并时间线](../../features/2026-12-08-C019-oldest-session-merged-timeline.md)保持用户聊天历史连续无断片。

## 本次范围与不做

- **本次包含**：
  - **静默上下文水位监测**：
    - 在 [server/stream.mjs](../../../server/stream.mjs)（及必要时的历史事件扫描）解析上游 `span.model_request_end` 事件中的 `usage` 字段，提取最近一次模型请求的输入 token 占用，与当前 Bot 的 `model.context_window`（默认 `1,000,000`）计算水位比例；
    - 仅在业务层内部维护水位状态，**不向 UI 暴露上下文进度条或 token 数值**；达到可配置内部阈值（架构设计定案默认值，如 75%–80%）时标记该 Session 需要执行 Dream 整理与轮换。
  - **异步 QCA Dream 记忆整理**：
    - 在 [server/qca-client.mjs](../../../server/qca-client.mjs) 接入 QCA Managed Mode Dreams API（`POST /api/v1/cloud/dreams`、`GET /api/v1/cloud/dreams/{id}`、可选 `cancel`/`archive`）；
    - 触达水位阈值后，在云端异步发起一次 Dream 任务：`inputs` 携带当前快满的 `session_id`（`type: 'sessions'`）及该 Bot 当前绑定的 `memory_store_id`（如有，`type: 'memory_store'`），并按需附带受控整理 `instructions`；
    - 同 Bot / 同 Session 严格防重（同一 Session 在途或已完成 Dream 时不重复发起），后台轮询任务状态直至终态（`completed` / `failed` / `canceled`）；不向用户当前聊天的 Session 发送任何隐藏提示词，不占用快满的上下文窗口，也不打断用户对话。
  - **Copy-on-Write 记忆指针更新与无感会话轮换**：
    - Dream 成功后读取其 copy-on-write 产出的新 `memory_store_id`，调用 [C024](../../features/2026-12-13-C024-bot-memory-store-core.md) 提供的受控指针切换能力更新 Bot 的 Agent `metadata`（可选归档旧 `Memory Store`）；
    - 在当前 Session 处于 `idle` 且无在途发送/取消/归档锁时，执行会话轮换：调用 QCA Session 归档/终止接口使旧 Session 退出 `findFresh` 可用集合，自动创建挂载新 `memory_store_id` 的新 Session（不发送重复自动欢迎引导，避免打断既有对话），并通过规范化流/状态事件通知客户端无感切至新 Session；
    - 结合 [C019 合并时间线](../../features/2026-12-08-C019-oldest-session-merged-timeline.md)，旧 Session 已缓存历史继续保留在同一聊天时间线中，用户后续消息无缝发往新 Session。
  - **传输适配（无感切会话）**：服务器版 BFF（同步 [docs/api-contract.md](../../api-contract.md)）、桌面受限 IPC 与移动 App 内业务层接入“会话已轮换”信号并自动重连新 Session 的流，三端各自独立 fixture，零新增用户可见上下文 UI。
- **本次不做**：
  - 不在任何端展示上下文占用进度条、token 计数器、Dream 任务管理面板或手动“整理记忆 / 新建会话”按钮。
  - 不做记忆条目查看、更正或忘记 UI（归 [C004](2026-12-05-C004-memory-source.md)、[C111](2026-12-05-C111-memory-inspection-web.md)–C115、[C015](2026-12-05-C015-memory-correction-capability.md)、[C017](2026-12-05-C017-memory-forget-capability.md)）。
  - 不在 Dream 失败或超时时阻断用户正常聊天、不强行丢弃或归档当前 Session，也不做无限重试风暴。
  - 不修改[默认模型与上下文](../../features/2026-11-29-default-model.md)的 1M 窗口配置，不切换 Forward identity。

## 现状交叉核验

- **上下文窗口与水位现状**：
  - [server/bot-defaults.mjs](../../../server/bot-defaults.mjs#L1) 默认模型为 `{ id: 'auto', context_window: 1000000 }`。
  - [server/stream.mjs](../../../server/stream.mjs#L89-L120) 仅解析 `agent.message`/`user.message` 与四种 `session.status_*`，`span.model_request_end` 等事件当前均折叠为普通 `{ type: 'cursor' }` 帧，无任何 token 水位感知。
  - [server/stream.mjs](../../../server/stream.mjs#L7-L13) 存在本地无游标全量补齐保护上限（`4096` 条 / `1 MiB`），超长单 Session 若长期不轮换也会触达本地 `SYNC_FAILED` 边界。
- **会话复用与合并时间线现状**：
  - [server/session-service.mjs](../../../server/session-service.mjs#L120-L152) 与 [会话规则](../../features/2026-11-29-session-lifecycle.md#L12) 规定复用**最老可用 Session**（未归档且状态为 `idle` / `running` / `rescheduling`）；轮换时必须将旧 Session 置为归档或不可用，否则刷新后会重新连回快满的旧 Session。
  - [C019 归档记录](../../features/2026-12-08-C019-oldest-session-merged-timeline.md#L10-L22) 已实现全 Session 合并时间线（已缓存旧 Session 即使归档仍以只读快照留在时间线），为无感切 Session 奠定展示基础；同时标注“Session 归档 API 未取证”，需在本片设计/实施前核实。
- **云客户端现状**：[server/qca-client.mjs](../../../server/qca-client.mjs#L120-L178) 尚未接入 `/dreams*` 与 Session 归档/终止端点。
- **公开上游依据**：QCA Managed Mode 文档提供 `POST /api/v1/cloud/dreams`（异步 copy-on-write 记忆整理，`inputs` 支持 `memory_store` 与最多 100 个 `sessions`，可选 `instructions`/`model`）、`GET /api/v1/cloud/dreams/{id}` 及 `cancel`/`archive`；流事件在每次模型请求结束推送 `span.model_request_end`（含 `usage`）。上述精确字段均尚未在本仓库做真实云探针取证。

## 前置依赖与冲突

- **强依赖 [C024](../../features/2026-12-13-C024-bot-memory-store-core.md)（Issue [#66](https://github.com/xjq/qoder-bot/issues/66)，已交付合入 master：PR #70，merge `80e3c5a`，2026-12-13）**：依赖 Bot 专属 `Memory Store` 绑定指针、指针切换（`switchBinding`）与 Session 创建自动挂载能力，均已就绪；C024 归档记录中的 O1 观察项（核对列表读失败叠加半成功残留可能产生孤儿 Store）可在本片一并裁定孤儿回收。
- **上游精确字段取证（架构设计阶段须明确或设门禁）**：
  1. `span.model_request_end.usage` 的精确 token 字段名及计算口径（是否区分 `input_tokens`、`cache_read_input_tokens`、`cache_creation_input_tokens`）。
  2. `POST /api/v1/cloud/dreams` 中 `inputs` 传入 `sessions` 的精确字段名，以及 `GET /api/v1/cloud/dreams/{id}` 完成态返回新 `memory_store_id` 的精确路径。
  3. QCA Managed Mode 归档/终止 Session 的确切端点与状态变化（归档后是否从 `listSessions(include_archived=false)` 消失、历史缓存是否按 C019 边界保留）。
- **与现行规则的协同点**：
  - 轮换新建的 Session **不得**写入 `qoderbot_welcome_v1: pending`（不重复发欢迎语），需在[会话规则](../../features/2026-11-29-session-lifecycle.md)中明确“轮换会话免欢迎”的例外口径。
  - 轮换期间用户正在发送消息或 Session 处于 `running`/取消确认期时，严禁强行打断或切换，必须延后至下一个安全 `idle` 窗口执行。
  - Dream 在途或轮换结果未知时遵循[异常隔离](../../features/2026-11-29-error-isolation.md)：不得自动无限重试，也不得在旧 Session 已被归档而新 Session 未知时丢失恢复路径。

## 独立验证

- **水位监测与触发（合成上游）**：SSE 依次注入低于阈值与达到阈值的 `span.model_request_end.usage`；低于阈值零 Dream 调用；达到阈值仅发起一次 `POST /dreams`（校验 `inputs` 含当前 `session_id` 与既有 `memory_store_id`），且前端不渲染任何上下文数值或进度条。
- **Dream 完成与无感轮换（黄金路径）**：模拟 `GET /dreams/{id}` 从进行中转为完成并返回 `memstore_new`；预期自动更新 Bot Agent `metadata` 指针为 `memstore_new`、在 `idle` 时归档旧 Session、新建挂载 `memstore_new` 且无自动欢迎的新 Session；客户端自动切流至新 Session，聊天时间线连续保留旧 Session 历史，随后发送的新消息落入新 Session，刷新后仍连新 Session。
- **存量无 Store 老 Session 兼容**：Bot 初始无 `memory_store_id` 时触发 Dream，`inputs` 仅传当前 `session_id`，完成后写入首个 `memstore_new` 并轮换到挂载该 Store 的新 Session。
- **并发、忙碌延后与失败降级**：
  - Dream 完成时若用户正在发消息（Session `running`），轮换延后至回复结束回归 `idle` 后执行，不打断当前轮；
  - 同一 Session 重复收到高水位事件不并发发起第二个 Dream；
  - Dream 返回失败/超时/429/5xx 时仅记录脱敏告警并按退避冷却，不归档旧 Session、不阻断当前对话。
- **身份与归档隔离**：Dream 在途期间切换 PAT、发生 `CONFIG_CHANGED` 或归档 Bot，立即中止轮询与后续指针更新/会话轮换，迟到回调不得污染新配置或已归档 Bot。
- **跨端适配与回归**：在 `server`、`web`、`desktop`、`mobile` 分别用独立 fixture 验证“会话轮换后无感重连 + 合并时间线连续”，运行 [AGENTS 验证命令](../../../AGENTS.md#L156-L161)。
- **验证边界**：合成上游通过不代表真实云端 `span.model_request_end`、`Dream` 整理效果、Session 归档或云费用已实测；真实云联调另需授权。

## 完成判定

共享纯核心完成静默上下文水位监测、QCA `Dream` 异步触发与轮询、copy-on-write 记忆指针切换、`idle` 安全无感会话轮换与异常隔离，且 BFF/Web/桌面/移动的无感切换适配与独立 fixture 回归全部通过、零新增上下文 UI，即判定本片完成。
真实云端 `Dream` 质量评估、记忆查看/编辑 UI（C111–C115/C015/C017）及真实云费用实测不在本片完成条件内。
