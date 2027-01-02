# 共享业务核心开发与验收

## 1. 职责与权威来源

本文只维护跨端共享业务核心的实现细节、源码与回归定位及注明日期的验收证据，不另定义功能目标、行为或验收要求：

- 产品总览、全局约束与运行纪律见[开发指引](../AGENTS.md)；具体功能以各节链接的 `docs/features/2026-11-29-*.md` 为唯一来源。
- 请求、响应、错误码与事件格式只见[HTTP/SSE 契约 v11](./api-contract.md)，该契约只覆盖服务器版 BFF；桌面 IPC 与移动 App 内业务层不走 HTTP，各端适配见[服务器版](./server.md)、[桌面端](./desktop.md)、[移动端](./mobile.md)。
- 2026-12-01 Windows 功能分支已抽取[共用业务核心](./features/2026-11-30-multi-platform-architecture.md)：纯业务模块仍位于 `server/`，由 BFF 与桌面 IPC 分别注入网络、缓存、凭据及密码学能力；保留 HTTP/SSE、服务器明文凭据和 Docker 构建上下文。桌面 GUI/真实云未验收，移动 App 内业务层尚未实现。
- 核心通过可注入的模拟上游独立验证；本文的源码说明、示例及回归索引不代表已执行或通过验收。

### 1.1 跨端共用模块

纯核心不得依赖 Node、Express 或 Buffer；HTTP 入口与缓存、凭据适配留在同级适配文件。跨端共享的纯模块必须放在 `server/` 目录根而非仓库根新目录，因为 `server/Dockerfile` 的构建上下文只有 `server/` 本身。共享做法是服务器与桌面端直接引用同一份文件，不做 re-export 也不留重复副本。

| 入口 | 职责与边界 |
| --- | --- |
| [runtime.mjs](../server/runtime.mjs) | `createBusinessRuntime` 管理候选配置、只读恢复、固定业务执行、订阅和关闭；由平台注入凭据、缓存、client、UUID 和 SHA-256，不依赖 Node、Express 或 Electron。 |
| [config-store.mjs](../server/config-store.mjs) | `snapshot`、`beginChange`、`activate`、`clear`、`registerAbort` 管理内存快照、操作代次、revision 和取消；凭据删除与单纯清内存须区分。 |
| [cache-store.mjs](../server/cache-store.mjs) | `openPatCache`、元数据事务、归档标记、消息 upsert、查询页及 generation 失效；不接受 HTTP 输入指定文件路径。桌面只打包该缓存适配，不含 HTTP BFF。 |
| [sync-service.mjs](../server/sync-service.mjs) | 完整分页、Bot/Session/Message 归一化、操作代次及缓存 generation 检查；不全账号预下载历史。 |
| [mcp-catalog.mjs](../server/mcp-catalog.mjs)、[mcp-events.mjs](../server/mcp-events.mjs)、[mcp-service.mjs](../server/mcp-service.mjs) | MCP 市场的受信目录、事件脱敏与编排（Issue #149，见 3.7 与 6.4）；不读取 HTTP 输入中的任何服务配置。 |
| [qca-client.mjs](../server/qca-client.mjs) | Managed 上游访问、认证、分页、超时及安全错误映射；生产固定基址，测试注入，不从 HTTP 输入读取任意 URL。 |
| [bot-defaults.mjs](../server/bot-defaults.mjs)、[bot-format.mjs](../server/bot-format.mjs) | 默认模型、输入校验（含可选 `modelId`）、名字与白名单头像映射、模型目录校验与白名单投影、创建时所选模型解析。 |
| [bot-service.mjs](../server/bot-service.mjs) | Bot 创建/列表/状态/归档、按 PAT 缓存标识与 botId 的共享操作守卫、Session 预占及本地流登记；群聊创建与成员增删/只读核对（C022）复用同一守卫范式。 |
| [bot-relay-service.mjs](../server/bot-relay-service.mjs) | 跨 Session 单向投递（Issue #148，C002）：`listPeerBots` 全分页列出可联系的普通单聊 Bot 最小投影；`sendBotMessage` 校验输入与护栏后向目标 Session 原子提交 `[user.message, system.message]`，写入结果未知时只读核对、不重放；`checkRelayDelivery` 供只读核对路由使用。规则与取证见 [C002 归档](./features/2026-12-30-bot-cross-session-relay.md)。 |
| [environment-service.mjs](../server/environment-service.mjs) | `ensureDefaultEnvironment` 分页查找并准备默认云环境，同 PAT 并发合并。 |
| [session-service.mjs](../server/session-service.mjs) | `findSession`、`startSession`、`getHistory`、`getTimeline`、`getSessionState`、`sendMessage`、`cancelSession`；上下文作为参数传递，旧会话不迁移环境。 |
| [timeline-service.mjs](../server/timeline-service.mjs) | Bot 级合并时间线纯模块：Session 最老排序、跨 Session 事件时间升序归并/真实事件 ID 去重、逐 Session 欢迎过滤、null 时间锚定与本地不透明续拉令牌编解码；不访问云或缓存，编排留在 session-service。 |
| [routine-service.mjs](../server/routine-service.mjs) | Managed Deployment 定时任务：Custom Tool 结构化创建、未归档列表/详情、内容/cron/时区修改、暂停/恢复、归档核对、本地在途防重与未知结果只读核对；不承诺云端幂等、Deployment 乐观锁或物理删除。 |
| [skill-service.mjs](../server/skill-service.mjs) | 对话创建 Skill 并绑定当前 Bot（C021）：Custom Tool `create_skill` 校验、裸文件树 multipart 一次创建、经 bot-service 追加 Agent `skills` 绑定、四态结果、本地在途防重与 metadata 只读核对；不承诺云端创建幂等，不更新/重建当前 Session，Skill 不入 Bot 投影。 |
| [group-prompt.mjs](../server/group-prompt.mjs) | 群聊 Coordinator 固定提示词（C022）：强制 `send_to_agent` 委派、严禁自身回答/复述/总结、`@` 路由与接力上限 8 轮、成员名录 botId 消歧、不内嵌群名；群聊创建/投影/成员管理规则见 [C022 归档](./features/2026-12-13-C022-group-chat-bot-core.md)。 |
| [group-speakers.mjs](../server/group-speakers.mjs) | 群聊发言归属纯模块（C023）：`normalizeThreads` 把上游 thread 列表（容忍 C001 超集字段）归一化为 thread→{botId,agentName}；`resolveSpeaker` 连接当前 PAT 缓存/归档标记解析权威 `speaker`，防御性拦截群聊 Bot 自身 ID（返回 null 即屏蔽）；`groupMessageContext` 提供 normalizeMessage 消费的同步归属闭包，映射刷新由 stream/session-service 编排。 |
| [group-avatar.mjs](../server/group-avatar.mjs) | 群聊成员拼接头像纯模块（Issue #134）：`computeGroupAvatarLayout` 给出 0–9 格在归一化 0–100 坐标系中的布局（统一 8% 边距、对称居中、互不重叠），`sanitizeGroupAvatar`/`resolveGroupAvatarTiles` 只放行白名单 `shape`/`color`，按名录顺序取前 9 个成员并去重，缺头像时回退已加载 Bot，否则返回中性占位；不访问云或缓存。群聊创建不再采纳自选头像（`validateGroupBotInput` 对旧客户端传入的 `avatar` 仅做白名单校验后统一归一为默认值，云端 description 恒写默认头像）。 |
| [stream.mjs](../server/stream.mjs) | 纯业务 SSE 解析、归一化、历史补齐和有界循环；桌面 runtime 复用同一循环，不伪造 req/res。HTTP 写入、背压、握手与连接清理见[服务器版](./server.md)。 |
| [cache-shape.mjs](../server/cache-shape.mjs) | 业务缓存的纯投影，Node 与移动适配共用；凭据接口可 `await`。 |

边界由 [core-boundary.test.mjs](../server/test/core-boundary.test.mjs) 用显式纯文件清单守护，新增 `server` 根级纯模块时必须同步该清单，否则该边界测试失败。

### 1.2 上游客户端适配

接入模式与凭据安全边界见[开发指引](../AGENTS.md)；分页行为见[缓存同步](./features/2026-11-29-cache-sync.md)、[会话生命周期](./features/2026-11-29-session-lifecycle.md)，模型目录规则见[默认模型](./features/2026-11-29-default-model.md)。

- `qca-client.mjs` 的 `DEFAULT_BASE` 固定为 `https://api.qoder.com/api/v1/cloud`，request 构造 Bearer 认证头，缺 PAT 在 fetch 前拒绝。baseUrl/fetchImpl 只由应用装配注入，不从 HTTP 输入读取。
- 客户端集中编码资源路径和分页参数；`listSessions` 传 `agent_id` / `order:desc`，`createSession` 传字符串 `agent` 与 `environment_id`，不使用本地 botId/environmentId 对象直接透传。`listModels` 独立调用 `/models`、无查询参数，目录的 `data/has_more:false` 不套用 `next_page` 分页器。
- `sync-service.mjs` 的 `cloudPage` / `collectPages` 校验分页结构及令牌循环；失败不能被适配成空结果。
- JSON 请求默认超时 30 秒，包含 response body 读取；SSE 的该计时器只覆盖建连，响应头到达即清除，调用方 abort 信号仍控制长连接。
- `httpError` 按状态、operation/resource 安全映射，429 保留 `Retry-After`；不读取错误正文，取消其 body 后保留安全错误。提交后的网络/body 故障按写操作映射未知结果，客户端没有写操作自动重试器。模型目录错误与 PAT 401 分开处理。

## 2. 配置代次与请求上下文

功能与安全要求见[PAT 配置](./features/2026-11-29-pat-configuration.md)、[凭据存储](./features/2026-11-29-credential-storage.md)、[启动恢复](./features/2026-11-29-startup-recovery.md)、[主动断开](./features/2026-11-29-disconnect.md)及[异常隔离](./features/2026-11-29-error-isolation.md)。凭据的物理存储由各端适配实现，服务器版明文单例见[服务器版](./server.md)，桌面系统保护存储见[桌面端](./desktop.md)。

### 2.1 候选激活与代次

- `runtime.mjs` 的 `configure` 组装候选验证、环境准备和 `syncMetadata`；缓存提交后调用 `configStore.activate`。`activate` 先检查候选代次并同步注入的凭据保存，成功才替换内存 state、生成随机 revision、abort 旧业务请求及关闭旧连接。
- `configure` 的 finally 清计时器、结束候选登记并关闭未激活 cache。配置/凭据失败走硬错误而非业务 `cacheWarning`，不因已经提交候选库而激活。

### 2.2 恢复与上下文隔离

- `runtime.mjs` 用 `restoration` promise 合并恢复等待，以 `restorationError` 保存脱敏失败；`configurationVersion`、`manualCandidate/manualMethod` 防止旧恢复结果覆盖新手动操作。`configure({restoring:true})` 跳过环境准备，共用 120 秒整体计时器；GET 的恢复重试与失效凭据处理按启动恢复文档执行。
- 平台入口在解析请求体前调用 `beginChange`；该方法递增 sequence、abort 并清除旧 candidates。候选 `isCurrent` 同时检查 changeId、原 revision 与登记状态；`finishChange` 注销，`snapshot` 复制 state 与 sync，`clear` 使候选和业务请求失效。
- 业务入口先校验配置/revision，再捕获固定 `{ pat, revision, cache, client, isCurrent }`。旧请求只能使用该快照的 client/cache，不能回读全局新 PAT 来选择数据库；提交与 401 处理先复核上下文。
- `registerAbort(controller, revision)` 登记仍有效请求，否则立即 abort；返回注销函数由调用方在结束时调用。`withFreshClient` 为未知结果核对创建新 controller，但仍绑定捕获的 PAT/revision，完成后注销并 abort，不能复用已取消信号或跨配置核对。
- `clear` 的 `forget` 区分删除凭据与仅清内存；普通退出使用保留凭据路径。主动断开的删除失败仍抛出安全错误，生命周期语义见对应功能文档。

## 3. 默认环境与 Bot/模型实现

### 3.1 默认环境准备

行为及验收见[默认环境](./features/2026-11-29-default-environment.md)。`environment-service.mjs` 的 `ensureDefaultEnvironment` 由手动配置、显式默认环境检查和需创建 Session 的路径调用；恢复路径在 `runtime.mjs` 跳过此调用。

实现以完整分页结果判定可复用对象，在同 PAT 并发合并守卫内创建前重查；创建响应丢失使用只读核对路径，缓存失败不触发云资源补偿删除。客户端输入与部署配置注入分离，不从平台输入读取环境名字/config。

合成 fixture 的上游请求断言：

```js
assert.equal(environmentRequest.method, 'POST');
assert.deepEqual(JSON.parse(environmentRequest.body), {
  name: 'qoder-bot-env', config: { type: 'cloud' }
});
assert.equal(defaultEnvironment.name, 'qoder-bot-env');
```

### 3.2 名字、头像和模型

功能规则分别见[Bot 列表](./features/2026-11-29-bot-list.md)、[Bot 创建](./features/2026-11-29-bot-creation.md)、[头像](./features/2026-11-29-avatar.md)、[默认模型](./features/2026-11-29-default-model.md)及[固定提示词](./features/2026-11-29-system-prompt.md)。

- `bot-format.mjs` 的 `validateBotInput`、`buildAgentBody` 和 `normalizeAgent` 分离输入校验、云正文构造与公开对象投影；名字/头像映射共用该模块，非法创建输入与非法既有描述走不同处理路径。列表只归一化，不更新云 description。
- 云端命名前缀（Issue #130）：普通单聊 Bot 云名为 `qoderbot_<显示名>`（`CHAT_NAME_PREFIX`），群聊 Bot 为 `qoder-group_<群名>`（`GROUP_NAME_PREFIX`，`buildGroupAgentBody` 写入）。Issue #130 之前创建的群聊保留历史 `qoderbot_` 云名，启动恢复、配置激活与同步均不改写，仅在群聊被重命名时经 `buildAgentNameUpdate` 切换为 `qoder-group_`。`normalizeAgent` 按结构化类型（`isGroupAgent`：`qoderbot_group_v1` 或 `multiagent.type:'coordinator'`，不以名称推断）只剥离开头一次前缀：群聊优先剥 `qoder-group_`，否则剥历史 `qoderbot_`；单聊只剥 `qoderbot_`，绝不级联剥离。`isManagedAgent` 认定 `qoderbot_` Agent，以及带群聊结构标记的 `qoder-group_` Agent；无群聊标记的 `qoder-group_` Agent（含中缀）视为外来 Agent，列表隐藏、同步不缓存也不拉取 Session、不参与批量改模。群聊成员资格仍只接受未归档的 `qoderbot_` 普通单聊 Bot。对外 `Bot.name` 恒为纯显示名，接口契约形状不变。
- `bot-defaults.mjs` 保存 `DEFAULT_AGENT_MODEL`（Issue #114 起为 `{id:'qwen4max', name:'Qwen4-Max', context_window:1000000}`，原为 `auto`）。真实账号目录的 id 是不透明的 `mode-<hash>`，因此 `validateDefaultModel` 每次按当前 PAT 目录解析：已启用条目的 `id` 或 `display_name` 与目标一致（忽略大小写与分隔符）即匹配，命中多个不同 id 报 `MODEL_UNAVAILABLE`；再以 `available_context_windows` 校验档位，不将 `max_input_tokens` 当档位字段，不回退到其它模型。返回值为目录中的真实 id 与档位。`matchesAgentModel` 判断既有 Agent 的 `model` 是否已是目标配置，字符串简写不算匹配。调用链不依赖 Web 模块或 CLI。
- 创建时的模型选择（Issue #120，契约 v20）：`projectModelCatalog(catalog)` 把当前 PAT 目录投影为 `{items:[{id,displayName,contextWindow}],defaultModelId}`，保持上游顺序、按 id 去重保留首个可用条目，过滤已禁用、缺少 id 或 `available_context_windows` 中无正安全整数的条目，不返回其它上游字段；档位在条目提供 1000000 时取 1000000，否则取其中的最大值，不参考 `max_input_tokens`。`defaultModelId` 复用 `validateDefaultModel`，默认模型缺失、被禁用或档位不符时为 null 而不报错。`resolveBotModel(catalog, modelId)` 在 `modelId` 省略时直接返回 `validateDefaultModel`（缺省语义不变），否则按 `entry.id === modelId` 且已启用精确匹配并取上述档位，未命中报 `MODEL_UNAVAILABLE`、无合法档位报 `CONTEXT_WINDOW_UNSUPPORTED`，不做模糊匹配、不回退。`validateBotInput` 接受可选 `modelId`（1–256 个良构字符、无控制字符与首尾空白），原始 `model`/`context_window` 等上游字段仍被拒绝。`bot-service.mjs` 的 `listModels` 只读直通并投影目录（不写 SQLite、无 stale 回退、无 `cache` 字段），`createBot` 用实时目录解析模型；`createGroupBot` 保持只走 `validateDefaultModel`。
- 生产提示词入口为 [web/src/bot-prompt.js](../web/src/bot-prompt.js)。核心只校验提交的 system，不二次拼模板；下方断言使用显式合成 system，不是生产模板。

### 3.3 创建幂等与缓存

幂等与结果核对行为见[Bot 创建](./features/2026-11-29-bot-creation.md)，本地成功/未知结果格式见[接口契约](./api-contract.md)。`createBot` 将校验后的 operationId 交给 `client.createAgent` 写 `Idempotency-Key`，返回后先复核上下文再 `normalizeAgent`；无法归一化成功正文也按结果未知处理。

云确认后调用当前 `cache.upsertBot` 失效页面/generation；异常经请求上下文 `cacheWarning` 传给调用方，不改变已确认云成功。Bot 操作在 Agent 确认后调用 `startSession` 自动初始化；会话或欢迎失败保留 Bot 并返回部分成功，不执行云补偿回滚。进程内 fixture 不证明 Managed 幂等有效期、冲突或跨重启保证。

合成请求验收示例：

```js
assert.equal(request.headers.get('authorization'), 'Bearer test-only-pat');
assert.equal(request.headers.get('idempotency-key'), operationId);
assert.deepEqual(JSON.parse(request.body), {
  name: 'qoderbot_abc',
  model: { id: 'mode-6b51c5e2eee3482b95357e47b3509642', context_window: 1000000 },
  system: 'TEST ONLY: name=abc',
  description: JSON.stringify({ shape: 'star', color: 'blue', group: null }),
  tools: []
});
assert.deepEqual(normalizeAgent(cloudAgent), {
  id: cloudAgent.id, name: 'abc', avatar: { shape: 'star', color: 'blue' }, group: null
});
```

上例的 `model` 是测试账号目录中 `Qwen4-Max` 条目的真实 id（2026-12-27 核实，见[默认模型](./features/2026-11-29-default-model.md)）；其它账号的 id 可能不同，由目录解析决定。历史记录：2026-11-28 的目录核查记录中，auto 的 `max_input_tokens=200000`，可选档位包含 1000000；2026-12-27 的目录已不再列出 auto。

### 3.4 分组归属更新

功能规则见[Bot 分组](./features/2026-11-29-bot-groups.md)，对象、请求和错误只见[接口契约](./api-contract.md)。`updateBotGroup` 精确读取 Agent，通过 `mergeGroupDescription` 保留未知描述字段，以当前 version 调用 `updateAgentDescription`；冲突不自动重试，结果未知通过新客户端只读核对新版本和目标归属。`checkBotGroup` 根据最近 `groupObservation` 的基准版本及原始 group 字段继续核对，不以详情归一化的 null 判定移除成功，不向 UI 暴露原描述；核对期间缓存代次改变时不采纳旧确认，避免覆盖已同步的新归属。成功归一化后写当前 PAT 缓存并失效分页，缓存失败仍保持已确认云成功。

`metadataMutation` 与 `archiveMutation` 分开守卫，分组写入只与同 Bot 元数据更新/归档互斥，不借 Session 发送、创建及 SSE blockers 禁止移动。现有会话运行快照不被更新。列表 generation 保证迟到旧页不反写已确认缓存；消息发送和会话创建保存也单独守卫 Bot 读取代次，继续保存已确认 Session/消息，不回放旧分组。配置切换通过请求上下文阻止旧 PAT 回调污染新库。

定点验证见 [bot-groups.test.mjs](../server/test/bot-groups.test.mjs)，包括旧值、字段保留、输入安全、运行中更新、版本冲突、未知结果核对、缓存告警及配置切换；上游适配见 [qca-client.test.mjs](../server/test/qca-client.test.mjs)、[transport-errors.test.mjs](../server/test/transport-errors.test.mjs)。

### 3.5 Bot 名称更新

交互与功能边界见[Bot 创建与内联重命名](./features/2026-11-29-bot-creation.md)，格式只见[接口契约](./api-contract.md)。`updateBotName` 使用同一个 `metadataMutation` 守卫，精确读取 Agent 当前版本后只更新 name，以及精确匹配默认正文时的 system；不更新已有 Session 或其它 Agent 字段。`checkBotName` 持有最近 `nameObservation`，按原始 name、必要的 system、新版本与当前观察/缓存代次只读核对；未知结果不能按同名缓存成功，失败不自动重发。确认响应必须保留预读中已有的 description、metadata 和 archived_at 投影字段，缺失或类型损坏（含 metadata 非平面字符串值）转为只读核对，避免默认映射丢失头像、分组或欢迎标记。更新期间缓存代次变化时再精确只读查询当前云值，目标不符或再次代次变化则保持未知，不能用迟到成功响应覆盖新同步。确认写入后失效 Bot 分页；Session/历史仍按各自代次保存，避免迟到旧投影回滚新名字。

回归入口：[bot-rename.test.mjs](../server/test/bot-rename.test.mjs)，覆盖字段保留、Unicode 输入、版本冲突、未知响应与只读核对、云成功缓存失败、分组/归档互斥、聊天保持、旧列表与旧 PAT 隔离。上游依据：[Agent 更新文档](https://docs.qoder.com/cloud-agents/api/agents/update)于 2026-11-29 核对，version 为整数、成功返回直接 Agent 对象、未提供的字段保持原值；文档核对和模拟回归不是本次真实云资源验收。

### 3.6 既有 Bot 改模（Issue #114）

[默认模型](./features/2026-11-29-default-model.md)的批量迁移仅由 [scripts/migrate-bot-model.mjs](../scripts/migrate-bot-model.mjs) 调用，不挂载 HTTP 路由。Web 属性面板走独立的单聊模型切换流程（见[接口契约 v21](./api-contract.md)），两者共用 Agent 部分更新接口与元数据互斥守卫；仅 Web 切换会尝试热更新既有 Session。

- `qca-client.mjs` 的 `updateAgentModel(id, model, version)` 只发送 `{model:{id,context_window},version}`（id 为 `validateDefaultModel` 解析出的目录真实 id），不携带其它 Agent 字段，不重发群聊 Bot 的 `multiagent` 名录（名录含已归档成员时上游按 C001 取证返回 404）。不发 `Idempotency-Key`、无隐式重试；错误映射沿用 `updateAgent`：401→`PAT_INVALID`、403→`CLOUD_FORBIDDEN`、404→`BOT_NOT_FOUND`、400→`INVALID_INPUT`、409→`BOT_UPDATE_CONFLICT`、429→`CLOUD_RATE_LIMIT`，5xx 与提交后的网络故障为 `UPDATE_OUTCOME_UNKNOWN`，不读取错误正文。
- `updateBotModel(context, id, {model, dryRun})`：未传入已校验的 `model` 时先以当前 PAT 目录执行 `validateDefaultModel`（目录不满足即失败，Agent 写次数为 0）；使用与重命名、分组、Skill、记忆、Vault 相同的 `metadataMutation` 守卫，不占用 `withBotMutation`，不阻断会话创建、发送与 SSE。精确读取 Agent 后，`model` 已达标则零云写返回 `skipped`，`dryRun` 时零云写返回 `planned`。写入后须同时满足：`id` 一致、未归档、`version` 严格递增、`model` 等于目标，且 `name`、`description`、`system`、`tools`、`skills`、`metadata`（与键顺序无关）、群成员集合及既有投影字段均与写入前一致；不满足按 `UPDATE_OUTCOME_UNKNOWN` 处理，只做一次只读 `getAgent` 核对，不重放 POST。409 等明确错误直接上抛。
- `migrateBotModels(context, {modelConfig, dryRun, skipRunning})`：先过目录门禁，再完整分页枚举 Agent，只处理未归档的受管 Agent（`isManagedAgent`：`qoderbot_` 前缀 Agent，含历史 `qoderbot_` 群聊，以及带群聊结构标记的 `qoder-group_` 群聊；Issue #130），逐个串行调用 `updateBotModel`，云名逐字保留、不借迁移改写前缀。`PAT_INVALID`、`PAT_REQUIRED`、`CLOUD_FORBIDDEN`、`CONFIG_CHANGED` 中止整批；单 Bot 的并发归档计入 `skipped`，冲突、结果未知、限流及临时故障计入 `failed` 且不影响其余 Bot。默认不检查运行中会话（Session 保持创建时的 Agent 快照，新版本只作用于之后新建的会话）；`skipRunning` 时存在非 idle/terminated 会话或本地待建会话的 Bot 以 `BOT_BUSY` 计入 `skipped`。汇总只含 Bot ID、名称、类型、原因与错误码。
- 启动恢复、`configure` 与 `syncMetadata` 不调用上述方法：对 Agent 保持只读，零 `/models` 调用。

回归入口：[bot-model-migration.test.mjs](../server/test/bot-model-migration.test.mjs)，覆盖创建默认模型与目录拒绝、仅模型写入与字段保留、名录含已归档成员的群聊、幂等跳过、只读计划、409 不重试、结果未知单次只读核对（含写入未落库、伴随其它字段变更、响应不可确认三种不确认情形）、元数据互斥、归档与非法目标、运行中会话不受影响、跨页批量与逐 Bot 错误隔离、`skipRunning`、账号级错误中止及无 HTTP 路由。真实云核实（2026-12-27，测试账号）：目录解析得到 `Qwen4-Max` → `mode-6b51c5e2eee3482b95357e47b3509642`、1000000；用解析结果创建探针 Agent 成功；对探针仅发送 `model` 与 `version` 的部分更新保持其余字段不变、旧 `version` 返回 409；只读迁移计划列出 9 个携带 `auto` 的普通 Bot。执行迁移（`--apply`）与群聊 Bot 的真实改模未执行。

### 3.7 MCP 市场编排（Issue #149）

共享纯模块 [mcp-catalog.mjs](../server/mcp-catalog.mjs)、[mcp-events.mjs](../server/mcp-events.mjs) 与 [mcp-service.mjs](../server/mcp-service.mjs) 实现 Web 自建 MCP 市场（首期 GitHub 只读），HTTP 入口在 [routes/mcp.mjs](../server/routes/mcp.mjs)，契约 v22。

- **受信目录**：条目随产品内置并冻结，只按精确 ID 解析；请求采用字段白名单，不接受 URL、自定义头、令牌、服务名或工具列表。合并写入为全量合并，只增删本服务的 `mcp_servers` 项、`mcp_toolset` 项与对应 Vault 绑定（沿用 `qoderbot_vault_ids_v1` 编码及上限）。
- **连接**：每次读取实时分页列出当前 PAT 的 Vault 与凭据元数据（[vault-service.mjs](../server/vault-service.mjs) 兼容 `auth.type` / `auth.mcp_server_url` 嵌套字段与历史平铺字段，白名单输出不变），仅复用端点地址精确匹配的 Vault，专用 Vault 优先。连接检查使用短生命周期 inline Agent 探针会话只读调用一次 `get_me`，结果仅在内存提取公开身份；探针会话随后归档，不进入任何 Bot 的会话或时间线。连接不自动启用任何 Bot。
- **本地状态**：每个 PAT 独立缓存保存一条不含令牌的连接记录（`mcp_connections` 表，经 [cache-shape.mjs](../server/cache-shape.mjs) 的 `projectMcpConnection` 白名单投影；不具备该表的缓存适配降级为进程内映射）。记录与云端对账：Vault 消失降级为 `credential_missing`；空缓存但云端已有受管单聊 Bot 启用时自动识别为已连接（身份待重新核验）；显式断开不会被自动重连。
- **按 Bot 启停**：仅未归档单聊 Bot，群聊一律拒绝，个人凭据不进入群聊或无人值守任务（[session-service.mjs](../server/session-service.mjs) 为群聊创建会话时不传 `vault_ids`）。Agent 写入复用 `bot-service` 的 `withMetadataMutation` 互斥与 OCC 版本：冲突时重读并重新合并一次，结果未知时经 `withFreshClient` 只读核对，不重放写入。
- **既有会话**：开启时，已绑定该 Vault 的会话经 [qca-client.mjs](../server/qca-client.mjs) 的 `updateSessionAgent`（仅 `mcp_servers` 与 `tools`，不发送 `vault_ids`）热同步并回读；未绑定的会话经 [context-rotation-service.mjs](../server/context-rotation-service.mjs) 的 `requestVaultRotation` 在确认空闲后轮换。关闭时先热清空并回读，再对仍持有该 Vault 的会话登记空闲轮换（由流上的 `noteIdle` 或下一次市场读取时的 `flushVaultRotations` 完成）。无法回读确认的停用标记为「停用待确认」。
- **固定版本对象与断开**：停用或断开前扫描引用了受影响 Bot 旧版本的群聊成员与定时任务、已打开的群会话（成员线程中的 MCP 调用）和运行中的任务；`sync-pinned` 把对象更新到最新版本并逐一回读。断开仅在全部回读确认后生效。
- **上游适配**：`updateAgentMcp`、`updateSessionAgent`、`createInlineSession`、`listDeploymentRuns`、`listThreadEvents` 均无幂等键与隐式重试；未列入运行时通用操作表，桌面端与移动端不经 `execute` 触达。

## 4. SQLite 缓存、会话与历史实现

### 4.1 每 PAT 业务库

文件标识、目录、生命周期及缓存准入规则见[缓存同步](./features/2026-11-29-cache-sync.md)。`openPatCache` 只接收启动配置的 cacheDir 与候选 PAT，不接受调用方路径输入；DDL 开启 WAL、外键与 5000 毫秒 busy_timeout，失败关闭已打开句柄并脱敏。

| 表 | 内容与约束 |
| --- | --- |
| `bots` | `id` 主键，`payload_json` 仅归一化 Bot 字段。 |
| `archived_bots` | `bot_id` 主键、`archived_at` 归档 tombstone，阻止迟到页面复活。 |
| `sessions` | `id` 主键、`bot_id` 与 `payload_json`；Bot 外键 `ON DELETE CASCADE` 及 bot_id 索引。 |
| `messages` | `(session_id,event_id)` 联合主键，`payload_json` 仅完整归一化消息；无 Session 外键/cascade，避免替换元数据索引时连带删除历史。 |
| `pages` | 查询 scope 主键；items、next_page、latest_event_id、synced_at 与当前实现的归一化 `page_json`。 |
| `sync_state` | scope 与 last_synced_at。 |

完整 DDL 以 [cache-store.mjs](../server/cache-store.mjs) 为准。业务 payload 只投影契约允许字段，不保存完整上游对象、PAT、Authorization、configured 或资源凭据；聊天文本仍可能是明文。

参数化、幂等消息写入示例：

```js
const putMessage = database.prepare(
  'INSERT INTO messages (session_id, event_id, payload_json) VALUES (?, ?, ?) '
  + 'ON CONFLICT(session_id, event_id) DO UPDATE SET payload_json=excluded.payload_json'
);
putMessage.run(message.sessionId, message.id, JSON.stringify(message));
```

### 4.2 同步与刷新

云优先、失败分页及 stale 准入行为见[缓存同步](./features/2026-11-29-cache-sync.md)；缓存告警格式见[接口契约](./api-contract.md)。

- `syncMetadata` 完整收集并归一化 Agent/Session 元数据，复核候选代次后短事务替换索引、更新时间并失效页。网络等待在事务外；跨资源列表不是云原子快照，必要时重取确认。
- `cache-store.mjs` 的 `BEGIN IMMEDIATE` / COMMIT / ROLLBACK 包装只执行同步 SQL；失效事务删除 pages 并递增 generation。messages 不随元数据替换删除，但 `readSession` 联结可见 Bot 并检查 tombstone，失效资源不能借旧页读取。
- 请求开始捕获 generation，`writeCache` 提交前检查 revision/generation；Bot 服务补充内存归档标记与数据库 tombstone 检查。元数据替换、创建和归档使旧读取失效，不能覆盖新资源或复活归档对象。
- Bot/Session/历史读路径用 `isTransient` 判断 fallback，并按捕获上下文及精确查询 scope 取页，校验父资源可见性；具体权限/资源错误不回退规则由功能文档定义。
- 业务云写确认后，缓存异常调用 `context.cacheWarning`；各端适配负责把该告警传给调用方（服务器版写头前传告警头、写头后改为流内告警，见[服务器版](./server.md)）。候选配置提交不使用此软失败通道。

### 4.3 会话与历史

复用/创建选择规则与历史行为分别见[会话生命周期](./features/2026-11-29-session-lifecycle.md)、[消息历史](./features/2026-11-29-message-history.md)，对象及分页字段见[接口契约](./api-contract.md)。

- `findFresh` 先 `assertLive`，完整分页收集全部对象并校验 Session 所属 Agent 与令牌循环，在可用集合内按归一化 `createdAt` 升序取最老（C019：并列取 desc 遍历更靠后者，null 时间排最后），判定不按 ID 字典序、不解析令牌；`findSession` 只包装读取。`startSession` 的 starts map 以 `[cache.id, revision, botId]` 合并 promise，finally 按 promise 身份清理，进入 `withBotMutation` 后重查，并检查 `pendingSessions`。
- 复用分支原样保留云环境，创建分支才调用 `ensureDefaultEnvironment` / `createSession` 并核对响应的 Agent、环境关联；创建时附加 JSON 编码字符串的云欢迎 metadata（不是嵌套对象），`initializeWelcome` 在同 Bot 守卫内标记发送在途、提交引导并保存接受事件 ID。`patchWelcome` 仅更新会话 metadata，不更新 Agent 运行快照；缓存保存失败经 `cacheWarning` 传递。
- `initializeWelcome` 以会话保存的初始展示名生成主题提问引导，`patchWelcome` 保存该正文的 SHA-256 摘要；Bot 后续改名不改变 pending 初始化正文。
- `resolveWelcome` 只在未知标记且摘要可核对时完整读取云事件分页，按保存摘要核对首条用户事件，恢复其已接受 ID，不发云写、不自动重发；发送准入同时核对 welcome。具体失败/恢复语义见会话功能文档。
- `getHistory` 反转原始 desc 页后调用 `normalizeMessage` 过滤显示对象，并排除 welcome.messageId 后按联合主键 upsert；SSE 同样将该 ID 的完整消息转为 cursor，不缓存引导正文。首页边界取原始页首完整事件，非显示事件不因过滤而失去游标作用。
- 查询 scope 分别为 `['session', botId]` 和 `['messages', sessionId, page]` 的 JSON 编码；页缓存保存归一化结果与确认的分页信息，不将旧页游标用于 live 恢复。
- `getTimeline`（C019）先 `assertLive`（临时失败且 Bot 已缓存时降级 stale 快照），用 `cache.listSessions` + `cache.listMessages` 缓存优先合成；无缓存 Session 顺序补拉仅首页、可打断，归档/SESSION_NOT_FOUND 补拉失败仅保留快照，权限失败上抛；"加载更早"解码本地令牌按各 Session 云游标续拉，失败保留游标供重试。合并/去重/排序/欢迎过滤由 `timeline-service` 纯模块完成，欢迎 pending/unknown Session 整段隐藏。

合成对象断言：

```js
assert.deepEqual(result.session, {
  id: 'sess_demo', botId: 'agent_demo', environmentId: 'env_demo',
  status: 'idle', archived: false, createdAt: '2026-01-02T00:00:00Z'
});
assert.equal(history.latestEventId, 'evt_latest_status');
```

## 5. 发送与取消控制实现

发送、打断及结果未知的行为见[SSE 聊天](./features/2026-11-29-sse-chat.md)、[打断当前轮](./features/2026-11-29-cancel-turn.md)、[异常隔离](./features/2026-11-29-error-isolation.md)。取消/发送字段及 HTTP 状态只见[接口契约](./api-contract.md)。

### 5.1 发送锁与 Session 预占

- `session-service.mjs` 的 sessions map 以 `[cache.id, sessionId]` 保存 sending/cancel 控制。发送先同步占 sending，`reserveSession` 在读取父 Agent 前登记 `pendingSessions`，已知 botId 时同时 `holdBot`，避免缓存尚无关联时与归档漏检。
- 取得云 Session/父 Agent 后释放预占，再进入共享 `withBotMutation` 重读云状态；守卫中的二次读取是发送准入依据，不能从缓存或前一次 idle 放行。
- `qca-client.mjs` 构造上游 Send Events 正文，`sendMessage` 从接受响应的 data 归一化真实 user 事件，缺失或无法解析也归入结果未知；保存 Session/用户消息失败只传 `cacheWarning`。
- finally 按 token 身份释放预占及 sending，锁覆盖提交至接受/明确拒绝；后续运行状态仍从新云观察取得。进程锁不提供跨进程或云端全局幂等。

### 5.2 取消确认与新状态核对

- `cancelSession` 复用 pending/acknowledged 的 cancel promise，发送未确认时拒绝进入取消；预占和 `withBotMutation` 与发送/归档共用，`holdBot` 的 release 保留到停止确认。
- cancel 控制独立记录 `phase: pending/acknowledged/unknown` 与 `ackEpoch`。取消确认成功后递增本地 clock；`beginStatusObservation` 在云 GET 开始时取得 epoch，`observeSessionStatus` 只接受 acknowledged 且新 epoch 大于 ackEpoch 的真实 idle，才清 cancel 并释放 Bot blocker。SSE 收到 idle 时另行调用 `getSessionState`，不能以回放状态直接解除控制；确认前开始的 GET 即使迟到也不能放行。
- `assertCurrent` 隔离旧配置；未知结果保留控制阶段，不由瞬时 idle 自动解除，明确拒绝才释放对应控制。断流后的 GET/SSE 是核对通道，不是重发 cancel；本地 epoch 不能证明跨客户端的 turnId 原子性。
- 取消确认不写入持久 Session 状态或伪造消息；最终完整事件仍由历史/SSE 正常缓存。下方合成断言核对云路径、无 body 与同 Session 保留，格式定义仍以接口契约为准。

合成取消请求断言：

```js
assert.equal(cancelRequest.method, 'POST');
assert.equal(new URL(cancelRequest.url).pathname,
  '/api/v1/cloud/sessions/sess_demo/cancel');
assert.ok(cancelRequest.body == null);
assert.deepEqual(cancelAck, { sessionId: 'sess_demo', status: 'canceling' });
assert.equal(sessionAfter.id, sessionBefore.id);
assert.equal(messagesAfter.length >= messagesBefore.length, true);
```

## 6. SSE 解析与历史窗口

行为及验收见[SSE 聊天](./features/2026-11-29-sse-chat.md)、[消息历史](./features/2026-11-29-message-history.md)；事件字段、握手与重连格式只见[接口契约](./api-contract.md)。`stream.mjs` 解析并归一化云帧，各端适配不原样透传；HTTP 写入、背压与连接清理见[服务器版](./server.md)。

### 6.1 解析与事件归一化

- SSE 文本不能按“一次网络读取一个事件”处理；使用增量 UTF-8 解码及跨 chunk 解析，支持多个 `data:` 行、注释、CRLF 和取消读取。未终结帧不是完整事件，不推进游标。
- 上游请求 `Accept:text/event-stream`、可选 `Last-Event-ID` 和连接查询项 `event_deltas[]=agent.message`。解析 `event_start`、`event_delta` 的 `content_delta`；忽略 thinking 和非文本展示块，不臆测未知字段，先补 fixture 再适配。
- 完整 user/agent 消息映射 `message.complete`；非显示完整事件映射 `cursor`，状态事件映射 `session.status`。开始帧重置临时消息状态，delta 不落盘，完整 `agent.message` 覆盖增量并作为最终权威结果。
- start/delta/final 可共享云 ID，但仅已处理完整事件推进恢复游标；不能把 delta ID、历史页令牌和完整事件 ID 混用，不能按 ID 字典序排序，不分配只能在当前进程恢复的自造 cursor。

### 6.2 历史与订阅窗口

自 2026-08-24 的上游首次连接行为变更后，没有 Last-Event-ID 的连接只接收建连后的新事件，不能依赖云端自动回放。历史走 List Events，发送前须确认订阅建立。

先检查云 Session/父 Agent 并 `registerBotStream`；校验上游状态、body 和 `text/event-stream` 后取得 reader。无 cursor 时启动 upstream pump 将 chunks 放入有界队列，同时重取历史；完整分页、反转补齐历史后才通知就绪，先处理历史和已缓冲 chunks，再发 ready。pump 失败中断补齐，建连/补齐失败不能先发 ready。

`completeIds` / `hiddenIds` 按完整 ID 去重并抑制晚到 start/delta，保持云事件顺序；完整消息先检查捕获 revision，再幂等写对应 SQLite 并转发。`context.cacheWarning` 由各端适配包装：落盘失败仍转发云消息。

writer / normalizer 断言：

```js
assert.equal(normalized.event.type, 'message.complete');
assert.equal(normalized.frameId, 'evt_answer');
assert.equal(normalized.event.message.text, '你好');
assert.equal(deltaNormalized.frameId, null);
```

### 6.3 群聊多成员流与发言归属（C023）

群聊（`Bot.kind==='group'`）路径在实时 SSE、历史分页、合并时间线、缓存与预览五处共用同一不变量：群聊 Bot 自身永不发言。`normalizeMessage(event, sessionId, group)` 传入 group 上下文时仅投影 `user.message`（speaker:null）与成员 `agent.thread_message_received`（assistant + 权威 speaker）；Coordinator `agent.message`、`agent.thread_message_sent` 及其余内部事件返回 null，由 stream 落为 `cursor` 推进游标。`normalizeRawFrame` 在群聊下对 `event_start`/`event_delta` 一律返回 null（不发射成员逐字 delta）。

归属映射只读 `client.listSessionThreads`（`GET /sessions/{id}/threads`）建立 thread→agent.id；stream 在 `session.thread_created` 或收到未知 `from_session_thread_id` 时按需刷新一次，临时失败回退 `from_agent_name`（botId:null）不失败流，CONFIG_CHANGED/PAT 类致命错误照常传播。历史/时间线在 `getHistory`/`getTimeline` 内先取 thread 映射再归一化（`groupProjection`）。speaker 解析缓存活跃名/头像优先，归档成员标 `archived:true` 保留快照名，绝不从正文 `@` 猜身份。

stream 跟踪活跃轮次（user.message 或 running 起、非取消 idle 止）：整轮零成员发言且非用户打断（`sessionService.isCanceling` 或子线程 `stop_reason:cancelled`）时，在 live 阶段 idle 帧后发射一次脱敏 `GROUP_NO_MEMBER_REPLY` error 帧；历史回放不重放旧提示。发送侧 `mentions` 经 `validateAndBuild` 去重校验、session-service 按 Session 名录判定合法性并追加 `[群聊点名]` botId 消歧附注；单聊非空 mentions 拒收。`cancelSession` 复用既有 ackEpoch + 真实 idle 核对（C001 实测 cancel 联动停止子线程），不另建逐线程取消。

### 6.4 MCP 事件脱敏（Issue #149）

[mcp-events.mjs](../server/mcp-events.mjs) 统一处理上游 `agent.mcp_tool_use` 与 `agent.mcp_tool_result`，供 [stream.mjs](../server/stream.mjs) 的实时流与 [session-service.mjs](../server/session-service.mjs) 的历史回放共用：

- 实时：归一化为 `mcp.tool_use` / `mcp.tool_result` 帧并携带云事件 ID（推进游标，按已见 ID 去重，重连不重复）。工具入参、结果载荷与错误原文在归一化时丢弃。
- 历史：`pairHistoryMcpActivities` 把同一页内的调用与结果按 ID 配对，记录每条活动紧邻的前一条可见消息 ID，随单会话历史响应返回 `mcpActivities` 并进入页面缓存。
- 失败只归为三类：令牌失效（401、unauthorized、bad credentials 等）、仓库无权访问（403、404、forbidden、not accessible 等）、服务暂不可用（其余全部，含超时与限流）。
- 群聊主会话流不投影 MCP 活动；成员线程的调用仅在停用/断开前的受影响核对中计数。

## 7. 活动检查、归档与缓存隐藏实现

删除语义与验收只见[Bot 归档](./features/2026-11-29-bot-archive.md)，请求、响应与错误格式见[接口契约](./api-contract.md)。

- `bot-service.mjs` 的 guards map 以 `[cache.id, botId]` 共享 mutation、blockers、archived、unknown 和 streams；`withBotMutation` / `holdBot` 与发送、开始 Session、取消共用。删除先拒绝已有 mutation/blocker，立即占 token，不排队等待活动完成。
- `getRawAgent` 精确核对 id；`checkSessionsIdle` 使用 `collectPages` 和 `includeArchived:true`（上游 `include_archived=true`、limit=100），校验 Session 所属 Agent、原始云状态及 `pendingSessions`。当前 `deleteBot` 在提交 archive 前连续两次完整检查，不能将归一化缓存状态作活动证据。
- mutation 持续到 archive 响应确认，校验同 id 与非空 archived_at。`markArchived` 先设置内存 archived/清 unknown，再写数据库 tombstone、失效页面与会话索引，并逐个通知目标 streams 关闭；单个流关闭异常不影响其它流，messages 不 cascade 删除。
- 写库失败传 `cacheWarning`，内存仍抑制已归档 ID；晚到读取检查 revision/generation/tombstone，其他 PAT 数据库不被强行打开更新。
- 结果未知保留 guard.unknown，调用 `withFreshClient` 的新只读 getAgent 精确核对；不能复用已 abort 信号。仅云确认已归档才清 unknown；再次删除仍从资源/活动检查开始，不跨 PAT 重放。
- finally 仅清对应 mutation token。该守卫只覆盖本进程，不与外部客户端或云调度器构成原子事务，也不提供云任务停止保证。

合成上游与缓存断言：

```js
assert.equal(archiveRequest.method, 'POST');
assert.equal(new URL(archiveRequest.url).pathname,
  '/api/v1/cloud/agents/agent_demo/archive');
assert.ok(archiveRequest.body == null);
assert.deepEqual(result, { botId: 'agent_demo', archived: true });
assert.equal(archivedMarker.bot_id, 'agent_demo');
assert.equal(messagesAfter.length, messagesBefore.length);
assert.equal(cancelCalls.length, 0);
```

### 6.4 跨 Session 单向投递（Issue #148，C002）

单聊 Bot A 向同一账号下另一个单聊 Bot B 的独立 Session 发消息，走 Managed Custom Tool：A 的 Agent 声明 `list_peer_bots` 与 `send_bot_message`，[stream.mjs](../server/stream.mjs) 在 A 的在线事件流里接管调用，[bot-relay-service.mjs](../server/bot-relay-service.mjs) 执行后回传 `user.custom_tool_result` 并发射 `bot_message.result` 帧。B 的回复只出现在 B 自己的 Session。

投递是一条原子双事件：`user.message` 首行带 `[来自 Bot「…」的消息]` 前缀让目标模型知道发送者，紧随的 `system.message` 写 `[QODERBOT_RELAY_META]` JSON 记录（来源 Bot、操作 ID、跳数）。`system.message` 是人类聊天不会产生的事件类型，因此这条记录不可伪造；`normalizeEventMessages` 只在它紧邻其后时才把该 user 消息投影为带 `sender` 的消息并剥离前缀，否则按普通人类消息处理。历史、合并时间线与实时流共用同一条规则；实时流对带前缀的 `user.message` 暂存至多 100ms 以等待配对记录。

护栏在 [bot-relay-service.mjs](../server/bot-relay-service.mjs) 中集中实现：禁止自发、禁止投递给群聊或非本账号管理的 Agent、目标须未归档；目标 Session 须空闲且无本地发送或取消锁（由 [session-service.mjs](../server/session-service.mjs) 的 `prepareRelaySession` 与 `withSessionSendLock` 保证），否则以 `SESSION_BUSY` 拒收；没有可用 Session 时静默创建不带欢迎语的新 Session。单轮最多 3 条（`RELAY_TURN_LIMIT`）；当前轮的入站消息本身来自另一 Bot 时拒绝再次投递（`RELAY_HOP_LIMIT`）；同一工具事件在同一 PAT 缓存与 revision 下只投递一次；写入结果未知时用新客户端只读查询目标 Session 最近事件，按记录中的操作 ID 确认，确认不到保持未知且不自动重发。

云端在每次 `agent.custom_tool_use` 之后发出的 `requires_action` 空闲帧不是回合结束。stream 把事件 ID 全部属于已接管工具调用的空闲帧降级为 `cursor`，不发 `session.status: idle`，直到真正的回合结束。

存量单聊 Bot 的工具补齐只在两个入口触发：向单聊 Bot 发送消息、显式新建会话。会话经 `updateSessionTools` 直接更新 `agent.tools`（不需要 Beta 头），云 Agent 经 [bot-service.mjs](../server/bot-service.mjs) 的 `ensureBotRelayTools` 在既有元数据互斥与 OCC 版本下更新。配置、启动恢复与元数据同步保持只读；补齐失败不阻断聊天。

## 8. 回归覆盖与验收证据

下表只提供回归源码与实现关注点；功能接受标准按前述独立功能文档检索，不在这里维护副本。B1–B7 是历史功能代号，不是待执行任务或通过状态。测试入口统一位于 `server/test/`，其中 HTTP 装配与部署相关回归见[服务器版](./server.md)。

| 历史代号 / 实现范围 | 回归入口与定位关注点 |
| --- | --- |
| B1 配置与安全 | [config.test.mjs](../server/test/config.test.mjs)、[saved-config.test.mjs](../server/test/saved-config.test.mjs)、[startup.test.mjs](../server/test/startup.test.mjs)、[security.test.mjs](../server/test/security.test.mjs)：候选提交/凭据故障注入、恢复 promise 与代次交错、旧 401、句柄关闭及安全中间件；恢复云写计数为 0。 |
| B1 默认环境 | [environment.test.mjs](../server/test/environment.test.mjs)：分页与同名对象 fixture、并发合并/创建前重查、响应丢失核对、旧上下文及缓存失败补偿边界。 |
| B2 Bot 与上游 | [bot-format.test.mjs](../server/test/bot-format.test.mjs)、[bots.test.mjs](../server/test/bots.test.mjs)、[qca-client.test.mjs](../server/test/qca-client.test.mjs)、[request-timeouts.test.mjs](../server/test/request-timeouts.test.mjs)：输入/云正文/公开投影分层、目录档位字段、Idempotency-Key、HTTP 映射、提交后 body 故障与 JSON/stream 计时器。 |
| B3 SQLite 与历史 | [cache-store.test.mjs](../server/test/cache-store.test.mjs)、[sync-service.test.mjs](../server/test/sync-service.test.mjs)、[sessions.test.mjs](../server/test/sessions.test.mjs)、[restart-history.test.mjs](../server/test/restart-history.test.mjs)：至少 205 事件/多页元数据、相同云 ID 的 A/B 库隔离、短事务回滚、generation/tombstone、联合主键、starts 合并与历史 scope。 |
| B4 发送与取消 | [cancel-chat.test.mjs](../server/test/cancel-chat.test.mjs)、[transport-errors.test.mjs](../server/test/transport-errors.test.mjs)：sending/预占/Bot blocker 竞争、真实接受事件解析、ackEpoch 与确认前旧 idle、双取消 promise、unknown 控制及最终消息缓存。 |
| B5 SSE | [sse.test.mjs](../server/test/sse.test.mjs)、[sse-limits.test.mjs](../server/test/sse-limits.test.mjs)：UTF-8/chunk/多 data/CRLF、parse/normalize、历史与 pump 窗口、完整 ID 去重、idle 新 GET、缓存告警、drain/close 与 1 MiB/4096 限额、abort 清理。 |
| B6 归档 | [delete-bot.test.mjs](../server/test/delete-bot.test.mjs)：完整活动分页与重复检查、共享守卫/预占、fresh client 核对、内存与磁盘归档标记、目标流关闭、缓存故障与晚到页；消息保留及 Session 归档/cancel 计数为 0。 |
| B7 集成与隔离 | [integration.test.mjs](../server/test/integration.test.mjs)、[revision-isolation.test.mjs](../server/test/revision-isolation.test.mjs)、[inflight-reconfiguration.test.mjs](../server/test/inflight-reconfiguration.test.mjs)、[headers.test.mjs](../server/test/headers.test.mjs)：模拟 HTTP 闭环、跨 PAT/Session 上下文、迟到配置回调、缓存警告与脱敏响应头；镜像/卷不由这些测试证明。 |
| 既有 Bot 改模（Issue #114） | [bot-model-migration.test.mjs](../server/test/bot-model-migration.test.mjs)、[bot-format.test.mjs](../server/test/bot-format.test.mjs)、[bots.test.mjs](../server/test/bots.test.mjs)、[group-bots.test.mjs](../server/test/group-bots.test.mjs)、[qca-client.test.mjs](../server/test/qca-client.test.mjs)、[transport-errors.test.mjs](../server/test/transport-errors.test.mjs)：默认目标按目录 id 或 display_name 解析（含真实目录复刻）、创建路径发送字面量目录 id、仅模型部分更新与字段保留核对、幂等跳过、冲突不重试、未知结果单次只读核对、跨页批量迁移与错误隔离。 |
| 新建 Bot 的模型选择（Issue #120） | [models.test.mjs](../server/test/models.test.mjs)、[security.test.mjs](../server/test/security.test.mjs)：目录投影白名单/顺序/去重/过滤、默认模型缺失时 `defaultModelId` 为 null、所选模型的 1M 或最大档位、未知/禁用/无档位的 409 与零 Agent 写入、`modelId` 形状校验与原始上游字段拒绝、`GET /api/models` 的 PAT/revision 保护与查询参数拒绝、目录故障无 stale 回退、群聊创建不接受 `modelId`。 |
| 群聊云端命名前缀（Issue #130） | [bot-format.test.mjs](../server/test/bot-format.test.mjs)、[group-bots.test.mjs](../server/test/group-bots.test.mjs)、[bot-list-filter.test.mjs](../server/test/bot-list-filter.test.mjs)、[sync-service.test.mjs](../server/test/sync-service.test.mjs)、[bot-model-migration.test.mjs](../server/test/bot-model-migration.test.mjs)：群聊创建/重命名写 `qoder-group_` 前缀且写体仅 `[name,version]`、单聊保持 `qoderbot_`、按类型单次剥离不级联、历史 `qoderbot_` 群聊列表/同步/迁移兼容且只读不改名、无群聊标记的 `qoder-group_` Agent 隐藏/不缓存/不拉取 Session/不迁移、成员资格拒绝群聊与外来 `qoder-group_` Agent、未知结果按精确前缀云名核对。 |
| 跨 Session 单向投递（Issue #148） | [bot-relay.test.mjs](../server/test/bot-relay.test.mjs)、[cache-store.test.mjs](../server/test/cache-store.test.mjs)：工具定义与合并、relay 记录严格解析、相邻配对与手打前缀防伪造、`list_peer_bots` 全分页与最小投影、输入校验与护栏（自发、群聊、归档、外来 Agent、单轮配额、跳数限制）、未知结果只读核对且不重放、同一事件只投递一次与 PAT 缓存/revision 隔离、原子双事件投递与目标事件流呈现、`requires_action` 空闲帧过滤、工具挂起期间取消后恢复、静默创建 Session、存量会话与 Agent 无 Beta 头热更新、升级失败不阻断、`sender` 缓存投影与归档豁免。 |
| 共享核心边界 | [core-boundary.test.mjs](../server/test/core-boundary.test.mjs)：显式纯文件清单守护纯核心不依赖 Node/Express/Buffer；新增 `server` 根级纯模块须同步清单。 |

验收证据须注明实际日期、命令、环境与结果；本文保留的 2026-11-28 模型字段核查（§3.3）仅为历史，未提供本次的真实云、Docker 或平台通过证据。未运行项目按[开发指引](../AGENTS.md#开发规范)明确标为未验证。

核心专用参考：[Node 24 SQLite](https://nodejs.org/docs/latest-v24.x/api/sqlite.html)。共享公开资料入口见[开发指引](../AGENTS.md#参考依据)；引用资料不代表本次重新核验云行为。
