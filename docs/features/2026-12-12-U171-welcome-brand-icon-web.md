# 2026-12-12 U171 初始欢迎页品牌图标与 Just for fun 标语（Web 表现层）

- 原规划编号：U171（原 plan 为本地工作副本，Issue 正文承载规划；归档时移除）
- Issue：https://github.com/xjq/qoder-bot/issues/33 （已随 PR 合并关闭）
- PR：https://github.com/xjq/qoder-bot/pull/35 （merge commit `7ae3543`，2026-12-12 合入 master）
- 类型：新增（表现层美化）
- 适用范围：服务器 Web / Windows / macOS（桌面承载同一 Web 产物，壳零改动）；Android/iOS 不适用

## 实际交付范围

- 未选择 Bot 的欢迎空态：`QoderBot` 标题上方复用现有素材 `web/src/assets/favicon.svg` 渲染品牌图标（`img.qb-welcome-logo`，72×72，`alt=""` 装饰性，品牌名由 h1 承载）；副标题改为字面量 `Just for fun`。
- 「创建一个 Bot」按钮及其 `config.configured` 显示条件、点击行为原样保留。
- 移除 `App.jsx` 中已无使用的 `StackIcon` import；删除空态旧 svg 着色规则，新增 `.qb-welcome-logo` 尺寸规则，不新增硬编码颜色。

## 行为与边界

- 纯 Web 表现层；不改 favicon/apple-touch-icon、桌面/移动应用图标、侧栏品牌区、移动端、共享核心、接口契约与后端；不引入 i18n。
- 桌面端经 `prepare-runtime.mjs` 复用同一 `web/dist`，无需壳改动。

## 实现定位

- `web/src/App.jsx`（欢迎空态）、`web/src/styles.css`（`.qb-welcome-logo`）、`web/src/test/App.test.jsx`（新增 2 条回归）。

## 测试与验收

- 2026-12-09，QA（qoder-bot测试），Linux x64 容器，Node v26.3.0，Chromium headless（Playwright），`dev:mock` 模拟上游；独立 worktree `qa-worktrees/pr35-u171`（head `a41d842`）。报告见 Issue #33 评论（2026-12-09T02:13:28Z 及补充更正）。
- 结论：**Web 端验收通过（PASS）**。`npm --prefix web test -- --run` 27 文件 437 项全绿（含新增 2 条红绿证据）；`npm --prefix web run build` 通过；真实浏览器 E2E 20/20：图标真实加载（naturalWidth 1024、渲染 72×72）、标语正确、创建按钮打开新建对话框、选择 Bot 后聊天正常、控制台 0 错误。
- 截图本地留证（不入库）：`/tmp/u171-verify/01-unconfigured.png` 等 4 张。

## 未验证面与剩余范围

- Windows/macOS 真实桌面窗口验收未执行（QA 环境为 Linux，缺环境如实标注）；桌面壳加载同一 Web 产物，残余风险低。
- `web/visual` Playwright 基线套件因容器 Chromium sandbox 限制与仓库缺固定源基线未运行（其场景不覆盖初始空态）。