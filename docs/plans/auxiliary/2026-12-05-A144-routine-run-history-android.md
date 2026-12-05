# A144 Android 单任务最近执行记录

- 日期：2026-12-05
- 编号：A144
- 类别：auxiliary（辅助能力）
- 目标端：android
- 状态：候选，未批准开发
- 类型：只读最小表现片
- 基线：`4ea085f67df86cd69a25f45a05eb805b052e6160`

## 单一目标

在 Android 的 Bot 详情中只读查看一个任务最近执行记录，区分接受、执行及完成。
Managed Deployment Run 的云来源语义已验证；已有安装/启动记录不等于本项的组合推导、展示或本端验收已完成。

## 本次范围与不做

- 仅查看一个已有 Deployment 的近期 Run，按触发时间倒序并使用游标分页；近期窗口不代表全部历史。
- 只显示经来源确认且脱敏的安全结果；缺时间、Session 或事件证据时，相应状态与输出明确未知，不造成功记录。
- 不创建、运行、暂停、修改或删除任务，不增加后台保活，不为测试创建收费任务。
- UI 经 App 内业务入口，不读安全存储/SQLite，不以聊天 idle 判例程成功，不展示秘密或原始日志全文。
- 仅新增本端只读适配与展示，不新增共享实现；本轮不安装、运行、联网或读取真实日志/用户数据。

## 现状交叉核验

- 已验证云语义：[Managed Deployment 能力记录](../../features/2026-12-05-managed-deployment-capability.md)确认 Run 提供 `id`、`deployment_id`、`agent`、`session_id`、`error`、`trigger_context`、`created_at`；列表按触发时间倒序并支持游标分页。
- Run 本身没有 `accepted`/`running`/`completed` 状态字段，必须组合 Run、`get_session` 与 `agent.message`/Session 事件推导接受、执行中、完成和输出。
- Run 的 `error` 表示创建 Session 失败，不等于所有运行失败；归档 Deployment 后 Run 历史仍可读，不得把归档显示成历史为空或不可读。
- 正式规则：[SSE 聊天:11–18](../../features/2026-11-29-sse-chat.md#L11-L18)接受不代表完成，完整消息不是例程运行记录。
- 正式规则：[Android/iOS:13–17](../../features/2026-11-29-android-ios.md#L13-L17)保持业务边界与前后台核对，不保活。
- 源码：[runtime.ts:1–17](../../../mobile/src/business/runtime.ts#L1-L17)共用业务装配无单独日志源。
- 源码：[runtime.mjs:176–214](../../../server/runtime.mjs#L176-L214)无任务执行历史操作。
- 定位：[移动说明:17–26](../../mobile.md#L17-L26)owner 与历史恢复是既有聊天能力，不是日志服务。

## 前置依赖与冲突

- 来源依赖[Managed Deployment 能力记录](../../features/2026-12-05-managed-deployment-capability.md)；按其中已验证的字段、分页、事件推导与归档后可读语义实现，不另造来源模型。
- 任务创建、生命周期和详情管理归 [core/C018（已完成归档）](../../features/2026-12-05-routine-lifecycle-core.md)与 [ui/U144](../ui/2026-12-05-U144-bot-detail-shell-android.md)；本项不重复管理逻辑，缺已有任务来源时不创建测试任务。
- 辅助页面扩展需另批开发，不继承旧 Android 授权或扩后台权限。
- 原生操作、真实目标日志读取分别批准，敏感输出范围明确且不读旧缓存。

## 独立验证

- 成功：合成 Run、`get_session` 与 `agent.message`/Session 事件，分别推导并显示接受、执行中、完成及输出，Run/Deployment/Session 关联可核对。
- 失败：拒绝、任务缺失、日志延迟不伪报完成或确认空历史；`error` 仅按创建 Session 失败展示，不据此把所有运行统一判为失败。
- 边界：验证触发时间倒序与游标分页；重试运行独立保留，归档后历史仍可读，缺时间不造值，字体缩放/前后台恢复保留范围提示。
- 隔离：A→B/任务切换后旧记录不更新新视图，结果不写调试日志。
- mock 仅验证组合推导、显示与只读边界；后续 Android 实际触控、恢复与通信检查另验。
- 真实目标端只读展示、脱敏与 App 内调用行为另批验收；本轮 mock、设备、云均未运行。

## 完成判定

- 只验收 Android 一个任务最近记录，不包含创建/运行/暂停/修改。
- 未按能力记录组合推导，或目标交互未操作时保持阻塞/未验证；不扩大完成范围，也不以 Run 上不存在的状态字段推定阶段。
