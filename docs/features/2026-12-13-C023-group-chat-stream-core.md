# 2026-12-13 群聊多成员对话流与发言归属投影共享核心（C023 归档）

原规划编号：C023（core）。原 plan：`docs/plans/core/2026-12-13-C023-group-chat-stream-core.md`（本记录落库后已移除，下游引用统一指向本文）。
Issue：[#60](https://github.com/xjq/qoder-bot/issues/60)（原生状态 Done，closed/completed）；PR：[#74](https://github.com/xjq/qoder-bot/pull/74)（`Closes #60`，分支 `core/c023-group-chat-stream-core`）。
合并状态：以 merge commit `706a478376c8d86725dc33b7bf3e0870e466948a` 合入 master（2026-12-13T17:54:39Z，仓库所有者 xjq 执行合并即人工批准）。PR 最终 head `197214ee2886c29cc735970d98b17b83b8875f1b`，plan 基线 `84bb92c`，重新设计核对基线 `4a22d8b`（C001 取证已合入）。未发布产品版本，未部署公网。
完成判定：**满足原 plan 口径**（共享纯核心完成群聊「仅成员发言、Coordinator 禁言」的事件过滤与 speaker 归属投影、主 SSE 流与历史合并时间线、零发言脱敏兜底、mentions 发送消歧与 cancelSession 闭环，BFF 契约、桌面受限 IPC 与移动 App 内业务层独立 fixture 回归全部通过即完成；不以五端 UI C161–C165 或真实云实测为完成条件），按整片完结归档。

## 实际交付范围

共享纯核心（`server/` 根）一次实现群聊 Session 的多成员对话流与发言归属投影，三端（服务器 BFF / 桌面受限 IPC / 移动 App 内业务层）共享生效：

- **群聊 Bot 自身禁言红线（核心不变量）**：群聊（`Bot.kind==='group'`）路径在实时 SSE、历史分页、合并时间线、本地缓存、最近消息预览（C020 previews）五处共用同一过滤矩阵——Coordinator 自身 `agent.message`、`event_start`/`event_delta` 与内部委派指令 `agent.thread_message_sent` 一律屏蔽（零上屏、零落缓存，完整事件仍按 `cursor` 推进恢复游标）；仅 `user.message`（speaker:null）与成员 `agent.thread_message_received`（assistant + 权威 speaker）投影为消息。归属层防御性拦截 `speaker.botId === groupBotId`（伪造 thread 快照同样降为 cursor）。该红线源自人工打回裁定「群聊 bot 本身不能发言，只能委派其他 bot 进行发言」。
- **权威发言者归属投影 `group-speakers.mjs`（新增纯模块）**：只读 `listSessionThreads`（`GET /sessions/{id}/threads`，容忍 C001 实测超集字段）建立 thread→`agent.id` 映射；`resolveSpeaker` 连接当前 PAT 缓存（活跃名/头像优先）与归档标记组装 `speaker:{botId,name,avatar,archived}|null`，绝不从正文 `@` 字串猜身份；解析不到 botId 时回退剥离 `qoderbot_` 前缀的 `from_agent_name`（botId:null）。stream 在 `session.thread_created` 或未知 `from_session_thread_id` 时按需只读刷新一次映射，临时失败回退兜底不失败流。
- **仅主 Session 单路 SSE（首版口径，无成员逐字 delta）**：不订阅未取证的子线程运行中 SSE；成员回复经 `agent.thread_message_received` 直接发射 `message.complete`（携带 speaker），群聊不发射成员 `message.start`/`message.delta`，委派进行中由 `session.status` 表达。多轮接力与重复事件按真实完整事件 ID 幂等去重、按事件顺序投影（C001 实测 auto 模型可能重复委派/接力）。
- **整轮零成员发言脱敏兜底**：stream 跟踪活跃轮次（user.message 或 running 起、非取消 idle 止），整轮零成员发言且非用户打断（`isCanceling` 或子线程 `stop_reason:cancelled` 不误报）时，live 阶段 idle 帧后发射一次 `GROUP_NO_MEMBER_REPLY`(409，retryable:false) 脱敏 error 帧，绝不透传 Coordinator 原文、不落聊天消息；历史回放不重放旧提示。
- **`@成员` 发送与重名消歧**：发送入参新增可选 `mentions`（multipart JSON 编码字符串数组，元素为成员 botId，去重且 ≤10）；session-service 按该群聊 Session 权威名录校验（非法成员→`GROUP_MEMBER_INVALID`），携带时按确定性规则在正文追加 `[群聊点名] @名（botId: …）` 消歧附注供 Coordinator 精准 `send_to_agent`；单聊传非空 mentions→`INVALID_INPUT`。复用既有发送锁、预占与「运行中禁发、先订阅再发送、失败不自动重发」语义。
- **历史恢复、合并时间线与缓存**：`getHistory`/`getTimeline` 先取 thread 映射再经 `normalizeMessage` 群聊分支投影；合并时间线排序（事件时间升序）与完整事件 ID 去重规则不变，speaker 随消息透传；`projectSpeaker` 可空严格校验，旧缓存行缺省读 null 不强制重建；归档成员发言保留归属并标 `archived:true`（filterPage 守卫不因 speaker 归档隐藏消息页）；C020 previews 天然只命中用户与成员发言。
- **打断当前轮**：直接复用 `cancelSession` 的 `ackEpoch` + 真实 `idle` 核对（C001 实测 cancel 202 自动联动停止子线程且不归档），不另建逐线程取消；取消后可同会话继续发送。
- **群聊 Session 跳过欢迎语初始化**：群聊 Bot 是路由器不是发言者，创建群聊 Session 不种子欢迎提示词（维护禁言红线）；单聊欢迎语流程不变。C024 Memory Store 挂载对群聊 Session 照常生效。
- **契约 v17**（`docs/api-contract.md`）：`Message.speaker` 恒出现可空字段、`mentions` multipart 字段、`GROUP_NO_MEMBER_REPLY` 错误码与「仅主 SSE、无成员逐字 delta」口径；单聊全路径零行为变化。**版本顺延披露**：设计写 v16，master 已因 C022（#59/PR #73）合入占用 v16，实施顺延为 v17（同 C022 v15→v16 先例，PR 与实施记录已披露）。
- **三端传输适配**：桌面 IPC `message.complete` 白名单新增 `speaker` 严格校验（null 或 `{botId,name,avatar,archived}`，avatar 复用形状/颜色白名单，非法即 invalid），`sendMessage` 入参白名单新增 `mentions`，打包清单登记 `group-speakers`；移动 `types.ts` 新增 `MessageSpeaker` 与 `Message.speaker`，`owner.sendMessage` 可选 mentions，SQLite 缓存把 speaker 视为不透明归属元数据（归档成员消息保持可见），独立 fixture；全链路零 `x-qoder-beta` 头、零子线程 stream 订阅、threads 仅只读 GET。

## 行为与边界（实现与 UI 不得伪称）

- 群聊 Bot 自身永远不会成为消息发言者；即使真实云模型违规输出 Coordinator 文本，协议层过滤 + 防御拦截 + 零发言兜底保证不变量（合成上游 G02/G03/G05 已证明；真实云提示词实效未复核）。
- 成员发言无逐字增量为首版既定口径（子线程运行中 SSE 与 `Last-Event-ID` 续传未经 C001 取证，明确不做）；不自建客户端多 Session 拼接冒充群时间线，不绕过 QCA 原生 multiagent 委派。
- 已归档/已移出 roster 成员在既有 Session 快照内仍可被委派（C001 取证），历史发言保留归属并标 `archived:true`，不报错、不回溯改写历史。
- 单聊 Bot 全路径零退化：欢迎语、`message.start/delta/complete`、`speaker:null`、既有缓存与合并时间线行为不变；既有精确形状断言仅按批准的 v17 加法同步补 `speaker:null`，无断言弱化。
- 本片不含群聊 Bot 创建/列表投影/成员增删（归 [C022](2026-12-13-C022-group-chat-bot-core.md)），不含五端群聊 UI、气泡样式与 `@` 自动补全弹窗（归 C161–C165，#61–#65），不含真实云联调取证。

## 实现定位

- `server/group-speakers.mjs`：`stripMemberPrefix`（:6）、`normalizeThreads`（:10）、`resolveSpeaker`（:25，:28 防御性拦截自身 ID）、`groupMessageContext`（:46）。
- `server/sync-service.mjs`：:53-65 `normalizeMessage` 群聊分支（仅 user + 成员 received，speaker:null 拦截丢弃）；:90 单聊恒 `speaker:null`。
- `server/stream.mjs`：:93 群聊不发射 Coordinator 增量；:201-224 群聊编排（单主流、按需 threads 刷新、groupMessageContext）；活跃轮次跟踪与 `GROUP_NO_MEMBER_REPLY` 兜底。
- `server/session-service.mjs`：:26-29 `groupProjection`（历史/时间线先取 thread 映射）；:204 群聊跳过欢迎语；:370-381 mentions 名录校验与消歧附注。
- `server/qca-client.mjs:157-158`：只读 `listSessionThreads`。
- `server/cache-shape.mjs:51-75`：`projectSpeaker` 可空投影与旧行兼容；`server/cache-store.mjs:81`：归档 speaker 不隐藏消息页守卫。
- `server/errors.mjs:21`：`GROUP_NO_MEMBER_REPLY`(409)。
- `server/multipart.mjs:17-23`：mentions JSON 字符串数组解析（malformed→INVALID_INPUT）；`server/attachments.mjs:46-58`：去重、≤10 与元素校验。
- `server/runtime.mjs:217-218`、:239：sendMessage 装配与入参白名单 += mentions。
- `desktop/src/ipc.mjs`：:13/:69 mentions 入参白名单；:136/:148-156 `message.complete` speaker 严格校验；`desktop/scripts/prepare-runtime.mjs:19` 打包清单 += group-speakers。
- `mobile/src/business/types.ts:17`/:25：`MessageSpeaker`/`Message.speaker`；`mobile/src/business/owner.ts:147-148`：sendMessage 可选 mentions；`mobile/src/business/sqlite-cache.ts:87`：speaker 不透明元数据。
- `server/test/core-boundary.test.mjs:6`：纯模块清单 += group-speakers。
- 测试：`server/test/group-stream.test.mjs`（新增）、`desktop/test/ipc-group-stream.test.mjs`（新增）、`mobile/src/test/group-stream.test.ts`（新增）；`server/test/cache-store.test.mjs:386` speaker 投影/旧行/归档守卫。
- `docs/api-contract.md`：契约 v17 版本说明与对象/错误码；`docs/core.md` §6.3 与模块表（:31）同步。

## 测试与验收记录

**开发自测（2026-12-13，PR #74 声明，实现提交 `197214e`，合成上游）**：server 564 pass / desktop 246 pass + build / mobile 450 pass + typecheck / web 492 pass + build（单聊保护性回归）。head `197214e` CI 四端全绿（[CI 运行 49137699693](https://github.com/xjq/qoder-bot/actions/runs/49137699693)：Server / Web+build / Desktop+build / Mobile+typecheck / CI gate，`gh pr checks` 已核对，PR 自 CI 后无新提交）。

**QA 独立验证（2026-12-14 UTC+8，Linux x64，Node v24.22.3 QA harness）**：结论 **通过（PASS）**。报告见 [Issue #60 测试报告评论](https://github.com/xjq/qoder-bot/issues/60#issuecomment-7676628972)（同发 PR #74）。

- 真实 BFF（`createApp` 实际装配）+ 独立 HTTP stub 上游（按 C001 实测语义自行实现，不复用仓库 mockCloud）+ 专用临时缓存目录，真实 HTTP/multipart/SSE 驱动 **13/13 场景通过**（G01–G13：群聊创建跳过欢迎语/C024 挂载、禁言红线实时零上屏零落缓存、伪造自身 ID 防御拦截、A→B→A 接力去重、按需 threads 刷新与兜底、零发言脱敏兜底、委派中打断不误报、mentions 校验与消歧、历史完整分页 180 事件 2 页投影、单聊零退化、归档成员容错、重启 stale 恢复与 CONFIG_CHANGED、隔离审计零 beta 头/零子线程订阅）。
- 契约 v17 与三端静态核对逐条一致（speaker 形状、mentions multipart、错误码、桌面白名单、移动类型、core-boundary 登记、legacy 缓存兼容读 null）。
- 本 PR 无产品 UI 改动（`web/src` 零变更，mobile 仅业务层 hook/类型），无截图产出；Windows/macOS 真实窗口与 Android/iOS 真机验收不适用本片。
- 证据目录（QA 操作机本地，不入库不外发）：`/home/xjq/.qoderwake-cn/data/public-projects/proj_c1d6c2a9/qa-outputs/qoder-bot/20261214-0108-pr74/`（可复跑 harness `run-e2e.mjs` + stub、13/13 结果、全部 HTTP/SSE/上游调用原始记录、CI 核对、测试计划/矩阵/报告）；PR worktree `qa-worktrees/pr74-c023`（detached head `197214e`）保留供人工复核。

**人工结论（2026-12-13）**：原设计被打回（[Issue 评论](https://github.com/xjq/qoder-bot/issues/60#issuecomment-7673391354)「群聊 bot 本身不能发言，只能委派其他 bot 进行发言」，13:44:15Z）；[架构重新设计评论](https://github.com/xjq/qoder-bot/issues/60#issuecomment-7673508330)（13:52:11Z，显式取代原设计，确立禁言红线并吸收 C001 取证）为实施依据；人工批准（[Issue 评论「批准契约变更」](https://github.com/xjq/qoder-bot/issues/60#issuecomment-7675829021)，16:20:41Z）；前置 #59（C022）合入后自动化解除 blocked（[#issuecomment-7675667788](https://github.com/xjq/qoder-bot/issues/60#issuecomment-7675667788)）。仓库所有者 xjq 于 17:54:39Z 合并 PR #74（即合入批准），Issue #60 由 `Closes #60` 自动关闭，原生状态 Done（已读回确认）。

## 未验证面与剩余范围

- **真实云 Multiagent 群聊联调未执行**：真实云多成员对话、Coordinator 提示词实效（模型是否遵守禁言/委派）、429/配额与费用未在真实云复核（需另行授权；上游能力以 [C001 取证](2026-12-13-qca-multiagent-group-capability.md) 为依据，合成上游通过不代表真实云验收）。建议随五端 UI 片或独立探针执行真实云取证。
- **五端 UI 不在本片**：[C161 Web](2026-12-14-C161-group-chat-web.md)（#61/PR #77）与 [C164 Android](2026-12-14-C164-group-chat-android.md)（#64/PR #75）已于 2026-12-14 交付合入并分别通过真实浏览器/真机验收；[Windows C162](2026-12-15-C162-group-chat-windows.md)（#62/PR #79）已于 2026-12-15 交付合入并通过真实窗口验收；macOS 核验切片已合入（#63/PR #82，真机验收未执行，见 [C163 切片交付记录](2026-12-15-C163-group-chat-macos-slice.md)）；iOS 适配切片 C165 已合入（#65/PR #81，见 [C165 切片交付记录](2026-12-15-C165-group-chat-ios-slice.md)），iOS 原生验收未执行。
- 真实旧版本缓存库跨版本迁移 E2E 未执行（legacy 行兼容读 null 由代码核对 + CI cache-store 单测覆盖）。
- 群聊进程级重启全链路复用共享缓存路径，QA 以新 app 实例 + 云读取故障的 stale 恢复场景（G11）覆盖。
- 本归档不等于产品发布；公网部署与发布需另行授权。

## 关联

- [Issue #60](https://github.com/xjq/qoder-bot/issues/60) · [PR #74](https://github.com/xjq/qoder-bot/pull/74) · [架构重新设计评论](https://github.com/xjq/qoder-bot/issues/60#issuecomment-7673508330) · [接口契约 v17](../api-contract.md)
- 上游：[C001 QCA Multiagent 委派与群聊事件流能力取证](2026-12-13-qca-multiagent-group-capability.md)（#58/PR #69，事件归属/cancel 联动/快照语义）；[C022 群聊 Bot 创建、列表投影与成员管理共享核心](2026-12-13-C022-group-chat-bot-core.md)（#59/PR #73，kind/members 投影与权威名录）；[C024 Bot 专属 Memory Store 绑定](2026-12-13-C024-bot-memory-store-core.md)（#66/PR #70，群聊新 Session 照常挂载）。
- 下游：群聊 UI [C161 Web](2026-12-14-C161-group-chat-web.md)、[C164 Android](2026-12-14-C164-group-chat-android.md)（已交付合入）与 [C162 Windows](2026-12-15-C162-group-chat-windows.md)（#62/PR #79，已交付合入）、[C163](../plans/core/2026-12-13-C163-group-chat-macos.md)（#63，核验切片已合入，仅待 macOS 真机验收）与 [C165](../plans/core/2026-12-13-C165-group-chat-ios.md)（#65，适配切片已合入，仅待 iOS 原生验收）依赖本片 speaker 投影与流帧口径。
- 复用规则：[SSE 聊天与重连](2026-11-29-sse-chat.md)、[消息历史与分页](2026-11-29-message-history.md)、[打断当前轮](2026-11-29-cancel-turn.md)、[最老会话连接与合并时间线](2026-12-08-C019-oldest-session-merged-timeline.md)（单聊零退化）；[Bot 最近消息预览共享核心](2026-12-12-C020-bot-last-message-preview-core.md)（previews 不含 Coordinator 文本）。