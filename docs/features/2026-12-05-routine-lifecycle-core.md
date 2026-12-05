# 2026-12-05 Managed Deployment 定时任务共享核心（C018 归档）

原规划编号：C018（docs/plans/core/2026-12-05-C018-routine-lifecycle-core.md，验收完成后已按规划规则移除）。
Issue：[#7](https://github.com/xjq/qoder-bot/issues/7)（原生状态 Done）；PR：[#8](https://github.com/xjq/qoder-bot/pull/8)（Refs #7）。
合并状态：用户批准（「批准merge」，2026-12-05）后以 merge commit `5252ba4b5e96154c323840d5cc6bf69378caa58e` 合入 master（2026-12-05T11:00:54Z），实施提交 `cb27a116c09f50cbf56555becdaa456a471146b9`。未发布产品版本，未部署公网。
上游能力证据：[Managed Deployment 能力记录](2026-12-05-managed-deployment-capability.md)（真实云探针，C007/A007 取证）。

## 实际交付范围

共享纯核心一次实现当前 Bot 的 Managed Deployment 定时任务生命周期，五端只做传输适配，无第二套生命周期实现：

- **结构化对话创建**：新建 Bot 的 Agent 声明 `create_deployment` Custom Tool；SSE 流识别 `agent.custom_tool_use` 且工具名匹配时由核心执行 Deployment API 创建，回传 `user.custom_tool_result`，并向各端发 `routine.result` 帧。无确认卡、无独立创建表单、无独立 HTTP 创建入口；客户端不解析自然语言。存量 Bot 不迁移工具。
- **读取投影**：当前 Bot 未归档任务列表/详情，字段 `{id,name,content,cron,timezone,enabled,updatedAt,upcomingRunsAt}`；跨 Bot 与已归档按 `ROUTINE_NOT_FOUND` 拒绝。
- **修改**：内容/cron/时区修改，同客户端同任务写入串行，云更新后只读回读目标字段与 `updated_at`。
- **暂停/恢复**：暂停保留任务、已暂停幂等；恢复以云端当前时间重算未来触发，不补跑、不本地补算。
- **归档删除**：只有 `archived_at` 非空、默认列表隐藏且 `upcoming_runs_at` 清空三重证明齐备才报告已删除；历史 Run 保留。
- **本地防重与未知核对**：客户端操作 ID 在途防重（仅本地保护）；创建按 Agent + metadata `qoderbot_routine_op`（缺失时唯一名称）只读核对，修改/开关/归档按精确详情与基线核对；不能唯一确认保持未知并提示人工检查，不自动重放。
- **身份与缓存隔离**：所有写操作捕获 PAT/Bot/revision，迟到回执丢弃；缓存新增 `['routines',botId,page]` 投影页，临时读取故障只回退同身份明确 stale 页且禁止据此写入，确认写后旧页不得复活。
- **传输适配**：BFF 新增 `/api/bots/:botId/routines*` 8 端点（契约升级 v11）；桌面受限 IPC/preload 白名单透传并校验 `routine.result` 帧；移动 App 内业务层经共享 runtime 白名单自然可用，补 Routine 投影类型；server/desktop/mobile 各自独立 fixture。

## 行为与边界（实现与 UI 不得伪称）

- QCA Deployment 创建无 operationId/Idempotency-Key：**无云端创建幂等或 exactly-once**；操作 ID 与 Custom Tool 事件 ID 只做本地在途防重与关联。
- Deployment 更新无 version 参数：**无乐观锁、无跨端并发覆盖检测**；并发时返回真实云结果并保留限制说明。
- 归档经 API 不可逆，**非物理删除**；不级联取消已存在的运行中 Session（该相互影响未验证，不假设）。
- cron 本地校验仅语法层（五字段/字符集/长度），数值范围（如 `61 * * * *`）由云端拒绝（QA 观察 O2，已知边界，与设计一致）。
- 不实现执行日志/Run 状态（A141–A145）、通知、事件触发、本地常驻调度；不用 setTimeout/系统任务/移动保活冒充云执行；不切换 Forward identity。
- 定时执行费用未证为零（能力记录：定时 Session usage 为空，不得据此宣称零费用）。

## 实现定位

- `server/routine-service.mjs`：核心模块（:112 `createRoutineService`；:168-173 未知核对 metadata/名称匹配；:185 routines 缓存 scope；:240 关联 metadata 写入；:379 导出面）。
- `server/bot-format.mjs:11-15`：`ROUTINE_TOOL_NAME='create_deployment'` 与 Custom Tool 声明（仅新建 Bot 路径）。
- `server/qca-client.mjs`：:11-13 deployment 写操作未知码映射；:35 `ROUTINE_NOT_FOUND`；:158 `user.custom_tool_result` 回传；:160-174 deployment 列表/详情/创建/更新/暂停/恢复/归档。
- `server/stream.mjs`：:308-328 流内创建编排与 `routine.result` 帧；:337-338 注册工具名匹配，未注册工具仍走 cursor。
- `server/runtime.mjs`：:211-229 routine 8 操作与字段白名单；:272 流编排注入 routineService。
- `server/routes/routines.mjs:10-31`：BFF 8 端点（无创建入口）。
- `docs/api-contract.md`：契约 v11（:62-69 HTTP 端点、:95 `routine.result` SSE 帧）。
- `desktop/src/ipc.mjs`：:12-16 方法/字段白名单；:107、:131-140 `routine.result` 帧归一化校验。`desktop/src/preload.cjs:8-9` 暴露方法。
- `mobile/src/business/types.ts:43-56`：Routine/RoutinePage/RoutineArchive/RoutineCheck 投影类型。
- 测试：`server/test/routines.test.mjs`（14 用例）；`desktop/test/ipc.test.mjs:535` 起（routine 透传与帧校验）；`mobile/src/test/routines.test.ts`（App 内 fixture）。

## 测试与验收记录

**开发自测（2026-12-05，PR #8 声明）**：`npm --prefix server test` 465 通过；`npm --prefix web test -- --run` 421 通过、`npm --prefix web run build` 通过；`npm --prefix desktop test` 120 通过、`npm --prefix desktop run build` 通过；`npm --prefix mobile test -- --runInBand` 132 通过、`npm --prefix mobile run typecheck` 通过。新增 14 个 server routine 用例覆盖黄金路径、本地防重、修改/开关不补跑、归档三重判定、明确失败、未知回执核对、归属/归档守卫、stale 抑制与路径参数优先级。

**QA 独立验证（2026-12-05，qoder-bot测试，Linux x64 共享主机，Node v24.22.3，npm 11.19.1，被测 head `cb27a11`）**：结论 **通过（PASS）**，报告见 [Issue #7 验证报告评论](https://github.com/xjq/qoder-bot/issues/7#issuecomment-7436562381)。

- 复跑：server 465/465、desktop 120/120、mobile 132/132、web build/desktop build/mobile typecheck 通过；web 首轮 420/421，唯一失败为既有环境性 flaky（O1：mock-ui「创建返回会话…」，master 基线与 QA 临时副本同签名复现，判定非 PR #8 回归）。
- QA 自有探针（不复用产品断言）：核心层 11/11 PASS（防重仅限在途、未知零重放、写串行、恢复不补跑、归档证明不完整保持未知、身份切换 CONFIG_CHANGED 等）；BFF 真实 HTTP 层 12/12 PASS（投影精确匹配、三类 404、非法输入零云写、归档三重证明、check 零云写、创建无 HTTP 入口、stale 不复活、SSE 黄金路径无 Idempotency-Key、未注册工具走 cursor）。
- 语义审查 R1–R15：契约 v11 与实现一致；无幂等/乐观锁伪称；五端无第二套生命周期；core-boundary 清单含 routine-service；核心无本地定时器。
- 证据目录（QA 操作机本地，不入库）：`/home/xjq/.qoderwake-cn/data/workers/4e86ea882e6f/workspace/5bd5ce_1205/qa-outputs/qoder-bot/20261205-180936/`。
- 发现处置：F1/F2（CHANGELOG 数字与节位置，Low）——CHANGELOG 已随仓库决定整体删除（提交 `d706767`，项目不再维护变更日志），两项随之失效；O1 flaky 移交开发后续处理；O2 记为已知边界。

**人工结论（2026-12-05）**：用户批准合并，PR #8 合入 master，Issue #7 原生状态 In review → Done 并读回确认，见 [人工结论评论](https://github.com/xjq/qoder-bot/issues/7#issuecomment-7436875753)。

## 未验证面与剩余范围

- 真实云创建/执行/归档与费用：另行授权，未在产品路径执行（能力取证探针不等于产品真实云验收）。
- 五端 UI 与原生验收：对话创建 C141–C145、Bot 详情管理 U141–U145、执行记录 A141–A145 仍为候选规划，未实施。
- Hermes/JSC `Intl` 时区真机校验（设计待确认项 4）；Windows/macOS 真实桌面窗口、Android/iOS 真机交互。
- 存量 Bot Agent 增补工具（明确不在范围）；Bot 归档与 Deployment 级联行为（未假设，待证据）。
- 本归档不等于产品发布；公网部署与发布需另行授权。

## 关联

- [Issue #7](https://github.com/xjq/qoder-bot/issues/7) · [PR #8](https://github.com/xjq/qoder-bot/pull/8) · [能力记录](2026-12-05-managed-deployment-capability.md) · [接口契约 v11](../api-contract.md)
- 下游候选：C141–C145（对话创建五端）、U141–U145（详情管理五端）、A141–A145（执行记录五端）、C008（事件触发，与本项分开）。