# 2026-12-13 对话创建 Skill 并绑定当前 Bot 共享核心（C021 归档）

原规划编号：C021（core）。追溯说明：C021 plan 文件未及入库即经评审发布为 Issue（架构设计评论 §3 已记录该缺口），[Issue #57](https://github.com/xjq/qoder-bot/issues/57) 正文即完整候选规划（单一目标、范围与不做、现状交叉核验、前置依赖、独立验证与完成判定），本记录为唯一归档交付文档，`docs/plans/core/` 无对应 plan 需移除。
Issue：[#57](https://github.com/xjq/qoder-bot/issues/57)（原生状态 Done）；PR：[#68](https://github.com/xjq/qoder-bot/pull/68)（`Closes #57`，分支 `core/c021-create-skill-core`）。
合并状态：以 merge commit `4f0546d77cd512f6767748cea144b56e46f46535` 合入 master（2026-12-13T12:35:17Z），PR head `41e516c59a3ae4df5fd3335fa44baa6ac9d49f1b`，设计基线 `9e0a5ae`。未发布产品版本，未部署公网。
完成判定：满足原 plan 口径（共享核心闭环 + 契约/三端 fixture 回归通过即完成；不以真实云实测、五端 UI、Skill CRUD、显式调用或存量迁移为完成条件），按整片完结归档。

## 实际交付范围

共享纯核心一次实现「Bot 在对话中通过 Custom Tool `create_skill` 创建一项 QCA Managed Skill 并绑定到当前 Bot 的 Agent」最小闭环，各端只做传输适配，无第二套业务逻辑：

- **Custom Tool 声明（仅新建 Bot）**：`buildAgentBody.tools` 增补冻结 `SKILL_TOOL`（`create_skill`，`additionalProperties:false`，`name`/`description`/`content` 三字段必填，限额 64/1024/20000 字符；name 仅小写字母/数字/连字符/下划线且以字母或数字开头，description 单行禁控制字符，content 非空禁 NUL）。存量 Bot 不迁移 tools；未声明该工具的 Agent 同名调用仍走 cursor。
- **两步云写**：SSE 拦截 `agent.custom_tool_use` 匹配工具名 → 校验（非法输入零云写）→ 一次 `POST /skills`（裸文件树 multipart，单一 `files` part filename=`<name>/SKILL.md`，顶级目录与 frontmatter `name` 严格一致，description 经 JSON.stringify 防 YAML 注入，metadata 携带 `qoderbot_skill_op`，零新依赖，不发送 Idempotency-Key，120s 超时）→ 经 `bindBotSkill` 读取最新 Agent `version` 与既有 `skills`，追加 `{type:'custom',skill_id}`（不钉版，跟随 latest），仅提交 `{skills,version}` 部分字段。
- **四态结果**：`created`（两步确认）/ `created_unbound`（Skill 已建携带 skillId 但绑定明确失败，不静默吞错、不重复创建、不自动重试绑定）/ `failed`（明确拒绝或非法输入，skill:null）/ `unknown`（任一步未知且只读回读无法唯一确认）。回传 `user.custom_tool_result` 四类文案（明示「绑定对之后新建的会话生效，当前会话不会自动变更」），输出 `skill.result` 帧；回执发送失败降级 unknown（`SEND_OUTCOME_UNKNOWN`）。
- **本地防重与只读核对**：在途防重键 `[cache.id, revision, botId, operationId]`，同 eventId 仅执行一次；创建响应丢失按 metadata 只读回读一次（完整分页唯一匹配），绝不重放创建；`checkSkillCreate` 按 metadata（可带 name）+ Agent `skills` 绑定核对，三态 `confirmed/created_unbound/unknown`，零云写。
- **身份隔离**：`assertCurrent` 每步校验；在途 `CONFIG_CHANGED`/`PAT_INVALID`/`PAT_REQUIRED`/`BOT_ARCHIVED` 直接上抛终止流，迟到回执不生效、不跨 PAT/Bot 绑定。Skill 不入 Bot 投影、不新增缓存表。
- **传输适配**：BFF 契约 v13→v14（`skill.result` 帧、`Skill`/`SkillCheck` 对象、只读核对路由 `POST /api/bots/:botId/skills/check-create`、错误码 `SKILL_CREATE_OUTCOME_UNKNOWN`(502)；无独立 HTTP 创建入口，v13 全部语义保留）；桌面受限 IPC/preload 白名单 += `checkSkillCreate` 与 `skill.result` 全字段校验、打包白名单 += skill-service；移动类型 += `Skill`/`SkillCheck`/`StreamFrame.skill` 与独立 fixture；Web 仅契约 fixture 容忍新帧（按 cursor 降级），不做 UI 卡片。

## 行为与边界（实现与 UI 不得伪称）

- QCA 未承诺 `POST /skills` 幂等：**无云端创建幂等或 exactly-once**；操作 ID 与 Custom Tool 事件 ID 仅做本地在途防重与 metadata 关联。
- 两步云写非原子：半成功如实暴露 `created_unbound` 与已建 skillId，禁止静默吞错或重复创建同名 Skill。
- **Session 生效边界**（官方文档定案）：只更新源 Agent 的 Skill bindings 不重写已有 Session 快照；新 Skill 对之后新建的会话生效，当前会话不自动变更。本片不调用更新 Session、不重建或打断当前 Session；「刷新当前会话」另立后续候选。
- 绑定与重命名/分组共用 `metadataMutation` 互斥与 OCC `version`，不覆盖 name/system/description/tools 或既有绑定；已绑定幂等无写；不阻断 Session 创建、发送或 SSE。
- `createSkill` 的 413 为明确拒绝（其余操作 413 语义不变）；不回传原始工具参数与云错误正文。
- 不做 Skill 列表/编辑/版本追加/解绑/删除/导入导出/市场分享，不做多文件 zip 打包，不做显式调用选择器（C006/C131–C135）与五端管理 UI，不迁移存量 Bot，不改固定系统提示词政策，不切换 Forward identity。
- 上游依据为国际站官方文档（公开核对，未执行真实云探针）；CN 站（api.qoder.com.cn）multipart 形态与约束更严，若未来切换上游需重新核对（记录为风险）。

## 实现定位

- `server/skill-service.mjs`：核心模块（:62 `createSkillService`；:51 metadata 关联；:87 `createFromToolCall` 两步云写与四态；:126 `checkSkillCreate` 只读核对；:149 导出面）。
- `server/bot-format.mjs:29-33`：`SKILL_TOOL_NAME='create_skill'` 与冻结声明；:156 `buildAgentBody.tools`（仅新建 Bot）。
- `server/bot-service.mjs:259`：`bindBotSkill`（metadataMutation 互斥 + OCC + 部分字段提交 + 已绑定幂等 + 未知只读回读）。
- `server/qca-client.mjs`：:13 `createSkill` 未知码映射；:40 createSkill 413→INVALID_INPUT；:178-181 `createSkill/listSkills/getSkill/updateAgentSkills`。
- `server/errors.mjs:29`：`SKILL_CREATE_OUTCOME_UNKNOWN`(502)。
- `server/stream.mjs`：:330-355 `answerSkillTool` 与 `skill.result` 帧；:366 注册工具表匹配（routine + skill），未注册仍走 cursor。
- `server/runtime.mjs`：:46 注入 skillService；:225/:237 `checkSkillCreate` 操作与字段白名单 `['botId','operationId','name']`；:290 shutdown。
- `server/routes/skills.mjs:7`：BFF check-create 路由（无创建入口）；`server/app.mjs:58/:77` 装配。
- `docs/api-contract.md`：契约 v14（:11 版本说明、:73 check-create 路由、:90 Skill 语义段、:104 `skill.result` 帧）。
- `desktop/src/ipc.mjs`：:17 方法/字段白名单；:59 operationId 按 text 校验；:113/:154 `skill.result` 帧全字段校验。`desktop/src/preload.cjs:9` 暴露方法；`desktop/scripts/prepare-runtime.mjs` 打包 += skill-service。
- `mobile/src/business/types.ts:63-64/:76`：Skill/SkillCheck/StreamFrame.skill 类型。
- 测试：`server/test/skills.test.mjs`（15 用例）；`desktop/test/ipc.test.mjs`（白名单与帧校验新用例）；`mobile/src/test/skills.test.ts`（独立 fixture 5 例）；`web/src/test/sse.test.js`（新帧容忍）；`server/test/core-boundary.test.mjs` 纯模块清单含 skill-service。

## 测试与验收记录

**开发自测（2026-12-13，PR #68 声明，合成上游）**：server 523/523（含新增 skills 15 例：黄金路径 multipart/绑定保留既有字段、半成功 409→created_unbound、绑定 5xx→unknown 携带 skillId、非法输入 13 组零云写、400/403/429/413 明确拒绝、丢失回执 metadata 回读续绑定、不唯一/同名旧 Skill 不误认、同 eventId 在途防重、在途 CONFIG_CHANGED 中止、归档 Bot 零写、已绑定幂等无写、check-create 三态零云写、未注册工具 cursor）；web 490/490 + build；desktop 220/220 + build；mobile 318/318 + typecheck。

**QA 独立验证（2026-12-13，Linux x64，Node v26.3.0，QA worktree detached @ `41e516c`）**：结论 **通过（本片验收范围内全部通过）**，报告见 [Issue #57 测试报告评论](https://github.com/xjq/qoder-bot/issues/57#issuecomment-7671119666)（同发 PR #68）。

- CI gate 引用（不重复跑四端单测）：[CI 运行 49101448551](https://github.com/xjq/qoder-bot/actions/runs/49101448551) headSha `41e516c` 与 PR head 一致，全部 pass。
- 设计/契约逐项核对（§5.1–§7）：全部一致，代码级证据见报告 §2。
- 独立行为验收（真实 BFF loopback HTTP/SSE + 合成 QCA 上游）：**10/10 PASS**（S1 黄金路径两步云写与字段保留、S2 绑定 409 半成功、S3 路径穿越非法 name 零云写、S4 上游 403 脱敏、S5 创建回执丢失回读续绑定零重放、S6 未知零重放零绑定、S7 check-create 真实 HTTP 三态零云写、S8 未注册工具 cursor、S9 同 eventId 防重、S10 新建 Bot 声明工具且存量不迁移）。首轮 S9 失败为 QA 脚本自身帧序预期缺陷，修正后复跑通过，非产品缺陷。
- 证据目录（QA 操作机本地，不入库）：`/home/xjq/.qoderwake-cn/data/public-projects/proj_c1d6c2a9/qa-outputs/qoder-bot/20261213-190411/`（QA 脚本、执行日志、结果 JSON、报告与验收矩阵）。
- 无 UI 改动，无截图；在途切换 PAT/归档 Bot 的 SSE 级隔离由 CI server 用例覆盖。

**人工结论（2026-12-13）**：人工批准合入，PR #68 以 merge commit `4f0546d` 合入 master，Issue #57 由 `Closes #57` 自动关闭，原生状态 Done（已读回确认）。

## 未验证面与剩余范围

- **真实 QCA 云端**：Skill 创建/绑定、裸文件树 multipart 被真实上游接受、当前 Session 生效边界实测与费用均未验证（设计明确合成上游口径，真实云探针另需授权）。
- CN 站上游 multipart 差异：记录为风险，未验证。
- 五端 UI 卡片、Skill 管理 CRUD、显式调用（C006/C131–C135）、存量 Bot tools 迁移、真实云取证：另立候选，不在本片。
- 本片无 UI 改动，无目标端真机验收项；传输适配由 CI 四端 fixture 回归覆盖。
- 本归档不等于产品发布；公网部署与发布需另行授权。

## 关联

- [Issue #57](https://github.com/xjq/qoder-bot/issues/57) · [PR #68](https://github.com/xjq/qoder-bot/pull/68) · [架构设计评论](https://github.com/xjq/qoder-bot/issues/57#issuecomment-7670365141) · [接口契约 v14](../api-contract.md)
- 同范式先例：[C018 定时任务共享核心](2026-12-05-routine-lifecycle-core.md)（Custom Tool 拦截 → 云写 → 回执 + 结果帧）。
- 下游候选：C006（Skill 来源取证）、C131–C135（显式调用五端）；五端创建结果卡片与管理 UI 按需另立。