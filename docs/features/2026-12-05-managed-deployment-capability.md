# 2026-12-05 Managed Deployment 定时任务与执行记录能力

原候选编号：C007、A007。两项已按用户要求直接完成真实云取证并移除候选文件，不经过 Issue；本文保存证据与边界，不代表 QoderBot 已接入或实现定时任务产品。

## 结论

QCA Managed 提供独立的 Deployment 与 Deployment Run，不使用 Forward identity 或 Forward Schedule。已验证：

- Agent 可通过 Managed Custom Tool 把明确对话指令转为结构化创建请求，由客户端调用 Deployment API；无需确认卡。
- Deployment 支持五字段 cron、IANA 时区、列表、详情、任务内容/周期/时区修改、暂停、恢复和归档。
- 对话 Session 结束后，云调度仍会创建新的执行 Session，不依赖原客户端或原 Session 常驻。
- 暂停期间不触发；恢复时从当前时间重新计算后续触发，不补跑暂停期间次数。
- 归档停止后续计划触发、默认列表隐藏、未来触发列表清空，历史 Run 保留。归档经 API 不可逆，不是物理删除。
- Run 列表和详情可关联 Deployment、Agent、Session、错误与触发来源；执行状态须组合 Run、Session 状态和 Session 事件推导。

Managed 没有官方内置自然语言日程工具。官方“Manage schedules with natural language”页面描述的是 Forward Session；QoderBot 保持 Managed 架构时，必须使用 Custom Tool → 客户端执行 Deployment API → `user.custom_tool_result` 回传的路径。

## 实测环境与资源

- 日期：2026-12-05；以下时间均为 UTC。
- 空间：已授权个人空间；未操作企业空间或既有用户资源。
- 模型：`efficient`，目录 `price_factor=0.1`。
- 授权范围：一次对话创建和一次真实定时执行；专用 Environment、Agent、Session、Deployment，结束后归档。
- Agent：`agent_00xj8nvdg88aoq53y4c3`。
- Environment：`env_00xj8nuoc8jcxx02i1cl`。
- 对话 Session：`sess_00xj8of6gqdq9xhufpqp`。
- Deployment：`dep_00xj8ra6phn28kddk8ot`。
- 定时 Run：`drun_00xj91sw2bbb56gp5tir`。
- 定时 Session：`sess_00xj91swhapdszf1aznq`。

## 对话创建与生命周期证据

1. 07:58:24，Agent 对完整指令直接产生一次 `agent.custom_tool_use`，事件为 `evt_00xj8q84b5qf4iqazsiy`，参数为名称、任务文本、`* * * * *` 和 `UTC`；没有确认卡或独立创建表单。
2. 客户端据该调用创建 Deployment，07:58:43 返回云 ID 和未来触发时间；随后回传 `user.custom_tool_result`，Agent 回复同一 Deployment ID。
3. 07:58:50 暂停，状态为 `paused`、`paused_reason.type=manual`。
4. 07:59:07 修改名称、描述、任务内容、cron 和时区；任务文本改为 `QODERBOT_SCHEDULE_RUN_UPDATED`，周期改为 `*/2 * * * *`，时区改为 `Asia/Shanghai`。
5. 跨过 08:00 原计划触发点后 Run 仍为零。08:00:26 恢复，`paused_reason` 清空，下一触发重新计算为 08:02，没有补跑 08:00。
6. 08:02:00 云端自动创建 Run，`trigger_context={type:schedule,scheduled_at:2026-12-05T08:02:00Z}`；没有调用手动运行接口。
7. 定时 Session 于 08:02:01 进入 `idle`，最终 `agent.message` 为 `QODERBOT_SCHEDULE_RUN_UPDATED`，证明修改后的任务内容被实际执行。
8. 08:02:49 归档 Deployment，`archived_at` 非空、默认列表不再返回、`upcoming_runs_at=[]`；Run 列表仍返回同一条历史记录。

## Run 与执行状态语义

Deployment Run 提供 `id`、`deployment_id`、`agent`、`session_id`、`error`、`trigger_context` 和 `created_at`。单 Deployment 列表按触发时间倒序并支持游标分页；全量 Run 列表还支持 `trigger_type`、`has_error` 和时间窗口过滤。

Run 本身没有 `accepted/running/completed` 字段：

- Run 存在且有 `session_id`：执行 Session 已建立，不代表完成。
- `error` 非空且 `session_id=null`：创建执行 Session 失败。
- 执行中与完成：读取关联 Session 的状态和事件；完成结论必须有最终事件或其他权威终态证据。
- 输出：从关联 Session 的 `agent.message` 等已授权事件读取，不把聊天 idle 单独当作任务成功。
- 归档 Deployment 不删除历史 Run，也不应被解释为取消所有已存在的运行中 Session。

## 限制与未验证项

- Deployment 创建没有 operationId 或 Idempotency-Key。客户端操作 ID、Custom Tool 事件 ID 或 metadata 只能做本地在途防重与关联，不能保证云端去重或 exactly-once。
- 创建结果未知时可按 Agent 及关联 metadata/名称只读查询；无法唯一核对时保持未知并人工检查，不自动重放。
- Deployment 更新没有 version 参数，不支持乐观锁。单客户端可对同任务写入串行化并回读 `updated_at`/目标字段，但不能承诺检测或阻止跨端并发覆盖。
- 本次未验证跨 PAT、跨空间、多页 Run、多次重试、权限撤销、夏令时切换及归档对运行中 Session 的影响；不得从单次主路径外推。
- 交互 Session 报告 `total_credits=0.08`；定时 Session 的 `usage` 为空，不能据此宣称定时执行零费用。
- 本次新建 Agent、两个 Session、Environment 和 Deployment 均已归档，最终只有一条定时 Run，未修改既有资源。

## 公开依据

- [Create a deployment](https://docs.qoder.com/cloud-agents/api/deployments/create)
- [Agent Tools](https://docs.qoder.com/cloud-agents/tools)
- [Manage schedules with natural language](https://docs.qoder.com/cloud-agents/natural-language-schedule-management)
- [Update a deployment](https://docs.qoder.com/cloud-agents/api/deployments/update)
- [Unpause a deployment](https://docs.qoder.com/cloud-agents/api/deployments/unpause)
- [Run a deployment](https://docs.qoder.com/cloud-agents/api/deployments/run)
- [List deployment runs](https://docs.qoder.com/cloud-agents/api/deployments/list-runs)
- [Archive a deployment](https://docs.qoder.com/cloud-agents/api/deployments/archive)
