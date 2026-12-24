# C173 macOS 桌面端 Bot 交付文件卡片与原生保存

日期：2026-12-16
编号：C173
类别：core
目标端：macOS 桌面端（Electron 受限 IPC + 受信任业务层）
状态：已关闭（Not planned，Issue #88；按 Web 优先零依赖新工作模式冻结为参考 backlog）
Issue：[#88](https://github.com/xjq/qoder-bot/issues/88)
类型：新增
基线：84bb92c5fd2107d63dca5dec86f73c05605d9d31

## 单一目标

在 macOS 桌面独立客户端中验证并补齐 Bot 交付文件卡片展示与主进程原生保存全链路（共享 C027 核心、C171 文件卡片与 C172 桌面受限保存 IPC），完成 macOS 真实桌面窗口与保存权限验收。

## 本次范围与不做

- **本次包含**：
  - **macOS 平台适配核对**：核对并修复 macOS 下原生保存对话框（`dialog.showSaveDialog`）、文件名清洗（含 `/`、`:`、Unicode 规范化与隐藏点文件处理）及目录写权限失败时的错误提示与不完整临时文件清理。
  - **macOS 构建与真实窗口验收**：在 macOS 真机运行 `desktop` 测试、构建并启动真实 Electron 窗口，端到端验证 Bot 交付文件卡片展示、原生保存、取消保存、离线/失败提示与重启恢复，本地截图留证。
- **本次不做**：
  - 不重复实现共享核心（归 [C027](2026-12-16-C027-bot-file-delivery-core.md)）、前端卡片（归 [C171](2026-12-16-C171-bot-file-delivery-web.md)）或 Windows 桌面验收（归 [C172](2026-12-16-C172-bot-file-delivery-windows.md)）。
  - 不做文件内联预览、自动打开下载文件，也不涵盖 macOS 签名/公证流水线（归部署切片 D301–D303）。

## 现状交叉核验

- **macOS 桌面现状**：[macOS 平台无关切片](../../features/2026-12-12-issue25-macos-platform-independent-slice.md) 记录 macOS 桌面壳已具备平台无关基础，但真机构建与 GUI 验收须在 macOS 真实环境独立完成。
- **跨平台边界**：[项目开发指引](../../../AGENTS.md#L5-L13) 明确 Windows 与 macOS 桌面平台须分别验收，Windows 结果不得外推至 macOS。

## 前置依赖与冲突

- **强依赖**：依赖 [C027 Bot 交付文件共享核心](2026-12-16-C027-bot-file-delivery-core.md)、[C171 Web 交付文件卡片](2026-12-16-C171-bot-file-delivery-web.md) 与 [C172 Windows 桌面端保存链路](2026-12-16-C172-bot-file-delivery-windows.md) 合入。
- **环境边界**：需要 macOS 真机环境执行 GUI 验收；若无 macOS 真机则如实标注未验证，不冒充通过。

## 独立验证

- **自动化回归**：在 macOS 运行 `npm --prefix desktop test` 与 `npm --prefix desktop run build`，补充 macOS 文件名与权限边界用例（如有差异）。
- **macOS 真实桌面窗口验收**：在 macOS 真机启动桌面应用，操作 Bot 交付文件展示 → 原生保存面板写入并核对文件内容 → 取消保存与只读目录写失败提示 → 切换 PAT/重启恢复；检查主/渲染进程日志零异常，本地截图留证（不入库）。
- **验证边界**：单元测试或 Windows 验收不能替代 macOS 真机窗口验收。本次仅产出候选规划文档，未执行测试。

## 完成判定

macOS 桌面端完成平台适配核对、`desktop` 测试与构建全绿，并在 macOS 真实桌面窗口完成端到端文件保存验收，即判定 C173 完成。
Windows、Android、iOS、应用签名公证或真实云实测不作为本片完成条件。
