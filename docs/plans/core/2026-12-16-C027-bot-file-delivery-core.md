# C027 Bot 交付文件消息投影、缓存与受控下载共享核心

日期：2026-12-16
编号：C027
类别：core
目标端：共享纯核心（server 根；服务器版 BFF / 桌面受限 IPC / 移动 App 内业务层传输适配）
状态：已关闭（Not planned，Issue #85；按 Web 优先零依赖新工作模式冻结为参考 backlog）
Issue：[#85](https://github.com/xjq/qoder-bot/issues/85)
类型：新增
基线：84bb92c5fd2107d63dca5dec86f73c05605d9d31

## 单一目标

在共享纯核心一次实现“Bot 在对话中直接向用户发送交付文件”的数据投影、元数据缓存与受控下载通道，并向服务器版 BFF、桌面受限 IPC 与移动 App 内业务层提供统一传输适配，使各端可在聊天消息中展示交付文件卡片并安全下载/保存。

## 本次范围与不做

- **本次包含**：
  - **交付文件事件归一化（实时 SSE + 历史/合并时间线）**：依据 [C026](2026-12-16-C026-artifact-delivery-capability.md) 取证结论，在 [server/sync-service.mjs](../../../server/sync-service.mjs) 与 [server/stream.mjs](../../../server/stream.mjs) 解析 `agent.artifact_delivered` 事件，将其投影为聊天消息流中的确定性结构（含 `fileId`、`filename`、`sizeBytes`、`contentType`、`sessionId`、`createdAt`，不混入用户上传 `images` 字段或文本附注），并在 [server/session-service.mjs](../../../server/session-service.mjs) 的会话历史与 Bot 级合并时间线（C019）中保持时间顺序、游标与去重一致。
  - **SQLite 元数据缓存**：扩展 [server/cache-shape.mjs](../../../server/cache-shape.mjs) 与 SQLite 缓存表，仅持久化交付文件元数据（`fileId`、`filename`、`sizeBytes`、`contentType`），**永不落盘文件内容或短时预签名 URL**；离线/缓存来源清晰标识 `source: 'cache'`，遵守既有 stale 只读纪律与每 PAT 隔离。
  - **云端取链与受控下载**：在 [server/qca-client.mjs](../../../server/qca-client.mjs) 新增 `getFileContent(fileId)` 获取短时预签名 URL，严格校验目标 `sessionId` / `fileId` 归属当前配置 PAT 与会话上下文；执行安全边界校验（文件名控制字符/路径穿越清洗、禁止开放重定向或向非白名单主机透传 PAT、脱敏日志、独立超时与取消信号支持）。
  - **三端传输适配**：
    - 服务器版 BFF：升级 [docs/api-contract.md](../../api-contract.md) 版本，新增交付文件消息字段与受控流式代理下载端点（返回 `Content-Disposition: attachment`、安全 `Content-Type` 如 `application/octet-stream` 或受控白名单类型与 `X-Content-Type-Options: nosniff`，**绝不把云预签名 URL 或 PAT 暴露给浏览器**）。
    - 桌面端受限 IPC：在 [desktop/src/ipc.mjs](../../../desktop/src/ipc.mjs) 与主进程业务层新增受限文件保存接口（由主进程校验归属、调用系统保存对话框并流式写入磁盘，不经 JSON IPC 传输二进制文件内容，不暴露预签名 URL/PAT）。
    - 移动端 App 内业务层：更新 [mobile/src/business/types.ts](../../../mobile/src/business/types.ts) 与业务层下载方法，由 App 内受信任业务层直连 QCA 取链并流式下载到应用私有临时目录，返回本地受控路径供系统保存/分享消费。
  - **三端独立 fixture 与核心边界守卫**：同步 `server/test/core-boundary.test.mjs`（确保纯核心零 Node/Express/Buffer 依赖）及 `server`/`desktop`/`mobile` 各自独立 fixture 与回归测试。
- **本次不做**：
  - 不做五端界面与交互（归 [C171](2026-12-16-C171-bot-file-delivery-web.md)–[C175](2026-12-16-C175-bot-file-delivery-ios.md)）。
  - 不做文件内联预览、图片直出气泡（首版统一以文件卡片 + 点击下载/保存交付）、HTML/SVG 渲染执行或外链直跳。
  - 不做会话级产物目录管理面板（归 [C012](2026-12-05-C012-artifact-source.md) 与 [C151](2026-12-05-C151-artifact-list-web.md)–[C155](2026-12-05-C155-artifact-list-ios.md)），不改用户上传文件链路。

## 现状交叉核验

- **纯核心边界**：[共享业务核心](../../core.md) 要求纯核心留在 `server/` 根且不依赖 Node/Express/Buffer；流式落盘/Express 响应代理分别留在平台适配层（`server/routes/`、`desktop/src/`、`mobile/src/`）。
- **代码现状**：
  - [server/sync-service.mjs](../../../server/sync-service.mjs#L51-L74) 的 `normalizeMessage` 忽略 `agent.artifact_delivered` 事件。
  - [server/stream.mjs](../../../server/stream.mjs#L89-L120) 未将交付文件事件转为前端可消费帧。
  - [server/cache-shape.mjs](../../../server/cache-shape.mjs#L31-L42) 的 `projectMessage` 仅含 `text`/`images`/`createdAt`。
  - [server/qca-client.mjs](../../../server/qca-client.mjs#L144-L152) 无 `getFileContent`；[desktop/src/ipc.mjs](../../../desktop/src/ipc.mjs#L4-L18) 与 [mobile/src/business/types.ts](../../../mobile/src/business/types.ts#L14-L22) 无交付文件定义。

## 前置依赖与冲突

- **强依赖**：依赖 [C026 Bot 交付文件事件与受控下载能力取证](2026-12-16-C026-artifact-delivery-capability.md) 确认 `agent.artifact_delivered` 精确字段、事件归属关系与 `/files/{file_id}/content` 错误/重定向行为。
- **契约与安全冲突保护**：BFF HTTP 契约仅在批准实施后于 [docs/api-contract.md](../../api-contract.md) 统一升级版本，不在本候选预写未批准路径或错误码；下载不得绕过 `X-QoderBot-Revision` 与 PAT 隔离；不得把用户上传文件（`downloadable: false`）误判为可下载交付物。

## 独立验证

- **事件与历史投影（合成上游 + 专用临时目录）**：注入实时 SSE 与历史 `listEvents` 中的 `agent.artifact_delivered` 事件（含同名不同 `file_id`、特殊字符文件名、超长文件名、多文件同轮交付），断言消息投影、合并时间线排序、SQLite 仅存元数据（库内不含文件内容与预签名 URL）及断线重连无重复。
- **受控下载与安全边界**：合成上游返回预签名 URL 与字节流，验证 BFF 流式代理（响应头含 `Content-Disposition: attachment`、`X-Content-Type-Options: nosniff`，不泄露上游 URL/PAT）、桌面受限 IPC 校验（拒绝非法 `fileId`/越权路径/私有键）与移动业务层下载；覆盖 401/403/404/410/超时/取消/跨 PAT 隔离（PAT A 文件不得被 PAT B 请求或下载）。
- **回归命令**：分别运行 `npm --prefix server test`、`npm --prefix desktop test`、`npm --prefix mobile test -- --runInBand` 与 `npm --prefix mobile run typecheck`。
- **验证边界**：合成上游回归通过仅证明共享核心与三端传输适配达标，不代表真实云端或五端 UI 验收通过。本次仅产出候选规划文档，未执行测试。

## 完成判定

共享纯核心完成 `agent.artifact_delivered` 实时与历史/时间线投影、SQLite 元数据缓存、`qca-client` 受控取链与归属/PAT 隔离，以及 BFF 契约、桌面受限保存 IPC 与移动业务层独立 fixture 回归全绿，即判定 C027 完成。
五端 UI 验收（C171–C175）与真实云实测不作为本片完成条件。
