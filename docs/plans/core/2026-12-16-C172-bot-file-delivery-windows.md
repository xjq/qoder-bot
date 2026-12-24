# C172 Windows 桌面端 Bot 交付文件卡片与原生保存

日期：2026-12-16
编号：C172
类别：core
目标端：Windows 桌面端（Electron 受限 IPC + 受信任业务层）
状态：已关闭（Not planned，Issue #87；按 Web 优先零依赖新工作模式冻结为参考 backlog）
Issue：[#87](https://github.com/xjq/qoder-bot/issues/87)
类型：新增
基线：84bb92c5fd2107d63dca5dec86f73c05605d9d31

## 单一目标

在 Windows 桌面独立客户端中打通 Bot 交付文件卡片展示与主进程受控原生保存全链路（复用 C171 文件卡片 UI，经受限 IPC 与 preload 调用主进程弹出系统保存对话框并流式落盘），并完成 Windows 真实桌面窗口验收。

## 本次范围与不做

- **本次包含**：
  - **桌面传输与保存链路联调**：在 `web/src/desktop-transport.js`、`desktop/src/preload.cjs` 与 [desktop/src/ipc.mjs](../../../desktop/src/ipc.mjs) 贯通 C027 新增的交付文件消息字段与受限保存 IPC；点击卡片下载按钮时，由主进程弹出原生保存对话框（默认填充清洗后的安全文件名），用户确认后由主进程直连 QCA 流式写入目标路径并返回保存结果（成功/用户取消/失败）。
  - **运行时与打包回归**：确保 `desktop` 构建包含交付文件核心与前端产物，独立运行不依赖外部服务器版 BFF。
  - **Windows 自动化与真实窗口验收**：补齐桌面 IPC 白名单与流式保存单测，并在 Windows 真实 Electron 窗口中完成端到端保存验证与本地截图留证。
- **本次不做**：
  - 不重复实现共享核心逻辑（归 [C027](2026-12-16-C027-bot-file-delivery-core.md)）或另起桌面专用卡片 UI（复用 [C171](2026-12-16-C171-bot-file-delivery-web.md)）。
  - 不做文件内联预览或自动打开已下载文件（防可执行文件自动执行风险）。
  - 不替代 macOS 桌面验收（归 [C173](2026-12-16-C173-bot-file-delivery-macos.md)）或移动端验收（归 [C174](2026-12-16-C174-bot-file-delivery-android.md)、[C175](2026-12-16-C175-bot-file-delivery-ios.md)）。

## 现状交叉核验

- **桌面端架构**：[桌面端文档](../../desktop.md) 与 [跨端架构](../../features/2026-11-30-multi-platform-architecture.md) 规定渲染进程仅经受限 IPC/preload 访问主进程业务层，严禁暴露 PAT、云预签名 URL 或任意本地文件系统写入权。
- **代码现状**：[desktop/src/ipc.mjs](../../../desktop/src/ipc.mjs#L4-L18) 当前仅覆盖普通聊天与附件上传暂存，尚无交付文件受限保存通道与 Windows 真实窗口验收用例。

## 前置依赖与冲突

- **强依赖**：依赖 [C027 Bot 交付文件共享核心](2026-12-16-C027-bot-file-delivery-core.md) 与 [C171 Web 交付文件卡片](2026-12-16-C171-bot-file-delivery-web.md) 合入。
- **安全边界**：主进程必须自行清洗建议文件名（过滤 Windows 非法字符与保留设备名如 `CON`/`NUL`、路径分隔符），仅写入用户经系统保存对话框明确选择的路径，不自动执行下载产物；取消保存或窗口关闭/切换 PAT 时中止流并清理不完整临时文件。

## 独立验证

- **自动化回归**：运行 `npm --prefix desktop test` 与 `npm --prefix desktop run build`，覆盖受限保存 IPC 白名单、非法参数/私有键拦截、文件名清洗、用户取消对话框、写入失败清理临时文件与跨 PAT 隔离。
- **Windows 真实桌面窗口验收**：在 Windows 真机启动桌面应用，验证聊天区 Bot 交付文件卡片显示 → 点击保存弹出原生对话框 → 选择路径保存并核对磁盘文件内容与字节一致 → 取消保存与失败提示 → 重启后历史卡片恢复；检查主/渲染进程日志零报错，本地截图留证（不入库）。
- **验证边界**：Web 浏览器验收或单测不能替代 Windows 真实窗口验收；Windows 通过不代表 macOS 或真实云已验收。本次仅产出候选规划文档，未执行测试。

## 完成判定

Windows 桌面端完成交付文件 IPC/preload 与主进程流式保存联调、`desktop` 测试与构建全绿，并在 Windows 真实 Electron 窗口完成端到端保存验收，即判定 C172 完成。
macOS、Android、iOS 或真实云实测不作为本片完成条件。
