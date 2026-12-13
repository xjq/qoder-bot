# 2026-12-13 U124 Android 安全基础 Markdown 呈现

- 原规划编号：U124（原 plan `docs/plans/ui/2026-12-05-U124-markdown-basic-android.md` 随本记录移除）
- Issue：https://github.com/xjq/qoder-bot/issues/46 （已随 PR 合并自动关闭，原生状态 `Done`）
- PR：https://github.com/xjq/qoder-bot/pull/49 （merge commit `9e0a5ae`，2026-12-13 合入 master；head `323f867`，分支 `ui/u124-markdown-basic-android`；初始实现 `564dcea` + D1 修复 `323f867`）
- 类型：新增（移动端原生表现层呈现）；纯文本政策修订已随 U121（#45/PR #50）先行落地，本片不改政策条款
- 适用范围：Android（Expo/RN 原生组件树）；iOS 共享 `mobile/` 代码随动，独立验收属 U125；Web/Windows/macOS 属 U121–U123；唯一契约 `docs/api-contract.md` 零改动（v13 不变），`Message.text`、云 ID、分页/SSE/缓存语义零改动

## 实际交付范围

- 新增跨端共享纯模块 `server/markdown.mjs`：零第三方依赖受控解析器 `parseMarkdown(text, { maxChars=100000, maxDepth=8 })`，白名单块级/行内 AST（段落、H1–H6、有序/无序列表、引用块、hr、围栏代码块；加粗/斜体/删除线/行内代码）；HTML、链接（含危险协议）、外图、GFM 表格/任务列表、Mermaid/SVG 一律字面 text 降级；超码点预算/嵌套超深/任何异常返回 `{ ok:false }`；流式未闭合围栏按代码块到文本末尾、未闭合强调按字面。已加入 `server/test/core-boundary.test.mjs` 守护清单。
- 新增 `mobile/src/components/Markdown.tsx`：AST → 原生 `View`/`Text` 组件树，严禁 WebView；颜色全部取既有主题令牌，文本保持 `selectable` 长按选择复制。
- `mobile/src/components/MessageList.tsx` 最小改动：`assistant` 分支用 `Markdown`（`useMemo` 按 text 缓存解析，`ok:false` 降级与现状一致的纯文本）；`user` 分支保持纯文本不动；气泡样式、testID、生成中 caption、分页入口零改动。
- D1 修复（`323f867`，首轮真机 P0 可达性/P1 视觉缺陷）：围栏分支抽为 `CodeBlock`，横向 ScrollView 显式高度 = 行数 × 20dp × `PixelRatio.getFontScale()`，`flexGrow/flexShrink: 0`，不注册 `onContentSizeChange`，消除 Android Fabric 误测量导致的代码卡后大块空白与后续消息不可达。

## 行为与边界

- 仅 `assistant` 消息渲染基础白名单语法；`user` 消息原样纯文本（含 Markdown/HTML 符号）。
- 白名单外语法逐字纯文本展示，不执行 HTML、不自动加载外图/外链、无 WebView/ImageView 节点（真机 UI dump grep 0 命中）。
- 长代码行横向滚动不撑破气泡；浅/深主题、系统字体放大（1.0/1.3）下高度公式与排版正确。
- 不做：GFM 表格/任务列表、代码复制按钮/语法高亮/执行、外链跳转/预取、LaTeX/Mermaid/SVG、iOS 真机验收（U125）。

## 实现定位

- [server/markdown.mjs](../../server/markdown.mjs)（共享解析器）、[server/test/markdown.test.mjs](../../server/test/markdown.test.mjs)
- [Markdown.tsx](../../mobile/src/components/Markdown.tsx)（原生渲染 + CodeBlock 高度契约）、[MessageList.tsx](../../mobile/src/components/MessageList.tsx)（role 分支）
- 测试：[mobile/src/test/markdown.test.tsx](../../mobile/src/test/markdown.test.tsx)（含修复新增 5 个高度契约单测）、[core-boundary.test.mjs](../../server/test/core-boundary.test.mjs)

## 测试与验收

- CI gate：run 49066285613 全绿（head_sha 核对 = `323f867`），四端单测/构建/类型检查按规范引用不重复跑。
- 首轮真机验收（2026-12-13 上午，head `564dcea`）**不通过**：D1（P0 后续消息不可达 / P1 代码卡后空白尾区，golden 消息三层高度矛盾 4048/3573/2599px）。
- 复测（2026-12-13 12:24–12:50 Asia/Shanghai，test 阶段，修复 head `323f867`）**通过**：无影安卓云手机 `acp-9tbprwrbfxy73qzdz`（Android 12 / arm64-v8a / 720x1280），修复 release APK 覆盖安装（sha256 `40a045d5…3fce`），真实云 PAT 链路。A01–A16 矩阵：安装/冷启动、PAT 恢复、assistant 黄金路径、user 纯文本、安全字面降级（含原始段落路径）、代码块横滚（176 字符长行）、流式最终覆盖、深/浅双主题、字体放大 1.3、长按选择复制、崩溃巡检（crash 缓冲 0 行）、D1 复验（1–60 行代码卡高度 = 行数×20dp×density×fontScale，真底与新消息可达）。A11 键盘遮挡为既有问题范围外；A13 超预算以解析器单测代理通过。
- 报告：Issue #46 评论（首轮 2026-12-13T03:12:51Z 不通过；复测 2026-12-13T04:49:36Z 通过）；证据本地留存 `/home/xjq/.qoderwake-cn/data/public-projects/proj_c1d6c2a9/qa-outputs/qoder-bot/20261213-122500-pr49/`（不入库），云手机与修复/基线 APK 保留供人工核验。

## 未验证面与残留风险

- 「生成中」caption 与未闭合围栏中间态复测轮真机未截取（真实云生成窗口 ~2–4s；caption 单测覆盖、未闭合围栏首轮真机已验）；A13 真机超预算、TalkBack 真机连读、横屏（app 锁 portrait）、多页分页入口（本会话单页）未验。
- iOS 独立验收待 U125；Web/Windows/macOS 原生窗口验收待 U121–U123 各自承接。
- O1（既有）：Android 软键盘开启遮输入框，建议独立 Issue 跟踪。
- O2（跨 PR 披露，属 #45 评审事项）：U121 Web 自带 `web/src/markdown.js`（列表嵌套≤6/引用≤4/行内深度≤12 等预算）与本片 `server/markdown.mjs`（maxChars=100000/maxDepth=8）为两套解析器，预算/语义存在分叉，未按设计评论「先落地者实现、后落地者复用」收敛；作为 master 现状披露，后续统一属独立评审事项。
- O4（低置信度）：活跃流式期间快速 swipe 偶发不被识别为滚动，FlatList 非本片改动面，疑似既有交互，未定性。
- 云手机为 Android 12（CPU 渲染），与 Android 16 真机 ROM 差异属残留风险，不外推全真机矩阵。

## 完成判定

原 plan 完成判定（验证 1 解析器单测 + 验证 2 移动自动化通过，且验证 3 真实 Android 环境通过）**满足**（复测报告归档元数据摘要确认），整片完结归档；无代码剩余范围，O1/O2 独立跟踪。