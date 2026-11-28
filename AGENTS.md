# 项目开发指引

## 命令与运行边界

以下命令从仓库根目录执行。使用 Node.js 24，版本至少 24.15；移动依赖不支持 Node 25，桌面打包也检查主版本必须为 24。先确认 `node --version`，不要修改系统运行时来绕过版本检查。

本仓库没有根级 npm workspace 或统一脚本，各目录独立安装并维护锁文件；只安装任务涉及的模块。桌面运行依赖已安装的 server 和 web。

| 模块 | 安装 | 验证 |
|---|---|---|
| 后端 | `npm --prefix server ci` | `npm --prefix server test` |
| Web | `npm --prefix web ci` | `npm --prefix web test -- --run`；`npm --prefix web run build` |
| 桌面 | `npm --prefix desktop ci` | `npm --prefix desktop test`；`npm --prefix desktop run build` |
| 移动表现层 | `npm --prefix mobile ci` | `npm --prefix mobile test -- --runInBand`；`npm --prefix mobile run typecheck` |

- 无真实云请求的 Web 预览：`npm --prefix web run dev:mock`。mock 未拦截的 `/api` 请求会失败，不转发真实后端。
- 本地联调：分别运行 `npm --prefix server start` 和 `npm --prefix web run dev`；Web 将 `/api` 原路径转发到 `127.0.0.1:4000`。
- 桌面启动：`npm --prefix desktop start`，会先构建 Web 并准备运行时，再启动独立后端；先停止本任务启动的开发服务，避免占用 4000/8080。桌面不会复用陌生的已运行后端。
- 桌面构建复制当前平台的 Node 可执行文件；该 Node 发行目录必须包含 `LICENSE`。跨平台安装包需在对应平台验证，不能用一次 Windows 构建证明 macOS 可用。
- 移动目录的职责见 `mobile/package.json`：当前是原生视觉组件，不包含应用入口或后端传输。不要臆造 Expo 启动、构建或上线命令。

## 需求与接口的权威来源

- 后端任务读取 `BACKEND_PLAN.md`，界面及跨端任务读取 `FRONTEND_PLAN.md`。按任务边界修改；没有需求时不顺带实现另一端或扩展业务功能。
- 两份计划内嵌同一 HTTP/SSE 契约。改变请求、响应、错误码或事件格式时，同步两份契约、调用端与各端独立 fixture，不用兼容分支掩盖不一致。
- `HANDOFF.md` 是历史交接资料；计划中“编写时无源码”“未验证”等历史描述不代表当前工作区。先检查源码和可运行验证；政策与实现冲突时报告，不擅自改设计。
- UI 只访问本地 BFF，不直接调用 QCA、导入后端模块或读取 SQLite。消息按纯文本展示，头像只接受形状/颜色白名单，不能执行云端 description 中的 HTML、SVG、CSS 或 URL。

## 凭据、缓存与云副作用

- 用户已明确批准当前已验证 PAT 由后端统一明文保存至 `QODERBOT_CACHE_DIR/config.sqlite` 的单例 `credentials(id=1,pat TEXT)`，仅保留当前一条；验证、默认环境与元数据同步成功且凭据同步写入成功后才激活，写失败报 `CACHE_ERROR` 并保留旧配置。浏览器不存储或回填 PAT，不回传原文、片段、指纹或路径，不进入镜像、Git或日志；删除/替换使用 `PRAGMA secure_delete=ON`，无加密且不保证备份或已复制文件安全擦除。
- SQLite 是云业务数据的可重建缓存，每个 PAT 对应独立 SHA-256 文件，与凭据库分开；本机默认 `~/.qoderbot/cache/pats/`、桌面 `userData/cache/pats/`、Docker `/data/cache/pats/`（复用server-only卷），不改环境配置或安全权限。主动断开清内存、删凭据并关闭连接，删除失败不能返回204；正常退出保留 PAT 和聊天缓存。重启自动读取 PAT，只读云验证与元数据同步成功后生成新 revision 才启用业务缓存，不创建环境/Agent/Session或发送/取消/归档；GET config等待恢复（120秒上限），失败脱敏，临时失败保留 PAT 并可由后续GET重试，401删除失效 PAT；新POST/DELETE覆盖恢复，迟到回调不改磁盘或新库。指纹不是加密，历史可能含聊天明文。
- 云端优先刷新；仅临时故障可返回带 `cache.stale` 的缓存，不能用缓存绕过 401/403/404 或确认任务已停止。不要把失败分页当成资源删除。
- 配置切换隔离 `revision` 和数据库上下文；所有业务请求带 `X-QoderBot-Revision`。迟到请求不得写新库、清新 PAT 或更新新视图。
- 发送、创建、归档、取消结果未知时先核对云状态，不自动重发。Bot 删除是归档 Agent，运行中拒绝；删除不自动取消任务。关闭本地 SSE 也不等于停止云执行。
- 接入真实 PAT 会检查并可能创建 `qoder-bot-env`。真实联调、创建资源、取消或归档必须获得针对目标资源与云费用的明确授权；自动测试只能使用合成数据和模拟上游，不清理账号历史资源。
- 不提交、推送或发布，除非用户明确要求；不删除用户缓存、执行 `docker compose down -v` 或覆盖其他任务的未提交改动。

## 验证与定位问题

- 功能和修复按“失败测试 → 确认失败 → 最小实现 → 确认通过”推进。后端模拟上游入口与临时 SQLite/HTTP 工具在 `server/test/helpers.mjs`；复用 `withApp`、`withServer`、`listenFetchSafe`，不要指向用户缓存或使用未经检查的 Fetch 禁用端口。
- 后端定点验证：`node --test server/test/cancel-chat.test.mjs`。Web 定点验证：`npm --prefix web test -- --run src/test/api.test.js`。再运行受影响模块的完整验证；不要用测试数量代替需求覆盖。
- SSE 定位入口为 `server/test/sse.test.mjs`、`server/test/sse-limits.test.mjs` 和 `server/test/integration.test.mjs`。完整事件 ID、历史分页令牌与 delta 恢复锚点不能混用；不要按 ID 字典序排序，不能推进未完成 delta 的恢复游标。
- 调试以脱敏错误码、请求 revision、Bot/Session ID 和定点测试输出定位；不要添加打印 PAT、Authorization、请求正文或原始云异常的日志。
- UI 修改需启动对应预览并实际操作，检查控制台与网络；Web 截图不能代替原生安装运行验收。Docker、真实云或某个平台无法验证时明确说明，不宣称通过。

## 参考资产与生成产物

- `DS-Bot/` 是独立参考仓库，可能含用户未提交改动；不在其中实现本项目功能，也不把它的 DSH 引擎、用户数据、配对或 Relay 链路搬入本项目。
- 视觉来源与冻结版本以 `web/THIRD_PARTY_NOTICES.txt`、`web/visual/source.json`、`mobile/THIRD_PARTY_NOTICES.txt`、`mobile/visual/source.json` 为准。保留适用 LICENSE/NOTICE、来源哈希和改动归属；不从参考工作区未提交内容静默生成另一套基线。
- `web/visual/reference/` 中标为 generated 的文件由 `web/scripts/prepare-reference.mjs` 生成；修改生成器后运行 `npm --prefix web run prepare:reference` 与 `npm --prefix web run test:reference`，不要手工修生成文件。
- 视觉回归运行 `npm --prefix web run test:visual`；基线来自独立、固定来源的合成场景，不直接更新目标截图来掩盖还原差异。
- `desktop/build/` 的前端与运行时由 `desktop/scripts/prepare-runtime.mjs` 生成；修改源文件后重新构建，不手改打包副本。
