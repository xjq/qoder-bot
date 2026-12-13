# 2026-11-29 文件上传

日期：2026-11-29。本文记录功能需求、设计与验收要求，不代表已完成或已验证。任务分解与检查点见 [2026-11-29-file-upload-implementation-plan.md](2026-11-29-file-upload-implementation-plan.md)（已实施完毕）。

## 目标

在 Web 聊天中支持附件：图片随消息 image 块发送并在气泡内渲染；通用文本文件上传到 QCA Managed Files 并挂载到会话，随消息以文本附注告知 Agent 文件位置。桌面承载 Web 自动继承；移动端不在本次范围。云端是业务数据权威，附件不引入本地权威存储。

## 云端依据（2026-11-29 文档取证，未实测）

- `user.message` content 支持 text 与 image 块混合，每条消息最多 100 个 image 块。image source 三种：`base64`（media_type 限 image/png、image/jpeg、image/webp、image/gif；raw Base64 无 Data URL 前缀；编码后 ≤10 MiB；宽高各 ≤8000px）、`url`（外部 HTTPS）、`file`（file_id，要求 status ready）。
- `POST /api/v1/cloud/files`（multipart：file、name、metadata）文档声明只接受文本类文件，约 5MB；扩展名白名单含 .txt/.md/.csv/.json/.xml/.yaml/.toml/.ini/.conf/.cfg/.env/.log/.html/.css/.js/.ts/.py/.go/.rs/.java/.sql/.svg 等及无扩展名 dockerfile/makefile 等。name 清洗后 1–255 字节，不能为 `.` 或 `..`；metadata 原文 ≤8KB。
- `POST /api/v1/cloud/sessions/{id}/resources` 只接受 `{type:'file', file_id, mount_path?}`；默认挂载 `/mnt/session/uploads/<file_id>`；文件未 ready、会话归档/终止或重复挂载返回 409。挂载是会话级引用，不绑定消息。
- 文档矛盾（必须实测裁决）：send/schemas 页称图片可经 Files 上传取得 file_id，upload/schemas 页明确拒绝图片；概览页宣称任意类型 500MB 与 schemas 页 5MB 文本-only 冲突；File 对象无 status 字段但多处引用 ready 状态。

## 设计决策

- 传输链路采用**单次 multipart 发送**：扩展 `POST /api/sessions/:sessionId/messages` 为 multipart/form-data，后端在一次请求内编排上传→挂载→发送，复用现有发送锁与未知结果纪律。否决两阶段附件接口（暂存状态与孤儿清理复杂化）与纯 JSON base64 直传（请求体膨胀）。
- 图片默认走 **base64 内联**（文档限制明确）；实测若证实图片可上传再评估 file 源，不阻塞本设计。图片块存于云事件历史，不产生 File 对象。
- 通用文件**随消息发送**：上传+挂载后在消息正文追加确定性附注（每个文件一行：`\n\n[附件] <清洗后文件名> 已挂载到 <mount_path>`），云历史天然包含附件信息，Message 不为通用文件新增字段。
- 气泡内渲染真实图片；SQLite 缓存只存图片元数据，不存 base64；缓存/离线来源显示占位卡片。
- **Bot 工具（用户 2026-11-29 批准）**：新建 Bot 的云 tools 改为 `[{type:'agent_toolset_20260401'}]`（全部内置工具，含 Bash/Read/Write/DeliverArtifacts 等），替代原 tools=[]。旧 Bot 的既有会话因 Agent 快照无工具，**发送通用文件时后端拒绝**（新错误码 `FILE_TOOLS_UNAVAILABLE` 409，提示该 Bot 不支持文件读取）；图片发送不受影响（识图无需工具）。不自动更新旧 Agent 或新建会话，保持聊天连续性。
- **文件白名单扩展（用户批准）**：文本白名单之外增加常见二进制扩展名（pdf/doc/docx/xls/xlsx/ppt/pptx/zip/tar/gz/7z/rar/mp3/wav/m4a/flac/ogg/mp4/mov/avi/mkv/webm/epub）。图片仍按 MIME 走 image 部分 base64 路线，不作为 file 上传。

## 接口契约变更（v9 → v10）

- `POST /api/sessions/:sessionId/messages` 统一改为 multipart/form-data（纯文本也走 multipart，不做双格式兼容分支）：
  - `text`：字符串，trim 后 ≤20000 字符；有附件时可为空，无附件时必填。
  - `image`（可重复）：每条消息 ≤4 张；仅 PNG/JPEG/WebP/GIF；单张原始 ≤7.5MB（保证编码后 ≤10MiB）；宽高 ≤8000px 由前端校验、云端兜底。
  - `file`（可重复）：每条消息 ≤5 个；扩展名为文本白名单 + 二进制扩展（pdf/doc/docx/xls/xlsx/ppt/pptx/zip/tar/gz/7z/rar/mp3/wav/m4a/flac/ogg/mp4/mov/avi/mkv/webm/epub）；单个 ≤20MB；图片按 MIME 走 image 部分，不作为 file。
  - 请求总上限 100MB。成功响应仍 `202 {sessionId, userMessage}`。
- Message 新增 `images: [{mediaType, sizeBytes, data}]`：恒为数组，仅 user 消息可能非空，assistant 消息恒为空数组。`data` 为 base64 字符串（云来源）或 null（缓存来源）。历史 GET、POST 响应与 SSE `message.complete` 的 user 消息同形状。
- 新增错误码：`FILE_TOO_LARGE`(413)、`FILE_TYPE_UNSUPPORTED`(415)、`FILE_TOOLS_UNAVAILABLE`(409，会话 Agent 快照无文件工具时拒绝通用文件发送)；数量/空消息违规沿用 `INVALID_INPUT`(400)。发送未知仍 `SEND_OUTCOME_UNKNOWN`(502, retryable:false)。
- Bot 创建云 tools 改为 `[{type:'agent_toolset_20260401'}]`（全部内置工具）；契约 POST /api/bots 语义同步。旧 Bot 既有会话发文件被 FILE_TOOLS_UNAVAILABLE 拒绝，图片不受影响。
- SSE 帧格式、游标与恢复规则不变；**SSE `message.complete` 的 images 一律 `data:null`**（web 端 SSE 单帧 1MB 上限，base64 不走 SSE），真图只来自 POST 响应与云历史 GET；前端 upsert 消息时按索引保留已知非 null data，不被 null 覆盖。写请求头 `X-QoderBot-Client`/`X-QoderBot-Revision` 规则不变（multipart 不设 Content-Type，由浏览器/客户端生成 boundary）。

## 后端编排与错误语义

- multipart 解析用 busboy 流式硬限制（单文件、数量、总量），超限即断；新增依赖只装 server 模块。
- `session-service.sendMessage` 在现有发送锁、reserveSession 与云 idle 核对之内按序：校验 → **通用文件存在时检查会话内嵌 Agent 快照 tools 含文件工具（agent_toolset 且 Read 可用），否则 FILE_TOOLS_UNAVAILABLE** → 逐个通用文件 `uploadFile` → `addSessionResource`（仅默认挂载路径，不接受用户指定路径）→ 组装 text 块（用户文本+附注）与 image base64 块 → `sendMessage` → 归一化 userMessage（含 images）→ 缓存仅元数据。
- 失败语义：上传/挂载/校验失败发生在云发送之前，属**明确拒绝**，保留草稿与附件可重试；云端可能遗留已上传未挂载的孤儿文件，记录为已知边界，不自动删除。云发送结果未知沿用现有 `SEND_OUTCOME_UNKNOWN` 流程，不自动重发。
- `qca-client` 新增 `uploadFile`（Node 24 原生 FormData/Blob，request 封装扩展支持 FormData body）与 `addSessionResource`；上传/挂载独立超时 120s，不与普通 30s 请求混用。脱敏纪律不变：不记录文件内容、PAT、Authorization、请求正文或原始云异常。

## 前端 UI 与交互

- Composer 附件按钮与 chip 行放在输入卡片**上方新行**（卡片之外）：视觉回归冻结要求 idle 态 composer 卡片与助手气泡像素零变化、基线不可更新，卡片内不得新增可见元素。三个入口：附件按钮（文件选择器）、拖拽入卡片、剪贴板粘贴图片；chip 行图片本地缩略图（object URL）、文件名称+大小，逐项可移除；超限 inline 报错并禁用发送。新样式一律进 styles.css qb-* 区段，不改 dsbot-ui/ 冻结文件。
- 发送条件：`(text 非空 或 有附件) && 校验通过 && ready && idle`，沿用 busy/canceling 互斥。
- `api.js` 支持 FormData body；错误映射与 revision 核对不变。`useChatSession` draft 扩展 attachments；明确拒绝保留草稿与附件，`send.accepted` 清空；未知结果沿用「保留草稿、先同步核对」。
- user 气泡渲染 `images`：data 非 null 用白名单 mediaType 拼装 data: URL 的受控 `<img>`；data:null 显示离线占位卡片。assistant 消息与纯文本安全渲染规则不变（2026-12-13 注：此为本片交付时点记录；assistant 呈现规则已由 U121 修订为受控基础 Markdown，见[消息历史](2026-11-29-message-history.md#行为与边界)与 [U121 归档](2026-12-13-U121-markdown-basic-web.md)，user 纯文本与本片附件渲染边界不变）；通用文件附注按正文文本展示。
- 切 Bot/断开释放 object URL，旧回调不污染新视图。

## 缓存与历史

- SQLite messages 表新增图片元数据（mediaType、sizeBytes 的 JSON），按现有迁移模式升级；base64 永不落盘。
- 历史 GET 云来源页携带 data，缓存来源页 data:null；stale 只读纪律不变。POST 响应 userMessage.images 来自云端已接受事件，发送后立即渲染真图。
- `normalizeMessage` 扩展提取 user 事件 image 块（纯图 user 消息不再被过滤，text 为空串）；SSE 写出路径将 images data 置 null；delta 仍只处理 assistant 文本；欢迎隐藏与游标规则不变。前端消息 upsert 按索引合并 images data（incoming null 不覆盖已知 data）。

## 安全边界

- 服务端按魔数+声明 MIME+扩展名校验图片白名单；.svg 只允许作为文本文件附件上传挂载，绝不作为图片渲染。
- `<img>` 只接受白名单 mediaType 的 data: URL；不执行云端内容中的 HTML/SVG/CSS/URL；现有 CSP 保持。
- 文件名附注前清洗控制字符、限长；挂载路径只用云端默认值。
- busboy 限额在解析层执行；缓存库体积受控。

## 实测结论（2026-11-29，真实 PAT，脚本见 scripts/probe-file-*.mjs）

- **类型矩阵：全部接受（200）**——note.md/data.csv/code.py/config.json/无扩展名 dockerfile/pixel.png/pixel.jpg/doc.pdf/sheet.xlsx/archive.zip/audio.mp3/video.mp4。云端实际不执行「文本-only 白名单」，schemas 页与真实行为矛盾，以实测为准。
- **大小：4/5/6/10/20/50/100MB 均接受**，~5MB 文档上限不实。产品层自定限额：单文件 ≤20MB，请求总量 ≤100MB（图片仍 ≤7.5MB，受 base64 编码 10MiB 云上限约束）。
- **base64 图片发送成功且模型正确识图**（1×1 红色 PNG → 回答「红色」），tools=[] 也不影响识图。
- **挂载默认路径用文件名**（`/mnt/session/uploads/note.md`），不是文档说的 file_id；同名文件云端自动去重（`same-name--<hash>.md`）。附注必须使用响应返回的 mount_path。
- **重复挂载同一文件 409**（与文档一致）。
- **带 Read 工具的 Agent 成功读取挂载文件**（原样输出内容标记）；tools=[] 的 Agent 无工具可用，只会输出幻觉工具标记——挂载文件必须有文件工具才能消费。
- **上传文件 downloadable:false，`/content` 403**「Files that you uploaded cannot be downloaded」——上传仅供 Agent 消费，概览页表述正确。
- 工具格式：`{type:'agent_toolset_20260401', enabled_tools:[...]}`；省略 enabled_tools 或空数组=全部内置工具；tools=[] 或缺省=禁用全部工具。工具绑定 Agent 快照，**既有 Session 不受 Agent 更新影响**。
- 探针云资源 ID 已记录于任务输出，清理须用户另行授权。

## 验收要求

- TDD：server 覆盖 multipart 限额、编排顺序、发送前失败=明确拒绝且保留附件、发送未知不重发、缓存仅元数据、新错误码、配置切换隔离；web 覆盖附件 chip/拖拽/粘贴、FormData 发送、图片渲染与占位、失败保留附件。两端 fixture 同步契约 v10。
- 运行受影响模块完整验证：`npm --prefix server test`、`npm --prefix web test -- --run`、`npm --prefix web run build`。
- UI 验收：`dev:mock` 预览与本地联调（server+web）实际浏览器操作，检查控制台与网络；真实云验收覆盖发图识图、发文件 Agent 读取、刷新后历史恢复、离线占位、超限拒绝。
- 桌面承载 Web 继承功能，Windows 桌面按桌面文档单独验收；当前桌面启动烟测失败为已知问题，不冒充通过。移动端未实现不宣称支持。
- 流程：独立 worktree（qoder-bot-file-upload，feat/file-upload）内实现与验证；完成后提供变更说明与验证结果供用户审批合并；仅用户明确要求时提交，提交前同步 CHANGELOG。

## 验收记录（2026-11-30，feat/file-upload 工作树）

- 单元/集成：server 411/411、web 374/374（vitest 22 文件）、web build 成功、mock 边界 test:dev 2/2、reference 35/35、desktop 9/9。
- 真实云验收（真实 PAT，本地 server+web 联调，浏览器实际操作）：
  - 新建 Bot（全内置工具集）发 1×1 红色 PNG + 提问 → 模型答「红色」，气泡渲染真图。
  - 发带标记 .md 文件 + 提问 → Agent 用 Read 工具读取挂载文件并原样输出标记（附注路径生效）。
  - 整页刷新重开 Bot → 云历史恢复用户消息、文件附注与真图（images data 来自云历史）。
  - 旧 Bot（tools=[] 快照）发文件 → 409 FILE_TOOLS_UNAVAILABLE，界面提示「该 Bot 不支持文件读取」，草稿与附件保留；同 Bot 发图片不受影响（识图无需工具）。
  - 上传 .exe → chip 标错「不支持的附件类型」，发送禁用。
  - dev:mock 浏览器验收：附件按钮/chip/移除、图片发送渲染、文件附注、Enter 与按钮发送均正常；控制台无应用错误。
- 实现中发现并修复的竞态：SSE complete（data:null）先于 POST 响应到达时，send.accepted 原守卫跳过 upsert 丢真图；改为守卫保留 SSE 权威对象但合并 images data；mergeHistory 对共享 ID 同样合并 images data。
- 测试栈限制（非产品缺陷）：Vitest 5 的 fetch 包装无法序列化跨 realm（jsdom）FormData body（官方已知 bug）；MSW 集成改用手工 raw multipart 字节 body 驱动 mock，hook 层测试覆盖 FormData 构造，浏览器原生序列化由真实云验收覆盖。mock 的 multipart 解析为浏览器安全实现（Uint8Array/TextEncoder/btoa，不用 Node Buffer）。
- **未验证项**：`test:visual` 无法运行——固定 DS-Bot 源基线截图（web/visual/baselines/）从未提交且无生成脚本，属本功能之前的既有缺口；idle 输入卡片与助手气泡的像素零变化由结构保证（附件行在卡片外）+ components 计算样式测试 + reference 35/35 佐证，不冒充视觉验收通过。Windows 桌面启动烟测为既有已知问题，desktop 运行层测试 9/9 通过。移动端不在本次范围。
- 工作树说明：DS-Bot 参考源经目录 junction 指向主工作区（只读复用，git 忽略）；探针脚本 scripts/probe-file-*.mjs 保留供复核；探针与验收创建的云资源 ID 记录于任务输出，清理须用户另行授权。

## 关联文档

- [项目总览与开发指引](../../AGENTS.md)：功能索引（实现时新增本条目）。
- [接口契约](../api-contract.md)：v10 消息发送与 Message.images；[共享业务核心](../core.md)、[Web 前端](../web.md)。
- 定位入口：[会话服务](../../server/session-service.mjs)、[QCA 客户端](../../server/qca-client.mjs)、[消息路由](../../server/routes/sessions.mjs)、[SSE 归一化](../../server/sse.mjs)、[输入框](../../web/src/components/Composer.jsx)、[聊天 hook](../../web/src/useChatSession.js)、[API 封装](../../web/src/api.js)。
- 配套功能：[SSE 聊天](./2026-11-29-sse-chat.md)、[消息历史](./2026-11-29-message-history.md)、[缓存与云端同步](./2026-11-29-cache-sync.md)、[异常提示与配置隔离](./2026-11-29-error-isolation.md)。