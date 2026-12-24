# C174 Android 端 Bot 交付文件卡片与系统保存/分享

日期：2026-12-16
编号：C174
类别：core
目标端：Android 移动端（Expo React Native + App 内共享业务层直连 QCA）
状态：已关闭（Not planned，Issue #89；按 Web 优先零依赖新工作模式冻结为参考 backlog）
Issue：[#89](https://github.com/xjq/qoder-bot/issues/89)
类型：新增
基线：84bb92c5fd2107d63dca5dec86f73c05605d9d31

## 单一目标

在移动共享表现层与 Android App 内业务层实现聊天消息内 Bot 交付文件卡片展示与下载保存/分享交互（点击卡片由 App 内业务层安全拉取至应用缓存后调用 Android 系统保存/分享面板），并完成 Android 自动化与真机/模拟器验收。

## 本次范围与不做

- **本次包含**：
  - **App 内业务层适配**：在 `mobile/src/business/` 接入 C027 共享核心的交付文件消息投影、元数据缓存与受控下载方法，由 App 内业务层直连 QCA 取短时预签名 URL 并将文件流式下载至应用私有缓存目录（清洗文件名，失败/取消清理临时文件，不依赖服务器版 BFF）。
  - **移动端交付文件卡片 UI（React Native）**：在聊天消息列表中渲染 Bot 交付文件卡片（纯文本安全文件名、大小、类型标识、下载/保存按钮与下载中/失败/离线提示），适配窄屏长文件名截断与无障碍标签。
  - **Android 原生保存/分享出口**：下载完成后通过 Expo 原生文件保存/分享能力（如系统保存选择器或 Share Sheet，最终选型在架构设计定案）交由用户保存或转发，不直接向外部暴露 PAT 或云预签名 URL。
  - **独立 fixture 与自动化验证**：补充移动组件单测、业务层独立 fixture 测试与 TypeScript 类型检查。
- **本次不做**：
  - 不在 `mobile/` 复制 `server/` 共享纯核心逻辑（归 [C027](2026-12-16-C027-bot-file-delivery-core.md)）。
  - 不做文件内联预览、图片气泡直出或第三方文档内置阅读器。
  - 不替代 iOS 原生构建与验收（归 [C175](2026-12-16-C175-bot-file-delivery-ios.md)）；不改造 Android 发布签名流水线。

## 现状交叉核验

- **移动端架构**：[移动端文档](../../mobile.md) 与 [Android/iOS 功能文档](../../features/2026-11-29-android-ios.md) 规定 Android 客户端以 Expo 入口与 App 内业务层直连 QCA，维护本地缓存与受保护凭据。
- **代码现状**：[mobile/src/business/types.ts](../../../mobile/src/business/types.ts#L14-L22) 中 `Message` 仅包含 `text`/`images`/`createdAt`，无 Bot 交付文件字段；移动聊天列表组件尚无交付文件卡片与保存/分享逻辑。

## 前置依赖与冲突

- **强依赖**：依赖 [C027 Bot 交付文件共享核心](2026-12-16-C027-bot-file-delivery-core.md) 合入。
- **权限与安全边界**：遵循 Android 作用域存储（Scoped Storage），优先使用系统文档选择器/分享面板，不申请不必要的全盘存储权限；切 Bot/切换 PAT 或退出登录时及时中止下载并清理私有缓存临时文件。

## 独立验证

- **自动化回归**：运行 `npm --prefix mobile test -- --runInBand` 与 `npm --prefix mobile run typecheck`，覆盖交付文件卡片渲染、长/特殊字符文件名、下载成功触发保存/分享、离线/失败提示、取消与 PAT 切换隔离。
- **Android 真机或模拟器验收**：在 Android 真机/模拟器运行应用，验证 Bot 交付文件卡片渲染 → 点击下载并经系统保存/分享落地 → 校验保存文件内容完整 → 断网/失败重试与杀进程重启后历史卡片恢复；本地截图留证（不入库）。
- **验证边界**：Jest 单测、类型检查或 Web/桌面验收不能替代 Android 真机/模拟器验收；Android 通过不代表 iOS 或真实云已验收。本次仅产出候选规划文档，未执行测试。

## 完成判定

移动端完成 Bot 交付文件业务层适配、React Native 卡片与系统保存/分享实现，通过 `mobile` 全量测试与类型检查，并在 Android 真机或模拟器完成端到端验收，即判定 C174 完成。
iOS 验收、应用商店上架或真实云实测不作为本片完成条件。
