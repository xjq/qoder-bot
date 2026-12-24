# C184 Android 移动端 Bot Vault 列表查看与绑定管理

日期：2026-12-16
编号：C184
类别：core
目标端：Android 移动端（Expo React Native + App 内共享业务层直连 QCA）
状态：已关闭（Not planned，Issue #95；按 Web 优先零依赖新工作模式冻结为参考 backlog）
Issue：[#95](https://github.com/xjq/qoder-bot/issues/95)
类型：新增
基线：84bb92c5fd2107d63dca5dec86f73c05605d9d31

## 单一目标

在移动共享表现层与 Android App 内业务层实现「查看当前 PAT 在 QCA 平台已有 Vault 列表并勾选/解绑当前 Bot 绑定的 Vaults」的原生交互，清晰提示对新会话生效边界，并完成 Android 端测试、类型检查与真机/模拟器验收。

## 本次范围与不做

- **本次包含**：
  - **App 内业务层适配**：在 `mobile/src/business/` 接入 C028 共享核心的 Vault 列表、脱敏凭据元数据、Bot `vaultIds` 更新与未知结果只读核对，保持移动端独立直连 QCA 与本地缓存架构，不依赖服务器版 BFF。
  - **移动端 Vault 管理 UI 与交互（React Native）**：
    - 在当前 Bot 操作菜单/详情入口提供「管理 Vaults」页面或底部抽屉；
    - 展示 Vault 展示名、脱敏凭据摘要与勾选开关，支持分页加载、空态引导（提示先在 QCA 平台配置）、显式保存与在途防重；
    - 明确展示「仅对新建会话生效」提示，处理 OCC 冲突（保留勾选草稿）、未知结果只读核对与失效 `vaultId` 解绑。
  - **独立 fixture 与自动化验证**：补充移动组件测试、业务层独立 fixture 测试与 TypeScript 类型检查。
- **本次不做**：
  - 不在 `mobile/` 复制 `server/` 共享纯核心逻辑（归 [C028](../../features/2026-12-16-C028-bot-vault-binding-core.md)）。
  - 不提供新建/删除 Vault、录入 secret 或 OAuth 授权入口；不提供 MCP server 绑定；不修改创建 Bot 弹窗。
  - 不替代 iOS 原生构建与验收（归 [C185](2026-12-16-C185-bot-vault-binding-ios.md)）；不涉及 Android 发布签名流水线改造。

## 现状交叉核验

- **移动端架构**：[移动端文档](../../mobile.md)与[Android/iOS 功能文档](../../features/2026-11-29-android-ios.md)规定 Android 客户端以 Expo 入口与 App 内业务层直连 QCA、维护本地缓存与受保护凭据。
- **代码现状**：[mobile/src/business/types.ts](../../../mobile/src/business/types.ts#L1-L77) 中 `Bot` 类型仅含 `id`/`name`/`avatar`/`group`/`welcomeEnabled`，尚无 `vaultIds` 与 Vault 元数据类型；移动 UI 尚无 Bot Vault 管理界面。

## 前置依赖与冲突

- **强依赖**：[C028 Bot 绑定 QCA Vault 共享核心](../../features/2026-12-16-C028-bot-vault-binding-core.md) 已合入 master（PR #97，merge `999a56f`）。
- **既有交互与触控兼容**：打开/关闭或保存 Vault 绑定不得重建当前聊天 Session、清空草稿或打断 SSE；适配 Android 窄屏、系统返回键与长列表滚动。

## 独立验证

- **自动化回归**：运行 `npm --prefix mobile test -- --runInBand` 与 `npm --prefix mobile run typecheck`，覆盖 Vault 列表加载与分页、空态、勾选/解绑保存、冲突保留草稿、未知核对、失效 ID 解绑、切 PAT/Bot 隔离及当前会话零重建。
- **Android 真机或模拟器验收**：在 Android 真机/模拟器运行应用，逐项操作打开 Bot Vault 管理 → 加载列表与摘要 → 勾选/解绑并保存 → 返回聊天确认草稿/历史保持 → 模拟冲突与核对 → 杀进程重启后缓存恢复；本地截图留证（不入库）。
- **验证边界**：Jest 合成测试、类型检查或 Web 验收均不能替代 Android 真机/模拟器验收；Android 通过不代表 iOS 或真实云已验收。本次仅产出候选规划文档，未执行测试。

## 完成判定

移动端完成 Vault 业务层适配与 React Native 交互实现，通过 `mobile` 全量测试与类型检查，并在 Android 真机或模拟器完成端到端验收，即判定 C184 完成。
iOS 真机/模拟器验收、应用商店上架或真实云实测不作为本片完成条件。
