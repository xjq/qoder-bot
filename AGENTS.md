# 项目开发指引

## 项目目标

QoderBot 的目标是基于 Qoder Cloud Agent 的云端能力，实现一个类似 Grok Bot 的产品，支持桌面端、Android 和 iOS 三端。桌面平台分别验证 Windows/macOS；三端支持是产品目标，不代表当前所有平台已完成实现或通过安装、运行及视觉验收。

首版范围是单用户聊天闭环：PAT 配置、Bot 列表/创建/归档、云 Session 与消息恢复、SSE 聊天、打断当前轮、默认环境准备、凭据/断网/归档异常提示及可验证的本地/Docker 运行。每个 Bot 对应独立 QCA Managed Agent，不是共享模板。

## 架构概览

云端是业务数据权威，服务器版保留 Web 前端、QCA Managed API 接入的 Node BFF 与可重建 SQLite 缓存，不采用 Forward identity。桌面独立客户端以受限 IPC 访问受信任业务层；Android 客户端以 Expo 应用入口和 App 内业务层直连 QCA（合成测试、类型检查与 Release APK 构建通过，Android 16 真机安装及启动闪退修复已核对，完整交互和真实云未验）；iOS 共享移动表现层与业务层但尚未单独实施或验收。三端目标不代表均已通过原生安装与运行。

已确认的跨平台目标是：服务器版保持前后端架构，Windows/macOS 经受限 IPC 使用 Electron 内受信任业务层，Android/iOS 使用 App 内业务层；客户端各自直连 QCA、维护本地缓存与受保护凭据，不依赖服务器版或电脑。共用核心、平台适配与阶段验收见[服务器版与独立客户端架构](docs/features/2026-11-30-multi-platform-architecture.md)。本轮仅文档，不授权实施、凭据迁移或部署变更；功能定位仍见对应文档和各端开发说明。

## rules

- **需求与范围**：以本文件和 `docs/` 正式文档为依据，原交接文档与两份根级实施计划不再使用。按功能索引选读，不全量加载，不顺带扩展另一端或业务范围；政策与实现冲突时报告，不擅自改设计。本文件只维护总览、全局规则与索引，完整功能规则保留在对应文档。
- **接口唯一来源**：[api-contract.md](docs/api-contract.md) 是 HTTP/SSE 契约唯一文档来源；改变请求、响应、错误码或事件格式时同步该契约、调用端与各端独立 fixture。其它文档引用而不维护副本，不用兼容分支掩盖不一致。
- **功能文档**：`docs/features/` 文档使用 `YYYY-MM-DD-功能名.md` 日期前缀，正文开头注明日期；目标、行为、验收及实现定位按对应文档执行，不在根指引重复维护。`docs/plans/` 只保留真正的实施计划（任务分解与检查点），不作为功能规则来源。
- **运行时与依赖**：使用 Node.js 24 且至少 24.15，先确认 `node --version`，不修改系统运行时绕过检查；移动依赖不支持 Node 25，桌面打包要求主版本 24。各模块独立维护依赖与锁文件，只安装任务涉及模块，不假定根级 workspace 或统一脚本。
- **前后端隔离**：Web 与当前桌面 UI 只访问既定 BFF，不直接调用 QCA、导入后端模块或读取 SQLite。目标桌面 UI 经受限 IPC、移动 UI 经 App 内业务入口访问受信任业务层，由该层访问 QCA、缓存和凭据，具体边界见跨平台架构文档；UI 仍不读取已保存 PAT 或直接操作 SQLite。消息按纯文本展示，头像只接受形状/颜色白名单，不执行云端 description 中的 HTML、SVG、CSS 或 URL；客户端独立运行不能由服务器版、电脑配对或 Relay 替代。
- **凭据安全**：服务器版及当前独立 BFF 保留已批准的明文 PAT 存储，具体保存与删除按[凭据持久化](docs/features/2026-11-29-credential-storage.md)执行；客户端目标采用系统保护存储，适配与迁移按跨平台架构文档，不能据此自动读取/迁移用户数据或改变服务器策略。浏览器不存储或回填 PAT，响应、日志、Git、镜像不得泄露凭据。明文不是加密，系统保护也不保证备份安全擦除；调试不得记录 PAT、Authorization、请求正文或原始云异常。
- **缓存与配置隔离**：缓存、恢复与断开按功能文档执行，不擅自改存储配置或安全权限，不以缓存确认云写成功或任务停止；配置切换必须隔离旧请求与回调，不能污染新凭据、数据库或视图。
- **新功能隔离**：每个新功能开始开发前必须创建独立 Git worktree 和专属功能分支，在该 worktree 内实现与验证；不直接在 `master` 或其它功能工作区开发，不覆盖既有未提交改动。创建 worktree 不授权自动提交、合并或清理用户分支与工作区。
- **合并批准**：开发与验证完成后提供变更说明和验证结果供用户审批；只有用户明确批准该功能合并后才能合入 `master`。批准开发或提交不等于批准合并，未经批准保持分支独立；合并批准也不自动授权推送或发布。
- **提交与日志**：仅在用户明确要求时提交、推送或发布。每次 commit（含纯文档、功能分支及合并 commit）提交前同步更新根 [CHANGELOG.md](CHANGELOG.md)，记录实际日期、主题、主要变更与验证结果，并随同提交；新记录倒序排列，未运行/未验证如实注明，未提交区不冒充已提交或已发布。历史可附已知哈希，当次用日期和主题标识，不猜自身哈希，不为回填哈希追加提交或 amend。
- **验证纪律**：按“失败测试 → 确认失败 → 最小实现 → 确认通过”推进，再运行受影响模块完整验证，不用测试数量代替需求覆盖。UI 修改须启动预览并实际操作，检查控制台与网络；单元测试、截图或安装包不能替代实际平台验收，Web 证据不能替代原生证据。设计目标、清单及历史记录不代表当前通过；缺少环境或授权时明确未验证，不降低三端完成标准。
- **参考资产**：`DS-Bot/` 是独立参考仓库，不在其中开发或修改，不带入其 DSH、用户数据、配对或 Relay 链路。复用须保留适用 LICENSE/NOTICE、来源哈希和改动归属，不混入参考工作区未提交内容。
- **生成产物**：不手改生成文件或打包副本，应修改源文件并重新生成；不更新目标截图掩盖还原差异。来源清单、生成命令和视觉细节见[Web 前端](docs/web.md#生成产物与视觉回归)；问题定位与证据入口见[服务器版](docs/server.md#定点验证与问题定位)、[Web 前端](docs/web.md#回归入口与证据定位)。修改上游调用时核对当前文档及本地测试，参考链接不代表本次重新验证云行为。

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
├── AGENTS.md               项目总览、rules、命令与功能索引
├── CHANGELOG.md            每次提交的变更与验证记录
├── compose.yaml            本地 Docker 联调配置
├── docs/
│   ├── api-contract.md     唯一 HTTP/SSE 接口契约（服务器版 BFF）
│   ├── core.md             跨端共享业务核心实现与回归定位
│   ├── server.md           服务器版 BFF 入口、凭据、部署与回归定位
│   ├── web.md              Web 前端实现与历史验收证据
│   ├── desktop.md          桌面端壳、IPC 与运行时
│   ├── mobile.md           移动端 App 内业务层与原生适配
│   ├── features/           带日期前缀的独立功能需求与验收文档
│   └── plans/              真正的实施计划（任务分解与检查点）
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
├── mobile/                 Expo 移动客户端（Android 已接入业务层；iOS 共享表现层）
│   ├── src/                原生组件、屏幕、视觉数据与组件测试
│   └── visual/             移动视觉来源记录
├── scripts/                根级脚本目录，不作为统一运行入口
└── DS-Bot/                 独立第三方参考仓库，不纳入本项目版本控制
```

## 文档入口

本文件是项目总览、rules 与功能索引。实现与回归定位按共用层与各端分列：[共享业务核心](docs/core.md)描述跨端共用的上游适配、模块职责、实现机制与回归定位；[服务器版](docs/server.md)描述 BFF 入口、凭据存储、部署与回归定位；[Web 前端](docs/web.md)、[桌面端](docs/desktop.md)、[移动端](docs/mobile.md)分别描述各端实现、平台适配和历史证据。各功能说明见下表，[接口契约](docs/api-contract.md)集中维护 HTTP/SSE 格式，只覆盖服务器版 BFF，桌面 IPC 与移动 App 内业务层不走该契约。

## 功能点文档

| 功能点 | 范围 | 文档 |
|---|---|---|
| 服务器版与独立客户端架构 | 保留前后端部署版，共用核心、桌面 IPC、移动 App 内业务层及分别验收 | [2026-11-30-multi-platform-architecture.md](docs/features/2026-11-30-multi-platform-architecture.md) |
| PAT 配置与更新 | 候选验证、同步、激活及更新失败隔离 | [2026-11-29-pat-configuration.md](docs/features/2026-11-29-pat-configuration.md) |
| 凭据持久化 | 当前单例明文保存、安全删除及泄露边界 | [2026-11-29-credential-storage.md](docs/features/2026-11-29-credential-storage.md) |
| 启动自动恢复 | 普通退出保留、只读恢复、等待与失败重试 | [2026-11-29-startup-recovery.md](docs/features/2026-11-29-startup-recovery.md) |
| 主动断开连接 | 删除当前凭据、清视图、保留缓存与云资源 | [2026-11-29-disconnect.md](docs/features/2026-11-29-disconnect.md) |
| 缓存与云端同步 | 每 PAT 隔离、完整分页、云优先与 stale 只读 | [2026-11-29-cache-sync.md](docs/features/2026-11-29-cache-sync.md) |
| Bot 列表与切换 | 可见未归档 Agent、分页刷新与切换隔离 | [2026-11-29-bot-list.md](docs/features/2026-11-29-bot-list.md) |
| Bot 创建 | 名字创建、操作 ID、防重复及结果核对 | [2026-11-29-bot-creation.md](docs/features/2026-11-29-bot-creation.md) |
| Bot 分组 | 描述共享、菜单/拖动移动、无空组及版本冲突核对 | [2026-11-29-bot-groups.md](docs/features/2026-11-29-bot-groups.md) |
| 固定提示词 | 既定正文、字面插名及隐藏编辑入口 | [2026-11-29-system-prompt.md](docs/features/2026-11-29-system-prompt.md) |
| 默认模型与上下文 | 后端 auto/1M 配置、目录档位校验与禁止降级 | [2026-11-29-default-model.md](docs/features/2026-11-29-default-model.md) |
| 头像选择与恢复 | 形状/颜色白名单、description 存储与受控渲染 | [2026-11-29-avatar.md](docs/features/2026-11-29-avatar.md) |
| 会话复用与开始 | 倒序分页复用、显式创建与旧环境保留 | [2026-11-29-session-lifecycle.md](docs/features/2026-11-29-session-lifecycle.md) |
| 消息历史与分页 | 云权威历史、完整事件 ID、顺序与缓存恢复 | [2026-11-29-message-history.md](docs/features/2026-11-29-message-history.md) |
| SSE 聊天与重连 | 安全发送、增量展示、最终消息与断线补齐 | [2026-11-29-sse-chat.md](docs/features/2026-11-29-sse-chat.md) |
| 文件上传 | 图片 base64 随消息、文件上传挂载、气泡渲染与缓存元数据 | [2026-11-29-file-upload.md](docs/features/2026-11-29-file-upload.md) |
| 桌面客户端文件上传 | 附件分块暂存 IPC、共享核心编排复用与桌面附件入口 | [2026-12-03-desktop-file-upload.md](docs/features/2026-12-03-desktop-file-upload.md) |
| 非安全上下文 UUID 回退与错误边界 | 公网 HTTP 操作 ID 回退、顶层渲染异常降级 | [2026-12-03-nonsecure-context-uuid.md](docs/features/2026-12-03-nonsecure-context-uuid.md) |
| 打断当前轮 | 用户取消、真实停止确认与同会话继续 | [2026-11-29-cancel-turn.md](docs/features/2026-11-29-cancel-turn.md) |
| Bot 归档 | 二次确认、全部活动检查、保留历史与未知结果 | [2026-11-29-bot-archive.md](docs/features/2026-11-29-bot-archive.md) |
| 默认环境准备 | qoder-bot-env 查找、缺失创建与只读恢复边界 | [2026-11-29-default-environment.md](docs/features/2026-11-29-default-environment.md) |
| 异常提示与配置隔离 | 脱敏、revision/changeId、旧回调与写入核对 | [2026-11-29-error-isolation.md](docs/features/2026-11-29-error-isolation.md) |
| 桌面端 | Windows/macOS 当前 BFF 链路、目标受限 IPC 与独立平台验收 | [2026-11-29-desktop.md](docs/features/2026-11-29-desktop.md) |
| Android/iOS 移动端 | App 内业务层、原生适配、[本机编译与排障经验](docs/features/2026-11-29-android-ios.md#android-本机编译与排障经验2026-12-02)及两平台分别验收 | [2026-11-29-android-ios.md](docs/features/2026-11-29-android-ios.md) |
| 本地运行与 Docker | 代理、SSE、server-only 缓存卷及部署验收 | [2026-11-29-local-docker.md](docs/features/2026-11-29-local-docker.md) |

## 参考依据

以下为设计采用的公开资料入口，不代表本次重新验证云服务行为。

- [QCA 认证](https://docs.qoder.com/zh/cloud-agents/api/conventions/authentication)
- [Agent 创建](https://docs.qoder.com/cloud-agents/api/agents/create)、[模型目录](https://docs.qoder.com/cloud-agents/api/models/list)、[Agent 归档](https://docs.qoder.com/cloud-agents/api/agents/archive)
- [分页](https://docs.qoder.com/zh/cloud-agents/api/conventions/pagination)、[Session 创建](https://docs.qoder.com/cloud-agents/api/sessions/create)、[历史事件](https://docs.qoder.com/zh/cloud-agents/api/sessions/events/list)
- [SSE](https://docs.qoder.com/cloud-agents/api/sessions/events/stream)、[首次连接行为变更](https://docs.qoder.com/cloud-agents/sse-initial-connection-behavior-change)
- [环境创建](https://docs.qoder.com/cloud-agents/api/environments/create)、[环境列表](https://docs.qoder.com/cloud-agents/api/environments/list)、[取消会话](https://docs.qoder.com/cloud-agents/api/sessions/cancel)
- [Vite 代理](https://vite.dev/config/server-options.html#server-proxy)、[React effect cleanup](https://react.dev/reference/react/useEffect)、[Fetch 流](https://developer.mozilla.org/en-US/docs/Web/API/ReadableStreamDefaultReader/read)
- [Express 错误处理](https://expressjs.com/en/guide/error-handling/)、[Express 5 迁移](https://expressjs.com/en/guide/migrating-5/)
