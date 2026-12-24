# C175 iOS 端 Bot 交付文件卡片与系统保存/分享

日期：2026-12-16
编号：C175
类别：core
目标端：iOS 移动端（Expo React Native + App 内共享业务层直连 QCA）
状态：已关闭（Not planned，Issue #90；按 Web 优先零依赖新工作模式冻结为参考 backlog）
Issue：[#90](https://github.com/xjq/qoder-bot/issues/90)
类型：新增
基线：84bb92c5fd2107d63dca5dec86f73c05605d9d31

## 单一目标

在 iOS 客户端中复用移动共享表现层与 App 内业务层，验证并补齐 Bot 交付文件卡片展示、流式下载至沙箱缓存及调用 iOS 系统 Share Sheet / “存储到文件” 的完整体验，完成 iOS 模拟器/真机验收。

## 本次范围与不做

- **本次包含**：
  - **iOS 平台适配核对**：核对并修复 iOS 下文件 UTI/MIME 映射、沙箱临时缓存清理、Share Sheet（`UIActivityViewController`）弹出定位（含大屏/横竖屏）及“存储到文件”交互。
  - **iOS 自动化与真机/模拟器验收**：在 macOS + Xcode 环境下运行 `mobile` 测试、类型检查与 iOS 模拟器/真机端到端验收，验证交付文件卡片渲染、下载、保存至「文件」App、失败/离线提示与重启恢复，本地截图留证。
- **本次不做**：
  - 不重复实现共享核心（归 [C027](2026-12-16-C027-bot-file-delivery-core.md)）或重复编写移动通用卡片与业务层（复用 [C174](2026-12-16-C174-bot-file-delivery-android.md)）。
  - 不做文件内联预览或 QuickLook 内嵌渲染；不涵盖 iOS 签名/TestFlight/App Store 分发（归部署切片 D501–D503）。

## 现状交叉核验

- **iOS 现状**：[Android/iOS 功能文档](../../features/2026-11-29-android-ios.md) 明确 iOS 共享移动表现层与 App 内业务层，但须在 iOS 环境单独构建与验收，不能以 Android 结果替代。

## 前置依赖与冲突

- **强依赖**：依赖 [C027 Bot 交付文件共享核心](2026-12-16-C027-bot-file-delivery-core.md) 与 [C174 Android 端移动实现](2026-12-16-C174-bot-file-delivery-android.md) 合入。
- **环境边界**：iOS 模拟器/真机验收需要 macOS + Xcode 环境；缺少环境时如实标注未验证，不冒充通过。

## 独立验证

- **自动化回归**：运行 `npm --prefix mobile test -- --runInBand` 与 `npm --prefix mobile run typecheck`，补充 iOS 平台适配差异用例（如有）。
- **iOS 模拟器/真机验收**：在 iOS 模拟器或真机运行应用，验证 Bot 交付文件卡片显示 → 点击下载并拉起系统 Share Sheet → 保存至「文件」App 并核对内容 → 取消分享、断网/失败提示与重启恢复；本地截图留证（不入库）。
- **验证边界**：Jest 测试或 Android 验收不能替代 iOS 模拟器/真机验收。本次仅产出候选规划文档，未执行测试。

## 完成判定

iOS 端完成平台适配核对、`mobile` 测试与类型检查全绿，并在 iOS 模拟器或真机完成端到端文件保存/分享验收，即判定 C175 完成。
Android 验收、App Store 分发或真实云实测不作为本片完成条件。
