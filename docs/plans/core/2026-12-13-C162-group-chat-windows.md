# C162 Windows 桌面端群聊交互与真实窗口验收

日期：2026-12-13
编号：C162
类别：core
目标端：Windows 桌面端（Electron 受限 IPC + 受信任业务层）
状态：已发布 Issue（#62，Backlog，待架构设计）
Issue：[#62](https://github.com/xjq/qoder-bot/issues/62)
类型：新增
基线：84bb92c5fd2107d63dca5dec86f73c05605d9d31

## 单一目标

在 Windows 桌面独立客户端中接通群聊全流程（通过受限 IPC 与 preload 访问 C022/C023 共享业务层，复用 C161 Web 表现层），并完成 Windows 真实桌面窗口的端到端验收。

## 本次范围与不做

- **本次包含**：
  - **桌面传输与 preload 联调**：在 `web/src/desktop-transport.js`、`desktop/src/preload.cjs` 与 [desktop/src/ipc.mjs](../../../desktop/src/ipc.mjs) 完整贯通 C022/C023 新增的群聊操作与多成员流帧，确保所有入参、返回与流帧均通过桌面受限白名单与私有字段剥离校验。
  - **桌面打包与运行时回归**：确保 `desktop` 构建将群聊核心模块与 Web 产物正确打入独立运行时，不依赖外部服务器版 BFF。
  - **Windows 桌面单测与真实窗口验收**：在 Windows 真实 Electron 窗口中操作群聊创建、侧栏切换、多成员实时流与 `@成员` 补全、成员管理与打断取消，检查主进程/渲染进程日志无异常，截图本地留证。
- **本次不做**：
  - 不重复实现共享核心逻辑（归 [C022](../../features/2026-12-13-C022-group-chat-bot-core.md)、[C023](../../features/2026-12-13-C023-group-chat-stream-core.md)）或另起一套桌面专用 UI（复用 [C161](../../features/2026-12-14-C161-group-chat-web.md)）。
  - 不替代 macOS 桌面验收（归 [C163](2026-12-13-C163-group-chat-macos.md)）或移动端验收（归 [C164](../../features/2026-12-14-C164-group-chat-android.md)、[C165](2026-12-13-C165-group-chat-ios.md)）；不涉及 Windows 安装包签名或自动更新改造。

## 现状交叉核验

- **桌面端架构**：[桌面端文档](../../desktop.md)与[跨端架构](../../features/2026-11-30-multi-platform-architecture.md)规定桌面渲染进程仅经受限 IPC 与 preload 调用主进程内的共享业务层，禁止直连 HTTP BFF 或暴露 PAT/凭据/原始 SQLite 路径。
- **代码现状**：[desktop/src/ipc.mjs](../../../desktop/src/ipc.mjs#L4-L18) 当前 `BUSINESS` 白名单与流帧校验仅覆盖单聊 Bot、Session 与 Routine，尚无群聊传输通道联调与 Windows GUI 烟测用例。

## 前置依赖与冲突

- **强依赖**：依赖 [C022](../../features/2026-12-13-C022-group-chat-bot-core.md)（已合入，#59/PR #73）、[C023](../../features/2026-12-13-C023-group-chat-stream-core.md)（已合入，#60/PR #74） 与 [C161 Web 群聊交互](../../features/2026-12-14-C161-group-chat-web.md)（已合入，#61/PR #77）。
- **安全边界**：群聊 IPC 通道严禁透传原始上游 `rawResponse`/`description`/PAT 等敏感键；跨 PAT 切换与窗口关闭时必须正确清理群聊流订阅与 abort 信号。

## 独立验证

- **自动化回归**：运行 `npm --prefix desktop test` 与 `npm --prefix desktop run build`，覆盖桌面 IPC 群聊白名单（合法放行、非法字段/超限帧拒绝）、多成员流帧转发、PAT 切换清理与包内运行时验证。
- **Windows 真实桌面窗口验收**：在 Windows 真机启动桌面应用（`npm --prefix desktop start` 或打包产物），验证创建群聊、侧栏区分、`@成员` 补全与发送、多成员流式回复与互相 `@` 展示、成员增删、打断当前轮及退出重启后缓存恢复；检查开发者工具控制台与主进程日志零异常，本地截图留证（不入库）。
- **验证边界**：Web 浏览器验收或单元测试不能替代 Windows 真实窗口验收；Windows 通过不代表 macOS 或真实云已验收。本次仅产出候选规划文档，未执行测试。

## 完成判定

Windows 桌面端完成群聊 IPC/preload 全链路联调、`desktop` 测试与构建全绿，并在 Windows 真实 Electron 窗口完成端到端验收，即判定 C162 完成。
macOS、Android、iOS 或真实云实测不作为本片完成条件。
