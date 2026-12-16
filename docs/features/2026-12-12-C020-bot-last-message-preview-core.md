# 2026-12-12 C020 Bot 最近消息预览共享核心（契约 v13）

- 原规划编号：C020（原 plan 为本地工作副本，Issue 正文承载规划；归档时移除）
- Issue：https://github.com/xjq/qoder-bot/issues/37 （已随 PR 合并关闭）
- PR：https://github.com/xjq/qoder-bot/pull/43 （merge commit `b2bd29c`，2026-12-12 合入 master）
- 类型：新增（共享数据能力）
- 适用范围：共享业务核心 / server BFF（契约 v12 → v13）、桌面 IPC 透传、移动业务层类型；各端 UI 展示不在本片：Web 展示 U173 已合入（#38/PR #48，见 [U173 切片交付记录](2026-12-13-U173-bot-list-preview-web.md)，仅待桌面真机验收），Android 展示 U174 已交付并通过真机验收（#39/PR #51，见 [U174 归档记录](2026-12-13-U174-bot-list-preview-android.md)），iOS 核验切片 U175 已合入（#40/PR #100，见 [U175 切片交付记录](2026-12-16-U175-bot-list-preview-ios-slice.md)，仅待 iOS 模拟器/真机业务验收）

## 实际交付范围

- `server/bot-preview.mjs`（新增）：`firstSentence` / `botPreview` / `botPreviews` 纯函数。复用 C019 `mergeMessages` 合并语义（事件时间升序、null 时间锚定、真实事件 ID 去重、欢迎逐 Session 过滤），从尾向前取最新一条文本非空消息（user/assistant 均可）。
- 文本规则：截到首个句末标点之前（集合 `。！？!?…`，**不含 ASCII `.`**，避免误切小数/URL）；截断不含句末标点；空白压缩单空格、去控制字符；按 Unicode 码点 ≤100 截断、不加省略号；切分后为空取更早消息；纯图/空文本/纯标点跳过。
- `server/bot-service.mjs`：`listBots` 云路径与 stale 回退路径均在响应组装阶段附加**列表级 `previews: {[botId]:string}` 映射**（恒出现、可为 `{}`，无可用缓存消息的 Bot 无键）。只读本地消息缓存派生，零新增云调用；缓存读取失败降级空映射并沿用既有 `cacheWarning`。
- 契约 `docs/api-contract.md` v13；桌面 `prepare-runtime.mjs` 白名单纳入 `bot-preview` + IPC 透传用例；移动 `BotPage` 增加 `previews` 类型与 fixture；Web mock 独立实现同规则（前端不导入后端代码治理）。

## 设计定案（双方案裁决）

Issue #37 存在两份设计评论与两个竞争 PR（#43 列表级映射 / #42 Bot 对象 `preview` 字段）。合入采用 **#43 列表级 `previews` 映射**：`previews` 不入 Bot 对象、不落缓存，结构性规避 `listBots` items 比较引发的缓存代次抖动；文本规则按第一份设计（100 码点、不含 ASCII `.`、截断不含标点）。PR #42 仍开放，由人工仲裁处置，不属本记录交付范围。

## 行为与边界

- 不改变 bots 列表既有 cloud/cache/stale 语义；不为列表新增按 Bot 云端消息拉取；不持久化 previews（stale 按当前缓存重算）；`getBot`/session/消息接口不携带 previews。
- 不改任何端列表 UI 展示；不做聊天中实时刷新（各端 UI 层承接）。

## 实现定位

- `server/bot-preview.mjs`、`server/bot-service.mjs`（listBots 组装）、`server/test/bot-preview.test.mjs`（11 用例 + 集成）、`docs/api-contract.md`（v13）、`desktop/scripts/prepare-runtime.mjs`、`mobile/src/business/types.ts`（BotPage）、`web/src/mocks/fixtures.js`/`handlers.js`。

## 测试与验收

- 2026-12-11，QA（qoder-bot测试），Linux x64，Node v26.3.0，独立 worktree `qa-worktrees/pr43-c020`（head `abfc3b7`）。报告见 Issue #37 评论（2026-12-11T02:20:44Z）。
- 结论：**通过（Linux 可验证范围）**。真实 BFF ↔ 真实 HTTP ↔ 模拟 QCA 上游桥行为验证 27/27 PASS（previews 恒出现、null 锚定、欢迎过滤、文本规则矩阵 17 项、零新增云调用/缓存代次零抖动、stale 重算、SQLite 不持久化、缓存关闭降级）；四模块回归全绿（server 493、desktop 180、mobile 238 + typecheck、web 436）；契约 v13 与实现一致；dev:mock 浏览器冒烟无回归。
- 实施侧另跑 `npm --prefix web run build` 通过；既有断言无削弱。

## 未验证面与剩余范围

- 真实云联调 `GET /api/bots`（无 PAT 凭据）未执行；已由模拟上游真实 HTTP 集成覆盖同路径。
- 各端展示验收属 U173/U174/U175 与测试验收阶段（U173/U174 已交付，U175 核验切片已合入、仅待 iOS 业务验收）；1 项低严重度观察项（仅 web mock，不阻塞）见 QA 报告。