# U173 Bot 列表副标题显示最近消息首句（Web 表现层，覆盖服务器 Web / Windows / macOS）

- 日期：2026-12-08
- 编号：U173
- 分类：ui（Issue 标签 `ui`）
- 状态：部分合入（PR #48，merge `464a1b1`，2026-12-13），仅待 Windows/macOS 真实桌面窗口验收。Web 表现层切片已交付并通过 Linux 真实云浏览器 + dev:mock + CI 验收（QA 报告见 Issue #38，2026-12-12T18:53:03Z）；切片交付记录见 [2026-12-13-U173-bot-list-preview-web.md](../../features/2026-12-13-U173-bot-list-preview-web.md)。本 plan 按切片合入口径保留，跟踪桌面真机待验项；桌面验收完成后补记并移除。
- Issue：https://github.com/xjq/qoder-bot/issues/38 （已随 PR #48 合并自动关闭，原生状态 `Done`）
- 来源：用户需求（2026-12-08，附 Web 侧栏截图）：Bot 列表名字下方固定副标题“云端对话”改为显示最后一次聊天的内容预览，按宽度自适应。经用户确认：语义为**最后一条消息的第一句**（含 Bot 回复），随聊天更新；覆盖五端，本项为 Web 表现层切片。

## 单一目标

Web 侧栏 Bot 列表项名字下方的副标题，由固定“云端对话”改为该 Bot 最近消息预览（最后一条消息的第一句），单行按宽度自适应省略；当前选中 Bot 聊天进行时预览随最新消息更新；无预览数据时回退“云端对话”。

## 适用范围

- 服务器 Web：适用（改动位于 Web 表现层）。
- Windows / macOS：适用（桌面端承载同一 Web 表现层，数据经 IPC 透传，无桌面壳表现改动）。
- Android / iOS：不适用（U174 / U175）。
- 共享业务核心 / 接口契约：本项不改动，消费 C020 提供的预览字段。

## 现状证据

- 副标题唯一渲染点：`web/src/components/BotSidebar.jsx:74` `span.bt-row-preview`，多分支三元：`结果待确认`（blockedIds）→ `正在保存名字`/`重命名待核对`（renameLocked）→ `分组更新待核对`（movingIds）→ `正在处理`（选中且 activeBusy）→ 兜底字面量 `云端对话`。
- 截断样式已存在：`web/src/dsbot-ui/base.css:41` `.bt-row-preview{…white-space:nowrap;overflow:hidden;text-overflow:ellipsis}`，容器 `.bt-row-body{min-width:0;flex:1 1 auto}`（:37），宽度自适应省略无需新增 CSS 机制。
- 列表数据：`web/src/App.jsx:159-172,253` `GET /api/bots` 分页 → `setBots`；当前 bot 对象无消息摘要字段（契约 v12，`docs/api-contract.md:16,52`）。
- 聊天内存态：`web/src/chat-state.js`（`timeline.loaded` :77-85）按当前选中 Bot 保存合并时间线，切换即 reset（`web/src/useChatSession.js:61-76`）；浏览器无跨 Bot 消息持久化（`docs/features/2026-11-29-message-history.md:17`）。
- 桌面链路：`web/src/desktop-transport.js:44` `GET /api/bots` → IPC `listBots`。
- 布局注意：省略号菜单按钮绝对定位行右下（`web/src/styles.css:30` `position:absolute;bottom:8px;right:8px`），长副标题文本与其重叠风险为既有布局问题，需在验收中核对。

## 范围（做）

1. `BotSidebar.jsx:74` 兜底分支改为：有预览字段显示预览文本，缺失显示“云端对话”；各状态文案（结果待确认/重命名/分组/正在处理）优先级保持现状。
2. 当前选中 Bot：以聊天内存态最新一条文本消息的首句覆盖列表预览（首句切分规则与 C020 共享语义一致），至少在消息完成（最终消息/发送成功）时更新；非选中 Bot 使用列表字段值。
3. 单行宽度自适应省略沿用 `.bt-row-preview` 既有 ellipsis；核对长文本与右下菜单按钮不重叠（必要时预留右侧 padding，方案由设计阶段定）。
4. 折叠 rail 态与分组视图行为不回归。

## 不做范围

- 不改共享核心、契约、server、桌面壳、移动端（数据字段由 C020 提供）。
- 不为列表新增云端消息拉取；未打开过的 Bot 无缓存即回退“云端对话”，不做补拉。
- 不做流式逐字预览刷新（是否跟随 SSE 增量列为设计待确认项，默认仅消息完成时更新）。
- 不改状态文案分支语义、拖拽排序、菜单、重命名、分组、分页加载行为。
- 不做未读数、时间戳、多行预览。

## 冲突与依赖

- **依赖 C020**（bots 列表预览字段，契约 v13，Issue #37）：已交付合入（PR #43），见 [C020 归档记录](../../features/2026-12-12-C020-bot-last-message-preview-core.md)；字段形态为列表级 `previews` 映射。
- 与 U171（欢迎页品牌图标，Issue #33）、U172（侧栏滚动条，Issue #34）：均已交付（见对应 features 记录），同侧栏区域但改动点不同，无代码依赖。
- 与 U141–U145（bot-detail-shell，候选）：若详情壳重构列表项结构，以先合入者为准，后者适配。

## 待确认项（设计阶段）

1. 选中 Bot 预览是否跟随 SSE 增量实时刷新（默认否，消息完成时更新）。
2. 长文本与菜单按钮重叠的处理方式（右侧预留宽度值）。
3. 选中 Bot 聊天内存态首句与列表字段不一致时的覆盖优先级（默认内存态优先）。

## 独立验证方式

1. `npm --prefix web test -- --run` 与 `npm --prefix web run build` 通过；新增用例覆盖：有/无预览字段渲染、状态文案优先级不变、选中 Bot 消息完成后预览更新。
2. 真实浏览器（联调 `npm --prefix server start` + `npm --prefix web run dev`）：已聊过 Bot 显示最后一条消息首句；发送新消息后预览更新；未聊过 Bot 显示“云端对话”；缩窄侧栏/视口验证单行省略；长文本与菜单按钮不重叠；截图留证（本地保存，不入库）。
3. `npm --prefix web run dev:mock` 回归侧栏分组、拖拽、重命名、菜单行为不变。
4. Windows 与 macOS 真实桌面窗口（`npm --prefix desktop start`）核对同一行为；缺环境如实标注未验证，不以 Web 截图替代。

## 完成判定

- 验证 1–3 通过，4 在可用环境通过或缺环境如实标注；`docs/features/` 写入带日期交付记录后移除本 plan。
- 类型：新增（表现层信息展示），非补齐、非取证。
- 2026-12-13 归档注：验证 1–3 已通过，验证 4（Windows/macOS 真实桌面窗口）缺环境未执行；按 AGENTS.md 切片合入口径保留本 plan 跟踪桌面真机待验项（剩余范围未拆至独立 plan），待桌面验收完成并补记交付记录后移除。