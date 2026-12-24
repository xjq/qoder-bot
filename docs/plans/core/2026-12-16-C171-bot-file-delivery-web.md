# C171 Web 聊天区 Bot 交付文件卡片与下载

日期：2026-12-16
编号：C171
类别：core
目标端：Web（服务器版浏览器界面；同时作为桌面壳复用的前端源码，但桌面保存 IPC 与真实窗口验收归 C172/C173）
状态：已关闭（Not planned，Issue #86；按 Web 优先零依赖新工作模式冻结为参考 backlog）
Issue：[#86](https://github.com/xjq/qoder-bot/issues/86)
类型：新增
基线：84bb92c5fd2107d63dca5dec86f73c05605d9d31

## 单一目标

在服务器版 Web 聊天消息流中以受控文件卡片展示 Bot 交付的文件（文件名、大小、类型标识），并提供点击下载与状态反馈，使单用户可直接获取 Bot 生成的交付物文件。

## 本次范围与不做

- **本次包含**：
  - **交付文件卡片渲染**：扩展 [web/src/components/MessageList.jsx](../../../web/src/components/MessageList.jsx) 与样式（仅写入 `styles.css` `qb-*` 区段，不改 `dsbot-ui/` 冻结文件），在聊天消息流中以卡片形式展示 Bot 交付文件（纯文本安全转义文件名、人类可读大小、类型/扩展名标签、下载按钮），支持同一轮次多个交付文件及实时 SSE / 历史恢复 / 加载更早消息。
  - **下载触发与状态反馈**：通过 BFF 受控下载端点触发浏览器文件下载，区分下载中、失败（含链接失效/权限失效/离线缓存不可下载/配置切换中断）状态并给出清晰内联提示，支持失败后重试；切 Bot 或切换 PAT 时立即取消未完成下载回调，防止旧回调污染新视图。
  - **独立 HTTP/SSE fixture 与测试**：在 `web/src/mocks/` 补充 Bot 交付文件独立 fixture，新增 Web 单测并跑通构建与 mock 边界校验。
- **本次不做**：
  - 不做文件内联预览、图片气泡直出或 HTML/SVG 渲染执行（首版所有文件类型统一走文件卡片 + 点击下载）。
  - 不在前端直连云预签名 URL、不复制共享核心投影或鉴权逻辑（归 [C027](2026-12-16-C027-bot-file-delivery-core.md)）。
  - 不替代 Windows/macOS 桌面原生保存与真实窗口验收（归 [C172](2026-12-16-C172-bot-file-delivery-windows.md)、[C173](2026-12-16-C173-bot-file-delivery-macos.md)）或移动端实现（归 [C174](2026-12-16-C174-bot-file-delivery-android.md)、[C175](2026-12-16-C175-bot-file-delivery-ios.md)）。

## 现状交叉核验

- **Web 架构与样式约束**：[Web 前端文档](../../web.md) 规定浏览器仅经 BFF 访问共享核心；[文件上传正式文档](../../features/2026-11-29-file-upload.md#L46) 要求新增样式只写 `qb-*` 区段，保持既有普通气泡与 idle 输入框视觉零退化。
- **组件现状**：[web/src/components/MessageList.jsx](../../../web/src/components/MessageList.jsx#L24-L28) 仅渲染用户 `images` 与助手 `MarkdownView` 文本，尚无 Bot 交付文件卡片与下载交互。

## 前置依赖与冲突

- **强依赖**：依赖 [C027 Bot 交付文件共享核心](2026-12-16-C027-bot-file-delivery-core.md) 完成 BFF 契约、SSE/历史投影与受控流式代理下载端点。
- **安全渲染**：文件名与类型说明必须按纯文本渲染，禁止 HTML/脚本注入；不把用户上传附件附注误渲染为 Bot 交付卡片。

## 独立验证

- **单测与构建**：运行 `npm --prefix web test -- --run`、`npm --prefix web run build` 与 mock 边界校验，覆盖实时 SSE 收到交付文件、历史恢复、多文件卡片、超长/含 HTML 字符文件名、下载成功/失败/离线禁用、切 Bot/PAT 隔离及普通消息零退化。
- **真实浏览器端到端验收**：在真实浏览器打开本地预览（独立 mock/合成上游或获批真实云），操作 Bot 交付文件展示 → 点击下载校验落地文件内容与文件名 → 模拟失效/离线错误提示 → 刷新恢复与切换 Bot/PAT；检查控制台零报错、网络请求无 PAT/云 URL 泄露，本地截图留证（不入库）。
- **验证边界**：浏览器验收通过仅证明 Web 端达标，不能替代 Windows/macOS 桌面窗口或 Android/iOS 原生验收。本次仅产出候选规划文档，未执行测试。

## 完成判定

Web 端完成聊天区 Bot 交付文件卡片渲染、受控下载与异常提示，通过 Web 单测/构建及真实浏览器端到端验收且现有聊天/上传零退化，即判定 C171 完成。
其它端（Windows/macOS/Android/iOS）或真实云实测不作为本片完成条件。
