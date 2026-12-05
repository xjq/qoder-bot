# A142 Windows 单任务最近执行记录

- 日期：2026-12-05
- 编号：A142
- 类别：auxiliary（辅助能力）
- 目标端：windows
- 状态：候选，未批准开发
- 类型：只读最小表现片
- 基线：`4ea085f67df86cd69a25f45a05eb805b052e6160`

## 单一目标

在 Windows 的 Bot 详情中只读查看一个任务的最近执行记录，明确接受、执行和完成阶段。
Managed Deployment Run 的云来源语义已验证；已有桌面聊天不能替代 Run、Session 与事件的组合推导及本端验收。

## 本次范围与不做

- 仅查看一个已有 Deployment 的近期 Run，按触发时间倒序并使用游标分页；近期窗口不代表全部历史。
- 只显示经来源确认且脱敏的安全结果；缺时间、Session 或事件证据时，相应状态与输出明确未知。
- 不创建、运行、暂停、修改或删除任务，不扩为全账号日志浏览，不为测试创建收费任务。
- renderer 经受限 IPC，不读 SQLite/PAT，不用聊天 idle 推断任务成功，不透传秘密或原始日志全文。
- 仅新增本端只读适配与展示，不新增共享实现；本轮不写代码、不运行桌面或真实云、不读 userData。

## 现状交叉核验

- 已验证云语义：[Managed Deployment 能力记录](../../features/2026-12-05-managed-deployment-capability.md)确认 Run 提供 `id`、`deployment_id`、`agent`、`session_id`、`error`、`trigger_context`、`created_at`；列表按触发时间倒序并支持游标分页。
- Run 本身没有 `accepted`/`running`/`completed` 状态字段，必须组合 Run、`get_session` 与 `agent.message`/Session 事件推导接受、执行中、完成和输出。
- Run 的 `error` 表示创建 Session 失败，不等于所有运行失败；归档 Deployment 后 Run 历史仍可读，不得把归档显示成历史为空或不可读。
- 正式规则：[SSE 聊天:11–18](../../features/2026-11-29-sse-chat.md#L11-L18)接受不等于完成，状态归属必须明确。
- 正式规则：[桌面端:12–18](../../features/2026-11-29-desktop.md#L12-L18)限制可信入口、renderer 与秘密访问。
- 源码：[preload.cjs:3–27](../../../desktop/src/preload.cjs#L3-L27)无例程任务日志方法。
- 源码：[runtime.mjs:176–214](../../../server/runtime.mjs#L176-L214)固定业务表无运行历史操作。
- 定位：[桌面说明:15–20](../../desktop.md#L15-L20)新增只读能力也需同步白名单校验。

## 前置依赖与冲突

- 来源依赖[Managed Deployment 能力记录](../../features/2026-12-05-managed-deployment-capability.md)；按其中已验证的字段、分页、事件推导与归档后可读语义实现，不另造来源模型。
- 任务创建、生命周期和详情管理归 [core/C018（已完成归档）](../../features/2026-12-05-routine-lifecycle-core.md)与 [ui/U142](../ui/2026-12-05-U142-bot-detail-shell-windows.md)；本项仅提供执行记录，不能为测试创建或运行任务。
- 新 IPC 开发另批，保留来源/字段与公开数据裁剪，不透传原始日志。
- Windows GUI 与真实目标日志只读访问另批，不使用既有凭据或真实缓存。

## 独立验证

- 成功：合成 Run、`get_session` 与 `agent.message`/Session 事件，分别推导并显示接受、执行中、完成及输出，Run/Deployment/Session 关联可核对。
- 失败：拒绝、任务缺失、日志延迟不标成功或确认无记录；`error` 仅按创建 Session 失败展示，不据此把所有运行统一判为失败。
- 边界：验证触发时间倒序与游标分页；重试运行不按文本合并，归档后历史仍可读，缺时间不造值，最近窗口不代表全历史。
- 隔离：A→B/任务切换或窗口关闭后的旧结果不污染新视图，不记录敏感输出。
- mock IPC 只验证组合推导与映射；后续 Windows 实际 GUI 与通信异常单独验收。
- 真实目标端只读展示、脱敏与 IPC 行为另批验收；本轮 mock、GUI、真实云均未运行。

## 完成判定

- 仅验收 Windows 一个任务最近记录，不包含执行或任务管理。
- 未按能力记录组合推导，或本端证据缺失时标阻塞/未验证；不把聊天历史称为新增例程日志，也不以 Run 上不存在的状态字段推定阶段。
