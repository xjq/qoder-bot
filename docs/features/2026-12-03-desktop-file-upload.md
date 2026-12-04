# 2026-12-03 桌面客户端文件上传

日期：2026-12-03。本文记录功能需求、设计与验收要求，不代表已完成或已验证。关联 issue #1「windows客户端不支持文件上传」。

## 目标

让桌面独立客户端（Windows/macOS）用户能随消息发送图片与通用文件，复用服务器版已验收的上传→挂载→发送编排，消除桌面端附件功能缺口。

## 背景与根因

文件上传（2026-11-29-file-upload.md）合入时桌面附件被明确推迟：Composer 在桌面桥存在时隐藏附件入口；desktop-transport 对带附件 FormData 抛 INVALID_INPUT；IPC 白名单 sendMessage 只收 sessionId/text。桌面响应/历史剥离 images data 的原因是 IPC 帧限（流帧 1MB、响应 16MB、业务请求 payload 96KB），而附件单文件 ≤20MB、请求总量 ≤100MB。

## 设计决策

- **分块二进制 IPC（用户已批准方案 A）**：renderer 将每个附件 Blob 读为 Uint8Array，按 ≤1MB 原始块经新增 `stageAttachment` 通道逐块暂存到主进程；`sendMessage` 按 requestId 取回暂存、重组 Buffer，传入共享核心。不引入本地回环 HTTP 业务通道（违背受限 IPC 架构），不走文件路径交接（覆盖不了拖拽/粘贴）。
- **限额单一来源**：`server/attachments.mjs` 导出 FILE_MAX(20MB)/TOTAL_MAX(100MB)，multipart.mjs 与桌面暂存层、共享核心 runtime 共同引用；图片 7.5MB、数量 ≤4 图/≤5 文件、魔数与扩展名校验沿用 validateAndBuild，不重复实现。
- **共享核心输入形状**：runtime `sendMessage` 接受可选 `images:[{buffer,filename}]`、`files:[{buffer,filename,mimeType}]`（buffer 为 Uint8Array），与 validateAndBuild 的 parsed 形状一致；HTTP 路由仍直连 sessionService，行为不变。
- **本期渲染边界**：桌面 POST 响应与云历史 images data 仍剥离为 null（占位卡片），真图渲染为后续功能；SSE 契约不变。
- **契约变更（用户已批准）**：翻转 web 测试「桌面附件发送明确拒绝而非静默丢弃」与「桌面模式隐藏附件入口」为新行为断言；HTTP/SSE 契约 v10 不变。

## 暂存协议与安全边界

- `stageAttachment` payload：`{requestId, revision, input:{kind:'image'|'file', attachmentIndex, chunkIndex, name, mimeType, bytes:Uint8Array}}`。
- 校验：requestId UUID、revision 核对、来源窗口/主框架/origin 与既有 business 通道一致；kind 白名单；attachmentIndex 0–8 整数；chunkIndex 必须等于该附件已收块数（严格顺序）；单块 byteLength ≤1MB；单附件累计 ≤ IMAGE_MAX/FILE_MAX；单请求总量 ≤ TOTAL_MAX。
- 生命周期：暂存请求数 ≤32；abort、配置切换（revision 变化）、窗口销毁、close 时清理对应暂存；暂存超时（120s）自动清理；sendMessage 取走即删。
- 主进程不信任 renderer 声明的 kind/大小，一律按累计字节强制限额；类型终验由 validateAndBuild 魔数+扩展名兜底。
- 不记录文件内容、PAT、请求正文；错误经既有 errorEnvelope 脱敏。

## 交付物

1. `server/attachments.mjs`：导出 FILE_MAX/TOTAL_MAX；`server/multipart.mjs` 引用（行为不变）。
2. `server/runtime.mjs`：sendMessage 白名单扩展 images/files，校验 Uint8Array 与限额后传 sessionService；响应仍剥离 data。
3. `desktop/src/ipc.mjs`：stageAttachment 通道、暂存生命周期、sendMessage 合并暂存附件。
4. `desktop/src/preload.cjs`：暴露 stageAttachment。
5. `web/src/desktop-transport.js`：附件分块暂存流程；纯文本 FormData 转 {text} 保持；abort 时通知主进程清理。
6. `web/src/components/Composer.jsx`：移除桌面 attachable 守卫，三入口（按钮/拖拽/粘贴）桌面可用。
7. 测试：desktop ipc/preload、server runtime/attachments、web desktop-transport/file-upload-ui/components 更新与新增。
8. 文档：本文、AGENTS.md 功能索引、desktop 文档 IPC 契约同步；CHANGELOG 随提交更新。

**Out of scope**：桌面真图渲染（占位卡片维持）、移动端附件、HTTP/SSE 契约变更、旧 Bot 工具自动更新、Windows/macOS 真机安装验收（本机 Linux，如实标注未验证）。

## 验收标准

- AC-1（happy）：桌面桥存在时附件入口可见；带 1 图 + 1 文件的消息经分块暂存→重组→共享核心编排发送成功，返回 {sessionId, userMessage}，images data 为 null 占位。
- AC-2（error）：超单文件/图片/总量限额、超数量、不支持类型在云发送前明确拒绝（FILE_TOO_LARGE/FILE_TYPE_UNSUPPORTED/INVALID_INPUT），草稿与附件保留。
- AC-3（edge）：乱序块、非法 kind/index、伪造 requestId、跨窗口/跨 revision 暂存被拒绝；abort/配置切换/窗口销毁后暂存清理；纯文本 FormData 仍转 {text}（既有契约不回归）。
- AC-4（non-functional）：单块 ≤1MB；暂存 ≤32 请求且超时清理；HTTP 路由与 Web 上传行为不回归（server/web 既有测试通过）。
- AC-5（兼容）：旧 Bot（tools=[] 快照）会话发文件仍 409 FILE_TOOLS_UNAVAILABLE，图片不受影响；发送锁、SEND_OUTCOME_UNKNOWN 纪律不变。

## 实施路径

复杂度：Medium——新增 IPC 接口与跨模块（server 共享核心 / desktop / web）交互，接口形状先稳定再实现。

1. 基线：安装 server/web/desktop 依赖，运行受影响既有测试记录基线。
2. 共享核心：限额常量导出 + runtime sendMessage 附件输入（先写失败测试）。
3. IPC 暂存通道与生命周期（先写失败测试）。
4. preload 暴露 + 测试。
5. desktop-transport 分块发送（翻转拒绝测试，先失败后通过）。
6. Composer 守卫放开 + UI 测试更新。
7. 受影响模块完整验证：server test、web test --run、web build、desktop test。
8. 文档同步与 CHANGELOG（提交时）。

## Open Questions

None（渲染边界与契约翻转已按用户批准方案假定，见设计决策）。

## 验收记录（2026-12-03，feat/desktop-file-upload-20261203-015710 工作树，Linux）

- TDD 证据：新增测试先失败（缺 FILE_MAX/TOTAL_MAX 导出、缺 stageAttachment 通道、附件拒绝/隐藏断言）→ 实现 → 通过。
- 单元/集成：server 444/444（新增 runtime-attachments 6 项）、desktop 118/118（新增暂存 6 项）、web 412 项（新增传输层 6 项、UI 翻转 1 项）；web build、desktop build（prepare-runtime 白名单闭包）、mock 边界 test:dev 2/2 通过。
- 评审修复：末块暂存期间取消的复查竞态；暂存全局字节预算（≤100MB，防 32 请求×100MB 内存放大），均补回归测试。
- 核心边界：runtime.mjs 不引入平台对象（core-boundary 通过）；限额常量单一来源 attachments.mjs。
- flaky 记录：mock-ui.test.jsx「创建返回会话…」在全量负载下间歇 findByText 超时；master 基线（无本改动）同样复现同一测试失败（406/407），单独跑通过，判定为既有负载型 flaky，与本改动无关。
- **未验证项**：Windows/macOS 真机安装、GUI 与真实云验收（本机 Linux，不冒充通过）；test:reference 35 项因缺 DS-Bot 参考目录环境阻塞（既有缺口）；test:visual 既有缺口；桌面真图渲染为后续功能（占位卡片维持）。
- 流程：独立 worktree 内实现与验证；未合并 master、未推送，待用户审批。