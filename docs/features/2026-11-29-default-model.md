# 2026-11-29 Bot 默认模型与上下文档位

日期：2026-11-29（初版）。2026-12-27 按 Issue #114 更新：默认模型由 `auto` 切换为 `qwen4max`。本文记录功能需求与验收要求；真实云核实与线上迁移状态见文末「验证状态」，不代表已全部验证。

## 目标

后端为新 Bot（普通 Bot 与群聊 Bot）固定使用 Managed `qwen4max` 模型和 1M 上下文，在当前 PAT 的真实目录能力不支持时明确失败，不隐式降级；已有的未归档 Bot 通过受控迁移工具切换到同一配置。

## 行为与边界

- 默认配置仅在后端固定为 `{id:'qwen4max',context_window:1000000}`。1M 是 1000000 tokens，不是 1048576；UI 不展示、选择或提交模型/上下文，也不调用模型目录。`normalizeAgent` 投影不含 `model` 字段，HTTP/SSE 契约不因模型切换变化。
- 创建前由后端查询当前 PAT 的模型目录。目录不分页、不带查询参数；验证 `qwen4max` 存在且处于可用启用状态，并以 `available_context_windows` 是否包含 1000000 判断档位支持。
- `max_input_tokens` 不是可提交上下文档位依据；即使其小于 1000000，只要可选档位包含 1000000，也不能据此误拒绝。CLI 或其它 Qoder 产品的模型能力不能证明 Managed 账号支持。
- `qwen4max` 缺失或禁用报 `MODEL_UNAVAILABLE`，目录不支持 1000000 报 `CONTEXT_WINDOW_UNSUPPORTED`；不静默换模型（包括不回退到 `auto`）、不降低上下文、不新增 UI 选择器。模型目录故障与 PAT 401 分开处理，不把模型不可用误报为凭据失效；未确认目录能力不创建 Agent。
- 合成目录与注明日期的历史核查仅证明相应适配或历史情况，不证明当前账号可用，不扩展为面向用户的模型管理功能。

## 已有 Bot 更新（Issue #114，2026-12-27）

默认模型切换只影响此后新建的 Agent。已有 Bot 的模型在创建时写入云端 Agent，不会随默认值变化，因此由独立工具 [scripts/migrate-bot-model.mjs](../../scripts/migrate-bot-model.mjs) 按操作者显式调用执行，应用本身不提供改模入口。

- **范围**：当前 PAT 下全部未归档且名字以 `qoderbot_` 开头的 Agent（普通 Bot 与群聊 Bot）。非 `qoderbot_` 前缀的 Agent 与已归档（云端归档或本地缓存标记归档）的 Bot 不读取、不写入。
- **写入内容**：每个 Bot 仅发送 `POST /agents/{id}`，正文为 `{model:{id:'qwen4max',context_window:1000000},version}`，并携带读取到的当前 `version`（OCC）。不重发 `name`、`description`（头像与分组）、`system`、`tools`、`skills`、`metadata`（欢迎标记、群聊标记、记忆指针、Vault 绑定）与 `multiagent`（群成员名录）；群聊 Bot 的名录即使仍含已归档成员也不重发。
- **写入后核对**：仅当返回对象的 `id` 一致、未归档、`version` 严格递增、`model` 等于目标配置，且上述字段与写入前读取结果逐项一致时，才视为成功；否则按结果未知处理。
- **幂等与冲突**：`model` 已等于目标配置的 Bot 直接跳过（零云写），旧的对象简写（如只有 `id` 字符串的 `'auto'`）会被改写为显式对象。上游返回 409（版本冲突）时报 `BOT_UPDATE_CONFLICT`，不自动重试，该 Bot 计入失败清单，其余 Bot 继续。
- **结果未知**：提交后网络故障、超时、5xx 或无法核对的响应按 `UPDATE_OUTCOME_UNKNOWN` 处理，只做一次只读 `GET /agents/{id}` 核对，绝不重放 POST。
- **运行中会话**：默认不检查、不取消、不归档、不重建任何会话。依据既有取证（C001：Session 在创建时固化 Agent 快照），改模只影响此后新建的会话。可选 `--skip-running` 将存在运行中会话的 Bot 以 `BOT_BUSY` 跳过。
- **不自动执行**：应用启动恢复、配置连接与元数据同步对 Agent 保持只读，不调用模型目录，也不触发改模。
- **汇总**：工具输出 `scanned / eligible / updated / planned / skipped / failed` 计数与逐 Bot 的 ID、名称、类型及原因或错误码；不含上游错误正文与凭据。

## 验收要求

- 用合成目录、模拟上游及专用临时目录覆盖 `qwen4max` 启用/缺失/禁用、支持/缺失 1000000、仅有 1048576、`max_input_tokens` 较低但档位支持，以及目录临时故障；证明正确错误、不降级、失败时 Agent 创建为零。
- 检查云创建模型准确为 `qwen4max`/1000000（普通 Bot 与群聊 Bot），UI 无模型与上下文入口、不提交覆盖字段、不查询模型目录。
- 改模回归覆盖：仅发送 `model` 与 `version`、其余字段逐项保留（含名录含已归档成员的群聊）、已达标跳过、409 不重试、结果未知仅单次只读核对、运行中会话不被取消、非托管与已归档 Agent 零写入、账号级错误中止整批、汇总不含上游正文与凭据。
- 自动验收不读取用户缓存或创建真实资源；真实目录访问、临时探针 Agent 与线上既有 Bot 迁移须在获授权的真实 PAT 环境执行，不用合成测试宣称当前账号可用。

## 验证状态（2026-12-27）

- **合成回归**：`npm --prefix server test` 通过，覆盖上述创建与改模要求；回归入口见 [bot-model-migration.test.mjs](../../server/test/bot-model-migration.test.mjs)、[bot-format.test.mjs](../../server/test/bot-format.test.mjs)、[bots.test.mjs](../../server/test/bots.test.mjs)、[group-bots.test.mjs](../../server/test/group-bots.test.mjs)、[qca-client.test.mjs](../../server/test/qca-client.test.mjs)、[transport-errors.test.mjs](../../server/test/transport-errors.test.mjs)。模拟上游对 `model` 部分更新的接受与字段保留行为是测试夹具假设，不是云端事实。
- **真实云核实：未执行（待授权）**。本次实现环境未提供已授权的真实 PAT，以下三项均未执行，当前默认值的真实可用性未经证实：
  1. 真实账号 `GET /models` 中模型的精确 `id`（本实现按 Issue 目标使用 `qwen4max`，与 `qwen4-max` 等写法之间是否存在差异未核实）及其 `available_context_windows` 是否包含 1000000；
  2. `POST /agents/{id}` 仅携带 `model` 与 `version` 时的部分更新语义（其余字段是否保持原值、成功响应的 `model` 形态）及旧 `version` 的 409 行为；
  3. 线上既有未归档 Bot 的批量更新。
- **待授权环境下的执行顺序**（凭据仅经环境变量 `QODER_PAT` 提供）：
  1. `node scripts/migrate-bot-model.mjs --probe-models`：核对精确 `id` 与档位。若与默认值不同，先修改 [server/bot-defaults.mjs](../../server/bot-defaults.mjs) 及对应单测并更新本文，再继续。
  2. `node scripts/migrate-bot-model.mjs --probe-update`：用临时探针 Agent 验证改模契约（结束时自动归档探针）。
  3. `node scripts/migrate-bot-model.mjs`（默认只读计划）→ 确认汇总后 `node scripts/migrate-bot-model.mjs --apply`；失败项可修正后重跑，已更新 Bot 自动跳过。
- **群聊委派行为未在新模型下验证**：C001 取证关于委派需显式指示 `send_to_agent`、重复委派与接力轮次的结论均来自 `auto` 模型，并明确不得外推到其它模型；群聊 Bot 改用 `qwen4max` 后的委派与禁言效果尚未在真实云验证。
- **合入后的影响**：在真实目录核实之前，若当前账号目录中不存在启用且支持 1000000 档位的 `qwen4max`，新建普通 Bot 与群聊 Bot 将按设计返回 `MODEL_UNAVAILABLE` 或 `CONTEXT_WINDOW_UNSUPPORTED`，不会回退到 `auto`。

## 关联文档

- [项目总览与开发指引](../../AGENTS.md)、[接口契约](../api-contract.md)、[共享业务核心](../core.md)、[Web 前端](../web.md)。本地错误及创建字段以接口契约为准。
- [Bot 创建](./2026-11-29-bot-creation.md)、[固定提示词](./2026-11-29-system-prompt.md)、[Multiagent 能力取证](./2026-12-13-qca-multiagent-group-capability.md)（Session 快照语义依据）。
- 定位：[默认模型](../../server/bot-defaults.mjs)、[目录与输入校验](../../server/bot-format.mjs)、[Managed 客户端](../../server/qca-client.mjs)、[Bot 服务（改模与批量迁移）](../../server/bot-service.mjs)、[迁移工具](../../scripts/migrate-bot-model.mjs)、[创建弹窗](../../web/src/components/CreateBotDialog.jsx)。
