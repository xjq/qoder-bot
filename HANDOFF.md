# QoderBot 项目交接文档

> 本文档面向接手开发者，完整记录项目背景、架构决策、已验证事实、当前状态和待办事项。

---

## 1. 项目定位

**QoderBot** 是一个基于 **Qoder Cloud Agents (qca)** 的云端 Bot 助手，UI 仿 DS-Bot。

核心特征：
- **每个 Bot = qca 云端一个独立 Managed Agent**（不是共享模板）
- **会话历史在云端累积**：同一 Bot 复用同一 session，重连可见历史
- **本地不持久化任何数据**：执行、会话、记忆全在 qca 云端
- **PAT 由用户在前端填写**，后端进程内存持有（不落盘、不下发前端）
- **单用户模式**（当前设计）

---

## 2. 架构总览

```
[浏览器前端 React] ──/api──> [Node 薄后端(持 PAT, 代理 qca)] ──> [qca Managed 云]
                                                                   每个 Bot = 一个 agent
                                                                   会话历史在云端累积
```

### 技术栈
- **前端**：React + Vite，仿 ds-bot 的 `--bt-*` 视觉 token 系统
- **后端**：Node.js + Express，薄代理层
- **qca 接入**：Managed Mode，国际站 `https://api.qoder.com/api/v1/cloud`
- **部署**：本地运行（`npm start` + `npm run dev`），Docker 配置已有但未验证

### 目录结构
```
qoderbot/
├── server/              薄后端（真实 qca Managed 代理）
│   ├── package.json
│   ├── package-lock.json
│   └── server.mjs       主服务文件
├── web/                 前端（React + Vite，仿 ds-bot UI）
│   ├── package.json
│   ├── vite.config.js   /api 代理到 :4000
│   ├── index.html
│   └── src/
│       ├── main.jsx     入口
│       ├── App.jsx      根组件
│       ├── Chat.jsx     核心对话组件（含 PAT 配置界面）
│       ├── sse.js       SSE 流解析工具
│       └── styles.css   样式（ds-bot 视觉 token）
├── docker/              nginx 配置 + entrypoint（未验证）
├── docs/
│   ├── data-model.md    数据模型与接口设计
│   └── HANDOFF.md       本文档
├── Dockerfile           多阶段构建（未验证）
├── compose.yaml         Docker Compose（未验证）
└── README.md            项目说明
```

---

## 3. 关键架构决策与验证结果

### 3.1 为什么选 Managed Mode 而非 Forward Mode

| 维度 | Forward Mode | Managed Mode（已选） |
|---|---|---|
| 适用场景 | SaaS 多用户身份隔离 | 自主掌控 Agent 形态 |
| 资源路径 | `/api/v1/forward/*` | `/api/v1/cloud/*` |
| 身份隔离 | 内建 identity | 需自建 |
| Bot 粒度 | 多用户共享 template | 每 Bot 独立 agent |

**选择原因**：用户需求是"每个 Bot 一个独立 agent，重连看历史"，这要求每个 Bot 有自己的 agent 定义和会话历史池，Forward 的 template 复用模式不满足。

**已验证**：用户 PAT 同时支持 Forward 和 Managed（Forward 路径 `/api/v1/forward/*`，Managed 路径 `/api/v1/cloud/*`）。

### 3.2 会话历史累积（B 语义）已验证

**验证方法**：创建 Managed session → 第一轮让 agent 记住秘密 → 第二轮复用同一 session 询问 → agent 准确回忆。

**结论**：qca Managed session 天然支持历史累积，无需额外实现。同一 session_id 多次发消息，agent 记得之前内容。

### 3.3 PAT 安全边界

- PAT **绝不写盘、不入库、不进 git、不下发前端**
- 用户在前端填写 → POST `/api/config` → 存后端进程内存变量
- 后端重启后 PAT 丢失，需重新填写（符合"本地不持久化"原则）
- 所有 qca 调用由后端发起，前端只负责 UI

### 3.4 qca API 关键端点（已验证可用）

| 操作 | 端点 | 方法 | Body |
|---|---|---|---|
| 列 agents | `/cloud/agents` | GET | - |
| 建 agent | `/cloud/agents` | POST | `{name, model, system, tools}` |
| 建 session | `/cloud/sessions` | POST | `{agent: "<agent_id>", environment_id}` |
| 发消息 | `/cloud/sessions/{id}/events` | POST | `{events:[{type:"user.message", content:[{type:"text", text}]}]}` |
| 事件历史 | `/cloud/sessions/{id}/events` | GET | - |
| SSE 流 | `/cloud/sessions/{id}/events/stream` | GET | Header: Accept: text/event-stream |
| 归档 session | `/cloud/sessions/{id}/archive` | POST | - |
| 归档 agent | `/cloud/agents/{id}/archive` | POST | - |

**注意**：建 session 的字段名是 `agent`（字符串），不是 `agent_id`。

### 3.5 SSE 事件结构

qca Managed 默认 `incremental_streaming_enabled: false`，SSE 流只返回 buffered 事件：
- `agent.message`：完整回复，`content: [{type: "text", text: "..."}]`
- `session.status_idle`：turn 结束
- `span.model_request_end`：模型调用完成
- `session.usage`：用量统计

若启用增量流式，还会有 `event_start` + `event_delta` 序列。前端代码已兼容两种模式。

---

## 4. 当前状态与已知问题

### 4.1 已完成
- ✅ 后端真实 qca Managed 接入（列 bots、取会话、发消息、SSE 透传）
- ✅ 前端多 Bot 侧栏 + 对话视图 + SSE 流式渲染
- ✅ PAT 配置界面（首次强制填 + 头部齿轮修改）
- ✅ 后端 `/api/config` 端点 + guardPat 守卫
- ✅ 端到端链路验证（后端 → qca → agent 回复 → SSE → 前端）
- ✅ 会话历史累积验证

### 4.2 未完成 / 待修复
- ⚠️ **本机运行时"配置失败 404"**：用户报告前端填 PAT 时收到 404。可能原因：
  1. 本机后端跑的是旧版 `server.mjs`（没有 `/api/config` 端点），需重启加载最新代码
  2. vite 代理未生效（确认用 `npm run dev` 而非直接打开 build 产物）
- ⚠️ **Docker 未验证**：Dockerfile/compose/nginx 配置已写好，但因运行环境无 docker 权限未能构建测试
- ⚠️ **C（独立长期记忆）未实现**：当前只有 B（session 累积历史），ds-bot 风格的 `bot_remember`/`bot_recall` 跨会话记忆尚未做
- ⚠️ **新建 Bot 功能未在前端暴露**：后端 `POST /api/bots` 已实现，但前端没有"新建 Bot"按钮

### 4.3 启动方式

```bash
# 后端（端口 4000）
cd server && npm install && npm start

# 前端（端口 5173，另开终端）
cd web && npm install && npm run dev

# 浏览器打开 http://localhost:5173
```

首次打开会显示"连接 Qoder Cloud Agent"页面，填写 qca PAT 后即可使用。

---

## 5. 数据模型映射

| QoderBot 概念 | qca Managed 对应 | 说明 |
|---|---|---|
| Bot | Agent (`/cloud/agents`) | 每个 Bot 一个独立 agent |
| Bot 会话 | Session (`/cloud/sessions`) | 复用同一 session 累积历史 |
| 消息 | Event (`user.message` / `agent.message`) | SSE 流式传输 |
| 环境 | Environment (`/cloud/environments`) | 默认用 `env_00mwoc5r8j475ygyv3bf`（Default） |
| 用户身份 | 无（单用户，PAT 即身份） | 不做多用户隔离 |

详细字段定义见 [data-model.md](./data-model.md)。

---

## 6. 后续开发建议

### 优先级高
1. **修复本机 404 问题**：确认 `server.mjs` 是最新版，重启后端
2. **验证 Docker 构建**：在有 docker 权限的环境跑 `docker compose up --build`
3. **前端加"新建 Bot"入口**：调用 `POST /api/bots`

### 优先级中
4. **实现 C（独立长期记忆）**：参考 ds-bot 的 `bot_remember`/`bot_recall`，可用 qca memory store 或 agent system prompt 自管理
5. **SSE 增量流式**：若需要更实时的打字效果，研究如何启用 qca 的 `incremental_streaming_enabled`
6. **错误处理增强**：PAT 无效、网络断开、session 归档等场景的用户提示

### 优先级低
7. **多用户支持**：若需从单用户扩展，考虑 Forward Mode 的 identity 体系或自建账号层
8. **UI 细节打磨**：暗色主题切换、消息时间戳、Markdown 渲染等

---

## 7. 凭证与安全提醒

- **qca PAT 是云账户总钥匙**，绝不可提交到 git、写入文件、或下发前端
- 本项目使用 `$DSH_SECRET_QODER_PAT` 环境变量（DS-Harness 秘密管理）或前端填写（存后端内存）
- 测试用的探测资源（agent/session）应定期清理，避免账户污染
- 用户账户现有 20 个 Managed agent（`qoderbot-ddd-*`、`qoderbot-assistant-*` 等），均为历史开发遗留

---

## 8. 参考资料

- [qca 国际站文档](https://docs.qoder.com/zh/cloud-agents/overview)
- [qca Managed API 参考](https://docs.qoder.com/zh/cloud-agents/api/agents/list)
- [qca SSE 事件流](https://docs.qoder.com/zh/cloud-agents/api/sessions/events/overview)
- [DS-Bot 源码](https://github.com/Fei2411/DS-Bot)（UI 参考）
- [qca-saas-bot-design 技能](skill://qca-saas-bot-design)（架构指导）

---

*文档生成时间：2026-11-27 · 最后更新：2026-11-27*
