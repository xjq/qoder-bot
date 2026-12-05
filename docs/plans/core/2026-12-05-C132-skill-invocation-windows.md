# C132 Windows 单项已配置 Skill 显式调用

日期：2026-12-05
编号：C132
类别：core
目标端：windows
状态：候选未批准开发
类型：新增
基线：4ea085f67df86cd69a25f45a05eb805b052e6160

## 单一目标

仅让 Windows 用户选择一项已配置 Skill，并显式提交一次已获授权的调用。
选择与呈现归本端，身份、权限与调用来源统一消费 C006。

## 本次范围与不做

- 只包含单项选择、提交及接受/拒绝/未知反馈，选择不自动执行。
- 不含 CRUD、市场、录制、导入、分享或修改 Agent 工具权限。
- 不将内置工具、提示词或自造工具当 Skill 来源，不切换 Forward 身份。
- 不新建 Session 绕过守卫，不自动重发，不开放任意 IPC 或 renderer 云直连。

## 现状交叉核验

- [正式工具规则](../../features/2026-11-29-file-upload.md#L21-L23)是内置 toolset 决策，不等于 Skill 已接入；旧 Session 不自动换工具。
- [会话边界](../../features/2026-11-29-session-lifecycle.md#L20-L28)要求保留旧会话并遵守运行守卫；[恢复规则](../../features/2026-11-29-startup-recovery.md#L11-L16)不自动发送。
- [桌面业务架构](../../features/2026-11-30-multi-platform-architecture.md#L74-L88)要求固定 IPC、来源校验及窗口生命周期，不允许 renderer 自行调用 QCA。
- [IPC 方法表](../../../desktop/src/ipc.mjs#L4-L12)只有既有 Bot/Session 能力，无 Skill；[来源与 revision 校验](../../../desktop/src/ipc.mjs#L220-L256)是后续入口必须保留的边界。
- [共享 UI Composer](../../../web/src/components/Composer.jsx#L7-L21)没有 Skill 选择授权；[核心](../../../server/runtime.mjs#L176-L214)也未接入 Skill 操作。

## 前置依赖与冲突

- 先完成并批准 [C006 Skill 来源](2026-12-05-C006-skill-source.md)，取证 Managed 配置归属、真实身份、可调用权限及接受/核对语义。
- 上游尚未确认，是实施门槛；只有工具或 Forward 能力时保留阻塞，不新增自造执行工具。
- 后续批准后走固定 IPC 业务入口及独立 Windows fixture；共享业务不在桌面复制，[唯一 HTTP 契约](../../api-contract.md#L1-L11)只引用，不伪装 IPC 为 HTTP。
- 本片不批准开发、安装、真实云或费用；权限与数据边界仍按 [项目指引](../../../AGENTS.md)执行。

## 独立验证

- 成功：独立 Windows IPC fixture 提供一项合成已配置“合同摘要”与可用 Session；可见桌面选中零写，明确提交只调用一次，确认接受后显示接受状态而非执行完成。
- 明确拒绝：注入未配置、无权限、会话忙或非法来源；受限入口拒绝并脱敏提示，不改工具、不换通道或自动重试。
- 未知不重发：IPC 提交后断回执或关闭窗口；恢复只按 C006 已证方式核对，无依据则保持未知，不凭本地取消或模型回复重发。
- 边界：同名不同身份、只读可见不可执行、无选择、连续点击与输入法确认；错误身份零写，一次显式提交不重复。
- 跨 PAT 隔离：合成 PAT A 选择/提交后切 B，释放 A 候选或回执；旧 Skill 权限和结果不能污染 B，也不向 B Session 重放。
- Windows 原生：批准后在可见应用操作选择、确认、取消、关闭窗口再开与退出恢复，检查控制台和 IPC 记录，证明无业务 HTTP BFF 依赖。
- 独立 IPC fixture 仅证明 Windows UI/入口；真实云执行证据另取，Web/macOS 交互或测试不能替代 Windows 原生验收。
- 本次仅文档核验，测试、原生预览、安装、真实云和用户数据操作未执行。

## 完成判定

只判定 windows 的单项选择与显式调用片，不含 Skill 管理，不要求其它四端同时通过。
C006 或上游未落实时保持阻塞；工具存在、UI fixture 和接受回执不能证明云 Skill 执行完成。
