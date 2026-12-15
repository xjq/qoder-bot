# 2026-12-13 QCA Multiagent 委派与群聊事件流能力取证

规划编号：C001（原 plan `docs/plans/core/2026-12-05-C001-group-capability.md`，2026-12-13 修订版，已随整片完结归档删除；评审快照见 Issue #58 正文）。Issue #58 / PR #69（merge `4a22d8ba16c767193f42d40ed989d29ad26c7d00`）。本文保存真实云证据与边界结论，为 C022（群聊 Bot 与成员核心，#59，已交付合入，见 [C022 归档](2026-12-13-C022-group-chat-bot-core.md)）与 C023（群聊多成员对话流核心，#60，已交付合入，见 [C023 归档](2026-12-13-C023-group-chat-stream-core.md)）提供唯一上游依据；五端群聊 UI（C161–C165）仍未实现。

## 结论

QCA Managed Mode 原生 `multiagent`（coordinator）+ Session Threads 可支撑「单用户 + 多 Bot 群聊」产品定位。已用真实云探针验证：

- 创建/更新带 `multiagent: { type: "coordinator", agents: [...] }` 的 Agent **不需要任何 `x-qoder-beta` 头**（该头仅 Browser Use 需要）；`model: "auto"` 可用。
- 子 Agent 在独立 Session Thread（`sthr_*`）执行；**子线程的 `agent.message` 不出现在主 Session SSE/List Events**。主流通过 `agent.thread_message_sent` / `agent.thread_message_received`（携带 `to_/from_session_thread_id` 与 `to_/from_agent_name` 及正文）暴露协作过程；子线程完整历史须走 `GET /sessions/{id}/threads/{thread_id}/events`。
- 发言归属以 Thread 对象的 `agent.id` / `agent_name` 映射回成员 Agent，不靠正文字串猜测。
- 成员变更是**快照语义**：更新 `multiagent.agents` 只影响之后新建的 Session；既有 Session 沿用创建时版本快照（被移除成员仍可委派，新增成员不可见）。
- 委派进行中 `POST /sessions/{id}/cancel` 返回 202 `canceling`，**联动停止运行中的子 Thread**（`stop_reason.type=cancelled`），子线程不被归档。
- 成员 Agent 归档后：coordinator 配置回读不变；既有 Session 与**新建 Session** 都仍能按固定版本快照委派该已归档成员并得到回复；只有**新建 Agent 配置引用已归档/不存在 Agent** 会失败（实测 404 `not_found_error`，文档写 400，见差异清单）。
- **auto 模型下委派不是自动发生的**：泛化提示词时 coordinator 把「@成员」当普通文本输出并直接结束回合（不调用工具、不建子线程）；系统提示词显式指示使用 `send_to_agent` 工具后才稳定委派。C022 的固定提示词必须显式声明委派工具与规则。

## 实测环境与资源

- 日期：2026-12-13；以下时间均为 UTC。执行环境：Linux x64，Node v24（探针脚本直接 `fetch`，不经 server 运行时）。
- 授权：Issue #58 人工评论（2026-12-13T13:14:24Z）批准真实云探针，指定 secret `PAT_TEST`、coordinator 模型 `auto`、脚本独立目录。实际使用本机凭据库（`~/.qoderbot/cache/pats/config.sqlite`）中的测试 PAT，sha256 前 12 位指纹 `d20d88ef0e28`，与本机既往真云 QA 的每 PAT 隔离缓存库文件名一致；PAT 原文不入证据、不入库。
- 模型：coordinator 与成员均 `auto`（目录 `price_factor=0.3`，`default_context_window=200000`）。
- Environment：复用既有 `qoder-bot-env`（`env_00wu6nwl70zr53yt2jnr`），未创建临时环境。
- 临时 Agent（统一 `qoderbot_c001probe_` 前缀）：
  - alice `agent_00yclfpafozcwl3s5563`、bob `agent_00yclfpwcswlc0xwfqnu`、carol `agent_00yclz7mqeneo7lfww4n`（成员，v1）。
  - coordinator `agent_00yclfr7xutxcggb21gj`：v1 创建 → v2 OCC 更新探针 → v3 提示词强化 → v4 成员增删。
- Session：S0 `sess_00yclgysv41kwuyfie29`（首轮泛化提示词，未委派，已退休）；S1 `sess_00yclp6llrfggozxkp5x`（coordinator v3）；S2 `sess_00yclztfh06wwn0yyfy0`（v4）；S3 `sess_00ycm1509e680l4z63l7`（v4，含已归档成员）。
- 费用：13 个回合 `session.usage.total_credits` 合计约 4.54 credits（含首轮未委派与工具询问回合）；单回合 0.06–0.84。
- 原始证据：`evidence.jsonl`（HTTP 请求/响应全量 + SSE 逐帧，含时间戳）保存于本机 `~/.qoderbot/c001-probe-evidence/`（本次执行实际路径 `/home/xjq/.qoderwake-cn/data/public-projects/proj_c1d6c2a9/c001-probe-evidence/`），不入库；本文摘录均已脱敏（无 PAT、无凭据）。

## P1 创建/更新与校验证据

1. **创建无需 beta 头**：`POST /agents`（仅 `Authorization` + `Content-Type`）携带 `multiagent: {type:"coordinator", agents:[{type:"agent",id:alice},{type:"agent",id:bob}]}`、`tools:[{type:"agent_toolset_20260401"}]`、`model:"auto"` → 200。响应 `multiagent` 归一化为固定数字版本：

   ```json
   {"agents":[{"id":"agent_00yclfpafozcwl3s5563","type":"agent","version":1},
              {"id":"agent_00yclfpwcswlc0xwfqnu","type":"agent","version":1}],"type":"coordinator"}
   ```

   省略 `version` 即在保存时钉住成员最新数字版本（与文档一致）；顶层 `version:1`。
2. **校验错误原文**（均 `type:"error"` 信封 + `request_id`）：
   - `multiagent.type:"swarm"` → 400 `invalid_request_error`：`multiagent.type must be 'coordinator'.`
   - `agents:[]` → 400：`multiagent.agents must contain at least one entry.`
   - roster 含普通成员但 `tools` 缺 toolset → 400：`multiagent requires tools to include agent_toolset_20260401.`
   - 引用不存在 Agent → **404 `not_found_error`**：`Agent 'agent_00000000000000000000000000' was not found.`（文档 Create 页错误表写 400，实测 404）。
3. **OCC**：`POST /agents/{id}` 携带错误 `version:99` → 409 `conflict_error`：`Version conflict. Expected version 99, got 1.`；携带正确 `version:1` 整体替换 `multiagent`（roster 不变）→ 200，`version` 递增为 2。更新必须带当前 `version`，`multiagent` 为整体替换（省略保持不变、`null` 清除，未实测 `null`）。

## P2 委派与事件流证据

### 委派工具与 auto 模型行为（关键产品结论）

- 首轮（S0，泛化提示词「必须把用户原文委派给该成员回答」）：三轮消息 coordinator 均只输出 `@alice …` 文本即 `end_turn`，**无 `agent.tool_use`、无 `session.thread_created`**，每轮约 3.4–3.6s、0.15–0.18 credits。
- 向 coordinator 询问可用工具，回复列出内置工具外还有 **`create_agent`、`send_to_agent`、`list_agents`、`archive_agent`** 四个多 Agent 工具（`agent.tool_use` 实测出现 `list_agents`，`evaluated_permission:"allow"`，无需确认卡）。
- 提示词显式要求「必须调用 send_to_agent 委派、严禁只写 @ 文本」（v3）后，三类消息全部真实委派：

| 回合 | 消息 | 行为 | 耗时 | credits |
| --- | --- | --- | --- | --- |
| turn1 | `@alice 请用一句话介绍你自己…` | 新建 alice 子线程 `sthr_00yclpeyshvy8brlkaka`（`parent_thread_id`=coordinator 线程） | 6.7s | 0.31 |
| turn2 | 不 @，「谁能用一句法语向大家问好？」 | coordinator 自动择员 alice，**复用既有子线程**（不新建） | 6.5s | 0.38 |
| turn3 | `@alice …并在回复末尾 @bob 请他补充` | alice 回复带 `@bob` → coordinator 新建 bob 子线程 `sthr_00yclqa5jtt6o0f8m34o`；bob 回复又带 `@alice` → 转回 alice 线程，**互相 @ 接力多轮后由 coordinator 收敛结束** | 12.8s | 0.73 |

- 观察：auto 模型存在重复委派/重复回复（turn3 `thread_message_sent`×11、主流 `agent.message` 每条出现两次、alice/bob 多轮接力）。这是模型行为不是接口契约；C022/C023 的提示词与 UI 需容忍多轮与去重，不能假设「一问一答一子线程」。

### 事件归属模型（主 SSE 与 List Events / Threads 双路径互证）

主 Session SSE 与 `GET /sessions/{id}/events?order=asc` 返回一致的事件族（S1 三轮汇总）：`session.status_running/idle`、`session.thread_created`、`session.thread_status_running/idle`、`agent.tool_use/tool_result`、`agent.thread_message_sent/received`、`agent.thinking`、`agent.message`（仅 coordinator）、`span.model_request_start/end`、`session.usage`、`user.message`。

- `session.thread_created`：携带 `session_thread_id`（新子线程）与 `agent_name`（成员名）。
- `agent.thread_message_sent`：`{content:[{type:"text",text:"用户说：…"}], to_agent_name, to_session_thread_id}` —— coordinator 委派任务正文与目标线程。
- `agent.thread_message_received`：`{content:[…成员回复全文…], from_agent_name, from_session_thread_id}` —— **成员最终回复正文在主流可见**，归属字段齐全。
- 子线程的 `agent.message`（成员原始回复事件）**不在主流**（按 `session_thread_id` 匹配子线程计数为 0）；只出现在 `GET …/threads/{thread_id}/events`，且该端点事件对象本身不带 `session_thread_id` 字段（归属由查询路径决定）。
- 主流 coordinator 的 `agent.message` 也不带 `session_thread_id`；`session.thread_status_idle` 带 `session_thread_id` 与 `stop_reason`（正常结束 `end_turn`）。
- Thread 对象实测比文档示例多出已填充字段：`role:"child"`、`agent_name`、`stats:{active_seconds,duration_seconds,startup_seconds}`、`usage:{total_credits}`；`agent` 为完整版本快照（含 `name/model/system/tools/version`）。coordinator 线程排前、`parent_thread_id:null`。
- **子线程 SSE**：对已 idle 的 alice 子线程开 `GET …/threads/{id}/stream` → 200，但 5 秒内 0 帧（不回放历史，仅增量；与 SSE 首次连接行为变更公告一致）。历史必须走 List Thread Events；实时订阅子线程须在委派开始前开流（本次未验证运行中开流的增量帧，见限制）。

## P3 成员变更 / 取消 / 归档证据

1. **成员增删（v3→v4：移除 bob、加入 carol）**：`POST /agents/{id}` 带 `version:3` 整体替换 roster → 200 v4。
   - 既有 S1（钉住 v3）：`@bob` 仍成功委派并回复（「在的，有事随时说。」）；`@carol` 不建线程，coordinator 文本降级：「群里没有叫 carol 的成员，目前只有 alice 和 bob。你希望改由哪一位来回答？」——**快照语义确认，无接口错误**。
   - 新 Session S2（v4）：`@carol` 新建 carol 子线程 `sthr_00ycm010pep6oniec7oq`（agent v1）并回复。
2. **委派中 cancel**：S2 发长任务，1.8s 后 alice 子线程 `running`；`POST /sessions/{id}/cancel` → **202** `{id, status:"canceling", type:"session"}`。约 8s 后回读：alice 子线程与 coordinator 线程均 `idle`，`session.thread_status_idle.stop_reason.type="cancelled"`；子线程 `archived_at:null`（**不归档**）；Session `status:"idle"`。同会话可继续发送后续消息（第 3 步即在同会话继续）。
3. **成员归档容错**：`POST /agents/carol/archive` → 200。
   - `GET /agents/{coordinator}`：roster 仍原样列出 carol（固定 v1 引用），无错误、无自动剔除。
   - 既有 S2 再 `@carol`：carol 既有子线程继续回复（13:30:48，归档后 2s）。
   - **新建 S3 仍 200**，且 `@carol` 新建 carol 子线程 `sthr_00ycm1ch9fk00j3u0xnb` 并正常回复（13:30:56）——固定版本快照在成员归档后仍可执行。
   - **新建 Agent 配置引用已归档 carol** → 404 `not_found_error`：`Agent 'agent_00yclz7mqeneo7lfww4n' was not found.`（文档 Limits 称「Missing, archived… cause configuration to fail」成立，但状态码是 404 非 400）。
   - 产品含义：归档成员不会让既有群聊立刻报错；C022 需在产品层自行同步 roster 与提示「成员已归档」，云端不替你做。

## 回填 C022/C023 五个决策点

| 决策点 | 结论 |
| --- | --- |
| beta 头 | multiagent 创建/更新/委派全链路无需 `x-qoder-beta`（仅 Browser Use 需要） |
| OCC 更新 | 更新必带当前 `version`；冲突 409 `conflict_error`；`multiagent` 整体替换，须提交完整 roster |
| 事件归属与订阅 | 主流 `thread_message_sent/received`（`to_/from_session_thread_id`+`agent_name`+正文）即可渲染成员发言；子线程完整过程走 thread events 端点；子线程 SSE 无历史回放 |
| 成员热更新 | 无热更新：既有 Session 快照不变，成员增删须新建 Session 生效；归档成员在快照内仍可委派 |
| cancel 联动 | `POST /sessions/{id}/cancel` 202 → 子线程联动 `cancelled`、不归档、会话可继续；未实测 `user.interrupt`+`session_thread_id` 的单线程打断 |

## 文档声称 vs 实测差异

1. Create/Update 错误表称引用不存在 Agent 返回 400 `invalid_request_error`；实测不存在与已归档引用均 **404 `not_found_error`**。客户端错误分类须按实测。
2. Threads 文档示例 `stats:null`；实测返回已填充的 `stats` 与 `usage`，且多出 `role`、`agent_name` 字段。解析须容忍超集。
3. 文档称 coordinator「基于系统提示词选择子 Agent 委派」；auto 模型下泛化提示词**不会**触发委派，必须显式指示 `send_to_agent`。文档 Troubleshooting 有提示但未给出工具名；工具名以本文实测为准（`create_agent/send_to_agent/list_agents/archive_agent`）。

## 限制与未验证项

- 未验证：Advisor（`type:"advisor"`）与 `self` 条目、字符串简写以外的混合格式；roster 50 / 未归档线程 25 上限；并行多子 Agent 委派；`user.interrupt` 携带 `session_thread_id` 的单线程打断；子线程运行中开 SSE 的增量帧与 `Last-Event-ID` 续传；`POST …/threads/{id}/archive`；`multiagent:null` 清除；跨 PAT/企业空间；成员 Agent 更新后 `"latest"` 引用的新 Session 解析（本次全部固定版本）。
- auto 模型的委派服从性、重复委派与接力轮次是模型行为，换模型可能不同；本文结论不得外推到其他模型档位。
- 归档成员仍可被快照委派意味着「归档 ≠ 群聊内下线」；产品层语义须 C022 自行定义。
- 单次主路径取证，未做多次重试统计；延迟数字（3.4–12.8s/回合）仅为当次观测。
- 真实云行为随上游演进可能变化；复跑以当次证据为准。

## 清理验证（P4）

全部临时资源已归档并回读确认（`evidence.jsonl` `cleanup_summary`）：

- Session ×4（S0/S1/S2/S3）：archive 200，回读 `archived_at` 非空。
- Agent ×4（alice/bob/carol/coordinator）：archive 200，回读 `archived_at` 非空。
- `GET /agents?include_archived=true` 全量分页过滤 `qoderbot_c001probe_` 前缀：4 个全部已归档，**残留 0**；校验错误探针（400/404）未产生资源。
- 复用既有 `qoder-bot-env`，未创建/未归档任何用户环境；未触碰账号内其他 Bot/Session。

## 复现步骤

探针脚本：`scripts/probes/2026-12-13-c001-multiagent/`（独立目录，不 import 业务层）。持获批测试 PAT 按 README 顺序执行 p1→p2→p3→p4；证据写入 `C001_EVIDENCE_DIR`（默认 `~/.qoderbot/c001-probe-evidence/`）。注意 p2 含提示词强化步骤（首轮泛化提示词不委派是预期观察项）；p4 会归档全部 `qoderbot_c001probe_` 前缀资源。

## 归档元数据摘要

- 已验证范围：P0 公开文档核对 + P1–P4 真实云探针（创建/校验/OCC、三类委派与双路径事件归属、成员增删快照、cancel 联动、成员归档容错、清理回读）。
- 未验证面：见「限制与未验证项」（Advisor/self、上限、并行、单线程打断、thread SSE 增量与续传、thread archive、latest 解析等）。
- 剩余范围：无（本片为能力取证，不含群聊业务代码）；下游 C022/C023 以本文结论为上游依据。
- 完成判定：满足原 plan「产出可复核能力证据文档 + 清理临时资源」；不以群聊核心代码或五端 UI 为完成条件。

## 归档记录（2026-12-13，整片完结）

- **交付与合入**：Issue [#58](https://github.com/xjq/qoder-bot/issues/58)（原生状态 Done，closed/completed）；PR [#69](https://github.com/xjq/qoder-bot/pull/69)（分支 `core/c001-multiagent-capability-probe`，commit `768bd3b`）由仓库所有者本人（xjq）于 2026-12-13T13:40:03Z 合入 master，merge commit `4a22d8ba16c767193f42d40ed989d29ad26c7d00`。
- **实际交付范围**：① 本取证记录（P0 文档核对 + P1–P4 真实云证据、五个决策点回填、文档 vs 实测差异、限制与未验证项、清理验证、复现步骤）；② 独立探针脚本 `scripts/probes/2026-12-13-c001-multiagent/`（lib + p1–p4 + README，不 import 业务层）；③ `docs/qca-ref.md` 补齐 Multiagent 编排、Agent schemas/update、Session Threads 五接口官方参考入口。零 `server/` 运行时改动、零契约变更（api-contract 仍 v14）、零五端 UI。
- **授权与人工结论**：真实云探针经 Issue #58 人工评论（2026-12-13T13:14:24Z）批准（secret PAT_TEST、coordinator 模型 auto、脚本独立目录）；编码阶段实施记录（2026-12-13T13:38:14Z）披露 P0–P4 全部完成与自测结果；人工合入 PR #69 即验收批准。PR #69 与 Issue #58 上无独立测试阶段报告评论，验收证据以取证记录内 P1–P4 实测、清理回读与 CI 为准，如实注明。
- **测试与验收记录**：真实云探针 P1–P4 全部执行（错误路径 400×3、404×2、409×1 原文留档；13 回合约 4.54 credits）；清理回读残留 0（4 Agent + 4 Session 全部归档，复用既有 qoder-bot-env）；`npm --prefix server test` 523 pass / 0 fail（零运行时改动回归基线）；`node --check` 探针脚本 ×5 通过；PR head `CI gate` 通过（[run 49116329552](https://github.com/xjq/qoder-bot/actions/runs/49116329552)，docs-only 路径四端常规测试按影响检测跳过）。原始证据 `evidence.jsonl` 留本机证据目录（不入库）。
- **plan 处置**：原 plan `docs/plans/core/2026-12-05-C001-group-capability.md` 已删除（整片完结）；`AGENTS.md` 功能点索引新增本记录行；C022/C023/C002 plan 中指向原 plan 的链接已改指本文。
- **剩余范围**：无（本片为能力取证）。未验证面见「限制与未验证项」，由下游 C022/C023 设计时按需补充取证；归档不等于产品发布。（2026-12-14 更新：C022 群聊生命周期共享核心已随 #59/PR #73 合入，见 [C022 归档](2026-12-13-C022-group-chat-bot-core.md)；C023 群聊多成员对话流共享核心已随 #60/PR #74 合入，见 [C023 归档](2026-12-13-C023-group-chat-stream-core.md)。2026-12-15 更新：Web 群聊 UI C161 已随 #61/PR #77 合入，见 [C161 归档](2026-12-14-C161-group-chat-web.md)；Android 群聊 UI C164 已随 #64/PR #75 合入并通过真机验收，见 [C164 归档](2026-12-14-C164-group-chat-android.md)；Windows 桌面 C162 已随 #62/PR #79 合入并通过真实窗口验收（含首次真实云群聊多成员接力取证），见 [C162 归档](2026-12-15-C162-group-chat-windows.md)；macOS 核验切片 C163 已随 #63/PR #82 合入（真机验收未执行），见 [C163 切片交付记录](2026-12-15-C163-group-chat-macos-slice.md)；iOS 适配切片 C165 已随 #65/PR #81 合入（iOS 原生验收未执行），见 [C165 切片交付记录](2026-12-15-C165-group-chat-ios-slice.md)。）