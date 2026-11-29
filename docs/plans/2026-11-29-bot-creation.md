# 2026-11-29 Bot 创建与防重复

日期：2026-11-29。本文记录功能需求与验收要求，不代表已完成或已验证。

## 目标

用户仅填写名字并可选择头像，即可创建独立 Agent；避免重复提交，云结果未知时先核对，不把本地取消或缓存失败当作云创建失败。

## 行为与边界

- 名字是唯一必填可编辑文本，trim 后 1–100 字符；云名增加一次 `qoderbot_` 前缀，UI 展示原名字。头像可选并预览，默认 star/blue；无模型、上下文、提示词输入或预览，不调用模型目录。提示词、模型和头像分别见独立文档。
- 每次草稿生成 UUID operationId，提交 name/system/avatar/operationId。创建按钮与 Enter 共用同步在途守卫，双击/双 Enter 最多一次 POST，输入法组合状态不提交。
- 后端捕获固定 PAT/revision/cache，校验名字、非空且最多 10000 字符的 system、白名单头像和 UUID；拒绝客户端 model、context_window、tools、description 或 MCP 覆盖，不另拼提示词。创建前验证默认模型及档位。
- 云 Agent 使用 name/model/system/description，并显式 `tools:[]`，不默认启用 shell、文件操作或 MCP。Bot 创建成功后自动创建云 Session 并生成欢迎语，不需要用户再点击开始；默认环境由后端选择，不接收 UI environmentId。会话复用、欢迎初始化与失败恢复按[会话生命周期](./2026-11-29-session-lifecycle.md)执行。
- operationId 作为创建 Agent 的 `Idempotency-Key`。同草稿的受控重试保持键、规范化正文和原 PAT 作用域，修改草稿才换键；切 PAT 关闭旧草稿，不在新 PAT 重放旧请求。
- 响应丢失、提交后 abort 或配置切换可能已创建；结果未知显示 `CREATE_OUTCOME_UNKNOWN`，保留草稿及 operationId，先同步原 PAT 列表，不按名字猜成功、不自动重发。仅确认可安全重试后复用原键/正文/PAT；无法确认先人工核对。上游幂等期限与冲突行为须对应 Managed 端点证据，不承诺无限期或跨重启 exactly-once。
- 云 Agent 200 映射本地 201，按 agentId 写当前缓存、失效相关列表页。随后自动初始化会话；Bot 成功而会话/欢迎失败仍返回 201、Bot 与初始化错误，不回滚或重建 Bot，界面只重试当前 Bot 的初始化或核对未知结果。UI 加入并选中新 Bot，立即使用已返回会话，忽略创建前迟到列表及空会话查询；云写确认后缓存失败仍返回成功及缓存警告，不丢 Bot、不重发创建。旧 revision 回调不写新库或新侧栏，本地取消不冒充云回滚。

## 验收要求

- 用合成名字/system/头像、模拟上游和专用临时目录覆盖 trim/长度、恶意覆盖、UUID、双击/Enter/IME、同草稿键与正文、改草稿换键、200→201、正确云字段及空 tools；文件上传为零，成功创建后自动初始化一个 Session 并发送一次欢迎引导，重复创建键复用同一会话且不重发欢迎。
- 覆盖默认模型错误、创建结果未知、配置切换、云成功缓存失败及旧列表晚到；证明不按同名判断、不自动重发、不污染新 PAT，成功 Bot 不被旧列表抹去。
- 自动验收不读取用户缓存或创建真实资源；真实 Agent 创建须另获指定目标及云费用范围授权，幂等能力不能仅凭合成 fixture 宣称云端已验证。

## 关联文档

- [项目总览与开发指引](../../AGENTS.md)、[接口契约](../api-contract.md)、[后端开发](../backend.md)、[前端与跨端开发](../frontend.md)。请求/响应、错误及缓存告警格式以接口契约为准。
- [固定提示词](./2026-11-29-system-prompt.md)、[默认模型](./2026-11-29-default-model.md)、[头像](./2026-11-29-avatar.md)、[Bot 列表](./2026-11-29-bot-list.md)、[业务缓存同步](./2026-11-29-cache-sync.md)。
- 定位：[创建服务](../../server/bot-service.mjs)、[输入与映射](../../server/bot-format.mjs)、[创建弹窗](../../web/src/components/CreateBotDialog.jsx)、[界面入口](../../web/src/App.jsx)。
