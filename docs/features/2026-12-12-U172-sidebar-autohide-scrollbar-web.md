# 2026-12-12 U172 侧栏滚动条平时隐藏、滚动时显示（Web 表现层）

- 原规划编号：U172（原 plan `docs/plans/ui/2026-12-08-U172-sidebar-autohide-scrollbar-web.md` 随本记录移除）
- Issue：https://github.com/xjq/qoder-bot/issues/34 （已随 PR 合并关闭）
- PR：https://github.com/xjq/qoder-bot/pull/41 （merge commit `947d13b`，2026-12-12 合入 master）
- 类型：新增（表现层交互美化）
- 适用范围：服务器 Web / Windows / macOS（桌面承载同一 Web 产物）；移动端、共享核心、契约、后端不涉及

## 实际交付范围

- 侧栏 Bot 列表滚动条静止时 thumb 透明不可见；滚动活动期间及停止后 800ms 余量内显示，随后 160ms 淡出（`prefers-reduced-motion: reduce` 下直接显隐）。
- `BotSidebar.jsx` 新增 `scrolling` 状态与 800ms 余量定时器，容器输出 `data-scrolling`，卸载清理；原 `onScroll` 关闭菜单逻辑保留。
- 样式为 scoped override（仅命中 `.dsb-side-list.bt-list`，展开与 rail 态同容器）：活动 thumb `var(--bt-line-2)`、活动 hover `var(--bt-ink-3)`；只切换 `background-color`，12px 槽位与透明 border 不变 → 零布局位移，隐藏态命中区仍可拖拽。

## 行为与边界

- 不改冻结源（`dsbot-ui/base.css`/`frame.css`）全局滚动条规则与死规则、聊天区/弹窗/抽屉滚动条；不引入第三方库；颜色全部走 `--bt-*` 派生值。
- Chromium-only 设计决定：Firefox 静止态仍显 thumb，为已知限制。

## 实现定位

- `web/src/components/BotSidebar.jsx`、`web/src/styles.css`（U172 scoped override）、`web/src/test/sidebar-scrollbar.test.jsx`（新增 4 条）。

## 测试与验收

- 2026-12-09，QA（qoder-bot测试），Linux x64，独立 worktree `qa-worktrees/pr41-u172`（head `b7bc84e`）；Chromium headless（Playwright，显式排除 `--hide-scrollbars`），`vite --mode mock` 于 127.0.0.1:5299。报告见 Issue #34 评论（2026-12-09T11:28:48Z）。
- 结论：**Web 端验收通过（PASS）**。浏览器 E2E 35/35：静止无 thumb（像素级）、滚动即显示、停止 800ms 后隐藏、余量内再滚动重置、隐藏态拖拽/键盘 PageDown 可滚动且即显示、显隐零横向位移、rail 折叠态同行为、reduced-motion 无渐变、聊天区与弹窗回归不变。
- `npm --prefix web test -- --run` 28 套件 439 项全绿（含新增 4 条红绿证据）；`npm --prefix web run build` 通过；无页面 JS 错误、无 >=400 响应。
- 截图本地留证（不入库）：QA worktree `evidence/` 与 `/tmp/u172-shots/`。

## 未验证面与剩余范围

- Windows/macOS 真实桌面窗口验收未执行（缺环境如实标注）；桌面壳加载同一 Web 产物，无需壳改动。
- Firefox 未纳入本期（设计决定 Chromium-only）。