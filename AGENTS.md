# 项目开发指引

## 项目目标

QoderBot 的目标是基于 Qoder Cloud Agent 的云端能力，实现一个类似 Grok Bot 的产品，支持桌面端、Android 和 iOS 三端。桌面平台分别验证 Windows/macOS；三端支持是产品目标，不代表当前所有平台已完成实现或通过安装、运行及视觉验收。

首版范围是单用户聊天闭环：PAT 配置、Bot 列表/创建/归档、云 Session 与消息恢复、SSE 聊天、打断当前轮、默认环境准备、凭据/断网/归档异常提示及可验证的本地/Docker 运行。每个 Bot 对应独立 QCA Managed Agent，不是共享模板。

## 架构概览

云端是业务数据权威，服务器版保留 Web 前端、QCA Managed API 接入的 Node BFF 与可重建 SQLite 缓存，不采用 Forward identity。桌面独立客户端以受限 IPC 访问受信任业务层；Android 客户端以 Expo 应用入口和 App 内业务层直连 QCA（合成测试、类型检查与 Release APK 构建通过，Android 16 真机安装及启动闪退修复已核对，完整交互和真实云未验）；iOS 共享移动表现层与业务层，工程链路配置切片已合入（#24/PR #47：app.json iOS 段与 iOS 脚本，Linux prebuild/export 预检通过），模拟器无签名构建流水线已合入（D501/#83/PR #99：真实 CI 构建与产物取证通过，仅待最终态 arm64 runner 全绿复核），真机签名与真机验收未执行（待 D502–D503）。三端目标不代表均已通过原生安装与运行。

已确认的跨平台目标是：服务器版保持前后端架构，Windows/macOS 经受限 IPC 使用 Electron 内受信任业务层，Android/iOS 使用 App 内业务层；客户端各自直连 QCA、维护本地缓存与受保护凭据，不依赖服务器版或电脑。共用核心、平台适配与阶段验收见[服务器版与独立客户端架构](docs/features/2026-11-30-multi-platform-architecture.md)。本轮仅文档，不授权实施、凭据迁移或部署变更；功能定位仍见对应文档和各端开发说明。

## 开发规范

> **Agent 评论标识（全阶段强制）**：所有阶段 Agent 在 GitHub Issue 或 PR 发表任何评论（含设计评论、实施记录、关闭说明、测试报告、归档收尾记录等）时，末尾必须单独附带一行尾注 `Co-authored-by: qoder-bot-agent (<stage>)`（`<stage>` 依次取 `planning`、`product`、`arch`、`coding`、`test`），用于与仓库所有者本人评论可靠区分，防止自动化误触发或死循环。不含该尾注的评论视为人工本人评论。

### Issue 状态机（全阶段共用）

Issue 原生状态按状态机流转，不是线性流水线，存在小修改、重设计、人工确认门禁与前置依赖阻塞四类循环。各阶段下文的具体步骤与本节一致；遇到本节转移表未列出的“当前状态 + 触发事件”组合时，不自行改状态，先在 Issue 回报并由人工决定。`needs-confirmation`（人工确认门禁）与 `blocked`（前置 Issue 依赖阻塞，配套 GitHub 原生 `blockedBy` 关系）是 `Backlog` 上的两类正交标签，不是独立原生状态，可独立存在也可同时并存。

```mermaid
stateDiagram-v2
    state "Backlog" as Backlog
    state "Backlog + needs-confirmation" as Gate
    state "Backlog + blocked" as Blocked
    state "Todo" as Todo
    state "In progress" as InProgress
    state "In review" as InReview
    state "Done" as Done
    state "Closed Duplicate" as Dup
    state "Closed Not planned" as NotPlanned

    [*] --> Backlog: 产品规划评审后发布 Issue

    Backlog --> Dup: arch 核对已实现
    Backlog --> NotPlanned: 人工决定不做
    Backlog --> Todo: arch 设计完成且无人工确认与前置阻塞
    Backlog --> Gate: arch 存在人工阻塞项
    Backlog --> Blocked: arch 存在未完成前置 Issue（挂 blockedBy）

    Gate --> Todo: 人工拍板并移除 needs-confirmation（且无 blocked）
    Gate --> Backlog: 人工打回, arch 移除标签并重设计
    Blocked --> Backlog: 前置全部 completed 关闭, 自动移除 blocked 并触发 arch 复核

    Todo --> Gate: coding 发现未裁定人工阻塞项
    Todo --> Blocked: coding 发现未完成前置 Issue
    Todo --> InProgress: coding 领取

    InProgress --> InReview: coding 推送分支并创建 PR

    InReview --> InReview: PR 人工小修改, coding 推送后重跑 CI 与测试
    InReview --> Backlog: 人工打回设计, 关闭旧 PR 并删分支
    InReview --> Done: 人工批准, test 合并

    Done --> [*]: product 归档收尾
    Dup --> [*]: product 同步 plan 状态
    NotPlanned --> [*]: product 同步 plan 状态
```

| 当前状态 | 触发事件 | 前提条件 | 执行者 | 动作 | 目标状态 |
|---|---|---|---|---|---|
| （新建） | 候选 plan 人工评审通过并授权发布 | 已打分类标签（已知未完成前置 Issue 可同步挂 `blockedBy` 与 `blocked`） | product | `gh issue create --label <分类>`，plan 记录 Issue 编号 | `Backlog` |
| `Backlog` | 架构核对 | 已有实现证据且有可指向的被重复 Issue | arch | 评论证据，`gh issue close --reason duplicate --duplicate-of …` | `Duplicate`（关闭） |
| `Backlog` | 人工决定不做 | — | 人工 | 以 `Not planned` 关闭 | `Not planned`（关闭） |
| `Backlog` | 架构设计完成 | 人工阻塞性待确认项为“无”，且无未完成前置 `blockedBy` | arch | 发设计评论，`setIssueStatus` 设 `Todo` 并读回 | `Todo` |
| `Backlog` | 架构设计完成 | 存在人工阻塞性待确认项和/或未完成前置 Issue | arch | 发设计评论；有人工待拍板项打 `needs-confirmation`，有未完成前置挂原生 `blockedBy` 并打 `blocked`（两者正交，仅等前置时不打 `needs-confirmation`） | `Backlog` + 对应标签 |
| `Backlog` / `Todo`（含门禁/阻塞） | 架构阶段再次扫描 | 已有设计评论，之后无人工本人评论、无前置解锁唤醒，且无开放 PR 与活动分支 | arch | 跳过，不评论、不改标签与状态，仅在阶段汇总列出 | 不变 |
| `Backlog` + `blocked` | 上游前置 Issue 全部 `completed` 关闭 | [unblock-dependents.yml](.github/workflows/unblock-dependents.yml) 核验全部 `blockedBy` 均为 `CLOSED` + `COMPLETED` | 自动化 → arch | 移除 `blocked` 标签；若仍带 `needs-confirmation` 仅评论提醒人工，否则以 `issues.unblocked` 触发 `arch` 基于最新 `master` 复核 | 无 `needs-confirmation` 时 `arch` 复核后按结果流转 `Todo` 或 `Backlog` + 标签 |
| `Backlog` + `blocked` | 任一前置 Issue 以 `not_planned` / `duplicate` 关闭 | — | 自动化 → 人工 | 保留 `blocked` 不自动放行，在下游评论提醒人工决定调整依赖或同步关闭 | `Backlog` + `blocked`（不变） |
| `Backlog` + `needs-confirmation` | 人工确认 | 人工已拍板且无未关闭 `blockedBy`/`blocked` | 人工 | 移除 `needs-confirmation`，状态改 `Todo`（若仍有 `blocked` 则仅移除 `needs-confirmation`，待前置解锁后自动触发 `arch`） | `Todo`（或 `Backlog` + `blocked`） |
| `Backlog`（含门禁/阻塞） | 人工打回重设计 | 存在晚于最后设计评论的人工本人评论 | arch | 关闭关联开放 PR 并删旧分支（PR 评论记 `head` SHA），移除 `needs-confirmation` 标签，发取代原设计的新设计评论并重核 `blockedBy` | 按新设计的阻塞项判定：`Todo` 或 `Backlog` + 对应标签 |
| `Todo` | 编码阶段领取 | 无 `needs-confirmation`/`blocked` 标签且无未关闭 `blockedBy`，已有设计评论与分类标签 | coding | `setIssueStatus` 设 `In progress` 并读回，建 worktree 与规范分支 | `In progress` |
| `Todo` | 编码阶段核对 | 缺设计评论，或有未裁定人工阻塞项、互斥设计、未完成前置 `blockedBy` | coding | 在 Issue 回报，退回 `Backlog` 并按阻塞类型补打 `needs-confirmation` 或挂 `blockedBy` + `blocked` | `Backlog` + 对应标签 |
| `In progress` | 实现与自测完成 | 受影响模块测试通过 | coding | 提交、推送，`gh pr create` 正文写 `Closes #<编号>`，设 `In review` 并读回 | `In review` |
| `In review` | PR 人工评论或非 `approved` Review | PR 仍为 `OPEN`，修改不违背现行设计 | coding → CI → test | 原分支最小修改并推送，`CI gate` 通过后测试阶段重验 | `In review`（不变） |
| `In review` | `CI gate` 失败或未完成 | — | test | 回报失败日志，停止验收 | `In review`（不变） |
| `In review` | 人工打回设计 | 人工在 Issue 评论意见 | 人工（或 test 代执行） → arch | 关闭旧 PR 并删分支（评论记 `head` SHA），状态退回 `Backlog`，由 arch 重设计 | `Backlog` |
| `In review` | 人工明确批准合入 | `CI gate` 已通过，测试报告已发布 | test | `gh pr merge`（策略由人工指定），Issue 由 `Closes` 自动关闭，再设 `Done` 并读回 | `Done`（关闭） |
| `Done` / `Duplicate` / `Not planned` | Issue 关闭 | 仅改动 `AGENTS.md` 与 `docs/` | product | 按「归档收尾」处置 plan、features 与索引，直接提交并推送 `master`（不再单独提 PR） | 终态，不再流转 |

### 产品规划

[docs/plans/](docs/plans/) 是未来功能规划入口，不替代 `docs/features/` 的现行功能文档或唯一接口契约。

| 分类 | 目录 | Issue 标签 |
|---|---|---|
| 核心功能 | [core](docs/plans/core/) | `core` |
| 辅助功能 | [auxiliary](docs/plans/auxiliary/) | `auxiliary` |
| 界面美化 | [ui](docs/plans/ui/) | `ui` |
| 部署 | [deployment](docs/plans/deployment/) | `deployment` |

1. **需求核对与功能拆解**：每次收到新功能需求，先读取正式文档（`docs/features/`、唯一接口契约、各端开发说明）与对应代码，确认该功能与已有功能的关系——已完成、部分完成还是存在矛盾，并记录可复核证据；再根据现有功能规划把新功能拆解为功能点。每个功能点尽量小，但必须保证实现后可以独立验证；多个功能点相互依赖、无法单独验证时，考虑合并为一个功能开发，便于验证。功能明确后进入候选规划，并按人工评审流程发布 Issue。
2. **候选规划**：每个最小功能点一个带日期与稳定编号的文件；按共享业务、服务器 Web、Windows、macOS、Android、iOS 明确适用范围和依赖，不重复开发共享逻辑。逐项与现有正式文档、契约、代码及测试交叉核验，记录单一目标、不做范围、现状证据、冲突、独立验证及完成判定，区分新增、补齐、能力取证和仅待验收。
3. **人工评审与 Issue**：评审确认范围、依赖、规则冲突及验收标准后，将该 plan 发布为 GitHub Issue，并同时打上与目录一致的分类标签（`gh issue create --label <分类标签>`）；在 plan 中记录对应 Issue 编号或链接，保留可追溯编号。未评审计划不直接发布；创建 Issue 仍须明确授权，评审或 Issue 发布不自动授权开发、提交、合并、推送或产品发布。
4. **测试与归档**：该功能点约定的适用测试和验收完成后，归档动作由独立的**「归档收尾（product-qoderwake-xcoding）」**阶段在 PR 合入 `master`（或 Issue 以 `Not planned`/`Duplicate` 关闭）后串行承接，不在功能 PR 内提前删 plan 或改写 `AGENTS.md` 索引表，避免并发 PR 冲突与未合入冒充完成。
5. **移除已完成计划**：确认 `docs/features/` 记录完整后，按「归档收尾」的两级归档口径处置 `docs/plans/` 对应 plan，并同步本文件索引及所有依赖引用，使链接指向 `docs/features/` 中的记录；不保留两份现行计划。归档如实注明合并、发布和剩余范围状态，归档不等于已发布，也不授权自动关闭未完成的 Issue。

### 架构设计

1. **读取开放 Issue**：用 `gh issue list --state open` 取当前仓库的开放 Issue，逐条处理；不凭记忆、计划或历史记录代替 Issue 原文。
2. **核对是否已实现**：按 Issue 描述逐项对照正式文档（`docs/features/`、唯一接口契约和各端开发说明）与对应源码、测试，记录可复核的路径和行号证据。证据不足以判定时按未实现处理并写明缺口，不凭印象标记重复。
3. **已实现则标记重复**：把该 Issue 置为原生 `Duplicate` 状态并关联被重复的 Issue（`gh issue close <编号> --reason duplicate --duplicate-of <被重复 Issue 编号或 URL>`，等价于 `setIssueStatus` 传 `duplicateIssueId`），在评论中写明已实现的证据。重复状态必须指向被重复的 Issue；没有可指向对象或结论有争议时先回报，不擅自关闭，也不用标签代替原生状态。
4. **已设计未实施则跳过（人工打回重设计与前置解锁复核两类例外）**：未实现时先查该 Issue 评论时间线中最后一份本阶段设计评论（覆盖单一目标、范围与不做、现状证据、跨端与契约影响、待确认项与独立验证方式）的时间 $T_{\text{design}}$、是否存在**晚于 $T_{\text{design}}$ 的人工本人评论**（不含 `Co-authored-by: qoder-bot-agent` 尾注的评论），以及是否由前置依赖解锁唤醒（`event: issues.unblocked`）：
   - **已设计未实施（跳过）**：不存在晚于 $T_{\text{design}}$ 的人工本人评论、并非前置依赖解锁唤醒，且经 `gh issue develop --list <编号>` 与关联开放 PR（PR 正文 `Closes #<编号>`）确认尚无开放 PR 与活动分支，原生状态仍为 `Todo` 或 `Backlog`（含处于 `Backlog` 且带有 `needs-confirmation` 或 `blocked` 标签的项）时，直接跳过该 Issue：不追加第二份设计评论、不重写或修订已有设计、不改动标签与原生状态，也不改用 `Duplicate` 等状态代替跳过；跳过项在本阶段汇总中列出编号与已有设计评论链接，交回人工决定或等待前置解锁。
   - **人工打回重新设计（例外 1，必须重设计）**：存在晚于 $T_{\text{design}}$ 的人工本人评论且当前原生状态为 `Backlog` 时，不跳过，按顺序执行收尾后进入第 5 条重新设计：① 查找该 Issue 关联的开放 PR（PR 正文 `Closes #<编号>` / timeline 交叉引用）及 `gh issue develop --list <编号>` 关联分支；若有开放 PR，先在 PR 评论关闭说明（注明因 Issue `#<编号>` 人工打回重新设计而关闭，记录 `head <commit_sha>` 与分支名，末尾附 `Co-authored-by: qoder-bot-agent (arch)`），再执行 `gh pr close <PR编号> --delete-branch` 关闭旧 PR 并删除旧远端分支（若无开放 PR 但远端残留同名未合入旧分支，确认后一并删除以释放规范分支名）；② 若 Issue 带有 `needs-confirmation` 标签，一并移除；③ 进入第 5 条，基于最新人工评论发布新的修订/重新设计评论（标题显式标明取代原设计评论，逐条回应人工意见），再按第 6 条流转状态。
   - **前置依赖解锁复核（例外 2，必须复核）**：当所有前置 `blockedBy` Issue 均以 `completed` 关闭且由 [unblock-dependents.yml](.github/workflows/unblock-dependents.yml) 触发 `issues.unblocked`（或人工手动派发且当前已无 `OPEN` 的 `blockedBy`、`blocked` 与 `needs-confirmation` 标签）时，不跳过；直接进入第 5 条基于最新 `origin/master` 核对上游实际交付代码、契约与行号证据，发布复核/修订设计评论（显式标明基于已合入前置 `#<编号>` 复核并取代原设计中的待定项），再按第 6 条流转状态。
   - 仅当设计评论缺失，或已有评论明确不覆盖上述要点（如缺独立验证方式、缺契约影响）时，才按下一条补全设计，并在评论写明是对既有设计的补全而非重做。
5. **未实现则完成设计**：按项目现行约束（共享核心与各端分层、唯一接口契约、既有功能规则）给出设计方案，写在该 Issue 的评论里，至少包含单一目标、范围与不做、现状证据、跨端与契约影响、待确认项和独立验证方式。其中“待确认项”必须明确拆分为三栏（把“等人工拍板”与“等前置 Issue 合入”严格解耦）：
   - **阻塞性待确认项（须人工拍板/授权）**（如互斥架构或接口方案取舍、变更既有契约或验收口径、引入新依赖/敏感权限/签名包名/资源授权、上游外部能力未定稿等；无则显式写“无”）；
   - **前置依赖阻塞（上游 Issue）**（列出尚未合入 `master` 的前置开放 Issue 编号，如 `#59`、`#66`；无则显式写“无”）；
   - **非阻塞默认项**（给出明确推荐默认、随 PR 披露定案，不阻塞进入 `Todo`）。
6. **按门禁流转状态（两类阻塞正交处理）**：
   - **无人工阻塞项且无未完成前置 Issue**（前两栏均明确为“无”，且 GraphQL `blockedBy` 中无 `OPEN` Issue）时，移除已失效的 `blocked` 标签（如有），把该 Issue 的 GitHub 原生状态设为 `Todo`：先读 `repository.planningStatuses` 取得当次 `Todo` 的 `id`，再用 `setIssueStatus(input:{issueId,statusId})` 设置，并读回 `issue.status.name` 确认。
   - **存在人工阻塞性待确认项**时，原生状态**保持 `Backlog`**（严禁设为 `Todo`），打上 `needs-confirmation` 标签（`gh issue edit <编号> --add-label needs-confirmation`），并在设计评论末尾列出待人工拍板清单。
   - **存在未完成前置 Issue**时，原生状态**保持 `Backlog`**（严禁设为 `Todo`），通过 GraphQL `addBlockedBy(input:{issueId:<当前Issue节点ID>, blockingIssueId:<前置Issue节点ID>})` 绑定每个未完成前置 Issue，并打上 `blocked` 标签（`gh issue edit <编号> --add-label blocked`）。**仅存在前置依赖、无人工阻塞项时，不得打 `needs-confirmation`**；当所有前置 Issue 以 `completed` 关闭后，[unblock-dependents.yml](.github/workflows/unblock-dependents.yml) 会自动移除 `blocked` 并以 `issues.unblocked` 唤醒本阶段复核。若同时存在人工阻塞项与前置依赖，则 `needs-confirmation` 与 `blockedBy`/`blocked` 并存，互不覆盖。
   - 状态只用原生状态流转，不使用 Project，也不用标签代替状态（`needs-confirmation` 仅作人工确认门禁标记，`blocked` 仅作原生 `blockedBy` 依赖的筛选辅助标签）；状态 ID 不写死。
7. 本阶段只产出 Issue 评论（末尾须附 `Co-authored-by: qoder-bot-agent (arch)`）、门禁/阻塞标签（`needs-confirmation` / `blocked`）、原生 `blockedBy` 依赖关系与原生状态（`Duplicate`、`Todo` 或保持 `Backlog`），以及在“人工打回重新设计”例外下关闭关联旧 PR 并删除旧功能分支；按第 4 条跳过的 Issue 不留评论、不动标签与状态。不改仓库代码与正式文档，也不授权实施、提交、合并、推送或发布。

### 代码编写

1. **拉取待办任务（两类入口）**：
   - **新待办 Issue**：用 `gh api graphql` 读取开放 Issue 的 `status.name`、`labels` 与 `blockedBy`，筛选原生状态为 `Todo`、**不含 `needs-confirmation` 与 `blocked` 标签且无未关闭 `blockedBy` 前置 Issue** 的 Issue，逐条处理；不凭记忆判断。确认该 Issue 已有设计评论和分类标签；缺设计评论时退回架构设计阶段，不直接实现。若核对发现设计评论仍存在未裁定的人工阻塞项或互斥多份设计评论，先在 Issue 回报，将原生状态退回 `Backlog` 并补打 `needs-confirmation` 标签；若核对发现仍有未完成的前置开放 Issue，则退回 `Backlog`、通过 `addBlockedBy` 绑定前置并补打 `blocked` 标签，不留在 `Todo` 空跑。
   - **开放 PR 人工评论小修改**：当由开放 PR 上的人工本人评论或非 `approved` Review 触发（不含 `Co-authored-by: qoder-bot-agent` 尾注）时，先确认 PR 仍为 `OPEN` 且修改范围不违背关联 Issue 的现行架构设计；在独立 git worktree 检出该 PR 原分支，按人工意见完成最小修改、跑通受影响模块自测，直接提交并 `push` 到原 PR 分支（触发测试自动化重测），并在 PR 回复修改摘要与验证结果（末尾须附 `Co-authored-by: qoder-bot-agent (coding)`）；不新建重复 PR、不改 Issue 状态。若人工意见实质要求调整架构设计，不强行修改，在 PR/Issue 回报并建议用户改在 Issue 评论后将状态退回 `Backlog` 重新设计。
2. **状态改为 In progress**：读当次 `planningStatuses` 取得 `In progress` 的 `id`，用 `setIssueStatus` 设置并读回 `status.name` 确认；不写死状态 ID，也不沿用旧值。
3. **拉代码建分支**：在独立 git worktree 中基于最新默认分支创建专属功能分支（`git fetch` 后 `git worktree add <路径> -b <分支> origin/master`），或用 `gh issue develop <编号> --base master --name <分支> --checkout` 创建并原生关联分支；不在 `master` 或其他功能工作区直接开发。分支名必须与规划分类对应：前缀取该 Issue 分类标签对应的规划目录名（`core/`、`auxiliary/`、`ui/`、`deployment/`），其后依次为规划编号（小写，如 `u161`、`d001`）与简短描述，即 `<分类>/<规划编号>-<简短描述>`（例：`ui/u161-mint-theme-web`、`deployment/d001-github-release-feed`）；没有对应 plan 编号时用 Issue 编号（例：`auxiliary/issue17-hide-menubar`）。分类标签缺失或与规划目录不一致时先回报，不自行选前缀。
4. **按设计实现**：只实现该 Issue 设计评论确定的范围，不顺带扩展；共享逻辑在共享核心实现一次，接口变化同步唯一契约与各端独立 fixture。设计与现状冲突或有缺口时回到 Issue 讨论，不擅自改设计。
5. **完成自测**：按[命令与运行边界](#命令与运行边界)运行受影响模块的测试与构建，覆盖设计评论中的独立验证项；失败先修复，未通过不提交，无法运行的验证如实标注未验证。
6. **提交并推送**：提交信息关联 Issue 编号，然后推送该分支到远端；普通功能提交不写 CHANGELOG。根目录 `CHANGELOG.md` 为用户向变更日志，仅在每次发版（推送 `v*` tag 发布 GitHub Release）时更新，新增版本条目与对应 Release 正文保持一致。
7. **建 PR 并关联 Issue**：用 `gh pr create --base master --title … --body …` 创建 PR，正文必须写 `Closes #<编号>`，使 PR 与 Issue 原生关联，并在 PR 合入默认分支时由 GitHub 自动关闭该 Issue；不用 `Refs`，也不手动关闭 Issue。
8. **状态改为 In review**：同样用 `setIssueStatus` 把该 Issue 的原生状态设为 `In review` 并读回确认。状态只在 Issue 上流转；PR 不单独标记（API 未暴露 PR 状态），评审状态以 GitHub 评审栏为准。
9. 提交、推送、建 PR、PR 评论回复（末尾须附 `Co-authored-by: qoder-bot-agent (coding)`）与 Issue 状态流转由本阶段授权；合入 `master` 需用户明确批准，本阶段不合并、不发布，也不手动关闭 Issue（合并后由 PR 正文的 `Closes #<编号>` 自动关闭）。

### 测试

1. **拉取待验收项**：用 `gh api graphql` 读取开放 Issue 的 `status.name`，筛选原生状态为 `In review` 的 Issue，并取其关联 PR（分支由 `gh issue develop --list <编号>` 关联，或 PR 正文用 `Closes #<编号>` 关联）；Issue 与 PR 对不上时先回报，不猜测。
2. **核对 CI 绿灯（避免重复跑单测）**：[test-qoderwake-xcoding.yml](.github/workflows/test-qoderwake-xcoding.yml) 仅在 PR 的 [ci.yml](.github/workflows/ci.yml)（`CI gate`）通过后触发本阶段；验收前仍须用 `gh pr checks <PR编号>` 核对当前 `head` 的 `CI gate` 已通过（若失败或未完成则直接回报失败日志并停止，不进入后续验收）。`CI gate` 已绿且 PR 未再有新提交时，直接引用该 CI 运行记录，无需重复跑四端常规单元测试、构建与类型检查，将精力聚焦在设计/契约核对与真实环境端到端验收。
3. **按设计验收**：逐条对照该 Issue 设计评论中的验收项与范围，在 PR 分支代码上验证；实现与设计不一致时先回报，不擅自改设计或扩大验收范围。
4. **真实环境跑通**：按 Issue 涉及端分别在真实环境验证——服务器 Web 在实际浏览器操作并检查控制台与网络，Windows/macOS 在真实桌面窗口，Android/iOS 在真机或对应模拟器；缺环境或授权时如实标注未验证。单元测试、截图、构建产物或另一端证据不能替代目标端验收。
5. **生成测试报告**：跑通后写测试报告，并**同时**作为评论发到关联 PR 与该 Issue（`gh pr comment <PR编号> --body-file <报告>` 与 `gh issue comment <Issue编号> --body-file <报告>`），方便人工在 PR 或 Issue 任一入口直接查看测试结论；内容包含测试结论、验收项逐条结果、实际命令、环境与日期、未验证项；前端测试要截图留证，并在报告中写明截图的本地路径与取得方式。发往 Issue 与 PR 的所有测试评论末尾均须附 `Co-authored-by: qoder-bot-agent (test)`（用于防止 PR 评论误触发编码自动化）。
6. **截图不入库**：截图只保存在本地，不提交到代码库、不上传到评论、不外发第三方图床，也不使用未公开接口；需要时由人工查看或自行上传。
7. **保留人工核验环境**：同时保留可供人工核验的环境或产物（Web 预览地址、桌面安装包、移动构建产物等），在报告中写明访问方式、所需授权与保留期限；部署到公网或生产需另行授权，不擅自部署。
8. **人工确认通过**：用户明确确认可以合入主分支后，执行 `gh pr merge` 合入 `master`（合并策略由用户指定），PR 随合并关闭，Issue 由 PR 正文的 `Closes #<编号>` 自动关闭；随后仍用 `setIssueStatus` 把该 Issue 原生状态设为 `Done` 并读回确认（原生规划状态与 Issue 关闭状态相互独立）；该确认即合并授权，本阶段不自行决定合并。
9. **人工不通过**：按问题性质分两条路径处理：
   - **仅需小修改（设计无需变更）**：不关闭 PR、不退回 `Backlog`，用户直接在开放 PR 评论或提交 Review 意见，自动触发编码阶段在原分支修改并 `push`，待 `CI` 跑通后自动重跑测试。
   - **设计有问题需打回重新设计**：由用户在 Issue 评论打回意见并将 Issue 原生状态改为 `Backlog`，由架构设计自动化自动关闭关联旧 PR、删除旧远端分支（PR 评论留关闭说明与 `head SHA`）并基于用户意见重新设计。若需测试阶段代为执行打回，须先在 Issue 记录用户意见原文与旧 PR/`head SHA`、执行 `gh pr close <PR编号> --delete-branch`（评论带 `Co-authored-by: qoder-bot-agent (test)`），最后再把 Issue 状态退回 `Backlog`。
10. 无论通过与否，都在 Issue 记录人工结论；测试报告应包含「归档元数据摘要」（已验证范围、未验证面、剩余范围及是否满足原 plan 完成判定），供合并后的 `product-qoderwake-xcoding` 归档收尾阶段直接消费；本阶段不直接删除 plan、不发布。

### 归档收尾（product-qoderwake-xcoding）

独立自动化流程 [product-qoderwake-xcoding.yml](.github/workflows/product-qoderwake-xcoding.yml) 在功能 PR 合入 `master`（或 Issue 以 `Not planned` / `Duplicate` 关闭）后串行触发，专职承接文档归档与索引同步，避免功能 PR 并发冲突与“三不管”漏归档：

1. **直接推送 `master` 与防循环规范**：归档收尾仅改动 `AGENTS.md` 与 `docs/`，完成后**直接提交并推送至 `master`**，不再为纯文档归档单独创建 PR；提交前先 `git pull --rebase origin master` 并确认无死链与索引滞后，提交信息附 `[skip ci]`（避免无谓触发四端全量 CI，格式如 `docs(archive): <编号或Issue> 归档收尾 [skip ci]`）。仅在遇到分支保护或直推受阻等例外情况时才回退为纯文档 PR，此时分支名须用 `docs/archive-<编号或issueN>-<简短描述>`（或 `chore/archive-*`），`product-qoderwake-xcoding`、`test-qoderwake-xcoding` 与 `deploy-qoderwake-xcoding` 均自动跳过该前缀分支，防止递归触发测试、部署或二次归档。发往 Issue/PR 的归档说明评论末尾附 `Co-authored-by: qoder-bot-agent (product)`。
2. **两级归档口径（按完成判定分流）**：
   - **整片完结**（原 plan 约定的所有测试/验收已完成）：在 `docs/features/` 写入完整日期归档记录（原规划编号、Issue/PR 与 merge commit、实际交付范围、行为与边界、实现定位、测试与验收记录、未验证面）；从 `docs/plans/` **删除**对应 plan；更新本文件 `功能点文档` 索引与全仓所有指向该 plan 的相对链接。
   - **切片合入**（代码/部分平台已合入 `master`，但仍有真机/签名/首次 tag 实测等未完成验收）：**必须**在 `docs/features/` 写入切片交付记录（或追加至所属端 features 文档），如实标注已合入切片与未验证/剩余范围；**必须**同步本文件索引与上游 features，改为「已合入，待 `<具体待验项>`」（严禁继续保留「待 `<编号>`」或「仍为候选」）；若剩余范围已拆至后续独立 plan 则删除原 plan，否则保留原 plan 但强制将其头部状态更新为 `部分合入（PR #XX，merge <sha>），仅待 <具体待验项>`。
3. **非合入关闭清理（`Not planned` / `Duplicate`）**：Issue 以 `Not planned` 或 `Duplicate` 关闭时，不写 `docs/features/` 交付记录，但须同步更新 `docs/plans/` 对应 plan 状态为 `已关闭（Not planned / Duplicate，Issue #N …）`（或经人工确认后移除），并同步标注下游依赖 plan。
4. **发版前兜底门禁**：推送 `v*` tag 触发 [release.yml](.github/workflows/release.yml) 时，`archive-gate` job 会先于三端构建运行 `node scripts/check-release-archive.mjs`（本地发版前也可手动执行），校验文档死链、已关闭 Issue 对应 plan 状态滞后、已归档编号在 `AGENTS.md` 残留「待/仍为候选」表述及上个 tag 以来合入 PR 的归档覆盖；任一失败即早失败拒发。

## 命令与运行边界

以下命令的执行位置为仓库根目录；各模块独立安装并维护锁文件。

| 模块 | 安装 | 验证 |
|---|---|---|
| 后端 | `npm --prefix server ci` | `npm --prefix server test` |
| Web | `npm --prefix web ci` | `npm --prefix web test -- --run`；`npm --prefix web run build` |
| 桌面 | `npm --prefix desktop ci` | `npm --prefix desktop test`；`npm --prefix desktop run build` |
| 移动表现层 | `npm --prefix mobile ci` | `npm --prefix mobile test -- --runInBand`；`npm --prefix mobile run typecheck` |

- 无真实云请求的 Web 预览：`npm --prefix web run dev:mock`。
- 本地联调：分别运行 `npm --prefix server start` 和 `npm --prefix web run dev`；Web 将 `/api` 原路径转发到 `127.0.0.1:4000`，浏览器地址以 Vite 启动输出为准。
- Docker 联调：`docker compose up --build` 使用根级 `compose.yaml` 与 `server/Dockerfile`、`web/Dockerfile`；Web 经 nginx 保留 `/api` 路径转发后端，宿主端口为 `127.0.0.1:8080`。
- 桌面启动：`npm --prefix desktop start`，先构建 Web、准备运行时，再启动独立后端。

## 项目目录结构

仅列主要源码、文档及参考目录；省略 `.git/`、依赖、日志和构建产物，路径相对仓库根目录。

```text
qoder-bot/
├── AGENTS.md               项目总览、开发规范、命令与功能索引
├── CHANGELOG.md            用户向变更日志，每次发版时更新
├── compose.yaml            本地 Docker 联调配置
├── docs/
│   ├── api-contract.md     唯一 HTTP/SSE 接口契约（服务器版 BFF）
│   ├── qca-ref.md          QCA 与相关技术的公开参考依据
│   ├── core.md             跨端共享业务核心实现与回归定位
│   ├── server.md           服务器版 BFF 入口、凭据、部署与回归定位
│   ├── web.md              Web 前端实现与历史验收证据
│   ├── desktop.md          桌面端壳、IPC 与运行时
│   ├── mobile.md           移动端 App 内业务层与原生适配
│   ├── design-system.md    Windows/macOS/Android/iOS 未来共用视觉与动效规范
│   ├── design-tokens.json  设计 Token 数值与主题派生参数（设计基线）
│   ├── design/             三组产品设计参考图（合成示例）
│   ├── features/           带日期前缀的功能需求、验收文档与已完成的实施计划
│   └── plans/              未来候选功能：core、auxiliary、ui、deployment
├── server/                 Node 本地 BFF、QCA 接入与 SQLite 存储
│   ├── app.mjs             服务装配、配置恢复与请求上下文
│   ├── server.mjs          监听与退出入口
│   ├── routes/             本地 HTTP/SSE 路由
│   └── test/               模拟上游与后端回归测试
├── web/                    React Web 界面及桌面承载
│   ├── src/                组件、API/SSE 适配、mock 与单元测试
│   ├── scripts/            视觉来源生成与开发边界校验脚本
│   └── visual/             固定来源夹具、目标场景与视觉证据
├── desktop/                Electron 桌面壳与独立后端运行层
│   ├── src/                主进程、preload、静态服务与后端管理
│   ├── scripts/            桌面运行时准备脚本
│   └── test/               运行层、包内后端及 GUI 烟测
├── mobile/                 Expo 移动客户端（Android 已接入业务层；iOS 配置切片已合入，待原生验收）
│   ├── src/                原生组件、屏幕、视觉数据与组件测试
│   └── visual/             移动视觉来源记录
├── scripts/                根级脚本目录，不作为统一运行入口
└── DS-Bot/                 独立第三方参考仓库，不纳入本项目版本控制
```

## 文档入口

本文件是项目总览、开发规范与功能索引。实现与回归定位按共用层与各端分列：[共享业务核心](docs/core.md)描述跨端共用的上游适配、模块职责、实现机制与回归定位；[服务器版](docs/server.md)描述 BFF 入口、凭据存储、部署与回归定位；[Web 前端](docs/web.md)、[桌面端](docs/desktop.md)、[移动端](docs/mobile.md)分别描述各端实现、平台适配和历史证据。各功能说明见下表，[接口契约](docs/api-contract.md)集中维护 HTTP/SSE 格式，只覆盖服务器版 BFF，桌面 IPC 与移动 App 内业务层不走该契约。

四个独立客户端的后续视觉设计统一参照 [跨平台设计系统](docs/design-system.md) 与 [设计 Token 定义](docs/design-tokens.json)，服务器 Web 经共用 React 表现层适配。该设计基线描述动态主题、组件尺寸、响应式布局及动效目标，进入各端实施仍按产品规划和 Issue 流程评审。

## 功能点文档

| 功能点 | 范围 | 文档 |
|---|---|---|
| 服务器版与独立客户端架构 | 保留前后端部署版，共用核心、桌面 IPC、移动 App 内业务层及分别验收 | [2026-11-30-multi-platform-architecture.md](docs/features/2026-11-30-multi-platform-architecture.md) |
| PAT 配置与更新 | 候选验证、同步、激活及更新失败隔离 | [2026-11-29-pat-configuration.md](docs/features/2026-11-29-pat-configuration.md) |
| 凭据持久化 | 当前单例明文保存、安全删除及泄露边界 | [2026-11-29-credential-storage.md](docs/features/2026-11-29-credential-storage.md) |
| 启动自动恢复 | 普通退出保留、只读恢复、等待与失败重试 | [2026-11-29-startup-recovery.md](docs/features/2026-11-29-startup-recovery.md) |
| 主动断开连接 | 删除当前凭据、清视图、保留缓存与云资源 | [2026-11-29-disconnect.md](docs/features/2026-11-29-disconnect.md) |
| 缓存与云端同步 | 每 PAT 隔离、完整分页、云优先与 stale 只读 | [2026-11-29-cache-sync.md](docs/features/2026-11-29-cache-sync.md) |
| Bot 列表与切换 | 仅显示 `qoderbot_` 前缀未归档 Agent（#3/PR #4）、分页刷新与切换隔离 | [2026-11-29-bot-list.md](docs/features/2026-11-29-bot-list.md) |
| Bot 创建 | 名字创建、操作 ID、防重复及结果核对 | [2026-11-29-bot-creation.md](docs/features/2026-11-29-bot-creation.md) |
| Bot 分组 | 描述共享、菜单/拖动移动、无空组及版本冲突核对 | [2026-11-29-bot-groups.md](docs/features/2026-11-29-bot-groups.md) |
| 固定提示词 | 既定正文、字面插名及隐藏编辑入口 | [2026-11-29-system-prompt.md](docs/features/2026-11-29-system-prompt.md) |
| 默认模型与上下文 | 后端 auto/1M 配置、目录档位校验与禁止降级 | [2026-11-29-default-model.md](docs/features/2026-11-29-default-model.md) |
| 头像选择与恢复 | 形状/颜色白名单、description 存储与受控渲染 | [2026-11-29-avatar.md](docs/features/2026-11-29-avatar.md) |
| 会话复用与开始 | 最老可用复用（C019/#29）、显式创建与旧环境保留 | [2026-11-29-session-lifecycle.md](docs/features/2026-11-29-session-lifecycle.md) |
| 消息历史与分页 | 云权威历史、完整事件 ID、顺序与缓存恢复；Bot 级合并时间线（C019/#29） | [2026-11-29-message-history.md](docs/features/2026-11-29-message-history.md) |
| SSE 聊天与重连 | 安全发送、增量展示、最终消息与断线补齐 | [2026-11-29-sse-chat.md](docs/features/2026-11-29-sse-chat.md) |
| 文件上传 | 图片 base64 随消息、文件上传挂载、气泡渲染与缓存元数据 | [2026-11-29-file-upload.md](docs/features/2026-11-29-file-upload.md) |
| 桌面客户端文件上传 | 附件分块暂存 IPC、共享核心编排复用与桌面附件入口 | [2026-12-03-desktop-file-upload.md](docs/features/2026-12-03-desktop-file-upload.md) |
| 非安全上下文 UUID 回退与错误边界 | 公网 HTTP 操作 ID 回退、顶层渲染异常降级 | [2026-12-03-nonsecure-context-uuid.md](docs/features/2026-12-03-nonsecure-context-uuid.md) |
| 打断当前轮 | 用户取消、真实停止确认与同会话继续 | [2026-11-29-cancel-turn.md](docs/features/2026-11-29-cancel-turn.md) |
| Bot 归档 | 二次确认、全部活动检查、保留历史与未知结果 | [2026-11-29-bot-archive.md](docs/features/2026-11-29-bot-archive.md) |
| 默认环境准备 | qoder-bot-env 查找、缺失创建与只读恢复边界 | [2026-11-29-default-environment.md](docs/features/2026-11-29-default-environment.md) |
| 异常提示与配置隔离 | 脱敏、revision/changeId、旧回调与写入核对 | [2026-11-29-error-isolation.md](docs/features/2026-11-29-error-isolation.md) |
| 桌面端 | Windows/macOS 受限 IPC 与受信任业务层、隐藏菜单栏（#17）、自动更新切片（D204）与独立平台验收 | [2026-11-29-desktop.md](docs/features/2026-11-29-desktop.md) |
| Android/iOS 移动端 | App 内业务层、原生适配、[本机编译与排障经验](docs/features/2026-11-29-android-ios.md#android-本机编译与排障经验2026-12-02)及两平台分别验收 | [2026-11-29-android-ios.md](docs/features/2026-11-29-android-ios.md) |
| 本地运行与 Docker | 代理、SSE、server-only 缓存卷及部署验收 | [2026-11-29-local-docker.md](docs/features/2026-11-29-local-docker.md) |
| Managed Deployment 能力证据 | Custom Tool 对话创建、cron 生命周期、归档删除、Run+Session 执行状态及实测限制；产品接入见下行 C018 归档记录 | [2026-12-05-managed-deployment-capability.md](docs/features/2026-12-05-managed-deployment-capability.md) |
| Managed Deployment 定时任务共享核心 | C018 已交付并合入 master：Custom Tool 结构化创建、读取/修改/启停/归档、本地防重与未知核对；五端 UI（C141–C145/U141–U145）与执行记录（A141–A145）仍为候选 | [2026-12-05-routine-lifecycle-core.md](docs/features/2026-12-05-routine-lifecycle-core.md) |
| GitHub Release 发布流水线 | D001 已交付并合入 master：推送合规 v* tag 自动构建 Windows 资产并发布 Release（含 latest.yml 更新 feed）；Android 资产段 D002 已交付归档（PR #32，v0.1.2 真实运行取证通过），mac 资产段已合入（#25/PR #44，未签名 universal zip，v0.1.2 首次实跑）；Windows 应用内更新已合入（D204，真实源升级验收待补），Android 应用内更新 D407 已合入（PR #36，真机验收待补；更新源已由 Issue #56/PR #71 改为 github.com Releases 下载链路） | [2026-12-05-D001-github-release-feed.md](docs/features/2026-12-05-D001-github-release-feed.md) |
| 最老会话连接与合并时间线 | C019 已交付并合入 master（#29/PR #30）：最老可用复用 + Bot 级合并时间线，契约 v12；Web 真实浏览器与契约 QA 通过，Windows/macOS/Android/iOS 真机验收未执行 | [2026-12-08-C019-oldest-session-merged-timeline.md](docs/features/2026-12-08-C019-oldest-session-merged-timeline.md) |
| Android 应用内更新纯逻辑核心 | D405 里程碑 C 先行切片已交付并合入 master（#11/PR #20）：更新编排状态机与 sha256+证书 pin 纯逻辑；原生适配与 UI D407 已合入（PR #36，真机 mechanics 与真实源全链路验收待补），Android 资产段 D002 已合入（PR #32），正式签名取证 D406 里程碑 B 仍待验收；R1 URL 锚点与「控制器冻结」声明已由 Issue #56（PR #71）修订为 github.com 下载源 | [2026-12-08-D405-android-app-update-core.md](docs/features/2026-12-08-D405-android-app-update-core.md) |
| Bot 最近消息预览共享核心 | C020 已交付并合入 master（#37/PR #43）：列表级 previews 映射、首句 ≤100 码点、契约 v13、零新增云调用；Web 展示 U173 已合入（#38/PR #48，仅待桌面真机验收），Android 展示 U174 已交付并通过真机验收（#39/PR #51），iOS 核验切片 U175 已合入（#40/PR #100，仅待 iOS 模拟器/真机业务验收）；Web 与 Android 真实云 previews 链路已分别随 U173/U174 取证 | [2026-12-12-C020-bot-last-message-preview-core.md](docs/features/2026-12-12-C020-bot-last-message-preview-core.md) |
| 欢迎页品牌图标与标语 | U171 已交付并合入 master（#33/PR #35）：Web 欢迎空态品牌图标 + Just for fun 标语；Web 真实浏览器 QA 通过，桌面真实窗口验收待补 | [2026-12-12-U171-welcome-brand-icon-web.md](docs/features/2026-12-12-U171-welcome-brand-icon-web.md) |
| 侧栏滚动条自动隐藏 | U172 已交付并合入 master（#34/PR #41）：静止隐藏、滚动显示、零布局位移；Chromium-only（Firefox 静止仍显为已知限制），桌面真实窗口验收待补 | [2026-12-12-U172-sidebar-autohide-scrollbar-web.md](docs/features/2026-12-12-U172-sidebar-autohide-scrollbar-web.md) |
| Bot 列表最近消息预览 Web 展示 | U173 已合入（#38/PR #48）：副标题显示最后消息首句、选中 Bot 确认后更新、无数据回退「云端对话」、零新增 CSS；Web 真实云浏览器与 dev:mock QA 通过，仅待 Windows/macOS 真实桌面窗口验收（U173 plan 保留跟踪） | [2026-12-13-U173-bot-list-preview-web.md](docs/features/2026-12-13-U173-bot-list-preview-web.md) |
| macOS 桌面端平台无关切片 | Issue #25 切片已交付并合入 master（PR #44）：mac 原生菜单、更新通道放开、universal zip 发布资产段（未签名）；mac 真机构建/GUI/签名公证待 D301–D303 | [2026-12-12-issue25-macos-platform-independent-slice.md](docs/features/2026-12-12-issue25-macos-platform-independent-slice.md) |
| Release 流水线 Android 资产段 | D002 已交付并合入 master（#28/PR #32）：正式签名 APK + android-update.json 冻结清单 + 验签/指纹/递增门禁；v0.1.2 真实 CI 运行取证通过并归档，D407 真机全链路验收待补；清单 url 机制已由 Issue #56（PR #71）改为构造 pinned github.com 下载直链（v0.1.4 起已生效） | [2026-12-12-D002-release-android-assets.md](docs/features/2026-12-12-D002-release-android-assets.md) |
| Windows 自动更新实施切片 | D204 里程碑 B 代码与本地/dev 矩阵已合入并随 v0.1.1/v0.1.2 发布（#10/PR #16）：electron-updater@6.8.10、受控 IPC、重定向白名单与双重确认；真实源升级与隔离安装验收待 Windows 真机执行（D204 plan 保留跟踪） | [2026-12-12-D204-windows-auto-update-slice.md](docs/features/2026-12-12-D204-windows-auto-update-slice.md) |
| iOS 独立应用链路配置切片 | Issue #24 切片已交付并合入 master（PR #47）：app.json iOS 段（com.qoderbot.mobile、iPhone-only）、ios/prebuild:ios/export:ios 脚本与配置契约单测；Linux prebuild/export 预检通过；模拟器构建流水线已由 D501 合入（#83/PR #99，仅待 arm64 全绿复核），真机签名/验收待 D502–D503 | [2026-12-13-issue24-ios-app-link-slice.md](docs/features/2026-12-13-issue24-ios-app-link-slice.md) |
| Web 安全基础 Markdown 呈现 | U121 已交付并合入 master（#45/PR #50）：assistant 受控基础 Markdown（零依赖白名单 AST，超预算/异常降级纯文本）、user 保持纯文本，政策三处同步修订、契约 v13 不变；Web 真实浏览器 QA 22/22 通过，桌面原生验收待 U122/U123，Android 已由 U124 交付并真机验收，iOS 待 U125，test:reference 与真实云联调未验 | [2026-12-13-U121-markdown-basic-web.md](docs/features/2026-12-13-U121-markdown-basic-web.md) |
| Bot 列表最近消息预览（Android） | U174 已交付并合入 master（#39/PR #51）：列表副标题显示最近消息首句、pending 优先、兜底「云端对话」、remount 重读更新；Android 云手机真机验收通过（A01–A14），iOS 核验切片已随 U175 合入（#40/PR #100，仅待 iOS 模拟器/真机业务验收） | [2026-12-13-U174-bot-list-preview-android.md](docs/features/2026-12-13-U174-bot-list-preview-android.md) |
| Bot 列表最近消息预览（iOS）核验切片 | U175 切片已合入 master（#40/PR #100，merge `7f91385`）：设计 §5.1 渲染路径逐项核对零 iOS 偏差（零生产代码改动，共享 HomeScreen 随 U174 自动随动）+ 补齐 2 条群聊行副标题合成回归；mobile 532/532 + typecheck + CI 全绿，PR head iOS arm64 模拟器真实构建与产物断言通过（主二进制与 D501 master 基线逐字节一致，烟测复跑 SMOKE PASS）；iOS 交互式业务验收与真实云 previews 实效未验（U175 plan 保留跟踪，建议 D501 artifact + pat-test），真机签名/分发归 D502、完整业务验收归 D503 | [2026-12-16-U175-bot-list-preview-ios-slice.md](docs/features/2026-12-16-U175-bot-list-preview-ios-slice.md) |
| Android 安全基础 Markdown 呈现 | U124 已交付并合入 master（#46/PR #49）：assistant 原生组件树受控基础 Markdown（共享零依赖解析器 server/markdown.mjs，超预算/异常降级纯文本）、user 保持纯文本，D1 代码卡高度修复；Android 云手机真机复测通过（A01–A16，双主题/字体放大），契约 v13 不变；iOS 独立验收待 U125，Web 双解析器分叉（O2）独立跟踪 | [2026-12-13-U124-markdown-basic-android.md](docs/features/2026-12-13-U124-markdown-basic-android.md) |
| 对话创建 Skill 并绑定当前 Bot 共享核心 | C021 已交付并合入 master（#57/PR #68）：`create_skill` Custom Tool 两步云写（裸文件树 multipart 创建 + OCC 追加绑定）、四态结果、本地防重与只读核对、契约 v14 与三端传输适配；合成上游 QA 10/10 通过，真实云创建/绑定与费用未验；五端 UI、Skill CRUD、显式调用（C006/C131–C135）与存量迁移另立候选 | [2026-12-13-C021-create-skill-core.md](docs/features/2026-12-13-C021-create-skill-core.md) |
| QCA Multiagent 委派与群聊事件流能力取证 | C001 已交付并合入 master（#58/PR #69）：真实云探针确认 multiagent 创建/更新无需 beta 头、OCC 必带 version、主/子线程事件归属（thread_message_sent/received）、成员增删快照语义、cancel 联动停止子线程、归档成员快照内仍可委派；auto 模型须显式指示 send_to_agent；零运行时改动，下游 C022 群聊生命周期核心（#59/PR #73）与 C023 对话流核心（#60/PR #74）均已交付合入，Web/Android 群聊 UI（C161/#61/PR #77、C164/#64/PR #75）已交付，Windows 桌面 C162 已交付并通过真实窗口验收（#62/PR #79），macOS 核验切片已合入（#63/PR #82，真机验收未执行）；iOS 适配切片已合入（#65/PR #81，原生验收未执行） | [2026-12-13-qca-multiagent-group-capability.md](docs/features/2026-12-13-qca-multiagent-group-capability.md) |
| Android 更新源改用 github.com Releases | Issue #56 已合入 master（PR #71，merge `dc996d9`）：检查两跳全 github.com（零匿名 REST 配额）、清单 url 双形态兼容（新 pinned 下载直链 + 旧 api 资产 URL）、release.yml 构造下载直链与门禁翻转、sizeBytes 恒 null、零 UI 改动；安全边界与契约不变，QA 11/11 通过；新形态清单已随 v0.1.4 产出并通过匿名下载/sha256 核对，Android 真机全链路端到端仍待执行（D407 跟踪） | [2026-12-13-issue56-android-update-github-source.md](docs/features/2026-12-13-issue56-android-update-github-source.md) |
| Bot 专属 QCA Memory Store 绑定与 Session 挂载共享核心 | C024 已交付并合入 master（#66/PR #70）：每 Bot 唯一专属 Memory Store（云 metadata 指针 `qoderbot_memory_store_v1` + OCC 全量合并写）、新建 Session 自动经 resources 挂载、并发防重与半成功只读核对不重放、内部指针切换（供 C025）、契约 v15 与三端 fixture；合成上游 QA 15/15 + 真实云 E2E 6/6（pat-test 授权）通过；老 Session 不补挂载，429/配额与记忆条目读写未验（归 C004）；Dream 整理与无感轮换已由 C025 交付（#67/PR #76，合成验收，真实云质量/费用未验），O1 组合故障孤儿 Store 观察项待裁定 | [2026-12-13-C024-bot-memory-store-core.md](docs/features/2026-12-13-C024-bot-memory-store-core.md) |
| 群聊 Bot 创建、列表投影与成员管理共享核心 | C022 已交付并合入 master（#59/PR #73，merge `afa89ec`）：群聊 Coordinator Bot 创建（multiagent + 强制 send_to_agent/禁言提示词、接力上限 8 轮）、kind/members 三态投影、成员增删 OCC 部分更新与只读核对、归档/PAT 隔离、契约 v16（实现原写 v15，随 C024 合入顺延）与三端传输适配；合成上游 QA 18/18 + CI 四端全绿，真实云创建/委派与提示词实效未验；对话流（C023/#60）已交付合入（PR #74），Web/Android 群聊 UI（C161/#61/PR #77、C164/#64/PR #75）已交付，Windows 桌面 C162 已交付并通过真实窗口验收（#62/PR #79），macOS 核验切片已合入（#63/PR #82，真机验收未执行）；iOS 适配切片已合入（#65/PR #81，原生验收未执行），重复 PR #72 残留待人工处置 | [2026-12-13-C022-group-chat-bot-core.md](docs/features/2026-12-13-C022-group-chat-bot-core.md) |
| 群聊多成员对话流与发言归属投影共享核心 | C023 已交付并合入 master（#60/PR #74，merge `706a478`）：群聊 Bot 自身禁言红线（Coordinator 输出/委派指令五处零上屏零落缓存 + 防御拦截自身 ID）、仅成员 thread_message_received 投影为带权威 speaker 的 assistant 消息、仅主 Session 单路 SSE（无成员逐字 delta）、整轮零成员发言 GROUP_NO_MEMBER_REPLY 脱敏兜底、mentions 名录校验与 botId 消歧、cancelSession 复用、群聊跳过欢迎语、契约 v17（设计原写 v16，随 C022 合入顺延）与三端传输适配；合成上游 QA 13/13 + CI 四端全绿，真实云群聊联调/提示词实效未验；Web/Android 群聊 UI（C161/#61/PR #77、C164/#64/PR #75）已交付并分别通过真实浏览器/真机验收，Windows 桌面 C162 已交付并通过真实窗口验收（#62/PR #79），macOS 核验切片已合入（#63/PR #82，真机验收未执行）；iOS 适配切片已合入（#65/PR #81，原生验收未执行） | [2026-12-13-C023-group-chat-stream-core.md](docs/features/2026-12-13-C023-group-chat-stream-core.md) |
| 静默上下文水位监测、Dream 记忆整理与无感会话轮换共享核心 | C025 已交付并合入 master（#67/PR #76，merge `8610d2f`）：本地代理水位（预算 min(context_window×3 字节, 512KiB) 与 2048 条、阈值 0.8、零上下文 UI）、异步 QCA Dream（防重/409 退避/轮询超时/30min 冷却）、completed 经 C024 switchBinding 切指针、idle 安全窗口归档旧 Session 并创建免欢迎新 Session、半成功只读核对不重放、no_output 良性终态、契约 v18 `session.rotated` 与三端无感切换适配；合成 19/19 抽查 + CI 四端全绿 + Web 真实浏览器 E2E 12/12 通过；真实云 Dream 质量/费用与桌面/移动真机轮换验收未验，孤儿 Store 处置待裁定 | [2026-12-14-C025-context-dream-session-rotation-core.md](docs/features/2026-12-14-C025-context-dream-session-rotation-core.md) |
| Web 群聊创建、多成员对话与成员管理 | C161 已交付并合入 master（#61/PR #77，merge `30af290`）：新建群聊入口与创建弹窗（1–10 成员、防重/未知核对）、侧栏群聊徽记与折叠态入口、权威 speaker 多成员气泡与归档降级、`@成员` 补全与 mentions 发送、成员增删声明式全量与 OCC 冲突/未知核对、打断与零发言兜底、单聊零退化、桌面受限桥群聊路由保护；web 572/572 + 真实浏览器端到端 19/19 通过；真实云 Multiagent 联调未验（Windows 真实云群聊接力已随 C162 取证），Windows 真实窗口已由 C162 交付并验收（#62/PR #79），macOS 核验切片已合入（#63/PR #82，真机验收未执行） | [2026-12-14-C161-group-chat-web.md](docs/features/2026-12-14-C161-group-chat-web.md) |
| Android 群聊创建、多成员对话与成员管理 | C164 已交付并合入 master（#64/PR #75，merge `e237264`，含 F1–F4 真机缺陷修复链，终修复 `e834660`）：新建群聊入口/创建页、群聊徽记与成员数、speaker 成员头栏与 Coordinator 禁言防御、IME 安全 `@` 浮层与 mentions 去重、成员管理声明式增删与冲突/未知核对、GROUP_NO_MEMBER_REPLY 轮级提示、软键盘与初始锚定/终态滚底守护；mobile 497/497 + typecheck + Android 12 云手机真机 r5 全矩阵 PASS；iOS 适配切片已合入（#65/PR #81，原生验收未执行），其他 ROM 与合成-only 异常路径真机未验 | [2026-12-14-C164-group-chat-android.md](docs/features/2026-12-14-C164-group-chat-android.md) |
| Windows 桌面端群聊交互与真实窗口验收 | C162 已交付并合入 master（#62/PR #79，merge `9fea494`）：补齐 preload 具名表群聊四方法（createGroupBot/getGroupMembers/updateGroupMembers/checkGroupMembers，纯加法冻结桥接）、preload↔IPC 通道防漂移断言与 vm 真实 preload 全链路回归；desktop 249/249 + build、web 576/576；Windows Server 2022 云电脑真实 Electron 窗口 E2E 全项 PASS（含首次真实云群聊多成员接力取证，成员互 @ 展示 PARTIAL）；零契约/共享核心改动，NSIS 安装包路径与消费者版 Windows 未验，macOS 核验切片已合入（#63/PR #82，真机验收未执行） | [2026-12-15-C162-group-chat-windows.md](docs/features/2026-12-15-C162-group-chat-windows.md) |
| macOS 桌面端群聊核验切片 | C163 切片已交付并合入 master（#63/PR #82，merge `58fb56d`）：macOS 群聊适配面（IPC 四方法/speaker 校验、preload 桥接与 data-mac、mac 菜单、IME 守卫、流清理）代码级逐项核验均在位，零生产代码改动；补齐窗口级 closed→Dock activate 重建群聊清理回归（desktop 3 条）与 @ 弹窗 IME 组合确认 Enter 边界（web 1 条）；desktop 252/252 + web 577/577 + 双端构建通过，测试阶段 A1–A6 PASS；macOS 真机端到端验收未执行（人工裁定暂缓），C163 plan 保留跟踪剩余验收 | [2026-12-15-C163-group-chat-macos-slice.md](docs/features/2026-12-15-C163-group-chat-macos-slice.md) |
| iOS 群聊平台适配切片 | C165 切片已交付并合入 master（#65/PR #81，merge `e364ccc`）：CreateGroupScreen iOS-only KAV padding、MessageList `keyboardShouldPersistTaps="handled"`、成员浮层打开时收键盘，复用 C164 共享 RN 群聊 UI 零分叉、零契约/共享核心改动；mobile 505/505 + typecheck + CI 四端全绿；iOS 模拟器/真机端到端验收未执行（无 macOS/Xcode），Android 真机 tap 语义复验待补，C165 plan 保留跟踪剩余验收 | [2026-12-15-C165-group-chat-ios-slice.md](docs/features/2026-12-15-C165-group-chat-ios-slice.md) |
| Android Bot 分组折叠与展开 | Issue #78 已交付并合入 master（PR #80，merge `301d845`）：分组标题（含「未分组」）点击独立折叠/展开、▸/▾ 箭头 + 成员数 + a11y 状态、折叠态按 PAT sha256 scope 存独立 SQLite 偏好库（缓存重建不丢、杀进程恢复、读写失败静默降级默认展开）、残留 key 清理收窄至分页完结；mobile 516/516 + typecheck + Android 12 云手机真机 A01–A09 PASS；零契约/共享核心/云端改动，iOS 共享表现层随动、独立验收另立候选（尚未创建） | [2026-12-15-issue78-android-group-collapse.md](docs/features/2026-12-15-issue78-android-group-collapse.md) |
| Bot 绑定 QCA Vault 与会话注入共享核心 | C028 已交付并合入 master（#91/PR #97，merge `999a56f`）：Vaults/凭据元数据只读发现（完整分页 + 白名单脱敏，秘密字段彻底剥离）、Bot `vaultIds` 云端绑定（metadata 键 `qoderbot_vault_ids_v1`，≤20 个且 ≤512 码点，OCC/互斥/未知只读核对不重放/幂等清空）、新 Session 双路径注入 `vault_ids`（含 C025 轮换新鲜读取，既有 Session 零重建）、`VAULT_UNAVAILABLE` 降级、契约 v19 additive 与三端传输适配（桌面 IPC PRIVATE_KEYS 不降级）；合成上游 QA 真实 BFF 18/18 + 桌面 IPC 真实全链路 4/4 + CI 四端全绿；真实云 Vaults/Session 实效未验（须另行授权），五端 UI 归 C181–C185（#92–#96 候选），秘密/OAuth 边界归 A004/C009，MCP 绑定与 Deployment 透传留待后续专项 | [2026-12-16-C028-bot-vault-binding-core.md](docs/features/2026-12-16-C028-bot-vault-binding-core.md) |
| iOS 模拟器无签名构建流水线与编译取证 | D501 切片已合入 master（#83/PR #99，merge `4b89e1c`）：新增 ios-simulator-package.yml（workflow_dispatch、macos-latest、prebuild:ios → CocoaPods → xcodebuild iphonesimulator 无签名、产物取证断言 + artifact、best-effort 冷启动烟测），SKIP_BUNDLING 编译期修复闭环；真实 CI 构建与产物 QA 独立复核全项一致（universal fat、Hermes bundle、无 BFF 载荷）、SMOKE PASS、mobile 523/523 + typecheck；已合入，仅待最终态 macos-latest（arm64）首次 workflow_dispatch 全绿复核（D501 plan 保留跟踪），真机签名/分发待 D502、真机业务验收待 D503，不接入 release.yml | [2026-12-16-D501-ios-simulator-build.md](docs/features/2026-12-16-D501-ios-simulator-build.md) |

## 参考依据

QCA 与相关技术的公开资料入口统一见 [qca-ref.md](docs/qca-ref.md)，引用不代表本次重新验证云服务行为。
