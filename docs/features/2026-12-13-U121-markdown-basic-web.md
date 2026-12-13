# 2026-12-13 U121 Web 安全基础 Markdown 呈现（Web 表现层）

- 原规划编号：U121（原 plan `docs/plans/ui/2026-12-05-U121-markdown-basic-web.md` 随本记录移除）
- Issue：https://github.com/xjq/qoder-bot/issues/45 （已随 PR 合并关闭）
- PR：https://github.com/xjq/qoder-bot/pull/50 （merge commit `0241092`，2026-12-13 合入 master）
- 类型：新增（表现层呈现）＋政策修订（纯文本呈现条款，用户 2026-12-13 批准）
- 适用范围：服务器 Web / Windows / macOS 代码（桌面承载同一 Web 产物）；Windows/macOS 原生窗口验收由 U122/U123 独立承接，Android/iOS 由 U124/U125 承接，本片不覆盖（2026-12-13 注：Android 已由 U124 交付并真机验收，见 [U124 归档记录](2026-12-13-U124-markdown-basic-android.md)；iOS 仍待 U125）

## 实际交付范围

- 仅对 `assistant`（Bot 回复）消息启用安全、受控的基础 Markdown 呈现；`user` 消息保持纯文本（pre-wrap 逐字面）。只改显示层，不改云端原文、完整事件 ID、分页游标、SSE 协议、SQLite 缓存结构与契约字段。
- 新增零依赖纯函数解析器 `parseMarkdown(text) -> AST`（块级行扫描 + 有界行内扫描）与白名单 React 渲染器 `MarkdownView`；`MessageList.jsx` 仅替换 assistant 分支一处，user 分支、图片附件、`qb-load-older`、滚动锚定 `useLayoutEffect` 零改动。
- 语法白名单：段落、ATX 标题 H1–H6、有序/无序列表（嵌套 ≤6 层）、引用块（嵌套 ≤4 层）、水平分割线、围栏代码块（``` 或 ~~~，info string 仅纯文本标签），以及 `**` 加粗、`*`/`_` 斜体、`~~` 删除线、行内代码。
- 预算与降级：输入 >100,000 字符、列表嵌套 >6、引用嵌套 >4、行内深度 >12、扫描步数 >2,000,000 或解析异常 → 整条消息安全降级为纯文本路径（保留 `qb-plaintext` pre-wrap，内容一字不丢）。
- 政策条款同 PR 修订三处：`docs/features/2026-11-29-message-history.md`（行为与边界）、`docs/api-contract.md`（呈现措辞，契约 v13 与字段/SSE/分页语义不变）、`docs/web.md` §7。
- `web/scripts/reference.test.mjs` 断言最小适配（净变严）：精确模块图加入真实新增两模块；assistant 选择器改 `.md_markdown > p` 并新增「assistant 容器不得带 `qb-plaintext`」断言。

## 行为与边界

- 构造性安全：全链路无 HTML 字符串中间态、无 URL 属性、无 `dangerouslySetInnerHTML`；文本一律作为 React children 自动转义。渲染只产出白名单标签 `p, h1–h6, ul, ol, li, blockquote, hr, pre, code, strong, em, del, br, span`，绝不产出 `a, img, script, iframe, svg, style` 等。
- 白名单外一律字面文本：原始 HTML（含 `<script>`、事件属性）整体转义；图片按字面原文（不占位、不发请求）；链接降级为 `text (url)` 纯文本（不跳转、不预取）；表格/任务列表/Mermaid/LaTeX 字面显示。`javascript:`/`data:`/`vbscript:` 协议因不产出 URL 属性天然不可达。
- 流式兼容：每个 SSE `delta` 对累计文本整体重解析（memo 按 text 同一性），未闭合围栏按延伸到消息末尾的开放代码块处理，未闭合强调符按字面字符；`message.complete` 最终整体覆盖。滚动锚定（底部跟随、翻旧不跳底、旧页插入补偿）零改动。
- 实现细节定案（非阻塞默认项，随 PR 披露）：`_` 斜体不做词内匹配（保护 `snake_case`）；`*` 强调要求内侧非空格（保护 `2 * 3 * 4`）；有序列表打断段落仅起始序号 1 生效；段落内单换行按硬换行 `<br>`；CRLF/CR 只在解析路径归一化，降级路径逐字保留原文。
- 不做：user 消息 Markdown、GFM 表格/任务列表、代码复制按钮/语法高亮/代码执行、可点击外链与 URL 预取、图片加载、LaTeX/Mermaid/SVG。零新增依赖（`web/package.json` 与锁文件不变）；`server/`、`desktop/`（含 CSP `http.mjs`）、`mobile/` 零改动；`web/visual/` 固定视觉来源与基线不变。
- CommonMark tab 展开与 blockquote lazy continuation 未支持（文本字面保留、无内容丢失），可作独立后续片。

## 实现定位

- `web/src/markdown.js`（解析器）、`web/src/components/MarkdownView.jsx`（渲染器）、`web/src/components/MessageList.jsx`（assistant 分支接入）、`web/src/styles.css`（U121 追加 6 条规则，复用 frame.css 既有 `.md_markdown` 原语）。
- 测试：`web/src/test/markdown.test.jsx`（新增 26 条）；`web/scripts/reference.test.mjs`（断言适配，不在 CI 内）。

## 测试与验收

- CI：`CI gate` 通过（run 49005861281，head `5d71559`，Web/Desktop/Mobile 全绿）；Web 全量 29 文件 468 项通过（442 既有 + 26 新增，既有断言未放宽），`npm --prefix web run build` 通过。
- 2026-12-13，QA（qoder-bot测试），Linux x64、Node v26.3.0、Vite 8.4.0 `dev:mock`（127.0.0.1:5175）、Playwright Chromium headless（1280×800 / 360×740），独立 worktree `qa-worktrees/pr50-u121`。报告见 Issue #45 评论（2026-12-12T18:05:39Z）。
- 结论：**Web 端整片完结条件满足（22/22 PASS）**。真实浏览器 E2E 18 项：user 纯文本、安全载荷字面/降级（危险元素与 URL 属性计数 0）、翻旧不跳底、黄金路径全语法 DOM 断言、选择复制一致、主题对比度均 ≥4.5、超预算/深嵌套整条降级逐字不丢、长代码行局部横滚、窄视口 360 无横向溢出、流式未闭合围栏/底部跟随/最终覆盖、78 请求全同源无外链/预取、控制台 0 错误。静态核对 4 项：改动面 9 文件、政策三处同步（契约 v13 不变）、零依赖零跨端改动、reference 断言净变严。
- 病态输入实测：7 类对抗形状全部预算内收敛（最慢 20.2 ms），分隔线正则 5 种对抗形状 ×50k 字符实测线性。
- 截图与复跑产物本地留证（不入库）：`/home/xjq/.qoderwake-cn/data/public-projects/proj_c1d6c2a9/qa-outputs/qoder-bot/20261213-014900/`（evidence/ 截图 8 张、`e2e-u121.mjs` 复跑脚本、结果与日志）。

## 未验证面与剩余范围

- `npm --prefix web run test:reference` 未实跑（依赖 gitignored `DS-Bot/` 参考仓库，本机不存在）；需具备该仓库的环境补跑。属 PR 自披露额外脚本，不在原 plan 完成判定清单内，作为剩余跟踪项。
- Windows/macOS 真实桌面窗口原生验收 → U122/U123；Android/iOS → U124/U125（`mobile/src/components/MessageList.tsx` 独立实现，本片未改）。（2026-12-13 注：U124 已随 #46/PR #49 交付并真机复测通过；其共享解析器 `server/markdown.mjs` 与本片 `web/src/markdown.js` 预算/语义存在分叉（U124 复测报告 O2，属 #45 评审事项），收敛待独立评审，见 [U124 归档记录](2026-12-13-U124-markdown-basic-android.md)。）
- 真实云 SSE 联调未验（按设计以 dev:mock 合成流验证）；流式「不闪烁」以状态单调收敛 + 截图 + 零控制台错误覆盖，未做帧级测量；仅 Chromium，Firefox/Safari 未验。