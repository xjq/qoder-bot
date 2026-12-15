# C163 macOS 桌面端群聊交互与真实窗口验收

日期：2026-12-13
编号：C163
类别：core
目标端：macOS 桌面端（Electron 受限 IPC + 受信任业务层）
状态：部分合入（PR #82，merge `58fb56d`），仅待 macOS 真机端到端验收（真实窗口群聊全流程、中文/日文 IME、Cmd 快捷键、Dock activate 恢复、`data-mac` 布局、滚动锚定、未签名 universal zip 安装与 Gatekeeper）；核验切片交付记录见 [2026-12-15-C163-group-chat-macos-slice.md](../../features/2026-12-15-C163-group-chat-macos-slice.md)
Issue：[#63](https://github.com/xjq/qoder-bot/issues/63)（已随 PR #82 合并关闭，剩余真机验收由本 plan 跟踪）
类型：新增
基线：84bb92c5fd2107d63dca5dec86f73c05605d9d31

## 单一目标

在 macOS 桌面独立客户端中验证并交付群聊全流程（复用 C022/C023 共享业务层、C161 Web 表现层与 C162 桌面受限 IPC 联调），补齐 macOS 平台适配（快捷键/输入法 `@` 触发兼容性等）并完成 macOS 真实桌面窗口的端到端验收。

## 本次范围与不做

- **本次包含**：
  - **macOS 平台交互适配**：核对并修复 macOS 下群聊 `@成员` 弹窗与中文/日文 IME 组合输入（composition）兼容性、快捷键与窗口焦点、滚动及原生菜单栏协同表现。
  - **macOS 独立构建与真实窗口验收**：在 macOS 真实机器运行 `desktop` 构建与 Electron 桌面窗口，端到端验证群聊创建、侧栏展示、多成员对话流与互相 `@` 展示、`@成员` 补全、成员管理、打断取消及退出重启恢复，截图本地留证。
- **本次不做**：
  - 不重复实现共享核心逻辑（归 [C022](../../features/2026-12-13-C022-group-chat-bot-core.md)、[C023](../../features/2026-12-13-C023-group-chat-stream-core.md)）或另建桌面 UI（复用 [C161](../../features/2026-12-14-C161-group-chat-web.md)）。
  - 不覆盖 macOS 正式代码签名与公证（归 `D302`），不替代 Windows 或移动端验收。

## 现状交叉核验

- **macOS 桌面现状**：[macOS 平台无关切片](../../features/2026-12-12-issue25-macos-platform-independent-slice.md)已合入原生菜单与未签名 universal zip 资产段，但 macOS 真机构建与 GUI 验收本身仍待 macOS 环境执行（`D301`/`D303`）。
- **跨平台验收规则**：[项目开发指引](../../../AGENTS.md#L5-L13)明确桌面平台须分别验证 Windows 与 macOS，源码共用或 Windows 验收通过不得冒充 macOS 已验收。

## 前置依赖与冲突

- **强依赖**：依赖 [C022](../../features/2026-12-13-C022-group-chat-bot-core.md)（已合入，#59/PR #73）、[C023](../../features/2026-12-13-C023-group-chat-stream-core.md)（已合入，#60/PR #74）、[C161](../../features/2026-12-14-C161-group-chat-web.md)（已合入，#61/PR #77） 及 [C162 桌面受限 IPC 联调](../../features/2026-12-15-C162-group-chat-windows.md)（已合入，#62/PR #79）。
- **环境前置**：真实窗口验收依赖可用的 macOS 真机环境；无 macOS 机器时不得以 Windows 截图或 CI 打包代替验收结论。

## 独立验证

- **自动化回归**：在 macOS 环境运行 `npm --prefix desktop test` 与 `npm --prefix desktop run build`，确认全部测试通过且产物可在 macOS 独立启动。
- **macOS 真实桌面窗口验收**：在 macOS 真机窗口中操作创建群聊、侧栏切换、IME 状态下输入 `@成员` 补全与发送、多成员流式回复与互相 `@` 展示、成员管理、打断当前轮与重启缓存恢复；检查控制台与主进程日志零异常，本地截图留证（不入库）。
- **验证边界**：Windows 桌面验收、Web 浏览器验收或 macOS 无头构建均不能替代 macOS 真实窗口验收。本次仅产出候选规划文档，未执行测试。

## 完成判定

macOS 桌面端完成群聊交互适配与 `desktop` 测试/构建全绿，并在 macOS 真实 Electron 窗口完成端到端验收，即判定 C163 完成。
macOS 代码签名/公证、其它端验收或真实云实测不作为本片完成条件。
