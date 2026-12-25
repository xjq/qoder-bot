# 项目开发指引

## 项目目标

QoderBot 的目标是基于 Qoder Cloud Agent 的云端能力，实现一个类似 Grok Bot 的产品，覆盖 Web（服务器版）以及 Windows、macOS、Android、iOS 四个独立客户端。

## 架构概览

云端是业务数据权威。服务器版保留 Web 前端、QCA Managed API 接入的 Node BFF 与可重建 SQLite 缓存，不采用 Forward identity。四个独立客户端各自直连 QCA、维护本地缓存与受保护凭据，不依赖服务器版：Windows/macOS 经 Electron 受限 IPC 访问受信任业务层；Android/iOS 以 Expo 应用入口和 App 内业务层直连 QCA。各端当前实现进度与验收状态见对应端文档及[功能点索引](docs/features.md)。

## UI/UX 设计

界面视觉、动态主题、组件尺寸、响应式布局与动效规范统一参照以下设计文档，覆盖 Windows、macOS、Android、iOS 四个独立客户端及共用 React 表现层的服务器 Web：

- **跨平台设计系统**：[docs/design-system.md](docs/design-system.md)（专注控制台 `console` 视觉方向、设计原则、组件行为、响应式断点与动效规范）
- **设计 Token 定义**：[docs/design-tokens.json](docs/design-tokens.json)（颜色派生、间距、圆角、字号与动效时长的权威数值来源，默认配置 `console` / `cobalt`）
- **设计参考图**：[docs/design/console.png](docs/design/console.png)（专注控制台合成布局参考）
- **统一品牌资产**：[assets/](assets/)（跨端品牌图标与眨眼形象唯一权威源，经 [scripts/sync-assets.mjs](scripts/sync-assets.mjs) 同步至各端打包目录并由 CI 校验一致性）

上述规范作为跨端统一设计基线，各端界面落地与视觉改造按功能规划与 Issue 流程评审推进；业务语义与交互约束以对应功能文档为准。

## 功能规划

[docs/plans/](docs/plans/) 是未来功能规划入口

| 分类 | 目录 | Issue 标签 | 分支前缀 |
|---|---|---|---|
| 核心功能 | [core](docs/plans/core/) | `core` | `core/` |
| 辅助功能 | [auxiliary](docs/plans/auxiliary/) | `auxiliary` | `auxiliary/` |
| 界面美化 | [ui](docs/plans/ui/) | `ui` | `ui/` |
| 部署 | [deployment](docs/plans/deployment/) | `deployment` | `deployment/` |

**Web 优先垂直闭环与彻底去依赖拆解**：每次收到新功能需求，先查阅[功能点索引](docs/features.md)，按需读取对应正式文档（`docs/features/`、唯一接口契约、各端开发说明）与对应代码，确认该功能与已有功能的关系——已完成、部分完成还是存在矛盾，并记录可复核证据；随后按以下铁律拆解：
- **优先建议网页端实现验证**：新功能**首先在网页端做成端到端垂直闭环**（`server/` 共享纯核心 + BFF HTTP/SSE 契约 + `web/` 前端界面 + 真实浏览器/部署验证），在单个可独立验证的需求内一次交付。共享业务逻辑仍须写在 `server/` 根级纯模块并遵守 `core-boundary.test.mjs` 边界，为后续四端复用打好基础；但本阶段**不提前开发 `desktop/` 或 `mobile/` 新功能适配**（仅保持四端既有 CI 绿灯兼容），也**不提前为 Windows / macOS / Android / iOS 批量生成 plan 或 Issue**。待网页端验证可用并合入 `master` 后，再由用户按需为其余四端另开新 Issue。
- **每个需求零前置依赖、可独立验证**：任何拟发布的需求/Issue 都必须**仅依赖当前 `master` 即可独立开发、独立验证、独立合入**，绝不发布依赖其他未合入需求/Issue 的任务（严禁再创建串联依赖链）。
  - 不得把单一网页功能横向拆成「纯核心无 UI」与「Web UI」两个串行需求；
  - 单个需求过大时，只按用户可独立体验的垂直子能力切分；若子切片 B 客观上依赖子切片 A 的代码或数据形态，则**仅先发布 A，待 A 合入 `master` 后再按需发布 B**；
  - 若依赖尚未证实的 QCA 外部能力，可先单独发布一次「能力取证」需求（产出证据文档并合入 `master`），**不同步提前发开发需求**，待取证合入后再发布 Web 开发需求；
  - Web 合入后用户为其余四端另开新 Issue 时，同样须保持活跃 Issue 零互赖：鉴于 Windows/macOS 共用 `desktop/`、Android/iOS 共用 `mobile/`，涉及共享端层改动时先分别独立落地 Windows（含 `desktop/` 桥接）与 Android（含 `mobile/` 共享层），合入 `master` 后再按需另开 macOS / iOS 新 Issue（若纯 Web 改动零 `desktop/` 桥接变更，则 Windows 与 macOS 无代码耦合）。

**分支命名**：功能开发应基于最新 `master` 创建独立功能分支（不在 `master` 上直接开发），分支名须与上述规划分类对应：
- **有规划编号**：`<分类>/<规划编号>-<简短描述>`，前缀取对应分类目录/标签名（`core/`、`auxiliary/`、`ui/`、`deployment/`），规划编号小写（例：`core/c028-bot-vault-binding`、`ui/u175-ios-bot-list-preview`、`deployment/d501-ios-simulator-build`）。
- **无对应规划编号**：用 Issue 编号代替规划编号，即 `<分类>/issue<编号>-<简短描述>`（例：`auxiliary/issue17-hide-menubar`、`ui/issue78-android-group-collapse`）。
- **纯文档归档 PR（例外）**：若需单独提 PR 做归档，使用 `docs/archive-<编号或issueN>-<简短描述>` 或 `chore/archive-<...>`（便于发版归档门禁识别跳过）。
- 分类标签缺失或与规划目录不一致时先确认归类，不自行任选前缀。

**功能归档**：确认功能已经完成后，从 `docs/plans/` 移入 `docs/features/`，并更新[功能点索引](docs/features.md)。

## 命令与运行边界

以下命令的执行位置为仓库根目录；各模块独立安装并维护锁文件。

| 模块 | 安装 | 验证 |
|---|---|---|
| 后端 | `npm --prefix server ci` | `npm --prefix server test` |
| Web | `npm --prefix web ci` | `npm --prefix web test -- --run`；`npm --prefix web run build` |
| 桌面 | `npm --prefix desktop ci` | `npm --prefix desktop test`；`npm --prefix desktop run build` |
| 移动端 | `npm --prefix mobile ci` | `npm --prefix mobile test -- --runInBand`；`npm --prefix mobile run typecheck` |

- 无真实云请求的 Web 预览：`npm --prefix web run dev:mock`。
- 本地联调：分别运行 `npm --prefix server start` 和 `npm --prefix web run dev`；Web 将 `/api` 原路径转发到 `127.0.0.1:4000`，浏览器地址以 Vite 启动输出为准。
- Docker 联调：`docker compose up --build` 使用根级 `compose.yaml` 与 `server/Dockerfile`、`web/Dockerfile`；Web 经 nginx 保留 `/api` 路径转发后端，宿主端口为 `127.0.0.1:8080`。
- 桌面启动：`npm --prefix desktop start`，先构建 Web 并准备运行时，再启动 Electron 桌面客户端。
- 品牌资产与设计 Token 同步校验：修改 `assets/brand/` 或 `docs/design-tokens.json` 后运行 `node scripts/sync-assets.mjs` 同步至各端（含 Web 主题运行时副本），运行 `node scripts/sync-assets.mjs --check` 校验无漂移（已纳入 `npm --prefix desktop test`）。

## 项目目录结构

仅列主要源码、文档及配置目录；省略 `.git/`、本地工具目录、依赖、日志和构建产物，路径相对仓库根目录。

```text
qoder-bot/
├── .github/
│   ├── actions/            复用复合 Action（桌面分发构建、Android 正式签名构建）
│   └── workflows/          CI、发版流水线与平台打包工作流
├── AGENTS.md               项目总览、功能规划、命令与文档入口
├── README.md               项目简介与快速开始
├── CHANGELOG.md            用户向变更日志，每次发版时更新
├── compose.yaml            本地 Docker 联调配置
├── assets/                 四端共享品牌与美术资产权威源（经 sync-assets.mjs 同步至各端）
│   ├── README.md           资产目录规范、同步映射与边界说明
│   └── brand/              品牌应用图标（svg/png/icns）与工作区眨眼形象（mascot-blink.svg）
├── docs/
│   ├── api-contract.md     唯一 HTTP/SSE 接口契约（服务器版 BFF）
│   ├── qca-ref.md          QCA 与相关技术的公开参考依据
│   ├── core.md             跨端共享业务核心实现与回归定位
│   ├── server.md           服务器版 BFF 入口、凭据、部署与回归定位
│   ├── web.md              Web 前端实现与历史验收证据
│   ├── desktop.md          桌面端壳、IPC 与运行时
│   ├── mobile.md           移动端 App 内业务层与原生适配
│   ├── features.md         已交付功能点索引与验收状态台账
│   ├── design-system.md    跨平台设计系统（专注控制台视觉与动效规范）
│   ├── design-tokens.json  设计 Token 数值与主题派生参数（设计基线）
│   ├── design/             专注控制台设计参考图（console.png）
│   ├── features/           带日期前缀的功能需求、验收文档与已完成的实施计划
│   └── plans/              未来候选功能：core、auxiliary、ui、deployment
├── server/                 跨端共享纯核心、Node 本地 BFF、QCA 接入与 SQLite 存储
│   ├── app.mjs             服务装配、配置恢复与请求上下文
│   ├── server.mjs          监听与退出入口
│   ├── *.mjs               跨端复用的纯业务核心模块（Bot/群聊/会话/记忆/Vault/定时任务/Markdown 等）
│   ├── routes/             本地 HTTP/SSE 路由
│   ├── test/               模拟上游与后端回归测试
│   └── Dockerfile          服务端容器镜像定义
├── web/                    React Web 界面及桌面承载
│   ├── src/                组件、API/SSE 适配、mock 与单元测试
│   ├── public/             静态公共资源
│   ├── scripts/            视觉来源生成与开发边界校验脚本
│   ├── visual/             固定来源夹具、目标场景与视觉证据
│   ├── licenses/           第三方视觉/资产许可声明
│   └── Dockerfile          Web 静态构建与 nginx 转发镜像（配合 nginx.conf）
├── desktop/                Electron 桌面壳、受限 IPC 与受信任业务运行层
│   ├── src/                主进程、preload、静态服务与运行时管理
│   ├── assets/             桌面应用图标等原生打包资源
│   ├── scripts/            桌面运行时准备与启动脚本
│   └── test/               运行层、打包集成、发版配置及 GUI 烟测
├── mobile/                 Expo 移动客户端（共享移动表现层与 App 内业务层）
│   ├── App.tsx             移动端应用入口（配合 app.json）
│   ├── src/                原生组件、屏幕、App 内业务层、更新与组件测试
│   ├── assets/             移动端应用图标与启动资源
│   ├── modules/            本地 Expo 原生模块（APK 证书指纹校验等）
│   ├── plugins/            Expo Config 插件（Android 安装权限配置等）
│   ├── visual/             移动视觉来源记录
│   └── licenses/           第三方视觉/资产许可声明
└── scripts/                发版门禁、变更日志提取、资产同步、CI 校验与能力探针脚本
    ├── check-release-archive.mjs  发版前文档死链与归档状态校验
    ├── extract-changelog.mjs      发版说明提取脚本
    ├── sync-assets.mjs            四端品牌资产同步与一致性校验脚本
    ├── ci/                 桌面更新 feed 校验等 CI 脚本
    └── probes/             QCA 云端能力取证探针脚本
```

## 文档入口

本文件是项目总览、开发规范与文档入口。已交付功能点清单、范围与验收状态统一维护在[功能点索引](docs/features.md)（按需检索，不常驻展开）。实现与回归定位按共用层与各端分列：[共享业务核心](docs/core.md)描述跨端共用的上游适配、模块职责、实现机制与回归定位；[服务器版](docs/server.md)描述 BFF 入口、凭据存储、部署与回归定位；[Web 前端](docs/web.md)、[桌面端](docs/desktop.md)、[移动端](docs/mobile.md)分别描述各端实现、平台适配和历史证据。[接口契约](docs/api-contract.md)集中维护 HTTP/SSE 格式，只覆盖服务器版 BFF，桌面 IPC 与移动 App 内业务层不走该契约。

QCA 与相关技术的公开资料入口统一见 [qca-ref.md](docs/qca-ref.md)
