# 2026-12-13 U173 Bot 列表副标题显示最近消息首句（Web 表现层，切片交付记录）

- 原规划编号：U173（plan `docs/plans/ui/2026-12-08-U173-bot-list-last-message-preview-web.md` 按切片合入口径**保留**，仅待桌面真机验收，验收完成后移除）
- Issue：https://github.com/xjq/qoder-bot/issues/38 （已随 PR 合并自动关闭，原生状态 `Done`）
- PR：https://github.com/xjq/qoder-bot/pull/48 （merge commit `464a1b1`，2026-12-13 合入 master）
- 类型：新增（表现层信息展示）；**切片合入**——Web 验收通过，Windows/macOS 真机窗口验收未执行
- 适用范围：服务器 Web / Windows / macOS（桌面承载同一 Web 产物，数据经 IPC 透传，无桌面壳改动）；Android/iOS 不适用（U174 #39 已交付、U175 #40 核验切片已合入，分别承接）；共享核心、契约、server、桌面壳、移动端零改动
- 数据依赖：[C020 最近消息预览共享核心](2026-12-12-C020-bot-last-message-preview-core.md)（契约 v13 列表级 `previews` 映射，PR #43 已合入）

## 实际交付范围

- Bot 列表项名字下方副标题由固定「云端对话」改为该 Bot 最近消息预览（最后一条消息的第一句，含 Bot 回复），单行按宽度自适应省略；沿用 `.bt-row-preview` 既有 ellipsis 与 `padding-right:34px`，零新增 CSS，长文本与右下菜单按钮不重叠。
- 消费 C020 契约 v13 列表级 `previews` 映射：初始/刷新替换、loadMore 合并、配置切换清空；Bot 对象与 `api.js` 不改，不为列表新增云端消息拉取。
- 当前选中 Bot 以聊天内存态最新已确认文本消息首句覆盖列表预览（内存态优先）；消息完成确认后更新，SSE delta 期间不逐字刷新（busy「正在处理」分支优先 + streaming 跳过双重保证）；切换 Bot/配置时内存态覆盖清空。
- 无预览数据（未聊过/无缓存）回退「云端对话」；状态文案分支（结果待确认/重命名/分组/正在处理）优先级不变；欢迎引导消息不进预览，欢迎回复（真实内容）进预览；打断后经确认的部分内容参与预览，空内容打断回退用户消息首句。
- 首句规则与 `server/bot-preview.mjs` 逐字一致（表现层独立实现，不 import 后端代码）：句末 `。！？!?…`（不含 ASCII `.`）、截断不含标点、≤100 码点、不追加省略号、空白压缩。

## 行为与边界

- `Object.hasOwn` 守卫防原型键；折叠 rail 态与分组视图结构、拖拽排序、菜单、重命名、分页加载行为不变。
- 已知语义边界（QA OBS-2，低，不构成本切片缺陷）：welcome-unknown 会话选中窗口期内，内存态预览显示欢迎回复首句，而契约 v13 对 pending/unknown 会话整段隐藏（无键）；切换走后回退「云端对话」。该窗口期语义待裁定（让内存态覆盖同样尊重隐藏，或在设计文档明确）。

## 实现定位

- `web/src/preview.js`（新增纯函数 `firstSentence` / `previewFromMessages`）、`web/src/components/BotSidebar.jsx`（兜底分支替换）、`web/src/App.jsx`（previews 映射消费）、`web/src/mocks/fixtures.js`（mock 夹具）。
- 测试：`web/src/test/preview.test.js`（15 例）、`web/src/test/bot-preview-ui.test.jsx`（6 例）；既有 App/bot-groups/desktop-app 断言仅限定到聊天 log，去重/保留语义未削弱。

## 测试与验收

- 2026-12-13，QA（qoder-bot测试），Linux x64，独立 worktree `qa-worktrees/pr48-u173`（head `95b42d1`）；CI gate 全绿（run 49004986811，Web 463 例，Server tests skipping 因零 server 改动）；真实云真实浏览器 E2E（BFF 4000 + Vite 5173 + 授权测试 PAT）与 dev:mock 回归（5174），Playwright Chromium headless 1280x800 / 900x700。报告见 Issue #38 评论（2026-12-12T18:53:03Z）。
- 结论：**通过（Linux 可验证范围）**。V1 单测/构建、V2a–V2j（真实云 previews 链路、发送后更新、delta 不刷新、回退、省略、菜单不重叠、切换清空、首句规则、欢迎过滤、打断预览）、V3 侧栏既有行为回归全部 PASS；V4 Windows/macOS 真实桌面窗口缺环境未验证，不以 Web 截图替代。
- 截图与脚本本地留证（不入库、不上传评论）：`/home/xjq/.qoderwake-cn/data/public-projects/proj_c1d6c2a9/qa-outputs/qoder-bot/20261213-014300/evidence/`。

## 未验证面与剩余范围

- **Windows/macOS 真实桌面窗口验收（V4）**：未执行，与 U171/U172 同口径待补；U173 plan 保留跟踪，验收完成后补记并移除 plan。
- 真实云「已打断」标记路径的浏览器取证：受云侧停止确认延迟阻塞（QA OBS-3，U173 范围外的真实云取消链路观察，取消/SSE 代码与 master 完全一致，非本项回归）；语义由单测覆盖。建议移交 cancel-turn 负责人评估 QCA 停止确认延迟与部分消息持久化口径。
- 浏览器级分页 loadMore 合并：当前数据量无法触发分页令牌，合并逻辑由单测覆盖 + 输入源实测佐证。
- OBS-2 welcome-unknown 窗口期语义裁定（表现层边界，非实现偏离设计）。
- Android/iOS 展示与验收由 U174（#39）/ U175（#40）承接：U174 已交付并真机验收，U175 核验切片已合入（PR #100，仅待 iOS 模拟器/真机业务验收，见 [U175 切片交付记录](2026-12-16-U175-bot-list-preview-ios-slice.md)）。