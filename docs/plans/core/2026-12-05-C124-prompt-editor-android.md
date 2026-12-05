# C124 Android 已存在 Bot 职责正文编辑提交

日期：2026-12-05
编号：C124
类别：core
目标端：android
状态：候选未批准开发
类型：新增
基线：4ea085f67df86cd69a25f45a05eb805b052e6160

## 单一目标

仅让 Android 用户编辑并显式提交一个已存在 Bot 的职责正文。
通过 App 内业务入口消费 C005，不在原生屏幕重写正文更新与版本核对逻辑。

## 本次范围与不做

- 只包含正文编辑稿、提交及拒绝/未知/确认的 Android 状态。
- 不编辑模型、上下文、工具或其它 Bot 元数据，不改创建 Bot 固定正文。
- 不新建 Session、不重置历史、不自动发送消息让旧快照换职责。
- 不直连 UI 云 API、不读取已保存 PAT，不新增后台保活或数据库权限。

## 现状交叉核验

- [固定正文政策](../../features/2026-11-29-system-prompt.md#L11-L16)禁止编辑/预览并保留旧 Session 快照，新增编辑入口必须先获政策修订批准。
- [默认模型](../../features/2026-11-29-default-model.md#L11-L15)和 [Bot 创建](../../features/2026-11-29-bot-creation.md#L11-L17)未开放职责或模型选择；[会话规则](../../features/2026-11-29-session-lifecycle.md#L20-L28)保护既有历史。
- [创建屏幕](../../../mobile/src/screens/CreateBotScreen.tsx#L58-L71)只有名字与头像；[移动正文](../../../mobile/src/business/prompt.ts#L1)复用固定模板，不是职责编辑源。
- [Home 创建调用](../../../mobile/src/screens/HomeScreen.tsx#L128-L144)仍用固定正文；[配置变化](../../../mobile/src/screens/HomeScreen.tsx#L93-L97)关闭旧管理视图，但不能据此推定新功能回执隔离已实现。
- [App 内 owner](../../../mobile/src/business/owner.ts#L95-L121)无正文读改方法；[共享核心](../../../server/runtime.mjs#L190-L214)与 [Bot 投影](../../../server/bot-format.mjs#L78-L85)也无原文/版本能力。
- [移动边界](../../features/2026-11-30-multi-platform-architecture.md#L110-L123)要求原生生命周期独立验证，后台挂起不是云任务停止。

## 前置依赖与冲突

- 必须先批准固定提示词修订及 [C005 正文读改核心](2026-12-05-C005-prompt-update-core.md)，本文不授权新增屏幕或业务方法。
- 上游版本与旧 Session 快照语义尚未确认，是实施门槛；不靠重建会话绕过政策。
- 后续走 App 内 owner/业务层，独立 Android fixture 消费核心结果；[HTTP 契约](../../api-contract.md#L1-L11)仅引用，不复制字段或将 App 内入口写成 BFF。
- 原生环境/安装及真实云资源费用另批；[项目指引](../../../AGENTS.md)与 [只读恢复](../../features/2026-11-29-startup-recovery.md#L11-L16)继续适用。

## 独立验证

- 成功：独立 Android App 内 fixture 提供 Bot A 原文与旧 Session；编辑“仅分析合同”并点提交一次，确认后展示保存状态，原 Session 标识、历史、快照不变，创建和发送为零。
- 明确拒绝：注入版本冲突或权限拒绝；原屏幕保留稿件并提示拒绝，不覆盖、不自动重试或修改其它配置。
- 未知不重发：提交后断网、挂起或丢失回执；回前台仅按 C005 只读核对，不能因为本地中断就再次写入。
- 边界：空稿、获批长度上限、双点、键盘组合输入与返回取消；非法输入不提交，取消编辑零写，一次提交不重复。
- 跨 PAT 隔离：合成 A 在途时切 B/Bot B，释放 A 回执；旧稿、原文和错误不进入 B，不提交到 B 业务上下文。
- Android 原生：批准后实际验证触控、键盘遮挡、旋转、字体缩放、前后台和杀进程后只读恢复，检查脱敏业务网络记录及运行错误。
- 独立 App 内 fixture 仅证明 Android UI/入口；原生交互和真实云另验，APK 构建、Web 或 iOS 结果不能替代。
- 本次仅文档，未执行原生预览、测试、安装、真实云或用户数据操作。

## 完成判定

只判定 android 的正文编辑提交片，不以五端通过作为本片完成条件。
政策、C005 或上游未确认时保留阻塞；不宣称已有会话已换职责或 Android 已通过完整原生验收。
