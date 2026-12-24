# C181 Web 端 Bot Vault 列表查看与绑定管理

日期：2026-12-16
编号：C181
类别：core
目标端：Web（服务器版浏览器界面；同时作为桌面壳复用的前端源码，但桌面验收归 C182/C183）
状态：已关闭（Not planned，Issue #92；按 Web 优先零依赖新工作模式冻结为参考 backlog）
Issue：[#92](https://github.com/xjq/qoder-bot/issues/92)
类型：新增
基线：84bb92c5fd2107d63dca5dec86f73c05605d9d31

## 单一目标

在服务器版 Web 界面为每个已存在 Bot 提供「查看 QCA 平台已有 Vault 列表（含脱敏摘要）并勾选/解绑当前 Bot 使用的 Vaults」的端到端交互，清晰提示对新会话生效的边界，不改动既有聊天会话或创建 Bot 弹窗。

## 本次范围与不做

- **本次包含**：
  - **Bot Vault 管理入口**：在当前 Bot 头部菜单或侧栏 Bot 三点菜单（或与既有 Bot 配置入口一致的弹窗/抽屉）提供「管理 Vaults」入口，打开后加载当前 PAT 下 QCA 平台已有的 Vault 列表（支持分页加载）及当前 Bot 已绑定的 `vaultIds`。
  - **只读元数据与勾选保存**：展示每个 Vault 的展示名、标识与脱敏凭据摘要（如条目数、认证类型、关联 `mcp_server_url`，绝不展示任何 secret/token），支持勾选/取消勾选并显式保存，保存期间防重复提交。
  - **生效边界与异常反馈**：
    - 明确提示「Vault 变更仅对新建会话生效，不会重置当前对话」；
    - 清晰区分空态（QCA 平台暂无可用 Vault，提示先在 QCA 平台配置）、加载失败、OCC 版本冲突（保留用户勾选草稿不覆盖）与未知结果只读核对入口；
    - 已绑定但不在当前列表中的失效 `vaultId` 如实标记为未知/已移除并允许用户主动解绑。
  - **独立 HTTP fixture 与回归**：在 `web/src/mocks/` 补充 Vault 列表与绑定更新独立 fixture，补齐 Web 单测与 mock 边界校验。
- **本次不做**：
  - 不在 Web 端复制共享核心逻辑（归 [C028](../../features/2026-12-16-C028-bot-vault-binding-core.md)）或直连 QCA API。
  - 不提供新建/删除 Vault、录入 token/secret 或 OAuth 授权入口；不提供 MCP server 选择或配置（留待后续 MCP 候选）。
  - 不修改创建 Bot 弹窗（维持仅名字与可选头像）；不自动新建或打断当前聊天 Session。
  - 不替代 Windows/macOS 桌面真实窗口验收（归 [C182](2026-12-16-C182-bot-vault-binding-windows.md)、[C183](2026-12-16-C183-bot-vault-binding-macos.md)）或移动端原生实现（归 [C184](2026-12-16-C184-bot-vault-binding-android.md)、[C185](2026-12-16-C185-bot-vault-binding-ios.md)）。

## 现状交叉核验

- **Web 架构与传输定位**：[Web 前端文档](../../web.md)规定浏览器仅经 BFF HTTP 契约访问共享核心，不直连 QCA。
- **现有组件现状**：[web/src/App.jsx](../../../web/src/App.jsx)、`BotSidebar.jsx` 与现有弹窗仅覆盖创建、重命名、分组移动与归档，尚无 Vault 列表加载与绑定管理交互；[U141 Bot 详情壳](../ui/2026-12-05-U141-bot-detail-shell-web.md) 仍为候选，本片以独立轻量弹窗/抽屉承载，不强阻塞于 U141。

## 前置依赖与冲突

- **强依赖**：[C028 Bot 绑定 QCA Vault 共享核心](../../features/2026-12-16-C028-bot-vault-binding-core.md) 已合入 master（PR #97，merge `999a56f`），共享核心与 BFF 契约 v19 已就绪。
- **既有交互保护**：打开/关闭 Vault 弹窗或保存绑定不得重建当前 Session、清除草稿、打断运行中的 SSE 流或破坏 Bot 重命名/分组/归档交互；切 PAT 或切 Bot 时立即丢弃旧弹窗请求与迟到回执。
- **安全渲染**：Vault 名称与 `mcp_server_url` 必须按纯文本安全渲染，禁止 HTML/脚本注入，DOM 与控制台日志不得出现任何凭据原文。

## 独立验证

- **单测与构建**：运行 `npm --prefix web test -- --run`、`npm --prefix web run build` 与 mock 边界校验，覆盖 Vault 列表加载与分页、空态、勾选/解绑保存、防重复提交、OCC 冲突保留草稿、未知结果只读核对、失效 `vaultId` 解绑、切 PAT/Bot 隔离、XSS 纯文本渲染及当前会话零重建。
- **真实浏览器端到端验收**：在真实浏览器打开本地 Web 预览（独立 mock/合成上游或获批真实云），逐项操作打开 Bot Vault 管理 → 加载 Vault 列表与摘要 → 勾选并保存 → 确认当前聊天草稿/历史/SSE 无变化 → 模拟冲突与未知核对 → 切换 PAT/Bot 验证隔离；检查控制台零报错与网络请求符合契约，本地截图留证（不入库）。
- **验证边界**：浏览器验收通过仅证明 Web 端达标，不能外推替代 Windows/macOS 桌面窗口或 Android/iOS 原生验收。本次仅产出候选规划文档，未执行测试。

## 完成判定

Web 端完成 Bot Vault 列表查看、勾选绑定/解绑、冲突与未知核对及生效边界提示，通过 Web 单测/构建及真实浏览器端到端验收且既有单聊与管理功能零退化，即判定 C181 完成。
其它端（Windows/macOS/Android/iOS）或真实云实测不作为本片完成条件。
