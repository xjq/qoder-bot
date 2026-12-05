# 变更日志

按提交记录项目变更，新记录置顶。每条记录包含日期、提交主题、主要变更和验证情况；历史回填附已知提交哈希，新提交在生成哈希前以日期和主题标识，不要求记录自身哈希。

“未提交”仅表示工作区变更，不代表已提交或已发布。验证仅记录实际执行结果，未运行或未验证的项目明确注明。提交维护规则见 [开发指引](./AGENTS.md#rules)。

## 未提交

### 2026-12-05 — C018 Managed Deployment 定时任务共享核心（Refs #7）

- 新增纯核心 `server/routine-service.mjs`：Managed Custom Tool `create_deployment` 结构化创建、当前 Bot 未归档任务列表/详情投影、内容/cron/时区修改、暂停/恢复、归档删除、本地在途防重与未知结果只读核对；所有写操作读回云端确认，不自动重放。
- `server/qca-client.mjs` 增加 deployment 列表/详情/创建/更新/暂停/恢复/归档与 `user.custom_tool_result` 回传，404 映射 `ROUTINE_NOT_FOUND`，写操作 5xx/409 归入既有 unknown 码。
- 新建 Bot 的 Agent tools 增加 `create_deployment` Custom Tool；`stream.mjs` 识别完整 `agent.custom_tool_use` 并执行创建、回传工具结果、发出 `routine.result` 帧。存量 Bot 不迁移工具。
- `runtime.mjs` 增加 `listRoutines`/`getRoutine`/`updateRoutine`/`pauseRoutine`/`resumeRoutine`/`archiveRoutine`/`checkRoutine`/`checkRoutineCreate` 白名单；BFF 新增 `/api/bots/:botId/routines*` 路由；契约升级 v11。
- 缓存页支持 Routine 投影；确认写后禁止 stale 页复活旧字段，归档后本地抑制该 ID。
- 桌面 IPC/preload 增加同名受限方法并校验 `routine.result`；移动 `types.ts` 增加 Routine 投影与帧类型；各端补独立 fixture。
- 验证：`npm --prefix server test` 463 通过；Web `test -- --run` 421 通过且 build 通过；桌面 120 通过且 build 通过；移动 132 通过且 `typecheck` 通过；其中新增 12 个 server routine 用例覆盖黄金路径、本地防重、修改/开关不补跑、归档判定、明确失败、未知回执核对、Bot 归属与 stale 缓存抑制。
- 未验证：真实云创建/执行/归档与费用未在本项授权内；Hermes/JSC `Intl` 时区校验未上真机；五端 UI 与原生验收由 C141–C145/U141–U145 承担；存量 Bot 增补工具不在本项范围。
- 实现与文档明确：无云端创建幂等/exactly-once、无 Deployment 乐观锁、归档非物理删除。

## 已提交

### 2026-12-05 — 规划章节新增需求核对与功能拆解规则

- 经用户明确要求，AGENTS.md「规划」章节新增第 1 条「需求核对与功能拆解」：每次新功能需求先读正式文档（features、唯一接口契约、各端开发说明）与对应代码，确认与已有功能的关系——已完成、部分完成或矛盾，并记录可复核证据；再根据现有功能规划拆解功能点，每个功能点尽量小但必须实现后可独立验证；相互依赖、无法单独验证的功能点考虑合并为一个功能开发便于验证；功能明确后进入候选规划并按人工评审流程发布 Issue。原四条顺延为 2–5，文字未改。
- 验证：全仓检索确认无按旧编号引用规划规则之处，测试阶段对「测试与归档」按名称引用不受影响。本次仅文档变更，未运行应用测试。
- 本次用户明确要求直接提交并推送 origin/master。

### 2026-12-05 — QoderWake 工作流增加手动触发，取最新合入 master 的 PR

- 经用户明确要求，`.github/workflows/qoderwake-invoke.yml` 增加 `workflow_dispatch`（无输入参数）；job 条件改为 `github.event_name == 'workflow_dispatch' || (merged == true && base.ref == 'master')`，原 PR 合并触发行为不变。
- 权限增加 `pull-requests: read`；拆为两步：Resolve PR context 写出 context 与 payload 两个临时 JSON，Invoke automation 改用 `curl --data @payload`。仍不 checkout。
- 手动触发路径：`gh pr list --state merged --base master --limit 50 --json …`（`GH_TOKEN` 用 GITHUB_TOKEN、`GH_REPO` 用 github.repository），再用 `jq 'sort_by(.mergedAt) | last'` 显式取合并时间最新的一条，不依赖 gh 返回顺序；映射为与真实合并完全一致的 11 字段 payload，`event` 仍为 `pull_request.merged`。无已合并 PR 时 `::error::` 退出 1。
- 两条路径共用同一 payload 组装出口（`jq '{event: …} + .'`），避免 schema 分叉；`github.event_name` 也经 env 传入，两个 run 块内保持零 `${{ }}` 插值。
- 验证：`npx js-yaml` 解析通过，on/permissions/if/两步结构核对无误；两个 run 块 `bash -n` 通过、`${{ }}` 插值均为 0；用本地 jq 子集/gh/curl stub（不发真实网络请求）跑六场景全部符合预期——PR 路径恶意标题配 200 退出 0、无注入产物、token 未进日志；dispatch 乱序三条 PR 正确选中 mergedAt 最新的 #9 且 11 字段逐字段一致、标题逐字保留；dispatch 空列表退出 1 报 No merged PR；缺 secret 退出 1；HTTP 500 退出 1。curl 方法/鉴权头/Content-Type/URL/`--data @` 文件与 gh 的 `--state merged --base master` 参数均核对通过。
- 未验证：本机无真实 jq，payload 由 jq 子集 stub 生成（已自检 length、`-n --arg` 转义、`sort_by|last`、对象合并四种形态），真实 jq 输出未实跑；gh 与 curl 均为 stub，未发真实 GitHub/automation 请求；未执行任何真实 `workflow_dispatch`，因该操作会真实调用 automation 并可能产生费用或下游动作，需用户明确授权；端到端触发与接口是否接受该鉴权仍未验证。
- 已知边界不变：fork PR 的 `pull_request` 事件不传 secrets；URL 中 `atk_` 标识随公开仓库可见。手动触发在任何分支上 dispatch 都取 master 的最新已合并 PR。
- 本次用户明确要求按 CI 配置维护直接提交并推送 origin/master。

### 2026-12-05 — 新增 master PR 合并触发 QoderWake automation 的 GitHub Action

- 经用户明确要求，新增 `.github/workflows/qoderwake-invoke.yml`：`on: pull_request: types: [closed]`，job 条件 `merged == true && base.ref == 'master'`，仅 PR 真正合入 master 时触发；关闭未合并或合入其它分支的 PR 不触发。
- 单步 `POST https://api.qoder.com.cn/v1/qoderwake/automation/invoke/atk_SOHWLGFI7X5N6AEDC2FEYQIP6CDAUAW5`，鉴权 `Authorization: Bearer`，凭证取新增 secret `QODERWAKE_API`（用户指定命名，不复用 Android 签名 keystore secret `ANDROID_TEST_KEYSTORE_BASE64`）。`ubuntu-latest`、`timeout-minutes: 5`、`permissions: contents: read`，不 checkout，上下文全部取自事件 payload。
- 请求体带仓库上下文 11 个字段：event、repository、base_branch、head_branch、pr_number、pr_title、pr_url、merge_commit_sha、head_sha、merged_by、merged_at。
- 安全：事件字段一律经 env 传入并由 `jq -n --arg` 构造 JSON，run 块内零 `${{ }}` 插值，避免 PR 标题/分支名造成脚本注入与 JSON 撕裂；secret 只走 env，不开 `set -x`，响应体落临时文件后打印。
- 失败语义：secret 缺失即 `::error::` 退出；`curl --retry 3 --retry-delay 5`（不加 `--retry-all-errors`，401/403 属配置错误不重试），非 2xx 打印响应体并 `::error::` 退出使该 workflow 变红；PR 此时已合并，不阻塞合并。
- 验证：`npx js-yaml` 解析工作流 YAML 通过；提取 run 脚本 `bash -n` 通过；用本地 jq/curl stub（不发真实网络请求）跑三种场景——缺失 secret 退出 1、恶意标题 `$(touch …)"; echo INJECTED` 配 HTTP 200 退出 0 且无注入产物且 stdout 未泄露 token、HTTP 500 退出 1；核对 payload 为合法 JSON、恶意标题原样保留、pr_number 为数字，curl 方法/鉴权头/Content-Type/URL/重试参数均符合预期。推送后 `gh api repos/xjq/qoder-bot/actions/workflows` 确认 GitHub 已识别 `QoderWake Automation` 为 `active`；`gh secret list` 确认 `QODERWAKE_API` 已存在（值不可读，未核对内容是否为有效凭证）。
- 未验证：本机无 jq，payload 由 stub 依 filter 键值映射生成，字面量 `event` 字段未被 stub 模拟，真实 jq 输出未实跑；接口真实响应、鉴权是否被接受、端到端触发均未验证，需一次真实合入 master 的 PR 才能确认。
- 已知边界：`pull_request` 事件对来自 fork 的 PR 不传递 secrets，此类 PR 合并会因 secret 缺失报错；URL 中的 `atk_` 标识随公开仓库可见，接口仍由 Bearer 鉴权把关。
- 本次用户明确要求按 CI 配置维护直接提交并推送 origin/master，未走 worktree/Issue/PR 四阶段。

### 2026-12-05 — 校准核心候选规划与 QCA 定时任务能力边界

- 删除无 QCA 桌面能力依据的 C010/C011 云电脑视图与接管候选；完成核心功能候选评审并同步修订相关规划。
- 对 C007/A007 直接完成真实 QCA Managed 取证后移除候选文件，将 Custom Tool 对话创建、cron 生命周期、暂停/恢复不补跑、真实定时 Run、执行记录和归档删除证据归档到 `docs/features/2026-12-05-managed-deployment-capability.md`。
- 新增 C018 Managed Deployment 定时任务共享核心规划并发布为 Issue #7（`core` 标签）；明确客户端操作 ID 仅做本地在途防重、QCA 无云端创建幂等和 Deployment 乐观锁，删除采用不可逆归档且保留历史 Run。
- 同步 C141–C145 对话创建、U141–U145 Bot 详情管理、A141–A145 执行记录及 C008 边界，执行状态由 Run、Session 状态和 Session 事件组合推导；更新 AGENTS.md 功能索引与 docs/qca-ref.md 公开依据。
- 验证：真实云探针使用 efficient 模型和专用资源，对话 Session 报告 0.08 credits，定时 Session usage 为空；一次 scheduled Run 输出更新后的标记，归档后仅一条历史 Run 且未来触发清空，新建测试资源均已归档。
- 文档验证：本次相关 147 份 Markdown、1272 个本地链接检查通过，无 C007/A007/C010/C011 失效引用；`git diff --check` 通过，所有变更均为文档。未运行应用测试、浏览器或原生平台验收。

### 2026-12-05 — 按规划/设计/实施/测试四阶段重写研发流程规则，并入库未来功能候选规划

- 经用户明确要求，AGENTS.md 的 rules 改为按规划、设计、实施、测试四阶段组织；原「未来功能规划与流转」内容并入规划阶段，设计、实施、测试三阶段按用户后续逐条补充写入（现为规划 4 步、设计 6 步、实施 9 步、测试 9 步）。
- 规划：新增 `docs/plans/`，按 core（54）、auxiliary（44）、ui（31）、deployment（18）共 147 份候选功能文档，每份一个可独立验证的最小功能点，记录目标端、现状交叉核验证据、前置依赖与冲突、独立验证和完成判定，全部标注「候选，未批准开发」。
- 设计：读取开放 Issue → 对照正式文档、源码与测试判断是否已实现 → 已实现则置 GitHub 原生 `Duplicate` 状态并关联被重复 Issue → 未实现则在 Issue 评论写设计方案 → 原生状态设为 `Todo`。
- 实施：拉取原生状态为 `Todo` 的 Issue → 设为 `In progress` → 在独立 worktree 的专属分支按设计实现 → 自测 → 更新本日志后提交推送 → 建 PR 并用 `Refs #编号` 关联 → Issue 设为 `In review`；合入 `master` 需用户明确批准。
- 测试：拉取 `In review` 的 Issue 与关联 PR → 按设计在真实环境逐端验收 → 测试报告发到 Issue 评论（前端截图只留本地，不入库）→ 保留人工核验环境 → 人工确认后合并 `master` 并把 Issue 设为 `Done`；不通过则关闭 PR、把意见原文评论到 PR、Issue 退回 `Backlog`。
- 参考依据：AGENTS.md 的参考依据移入新增的 `docs/qca-ref.md`，原处保留引用。
- GitHub 侧：新增 `core`、`auxiliary`、`ui`、`deployment` 四个分类标签（发布 Issue 时使用）；此前创建的 `todo` 标签已删除，状态统一改用 GitHub 原生状态。
- 验证：脚本校验 147 份候选文档的编号唯一性、固定小节、候选状态与基线、正式文档及源码证据链接共 1171 处（其中行号引用 903、标题锚点 106），AGENTS.md 本地链接 41 处，均无错误；`docs/qca-ref.md` 与原参考依据正文逐字一致（17 个外部链接）；GitHub 原生状态列表、`setIssueStatus`、`planningStatuses` 及 PR/Issue 命令能力经只读核实。
- 未验证：纯文档与规则改动，未运行任何模块测试；未创建或处理任何 Issue/PR，未执行状态流转、合并或发布；四阶段命令仅核实了帮助与接口能力，未端到端实跑；截图上传经查证无官方接口，故不入库。
- 本次用户明确要求提交并推送 origin/master。

### 2026-12-05 — 根 .gitignore 忽略 .qoder/ 本地生成内容

- 经用户明确要求，在根 .gitignore 增加 `.qoder/` 忽略规则（归入新增的「Qoder 本地生成的知识与 Wiki 内容」注释段），不再把 Qoder 生成的 repowiki 知识与 Wiki 内容纳入版本控制。
- 范围：仅 `.qoder/`（此前未跟踪的 249 个文件、约 3.5M）；未跟踪的 `docs/plans/` 保持未跟踪，不在本次提交内。
- 验证：`git check-ignore -v` 确认 `.qoder/repowiki/zh/meta/repowiki-metadata.json` 命中 `.gitignore:5`；`git status` 显示 `.qoder/` 已从未跟踪列表消失，仅剩本次 `.gitignore` 与 `CHANGELOG.md` 改动。
- 未验证：纯忽略规则改动，未运行任何模块测试。
- 本次用户明确要求单独提交并推送 origin/master。

### 2026-12-05 — 文件上传实施计划归档到 docs/features 并标注完成

- 经用户明确要求，把 docs/plans/2026-11-29-file-upload-implementation-plan.md 移到 docs/features/，docs/plans/ 目录随之删除；AGENTS.md 的功能文档规则与目录结构同步为「已完成功能的实施计划归档在 docs/features/ 并在开头标注实施状态」。
- 实施计划开头标注「已实施完毕（2026-11-30 验收）」，并说明两处易误读点：文中 62 个 `- [ ]` 复选框未随执行逐条回写不代表任务未完成；Task 6 的 `projectMessage` 实际位于 server/cache-shape.mjs（Node 与移动共用的纯投影），不再是计划所写的 cache-store.mjs。docs/features/2026-11-29-file-upload.md 的互引改为同目录并标注完成状态。
- 完成状态核对依据：计划要求的 4 个新建文件（scripts/probe-file-upload.mjs、server/multipart.mjs、server/attachments.mjs、web/src/attachments.js）、11 个任务的改动点与 server/test/message-images.test.mjs 等测试文件均在仓库中；需求文档已有「实测结论（2026-11-29，真实 PAT）」与「验收记录（2026-11-30）」。
- 验证：脚本校验 809 处本地链接与锚点，除 5 处指向已清理 desktop/build 历史产物的既有链接外全部有效；仓库内无 docs/plans 残留引用。
- 未验证：纯文档改动，未运行任何模块测试；完成状态依据仓库源码与需求文档验收记录核对，未逐条重跑历史验证。
- 本次用户明确要求提交并推送 origin/master。

### 2026-12-05 — 按共用层与各端重组开发文档，docs/plans 更名 docs/features

- 经用户明确要求拆分原 docs/backend.md 与 docs/frontend.md：新增 docs/core.md（跨端共享业务核心）、docs/server.md（服务器版 BFF）、docs/web.md、docs/desktop.md、docs/mobile.md，并删除原两份文档。docs/api-contract.md 保持单文件不动，补一句适用边界说明（只覆盖服务器版 BFF，桌面 IPC 与移动 App 内业务层不走该契约）。
- 经用户明确要求把 docs/plans 更名为 docs/features，docs/plans 只保留真正的实施计划 docs/plans/2026-11-29-file-upload-implementation-plan.md；AGENTS.md 的功能文档规则、目录结构与功能点索引同步。
- 引用同步：AGENTS.md、docs/api-contract.md、5 份新文档与 25 份功能文档的路径与章节号全部重映射（例：原「后端开发 §8」改为 server.md §4；原「前端开发 §8–10」按端拆分到 web.md、desktop.md、mobile.md）。
- 验证：脚本校验 808 处本地链接与锚点，除 5 处指向已清理 desktop/build 历史产物的既有链接外全部有效；仓库内除本日志历史记录外无 backend.md/frontend.md 与 docs/plans 功能文档路径残留。
- 未验证：纯文档重组，未运行任何模块测试；文档内保留的历史验收结论沿用原记录，不代表本次重新验证。
- 本次用户明确要求提交，未要求推送。

### 2026-12-05 — 合并 origin/master（issue #3/#5 与桌面文件上传）

- 经用户明确要求，把 origin/master 的 10 个提交合入本地 master。唯一冲突为 CHANGELOG.md 顶部条目：本地 12-05 实施计划条目与远端 4 条 12-03 条目互不重叠，保留双方并按日期倒序排列。
- 合并内容：issue #3 Bot 列表前缀过滤恢复、issue #5 非安全上下文 UUID 回退与顶层错误边界、桌面客户端文件上传分块暂存 IPC，以及 docs/plans 新增 2026-12-03-desktop-file-upload.md、2026-12-03-nonsecure-context-uuid.md。
- 验证：仅静态核对冲突解决结果与暂存范围，未运行任何模块测试。
- 未验证：合并引入的 server/web/desktop 改动未在本机重跑测试套件；各条目自带的验证结论沿用其原提交记录，不代表本次重新验证。
- 本次用户明确要求完成合并、提交并推送 origin/master；docs/plans → docs/features 改名另开一轮。

### 2026-12-05 — 文件上传实施计划并入 docs/plans

- 经用户明确要求，把 `docs/superpowers/plans/2026-11-29-file-upload.md` 移入 `docs/plans/2026-11-29-file-upload-implementation-plan.md`（git 识别为重命名），并删除空的 `docs/superpowers/` 目录。
- 实施计划标题下补日期与需求文档互引；`docs/plans/2026-11-29-file-upload.md` 日期行补指向实施计划的链接。两份文档正文其余内容未改动，AGENTS.md 功能点索引无需调整。
- 验证：仓库内检索无 `docs/superpowers` 残留引用；`docs/` 下仅余 api-contract.md、backend.md、frontend.md 与 plans/。
- 未验证：无代码与运行时改动，未运行任何模块测试。
- 本次用户明确要求提交到 master，未要求推送。

### 2026-12-03 — 修复合并内容回退：恢复 PR #4 服务端前缀过滤（issue #3）

- 事故：PR #4 历史合并（1a6bb5b）曾回退 PR #2 服务端/桌面内容；PR #6 合并时 QA 以 API 构造合并树仅替换文档，致 GitHub 二次合并将 PR 分支旧 server 视为变更，回退 PR #4 过滤（0177a03）。
- 修复：以 pre-PR#2 基线 9f72a79 为 merge-base 对 0177a03 与 PR #4 工作提交 4881ee3 做三方合并（仅 CHANGELOG 冲突），恢复 isManagedAgent 与前缀过滤，保留 PR #2 导出/桌面分块与 PR #6 UUID 回退/错误边界。
- 验证：内容并集校验——server 相对 cbb42b8 仅 PR #4 纯差异（5 文件），web 与人工验收构建完全一致；现网部署与行为验证结果记入 QA closeout 报告。
- 流程：QA 经用户明确授权的平台 API 提交；现网随本提交更新。

### 2026-12-03 — 修复公网 HTTP 入口新建 Bot 整页白屏（issue #5）

- 根因：`crypto.randomUUID` 仅安全上下文可用，公网 HTTP 下为 undefined；CreateBotDialog 挂载期调用抛 TypeError，且无顶层错误边界，React 卸载整树致 `#root` 清空。同机制面：MoveBotDialog 创建新分组、attachments.makeAttachment。
- 实现：新增 `web/src/uuid.js` 统一 UUID 工具（优先 randomUUID，缺失时 getRandomValues 拼装 UUID v4，均不可用抛明确错误）；替换 CreateBotDialog/MoveBotDialog/attachments 三处浏览器侧调用；新增 ErrorBoundary 包裹 App，渲染异常降级为全屏提示与刷新按钮。服务端、接口契约、桌面（127.0.0.1 安全上下文）与移动端不改。
- 文档：新增 docs/plans/2026-12-03-nonsecure-context-uuid.md，bot-creation 文档与 AGENTS.md 索引同步。
- 验证：TDD 新增 9 项回归（uuid 4 + 非安全调用点/错误边界 5），修复前 3 项以 issue 同款 `TypeError: crypto.randomUUID is not a function` 失败，修复后 9/9 通过；web 全量 421/421、web build 通过。真实浏览器非安全入口（http://172.16.0.204，isSecureContext=false）：trunk 构建复现白屏，修复构建新建 Bot/创建分组/添加附件 6/6 步通过（合成 API stub，证据存操作机 qa-outputs/issue-5/）。
- flaky 判定：基线（master cbb42b8）411/412，唯一失败 mock-ui「创建返回会话…」在 trunk 单独复跑 3 次中 2 次同签名失败、修复分支亦间歇复现，判定既有 flaky（与桌面文件上传条目记录一致），与本改动无关。
- 未验证：issue 所述现网公网入口未重新部署验证；真实云创建未执行；HTTPS 部署为运维项不在本修复范围。
- 流程：独立 worktree feat/issue-5-nonsecure-uuid-20261203-144010 内实现与验证；PR 以 Fixes #5 关联，不合并 master，待用户审批。

### 2026-12-03 — Bot 列表只显示 qoderbot_ 前缀云端 Agent（issue #3）

- 按 issue #3 变更列表契约：`listBots` 与 `syncMetadata` 只展示/缓存云名以 `qoderbot_` 开头的未归档 Agent，其余隐藏且不拉取其 Session；新增 `isManagedAgent` 判定（server/bot-format.mjs），前缀过滤在归一化之后，畸形云数据仍 fail-closed 报 CLOUD_ERROR。三端共用 server 核心，Web/桌面/移动同时生效。
- 契约变更声明：废止 bot-list 文档原「列表不按前缀过滤」规则；同步更新 docs/api-contract.md GET /api/bots、docs/plans/2026-11-29-bot-list.md、docs/plans/2026-11-29-cache-sync.md。响应形状、页令牌与按 ID 精确读取不变；stale 缓存页只回放已过滤条目，变更前旧缓存页在下次成功同步前的短暂残留已在文档注明。
- 验证（Node v24.22.3）：基线 server 438/438 通过；新增 7 项回归（bot-list-filter.test.mjs 5 项 + sync-service.test.mjs 2 项）先失败（5 失败签名确认）后通过；server 全量 445/445 通过。web/desktop/mobile 套件未重跑：改动仅限 server 核心内部过滤，接口形状不变，三端测试在 BFF/IPC/业务边界 mock，移动夹具不含原始无前缀 Agent。真实云列表验收未执行（需目标资源授权）。

### 2026-12-03 — 桌面客户端文件上传（分块暂存 IPC）

- issue #1 排查：桌面附件为有意功能缺口（Composer 守卫、desktop-transport 拒绝、IPC 白名单只收文本），非 Windows 特有；结论已评论至 issue。
- 实现：桌面 IPC 新增 stageAttachment 分块暂存通道（≤1MiB/块、严格顺序、单附件与全局 100MB 预算、≤32 暂存请求、120s 超时、abort/revision 切换/窗口销毁/close 清理）；preload 暴露 stageAttachment；desktop-transport 将 FormData 附件分块暂存并在完成后复查取消；Composer 移除桌面附件守卫；共享核心 runtime sendMessage 接受可选 images/files 字节，限额常量统一由 attachments.mjs 导出并被 multipart 引用；HTTP/SSE 契约 v10 不变，桌面图片渲染维持占位（真图渲染为后续功能）。
- 契约变更（用户批准）：翻转「桌面附件发送明确拒绝」与「桌面模式隐藏附件入口」两项测试为新行为断言。
- 验证：新测试先失败后通过；server 444/444、desktop 118/118、web 412 项中 411 通过；web build、desktop build（prepare-runtime）、test:dev 2/2 通过。web 唯一失败为 mock-ui「创建返回会话…」负载下间歇超时：master 基线（无本改动）同样复现同一测试失败（406/407），单独跑通过，判定既有 flaky，与本改动无关。
- 未验证：Windows/macOS 真机安装、GUI 与真实云验收（本机 Linux）；test:reference 35 项因缺 DS-Bot 参考目录环境阻塞（既有缺口）；test:visual 既有缺口。
- 流程：独立 worktree feat/desktop-file-upload-20261203-015710 内实现与验证；未合并 master、未推送，待用户审批。

### 2026-12-03 — 合并 Android 工作流证书指纹格式修复

- 经用户明确批准，将 fix/android-cert-grep（修复提交 80f52f0）合入 master；差异仅 android-package.yml 的指纹 grep 模式与变更日志。
- 验证沿用修复提交：YAML 与真实 apksigner 输出的新旧模式模拟（旧失败/新通过）；重跑通过后 artifact 上传与用户侧覆盖安装待验收。
- 本次用户明确批准提交、合并、推送 origin/master 并重跑工作流；修复工作树与分支保留，清理须另行授权。

### 2026-12-03 — 修复 Android 工作流证书指纹核对的 hex 格式

- 根因：第三次真实运行构建/NDK/签名全部成功，APK 证书即预期测试证书；但 apksigner --print-certs 输出无冒号连续 hex（fac61745…），校验步 grep 误用冒号分隔格式，误报证书不匹配而失败。属工作流校验字符串格式 bug，非包问题。
- 修复：android-package.yml 指纹 grep 模式改为无冒号 hex fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c。
- 验证：YAML 解析通过；本机测试包真实 apksigner 输出模拟旧模式 exit 1（复现误报）、新模式 exit 0（核对通过）。
- 未验证：修复后重跑的最终 artifact 上传与用户侧覆盖安装。
- 本次用户明确批准提交、合并 master、推送并重跑工作流。

### 2026-12-02 — 合并 Android 工作流 platform 包号修复

- 经用户明确批准，将 fix/android-platform-id（修复提交 1ffa8fa）合入 master；差异仅 android-package.yml 的 platform 包 ID 与变更日志。
- 验证沿用修复提交：YAML 与四个包 ID 官方仓库可用性核实；修复后真实 CI 全链路待重跑检验。
- 本次用户明确批准提交、合并、推送 origin/master 并重跑工作流；修复工作树与分支保留，清理须另行授权。

### 2026-12-02 — 修复 Android 工作流 platform 包号为 android-37.0

- 根因：Google 仓库新版 platform 包号带次版本后缀，仅存在 platforms;android-37.0，旧式 platforms;android-37 已下架；第二次真实运行失败于 Install SDK packages（Failed to find package 'platforms;android-37'）。本机 sdkmanager 列表与已安装目录（仅 android-37.0）双重证实，本地 Release 构建一直使用 android-37.0；其余三个包 ID（build-tools;37.0.0、ndk;27.1.12297006、cmake;3.22.1）CI 与本机均识别正常。
- 修复：android-package.yml 安装行 platform ID 改为 platforms;android-37.0，附原因注释。
- 验证：YAML 解析通过；四个包 ID 均在本机对官方仓库列表中确认可用。
- 未验证：修复后真实 CI 全链路（Gradle/NDK/签名/指纹核对）待重跑检验。
- 本次用户明确批准提交、合并 master、推送并重跑工作流。

### 2026-12-02 — 合并 Android 工作流 tools 包修复

- 经用户明确批准，将 fix/android-workflow-tools（修复提交 c0dfca7）合入 master；差异仅 android-package.yml 的 setup-android packages 配置与变更日志。
- 验证沿用修复提交：YAML 与根因双重核实；修复后真实 CI 全链路待重跑 Android Package 验证。
- 本次用户明确批准提交、合并与推送 origin/master；修复工作树与分支保留，清理须另行授权。

### 2026-12-02 — 修复 Android 工作流 setup-android 安装已下架 tools 包失败

- 根因：android-actions/setup-android@v3 默认 packages 为 tools platform-tools，legacy tools 包已被 Google 下架；首次真实运行 23 秒失败于 SDK 安装步（日志 Failed to find package 'tools'、sdkmanager exit 1），与 Gradle/签名逻辑无关。本机 sdkmanager 对同一仓库源列表核实无 tools、platform-tools 与 cmdline-tools 仍在。
- 修复：android-package.yml 给 setup-android 传 packages 空串跳过废弃默认包，许可接受保留，所需 SDK 包仍由后续 sdkmanager 步骤精确安装；附原因注释。
- 验证：YAML 解析通过、packages 输入空串确认；根因经 CI 日志与本机仓库列表双重证实。
- 未验证：修复后真实 CI 全链路（Gradle/NDK/签名/指纹核对）尚未跑过，首次运行失败过早、后续步骤未被检验；推送重跑后继续跟进。
- 本次用户明确批准提交、合并 master 并推送远端。

### 2026-12-02 — 合并桌面安装包 attachments 缺失修复

- 经用户明确批准，将 fix/desktop-package-attachments（修复提交 e36689e）合入 master；差异为打包白名单、闭包回归测试与变更日志，不改业务行为与 HTTP/SSE 契约。
- 验证沿用修复提交：桌面 112/112、test:runtime/test:package/test:startup 各 1/1、NSIS 重打包与 asar 导入复测通过；新 CI 安装包用户侧覆盖安装待重跑 Windows Package 工作流后验收。
- 本次用户明确批准提交、合并与推送 origin/master；修复工作树与分支保留，清理须另行授权。

### 2026-12-02 — 修复桌面安装包缺 attachments 模块导致启动失败

- 根因：文件上传合入后 session-service.mjs 新增对 attachments.mjs 的导入，但 prepare-runtime.mjs 的模块复制白名单未同步，安装包 app.asar 缺该文件，主进程业务层初始化 ERR_MODULE_NOT_FOUND，被 main.mjs 通用 catch 报为"检查应用文件和 8080 端口"弹窗；开发态整目录加载不受影响，故仅安装态坏。已用包内 exe 导入复现（修复前 ERR_MODULE_NOT_FOUND，修复后 ASAR IMPORT OK），并核实 8080 端口空闲、与 CI 环境无关（本机同源码打包同样复现）。
- 修复：白名单补 attachments（其仅依赖已在白名单的 errors.mjs，闭包完整）；build.test.mjs 新增"白名单覆盖共用核心相对导入闭包"回归测试（对真实 server 源码递归遍历相对导入，断言可达集合含于白名单；修复前确认失败、修复后通过），fixture 模块列表同步。
- 验证：桌面全量 112/112（含新增回归）、test:runtime 1/1、test:package 1/1、test:startup 1/1（修复后目录包真实启动到安全配置门禁）、NSIS 重打包产出新安装包、asar 内 session-service 导入通过。
- 未验证：新 CI 安装包用户侧覆盖安装与完整交互；需推送后重跑 Windows Package 工作流出新包。
- 本次用户明确批准提交、合并 master 并推送远端。

### 2026-12-02 — 合并 Android 打包工作流功能分支

- 经用户明确批准，将 feat/android-package-action（功能提交 200ebb2）合入 master；合并差异仅 `.github/workflows/android-package.yml` 与 CHANGELOG.md，不改 server/web/desktop/mobile 任何源码，无受影响模块需要重跑测试。
- 验证沿用功能提交：YAML 解析、prebuild 脚本引用、keystore 指纹与 base64 回环已核；真实 GitHub Actions 运行待推送后手动触发，CI 包手机覆盖安装未验。
- 本次用户明确批准提交、合并与推送 origin/master；功能工作树与分支保留，清理须另行授权。

### 2026-12-02 — 新增 Android 打包 GitHub Actions 工作流

- 新增 `.github/workflows/android-package.yml`：仅 workflow_dispatch 手动触发（可选 ref 输入），ubuntu-latest + Node 24 + Temurin JDK 17 + Android SDK（platforms;android-37、build-tools;37.0.0、ndk;27.1.12297006、cmake;3.22.1，与本机已验证工具链一致），60 分钟超时，permissions 仅 contents:read。
- 流程：mobile ci → expo prebuild --no-install → 从 Secret ANDROID_TEST_KEYSTORE_BASE64 解码测试 keystore（缺失即报错）→ gradlew assembleRelease 注入签名（androiddebugkey/android）→ apksigner 验证并强制核对证书指纹与本机测试 keystore 一致 → 上传 app-release.apk 为 qoderbot-android-apk artifact。不跑测试、不配镜像、不发布；keystore 不入 Git，由用户存入 GitHub Secret。
- 在 feat/android-package-action 独立工作树实施。验证：YAML 语法解析通过（11 步、仅手动触发）、prebuild:android 脚本存在、keystore 别名/密码/指纹核实（SHA-256 FA:C6:17:45 开头）、base64 编码解码回环字节一致（SHA-256 221e0a31 开头）。
- 未验证：真实 GitHub Actions 运行（ubuntu Gradle/NDK 全链路）、CI 包手机覆盖安装。
- 本次用户明确批准提交、合并 master 并推送远端。

### 2026-12-02 — 合并 Windows 打包工作流功能分支

- 经用户明确批准，将 feat/windows-package-action（功能提交 b7ecff3）合入 master；合并差异仅 `.github/workflows/windows-package.yml` 与 CHANGELOG.md，不改 server/web/desktop/mobile 任何源码，无受影响模块需要重跑测试。
- 打包验证沿用功能提交的本地 CI 等效流程（产出 QoderBot Setup 0.1.0.exe）；真实 GitHub Actions 运行待推送后手动触发，安装包实际安装未验。
- 本次用户明确批准提交、合并与推送 origin/master；功能工作树与分支保留，清理须另行授权。

### 2026-12-02 — 新增 Windows 打包 GitHub Actions 工作流

- 新增 `.github/workflows/windows-package.yml`：仅 workflow_dispatch 手动触发（可选 ref 输入，默认所选分支），windows-latest + Node 24，web/desktop 双锁文件 npm 缓存，30 分钟超时；依次 web ci、desktop ci、desktop run dist 产出未签名 NSIS 安装包，上传为 qoderbot-windows-nsis artifact，找不到 exe 即报错。不跑测试、不签名、不建 Release，permissions 仅 contents:read。
- 在 feat/windows-package-action 独立工作树实施。验证：YAML 语法解析通过、引用的 dist 脚本与两个锁文件存在；本地完整跑通 CI 等效命令序列，产出 QoderBot Setup 0.1.0.exe（约 116MB），与 artifact 通配 desktop/dist-pack/*.exe 匹配，日志确认无签名证书按设计跳过。
- 未验证：真实 GitHub Actions 运行（需推送后在 Actions 页手动触发）、安装包实际安装与 SmartScreen 提示。
- 本次用户明确批准提交、合并 master 并推送远端。

### 2026-12-02 — 合并 Android 独立客户端功能分支

- 经用户明确批准，将 feat/android-client（功能提交 b560d9d）合入 master；接入移动客户端、共享核心异步凭据适配、原生启动闪退修复与 Android 构建排障文档，保留服务器版和桌面行为。
- 合并后的 master 已复跑：server 438/438、web 407/407 与 build、desktop 111/111、mobile 130/130 与 typecheck 全部通过；暂存源码与已验证功能提交一致，变更日志单独记录此次合并。
- 修复 APK、原对照 APK、测试 debug.keystore 和启动修复构建日志已复制至主工作区忽略的 mobile/build/android/，修复包完整 SHA-256 与来源一致；后续按用户授权清理该功能工作树和分支。保留主工作区既有六个参考资产改动，不纳入本次提交；不推送或发布。
- 验收边界沿用功能提交：真机仅覆盖安装与启动崩溃核对；可见界面交互、完整云聊天、网络/后台恢复、iOS、Docker 和正式签名未验。未重新构建原生 APK，不将自动化回归或合并成功冒充完整平台验收。

### 2026-12-02 — 实现 Android 独立客户端并固化编译与启动排障经验

- 补齐 Expo 应用入口、配置/首页/聊天与 Bot 管理界面，App 内业务层复用 server 纯核心，注入 expo/fetch、expo-sqlite、expo-secure-store 与密码学能力，不依赖电脑或服务器版 BFF；不新增移动附件、推送或后台保活。
- 共享核心支持异步凭据写入/删除并串行化候选写入，操作前后检查配置代次；抽取 cache-shape 纯缓存投影，Node/移动适配共用白名单，服务器路由/SSE 和桌面打包白名单同步适配，不改变 HTTP/SSE 契约。
- 修复真机启动闪退：启动状态文本的 accessibilityRole=status 在 Android 原生 RCTText 被拒绝，改为 text + accessibilityLiveRegion=polite；新增等待、未配置与脱敏失败/重试入口回归，修复前两个断言失败、修复后通过。
- 将工具链版本核验、Gradle ZIP 官方哈希比对与镜像下载、Maven TLS 等待诊断、Ninja 1.10 长路径缺陷、禁止把 tail 的退出码当构建结果、限定本任务进程清理、APK 签名与当前 PID 崩溃检查写入移动功能文档，并由前端开发文档链接。生成工程、依赖、工具链、测试签名材料和安装包不入 Git。
- 验证：显式 Node 24.22.3；server 438/438、web 407/407 与 build、desktop 111/111、mobile 130/130 与 typecheck 通过。Release 构建成功，apksigner V2 校验通过；修复包已在 Android 16 手机 install -r 保留数据覆盖安装，冷启动/再次打开进程存活且无新原生崩溃。
- 产物：mobile/build/android/QoderBot-0.1.0-startup-fix.apk，SHA-256 35103e8c96b6832d8a2fb7f5c3afe7a9dbe261035a085c4148624badc1150535；清理工作树前复制到主工作区忽略的同一相对路径，原包、测试 keystore 与构建日志亦保留作本地对照。
- 边界：ADB 模拟输入被手机系统拒绝，通知栏遮挡期间未采应用截图，可见配置页/键盘交互仍待手动核对；完整真实云聊天、网络/后台/杀进程恢复、iOS、Docker 和正式签名/发布未验，不将安装包或启动通过当全部平台验收。已有 Web 视觉基线缺口未补。本次用户明确批准提交、合并 master 和清理 feat/android-client；不推送，不提交或覆盖主工作区已有参考资产改动。

### 2026-12-01 — 文件上传：图片随消息渲染与通用文件上传挂载

- 契约 v10：`POST /api/sessions/:id/messages` 统一 multipart/form-data（text + image ≤4 张 PNG/JPEG/WebP/GIF ≤7.5MB + file ≤5 个文本/二进制白名单 ≤20MB，总量 ≤100MB）；Message 新增 `images:[{mediaType,sizeBytes,data}]`，SSE complete 的 data 恒 null、前端按索引合并保留真图；新错误码 FILE_TOO_LARGE(413)/FILE_TYPE_UNSUPPORTED(415)/FILE_TOOLS_UNAVAILABLE(409)。
- 后端：busboy 流式解析与限额、魔数+扩展名校验、QCA uploadFile/addSessionResource（120s 独立超时）、发送锁内上传→挂载→发送编排；通用文件以「[附件] 文件名 已挂载到 路径」附注写入正文；缓存仅存图片元数据不落 base64；新建 Bot 云 tools 改全内置工具集 `[{type:'agent_toolset_20260401'}]`（用户批准），旧 Bot 快照无工具时发文件 409 拒绝、图片不受影响。
- 前端：输入卡片外附件行（按钮/拖拽/粘贴/chip 预览与移除，视觉冻结零影响）、FormData 发送、user 气泡受控 img 渲染与离线占位、失败保留草稿附件；修复 SSE complete 先于 POST 响应到达时丢图的竞态（send.accepted 守卫保留 SSE 权威对象但合并 images data，mergeHistory 同样合并）。
- 实测探针（scripts/probe-file-*.mjs，真实 PAT）：云端实际接受全部测试类型（含 PDF/Office/zip/音视频）、100MB 仍接受、挂载默认路径用文件名且同名自动去重、上传文件 downloadable:false 不可下载、base64 识图与 Read 工具读挂载文件成功；文档「文本-only/5MB」与真实行为矛盾以实测为准。
- mock 与测试栈：MSW multipart 解析改浏览器安全实现（Uint8Array/TextEncoder/btoa）；Vitest 5 fetch 包装无法序列化跨 realm jsdom FormData（已知 bug），MSW 集成改用 raw 字节 body，hook 层覆盖 FormData 构造。
- 合并 master（Windows 独立客户端重构）适配：共享核心 runtime 的 sendMessage 改传结构化输入、getHistory/sendMessage 桌面响应剥离 images data（桌面暂不支持附件发送，显示占位，避免 IPC 16MB 帧限）；桌面 IPC 帧白名单与校验加入 images；desktop-transport 纯文本 FormData 转 {text}、附件发送明确拒绝；桌面模式隐藏附件入口；attachments 纳入共享核心边界清单。桌面附件完整支持为后续功能。
- 验证：合并后 server 436/436、web 407/407（24 文件）、desktop 111/111、web build、reference 35/35；合并前真实云浏览器验收：新 Bot 识图答「红色」、文件标记读回、整页刷新恢复真图与附注、旧 Bot 409 拒绝保留草稿、.exe 客户端禁发；dev:mock 浏览器操作正常。
- 未验证：test:visual 因固定基线截图从未提交且无生成脚本无法运行（既有缺口，idle 卡片像素零变化由结构+计算样式测试+reference 佐证）；Windows 桌面 GUI 真实云聊天未验收；移动端不在范围。
- 在 feat/file-upload 工作树实施（基于 ce0a918），本次获用户批准提交并合并；不推送远端。探针与验收云资源 ID 记录于任务输出，清理须另行授权。

### 2026-12-01 — 实现 Windows 独立客户端与固定运行时，保留服务器版

- 将配置恢复、业务执行和流式归一化抽为共用纯业务入口，由服务器 HTTP/SSE 与桌面受限 IPC 分别接入；保留服务器接口、明文凭据策略、Docker 构建上下文、端口和缓存卷，不再为桌面启动独立 Node BFF。
- 桌面主进程访问 QCA、SQLite 与系统保护凭据，preload 只暴露固定方法和受控订阅；校验窗口、主 frame、来源、请求参数及 owner/revision/Session，保留沙箱、上下文隔离、禁用 Node 集成与导航/权限限制。静态服务拒绝业务 HTTP，renderer 不直连云端或读取已保存 PAT。
- 使用 safeStorage/Windows DPAPI 原子保存单例密文，凭据与业务库分离于 userData/client-v1；不迁移旧明文数据。保留退出恢复、配置切换隔离和删除失败语义，补充归档已提交后本地中止时的未知结果守卫。
- 定位原生 0x80000003/npm 退出码 3 为工作区继承 Low 强制完整性标签；Windows 开发运行时固定在 LOCALAPPDATA/QoderBot/runtime 的精确版本/架构目录，校验官方 ZIP、普通目录解压并原子发布，不修改权限、Token、完整性标签或关闭沙箱。缓存损坏拒绝，不回退源码 exe；首次准备支持中断并仅清自有临时目录。
- Web 保留既有界面，通过具名桌面入口传递业务与流；保留服务器 HTTP/SSE 分支，增加 ACK、心跳、游标、配置隔离和真实组件跨 preload/IPC 聊天回归。更新打包白名单、固定运行时测试入口及独立原生验证，保留许可，不带凭据或外部 BFF。
- 验证：Node 24.22.3；服务器 403 项、Web 386 项与 build、桌面 111 项与 build 通过；真实主进程 SQLite/DPAPI、可见目录包 GUI、直接 ASAR 包内业务各 1 项通过且未跳过。默认 npm start 无需临时运行时覆盖即可显示窗口；审查发现的未知归档与准备中断问题均已修复、回归及复审。
- 同步前后端开发、桌面功能及跨平台架构文档，记录稳定缓存路径、后续测试命令及无凭据 JSON/截图证据入口；在 feat/windows-client 工作树实施，本次获用户明确授权提交与合并。
- 边界：未安装、签名、推送或发布，未访问真实云、迁移用户数据或运行 Docker/macOS/移动真机；启动及合成测试不代表完整真实云或其它平台验收。不提交依赖、缓存、日志、凭据、截图或安装包，不清理用户分支和工作树。

### 2026-12-01 — 明确服务器版与独立客户端架构，保留前后端部署版本

- 新增服务器版与独立客户端架构文档，保留 Web、Node BFF、现有 HTTP/SSE 契约、服务器凭据策略及部署边界，不将服务器版降为开发工具。
- 确认 Windows/macOS 目标为 Electron 受信任业务层与受限 IPC，Android/iOS 目标为 App 内业务层、原生网络、本地 SQLite 与系统保护凭据；各客户端独立于电脑和服务器版。
- 记录共用业务核心、平台适配、缓存/凭据生命周期、多设备并发边界、用户数据迁移授权及各平台分别验收要求，明确当前实现与未实施目标。
- 同步 AGENTS.md、前后端开发说明、桌面/移动功能文档与接口契约适用边界；HTTP/SSE 格式和 v9 版本未变。
- 验证：文档阶段 35 个新增本地 Markdown 链接检查通过，接口正文无损校验与独立文档复核通过；提交前工作区差异空白检查通过。
- 边界：本次经用户批准直接提交 master，仅修改文档；未改业务代码、依赖、运行/部署配置或用户数据，未运行应用测试、构建、Docker、真实云、桌面 GUI 或 Android/iOS 安装验收，不推送远端。

### 2026-11-29 — 更正环境接口 403 归因：临时端口不在后端来源白名单

- 上一条记录把真实环境接口 403“请求来源不允许”误判为 PAT 权限问题；排查确认是后端自身来源校验 `FORBIDDEN_ORIGIN`：`server/security.mjs` 白名单仅允许 5173/4000/8080 页面来源，临时前端端口 5175 的 POST 携带 Origin 被拒，GET 不带 Origin 故列表/历史正常。与云端 PAT 权限无关。
- 经用户批准停止 welcome/rename 会话遗留的前后端进程（占用 4000/5173/5188/8080/4010），从 master 按标准端口重启前后端；未改动应用代码与来源白名单。
- 验证：curl 对照确认 5175 Origin 被拒、白名单内 5173 Origin 通过来源校验（停在参数校验，未触碰云端）；重启后浏览器实测环境 POST 成功、错误提示消失、11 个 Bot 正常加载、在线无同步时间显示，控制台仅原有 favicon 404。
- 边界：仅文档更正与运行环境操作，未运行应用测试；不提交凭据、缓存、依赖或构建产物，不推送远端。

### 2026-11-29 — 同步时间仅离线缓存时显示并改用相对时间

- 聊天状态栏、Bot 侧栏与会话开始页的“上次同步”仅在 `cache.stale` 离线缓存时显示，在线时完全隐藏；离线文案为“离线缓存 · 上次同步：X分钟前/X小时前/X天前”，无时间仍显示“尚未同步”。
- 新增 `relativeSyncTime` 相对时间格式化（不足 1 分钟显示“刚刚”，时钟偏差不产生负值）；`<time>` 保留 `dateTime` 精确值并增加 `title` 悬停显示原始 ISO 时间。接口契约与后端不变，仅 Web 展示层调整。
- 相对时间按渲染时刻计算，页面长期静止不自动跳字，未加定时刷新；侧栏列表仍为缓存时继续如实标注，刷新列表后消失。
- 在 feat/sync-time 工作树实施，本次获用户批准提交并合并。
- 验证：显式 Node 24.22.3，先改/新增测试确认 5 项失败再实现转绿；Web 全量 356 项测试（含 12 项相对时间边界单测与在线隐藏集成测试）及 Web build 通过。dev:mock 浏览器实测在线隐藏、cache-stale 显示“332天前”、悬停精确时间、输入禁用及恢复后隐藏均符合预期，控制台无新增错误。真实前后端启动于 4001/5175，PAT 自动恢复并同步，真实 Bot 列表与会话状态栏仅显示“云端已连接”。
- 边界：仅 Web 展示层变更，后端/桌面/移动测试未复跑；Electron GUI、Android/iOS、Docker 未验收。真实云环境接口 403“请求来源不允许”初判为 PAT 权限问题有误，实际为临时前端端口不在后端来源白名单，归因更正见下一条记录。不提交凭据、缓存、依赖或构建产物，不推送远端。

### 2026-11-29 — 增加 Bot 原位重命名，安全同步云端并保持聊天连续性

- Bot 三点菜单增加重命名，在侧栏原名字处输入并自动聚焦全选，不另开窗口；Enter 或首次失焦保存，Esc 取消，输入法组合确认不提交，拒绝空名、超长及无效字符，同名不发写请求。
- 增加名称更新与只读核对接口，按当前云版本更新名称，仅同步精确匹配旧默认正文的提示词；保留自定义正文、头像、分组、模型、工具及其它字段，不修改既有会话快照、历史、草稿或 SSE。
- 未知结果保留目标名字并只读核对，不自动重发；明确失败后即使修改草稿，失焦也只保留草稿，需 Enter 显式重试。同 Bot 名称、分组更新及归档互斥，不阻断正常聊天，隔离旧列表和旧 PAT 回调。
- 修复审查复现的迟到成功响应回滚新缓存、不完整投影或非法 metadata 值丢失头像/分组/欢迎标记，以及修改失败草稿后失焦隐式重发；补充失败复现与回归测试。
- 更新唯一 HTTP/SSE 契约至 v9、既有功能与开发文档，同步后端及 Web 独立 fixture；在 feat/bot-rename 工作树实施，本次获用户批准提交并合并。
- 验证：显式 Node 24.22.3，后端 378 项、Web 343 项测试、Web build、mock 边界 2 项测试及差异格式检查通过。mock Browser 已确认菜单、原位输入、自动聚焦全选、无嵌套按钮和无重命名弹窗；功能工作树前后端已启动于 8080/4010，页面、健康接口、代理来源校验及重命名源码加载均为 200。
- 边界：浏览器可见表面不可用，完整浏览器交互、截图与视觉验收未完成；真实云重命名及 Electron GUI、Android/iOS、Docker、安装与发布未验收。不提交凭据、缓存、依赖或构建产物，不推送远端。

### 2026-11-29 — 创建 Bot 后自动欢迎，按名称提供提问示例并隐藏引导

- 创建 Bot 后自动建立云 Session 并触发欢迎回复，成功直接进入聊天，不再要求新 Bot 点击开始；初始化失败保留已创建 Bot，提供显式恢复或只读核对，不重复创建。
- 欢迎引导明确使用不含内部资源前缀的展示名，结合名称主题生成三条可直接发送的提问示例；不改写 Agent system、不增加工具或权限，既有欢迎不重发。
- 在云 metadata 保存字符串初始化标记、初始展示名及引导摘要，响应丢失后按完整云事件核对真实 ID；HTTP 历史、分页、缓存及 SSE 隐藏自动引导，后续同文用户消息仍正常显示。
- 修复未确认引导 ID 的历史/SSE 时序窗口、明确拒绝后恢复死锁、在途状态回退及核对成功后订阅未重建；保留配置切换、归档、取消和同会话聊天隔离。
- 更新唯一 HTTP/SSE 契约至 v8、相关功能和开发文档，同步后端及 Web 独立 fixture；在 feat/bot-welcome 工作树开发，用户已批准提交并合并。
- 验证：显式 Node 24.22.3，后端 340 项、Web 287 项测试、Web build 及 mock 边界 2 项测试通过；桌面运行层此前 9 项测试通过。独立审查与 mock Browser 创建、欢迎示例、正常消息、切换及失败恢复验收通过，差异格式检查通过；真实前后端已重启，页面、健康接口、代理及依赖加载均为 200。
- 边界：真实云模型欢迎输出未由自动验收验证；Electron GUI、Android/iOS、Docker、安装与发布未验收。本次不提交凭据、缓存、依赖或构建产物，不推送远端。

### 2026-11-29 — 增加 Bot 分组，安全同步归属并保持聊天连续性

- 将分组与头像共同保存于 Agent description JSON，新 Bot 默认未分组；仅在 Bot 的“移至”入口创建并移入新组，不建立空组资源。
- 增加分组展开/收起、三点操作菜单及内部拖动移动；移动当前 Bot 保留 Session、消息、草稿与 SSE，运行中仍可移动但不能归档。
- 增加云版本控制的归属更新与严格只读核对，保护未知描述字段、原始分组值及旧请求代次；修复迟到消息/会话确认回退分组缓存、代理 5xx 放开重试与旧结果抢占弹窗等问题。
- 更新唯一 HTTP/SSE 契约至 v7、功能索引与开发文档，同步后端/Web 独立 fixture 和移动表现层的分组类型；未新增移动原生分组交互。
- 验证：提交前显式 Node 24.22.3，后端 328 项、Web 262 项、移动表现层 92 项测试通过；移动 typecheck、Web build 与 mock 边界 2 项测试通过；暂存差异格式检查通过。
- 边界：真实联调健康、代理及既有数据库连接恢复已核对；完整真实云分组、Browser 交互、Electron、Android/iOS 及 Docker 验收未完成。用户测试遇到的非 JSON 旧描述仍由保护逻辑拒绝更新，兼容迁移方案未纳入本次提交。

### 2026-11-29 — 整理项目文档与开发规则，统一功能需求和接口契约入口

- 将产品目标、架构概览、目录结构和功能索引整合到 AGENTS.md，硬约束集中到 rules。
- 将原前后端实施计划整理为后端、前端开发说明及唯一 HTTP/SSE 接口契约，移除旧计划与交接文档，不再保留独立 product 文档。
- 在 docs/plans 中拆分 20 份带日期的功能文档，并在开发指引中逐项引用。
- 去除开发指引与前后端文档的重复内容，保留各端实现机制、源码定位及历史验收证据；定点验证和生成命令归入对应开发文档。
- 在项目根目录新增本日志并回填两次历史提交，约定每次 commit 同步维护记录；新功能使用独立 worktree/分支，获明确批准后再合入 master。
- 验证：文档整理期间已进行链接、功能索引、命令和契约无损迁移检查；本次提交前 `git diff --cached --check` 通过。仅变更文档，未运行应用测试、Docker、真实云或原生平台验收。

### 2026-11-28 — 实现前后端应用：后端 v5 契约服务、Web/桌面/移动三端与默认模型档位校验修正

提交：`3f44322`

- 实现 QCA 客户端、PAT 凭据持久化、每 PAT SQLite 缓存及 Bot/Session/SSE 服务与测试。
- 实现 Web 界面、独立 mock 边界与视觉回归工具。
- 增加 Electron 桌面壳、随包 Node 后端及运行时准备脚本，移动端增加 Expo 原生视觉组件。
- 修正默认 auto/1M 模型校验，以 `available_context_windows` 档位为依据，不再使用 `max_input_tokens` 判断可提交上下文；同步当时的契约与 fixture。
- 验证：依据 Git 提交信息回填，本次未复跑历史测试；安装包、组件或脚本存在不代表桌面 GUI、Android/iOS、Docker 或真实云验收通过。

### 2026-11-28 — 初始提交：前后端实施计划与交接文档

提交：`aa463ad`

- 建立前后端实施计划与交接文档。
- 配置 Git 忽略规则，排除 DS-Bot 参考仓库、依赖、构建产物、环境文件及日志。
- 验证：依据 Git 提交信息与文件清单回填；该提交为初始文档及忽略配置，不代表应用实现或运行验收。
