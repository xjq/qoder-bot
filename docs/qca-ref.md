# QCA 与相关技术参考依据

以下为设计采用的公开资料入口，不代表本次重新验证云服务行为。

- [QCA 认证](https://docs.qoder.com/zh/cloud-agents/api/conventions/authentication)
- [Agent 创建](https://docs.qoder.com/cloud-agents/api/agents/create)、[模型目录](https://docs.qoder.com/cloud-agents/api/models/list)、[Agent 归档](https://docs.qoder.com/cloud-agents/api/agents/archive)
- [分页](https://docs.qoder.com/zh/cloud-agents/api/conventions/pagination)、[Session 创建](https://docs.qoder.com/cloud-agents/api/sessions/create)、[历史事件](https://docs.qoder.com/zh/cloud-agents/api/sessions/events/list)
- [SSE](https://docs.qoder.com/cloud-agents/api/sessions/events/stream)、[首次连接行为变更](https://docs.qoder.com/cloud-agents/sse-initial-connection-behavior-change)
- [环境创建](https://docs.qoder.com/cloud-agents/api/environments/create)、[环境列表](https://docs.qoder.com/cloud-agents/api/environments/list)、[取消会话](https://docs.qoder.com/cloud-agents/api/sessions/cancel)
- [Managed Agent Tools / Custom Tools](https://docs.qoder.com/cloud-agents/tools)、[Deployment 创建](https://docs.qoder.com/cloud-agents/api/deployments/create)、[更新](https://docs.qoder.com/cloud-agents/api/deployments/update)、[暂停](https://docs.qoder.com/cloud-agents/api/deployments/pause)、[恢复](https://docs.qoder.com/cloud-agents/api/deployments/unpause)及[归档](https://docs.qoder.com/cloud-agents/api/deployments/archive)
- [Multiagent 编排](https://docs.qoder.com/cloud-agents/multi-agents)、[Agent schemas（multiagent 字段）](https://docs.qoder.com/cloud-agents/api/agents/schemas#multiagent)、[Agent 更新（OCC）](https://docs.qoder.com/cloud-agents/api/agents/update)；Session Threads：[列表](https://docs.qoder.com/cloud-agents/api/sessions/threads/list)、[详情](https://docs.qoder.com/cloud-agents/api/sessions/threads/get)、[事件列表](https://docs.qoder.com/cloud-agents/api/sessions/threads/events/list)、[事件 SSE](https://docs.qoder.com/cloud-agents/api/sessions/threads/events/stream)、[归档](https://docs.qoder.com/cloud-agents/api/sessions/threads/archive)；真实云取证与实测差异见[Multiagent 能力取证](features/2026-12-13-qca-multiagent-group-capability.md)
- [Deployment Run](https://docs.qoder.com/cloud-agents/api/deployments/run)、[单任务 Run 列表](https://docs.qoder.com/cloud-agents/api/deployments/list-runs)及[全部 Run 列表](https://docs.qoder.com/cloud-agents/api/deployments/list-all-runs)；[自然语言日程管理](https://docs.qoder.com/cloud-agents/natural-language-schedule-management)属于 Forward，不作为 Managed 内置能力依据
- [Vite 代理](https://vite.dev/config/server-options.html#server-proxy)、[React effect cleanup](https://react.dev/reference/react/useEffect)、[Fetch 流](https://developer.mozilla.org/en-US/docs/Web/API/ReadableStreamDefaultReader/read)
- [Express 错误处理](https://expressjs.com/en/guide/error-handling/)、[Express 5 迁移](https://expressjs.com/en/guide/migrating-5/)
