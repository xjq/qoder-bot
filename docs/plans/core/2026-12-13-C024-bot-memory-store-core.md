# C024 Bot 专属 QCA Memory Store 绑定与 Session 挂载共享核心

日期：2026-12-13
编号：C024
类别：core
目标端：共享纯核心（server 根；Web/桌面/移动共享业务层消费，无新增独立 UI）
状态：已发布 Issue（#66，Backlog，待架构设计）
Issue：[#66](https://github.com/xjq/qoder-bot/issues/66)
类型：新增
基线：84bb92c5fd2107d63dca5dec86f73c05605d9d31

## 单一目标

在共享纯核心（`server/` 根）为每个 Bot 建立并绑定一个专属 QCA Managed `Memory Store`（`/api/v1/cloud/memory_stores`），将其权威 ID 记录在对应 Agent 的云 `metadata` 中，并在创建 Session 时通过 `resources` 自动挂载，为跨 Session 长期记忆与后续 Dream 整理（[C025](2026-12-13-C025-context-dream-session-rotation-core.md)）提供云端权威底座。

## 本次范围与不做

- **本次包含**：
  - 在 [server/qca-client.mjs](../../../server/qca-client.mjs) 接入 QCA Managed Mode `Memory Store` 最小方法集（创建 `POST /api/v1/cloud/memory_stores`、只读列表/详情核对 `GET /api/v1/cloud/memory_stores*`、可选归档），并在 `createSession` 支持传入 `resources: [{ type: 'memory_store', memory_store_id }]`。
  - 在共享核心中为 Bot 维护专属 `Memory Store` 绑定指针（写入 Agent 云 `metadata`，遵循同 Bot 元数据写互斥与 OCC `version`，保留 `name`、`system`、`description`、`tools` 及其他 metadata 键不丢失）：
    - 新建 Bot 或为尚无绑定指针的存量 Bot 创建新 Session 时，按共享操作守卫确保该 Bot 拥有唯一专属 `Memory Store`（并发防重、已存在则复用，不重复创建）；
    - 创建新 Session 时自动将当前绑定的 `memory_store_id` 经 `resources` 挂载；
    - 暴露内部受控指针切换能力（供 [C025](2026-12-13-C025-context-dream-session-rotation-core.md) 在 Dream copy-on-write 产出新 `Memory Store` 后原子更新指针）。
  - 异常与未知结果边界：`Memory Store` 创建或 Agent metadata 绑定响应丢失/失败时，先走只读核对（按名称/metadata 标签查列表及 Agent 当前 metadata），不自动重放写请求；禁止因为 `Memory Store` 不可用而伪造本地权威记忆库。
  - 缓存投影与隔离：若缓存记录 `memoryStoreId` 仅作为只读投影随云同步刷新，严格遵守 PAT / revision / Bot 归档隔离。
- **本次不做**：
  - 不做记忆条目查看/编辑/删除 UI（归 [C004](2026-12-05-C004-memory-source.md)、[C111](2026-12-05-C111-memory-inspection-web.md)–C115、[C015](2026-12-05-C015-memory-correction-capability.md)、[C017](2026-12-05-C017-memory-forget-capability.md)）。
  - 不做上下文水位监测、Dream 触发或 Session 轮换（归 [C025](2026-12-13-C025-context-dream-session-rotation-core.md)）。
  - 不重建或强行迁移存量已存在的老 Session（是否对存量 Session 动态 `addSessionResource` 在架构设计阶段结合上游能力明确，默认不重建老 Session）。
  - 不引入本地 SQLite 权威记忆库，不切换 Forward identity，不新增面向用户的设置开关或上下文展示 UI。

## 现状交叉核验

- **架构与记忆边界**：[项目开发指引](../../../AGENTS.md#L7-L13)规定云端为业务数据权威、不采用 Forward identity；[会话规则](../../features/2026-11-29-session-lifecycle.md#L11-L12)明确首版无独立长期记忆，历史累积不等于跨会话记忆。
- **代码现状（均无 Memory Store 接入）**：
  - [server/qca-client.mjs](../../../server/qca-client.mjs#L120-L152)：未接入 `/memory_stores*`；`createSession`（[L137-L138](../../../server/qca-client.mjs#L137-L138)）仅传 `{ agent, environment_id, metadata }`，未传 `resources`；`addSessionResource`（[L150-L151](../../../server/qca-client.mjs#L150-L151)）仅支持 `type: 'file'`。
  - [server/bot-format.mjs](../../../server/bot-format.mjs#L131-L140)：`buildAgentBody` 仅设置 `name`/`model`/`system`/`description`/`tools`，无 `memory_store` 相关元数据约定。
  - [server/session-service.mjs](../../../server/session-service.mjs#L175-L212)：`startSession` 创建 Session 时仅准备默认环境与欢迎标记，未挂载任何 Memory Store。
  - [server/errors.mjs](../../../server/errors.mjs#L1-L34)：无 Memory Store 相关特定错误码，沿用统一脱敏与未知结果错误契约。
- **公开上游依据**：QCA Managed Mode 文档提供 `POST /api/v1/cloud/memory_stores`（`name`、可选 `description`/`metadata`，返回 `memstore_` ID）与 `GET /api/v1/cloud/memory_stores*`，以及 `POST /api/v1/cloud/sessions` 的 `resources: [{ type: 'memory_store', memory_store_id }]`。上述端点尚未在本仓库执行真实云探针验证。
- **既有候选关系**：本片为 QCA 原生 `Memory Store` 基础设施接入，与 [C004](2026-12-05-C004-memory-source.md)（只读记忆条目来源与权限取证）互补，作为 [C025](2026-12-13-C025-context-dream-session-rotation-core.md) 的前置依赖。

## 前置依赖与冲突

- **上游契约核对**：
  1. 确认 `POST /api/v1/cloud/agents/{id}` 更新 `metadata` 是否使用 OCC `version` 及合并/覆盖语义，避免抹除既有 `qoderbot_*` metadata 键。
  2. 确认 `POST /api/v1/cloud/sessions` 同时携带 `agent`（而非已废弃的 `agent_id`）、`environment_id`、`metadata` 与 `resources: [{ type: 'memory_store', memory_store_id }]` 时的精确请求/响应 schema。
  3. 确认单个 PAT 账号下 `Memory Store` 的数量配额、命名约束（1–255 字符无控制字符）及权限拒绝（403）/限流（429）行为。
- **半成功与防重边界**：创建 `Memory Store` 与写回 Agent `metadata` 为两步云写，必须以 Bot 级互斥锁防并发重创，并在第一步成功、第二步失败或未知时经只读列表按稳定 `metadata` 标记核对复用，不得反复创建孤儿 `Memory Store`。
- **契约与多端**：若需在内部或 BFF 暴露只读字段，统一在 [docs/api-contract.md](../../api-contract.md) 维护并同步各端独立 fixture；真实云资源创建与费用另需授权。

## 独立验证

- **黄金路径（合成上游 + 临时目录）**：新建 Bot（或为无绑定 Bot 开始首会话）时创建 1 个专属 `Memory Store`、将其 ID 写入 Agent `metadata`，随后 `POST /sessions` 请求体携带 `resources: [{ type: 'memory_store', memory_store_id }]`；已有绑定指针的 Bot 再次创建 Session 时直接复用同一 `memory_store_id`，零重复创建。
- **指针切换（为 C025 铺路）**：调用指针更新能力将 Bot 绑定从 `memstore_old` 切至 `memstore_new`，确认 OCC `version` 校验生效、Agent 原有名称/分组/头像/提示词及其他 metadata 完整保留，之后新建 Session 挂载 `memstore_new`。
- **并发与半成功核对**：同 Bot 并发初始化仅创建一次 `Memory Store`；注入“Store 创建成功但 Agent metadata 写回 409/5xx/超时”，再次核对时复用已建 Store 而非新建第二个孤儿 Store。
- **权限、归档与身份隔离**：401/403 明确报错不降级本地记忆；已归档 Bot 禁止创建或绑定 Store；PAT 切换/`CONFIG_CHANGED` 中止迟到写回，A 账号 Store ID 不得写入 B 账号 Bot 或缓存。
- **跨端回归**：运行 [AGENTS 验证命令](../../../AGENTS.md#L156-L161) 覆盖受影响模块测试与构建。
- **验证边界**：合成上游通过不代表真实云端 `Memory Store` 挂载与读写已实测；真实云验证另获授权。

## 完成判定

共享纯核心完成 Bot 专属 QCA `Memory Store` 创建/绑定/指针切换、Session 创建自动挂载、并发防重与半成功只读核对、身份与归档隔离，且受影响模块自动化测试通过，即判定本片完成。
不包含记忆查看/更正/忘记 UI、上下文监测、Dream 触发或真实云实测。
