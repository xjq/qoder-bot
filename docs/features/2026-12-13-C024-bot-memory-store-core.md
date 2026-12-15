# 2026-12-13 Bot 专属 QCA Memory Store 绑定与 Session 挂载共享核心（C024 归档）

原规划编号：C024（core）。原 plan：`docs/plans/core/2026-12-13-C024-bot-memory-store-core.md`（本记录落库后已移除，下游引用统一指向本文）。
Issue：[#66](https://github.com/xjq/qoder-bot/issues/66)（原生状态 Done）；PR：[#70](https://github.com/xjq/qoder-bot/pull/70)（`Closes #66`，分支 `core/c024-memory-store-binding`）。
合并状态：以 merge commit `80e3c5af408b057bc0ac521ebcad84796a3a706d` 合入 master（2026-12-13T16:04:04Z），PR head `c3bae5984fdadbf40199cd1447d609d1db58838d`，设计核对基线 `5913309`，plan 基线 `84bb92c`。未发布产品版本，未部署公网。
完成判定：**满足原 plan 口径**（共享纯核心完成创建/绑定/指针切换、Session 自动挂载、并发防重与半成功只读核对、身份归档隔离，受影响模块自动化测试通过即完成；真实云实测为人工授权后的超额完成项），按整片完结归档。

## 实际交付范围

共享纯核心（`server/` 根）一次实现「每个 Bot 绑定唯一专属 QCA Managed Memory Store，新建 Session 自动经 `resources` 挂载」，云端 Agent metadata 为唯一权威，三端（服务器 BFF / 桌面 IPC / 移动 App 内业务层）共享生效，无新增 HTTP 路由、无新 IPC/UI：

- **云客户端最小方法集**：`createMemoryStore` / `listMemoryStores` / `getMemoryStore` / `updateAgentMetadata`（operation 复用 `updateAgent` 语义：409→`BOT_UPDATE_CONFLICT`、5xx→`UPDATE_OUTCOME_UNKNOWN`）；`createSession` 增可选第 4 参 `resources`，不传时请求体与现状逐字节一致。
- **指针与标记约定**：Agent 云 metadata 键 `qoderbot_memory_store_v1`，值为 JSON 编码平面字符串 `{"id":"memstore_…"}`（≤512 字符，与欢迎标记同范式）；Store 命名 `qoderbot-memory-<agentId>`，Store 自身 metadata 写稳定标记 `qoderbot_agent_id: <agentId>` 作为半成功只读核对唯一依据；写入采用全量合并写，保留全部既有键（含未知键）。
- **绑定原语 `bindBotMemoryStore`**：完整复刻 bindBotSkill/updateBotName 写范式——`metadataMutation` 互斥、归档检查、新鲜读 OCC `version`、已绑定幂等零写、写后观察核对（既有 metadata 键与投影字段保留、version 递增）、`UPDATE_OUTCOME_UNKNOWN` 只读核对不重放、`expectedCurrentId` 前置核对（不符→`BOT_UPDATE_CONFLICT`）。
- **编排 `ensureBinding`**：指针信任复用零云写 → 按标记只读核对防孤儿（唯一命中复用）→ 创建 → 绑定；创建响应丢失只读核对，不唯一保持 `MEMORY_STORE_CREATE_UNKNOWN` 不重放；绑定未知映射为 `MEMORY_STORE_BIND_UNKNOWN`。
- **指针切换 `switchBinding`**（C025 内部能力，无 HTTP 入口）：只读确认新 Store 可访问（非归档、ID 一致）后原子切换指针，不归档旧 Store。
- **Session 挂载**：`startSession` 仅 `!session` 新建分支在默认环境准备后插入 `ensureBinding` 并携 `resources:[{type:'memory_store',memory_store_id}]` 创建；复用既有会话分支零改动，`uncertainStarts` 语义不变。
- **错误码**：`MEMORY_STORE_CREATE_UNKNOWN` / `MEMORY_STORE_BIND_UNKNOWN`（502，retryable:false）。
- **契约 v15**：错误码表、`POST /api/bots` 与 `POST /api/bots/:botId/session` 行为描述更新；不新增路由、不改 `Bot`/`Session` 对象字段、不改 SSE 帧。
- **各端独立 fixture**：web api.js 错误映射 + 502 矩阵；mobile errors.ts 映射 + 新 errors.test.ts；desktop 打包白名单与闭包测试纳入新模块。
- **取证脚本**：`scripts/probe-memory-store.mjs`（不打印 PAT，资源用后归档）。

## 真实云探针定稿（2026-12-13，人工授权，pat-test，api.qoder.com）

设计阶段两项阻塞性待确认项经授权探针定稿（探针 Agent/Store/Session 均已归档清理）：

1. `POST /agents/{id}` 支持 metadata 更新，**按键合并**保留旧键；OCC `version` 生效（过期 version→409 conflict_error）。
2. `POST /memory_stores` 返回 **201**、`memstore_*` ID，GET 列表/详情/归档可用；`POST /sessions` 接受 `resources:[{type:'memory_store',memory_store_id}]` 且 POST/GET 均回显。

与设计评论的已披露偏差：契约版本定为 v15（设计写 v14 时 C021 尚未合入，v14 已被占用）；非阻塞默认项 7 定案为 resources 回显**不纳入** Session 创建成功校验（保守保持既有欢迎校验口径，零回归）。

## 行为与边界（实现与 UI 不得伪称）

- QCA 无 Memory Store 创建幂等承诺：只按稳定标记只读核对复用，**绝不自动重放创建或绑定**；核对不唯一保持未知，禁止伪造本地权威记忆库。
- 已有绑定指针直接信任复用（零额外云写）；Store 上游失效表现为明确的会话创建错误，**不自动重建第二个 Store**。
- 老 Session 不补挂载、不重建（设计明确）；存量 Bot 首次新建会话时才建立绑定；换新 Store 后的迁移归 C025 轮换。
- 指针写入与改名/分组/Skill 绑定共用 `metadataMutation` 互斥与 OCC，不覆盖 name/system/description/tools 及既有 metadata 键；不阻断 Session 创建、发送或 SSE。
- 401/403 明确报错不降级；归档 Bot 零云写 `BOT_ARCHIVED`；PAT 切换 `CONFIG_CHANGED` 中止迟到写回，跨账号不串写。
- 本片不在 SQLite 缓存记录 `memoryStoreId` 投影（云 metadata 为权威，守卫内新鲜读取）；不做记忆条目查看/更正/忘记 UI（C004、C111–C115、C015、C017）、不做水位监测/Dream/轮换（C025）、不做 Store 归档、不切换 Forward identity、无用户设置开关。

## 实现定位

- `server/memory-store-service.mjs`：核心编排（:22 `readbackByAgent` 按标记完整分页唯一命中；:43 `ensureBinding`；:84 `switchBinding`；:96 导出面，无 HTTP 路由）。
- `server/bot-format.mjs`：:76-77 指针键/标记键常量；:79 `validateMemoryStoreId`；:85 `parseMemoryStorePointer`；:96 `mergeMemoryStorePointer` 全量合并写。
- `server/bot-service.mjs:308`：`bindBotMemoryStore` 绑定原语（互斥/OCC/幂等/观察核对/未知只读核对/expectedCurrentId）。
- `server/qca-client.mjs`：:14 `createMemoryStore` 未知码映射；:140-141 `createSession` 可选 `resources`；:185-188 `createMemoryStore/listMemoryStores/getMemoryStore/updateAgentMetadata`。
- `server/session-service.mjs:192-198`：`startSession` 新建分支 `ensureBinding` + `resources` 挂载；复用分支零改动。
- `server/errors.mjs:30-31`：两个 502 未知码。
- `server/runtime.mjs`：:7/:45-46 装配注入 sessionService；:292 shutdown；:299 导出。
- `docs/api-contract.md`：契约 v15（:9-11 版本说明、:55 `POST /api/bots` 行为、错误码表与 session 路由描述）。
- `desktop/scripts/prepare-runtime.mjs:19`、`desktop/test/build.test.mjs:21`：打包白名单/闭包测试 += memory-store-service；`server/test/core-boundary.test.mjs:6` 纯模块清单同步。
- `web/src/api.js:34-35`、`mobile/src/business/errors.ts:30-31`：独立错误文案 fixture。
- 测试：`server/test/memory-store.test.mjs`（18 例）；`mobile/src/test/errors.test.ts`（3 例）；`web/src/test/api.test.js` 502 矩阵；`scripts/probe-memory-store.mjs` 授权取证脚本。

## 测试与验收记录

**开发自测（2026-12-13，PR #70 声明，合成上游）**：server 541/541（新增 memory-store 18 例：黄金路径/复用/指针信任/坏指针/切换保留与守卫/5xx 与 409 半成功/丢失响应/歧义核对/403 与 401/归档零云写/CONFIG_CHANGED 迟到写回中止/失效 Store 不重建/逐字节兼容/并发恰一次）；web 492/492 + build；desktop 220/220 + build；mobile 321/321 + typecheck。既有断言仅在设计批准的契约变更处更新并增强，无弱化。

**QA 独立验证（2026-12-13，Linux x64，Node v26.3.0）**：结论 **通过（PASS）**，附 1 项低风险非阻塞观察项 O1。报告见 [Issue #66 测试报告评论](https://github.com/xjq/qoder-bot/issues/66#issuecomment-7673957580)（同发 PR #70）。

- CI gate 引用（不重复跑四端单测）：[CI 运行 49119077832](https://github.com/xjq/qoder-bot/actions/runs/49119077832)，head `c3bae59` 全绿。
- 合成上游 + 真实 BFF loopback HTTP 独立验收 **15/15 PASS**（M1–M15：黄金路径恰一次/复用零重创/复用会话零 Store 调用/存量 Bot 首会话保留全部既有键/指针切换与守卫/并发恰一次/写回 409 与 5xx 半成功复用不产孤儿/创建响应丢失唯一命中复用/歧义保持未知不重放/401 与 403/归档零云写/CONFIG_CHANGED 中止/坏指针修复与失效 Store 不重建/不传 resources 逐字节兼容）。
- **真实云 E2E 6/6 PASS**（pat-test，人工授权 2026-12-13，QA 独立复跑）：configure→createBot（自动绑定+挂载+欢迎初始化 `initializationError:null`）→云侧权威核对（指针 version 2、welcome 键保留、按标记唯一命中 Store、session `resources` 回显）→复用会话零重创→归档首会话后新建会话挂载同一 Store→全部资源归档清理零残留；PAT 全程未打印未入库。
- 契约一致性：v15 无新增路由、无对象字段变更、无 SSE 帧变更（diff 逐行核对）；探针脚本不打印凭据、资源用后归档。
- 证据目录（QA 操作机本地，不入库）：`/home/xjq/.qoderwake-cn/data/public-projects/proj_c1d6c2a9/qa-outputs/qoder-bot/20261213-220608-pr70/`（QA 脚本、结果 JSON、日志与验收矩阵）。
- 无 UI 改动，无截图产物。

**人工结论（2026-12-13）**：人工批准合入，PR #70 以 merge commit `80e3c5a` 合入 master，Issue #66 由 `Closes #66` 自动关闭，原生状态 Done（已读回确认）。

## 未验证面与剩余范围

- **O1 观察项（低风险，非阻塞，待开发/架构裁定）**：「上次指针写回失败残留 + 本次核对列表读恰好失败」双重故障叠加时，`readbackByAgent` 非显式错误返回 null 被当作未命中继续创建，可能产生孤儿 Store（确定性复现，证据 `qa-pr70-m16-edge.json`）。设计明列的半成功验收项（核对读可用前提）全部通过。建议核对读失败时按未知/临时错误中止不盲创建，或在 C025 一并处理孤儿回收。
- 真实云 429/配额边界未触发（无授权压测配额）。
- Memory Store 条目读写归 C004，未测；Dream 整理与无感轮换已由 [C025](2026-12-14-C025-context-dream-session-rotation-core.md) 交付（合成上游 + 真实浏览器验收，真实云 Dream 质量/费用未验）。
- 桌面/移动真机窗口回归未在本片执行（无 UI 变更，共享核心已经真实云 BFF 验证，打包闭包/typecheck 由 CI 覆盖）；沿用各端既有待验项。
- 老 Session 不补挂载为设计明确行为；存量记忆迁移归 C025。
- code-review M1（ensureBinding 检出云归档未 markArchived，零云写拒绝语义正确）/M2（switchBinding 写回未知经共用原语间接覆盖）与 QA 复核一致，非缺陷。
- 本归档不等于产品发布；公网部署与发布需另行授权。

## 关联

- [Issue #66](https://github.com/xjq/qoder-bot/issues/66) · [PR #70](https://github.com/xjq/qoder-bot/pull/70) · [架构设计评论](https://github.com/xjq/qoder-bot/issues/66#issuecomment-7670779980) · [人工授权评论](https://github.com/xjq/qoder-bot/issues/66#issuecomment-7672969814) · [接口契约 v15](../api-contract.md)
- 下游：[C025 上下文水位监测、Dream 整理与无感会话轮换](2026-12-14-C025-context-dream-session-rotation-core.md)（#67/PR #76，已交付合入）消费本片绑定指针、`switchBinding` 与自动挂载。
- 同范式先例：[C021 对话创建 Skill 共享核心](2026-12-13-C021-create-skill-core.md)（metadataMutation 互斥 + OCC + 只读核对不重放）。
- [会话规则](2026-11-29-session-lifecycle.md)记忆边界表述已随本归档同步修订（新 Session 自动挂载专属 Memory Store，老 Session 不补挂载）。