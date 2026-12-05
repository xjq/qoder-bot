# C134 Android 单项已配置 Skill 显式调用

日期：2026-12-05
编号：C134
类别：core
目标端：android
状态：候选未批准开发
类型：新增
基线：4ea085f67df86cd69a25f45a05eb805b052e6160

## 单一目标

仅让 Android 用户选择一项已配置 Skill，并显式提交一次调用。
通过 App 内业务入口消费 C006 的真实身份、权限和调用语义，不在选择时执行。

## 本次范围与不做

- 只含单项选择、确认提交及接受/拒绝/未知反馈。
- 不含 Skill CRUD、市场、录制、分享、导入或工具配置修改。
- 不把自然语言、内置工具或自造工具当 Skill 接口，不采用 Forward 替代。
- 不新建 Session 绕过守卫，不离线排队、自动重发或新增后台保活。

## 现状交叉核验

- [内置工具决策](../../features/2026-11-29-file-upload.md#L21-L23)不是 Skill 权威存储或调用来源，且不得自动换旧 Session 工具。
- [会话边界](../../features/2026-11-29-session-lifecycle.md#L20-L28)要求保留旧会话与运行守卫；[移动生命周期](../../features/2026-11-30-multi-platform-architecture.md#L110-L123)不承诺后台常驻。
- [Home 管理入口](../../../mobile/src/screens/HomeScreen.tsx#L281-L315)只有既有创建/选择/管理入口；[创建屏幕](../../../mobile/src/screens/CreateBotScreen.tsx#L58-L71)不是 Skill 选择器。
- [owner 方法](../../../mobile/src/business/owner.ts#L95-L131)仅有既有 Bot/Session 操作，无 Skill；[配置归属](../../../mobile/src/business/owner.ts#L47-L85)需在新操作保留。
- [核心操作](../../../server/runtime.mjs#L176-L214)没有 Skill 入口；[创建体](../../../server/bot-format.mjs#L113-L120)的 toolset 不能替代 Skill 可调用证据。

## 前置依赖与冲突

- 必须先完成并批准 [C006 Skill 来源](2026-12-05-C006-skill-source.md)，证明 Managed 身份的一项已配置 Skill 与执行权限、接受及核对方式。
- 上游尚未确认，是实施门槛；若只有工具或 Forward 来源，保留阻塞而不造新调用工具。
- 获批后走 App 内 owner/业务层与独立 Android fixture；共享逻辑只消费不复制，[唯一 HTTP 契约](../../api-contract.md#L1-L11)仅引用、不冒充 App 内入口。
- 本候选不授权开发、安装或云执行费用；[项目指引](../../../AGENTS.md)和 [只读恢复](../../features/2026-11-29-startup-recovery.md#L11-L16)继续有效。

## 独立验证

- 成功：独立 Android App 内 fixture 提供合成已配置“合同摘要”和可用 Session；触控选择一项零写，明确提交后只调用一次，确认接受后显示已接受而非执行完成。
- 明确拒绝：注入未配置、只有可见权限或会话忙；禁用/拒绝并脱敏提示，不退回任意文本执行、不改工具或自动重试。
- 未知不重发：提交后断网、回执丢失或后台挂起；回前台按 C006 已证方式只读核对，无依据保持待确认，不凭本地取消重发。
- 边界：同名不同身份、无选项、未选择、双点和键盘确认；必须定位真实身份，非法/无权限零写，一次确认不重复。
- 跨 PAT 隔离：合成 A 选择/提交后切 B/Bot B，释放 A 候选与回执；不得复用 A 权限、污染 B 选择或向 B Session 提交。
- Android 原生：批准后实际验证触控、键盘避让、返回取消、旋转、字体缩放、前后台和进程重启，检查脱敏网络业务记录与运行错误。
- 独立 App 内 fixture 只证明本端 UI/入口；真实云调用与执行另取证，Web/iOS、组件测试或 APK 构建不替代 Android 原生验收。
- 本次仅文档，未执行测试、原生预览、安装、真实云或用户数据操作。

## 完成判定

只判定 android 的单项 Skill 选择与显式提交，不含 Skill 管理，不要求其它四端同时通过。
C006 或上游未证时保持阻塞；合成 UI、内置工具和接受回执均不能称云 Skill 执行完成。
