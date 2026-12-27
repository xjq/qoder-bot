# 2026-11-29 Bot 默认模型与上下文档位

日期：2026-11-29（初版）。2026-12-27 按 Issue #114 更新：默认模型由 `auto` 切换为目录中的 `Qwen4-Max`；同日按 Issue #120（契约 v20）增加新建普通 Bot 时的模型选择。本文记录功能需求与验收要求；真实云核实与线上迁移状态见文末「验证状态」，不代表已全部验证。

## 目标

后端为新 Bot（普通 Bot 与群聊 Bot）固定使用当前账号目录中名为 `Qwen4-Max` 的模型和 1M 上下文，在当前 PAT 的真实目录能力不支持时明确失败，不隐式降级；已有的未归档 Bot 通过受控迁移工具切换到同一配置。

## 行为与边界

- 默认目标仅在后端固定为 `{id:'qwen4max',name:'Qwen4-Max',context_window:1000000}`，发往上游的是目录解析出的真实 id（见「默认模型的解析方式」）。1M 是 1000000 tokens，不是 1048576；省略 `modelId` 时即使用该默认模型。Issue #120 起 Web 新建弹窗经 `GET /api/models` 读取目录白名单投影并可提交可选 `modelId` 选择其它启用模型（见「创建时的模型选择」）；上下文窗口始终不展示、不提交。`normalizeAgent` 投影不含 `model` 字段。
- 创建前由后端查询当前 PAT 的模型目录。目录不分页、不带查询参数；按 id 或 `display_name` 找到 `Qwen4-Max` 且处于启用状态，并以 `available_context_windows` 是否包含 1000000 判断档位支持。
- `max_input_tokens` 不是可提交上下文档位依据；即使其小于 1000000，只要可选档位包含 1000000，也不能据此误拒绝。CLI 或其它 Qoder 产品的模型能力不能证明 Managed 账号支持。
- 目录中找不到启用的 `Qwen4-Max`（缺失、禁用或匹配到多个不同条目）报 `MODEL_UNAVAILABLE`，目录不支持 1000000 报 `CONTEXT_WINDOW_UNSUPPORTED`；不静默换模型（包括不回退到 `auto`）、不降低上下文。模型目录故障与 PAT 401 分开处理，不把模型不可用误报为凭据失效；未确认目录能力不创建 Agent。
- 合成目录与注明日期的历史核查仅证明相应适配或历史情况，不证明当前账号可用，不扩展为面向用户的模型管理功能。

## 创建时的模型选择（Issue #120，2026-12-27）

- 新建时仅普通 Bot 可选模型；群聊 Bot 创建继续使用默认模型解析（群聊委派未在默认模型之外取证）。
- `GET /api/models` 返回当前 PAT 目录的白名单投影（字段见[接口契约](../api-contract.md)）：保持上游顺序、按 id 去重，过滤已禁用、缺少 id 或无合法档位的条目，不返回其余上游字段，不落缓存、不做 stale 回退。
- 所选模型的档位由后端确定性选取：条目支持 1000000 时取 1000000（与默认模型一致），否则取其 `available_context_windows` 中的最大正安全整数（如仅提供 200000/204000 的条目取 204000）；不参考 `max_input_tokens`，不向客户端开放档位选择。
- `modelId` 按原值精确匹配启用条目，不做模糊匹配，未命中报 `MODEL_UNAVAILABLE`、无合法档位报 `CONTEXT_WINDOW_UNSUPPORTED`，均不回退到默认模型或其它模型。默认模型不在可选列表中时 `defaultModelId` 为 null，其余模型照常可选。
- 实现定位：[目录投影与所选模型解析](../../server/bot-format.mjs)（`projectModelCatalog`、`resolveBotModel`、`validateModelId`）、[Bot 服务](../../server/bot-service.mjs)（`listModels`、`createBot`）、[models 路由](../../server/routes/models.mjs)、[创建弹窗](../../web/src/components/CreateBotDialog.jsx)。回归入口：[models.test.mjs](../../server/test/models.test.mjs)、[create-bot-models.test.jsx](../../web/src/test/create-bot-models.test.jsx)。
- 四端开放（Issue #122，2026-12-28）：共享核心、投影格式与接口契约不变。桌面端 Windows/macOS 在 [ipc.mjs](../../desktop/src/ipc.mjs) 注册 `listModels` 与 `createBot.modelId` 并由 [preload.cjs](../../desktop/src/preload.cjs) 桥接，复用 Web 创建弹窗；移动端 Android/iOS 在 [owner.ts](../../mobile/src/business/owner.ts) 暴露 `listModels({ signal })` 与 `createBot(..., modelId?)`，[CreateBotScreen.tsx](../../mobile/src/screens/CreateBotScreen.tsx) 以原生选择器选模型，`MODEL_UNAVAILABLE` 与 `CONTEXT_WINDOW_UNSUPPORTED` 的文案与 `server/errors.mjs` 对齐为「所选模型…」。两端均不展示、不提交上下文窗口，档位仍由共享核心确定。详细行为见[Bot 创建](./2026-11-29-bot-creation.md)。

## 已有 Bot 更新（Issue #114，2026-12-27）

默认模型切换只影响此后新建的 Agent。已有 Bot 不会随默认值变化；批量迁移仍由操作者显式调用 [scripts/migrate-bot-model.mjs](../../scripts/migrate-bot-model.mjs)。Web 属性面板为单聊 Bot 提供独立的模型切换入口，按所选模型的最大档位更新并尝试热更新既有会话（见[接口契约 v21](../api-contract.md)）；群聊不提供此入口。

- **范围**：当前 PAT 下全部未归档且名字以 `qoderbot_` 开头的 Agent（普通 Bot 与群聊 Bot）。非 `qoderbot_` 前缀的 Agent 与已归档（云端归档或本地缓存标记归档）的 Bot 不读取、不写入。
- **写入内容**：每个 Bot 仅发送 `POST /agents/{id}`，正文为 `{model:{id:<目录解析出的 Qwen4-Max id>,context_window:1000000},version}`，并携带读取到的当前 `version`（OCC）。不重发 `name`、`description`（头像与分组）、`system`、`tools`、`skills`、`metadata`（欢迎标记、群聊标记、记忆指针、Vault 绑定）与 `multiagent`（群成员名录）；群聊 Bot 的名录即使仍含已归档成员也不重发。
- **写入后核对**：仅当返回对象的 `id` 一致、未归档、`version` 严格递增、`model` 等于目标配置，且上述字段与写入前读取结果逐项一致时，才视为成功；否则按结果未知处理。
- **幂等与冲突**：`model` 已等于目标配置的 Bot 直接跳过（零云写），旧的对象简写（如只有 `id` 字符串的 `'auto'`）会被改写为显式对象。上游返回 409（版本冲突）时报 `BOT_UPDATE_CONFLICT`，不自动重试，该 Bot 计入失败清单，其余 Bot 继续。
- **结果未知**：提交后网络故障、超时、5xx 或无法核对的响应按 `UPDATE_OUTCOME_UNKNOWN` 处理，只做一次只读 `GET /agents/{id}` 核对，绝不重放 POST。
- **运行中会话**：默认不检查、不取消、不归档、不重建任何会话。依据既有取证（C001：Session 在创建时固化 Agent 快照），改模只影响此后新建的会话。可选 `--skip-running` 将存在运行中会话的 Bot 以 `BOT_BUSY` 跳过。
- **不自动执行**：应用启动恢复、配置连接与元数据同步对 Agent 保持只读，不调用模型目录，也不触发改模。
- **汇总**：工具输出 `scanned / eligible / updated / planned / skipped / failed` 计数与逐 Bot 的 ID、名称、类型及原因或错误码；不含上游错误正文与凭据。

## 验收要求

- 用合成目录、模拟上游及专用临时目录覆盖 `Qwen4-Max` 条目存在/缺失/禁用、支持/缺失 1000000、仅有 1048576、`max_input_tokens` 较低但档位支持，以及目录临时故障；证明正确错误、不降级、失败时 Agent 创建为零。
- 检查云创建模型准确为目录中 `Qwen4-Max` 条目的 id/1000000（普通 Bot 与群聊 Bot），断言使用字面量而非被测常量；省略 `modelId` 时 Web 默认提交目录的默认模型，不提交上下文档位或其它覆盖字段，群聊创建不查询模型菜单。
- 模型选择（Issue #120）：用合成目录覆盖投影白名单与去重/过滤、默认模型缺失时 `defaultModelId` 为 null、所选模型的 1M 或最大档位、未知/禁用/无档位的明确 409 与零 Agent 写入、查询参数拒绝、目录故障无 stale 回退；Web 覆盖菜单各状态与桌面未桥接时的兼容。
- 四端模型选择（Issue #122）：桌面 IPC/preload 与移动端原生选择器以合成目录覆盖各自状态与安全边界，入口见[Bot 创建](./2026-11-29-bot-creation.md)的验收要求；自动化验证不等于真机或真实云目录下的选择创建已执行。
- 改模回归覆盖：仅发送 `model` 与 `version`、其余字段逐项保留（含名录含已归档成员的群聊）、已达标跳过、409 不重试、结果未知仅单次只读核对、运行中会话不被取消、非托管与已归档 Agent 零写入、账号级错误中止整批、汇总不含上游正文与凭据。
- 自动验收不读取用户缓存或创建真实资源；真实目录访问、临时探针 Agent 与线上既有 Bot 迁移须在获授权的真实 PAT 环境执行，不用合成测试宣称当前账号可用。

## 验证状态（2026-12-27）

### 真实云证据

测试账号的真实目录与 Agent 通过 E2E 工作流核实（[run 52095149785](https://github.com/xjq/qoder-bot/actions/runs/52095149785) 只读取证；[run 52096105084](https://github.com/xjq/qoder-bot/actions/runs/52096105084) 与 [run 52096279478](https://github.com/xjq/qoder-bot/actions/runs/52096279478) 对本分支实现的核验）。

- `GET /models` 返回 19 个条目，全部启用，**id 均为 `mode-<32 位十六进制>`**，没有 `qwen4max`，也没有旧默认值 `auto`。条目带 `display_name`，没有公开文档示例中的 `type`、`source` 字段。
- 产品名到真实 id 的映射（本账号）：`Qwen4-Max` → `mode-6b51c5e2eee3482b95357e47b3509642`，`available_context_windows` 为 `[200000, 400000, 600000, 800000, 1000000]`，`default_context_window` 为 200000。其余条目为 旗舰（Ultra）、高级（Pro）、基础（Standard）、机密（Confidential）、Qwen3.8-Flash、Kimi-K3.2-Flash、Kimi-K3.1-Pro、GLM-5.4、GLM-5.3-Flash、Deepseek-V4.1-Flash-1214、Deepseek-V4.1-Flash-1017、DeepSeek-V4-Pro、DeepSeek-Flash、MiniMax-M4、MiniMax-M3.1-Flash、Ling-3.2-air、Ling-3.1-flash、Step-5；除 DeepSeek-V4-Pro（仅 200000/204000）外均含 1000000 档位。
- 账号下 11 个未归档 Agent 中，9 个 `qoderbot_` 普通 Bot 的 `model` 均为 `{id:'auto',context_window:1000000}`（上一版默认值），没有未归档群聊 Bot。`auto` 已不在目录中但既有 Agent 仍携带它。
- 由此得到的结论：目录 id 不是可写死的产品名，且目录已在不通知的情况下变更过一次。因此默认模型不按字面 id 固定，而是每次使用时按当前 PAT 的目录解析（见下）。

### 默认模型的解析方式

- 代码中的默认目标为 `{id:'qwen4max', name:'Qwen4-Max', context_window:1000000}`，其中 `name` 是已在真实目录核实的 `display_name`，`id` 仅用于按产品名标识模型的目录。
- 每次创建或迁移前，后端用 `validateDefaultModel` 在当前 PAT 目录中查找已启用条目：`id` 或 `display_name` 与目标一致（忽略大小写、连字符、下划线与空格）即匹配。多个条目命中且 id 不同时报 `MODEL_UNAVAILABLE`，不猜测。
- 发送给上游的 `model` 是目录中的真实 id 与档位。本账号下即 `{id:'mode-6b51c5e2eee3482b95357e47b3509642', context_window:1000000}`。

### 已执行与未执行

- **合成回归**：`npm --prefix server test` 626 项通过。模拟上游的默认目录是真实 `Qwen4-Max` 条目的复刻（哈希 id 加 `display_name`），创建路径断言云端收到的 `model` 为字面量 `mode-6b51c5e2eee3482b95357e47b3509642`/1000000，不引用被测常量。回归入口见 [bot-model-migration.test.mjs](../../server/test/bot-model-migration.test.mjs)、[bot-format.test.mjs](../../server/test/bot-format.test.mjs)、[bots.test.mjs](../../server/test/bots.test.mjs)、[group-bots.test.mjs](../../server/test/group-bots.test.mjs)、[qca-client.test.mjs](../../server/test/qca-client.test.mjs)、[transport-errors.test.mjs](../../server/test/transport-errors.test.mjs)。
- **真实云：目录解析** 已验证。`node scripts/migrate-bot-model.mjs --probe-models` 在测试账号 exit 0，解析结果为 `Qwen4-Max` → `mode-6b51c5e2eee3482b95357e47b3509642`、1000000。
- **真实云：创建** 已验证。用解析结果创建临时探针 Agent 成功，回读的 `model` 为 `{"id":"mode-6b51c5e2eee3482b95357e47b3509642","context_window":1000000}`；探针随后归档。经应用界面创建普通 Bot 与群聊 Bot 的浏览器流程未在本次执行。
- **真实云：部分更新契约** 已验证（`--probe-update` exit 0）。对临时探针 Agent 仅发送 `{model, version}`：`version` 递增，`name`、`description`、`system`、`tools`、`skills`、`metadata`、`multiagent` 均未变化，回读的 `model` 等于目标；使用更新前的 `version` 再次提交返回 `BOT_UPDATE_CONFLICT`（409）；重复执行为幂等跳过；探针 Agent 已归档。
- **真实云：迁移计划** 已执行只读计划。测试账号 11 个 Agent 中 9 个符合条件，全部为携带 `auto`/1000000 的普通 Bot，计划更新 9 个，跳过 0、失败 0。
- **真实云：执行迁移（`--apply`）** 未执行，等待授权。当前 9 个既有 Bot 仍为 `auto`，验收标准中「已有未归档 Bot 均已更新」尚未成立。授权后执行 `node scripts/migrate-bot-model.mjs --apply`，可重复执行。
- **四端模型选择（Issue #122，2026-12-28）**：仅自动化合成回归。桌面 IPC/preload 桥接与移动端原生选择器在 `npm --prefix desktop test`（271 项）、`npm --prefix mobile test`（616 项）与 `npm --prefix mobile run typecheck` 下通过，`server/`、`web/` 与契约未改动；未在真实 Electron 窗口或 Android/iOS 真机/模拟器上操作，也未用真实云目录在选择模型后创建 Bot。
- **未验证**：目录 id 是否随账号或工作区不同而变化（只有一个账号的样本）。按名称解析不依赖该假设。群聊 Bot（名录含或不含已归档成员）的真实改模未执行，仅有合成回归；账号下目前没有未归档群聊 Bot。

### 已知影响

- 旧版实现按字面 id `auto` 校验目录。在本账号当前目录下，`master` 新建普通 Bot 与群聊 Bot 同样会返回 `MODEL_UNAVAILABLE`；本改动一并解决。
- 群聊委派行为未在新模型下验证。C001 取证关于委派需显式指示 `send_to_agent`、重复委派与接力轮次的结论均来自 `auto` 模型，并明确不得外推到其它模型。

## 关联文档

- [项目总览与开发指引](../../AGENTS.md)、[接口契约](../api-contract.md)、[共享业务核心](../core.md)、[Web 前端](../web.md)。本地错误及创建字段以接口契约为准。
- [Bot 创建](./2026-11-29-bot-creation.md)、[固定提示词](./2026-11-29-system-prompt.md)、[Multiagent 能力取证](./2026-12-13-qca-multiagent-group-capability.md)（Session 快照语义依据）。
- 定位：[默认模型](../../server/bot-defaults.mjs)（默认目标）、[目录与输入校验](../../server/bot-format.mjs)、[Managed 客户端](../../server/qca-client.mjs)、[Bot 服务（改模与批量迁移）](../../server/bot-service.mjs)、[迁移工具](../../scripts/migrate-bot-model.mjs)、[创建弹窗](../../web/src/components/CreateBotDialog.jsx)。
