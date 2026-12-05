# A145 iOS 单任务最近执行记录

- 日期：2026-12-05
- 编号：A145
- 类别：auxiliary（辅助能力）
- 目标端：ios
- 状态：候选，未批准开发
- 类型：只读最小表现片
- 基线：`4ea085f67df86cd69a25f45a05eb805b052e6160`

## 单一目标

在 iOS 的 Bot 详情中只读查看一个任务最近执行记录，区分接受、执行与完成。
Managed Deployment Run 的云来源语义已验证；共享源码不能替代本端的组合推导、独立运行与验收证据。

## 本次范围与不做

- 仅查看一个已有 Deployment 的近期 Run，按触发时间倒序并使用游标分页；近期窗口不代表全部历史。
- 只显示经来源确认且脱敏的安全结果；缺时间、Session 或事件证据时，相应状态与输出明确未知。
- 不创建、运行、暂停、修改或删除任务，不新增后台常驻或推送，不为测试创建收费任务。
- UI 经 App 内业务入口，不读 PAT/库，不用聊天状态或本端计时器猜成功，不展示秘密或原始日志全文。
- 仅新增本端只读适配与展示，不新增共享实现；本轮不构建、签名、安装、运行、不读真实任务输出。

## 现状交叉核验

- 已验证云语义：[Managed Deployment 能力记录](../../features/2026-12-05-managed-deployment-capability.md)确认 Run 提供 `id`、`deployment_id`、`agent`、`session_id`、`error`、`trigger_context`、`created_at`；列表按触发时间倒序并支持游标分页。
- Run 本身没有 `accepted`/`running`/`completed` 状态字段，必须组合 Run、`get_session` 与 `agent.message`/Session 事件推导接受、执行中、完成和输出。
- Run 的 `error` 表示创建 Session 失败，不等于所有运行失败；归档 Deployment 后 Run 历史仍可读，不得把归档显示成历史为空或不可读。
- 正式规则：[SSE 聊天:11–18](../../features/2026-11-29-sse-chat.md#L11-L18)接受与完成不同，不构成例程日志协议。
- 正式规则：[跨平台架构:29–30](../../features/2026-11-30-multi-platform-architecture.md#L29-L30)说明 iOS 仅共享层，尚未独立验收。
- 源码：[runtime.ts:1–17](../../../mobile/src/business/runtime.ts#L1-L17)共享装配未提供日志源。
- 源码：[qca-client.mjs:112–150](../../../server/qca-client.mjs#L112-L150)无任务运行记录方法。
- 定位：[移动说明:5–9](../../mobile.md#L5-L9)不以 Android 证据代表本端。

## 前置依赖与冲突

- 来源依赖[Managed Deployment 能力记录](../../features/2026-12-05-managed-deployment-capability.md)；按其中已验证的字段、分页、事件推导与归档后可读语义实现，不另造来源模型。
- 任务创建、生命周期和详情管理归 [core/C018（已完成归档）](../../features/2026-12-05-routine-lifecycle-core.md)与 [ui/U145](../ui/2026-12-05-U145-bot-detail-shell-ios.md)；本项只读执行记录，不设计调度或创建测试任务。
- iOS 独立运行条件先批准；本辅助扩展不包含平台部署或签名配置。
- 开发、设备/签名与真实日志读取分别批准，不读现有安全存储或缓存。

## 独立验证

- 成功：合成 Run、`get_session` 与 `agent.message`/Session 事件，分别推导并显示接受、执行中、完成及输出，Run/Deployment/Session 关联可核对。
- 失败：拒绝、缺失任务、日志延迟或未知状态不伪报成功；`error` 仅按创建 Session 失败展示，不据此把所有运行统一判为失败。
- 边界：验证触发时间倒序与游标分页；重试执行不按文字合并，归档后历史仍可读，未知时间不补造，安全区/字体缩放保留范围信息。
- 隔离：挂起恢复/A→B/任务切换拒绝旧记录，敏感结果不入日志。
- mock 只验证组合推导、状态与只读调用；后续 iOS 实际触控、恢复及通信检查单独验收。
- 真实目标端只读展示、脱敏与 App 内调用行为另批验收；本轮 mock、iOS、真实云均未运行。

## 完成判定

- 仅验收 iOS 一个任务最近记录，不交付任务创建/暂停/修改。
- 未按能力记录组合推导，或 iOS 独立运行及目标端证据缺失时分别保持阻塞/未验证；不以 Run 上不存在的状态字段推定阶段。
