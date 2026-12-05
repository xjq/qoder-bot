# C135 iOS 单项已配置 Skill 显式调用

日期：2026-12-05
编号：C135
类别：core
目标端：ios
状态：候选未批准开发
类型：新增
基线：4ea085f67df86cd69a25f45a05eb805b052e6160

## 单一目标

仅让 iOS 用户选择一项已配置 Skill，并显式提交一次调用。
调用身份、配置归属及授权语义消费 C006，选中或打开入口不执行 Skill。

## 本次范围与不做

- 只含一项选择、明确提交与本端接受/拒绝/未知状态。
- 不含 CRUD、市场、录制、分享、导入或改写 Agent 工具权限。
- 不自造调用工具，不将内置工具或聊天提示视作 Skill 来源。
- 不新建 Session 绕过守卫，不自动重发、离线排队或新增后台常驻权限。

## 现状交叉核验

- [正式工具规则](../../features/2026-11-29-file-upload.md#L21-L23)批准的是内置 toolset，不证明 Skill 已配置可调用，也不授权更改旧 Session 快照。
- [会话规则](../../features/2026-11-29-session-lifecycle.md#L20-L28)保留旧会话并遵守运行守卫；[原生生命周期](../../features/2026-11-30-multi-platform-architecture.md#L110-L123)不承诺后台 SSE 常驻。
- [移动 Home](../../../mobile/src/screens/HomeScreen.tsx#L281-L315)为既有 Bot 入口；[创建屏幕](../../../mobile/src/screens/CreateBotScreen.tsx#L58-L71)无 Skill 选择，共用源码不等于 iOS 已接入。
- [App 内 owner](../../../mobile/src/business/owner.ts#L95-L131)没有 Skill 方法；[共享核心](../../../server/runtime.mjs#L176-L214)也无 Skill 操作，不能让 UI 任意发方法名补齐。
- [iOS 平台现状](../../features/2026-11-30-multi-platform-architecture.md#L24-L30)尚无独立应用链路验收，Android 证据不可替代。

## 前置依赖与冲突

- 先完成并批准 [C006 Skill 来源取证](2026-12-05-C006-skill-source.md)，证实 Managed 配置的一项 Skill、真实身份、执行权限与接受/核对语义。
- 上游尚未确认，是实施门槛；只有 Forward 或内置工具来源时保留阻塞，不切身份、不造工具。
- 获批能力经 App 内 owner/业务层，独立 iOS fixture 验入口；业务逻辑只消费，[唯一 HTTP 契约](../../api-contract.md#L1-L11)只引用、不复制 App 内字段表。
- 本候选不批准开发、macOS/Xcode、签名安装或云费用；[项目指引](../../../AGENTS.md)及 [只读恢复](../../features/2026-11-29-startup-recovery.md#L11-L16)仍适用。

## 独立验证

- 成功：独立 iOS App 内 fixture 给出合成已配置“合同摘要”和可用 Session；原生选择零写，明确确认只提交一次，接受回执后显示接受状态而非执行完成。
- 明确拒绝：注入未配置、无调用权或会话忙；禁用/拒绝并脱敏提示，不转任意文本执行、不改工具、不自动重试。
- 未知不重发：提交后丢失回执或系统挂起；回前台仅按 C006 已证方式只读核对，无依据保持未知，不按相似回复猜成功。
- 边界：同名不同身份、只读可见但不能调用、无选择、连续触控与键盘确认；身份/权限未确认零写，一次显式确认不重复。
- 跨 PAT 隔离：合成 A 选择/提交后切 B，释放 A 候选和回执；旧 Skill 权限、提示和接受状态不进入 B，也不提交到 B Session。
- iOS 原生：批准后实际验证安全区、触控、键盘、字体缩放、返回取消、后台挂起和重启恢复，检查脱敏业务网络记录及运行错误。
- 独立 fixture 仅证明 iOS UI/入口；真实云与原生分别另取证，Android/Web、组件测试或构建结果不能替代。
- 本次仅文档，测试、原生启动、签名安装、真实云和用户数据操作未执行。

## 完成判定

仅判定 ios 的单项 Skill 显式提交，不包含 Skill 管理，也不要求五端全通过。
C006 或上游未落实时阻塞；共用源码、合成 UI 或接受回执不代表云 Skill 执行完成或 iOS 原生已验收。
