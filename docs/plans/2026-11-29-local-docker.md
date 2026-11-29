# 2026-11-29 本地与 Docker 运行

日期：2026-11-29。本文记录功能需求与验收要求，不代表已完成或已验证。

## 目标

提供可独立验证的本地 server/Web 联调与 Docker 运行，保持 /api 路径、SSE 实时性及 server-only 缓存隔离，不因启动或验收误读用户凭据、消耗云费用或删除数据。

## 行为与边界

- 使用 Node 24 且至少 24.15，模块独立安装与锁文件，只安装任务涉及模块，不修改系统运行时或安全权限。实际命令与运行约束见开发指引及后端/前端文档。
- 本机两个终端分别运行 `npm --prefix server start` 与 `npm --prefix web run dev`；Vite 将 /api 原路径转发到 127.0.0.1:4000，浏览器地址以启动输出为准，不改 Host/Origin 白名单迁就端口。
- 无真实云的 Web 预览使用既有 dev:mock；未拦截 /api 请求失败，不回退真实后端。server 默认启动会读取保存的 PAT，不能把默认用户目录启动当成无凭据测试。
- 生产 Web 使用既有 Dockerfile/nginx，不能依赖 Vite 代理。nginx 保留 /api 路径及原 Host，API 不 SPA fallback 到 HTML；SSE 关闭缓冲、缓存和 gzip，保留长读超时，后端暂不可达时 API 明确失败而静态 UI 可打开。
- 根 compose 使用 server/web 独立构建上下文，Web 宿主端口为 127.0.0.1:8080，server 仅内部 expose 4000。现有 qoderbot-cache 卷只挂 server 的 /data/cache，Web 不读凭据或业务库。
- 镜像保持 Node 24、非 root 与源码复制，排除用户数据库、日志、环境文件、缓存及测试产物；PAT 不写入镜像、compose、环境变量、Git 或日志，只在运行时既有后端存储边界保存。
- 正常重建保留凭据/业务文件，后端启动仅只读验证和元数据同步，新 revision 后启用业务。GET 恢复不创建环境/Agent/Session、不发送/取消/归档；已连接界面的显式环境 POST 另行区分。
- 主动断开删除本地 PAT、关闭连接并保留聊天缓存/云资源；删除失败不伪报成功，重启不再自动配置。禁止用 `docker compose down -v`、删除用户缓存或读取现有用户卷做验收。
- Docker 配置存在及历史记录不证明运行通过。缺引擎明确未验证，不擅自安装 Docker/系统依赖、修改权限或发布镜像；安装、真实联调、发布另获授权。

## 验收要求

- 自动化用合成身份、模拟上游、专用临时目录；容器需事先确认独立合成测试卷，不能使用可能已有用户数据的 qoderbot-cache。只清理自己创建的测试资源。
- 实际验证独立 server/Web 与 Compose 的 /api 原路径、JSON 响应/错误类型、API 不回 HTML、SSE 增量不缓冲及后端暂不可达时的明确错误；mock 网络零 QCA 请求。
- 核对卷仅 server 可见、镜像/compose/日志无凭据与用户数据库；正常重建只读恢复、新 revision、同 Session 历史，以及断开后重启未配置。
- 记录实际命令、环境与结果；Docker 未运行不能标通过。真实 PAT、环境/Agent/Session 创建、发送/取消/归档分别另获指定资源与云费用授权，发布独立授权。

## 关联文档

- [项目总览与开发指引](../../AGENTS.md)：首版运行目标、验证与授权。
- [接口契约](../api-contract.md)：代理应保留的 HTTP/SSE 行为；[后端开发](../backend.md) §8；[前端开发](../frontend.md) §9–10；[开发指引](../../AGENTS.md)。
- 定位入口：[Compose](../../compose.yaml)、[后端镜像](../../server/Dockerfile)、[Web 镜像](../../web/Dockerfile)、[nginx](../../web/nginx.conf)、[Vite](../../web/vite.config.js)。
- 配套功能：[凭据存储](./2026-11-29-credential-storage.md)、[启动恢复](./2026-11-29-startup-recovery.md)、[断开连接](./2026-11-29-disconnect.md)、[SSE 聊天](./2026-11-29-sse-chat.md)。
