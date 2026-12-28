# 2026-12-13 群聊 Bot 创建、列表投影与成员管理共享核心（C022 归档）

原规划编号：C022（core）。原 plan：`docs/plans/core/2026-12-13-C022-group-chat-bot-core.md`（本记录落库后已移除，下游引用统一指向本文）。
Issue：[#59](https://github.com/xjq/qoder-bot/issues/59)（原生状态 Done，closed/completed）；PR：[#73](https://github.com/xjq/qoder-bot/pull/73)（`Closes #59`，分支 `core/c022-group-chat-lifecycle-core`）。
合并状态：以 merge commit `afa89ec04897adc66fdf26bb1db48dff087d61b8` 合入 master（2026-12-13T16:10:14Z，仓库所有者 xjq 执行合并即人工批准）。PR 最终 head `f220d71865e85662412a9db2df834413bc275dc2`（实现提交 `f159e82` + 合并 master），plan 基线 `84bb92c`，重新设计核对基线 `4a22d8b`（C001 取证已合入）。未发布产品版本，未部署公网。
完成判定：**满足原 plan 口径**（共享纯核心完成群聊创建、列表与缓存投影、成员增删与只读核对、归档与 PAT 隔离，BFF 契约、桌面受限 IPC 与移动 App 内业务层独立 fixture 回归全部通过即完成；不以对话流 C023、五端 UI C161–C165 或真实云实测为完成条件），按整片完结归档。

## 实际交付范围

共享纯核心（`server/` 根）一次实现「群聊作为配置 QCA 原生 `multiagent`（coordinator）委派能力的独立 Coordinator Bot」的生命周期管理，三端（服务器 BFF / 桌面受限 IPC / 移动 App 内业务层）共享生效：

- **群聊 Bot 创建 `createGroupBot`**：群名/头像/`operationId`（透传 `Idempotency-Key`）/初始成员校验（1–10 个当前 PAT 下存在且未归档的普通 Bot，去重、禁嵌套群聊，逐成员云校验）；创建正文含 `multiagent:{type:'coordinator',agents:[…]}`、tools 仅 `agent_toolset_20260401`、auto/1M 目录档位校验、metadata 标记 `qoderbot_group_v1=enabled`；不自动初始化 Session/欢迎语；云名自 2026-12-28（Issue #130）起为 `qoder-group_<群名>`（此前为 `qoderbot_<群名>`），与普通 Bot 在 QCA 后台区分；展示与接口仍返回纯群名，历史群聊保留旧云名、仅在被重命名时切换为 `qoder-group_`；拒绝客户端 system/model/tools/description 覆盖。
- **Coordinator 固定提示词 `group-prompt.mjs`**：强制 `send_to_agent` 委派、严禁自身回答/代答、严禁复述/补充/点评/总结成员发言、直接结束回合、`@` 路由与接力上限 8 轮（达上限直接结束）、重复抑制、成员名录 botId 消歧、不内嵌群聊自身名字（重命名不改写 system）。规则吸收 C001 真实云取证（auto 模型泛化提示词不委派）与人工裁定。
- **列表与缓存投影**：`normalizeAgent` 恒出现 `kind:'chat'|'group'`，群聊附 `members` 三态摘要（active/archived/unknown，从当前 PAT 缓存连接解析，不断言缺失为归档）；单聊恒 `chat` 无 `members`；旧缓存行无 kind 读作单聊，不强制重建缓存；与侧栏 Bot 分组（`description.group`）正交不混淆。
- **成员查看与更新**：`getGroupMembers` 权威名录（含已归档成员，`archived:true` 保留云名）；`updateGroupMembers` 声明式全量成员集合，复用 `metadataMutation` 互斥 + 新鲜读 OCC `version`，仅发 `{multiagent,system,version}` 部分更新，保留 `description`/`tools`/`skills`/未知 metadata，同步重生成 Coordinator 提示词名录；同集合且提示词同步时真 noWrite 零云写；409→`BOT_UPDATE_CONFLICT` 零自动重试；写请求 404→`GROUP_MEMBER_INVALID`（C001 实测语义）；响应丢失→`UPDATE_OUTCOME_UNKNOWN` 只读核对不重放；`checkGroupMembers` 按基准版本与成员集合精确判定，无法确认保持未知。
- **归档与隔离**：归档群聊复用既有归档/活动检查守卫，不触碰成员 Bot；成员变更对既有 Session 为快照语义（仅新 Session 生效），不重建不销毁既有 Session，契约如实披露；全路径每 PAT/revision/cache generation 隔离，迟到回调 `CONFIG_CHANGED` 中止。
- **契约 v16**（`docs/api-contract.md`）：`Bot.kind/members`、`POST /api/bots/group`（201 `{bot}`）、`GET/POST /api/bots/:botId/members`、`POST /api/bots/:botId/members/check`、错误码 `GROUP_MEMBER_INVALID`(400)；单聊全路径零变化。**版本顺延披露**：实现提交 `f159e82` 原写 v15，C024（#66/PR #70）先合入占用 v15，合并 master（`f220d71`）时顺延为 v16；PR 正文与早期测试报告中的「v15」均指同一变更集。
- **三端传输适配**：桌面 IPC 白名单新增 4 操作（members 数组 1–10 逐项 ID 严格校验），打包清单登记 `group-prompt`；移动 `types.ts` 增 `BotKind`/`GroupMemberSummary`/`Bot.kind/members` 与 4 个群聊结果类型，`owner.ts` 4 个业务操作，独立 fixture 测试；全链路无 `x-qoder-beta` 头。

## 行为与边界（实现与 UI 不得伪称）

- 群聊是独立 Managed Agent，不是共享模板，也不替代侧栏分组；SQLite 仅保存归一化投影缓存，不自建本地群权威库。
- 成员上限 10/下限 1；空/重复/不存在/已归档/嵌套成员拒绝且零云写；变更集合含已归档成员→400（同集合 noWrite 判定在逐成员校验之前，已归档成员留名录不报错，与 C001 快照语义一致）。
- 成员增删不热生效于既有 Session；产品层不擅自重建或静默销毁既有群聊 Session。
- 归档成员在投影中标 `archived`（name/avatar=null），权威名录保留云名；「归档 ≠ 群聊内下线」，云端快照内仍可委派（C001 取证）。
- 非群聊 Bot 调 members 接口→`INVALID_INPUT`；群聊重命名写体仅 `[name,version]`（name 为 `qoder-group_<新群名>`，Issue #130），system 逐字不变。
- 本片不含群聊多成员对话流、子 Thread 归并、发言者气泡归属与 `@` 消息解析（C023/#60），不含五端 UI（C161–C165），不含多人类账号、群聊嵌套、成员批量联动归档；单聊固定提示词政策不变。

## 实现定位

- `server/group-prompt.mjs`：`GROUP_MAX_RELAY_ROUNDS=8`（:3）、`buildGroupSystemPrompt`（:8，名录校验 + 固定正文）。
- `server/bot-format.mjs`：:141-148 `normalizeAgent` kind/members 投影；:158 `isGroupAgent`；:162 `groupRosterIds`；:170 成员资格守卫；:186 `validateGroupMembersInput`；:195 `validateGroupBotInput`；:212 `buildGroupAgentBody`。
- `server/bot-service.mjs`：:491 `createGroupBot`；:508 `getGroupMembers`；:537 `updateGroupMembers`；:594 `checkGroupMembers`；:614 导出面。
- `server/qca-client.mjs`：:14 未知码映射；:38-39 写请求 404→`GROUP_MEMBER_INVALID`；:49 409→`BOT_UPDATE_CONFLICT`；:135 `createGroupAgent`；:142-143 `updateAgentMultiagent`（部分更新 + version）。
- `server/cache-shape.mjs`：:28-34 旧缓存行兼容与 members 投影。
- `server/errors.mjs:20`：`GROUP_MEMBER_INVALID`(400)。
- `server/runtime.mjs`：:197-200 操作装配；:236-237 入参白名单。
- `server/routes/bots.mjs`：:14/:20/:23/:26 四个新端点。
- `desktop/src/ipc.mjs:7-8`：IPC 白名单与 members 逐项校验；`desktop/scripts/prepare-runtime.mjs:19` 打包清单 += group-prompt。
- `mobile/src/business/types.ts`：:4-5 `GroupMemberSummary`/`Bot.kind/members`；:51-55 群聊结果类型；`mobile/src/business/owner.ts:119-130` 4 操作。
- `server/test/core-boundary.test.mjs:6`：纯模块清单 += group-prompt。
- 测试：`server/test/group-bots.test.mjs`（14 例）、`desktop/test/ipc-group.test.mjs`、`mobile/src/test/group-bots.test.ts`；既有夹具仅按批准的加法变更同步 kind 字段，无断言弱化。
- `docs/api-contract.md`：契约 v16 版本说明、Bot/groupBot/groupMembers 对象、四端点与错误码表。

## 测试与验收记录

**开发自测（2026-12-13，PR #73 声明，实现提交 `f159e82`，合成上游）**：server 537/537（含新增 group-bots 14 例：黄金路径创建硬断言、投影与旧缓存兼容、成员增删保留 description/tools/skills/metadata、409/404 映射、响应丢失只读核对、互斥不阻断聊天、归档隔离、PAT 切换迟到回调、损坏名录防误判）；desktop 223/223 + build；mobile 323/323 + typecheck；web 490/490 + build（单聊保护性回归）。最终 head `f220d71`（含 C024 合并与契约 v16 顺延）CI 四端全绿（Server / Desktop+build / Mobile+typecheck / Web+build / CI gate，check-runs 已核对）。

**QA 独立验证（2026-12-13，Linux x64，Node v26.3.0）**：结论 **通过（PASS）**。报告见 [Issue #59 测试报告评论](https://github.com/xjq/qoder-bot/issues/59#issuecomment-7674811818)（同发 PR #73）。

- CI gate 引用（不重复跑四端单测）：[CI 运行 49125369773](https://github.com/xjq/qoder-bot/actions/runs/49125369773)，head `f159e82` 全绿。
- 真实 BFF（`createApp` 实际 Express 装配）+ 独立 stub 上游（按 C001 实测语义自行实现，不复用仓库 mockCloud）+ 专用临时缓存目录，真实 HTTP 驱动 **18/18 场景通过**（S01–S18：黄金路径创建逐项断言/提示词硬规则全文核对/投影三态/成员部分更新与字段保留/noWrite/409 零重试/非法输入零云写/404 映射/响应丢失只读核对/归档成员容错/PAT 隔离/重命名保护/operationId 幂等重放）。
- 上轮 PR #72 的两项设计偏差 **F1**（提示词禁言/禁止总结硬规则缺失）、**F2**（写请求 404 未映射 `GROUP_MEMBER_INVALID`）在本 PR 均已修复并回归通过（S02/S10/S11）。
- 本 PR 无产品 UI 改动（无 `web/src` 与 `mobile/src/screens|components` 变更），无需截图；桌面真实窗口/真机不在本片范围。
- 证据目录（QA 操作机本地，不入库）：`/home/xjq/.qoderwake-cn/data/public-projects/proj_c1d6c2a9/qa-outputs/qoder-bot/20261213-230607-pr73/`（harness 可重跑、逐场景结果、全部 HTTP 请求/响应原文、上游请求含头/体、提示词全文、CI 记录、追溯矩阵）。

**人工结论（2026-12-13）**：设计阶段人工批准（[Issue 评论「批准」](https://github.com/xjq/qoder-bot/issues/59#issuecomment-7673359598)，13:42:06Z）；[架构重新设计评论](https://github.com/xjq/qoder-bot/issues/59#issuecomment-7673664220)（14:01:29Z，显式取代原设计，吸收 C001 取证与 auto 模型 + 强制 `send_to_agent`/禁言规则裁定）为实施依据；仓库所有者于 16:10:14Z 合并 PR #73（即合入批准），Issue #59 由 `Closes #59` 自动关闭，原生状态 Done（已读回确认）。

## 未验证面与剩余范围

- **真实云未实跑**：C022 的 Multiagent 创建/成员更新/委派与固定提示词在真实 auto 模型下的实际委派/禁言效果未执行（需另行授权；上游能力以 [C001 取证](2026-12-13-qca-multiagent-group-capability.md) 为依据，合成上游通过不代表真实云验收）。
- 群聊对话流（C023/#60）已于 2026-12-13 随 PR #74 合入（见 [C023 归档](2026-12-13-C023-group-chat-stream-core.md)）；Web 群聊 UI（C161/#61/PR #77）与 Android 群聊 UI（C164/#64/PR #75）已于 2026-12-14 交付合入（见 [C161 归档](2026-12-14-C161-group-chat-web.md)、[C164 归档](2026-12-14-C164-group-chat-android.md)）；Windows 桌面已由 C162 交付并通过真实窗口验收（#62/PR #79，见 [C162 归档](2026-12-15-C162-group-chat-windows.md)），macOS 核验切片已合入（#63/PR #82，真机验收未执行，见 [C163 切片交付记录](2026-12-15-C163-group-chat-macos-slice.md)）；iOS 适配切片 C165 已合入（#65/PR #81，见 [C165 切片交付记录](2026-12-15-C165-group-chat-ios-slice.md)），iOS 原生验收未执行。
- stale 缓存页、旧缓存行兼容、迟到回调时序、互斥不阻断聊天等依赖 CI 单测证据（最终 head 全绿），QA 未重复执行。
- F2 类窄竞态窗口（校验-写入间隙成员被归档/删除）已由 stub 注入 404 稳定复现并验证映射。
- **重复 PR #72 残留（待人工处置）**：[PR #72](https://github.com/xjq/qoder-bot/pull/72)（分支 `core/c022-group-chat-bot-core`，head `8476ab6`，按原设计实现并在原分支修复 F1/F2）在 #73 合入后仍为 OPEN。测试报告已建议人工择一处置；本归档阶段仅改文档，不代为关闭，留待人工决定（建议关闭以免误合入旧实现）。
- 本归档不等于产品发布；公网部署与发布需另行授权。

## 关联

- [Issue #59](https://github.com/xjq/qoder-bot/issues/59) · [PR #73](https://github.com/xjq/qoder-bot/pull/73) · [架构重新设计评论](https://github.com/xjq/qoder-bot/issues/59#issuecomment-7673664220) · [接口契约 v16](../api-contract.md)
- 上游：[C001 QCA Multiagent 委派与群聊事件流能力取证](2026-12-13-qca-multiagent-group-capability.md)（#58/PR #69，真实云证据与五个决策点）。
- 下游：[C023 群聊多成员对话流核心](2026-12-13-C023-group-chat-stream-core.md)（#60/PR #74，已交付合入）依赖本片 kind/members 投影与名录；群聊 UI [C161 Web](2026-12-14-C161-group-chat-web.md)、[C164 Android](2026-12-14-C164-group-chat-android.md)（已交付合入）与 [C162 Windows](2026-12-15-C162-group-chat-windows.md)（#62/PR #79，已交付合入并通过真实窗口验收）、[C163](../plans/core/2026-12-13-C163-group-chat-macos.md)（#63，核验切片已合入，仅待 macOS 真机验收）与 [C165](../plans/core/2026-12-13-C165-group-chat-ios.md)（#65，适配切片已合入，仅待 iOS 原生验收）依赖本片与 C023。
- 正交规则：[Bot 分组](2026-11-29-bot-groups.md)（侧栏分组）与[固定提示词](2026-11-29-system-prompt.md)（单聊政策不变）。