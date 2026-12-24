# C026 Bot 交付文件事件与受控下载能力取证

日期：2026-12-16
编号：C026
类别：core
目标端：共享纯核心
状态：已关闭（Not planned，Issue #84；按 Web 优先零依赖新工作模式冻结为参考 backlog）
Issue：[#84](https://github.com/xjq/qoder-bot/issues/84)
类型：能力取证
基线：84bb92c5fd2107d63dca5dec86f73c05605d9d31

## 单一目标

核实 QCA Managed Agent 通过内置工具 `DeliverArtifacts` 向用户交付文件的真实上游行为：确认 `agent.artifact_delivered` 事件在实时 SSE 与历史 `listEvents` 中的精确 schema、与 `agent.message` 的顺序关系、以及 `GET /api/v1/cloud/files/{file_id}/content` 预签名下载的返回结构与错误语义，为共享核心实现（C027）提供可复核证据。

## 本次范围与不做

- **本次包含**：
  - 核对 QCA 官方文档与实测行为：Agent 在沙箱 `/data/` 写入文件并调用 `DeliverArtifacts` 后，实时 SSE 与 `GET /api/v1/cloud/sessions/{id}/events` 是否均返回 `agent.artifact_delivered` 事件，及其精确字段（`id`、`file_id`、`original_filename`、`size`、`content_type`、`processed_at` 等）。
  - 核对 `GET /api/v1/cloud/files/{file_id}/content` 的响应结构（`url`、`expires_at`）、下载二进制内容时的 HTTP 头/重定向/大小限制、过期或无权/不存在时的状态码（403/404/410），以及与用户上传文件（`downloadable: false` 返回 403）的区分方式。
  - 核对固定系统提示词（`你是{{name}}，可以完成各种各样的任务。`）下，新建 Bot（含 `agent_toolset_20260401`）在用户索要文件交付物时是否会自动调用 `DeliverArtifacts`，以及旧 Bot（无工具快照）的行为边界。
  - 核对本能力与 [C012 生成产物目录的权威来源取证](2026-12-05-C012-artifact-source.md) 的文件身份一致性，避免两套元数据或重复取证。
- **本次不做**：
  - 不修改业务代码、契约（`docs/api-contract.md`）、缓存 schema 或任何端侧 UI（归 [C027](2026-12-16-C027-bot-file-delivery-core.md) 与 [C171](2026-12-16-C171-bot-file-delivery-web.md)–[C175](2026-12-16-C175-bot-file-delivery-ios.md)）。
  - 不做产物目录管理面板（归 [C151](2026-12-05-C151-artifact-list-web.md)–[C155](2026-12-05-C155-artifact-list-ios.md)）、不做用户上传文件改造、不做内联图片/HTML 预览。
  - 未获用户明确云资源与费用授权前，不创建或调用真实云探针。

## 现状交叉核验

- **工具配置现状**：[文件上传正式文档](../../features/2026-11-29-file-upload.md#L22) 与 [#L74](../../features/2026-11-29-file-upload.md#L74) 确认新建 Bot 的 `tools` 为 `[{type:'agent_toolset_20260401'}]`（启用全部内置工具，含 `Write`/`Bash`/`DeliverArtifacts`），旧 Bot 既有 Session 快照可能无工具。
- **文件下载实测缺口**：[文件上传实测边界](../../features/2026-11-29-file-upload.md#L73) 仅证明用户上传文件 `downloadable: false`（`/content` 返回 403），尚未实测 Agent 经 `DeliverArtifacts` 产出的 `downloadable: true` 文件。
- **事件与客户端现状**：[server/sync-service.mjs](../../../server/sync-service.mjs#L51-L74) 仅归一化 `user.message` 与 `agent.message`；[server/stream.mjs](../../../server/stream.mjs#L89-L120) 将其他事件降级为 `cursor`；[server/qca-client.mjs](../../../server/qca-client.mjs#L144-L152) 无 `getFileContent` 方法。
- **固定提示词边界**：[固定系统提示词](../../features/2026-11-29-system-prompt.md#L11-L15) 锁定普通 Bot 正文，不得未经评审擅自修改；若取证确认模型不会自动调用 `DeliverArtifacts`，须在取证结论中单独提出评审议题。

## 前置依赖与冲突

- 无前置开放 Issue；与 [C012](2026-12-05-C012-artifact-source.md) 共享 QCA Files 语义但目标不同（C026 聚焦对话内 `agent.artifact_delivered` 事件与下载，不阻塞于目录列表）。
- 真实云探针须另获用户对测试资源与云费用的明确授权；探针记录必须脱敏，不得保留 PAT、预签名 URL、Authorization 或真实用户数据。

## 独立验证

- **文档与合成验证**：对照 QCA 公开文档整理 `agent.artifact_delivered` 与 `/files/{file_id}/content` 契约清单，并用合成响应核验边界场景（含缺失字段、大文件、同名不同 `file_id`、不可下载 403、过期 URL）。
- **获批真实云探针**（需明确授权后执行）：在隔离测试会话中要求含 `agent_toolset_20260401` 的 Bot 生成一个无敏感内容的示例文件（如文本与二进制各一）并交付；记录 SSE 与 `listEvents` 原始事件结构（脱敏后）、`GET /files/{file_id}/content` 返回与实际下载字节校验，以及过期/非法 `file_id` 错误码。
- **验证边界**：仅文档对照或合成测试不能替代真实云行为取证；本次仅创建候选规划文档，未执行探针或修改代码。

## 完成判定

形成可复核的取证记录（覆盖 `agent.artifact_delivered` 实时与历史 schema、与 `agent.message` 关系、`/files/{file_id}/content` 响应/错误/重定向语义、工具触发实况及安全约束），给出明确可行/限制结论，即判定 C026 完成。
不以共享核心实现（C027）或五端 UI（C171–C175）作为本片完成条件。
