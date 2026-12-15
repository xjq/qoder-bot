# C183 macOS 桌面端 Bot Vault 绑定交互与真实窗口验收

日期：2026-12-16
编号：C183
类别：core
目标端：macOS 桌面端（Electron 受限 IPC + 受信任业务层）
状态：已发布 Issue（#94，Backlog + blocked，前置 #91 已合入（PR #97），待前置 #92/#93 解锁）
Issue：[#94](https://github.com/xjq/qoder-bot/issues/94)
类型：新增
基线：84bb92c5fd2107d63dca5dec86f73c05605d9d31

## 单一目标

在 macOS 桌面独立客户端中验证 Bot Vault 列表查看与绑定管理全流程（通过受限 IPC 与 preload 访问 C028 共享业务层，复用 C181 Web 表现层），并完成 macOS 真实桌面窗口的端到端验收。

## 本次范围与不做

- **本次包含**：
  - **macOS 桌面运行时验证**：确认 macOS 打包与本地启动正确加载 C028 共享核心、受限 IPC 白名单与 C181 Web 表现层，不依赖外部服务器版 BFF。
  - **macOS 真实桌面窗口验收**：在 macOS 真机 Electron 窗口中操作打开 Bot Vault 管理、查看列表、勾选/解绑保存、验证生效边界提示、键盘快捷键（Cmd/Esc 等）与原生菜单兼容、当前聊天不重建及重启恢复；检查主进程/渲染进程日志无异常，本地截图留证。
- **本次不做**：
  - 不重复实现共享核心（归 [C028](../../features/2026-12-16-C028-bot-vault-binding-core.md)）或另起桌面专用 UI（复用 [C181](2026-12-16-C181-bot-vault-binding-web.md)）。
  - 不替代 Windows 桌面验收（归 [C182](2026-12-16-C182-bot-vault-binding-windows.md)）或 macOS 正式签名/公证发布流程（归 [D301](../deployment/2026-12-05-D301-macos-build.md)–[D303](../deployment/2026-12-05-D303-macos-native-smoke.md)）。

## 现状交叉核验

- **macOS 桌面现状**：[macOS 平台无关切片归档](../../features/2026-12-12-issue25-macos-platform-independent-slice.md)已合入原生菜单与构建通道，但 macOS 真实窗口与原生烟测仍须在 macOS 真机独立验收。
- **跨端验收原则**：[项目开发指引](../../../AGENTS.md#L7-L13)明确桌面平台须分别验证 Windows 与 macOS，Windows 验收结论不可外推替代 macOS。

## 前置依赖与冲突

- **强依赖**：[C028](../../features/2026-12-16-C028-bot-vault-binding-core.md) 已合入 master（PR #97，merge `999a56f`）；仍待 [C181](2026-12-16-C181-bot-vault-binding-web.md) 及桌面 IPC 联调（[C182](2026-12-16-C182-bot-vault-binding-windows.md)）合入。
- **环境前置**：需具备 macOS 真机环境运行 Electron 窗口；缺环境时如实标注未验证，不得以单元测试或 Windows 截图替代。

## 独立验证

- **自动化回归**：在 macOS 环境运行 `npm --prefix desktop test` 与 `npm --prefix desktop run build`。
- **macOS 真实桌面窗口验收**：在 macOS 真机启动桌面应用，逐项验证打开 Bot Vault 管理 → 加载 Vault 列表与脱敏摘要 → 勾选/解绑保存 → 验证当前会话/草稿/SSE 无中断 → 验证冲突/未知核对与 PAT 切换隔离 → 重启恢复；本地截图留证（不入库）。
- **验证边界**：Windows 桌面验收或 Web 浏览器验收不能替代 macOS 真机窗口验收。本次仅产出候选规划文档，未执行测试。

## 完成判定

macOS 桌面端在 macOS 真机完成测试、构建与真实 Electron 窗口端到端验收，且主进程/渲染进程日志零异常与零敏感键泄漏，即判定 C183 完成。
macOS 应用签名公证、真实云实测或移动端验收不作为本片完成条件。
