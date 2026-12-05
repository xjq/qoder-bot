# A143 macOS 单任务最近执行记录

- 日期：2026-12-05
- 编号：A143
- 类别：auxiliary（辅助能力）
- 目标端：macos
- 状态：候选，未批准开发
- 类型：只读最小表现片
- 基线：`4ea085f67df86cd69a25f45a05eb805b052e6160`

## 单一目标

在 macOS 的 Bot 详情中只读查看一个任务最近执行记录，明确接受、执行和完成区别。
Managed Deployment Run 的云来源语义已验证；Windows 运行或组件证据不能替代本端的组合推导与独立验收。

## 本次范围与不做

- 仅查看一个已有 Deployment 的近期 Run，按触发时间倒序并使用游标分页；近期窗口不代表全部历史。
- 仅显示经来源确认且脱敏的安全结果；缺时间、Session 或事件证据时，相应状态与输出明确未知，不补造日志。
- 不创建、运行、暂停、修改或删除任务，不扩为任务管理，不为测试创建收费任务。
- renderer 走受限 IPC，不读凭据/库；不把聊天 idle 映射为例程成功，不展示秘密或原始日志全文。
- 仅新增本端只读适配与展示，不新增共享实现；本轮不构建、签名、运行、不读取真实任务或用户数据。

## 现状交叉核验

- 已验证云语义：[Managed Deployment 能力记录](../../features/2026-12-05-managed-deployment-capability.md)确认 Run 提供 `id`、`deployment_id`、`agent`、`session_id`、`error`、`trigger_context`、`created_at`；列表按触发时间倒序并支持游标分页。
- Run 本身没有 `accepted`/`running`/`completed` 状态字段，必须组合 Run、`get_session` 与 `agent.message`/Session 事件推导接受、执行中、完成和输出。
- Run 的 `error` 表示创建 Session 失败，不等于所有运行失败；归档 Deployment 后 Run 历史仍可读，不得把归档显示成历史为空或不可读。
- 正式规则：[SSE 聊天:11–18](../../features/2026-11-29-sse-chat.md#L11-L18)接受与完成不同，流事件不能推定例程记录。
- 正式规则：[跨平台架构:27–30](../../features/2026-11-30-multi-platform-architecture.md#L27-L30)macOS 需独立运行证据。
- 源码：[preload.cjs:3–27](../../../desktop/src/preload.cjs#L3-L27)无例程日志读取方法。
- 源码：[qca-client.mjs:112–150](../../../server/qca-client.mjs#L112-L150)共享客户端无任务日志方法。
- 定位：[桌面说明:15–20](../../desktop.md#L15-L20)白名单与公开数据边界不能由只读页面绕过。

## 前置依赖与冲突

- 来源依赖[Managed Deployment 能力记录](../../features/2026-12-05-managed-deployment-capability.md)；按其中已验证的字段、分页、事件推导与归档后可读语义实现，不另造来源模型。
- 任务创建、生命周期和详情管理归 [core/C018（已完成归档）](../../features/2026-12-05-routine-lifecycle-core.md)与 [ui/U143](../ui/2026-12-05-U143-bot-detail-shell-macos.md)；本项仅提供执行记录，不创建任务或重复设计调度。
- 新 IPC 需另批；macOS 运行/签名条件须明确，不发明打包命令。
- 真实只读任务日志读取另批，明确输出范围，不读旧 userData 或现有 PAT。

## 独立验证

- 成功：合成 Run、`get_session` 与 `agent.message`/Session 事件，分别推导并显示接受、执行中、完成及输出，Run/Deployment/Session 关联可核对。
- 失败：权限拒绝、日志延迟、任务缺失或未知状态不显示完成成功；`error` 仅按创建 Session 失败展示，不据此把所有运行统一判为失败。
- 边界：验证触发时间倒序与游标分页；重试运行分别保留，归档后历史仍可读，未知时间不补造，关闭再开不复活过期记录。
- 隔离：A→B/任务切换丢弃旧响应，敏感结果不进日志或 renderer 原始对象。
- mock 只验证组合推导与映射；后续 macOS 实际 GUI 及通信检查独立验收。
- 真实目标端只读展示、脱敏与 IPC 行为另批验收；本轮 mock、macOS、云均未运行。

## 完成判定

- 仅验收 macOS 一个任务最近执行记录，不含运行/暂停/修改。
- 未按能力记录组合推导，或本端实际证据缺失时保持候选/未验证；不能以 Windows 结果通过，也不以 Run 上不存在的状态字段推定阶段。
