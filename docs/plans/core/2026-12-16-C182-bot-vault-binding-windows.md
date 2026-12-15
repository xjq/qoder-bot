# C182 Windows 桌面端 Bot Vault 绑定交互与真实窗口验收

日期：2026-12-16
编号：C182
类别：core
目标端：Windows 桌面端（Electron 受限 IPC + 受信任业务层）
状态：已发布 Issue（#93，Backlog + blocked，前置 #91 已合入（PR #97），待前置 #92 解锁）
Issue：[#93](https://github.com/xjq/qoder-bot/issues/93)
类型：新增
基线：84bb92c5fd2107d63dca5dec86f73c05605d9d31

## 单一目标

在 Windows 桌面独立客户端中接通 Bot Vault 列表查看与绑定管理全流程（通过受限 IPC 与 preload 访问 C028 共享业务层，复用 C181 Web 表现层），并完成 Windows 真实桌面窗口的端到端验收。

## 本次范围与不做

- **本次包含**：
  - **桌面传输与 preload 联调**：在 `web/src/desktop-transport.js`、`desktop/src/preload.cjs` 与 [desktop/src/ipc.mjs](../../../desktop/src/ipc.mjs) 完整贯通 C028 新增的 Vault 列表、脱敏凭据元数据、Bot 绑定更新与只读核对方法，确保全部入参、返回均通过桌面受限白名单与 `PRIVATE_KEYS` 脱敏剥离校验。
  - **桌面打包与运行时回归**：确保 `desktop` 构建将 Vault 核心模块与 Web 产物正确打入独立运行时，不依赖外部服务器版 BFF。
  - **Windows 桌面单测与真实窗口验收**：在 Windows 真实 Electron 窗口中操作打开 Bot Vault 管理、查看列表、勾选绑定/解绑、验证冲突/核对与当前聊天不重建，检查主进程/渲染进程日志无异常与无敏感键泄漏，截图本地留证。
- **本次不做**：
  - 不重复实现共享核心逻辑（归 [C028](../../features/2026-12-16-C028-bot-vault-binding-core.md)）或另起一套桌面专用 UI（复用 [C181](2026-12-16-C181-bot-vault-binding-web.md)）。
  - 不替代 macOS 桌面验收（归 [C183](2026-12-16-C183-bot-vault-binding-macos.md)）或移动端验收（归 [C184](2026-12-16-C184-bot-vault-binding-android.md)、[C185](2026-12-16-C185-bot-vault-binding-ios.md)）；不涉及 Windows 安装包签名或自动更新改造。

## 现状交叉核验

- **桌面端架构**：[桌面端文档](../../desktop.md)与[跨端架构](../../features/2026-11-30-multi-platform-architecture.md)规定桌面渲染进程仅经受限 IPC 与 preload 调用主进程内的共享业务层，禁止直连 HTTP BFF 或暴露 PAT/凭据/原始 SQLite 路径。
- **代码现状**：[desktop/src/ipc.mjs](../../../desktop/src/ipc.mjs#L4-L29) 当前 `BUSINESS` 白名单仅覆盖单聊 Bot、Session 与 Routine，且 `PRIVATE_KEYS` 严格拦截 `credentials?`/`token` 等私有键，尚无 Vault 传输通道联调与 Windows GUI 烟测用例。

## 前置依赖与冲突

- **强依赖**：[C028 Bot 绑定 QCA Vault 共享核心](../../features/2026-12-16-C028-bot-vault-binding-core.md) 已合入 master（PR #97，merge `999a56f`）；仍待 [C181 Web 端 Bot Vault 管理](2026-12-16-C181-bot-vault-binding-web.md) 合入。
- **安全边界**：Vault IPC 通道严禁放宽 `PRIVATE_KEYS` 防护，严禁透传上游 `token`/`access_token`/`rawResponse`/`description`/PAT 等敏感键；跨 PAT 切换与窗口关闭时必须正确中止在途请求。

## 独立验证

- **自动化回归**：运行 `npm --prefix desktop test` 与 `npm --prefix desktop run build`，覆盖桌面 IPC Vault 白名单（合法放行、非法字段/敏感键拒绝）、脱敏返回校验、PAT 切换清理与包内运行时验证。
- **Windows 真实桌面窗口验收**：在 Windows 真机启动桌面应用（`npm --prefix desktop start` 或打包产物），验证查看 Vault 列表、勾选/解绑保存、生效提示、当前会话/草稿保持、冲突与未知核对及重启后缓存恢复；检查开发者工具控制台与主进程日志零异常，本地截图留证（不入库）。
- **验证边界**：Web 浏览器验收或单元测试不能替代 Windows 真实窗口验收；Windows 通过不代表 macOS 或真实云已验收。本次仅产出候选规划文档，未执行测试。

## 完成判定

Windows 桌面端完成 Vault IPC/preload 全链路联调、`desktop` 测试与构建全绿，并在 Windows 真实 Electron 窗口完成端到端验收，即判定 C182 完成。
macOS、Android、iOS 或真实云实测不作为本片完成条件。
