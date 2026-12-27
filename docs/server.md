# 服务器版 BFF 开发与验收

## 1. 职责与权威来源

本文只维护服务器版 BFF 的实现细节、源码与回归定位及注明日期的验收证据，不另定义功能目标、行为或验收要求：

- 产品总览、全局约束与运行纪律见[开发指引](../AGENTS.md)；具体功能以各节链接的 `docs/features/2026-11-29-*.md` 为唯一来源。
- 请求、响应、错误码与事件格式只见[HTTP/SSE 契约 v10](./api-contract.md)。跨端共享的业务核心（runtime、缓存、上游适配、SSE 解析、发送与取消、归档守卫）见[共享业务核心](./core.md)，本文不重复维护。
- 界面与各端适配见[Web 前端](./web.md)、[桌面端](./desktop.md)、[移动端](./mobile.md)。桌面独立客户端不依赖本 BFF，移动 App 内业务层直连 QCA。
- 服务器版通过可注入的模拟上游独立验证；本文的源码说明、示例及回归索引不代表已执行或通过验收。

### 1.1 技术与层次

运行时版本与依赖安装边界见[开发指引](../AGENTS.md#命令与运行边界)。后端使用 JavaScript ESM `.mjs`、Express 5、原生 `fetch` / `AbortController` / 流和 `node:sqlite` 的 `DatabaseSync`；测试使用 `node:test`、`node:assert`、临时 SQLite 和 HTTP fixture。DatabaseSync 同步执行，仅用短事务，网络等待必须在事务外；数据库 API 变更需核对实际运行时支持，不静默更换数据库。

| 入口 | 职责与边界 |
| --- | --- |
| [server.mjs](../server/server.mjs) | 监听、SIGINT/SIGTERM 与普通 shutdown；退出关闭连接但保留 PAT 和业务文件。 |
| [app.mjs](../server/app.mjs) | `createApp({ fetchImpl, baseUrl, allowedOrigins, cacheDir })` 组装 Express、业务上下文、配置恢复及错误处理中间件；导入模块不监听。测试注入模拟 fetch 和专用目录。 |
| [credential-store.mjs](../server/credential-store.mjs) | `createCredentialStore` 读取、同步保存、删除当前单例明文 PAT；失败脱敏。 |
| [sse.mjs](../server/sse.mjs) | 只负责 HTTP 写入、背压、握手、错误及连接清理；解析与归一化由 [stream.mjs](../server/stream.mjs) 提供。 |
| [routes](../server/routes/)、[security.mjs](../server/security.mjs)、[errors.mjs](../server/errors.mjs) | 配置、环境、Bot、Session 路由；Host/Origin/写标记验证；脱敏错误与响应边界。2026-12-08 C019（Issue #29）：bots 路由新增 `GET /:botId/messages` 合并时间线入口，`GET /:botId/session` 语义改为最老可用会话（契约 v12）。2026-12-27 Issue #120（契约 v20）：新增 [routes/models.mjs](../server/routes/models.mjs) 的 `GET /api/models` 只读模型目录。 |
| [test/helpers.mjs](../server/test/helpers.mjs) | `withApp`、`withServer`、`listenFetchSafe`、合成云对象与可控上游；只清理自己创建的测试目录。 |

跨端共用的业务模块表见[共享业务核心 §1.1](./core.md#11-跨端共用模块)。

## 2. 凭据存储与本地访问边界

功能与安全要求见[PAT 配置](./features/2026-11-29-pat-configuration.md)、[凭据存储](./features/2026-11-29-credential-storage.md)、[启动恢复](./features/2026-11-29-startup-recovery.md)、[主动断开](./features/2026-11-29-disconnect.md)及[异常隔离](./features/2026-11-29-error-isolation.md)。

### 2.1 明文单例凭据

- `credential-store.mjs` 独立提供 `read/save/remove`，落实单例表、参数绑定和 `secure_delete`；明文风险、泄露边界及删除保证仅见凭据存储功能文档。
- 候选激活、代次与上下文隔离由共享核心实现，见[共享业务核心 §2](./core.md#2-配置代次与请求上下文)；服务器版只在 `activate` 时同步调用注入的 `credentials.save(pat)`。
- 服务器版保留已批准的明文 PAT 存储；客户端目标采用系统保护存储，见[桌面端](./desktop.md)、[移动端](./mobile.md)。不能据此自动读取或迁移用户数据。

### 2.2 本地访问边界

默认 `HOST=127.0.0.1`、`PORT=4000`。保持 Host/Origin 白名单与写请求 `application/json`、`X-QoderBot-Client` 检查，不为联调绕过校验。部署中即使绑定 `0.0.0.0`，也不能据此取消本地访问政策。

Express 5 async 路由拒绝交给错误中间件。普通 HTTP 错误返回契约 JSON；SSE 响应头写出后不能再次发送 JSON，使用流内脱敏错误或关闭连接。日志不记录请求 body、Authorization、PAT、指纹或完整云异常。

## 3. SSE HTTP 适配与连接生命周期

行为及验收见[SSE 聊天](./features/2026-11-29-sse-chat.md)、[消息历史](./features/2026-11-29-message-history.md)；事件字段、握手与重连格式只见[接口契约](./api-contract.md)。解析、归一化与历史补齐由共享核心提供，见[共享业务核心 §6](./core.md#6-sse-解析与历史窗口)；本节只描述 HTTP 侧写入与连接管理。

- `res.write` 返回 false 时等待 drain/close 再继续读取，不无限累积。当前实现有 1 MiB 缓冲及 4096 项状态计数限制；维护时保留限额与边界回归，不靠扩大无界内存掩盖问题。
- 以 `res.close` 而不是请求 body 完成作为客户端断开依据；关闭后取消 reader/controller，清理定时器、监听和 Bot 流登记。
- HTTP 401/404 等建连失败保持 JSON；写头后的错误脱敏为流内事件或关闭流。上游结束时关闭本地连接，让前端按契约重连。
- idle 仅结束当前轮，保持 SSE；心跳间隔 15 秒。终止/归档停止重连；归档确认后仅向目标 Bot 本地订阅通知 `BOT_ARCHIVED` 并关闭，不取消云任务。
- 缓存告警包装 `context.cacheWarning`：写头前传原告警头，写头后由 `flushWarning` 输出脱敏流内告警；落盘失败仍转发云消息。

## 4. 测试隔离与部署实现

### 4.1 测试装配与清理

常规安装、运行及验证命令见[命令与运行边界](../AGENTS.md#命令与运行边界)，测试与授权纪律见[开发指引](../AGENTS.md#开发规范)。后端独有文件监听脚本见 [server/package.json](../server/package.json)，从仓库根目录运行：

```sh
npm --prefix server run dev
```

该脚本执行 `node --watch server.mjs`，仍会读取配置目录已存 PAT；隔离启动要求见[本地与 Docker](./features/2026-11-29-local-docker.md)，不能以文件监听绕过凭据恢复边界。

### 定点验证与问题定位

仓库根目录执行取消控制回归：

```sh
node --test server/test/cancel-chat.test.mjs
```

以脱敏错误码、请求 revision、Bot/Session ID 和测试输出关联请求；错误映射见 [errors.mjs](../server/errors.mjs)，上下文隔离见 [app.mjs](../server/app.mjs)、[config-store.mjs](../server/config-store.mjs)。SSE 定位入口为 [sse.test.mjs](../server/test/sse.test.mjs)、[sse-limits.test.mjs](../server/test/sse-limits.test.mjs) 与 [integration.test.mjs](../server/test/integration.test.mjs)。其它功能回归按[共享业务核心 §8](./core.md#8-回归覆盖与验收证据)定位。

[helpers.mjs](../server/test/helpers.mjs) 的 `withApp` 创建专用 mkdtemp 并注入 mock fetch/cacheDir；`withServer` finally 先调用 `app.locals.shutdown`，再 `closeAllConnections` / 等待 server.close，外层 finally 才删除自己创建的目录。`listenFetchSafe` 校验并选择 49152–65535 动态端口，避开 Fetch 禁用端口。测试不应将 options 覆盖成用户目录或真实上游。

脱敏配置断言示例（置于 server/test 的测试文件）：

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { withApp, mockCloud, api } from './helpers.mjs';

test('无已存凭据只返回公开配置状态', async () => {
  await withApp(mockCloud(), async origin => {
    const { status, data } = await api(origin, '/api/config');
    assert.equal(status, 200);
    assert.equal(data.configured, false);
    assert.equal(typeof data.revision, 'string');
    assert.deepEqual(data.sync, { status: 'none', lastSyncedAt: null });
    assert.deepEqual(Object.keys(data).sort(), ['configured', 'revision', 'sync']);
  });
});
```

### 4.2 API 镜像与持久化

共享 Compose、代理与运行验收要求见[本地与 Docker](./features/2026-11-29-local-docker.md)。后端镜像入口为 [server/Dockerfile](../server/Dockerfile) 与 [server/.dockerignore](../server/.dockerignore)：`node:24-slim`、`npm ci --omit=dev`、`USER node`；内部 `HOST=0.0.0.0`、端口 4000、`QODERBOT_CACHE_DIR=/data/cache/pats`。镜像构建时准备 node 用户可写目录，不为本机验收擅改系统权限。

已按当前源码核对的 Dockerfile 复制清单是：

```dockerfile
COPY package.json package-lock.json ./
COPY --chown=node:node *.mjs ./
COPY --chown=node:node routes/ ./routes/
```

保持源码复制而非 node_modules/test/用户数据复制；.dockerignore 排除 `.env`、日志、SQLite/db/wal/shm 及 cache/data。运行时存储只沿用现有 server-only 卷，凭据不进入镜像或经新增文件/环境变量注入；完整泄露边界见[凭据存储](./features/2026-11-29-credential-storage.md)。

以下为供获准环境使用的命令，不表示已运行验证：

```sh
docker build -t qoderbot-server ./server
docker run --rm -p 127.0.0.1:4000:4000 -v qoderbot-cache:/data/cache qoderbot-server
```

上例 `qoderbot-cache` 可能已有用户数据，运行会触发凭据恢复，不是自动测试命令。容器恢复证据必须来自事先确认的独立合成测试卷及模拟上游；卷清理、权限与引擎边界按[本地与 Docker](./features/2026-11-29-local-docker.md)执行。

[compose.yaml](../compose.yaml) 的 server 独立 build context 与 `/data/cache` 挂载应保持 server-only，Web 不读取后端存储；API 镜像可独立验证，不依赖前端启动。共享端口、代理及 Compose 命令不在本文复制。

### 4.3 联调证据边界

联调步骤和接受标准按[本地与 Docker](./features/2026-11-29-local-docker.md)、[启动恢复](./features/2026-11-29-startup-recovery.md)、[SSE 聊天](./features/2026-11-29-sse-chat.md)与[打断当前轮](./features/2026-11-29-cancel-turn.md)执行；真实资源与费用授权及平台验收约束见[开发指引](../AGENTS.md)。

后端模拟验证仅证明本地适配与同进程守卫，不证明真实模型可用性、云停止、Managed 幂等期限或外部客户端原子性。Docker 需实际容器证据，跨端需各自平台证据；源码、fixture、历史记录与构建产物不能替代这些实测。

## 5. 回归覆盖与验收证据

服务器版与共享核心共用同一批 `server/test/` 回归入口，完整回归表见[共享业务核心 §8](./core.md#8-回归覆盖与验收证据)。本节只补充 HTTP 装配与部署侧关注点：

- HTTP 闭环与上下文隔离：[integration.test.mjs](../server/test/integration.test.mjs)、[revision-isolation.test.mjs](../server/test/revision-isolation.test.mjs)、[inflight-reconfiguration.test.mjs](../server/test/inflight-reconfiguration.test.mjs)、[headers.test.mjs](../server/test/headers.test.mjs)；镜像与卷不由这些测试证明。
- 安全边界：[security.test.mjs](../server/test/security.test.mjs)，覆盖 Host/Origin 白名单与写请求标记。
- SSE HTTP 限额与连接清理：[sse-limits.test.mjs](../server/test/sse-limits.test.mjs)，覆盖 drain/close 与 1 MiB/4096 限额。

验收证据须注明实际日期、命令、环境与结果；本文未提供本次的真实云、Docker 或平台通过证据。未运行项目按[开发指引](../AGENTS.md#开发规范)明确标为未验证。
