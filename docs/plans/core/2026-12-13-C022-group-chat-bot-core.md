# C022 群聊 Bot 创建、列表投影与成员管理共享核心

日期：2026-12-13
编号：C022
类别：core
目标端：共享纯核心（server 根；服务器版 BFF / 桌面 IPC / 移动 App 内业务层传输适配）
状态：已发布 Issue（#59，Backlog，待架构设计）
Issue：[#59](https://github.com/xjq/qoder-bot/issues/59)
类型：新增
基线：84bb92c5fd2107d63dca5dec86f73c05605d9d31

## 单一目标

在共享纯核心一次实现“将群聊作为配置 QCA 原生 `multiagent` 委派能力的独立 Coordinator Bot”的生命周期管理：创建群聊 Bot、列表与缓存投影中区分普通 Bot 与群聊 Bot、查看与增删群成员（OCC `version` 互斥与未知结果只读核对），并向服务器版 BFF、桌面受限 IPC 与移动 App 内业务层提供统一传输适配。

## 本次范围与不做

- **本次包含**：
  - **群聊 Bot 创建**：校验群名称、头像、操作 ID（`operationId` 透传 `Idempotency-Key`）与初始成员 Bot ID 列表（均须为当前 PAT 下存在且未归档的普通 Bot，禁止把群聊嵌套为成员或重复成员）；构造包含 `multiagent: { type: 'coordinator', agents: [...] }` 与 `agent_toolset_20260401` 的 Agent 创建正文，以及群聊专属 Coordinator 系统提示词（约定 `@成员` 点名触发、未 `@` 时自动判断哪些成员回答、支持成员回复中互相 `@` 接力及最大轮次上限防循环）。
  - **列表与缓存投影**：在 [server/bot-format.mjs](../../../server/bot-format.mjs) 与 [server/cache-shape.mjs](../../../server/cache-shape.mjs) 归一化群聊标识（如 `kind: 'chat' | 'group'` 与成员摘要，最终字段在架构设计定案），使普通单聊 Bot 与群聊 Bot 清晰区分，同时与侧栏[Bot 分组](../../features/2026-11-29-bot-groups.md)正交不混淆；SQLite 仅保存归一化投影缓存，不自建本地群权威库。
  - **成员查看与更新（增删成员）**：复用 [server/bot-service.mjs](../../../server/bot-service.mjs) 同 Bot `metadataMutation` 互斥守卫与 OCC `version` 读取-更新链路，更新群聊 Agent 的 `multiagent.agents`（及同步群聊 Coordinator 提示词中的成员名录），不抹除 `description`（头像/分组）、`tools`、`skills` 或未知元数据；支持冲突明确报错不自动重试、响应丢失只读核对（`check*`）及成员 Bot 已被归档时的容错标识。
  - **归档与隔离**：群聊 Bot 复用既有 Bot 归档与活动检查守卫（归档群聊不归档任何成员 Bot）；全路径遵守每 PAT / revision / cache generation 隔离。
  - **三端传输适配**：同步 [docs/api-contract.md](../../api-contract.md) 版本、桌面 [desktop/src/ipc.mjs](../../../desktop/src/ipc.mjs) 白名单校验与移动 [mobile/src/business/types.ts](../../../mobile/src/business/types.ts) 类型及三端各自独立 fixture。
- **本次不做**：
  - 不做群聊多成员对话流、子 Thread 事件归并、发言者气泡归属投影与 `@` 消息解析（归 [C023](2026-12-13-C023-group-chat-stream-core.md)）。
  - 不做五端界面与交互（归 [C161](2026-12-13-C161-group-chat-web.md)–[C165](2026-12-13-C165-group-chat-ios.md)）。
  - 不做多人类用户账号、群聊嵌套群聊、成员 Bot 批量联动归档，也不修改普通单聊 Bot 的[固定系统提示词](../../features/2026-11-29-system-prompt.md)政策。

## 现状交叉核验

- **架构与核心边界**：[项目开发指引](../../../AGENTS.md#L5-L13)与[共享业务核心](../../core.md#L12-L32)要求纯核心留在 `server/` 根，不得依赖 Node/Express/Buffer，且新增纯模块须同步 `core-boundary.test.mjs`。
- **Bot 格式与元数据写现状**：
  - [server/bot-format.mjs](../../../server/bot-format.mjs#L96-L140) 的 `normalizeAgent` 仅投影 `id`/`name`/`avatar`/`group`/`welcomeEnabled`，`buildAgentBody` 未支持 `multiagent` 字段。
  - [server/bot-service.mjs](../../../server/bot-service.mjs) 已为重命名/分组提供 `metadataMutation` 互斥与 OCC `version` 只读核对范式，但尚无成员列表更新与核对方法。
  - [server/runtime.mjs](../../../server/runtime.mjs#L178-L234)、[desktop/src/ipc.mjs](../../../desktop/src/ipc.mjs#L4-L18)、[mobile/src/business/types.ts](../../../mobile/src/business/types.ts#L1-L48) 与 [docs/api-contract.md](../../api-contract.md) 均无群聊创建、群聊标识或成员管理接口。
- **分组正交性**：[Bot 分组正式规则](../../features/2026-11-29-bot-groups.md#L11-L23)明确侧栏分组存于 `description.group` 且无独立空组资源；群聊为独立 Managed Agent，与侧栏分组互不替代。

## 前置依赖与冲突

- **上游取证前置（已完成）**：依据 [C001 QCA Multiagent 委派与群聊事件流能力取证](../../features/2026-12-13-qca-multiagent-group-capability.md)（#58/PR #69 已合入）确认的结论：`multiagent` 创建/更新无需 `x-qoder-beta`、OCC 必带当前 version、成员变更为快照语义（仅新 Session 生效）、归档成员在既有快照内仍可委派；本片须如实向调用方返回成员变更生效状态，不得擅自重建或静默销毁既有群聊 Session。
- **契约与边界**：BFF HTTP 契约仅在批准实施后于 [docs/api-contract.md](../../api-contract.md) 统一升级版本，不在本候选预写未批准端点名或错误码；纯核心新增文件须同步 `server/test/core-boundary.test.mjs`。
- **权限与成本**：真实云创建群聊 Agent 另需用户明确授权；合成上游回归不代表真实云验收通过。

## 独立验证

- **黄金路径（合成上游 + 专用临时目录）**：创建含两个普通成员 Bot 的群聊 Agent，断言上游请求携带 `Idempotency-Key`、`agent_toolset_20260401`、`multiagent.type === 'coordinator'` 及成员列表；列表与缓存归一化正确返回群聊标识与成员摘要，且不把普通 Bot 误判为群聊或把侧栏分组误判为群聊。
- **成员增删与互斥**：读取群聊当前 `version` 后增删成员，断言保留既有 `description`/`tools`/`skills`；注入 409 OCC 冲突断言明确拒绝且零自动重试；注入响应丢失后调用只读核对，确认按基准版本与成员集合精确判定，无法确认时保持未知。
- **非法输入与边界**：注入空成员、重复成员、不存在或已归档成员、将另一群聊作为成员（嵌套）以及归档群聊时检验不误删成员 Bot；均按预期拒绝或隔离。
- **归档成员容错与跨 PAT 隔离**：某成员 Bot 被归档后读取群聊列表/详情仍可稳定渲染并标注已归档状态；PAT A/B 切换与迟到回调不得跨身份写入群聊缓存或污染成员列表。
- **三端传输与回归**：分别在 `server`、`desktop`（IPC 白名单与字段校验）与 `mobile`（业务层类型与独立 fixture）运行 [AGENTS 验证命令](../../../AGENTS.md#L156-L161)。
- **验证边界**：合成上游通过仅证明共享核心与三端传输适配正确，不代表真实云 Multiagent 创建或五端 UI 已验收。本次仅产出候选规划文档，未执行测试或任何云操作。

## 完成判定

共享纯核心（`server/` 根）完成群聊 Bot 创建、列表与缓存投影、成员增删与只读核对、归档与 PAT 隔离，以及 BFF 契约、桌面受限 IPC 与移动 App 内业务层独立 fixture 回归全部通过，即判定本片完成。
不以群聊多成员对话流解析（C023）、五端 UI（C161–C165）或真实云实测作为本片完成条件。
