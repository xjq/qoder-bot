# C165 iOS 移动端群聊适配与真机/模拟器验收

日期：2026-12-13
编号：C165
类别：core
目标端：iOS 移动端（共享 Expo React Native 表现层与 App 内共享业务层）
状态：部分合入（PR #81，merge `e364ccc`），仅待 iOS 模拟器/真机端到端验收（含 Android 真机 tap 语义复验）；适配切片交付记录见 [2026-12-15-C165-group-chat-ios-slice.md](../../features/2026-12-15-C165-group-chat-ios-slice.md)
Issue：[#65](https://github.com/xjq/qoder-bot/issues/65)（已随 PR #81 合并关闭，剩余验收由本 plan 跟踪）
类型：新增
基线：84bb92c5fd2107d63dca5dec86f73c05605d9d31

## 单一目标

在 iOS 端复用 C022/C023 共享业务层与 C164 移动表现层完成群聊交互适配（安全区、iOS 键盘避让、中文 IME `@` 触发与列表滚动表现），并完成 iOS 模拟器或真机的端到端验收。

## 本次范围与不做

- **本次包含**：
  - **iOS 平台交互适配**：核对并修复 iOS 下 SafeArea 安全区、`KeyboardAvoidingView` 软键盘避让、`@成员` 选择浮层定位、中文输入法组合态与长列表滚动/触控反馈。
  - **iOS 构建与端到端验收**：在 macOS + Xcode 环境下构建并在 iOS 模拟器或真机运行，端到端验证创建群聊、列表区分、多成员对话流与互相 `@` 展示、`@成员` 选择发送、成员增删、打断当前轮与重启缓存恢复，截图本地留证。
- **本次不做**：
  - 不重复实现共享核心逻辑（归 [C022](../../features/2026-12-13-C022-group-chat-bot-core.md)、[C023](../../features/2026-12-13-C023-group-chat-stream-core.md)）或另起一套独立 iOS UI（复用 [C164](../../features/2026-12-14-C164-group-chat-android.md)）。
  - 不包含 TestFlight / App Store 签名分发（归 `D501`/`D502`），不替代 Android 验收。

## 现状交叉核验

- **iOS 现状**：[项目开发指引](../../../AGENTS.md#L11)与[Android/iOS 功能文档](../../features/2026-11-29-android-ios.md)明确 iOS 共享移动表现层与业务层，但尚未单独实施或通过原生构建与运行验收。
- **跨平台验收规则**：Android 测试、APK 构建或 Web 浏览器证据均不能替代 iOS 原生构建与运行验收。

## 前置依赖与冲突

- **强依赖**：依赖 [C022](../../features/2026-12-13-C022-group-chat-bot-core.md)（已合入，#59/PR #73）、[C023](../../features/2026-12-13-C023-group-chat-stream-core.md)（已合入，#60/PR #74） 与 [C164 Android/移动表现层群聊实现](../../features/2026-12-14-C164-group-chat-android.md)（已合入，#64/PR #75，Android 真机验收通过）。
- **环境前置**：iOS 原生构建与端到端验收依赖 macOS + Xcode / iOS 模拟器或真机环境；缺环境时如实标注未验证，不得以 Android 截图或 Jest 测试冒充完成。

## 独立验证

- **自动化回归**：运行 `npm --prefix mobile test -- --runInBand` 与 `npm --prefix mobile run typecheck` 全绿。
- **iOS 模拟器或真机验收**：在 iOS 模拟器/真机启动应用，逐项操作创建群聊 → 列表区分与切换 → 软键盘下 `@成员` 补全与发送 → 自动择员与多成员互相 `@` 回复渲染 → 成员管理 → 打断当前轮 → 杀进程重启恢复；本地截图留证（不入库）。
- **验证边界**：Android 真机通过或 Jest 测试通过均不能替代 iOS 端验收。本次仅产出候选规划文档，未执行测试。

## 完成判定

iOS 端完成群聊平台适配并通过 `mobile` 全量测试、类型检查及 iOS 模拟器或真机端到端验收，即判定 C165 完成。
App Store / TestFlight 分发、其它端验收或真实云实测不作为本片完成条件。
