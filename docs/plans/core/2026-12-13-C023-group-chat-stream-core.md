# C023 群聊多成员对话流与发言归属投影共享核心

日期：2026-12-13
编号：C023
类别：core
目标端：共享纯核心（server 根；服务器版 BFF / 桌面 IPC / 移动 App 内业务层传输适配）
状态：已发布 Issue（#60，Backlog，待架构设计）
Issue：[#60](https://github.com/xjq/qoder-bot/issues/60)
类型：新增
基线：84bb92c5fd2107d63dca5dec86f73c05605d9d31

## 单一目标

在共享纯核心一次实现群聊 Session 的多成员对话编排适配：支持带 `@成员` 的消息发送、解析并归并 Coordinator 与各子 Agent Thread（`sthr_*` / `session_thread_id`）的实时 SSE 流与历史时间线、为每条群聊消息标注权威发言者归属（`botId`/`name`/`avatar` 或 Coordinator 身份），以及整轮打断取消（`cancelSession`），并向服务器版 BFF、桌面受限 IPC 与移动 App 内业务层提供统一传输适配。

## 本次范围与不做

- **本次包含**：
  - **群聊发送与 `@成员` 支撑**：复用 [server/session-service.mjs](../../../server/session-service.mjs) 既有发送锁、预占与守卫，支持向群聊 Session 发送包含 `@成员` 引用（含普通文本与结构化成员标识映射，最终格式在架构设计定案）的用户消息；保持“运行中禁发、先订阅再发送、失败不自动重发”的既有安全语义。
  - **多成员 SSE 流与子 Thread 归并**：按 [C001 能力取证](../../features/2026-12-13-qca-multiagent-group-capability.md) 确认的上游事件模型，扩展 [server/qca-client.mjs](../../../server/qca-client.mjs) 与 [server/stream.mjs](../../../server/stream.mjs)，识别 `session_thread_id` 与子 Thread 列表/事件（如 `GET /sessions/{id}/threads`、`threads/{thread_id}/events` / stream），将同一群聊轮次内不同成员（含单 `@` 点名、自动择员多成员并发/顺序发言、以及成员互相 `@` 接力）的增量与完整消息归一化输出，且每条消息附带可追溯的发言者归属元数据（不以正文字串猜身份）。
  - **历史恢复与时间线合并**：扩展 [server/timeline-service.mjs](../../../server/timeline-service.mjs) 与 [server/cache-shape.mjs](../../../server/cache-shape.mjs) / [server/cache-store.mjs](../../../server/cache-store.mjs)，保证群聊重启/重连/分页加载更早消息后仍能恢复完整的多成员消息顺序与发言者归属；严格保持完整事件 ID 去重与游标推进边界，不把 delta ID 当持久化游标。
  - **打断当前轮与异常隔离**：确认群聊中触发 `cancelSession` 的停止确认语义（复用 `ackEpoch` 与真实 `idle` 核对），覆盖子成员委派进行中打断、某成员委派失败或超轮次上限时的脱敏错误提示；全路径遵守 PAT/revision/generation 隔离。
  - **三端传输适配**：同步 [docs/api-contract.md](../../api-contract.md) 流帧与消息对象、桌面 [desktop/src/ipc.mjs](../../../desktop/src/ipc.mjs) 流帧白名单校验与移动 [mobile/src/business/types.ts](../../../mobile/src/business/types.ts) `Message`/`StreamFrame` 类型及三端各自独立 fixture。
- **本次不做**：
  - 不做群聊 Bot 的创建、列表投影与成员增删管理（归 [C022](../../features/2026-12-13-C022-group-chat-bot-core.md)）。
  - 不做五端界面、气泡样式与 `@` 自动补全弹窗（归 [C161](2026-12-13-C161-group-chat-web.md)–[C165](2026-12-13-C165-group-chat-ios.md)）。
  - 不自建客户端多 Session 拼接冒充群时间线；不绕过 QCA 原生 `multiagent` 委派机制；不破坏普通单聊 Bot 的现有 SSE/历史/合并时间线行为。

## 现状交叉核验

- **单聊流与时间线现状**：
  - [server/stream.mjs](../../../server/stream.mjs) 与 [docs/core.md](../../core.md#L215-L241) 当前仅面向单主线 `user`/`assistant` 事件归一化，未消费 `session_thread_id` 或子 Thread 事件流。
  - [server/timeline-service.mjs](../../../server/timeline-service.mjs) 与 [C019 最老会话连接与合并时间线](../../features/2026-12-08-C019-oldest-session-merged-timeline.md) 已实现 Bot 级跨 Session 合并时间线，但消息结构仅含 `role: 'user' | 'assistant'`，无发言成员归属字段。
  - [desktop/src/ipc.mjs](../../../desktop/src/ipc.mjs#L102-L145) 流帧白名单与 [mobile/src/business/types.ts](../../../mobile/src/business/types.ts#L15-L22) 的 `Message` 接口均无发言者归属（speaker/sender）与线程标识字段。
- **既有契约保护**：普通单聊消息（非群聊 Bot）必须保持既有行为与向后兼容的渲染语义，不得因引入群聊归属字段导致单聊历史或缓存失效。

## 前置依赖与冲突

- **强依赖**：
  1. 依据已完成的 [C001 能力取证](../../features/2026-12-13-qca-multiagent-group-capability.md)（#58/PR #69 已合入）明确主 Session 与子 Thread 的事件归属、SSE 推送方式及 `cancelSession` 联动停止语义；
  2. 依赖 [C022 群聊 Bot 与成员核心](../../features/2026-12-13-C022-group-chat-bot-core.md)（已合入，#59/PR #73） 提供群聊 Bot 标识与成员名录投影。
- **并发与顺序边界**：多成员并发委派时，多个子 Thread 的增量 delta 可能交错到达；共享核心必须按 `messageId` / `session_thread_id` 隔离各成员的进行中缓冲，不得将不同成员的增量文本拼成同一条气泡，且完整事件到达后必须以完整权威事件覆盖增量。
- **契约与边界**：BFF HTTP/SSE 变更仅在批准实施后统一维护于 [docs/api-contract.md](../../api-contract.md)，本候选不预设未批准字段名。

## 独立验证

- **单 `@` 点名与自动择员（合成上游）**：模拟用户发送 `@BotA` 及不带 `@` 的消息，上游返回 Coordinator 委派单个或多个子 Thread 的增量与完整事件；断言流帧与历史查询均准确携带各自发言者归属（`botId`/显示名/头像），增量交错不串话。
- **成员互相 `@` 多轮接力**：模拟子 Thread A 回复中 `@BotB` 后触发 Coordinator 继续委派子 Thread B；断言最终时间线按权威事件顺序完整呈现 A、B 发言且无重复事件。
- **历史恢复与分页**：清空内存重启后从缓存与模拟上游分页恢复群聊历史，断言多成员发言归属、事件顺序、完整 ID 去重与“加载更早”游标均正确，且普通单聊 Bot 既有回归零退化。
- **打断取消与异常隔离**：在多成员委派进行中触发 `cancelSession`，验证 `ackEpoch` 与真实 `idle` 核对；验证子 Thread 失败、归档成员、PAT 切换与旧 revision 迟到帧均安全隔离。
- **三端传输与回归**：分别在 `server`、`desktop`（IPC 流帧校验）与 `mobile`（App 内业务层独立 fixture 与类型检查）运行 [AGENTS 验证命令](../../../AGENTS.md#L156-L161)。
- **验证边界**：合成上游通过仅证明共享核心与三端传输适配正确，不代表真实云 Multiagent 对话或五端界面已验收。本次仅产出候选规划文档，未执行测试或任何云操作。

## 完成判定

共享纯核心（`server/` 根）完成群聊多成员发送、SSE/子 Thread 归并、发言者归属投影、历史恢复与打断取消闭环，以及 BFF 契约、桌面受限 IPC 与移动 App 内业务层独立 fixture 回归全部通过，即判定本片完成。
不以五端 UI（C161–C165）或真实云实测作为本片完成条件。
