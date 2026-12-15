# C185 iOS 移动端 Bot Vault 列表查看与绑定管理

日期：2026-12-16
编号：C185
类别：core
目标端：iOS 移动端（Expo React Native + App 内共享业务层直连 QCA）
状态：已发布 Issue（#96，Backlog + blocked，前置 #91 已合入（PR #97），待前置 #95 解锁）
Issue：[#96](https://github.com/xjq/qoder-bot/issues/96)
类型：新增
基线：84bb92c5fd2107d63dca5dec86f73c05605d9d31

## 单一目标

在 iOS 移动端复用共享移动表现层与 App 内业务层（C028 + C184），完成 Bot Vault 列表查看与绑定管理全流程的 iOS 原生适配与真机/模拟器端到端验收。

## 本次范围与不做

- **本次包含**：
  - **iOS 原生兼容与交互核对**：验证 Vault 管理页面/抽屉在 iOS 安全区（SafeArea）、手势返回、触控反馈与长列表滚动下的展示与交互一致，不依赖服务器版 BFF。
  - **iOS 真机或模拟器验收**：在 iOS 真机或模拟器完整走通打开 Bot Vault 管理、加载列表与脱敏摘要、勾选/解绑保存、确认当前聊天零重建、处理冲突/未知核对及切 PAT/重启恢复，本地截图留证。
- **本次不做**：
  - 不重复实现共享核心（归 [C028](../../features/2026-12-16-C028-bot-vault-binding-core.md)）或另写一套独立移动端 UI（复用 [C184](2026-12-16-C184-bot-vault-binding-android.md)）。
  - 不替代 iOS 签名/分发流水线（归 [D501](../deployment/2026-12-05-D501-ios-build.md)–[D503](../deployment/2026-12-05-D503-ios-native-chat.md)）或 Android 验收。

## 现状交叉核验

- **iOS 现状**：[Android/iOS 功能文档](../../features/2026-11-29-android-ios.md)与[项目开发指引](../../../AGENTS.md#L7-L13)明确 iOS 共享移动表现层与业务层但尚未单独实施或验收，Android 验收结论不能替代 iOS。

## 前置依赖与冲突

- **强依赖**：[C028 Bot 绑定 QCA Vault 共享核心](../../features/2026-12-16-C028-bot-vault-binding-core.md) 已合入 master（PR #97，merge `999a56f`）；仍待 [C184 Android/共享移动 UI](2026-12-16-C184-bot-vault-binding-android.md) 合入。
- **环境前置**：需具备 macOS + Xcode / iOS 真机或模拟器环境；缺环境时如实标注未验证，不得以 Jest 或 Android 截图替代。

## 独立验证

- **自动化回归**：运行 `npm --prefix mobile test -- --runInBand` 与 `npm --prefix mobile run typecheck`。
- **iOS 真机或模拟器验收**：在 iOS 真机或模拟器运行应用，逐项操作打开 Bot Vault 管理 → 加载 Vault 列表与摘要 → 勾选/解绑保存 → 返回聊天确认草稿/历史/SSE 无中断 → 验证安全区与手势返回 → 杀进程重启恢复；本地截图留证（不入库）。
- **验证边界**：Jest 合成测试、类型检查或 Android 验收均不能替代 iOS 真机/模拟器验收。本次仅产出候选规划文档，未执行测试。

## 完成判定

iOS 端在 iOS 真机或模拟器完成构建与 Bot Vault 绑定全流程端到端验收，且 `mobile` 自动化测试与类型检查全绿，即判定 C185 完成。
App Store / TestFlight 分发或真实云实测不作为本片完成条件。
