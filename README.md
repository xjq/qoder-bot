# QoderBot

基于 **Qoder Cloud Agent (QCA)** 云端能力构建的跨平台 AI 聊天客户端。配置个人 PAT 即可创建和管理专属云端 Bot，获得类似 Grok Bot 的多端对话体验。

## 项目特色

- **全端覆盖、各自直连**：同时覆盖 **Web/Docker 服务器版**、**桌面端（Windows / macOS）** 与 **移动端（Android / iOS）**。桌面端与移动端各自内置业务层直连 QCA，不依赖电脑在线或中转服务器；同时保留服务器版满足自托管需求。
- **共享核心 + 原生适配 + 多端无缝接力**：跨端共享同一套业务核心与同步规则，云端作为唯一数据权威——同一 PAT 在任意端登录即可无感同步 Bot、分组与完整历史；同时兼顾各端原生体验（桌面受限 IPC 与应用内更新、移动端 App 内直连与原生交互）。
- **一 Bot 一云端 Agent**：每个 Bot 对应独立的 QCA Managed Agent（而非共享提示词模板），支持分组、自定义头像与归档隔离，本地以按 PAT 隔离的可重建 SQLite 缓存加速。
- **完整流式聊天闭环**：
  - **多会话合并时间线**：同一 Bot 下的多个云端会话按时间顺序无感合并展示，历史不断裂。
  - **可靠流式交互**：SSE 增量输出、断线自动补齐、随时打断当前轮并在同会话继续。
  - **多模态与附件**：支持图片与文件上传（按钮、拖拽、粘贴），桌面端通过受限 IPC 分块暂存。
  - **对话创建定时任务**：支持在聊天中直接创建与管理云端定时任务（Managed Deployment 核心能力已就绪）。
- **轻量可验证**：支持无真实云请求的 Web Mock 预览、一键 Docker 联调，以及带哈希/签名校验的自动化发布与桌面应用内更新。

## 多端形态与现状

> 三端覆盖是产品目标，各端架构特色与当前验收进度如下：

| 平台 | 形态与特色 | 当前状态 |
|---|---|---|
| **服务器版 (Web + Docker)** | React Web + Node BFF + SQLite，开箱即用的自托管方案 | 可用（支持本地联调与 Docker 部署） |
| **Windows** | Electron 独立客户端，受限 IPC、隐藏默认菜单栏、支持应用内更新 | 可用（提供 NSIS 安装包与应用内更新） |
| **macOS** | Electron 独立客户端，适配原生菜单与 universal 更新通道 | 原生菜单、更新通道与打包流程已接入，真机验收待补 |
| **Android** | Expo 独立客户端，App 内直连 QCA、支持正式签名构建 | 业务层与正式签名构建就绪，完整交互与真机验收待补 |
| **iOS** | Expo 独立客户端，共享移动表现层与 App 内业务层 | 尚未独立实施与验收 |

## 快速开始

在仓库根目录执行（各模块独立维护依赖）：

```bash
# 1. 无云端依赖的 Web 界面预览（Mock 模式）
npm --prefix web ci
npm --prefix web run dev:mock

# 2. 本地前后端联调（需配置 QCA PAT）
npm --prefix server ci && npm --prefix server start
npm --prefix web run dev

# 3. Docker 一键运行（访问 http://127.0.0.1:8080）
docker compose up --build

# 4. 启动桌面端（Electron）
npm --prefix desktop ci
npm --prefix desktop start
```

> 也可直接前往 [GitHub Releases](https://github.com/xjq/qoder-bot/releases) 下载最新 Windows 安装包。

## 目录结构

```text
qoder-bot/
├── server/      Node BFF、QCA 接入与可重建 SQLite 缓存
├── web/         React Web 前端（同时承载桌面端界面）
├── desktop/     Electron 桌面壳、受限 IPC 与自动更新
├── mobile/      Expo 移动客户端（Android / iOS）
├── docs/        架构文档、接口契约（api-contract.md）、功能记录与规划
├── compose.yaml Docker 联调配置
└── CHANGELOG.md 版本变更日志
```

## 文档与开发

- [项目总览与开发规范](AGENTS.md)
- [版本变更日志](CHANGELOG.md)
- [跨平台架构设计](docs/features/2026-11-30-multi-platform-architecture.md)
- [服务器版 HTTP/SSE 接口契约](docs/api-contract.md)
