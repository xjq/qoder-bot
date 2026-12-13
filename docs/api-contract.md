# QoderBot HTTP/SSE 接口契约

本文件是本地接口格式的唯一文档来源。产品总览、功能索引与开发约束统一见 [AGENTS.md](../AGENTS.md)，功能语义按索引读取各功能文档；调用端与实现约束见 [Web 前端](./web.md)、[服务器版](./server.md)、[共享业务核心](./core.md)。修改契约时同步调用端与各端独立测试 fixture，不在其它文档维护契约副本。

本契约只覆盖服务器版 BFF；桌面独立客户端走受限 IPC、移动客户端走 App 内业务层，都不实现本 HTTP/SSE 传输，各端边界见 [桌面端](./desktop.md)、[移动端](./mobile.md)。

2026-11-30 确认的[服务器版与独立客户端架构](./features/2026-11-30-multi-platform-architecture.md)保留本 HTTP/SSE 契约及服务器版前后端；桌面 IPC 与移动 App 内业务层目标复用归一化语义，但不复制字段表或冒充 HTTP 传输。此次仅补充适用边界，不改接口格式、版本或当前实现。

## 共同接口契约 v18

这是本地 BFF 契约，不是 QCA 原始 API；两端分别实现自己的对象与测试 fixture，不能前端直接调用云端或导入后端代码。v18变更静默上下文水位监测、QCA Dream 记忆整理与无感会话轮换共享核心（2026-12-14，issue #67，C025）：新增 SSE 帧 `session.rotated` `{type,botId,sessionId,newSessionId}`（连接相关事件，不写 SSE `id:`，additive，旧客户端忽略未知帧不破坏现行语义）。共享核心以本地代理水位（当前 Session 已缓存消息文本字节数/条数对比内部预算，阈值 0.8，纯内部常量、零上下文 UI）静默监测，达阈值后台异步发起 QCA Dream（`inputs` 必含当前绑定 Memory Store 与当前 `session_id`，附受控整理 instructions；同身份活动 Dream 上游 409 退避），`completed` 后经 C024 受控指针切换更新 Bot 绑定，并在该 Session `idle` 且无在途发送/取消/归档锁时归档旧 Session、创建挂载新 Store 且**不带欢迎标记**的新 Session，向旧流发射 `session.rotated` 后正常结束该流；客户端收到后按既有建连流程（首页历史 + 合并时间线快照 + `Last-Event-ID`）无感接入 `newSessionId`，旧 Session 已缓存历史按 v12 合并时间线继续保留，后续消息落入新 Session。`failed(no_output)` 为良性终态：不切指针、不轮换；失败/超时/429/5xx 仅脱敏冷却（30 分钟，身份级 409 为 60 秒），不归档、不阻断聊天、不无限重试；半成功只读核对不重放写。Dream/轮换相关错误码（DREAM_BUSY/DREAM_CREATE_OUTCOME_UNKNOWN/SESSION_ARCHIVE_OUTCOME_UNKNOWN）仅共享核心内部使用，无 HTTP 入口，不进入下述错误表。其余接口与帧零改动。v17变更群聊多成员对话流与发言归属投影共享核心（2026-12-14，issue #60，C023）：`Message` 新增恒出现可空 `speaker:{botId:string|null,name:string,avatar:Avatar|null,archived:boolean}|null`（user 消息与单聊 assistant 消息恒 null；群聊 assistant 消息必非 null 且 `botId!==groupBotId`）。群聊 SSE 只订阅主 Session 单路流：成员回复经上游 `agent.thread_message_received` 归一化为 `message.complete`（携带权威 speaker），不发射成员逐字 `message.start`/`message.delta`；Coordinator 自身 `agent.message`、`event_start`/`event_delta` 与内部委派指令 `agent.thread_message_sent` 一律屏蔽（零上屏、零落缓存，完整事件仍按 cursor 推进恢复游标）；整轮零成员发言且非用户打断取消时发射一次脱敏 `error` 帧 `GROUP_NO_MEMBER_REPLY`(409，retryable:false)，绝不透传 Coordinator 原文。speaker 归属由只读 `GET /sessions/{id}/threads` 的 thread→`agent.id` 映射连接成员名录/当前 PAT 缓存权威解析（`GET /api/bots/:botId/members` 为名录权威输入），已归档/已移出 roster 成员保留历史归属并标 `archived:true`，绝不从正文 `@` 字串猜身份，解析不到 botId 时回退剥离 `qoderbot_` 前缀的 `from_agent_name`（botId:null）。`POST /api/sessions/:sessionId/messages` multipart 新增可选 `mentions` 字段（JSON 编码字符串数组，元素为成员 botId，去重且 ≤10，受限于该群聊 Session 名录；单聊传非空 mentions→INVALID_INPUT，非法成员→GROUP_MEMBER_INVALID），携带时按确定性规则在正文追加 `[群聊点名]` botId 消歧附注供 Coordinator 精准 send_to_agent。旧缓存行缺省读 `speaker:null`，兼容读取不强制重建；普通单聊 Bot 全路径零行为变化。v16变更群聊 Bot 创建、列表投影与成员管理共享核心（2026-12-13，issue #59，C022）：`Bot` 对象新增恒出现 `kind:'chat'|'group'`，群聊 Bot 另附 `members` 成员摘要；新增 `POST /api/bots/group`（201 `{bot}`，不自动初始化 Session/欢迎语）、`GET /api/bots/:botId/members`（权威名录）、`POST /api/bots/:botId/members`（声明式全量成员更新，OCC `version`，既有 Session 保持创建时快照）与 `POST /api/bots/:botId/members/check`（只读核对）；新增错误码 `GROUP_MEMBER_INVALID`(400)。群聊是配置 QCA 原生 `multiagent`（coordinator）委派能力的独立 Managed Agent，全链路无需 `x-qoder-beta` 头；群聊多成员对话流与五端 UI 不在本版范围（C023/C161–C165）。v15变更 Bot 专属 QCA Memory Store 绑定与 Session 挂载（2026-12-13，issue #66）：创建新 Session 前确保该 Bot 拥有唯一专属云端 Memory Store（权威指针写入 Agent 云 metadata `qoderbot_memory_store_v1`，JSON 编码平面字符串），并经 `POST /sessions` 的 `resources:[{type:'memory_store',memory_store_id}]` 自动挂载；复用既有会话不补挂载、不重建老 Session；新增错误码 `MEMORY_STORE_CREATE_UNKNOWN`/`MEMORY_STORE_BIND_UNKNOWN`(502，retryable:false)，结果未知先按 Store metadata 标记与 Agent metadata 只读核对，不自动重放创建或绑定，不降级本地记忆库；指针切换仅共享核心内部能力（供后续 Dream 整理），无 HTTP 入口。v14变更对话创建 Skill 并绑定当前 Bot（2026-12-13，issue #57）：新建 Bot 的 Agent `tools` 增补 `create_skill` Custom Tool；新增 SSE 帧 `skill.result`（四态 `created|created_unbound|failed|unknown`）与只读核对路由 `POST /api/bots/:botId/skills/check-create`；新增错误码 `SKILL_CREATE_OUTCOME_UNKNOWN`(502)。创建 Skill 没有独立 HTTP 入口，只来自 Custom Tool 调用；绑定对之后新建的会话生效，该片不更新、不重建当前 Session。v13 的 Bot 列表最近消息预览（2026-12-08，issue #37：`GET /api/bots` 响应新增列表级派生映射 `previews: {[botId]:string}`，恒出现、可为空对象；值来自本地消息缓存按合并时间线语义取最新一条文本非空消息的第一句（规则见下文 previews 段），无可用缓存消息的 Bot 无键。预览不入 Bot 对象、不落缓存、不为列表新增云端拉取；Bot 对象与其余接口不变）、v12 的会话连接与合并时间线语义（2026-12-08，issue #29：`GET /api/bots/:botId/session` 恢复**最老创建**的非归档可用会话，完整分页后按云创建时间升序判定，不按 ID 字典序、不解析页令牌；`Session` 对象含 `createdAt`；Bot 级合并时间线 `GET /api/bots/:botId/messages` 按事件时间升序、跨 Session 按真实事件 ID 去重无感合并）、v11 的 Managed Deployment 定时任务语义与 v10 全部既有语义（消息附件、名称更新与只读核对、自动云会话/欢迎初始化、分组、凭据生命周期及既有 SSE 帧格式）保留；单会话历史、SSE、发送/取消接口不变，单聊 Bot 全路径零变化（恒 `kind:'chat'`）。旧日期实测记录不代表 v18 已验收。创建定时任务没有独立 HTTP 入口，只来自 Agent 的 `create_deployment` Custom Tool 调用。

### 对象与错误

```js
const bot = { id: 'agent_demo', name: 'abc', avatar: { shape: 'star', color: 'blue' }, group: null, kind: 'chat' };
const groupBot = { id: 'agent_group', name: '研发群', avatar: { shape: 'star', color: 'blue' }, group: null, kind: 'group',
  members: [{ botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, state: 'active' }] };
const groupMembers = { members: [{ botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, archived: false }] };
const group = { id: '11111111-1111-4111-8111-111111111111', name: '工作' };
const session = { id: 'sess_demo', botId: 'agent_demo', environmentId: 'env_demo', status: 'idle', archived: false, createdAt: '2026-01-02T00:00:00Z' };
const message = { id: 'evt_demo', sessionId: 'sess_demo', role: 'assistant', text: '你好', images: [], createdAt: null, speaker: null };
const groupMessage = { id: 'evt_member', sessionId: 'sess_group', role: 'assistant', text: '我来回答', images: [], createdAt: null,
  speaker: { botId: 'agent_alice', name: 'alice', avatar: { shape: 'star', color: 'blue' }, archived: false } };
const routine = { id: 'dep_demo', name: '每日报告', content: '生成状态报告', cron: '0 9 * * *',
  timezone: 'Asia/Shanghai', enabled: true, updatedAt: '2026-12-05T00:00:00Z', upcomingRunsAt: [] };
const routineCheck = { status: 'confirmed', routine };
const skill = { id: 'skill_demo', name: 'my-skill' };
const skillCheck = { status: 'confirmed', skill };
const page = { items: [], nextPage: null };
const error = { error: { code: 'PAT_REQUIRED', message: '请先配置 PAT', retryable: false } };
```

`role` 只为 `user | assistant`，消息呈现按角色区分（2026-12-13 U121 修订，仅显示层措辞，不改字段与版本）：`assistant` 消息在 Web 表现层按受控基础 Markdown 安全渲染，`user` 消息按纯文本渲染；白名单与超预算降级见 U121 设计，两者都不执行 HTML、不自动加载外部资源、不生成可点击外链。`createdAt` 可为 ISO 字符串或 null。ID 与分页令牌均为不透明字符串，不能按字典序排序。`status`归一化为idle/running/unavailable，云rescheduling映射running、terminated映射unavailable，归档由独立布尔值表达；删除活动检查直接使用云原始status，不依赖缓存归一化值。`Session.createdAt` 为云创建时间投影，合法 ISO 字符串或 null，缺失/非法读 null，不造时间；连接选择与合并排序只按该时间判定，并列取云 desc 遍历更靠后对象，null 排在所有已知时间之后。

`Message.images` 恒为数组，仅 user 消息可能非空，assistant 恒为 `[]`。元素 `{mediaType,sizeBytes,data}`：mediaType 为 `image/png|image/jpeg|image/webp|image/gif` 或 null（url/file 源未知类型），sizeBytes 为整数或 null，data 为 base64 字符串（云来源）或 null（缓存来源/SSE）。图片只以白名单 mediaType 的 data: URL 受控渲染，绝不渲染 SVG/HTML。SSE `message.complete` 的 images data 一律 null（单帧 1MB 上限）；前端 upsert 按索引保留已知非 null data，不被 null 覆盖。纯图 user 消息 text 为空串，不再被历史过滤。通用文件附件不加字段，以确定性文本附注写入正文。

`Message.speaker` 恒出现、可空（v17）：user 消息与单聊（`kind:'chat'`）assistant 消息恒 `null`；群聊（`kind:'group'`）assistant 消息必非 null，形状 `{botId:string|null,name:string,avatar:Avatar|null,archived:boolean}`。`botId` 为权威成员 Agent ID（thread→`agent.id` 映射解析，极端无法解析时 null），且绝不等于群聊 Bot 自身 ID（群聊 Bot 自身禁言红线，投影层防御性拦截）；`name` 为去掉 `qoderbot_` 前缀的显示名（缓存活跃名优先，回退 thread/事件 `agent_name`，均缺失读空串）；`avatar` 复用形状/颜色白名单或 null；`archived` 标记成员是否已归档（快照容错，已归档/已移出 roster 成员的历史发言保留归属并标 true，不回溯改写、不报错）。归属只来自上游线程映射与名录/缓存，绝不从正文 `@` 字串推断。旧缓存行缺省读 null，不强制重建缓存。群聊 Bot 自身的 `agent.message`、增量 `event_start`/`event_delta` 与委派指令 `agent.thread_message_sent` 在实时 SSE、历史分页、合并时间线、本地缓存与最近消息预览五处一律不投影为消息、不落缓存，仅按完整事件 ID 推进恢复游标。

`Bot.welcomeEnabled` 为可选的 `true`：新建 Agent 的云 metadata 用字符串 `qoderbot_welcome_v1:'enabled'` 标记该 Bot 使用自动欢迎流程；旧 Bot 缺失该字段。即使 Session 创建失败，刷新列表仍可区分初始化恢复入口，GET 本身不创建资源或发引导。Session 的同名云 metadata 值是 JSON 编码字符串（符合最多 512 字符的平面字符串 metadata），不是嵌套对象；后端解析投影为下述本地对象，不透传原始 metadata。会话 metadata 另保存初始展示名 `qoderbot_welcome_name`，发送前在标记内记录实际引导的 SHA-256 `promptHash`，用于响应丢失后的只读核对；二者都不向 UI 返回，也不是 PAT 指纹。

`Session.welcome` 仅在带受控欢迎标记的会话上出现，格式为 `{status:'pending'|'unknown'|'sent',messageId:string|null}`。`pending` 可由用户重试初始化，`unknown` 只核对不重发，两者禁止普通消息发送；`sent` 的 messageId 是已接受的自动引导真实云事件 ID，不是欢迎回复 ID。未知发送通过完整云历史核对后可恢复为 sent；无标记的旧会话不补发。HTTP 历史与缓存不包含该引导消息，SSE 将其完整事件转换成 cursor，保留恢复游标；后续同文本不同 ID 的用户消息不隐藏。

`Bot.group` 为 `{id,name}` 或 `null`；`null` 表示内置未分组。输入分组 ID 为 UUID，名称 trim 后 1–50 个 Unicode 字符，不含控制字符，不能为保留名称“未分组”；不接受额外字段。新 Bot 的云 `description` 为 `JSON.stringify({shape,color,group:null})`，既有组写入同一对象的 `group` 字段。旧描述缺失或非法 group 读取为 null，头像读取规则不变；description 不向 UI 返回。分组仅由未归档成员的描述汇总，没有独立组资源或空组创建接口；未完成列表分页不能把未发现的组当作删除。

`Bot.kind` 恒出现：云 metadata `qoderbot_group_v1:'enabled'` 或云 `multiagent.type:'coordinator'` 判为 `'group'`，否则 `'chat'`；旧缓存行缺省读 `'chat'`，兼容读取不强制重建。`kind` 与侧栏 `description.group` 正交：侧栏分组不会被误判为群聊，群聊也不替代侧栏分组。群聊 Bot 另附 `members` 摘要 `[{botId,name,avatar,state:'active'|'archived'|'unknown'}]`：名录 ID 来自云 `multiagent.agents`（权威），name/avatar 从当前 PAT 缓存未归档 bots（active）与 archived_bots（archived，名字/头像为 null）连接解析，解析不到记 unknown 且不得断言已归档；列表 payload 无 multiagent 时 `members` 为 `[]`、kind 仍为 `'group'`，权威名录走 members 端点。普通单聊 Bot 不携带 members。SQLite 仅保存归一化投影缓存，不自建本地群权威库；每 PAT / revision / cache generation 隔离沿用现行规则。归档群聊复用既有 Bot 归档与活动检查守卫，只归档群聊 Agent 自身，不触碰任何成员 Bot；成员归档后名录仍稳定渲染并标注 archived，云端不自动剔除（C001 实测：固定版本快照内已归档成员仍可被既有与新建 Session 委派）。

错误代码固定：`INVALID_INPUT`/`GROUP_MEMBER_INVALID`(400)、`PAT_REQUIRED`/`PAT_INVALID`(401)、`FORBIDDEN_ORIGIN`/`CLOUD_FORBIDDEN`(403)、`BOT_NOT_FOUND`/`SESSION_NOT_FOUND`/`ROUTINE_NOT_FOUND`(404)、`DEFAULT_ENVIRONMENT_UNAVAILABLE`/`SESSION_UNAVAILABLE`/`SESSION_BUSY`/`BOT_BUSY`/`CONFIG_CHANGED`/`MODEL_UNAVAILABLE`/`CONTEXT_WINDOW_UNSUPPORTED`/`BOT_UPDATE_CONFLICT`/`BOT_DESCRIPTION_INVALID`/`FILE_TOOLS_UNAVAILABLE`/`GROUP_NO_MEMBER_REPLY`(409)、`BOT_ARCHIVED`(410)、`FILE_TOO_LARGE`(413)、`FILE_TYPE_UNSUPPORTED`(415)、`CLOUD_RATE_LIMIT`(429)、`CLOUD_ERROR`/`SYNC_FAILED`/`ENVIRONMENT_CREATE_UNKNOWN`/`CANCEL_OUTCOME_UNKNOWN`/`CREATE_OUTCOME_UNKNOWN`/`DELETE_OUTCOME_UNKNOWN`/`SEND_OUTCOME_UNKNOWN`/`UPDATE_OUTCOME_UNKNOWN`/`SKILL_CREATE_OUTCOME_UNKNOWN`/`MEMORY_STORE_CREATE_UNKNOWN`/`MEMORY_STORE_BIND_UNKNOWN`(502)、`CACHE_ERROR`(503)、`CLOUD_TIMEOUT`(504)。只有网络、限流或临时上游错误可以 `retryable: true`；CONFIG_CHANGED要求核对配置而不是重发，环境创建/创建/Skill 创建/Memory Store 创建与绑定/删除/发送/取消结果未知均为retryable:false，先核对云状态，不自动重发或凭缓存判定成功。`GROUP_MEMBER_INVALID` 为明确拒绝（retryable:false）：群成员须为当前 PAT 下存在且未归档的普通 `qoderbot_` Bot，空数组、重复、超过 10 个、不存在、已归档或嵌套群聊均拒绝；上游 multiagent 创建/更新引用不存在或已归档 Agent 实测返回 404 `not_found_error`（C001 取证，官方文档误写 400），按该实测映射为本错误码。`GROUP_NO_MEMBER_REPLY` 仅以 SSE `error` 帧出现（retryable:false）：群聊整轮零成员发言且非用户打断取消时的脱敏提示，绝不泄露 Coordinator 原文、不落为聊天消息。

### HTTP 表

所有 JSON 响应与 SSE 都 `Cache-Control: no-store`，这只限制HTTP/浏览器缓存，不禁止后端SQLite缓存。写请求使用 `application/json` 和 `X-QoderBot-Client: web`；**messages POST 为 multipart/form-data（不设 application/json，boundary 由客户端生成），其余写请求仍 application/json**；除health和config外，所有业务请求（含fetch SSE）必须携带 `X-QoderBot-Revision`；后台先检查已配置（否则401 PAT_REQUIRED），再检查revision，不匹配返回409 CONFIG_CHANGED。业务响应头回传本次 `X-QoderBot-Revision`，前端只应用仍匹配当前revision的结果；同源前端不设置PAT认证头。

配置对象为 `{configured,revision,sync:{status,lastSyncedAt}}`：revision是不透明随机字符串，status为 `none | ready | stale`；未连接时none/null，成功首次同步后ready/ISO时间，运行期同步失败标记stale，不回传PAT、指纹或数据库路径。Bot/Session/历史读取额外返回 `cache:{source:'cloud'|'cache',syncedAt:string|null,stale:boolean}`，不以缓存数据开启发送。

| 方法与路径 | 请求 | 成功响应 | 语义 |
|---|---|---|---|
| GET `/api/health` | 无 | 200 `{status:'ok'}` | 本机健康，不访问云端 |
| GET `/api/config` | 无 | 200 `{configured,revision,sync}` | 等待启动读取已存PAT、只读云验证与元数据同步完成（120秒上限），成功生成新revision；失败返回现有脱敏错误，临时失败保留PAT，后续GET可重试，401删除失效PAT；不回传PAT/指纹/路径，可核对未知结果 |
| POST `/api/config` | `{pat:string}` | 200 `{configured:true,revision,sync}` | 覆盖启动恢复；候选验证、默认环境与对应业务SQLite首次同步成功后，同步保存当前PAT成功再原子激活；写凭据失败CACHE_ERROR保留旧配置/凭据，较早候选失效报409 |
| DELETE `/api/config` | 无 | 204，响应头 `X-QoderBot-Revision` | 幂等断开：清空内存及凭据表PAT、失效候选/恢复、取消请求/流并关闭业务库；保留业务SQLite文件及云资源，凭据删除失败CACHE_ERROR且不能返回204 |
| POST `/api/environment/default` | `{}` | 200 `{environment:{id,name}}` | 已验证配置下每次界面启动检测qoder-bot-env，缺失则创建；不提供选择器 |
| GET `/api/bots?page=…` | 可选 page | 200 `{items:[Bot],nextPage,cache,previews}` | 查询云端并更新对应PAT缓存；仅返回云名以qoderbot_开头且未归档的Agent，其余隐藏（2026-12-03，issue #3），页令牌不因过滤改变；临时失败可返回明确标记stale的缓存页；`previews` 为按 Bot 最近消息预览映射，只从本地消息缓存派生（见下文 previews 段），stale 页同样按当前缓存重算 |
| POST `/api/bots` | `{name,system,avatar:{shape,color},operationId}` | 201 `{bot:Bot,session:Session|null,initializationError?:{code,message,retryable}}` | 只校验名字/隐藏system/头像/操作ID；云名加qoderbot_，后端模型默认auto/1000000，description写头像与group:null的共享JSON，tools=`[{type:'agent_toolset_20260401'},{type:'custom',name:'create_deployment',...},{type:'custom',name:'create_skill',...}]`（全部内置工具 + 定时任务与 Skill 创建自定义工具，仅新建 Bot）；自动初始化云Session与欢迎语（新 Session 创建前确保 Bot 专属 Memory Store 绑定并经 resources 挂载，见 v15），初始化失败仍保留已确认Bot并返回部分成功；不接受创建时指定分组 |
| POST `/api/bots/group` | `{name,avatar?:{shape,color},operationId,members:[botId]}` | 201 `{bot:Bot}` | 创建群聊 Bot（独立 coordinator Managed Agent）：名字 trim 后 1–100 码点、头像白名单默认 star/blue、operationId 必填 UUID 透传 Idempotency-Key；members 1–10 个去重 botId，逐成员精确云校验（存在、未归档、qoderbot_ 前缀、非群聊），非法报 GROUP_MEMBER_INVALID；模型沿用 auto/1000000 目录档位校验，tools 仅 `[{type:'agent_toolset_20260401'}]`，multiagent=`{type:'coordinator',agents:[{type:'agent',id}]}`（省略 version 保存时钉住成员最新版本），metadata 写 `qoderbot_group_v1:'enabled'`（不写 welcome 标记），system 为强制 send_to_agent 委派与禁言路由的 Coordinator 提示词（嵌入成员名录，不内嵌群聊自身名字）；不接受 system/model/tools/description/MCP 覆盖；不自动初始化 Session/欢迎语；未知结果沿用 CREATE_OUTCOME_UNKNOWN 纪律 |
| GET `/api/bots/:botId/members` | 无 | 200 `{members:[{botId,name,avatar,archived}]}` | 权威名录：精确读取群聊 Agent 的 multiagent.agents，逐成员 getAgent（含已归档对象）；已归档成员标 archived:true 并保留云名字/头像；读取不到的成员 name/avatar 为 null 且 archived:false，不得把缺失断言为已归档；非群聊 Bot 报 INVALID_INPUT；该接口同时是 C023 speaker 归属映射的权威输入 |
| POST `/api/bots/:botId/members` | `{members:[botId]}` | 200 `{bot:Bot}` | 声明式全量目标集合（1–10 去重，逐成员云校验同创建）；复用同 Bot metadataMutation 互斥与 OCC 当前 version，仅发 `{multiagent,system,version}` 部分更新（system 按新名录重生成），不抹除 description/tools/skills/metadata；同集合且提示词名录已同步则无写；409→BOT_UPDATE_CONFLICT 零自动重试，上游 404 成员不存在/已归档→GROUP_MEMBER_INVALID，响应丢失/损坏→UPDATE_OUTCOME_UNKNOWN 只走 check 核对；**既有 Session 沿用创建时版本快照，成员变更仅对之后新建 Session 生效，不重建、不静默销毁既有 Session**（C001 实测） |
| POST `/api/bots/:botId/members/check` | `{members:[botId]}` | 200 `{bot:Bot,archived:boolean,confirmed:boolean}` | 只读精确查询云 Agent；按本进程最近成员更新观察的基准 version、目标成员集合与提示词名录判定（已发云写要求更高 version 且 system 精确一致；无写观察允许同版本且名录同步）；无观察、目标不符、版本不足或核对期间观察/缓存代次变化时 confirmed:false；不发云写 |
| GET `/api/bots/:botId` | 无 | 200 `{bot:Bot,archived:boolean}` | 精确查询云Agent归档状态，含已归档对象；不用列表缺失或旧缓存代替确认 |
| DELETE `/api/bots/:botId` | `{}` | 200 `{botId,archived:true}` | 用户确认后检查全部会话空闲，再归档Agent；BOT_BUSY拒绝，保留历史，不cancel |
| POST `/api/bots/:botId/name` | `{name:string}` | 200 `{bot:Bot}` | 精确读取未归档 Agent，以当前 version 更新带 qoderbot_ 前缀的 name；仅当 system 精确匹配旧展示名的默认正文时同步默认正文；同名无写，云确认后更新缓存，不更新 Session |
| POST `/api/bots/:botId/name/check` | `{name:string}` | 200 `{bot:Bot,archived:boolean,confirmed:boolean}` | 只读精确查询云 Agent；按本进程当前 Bot 最近名称更新观察的基准 version、原始 name 和必要的 system 判定；无观察、目标不符、版本不足或核对期间观察/缓存代次变化时 confirmed:false；不发云写 |
| POST `/api/bots/:botId/group` | `{group:{id,name}\|null}` | 200 `{bot:Bot}` | 精确读取未归档Agent，以current version仅更新description中的group；同组无写，云确认才更新缓存，允许运行中移动且不改Session |
| POST `/api/bots/:botId/group/check` | `{group:{id,name}\|null}` | 200 `{bot:Bot,archived:boolean,confirmed:boolean}` | 只读精确查询云Agent，以本进程当前Bot最近归属更新观察的基准version与原始group字段判定；无观察、版本不足、原group非法或核对时缓存代次变化时confirmed:false；不发云写 |
| GET `/api/bots/:botId/session` | 无 | 200 `{session:Session|null,cache}` | 云端恢复最老创建的非归档可用会话：完整分页收集后按 createdAt 升序取首个未归档且云原始状态 idle/running/rescheduling 的对象，最老不可用顺延次老；Bot已归档报410，不静默创建替代；没有为null；分页失败不当作"没有会话" |
| GET `/api/bots/:botId/messages?page=…` | 可选 page | 200 `{items:[Message],nextPage,cache}` | Bot 级合并时间线：全部已缓存 Session（含缓存中的归档 Session 只读快照）消息按事件时间升序无感合并，跨 Session 按真实云事件 ID 去重，不丢不重；进入时缓存优先、不一次性全量云拉取，无缓存 Session 顺序补拉仅首页（≤100 原始事件）且可被 revision/generation/abort 打断；page 为本地不透明令牌，编码各 Session 云续拉游标，只透传不解析；欢迎按各 Session 已核对事件 ID 独立过滤，pending/unknown Session 整段隐藏；null 时间消息锚定同 Session 前一条已知时间消息之后；加载更早不倒退所连接 Session 的 live 游标；失败分页不删除不覆盖已缓存历史；stale/权限/归档错误边界沿用共同规则 |
| POST `/api/bots/:botId/session` | `{}` | 200 `{session:Session,initializationError?:{code,message,retryable}}` | 复用既有会话及原环境（不补挂载 Memory Store）；没有才在qoder-bot-env创建：先确保 Bot 专属 Memory Store 绑定（无指针时按标记只读核对后创建并写指针，防并发重创与孤儿 Store），经 resources 挂载后初始化欢迎；带pending标记的会话可重试，unknown只核对不重发；不接受前端environmentId |
| GET `/api/bots/:botId/routines?page=…` | 可选 page | 200 `{items:[Routine],nextPage,cache}` | 查询云端未归档 Deployment 并按 Agent 过滤；临时失败只可回退同身份明确 stale 页；确认写后旧页不得复活 |
| GET `/api/bots/:botId/routines/:routineId` | 无 | 200 `{routine:Routine}` | 只读精确查询；Agent 不匹配或已归档按 ROUTINE_NOT_FOUND，不用列表缺失代替确认 |
| POST `/api/bots/:botId/routines/:routineId` | `{content?,cron?,timezone?}`（至少一个） | 200 `{routine:Routine}` | 同客户端同任务写串行；云更新后只读回读目标字段与 updated_at；结果未知先核对不重放；无 Deployment version，不承诺冲突检测 |
| POST `/api/bots/:botId/routines/:routineId/pause` | `{}` | 200 `{routine:Routine}` | 暂停保留任务；已暂停幂等返回；未知先只读核对 |
| POST `/api/bots/:botId/routines/:routineId/resume` | `{}` | 200 `{routine:Routine}` | 恢复以云端当前时间重算未来触发，不补跑暂停期间次数；不本地补算 |
| DELETE `/api/bots/:botId/routines/:routineId` | `{}` | 200 `{routineId,archived:true}` | 归档语义；只有 archived_at 非空、默认列表隐藏且未来触发清空才报告已删除；历史 Run 保留，归档不可逆，不称物理删除 |
| POST `/api/bots/:botId/routines/:routineId/check` | `{operation:'update'\|'pause'\|'resume'\|'archive',content?,cron?,timezone?,baselineUpdatedAt?}` | 200 `{status:'confirmed'\|'unknown',routine:Routine\|null}` | 只读核对，不发云写；update 需目标字段匹配且 updated_at 相对基线变化 |
| POST `/api/bots/:botId/routines/check-create` | `{operationId:string,name?:string}` | 200 `{status:'confirmed'\|'unknown',routine:Routine\|null}` | 按 Agent + 本地关联 metadata（缺失时按唯一名称）只读核对；不能唯一确认即 unknown，不自动重放创建 |
| POST `/api/bots/:botId/skills/check-create` | `{operationId:string,name?:string}` | 200 `{status:'confirmed'\|'created_unbound'\|'unknown',skill:Skill\|null}` | 按本地关联 metadata `qoderbot_skill_op` 唯一匹配 Skill（给定 name 时一并核对），再只读核对当前 Agent `skills` 绑定；已建未绑定为 created_unbound，不能唯一确认即 unknown，零云写，不自动重放创建或绑定 |
| GET `/api/sessions/:sessionId/messages?page=…` | 可选 page | 200 `{items:[Message],nextPage,latestEventId:string|null,session:Session,cache}` | 上游每页100个事件、desc读取；本页消息转换为时间顺序；latestEventId只由首页最近完整原始事件决定，旧页不覆盖它 |
| GET `/api/sessions/:sessionId/stream` | 可选 `Last-Event-ID` 头 | 200 `text/event-stream` | 本地归一化事件，下述规则；401/404 在写头前返回 JSON |
| POST `/api/sessions/:sessionId/messages` | multipart/form-data：`text`（trim后≤20000字符，有附件可空）、`image` 部分（≤4个，PNG/JPEG/WebP/GIF，单个≤7.5MB）、`file` 部分（≤5个，文本白名单+二进制扩展 pdf/doc/docx/xls/xlsx/ppt/pptx/zip/tar/gz/7z/rar/mp3/wav/m4a/flac/ogg/mp4/mov/avi/mkv/webm/epub，单个≤20MB）、`mentions` 字段（可选，JSON 编码字符串数组，成员 botId，去重≤10，仅群聊生效）；总量≤100MB | 202 `{sessionId,userMessage:Message}` | 仅空闲且无取消在途时发送；后端编排上传→挂载→发送；通用文件以 `[附件] 文件名 已挂载到 路径` 附注写入正文；会话Agent快照无文件工具时通用文件报FILE_TOOLS_UNAVAILABLE，图片不受影响；群聊携带 mentions 时校验成员属于该 Session 名录（单聊非空 mentions→INVALID_INPUT，非法成员→GROUP_MEMBER_INVALID）并确定性追加 `[群聊点名]` botId 消歧附注；上传/挂载失败为明确拒绝可重试，发送未知仍 SEND_OUTCOME_UNKNOWN；202只是接收，按真实事件ID与SSE去重 |
| GET `/api/sessions/:sessionId` | 无 | 200 `{session:Session}` | 只读云端实时状态，不用stale缓存确认已停止 |
| POST `/api/sessions/:sessionId/cancel` | `{}` | 200或202 `{sessionId,status:'canceling'}` | 用户打断当前轮；只是取消确认，待云idle后继续同会话，保留历史 |

`previews` 只出现在 `GET /api/bots` 响应（cloud 与 stale 页均适用），格式 `{[botId]:string}`，恒出现、可为空对象；只覆盖本页实际返回的 items。每个值从该 Bot 全部已缓存 Session（含缓存中归档 Session 的只读快照）按合并时间线同一语义（事件时间升序、null 时间锚定、真实事件 ID 去重、欢迎逐 Session 过滤）取最新一条文本非空消息（user 或 assistant），纯图/空文本消息跳过取更早。文本规则：截到首个句末标点之前（不含标点），集合 `。！？!?…`，不含 ASCII `.`；无句末标点取全文；连续空白压缩为单个空格，去除其余控制字符，trim；按 Unicode 码点截断至 ≤100，不加省略号（显示层省略归各端 UI）。切分后为空则继续向前取更早消息；无可用消息的 Bot 无键，由各端回退既有文案。预览是响应层只读派生数据：不入 Bot 对象、不写 bots/pages 缓存、不触发云端 List Events 补拉、不改变 cloud/cache/stale 语义与分页；缓存读取失败返回空 `previews` 并沿用既有缓存警告，不使列表失败。其余返回 Bot 的接口（创建/改名/分组/getBot）不计算、不携带预览。

分组更新只接受 group，不接受 description、version、头像或运行配置覆盖。后端使用当前云 version 合并描述，保留未知 JSON 字段，合并后 description 最多 2048 Unicode 字符；非空非对象 JSON 或非 JSON 描述报 BOT_DESCRIPTION_INVALID。BOT_UPDATE_CONFLICT 不自动重试；UPDATE_OUTCOME_UNKNOWN 为 retryable:false，服务可用新客户端精确只读核对新版本与目标归属，未证实则客户端通过分组 check 接口只读核对，不重复归属更新 POST。普通 GET Bot 的归一化 group:null 仅用于展示，不能证明云端已显式移除分组；check 必须按原字段与基准 version 判断，本进程没有该观察时返回 confirmed:false。客户端无法确定明确拒绝的代理 5xx 或损坏成功响应也保持结果未知。更新与同 Bot 归档互斥，但不与 Session 创建、发送或 SSE 互斥；不会更新既有 Session 运行快照。

名称更新和名称核对只接受 name，trim 后 1–100 个 Unicode 字符，拒绝控制字符、孤立代理及额外字段；不接受 system、version、description 或运行权限覆盖。默认正文匹配规则见[固定提示词](./features/2026-11-29-system-prompt.md)，自定义 system 原样保留。成功响应与核对使用精确 Agent ID、原始带前缀云名及更新前 version；已发云写要求更高 version，必要时同时确认 system。同名无写仅需版本不低于读取基准。响应必须保留预读中已有的 description、metadata 与 archived_at 投影字段，缺失或类型损坏不能当作完整 Bot 成功体；更新期间缓存代次变化时重新只读查询云值，不能回放迟到旧结果，目标不符或再次代次变化保持未知。未知结果为 UPDATE_OUTCOME_UNKNOWN 且 retryable:false，服务先用新客户端只读核对，客户端只调用 name/check，不自动重发 name 更新；代理 5xx、网络失败或损坏成功响应均不能提前展示成功。名称、分组写入及归档对同 Bot 互斥，但不阻断 Session 创建、发送或 SSE；既有 Session 的 name/system 快照、欢迎元数据、历史和草稿不更新，新建 Session 才使用新版 Agent。

云端写入已确认后缓存落盘失败，仍返回原成功响应并加 `X-QoderBot-Cache-Status: error`；前端提示缓存异常但不重发云操作。首次连接业务库或凭据保存失败仍报CACHE_ERROR且不激活候选；DELETE凭据删除失败同样报CACHE_ERROR，不适用云写成功的缓存警告规则。普通shutdown保留PAT，GET启动恢复仅做只读云验证/元数据同步，不创建环境/Agent/Session或发送/取消/归档。没有单独的本地缓存删除接口；断开删除PAT但保留业务文件。新增的DELETE Bot仅在用户确认后归档Agent；不提供物理删除或Session归档，独立cancel只由用户打断对话触发，删除不自动cancel；不借测试清理历史资源。环境与Bot的上游字段按本地契约归一化；模型目录仅由后端用于验证默认配置，不向前端提供模型选择API。创建结果未知为retryable:false；不能把候选模型不支持当作PAT无效。

定时任务由 Managed Custom Tool 创建：新建 Bot 的 Agent tools 声明 `create_deployment`；Agent 产生 `agent.custom_tool_use` 后由共享核心校验名称/任务内容/五字段 cron/IANA 时区，调用 Deployment API 并回传 `user.custom_tool_result`，同时向各端发 `routine.result`。创建没有独立 HTTP 入口、确认卡或新建表单；存量 Bot 的 Agent 是否增补该工具不在本契约范围。客户端操作 ID 与 Custom Tool 事件 ID 只用于本地在途防重和关联，QCA 创建没有 operationId/Idempotency-Key，不承诺云端幂等或 exactly-once；Deployment 更新没有 version 参数，不承诺跨端乐观锁或并发覆盖检测；归档经 API 不可逆且不是物理删除，历史 Run 保留；执行记录（Run/执行状态）不由本契约返回。`Routine` 的 name 最多 256 字符、content 最多 20000 字符、cron 为五字段、timezone 为 IANA；`enabled` 由云 status 归一化，`upcomingRunsAt` 直接来自云未来触发，不在客户端补算。所有写操作捕获当前 PAT/Bot/revision，旧身份或旧配置的迟到回执不得生效；写结果未知先只读核对，不能唯一确认则保持未知并提示人工检查，不自动重放。

Skill 由 Managed Custom Tool 创建并绑定：新建 Bot 的 Agent tools 声明 `create_skill`（输入 `name`/`description`/`content` 三字段必填；name 1–64 字符仅小写字母/数字/连字符/下划线且以字母或数字开头，description 单行 ≤1024 字符，content 非空 ≤20000 字符）。共享核心校验后以 `multipart/form-data` 裸文件树（单一 `files` part，filename=`<name>/SKILL.md`，顶级目录与 frontmatter `name` 严格一致，附 `metadata.qoderbot_skill_op` 关联操作 ID）调用一次 Skill 创建，再读取当前 Agent 最新 `version` 与既有 `skills`，追加 `{type:'custom',skill_id}`（不钉版，跟随 latest）以部分字段 `{skills,version}` 更新绑定；与重命名/分组共用同 Bot 元数据写互斥，不覆盖 name/system/description/tools 或既有绑定，不阻断 Session 创建、发送或 SSE。创建没有独立 HTTP 入口、确认卡或新建表单；QCA 未承诺 Skill 创建幂等，不发送 Idempotency-Key，操作 ID 与 Custom Tool 事件 ID 仅用于本地在途防重与 metadata 关联。两步云写非原子：Skill 已建但绑定明确失败（409/403/400 等）返回 `created_unbound` 并携带已建 skillId，不静默吞错、不重复创建、不自动重试绑定；任一步结果未知且只读回读无法唯一确认返回 `unknown`（已知 skillId 时携带）。绑定只更新源 Agent，不重写已有 Session 快照：新 Skill 对之后新建的会话生效，当前会话不自动变更，本片不调用更新 Session、不重建或打断当前 Session。Skill 不入 Bot 投影、不新增缓存表；`Skill` 对象仅 `{id,name}`。存量旧 Bot 不迁移 tools；未声明该工具的 Agent 产生的同名调用仍按 cursor 处理。

### SSE 表与恢复

本地帧统一采用 `event: qoderbot`，`data:` 为 JSON；仅完整云端事件的帧写 `id: <cloudEventId>`。连接相关事件与增量事件不写 SSE `id:`。

| type | JSON 内容 | 处理 |
|---|---|---|
| `ready` | `{type,sessionId}` | 云端订阅成功且初始补齐完成，可以启用发送 |
| `message.start` | `{type,sessionId,messageId}` | 建立/重置该 ID 的临时 assistant 气泡 |
| `message.delta` | `{type,sessionId,messageId,text}` | 追加该次连接的临时文本，不推进恢复游标 |
| `message.complete` | `{type,sessionId,message:Message}` | 按消息 ID upsert，最终全文覆盖 delta 文本；images data 恒 null，真图来自 POST 响应与云历史，前端按索引保留已知 data；群聊成员回复经此帧交付并携带 `message.speaker`（v17） |
| `session.status` | `{type,sessionId,status,archived}` | running 禁止双发；idle 结束等待但保持 SSE |
| `session.rotated` | `{type,botId,sessionId,newSessionId}` | 会话已无感轮换（v18）：关闭旧流，按既有建连流程接入 `newSessionId`；旧历史保留在合并时间线，不发送欢迎；不写 SSE `id:` |
| `routine.result` | `{type,sessionId,eventId,status:'created'\|'failed'\|'unknown',routine:Routine\|null,error:{code,message,retryable}\|null}` | 对应 `agent.custom_tool_use` 完整云事件并写该事件 `id:`；不回传原始工具参数或云错误正文；failed/unknown 不得展示为创建成功 |
| `skill.result` | `{type,sessionId,eventId,status:'created'\|'created_unbound'\|'failed'\|'unknown',skill:Skill\|null,error:{code,message,retryable}\|null}` | 对应 `create_skill` 的 `agent.custom_tool_use` 完整云事件并写该事件 `id:`；`skill.name` 取云端 display_title（缺省即 frontmatter name）；不回传原始工具参数或云错误正文；created_unbound 携带已建 skillId 但绑定失败，failed/created_unbound/unknown 不得展示为创建并绑定成功 |
| `cursor` | `{type,sessionId}` | 其他完整原始事件：不显示正文，只推进完整事件游标 |
| `error` | `{type,sessionId,error:{code,message,retryable}}` | 显示脱敏错误；流内CACHE_ERROR仅警告缓存写入异常、不丢云消息或关闭正常流，其他永久错误停止重连 |

群聊流口径（v17，C023）：群聊 Session 只订阅主 Session 单路 SSE，不订阅未取证的子线程运行中流。成员发言通过上游 `agent.thread_message_received`（携带 `from_session_thread_id`/`from_agent_name`/正文）直接发射 `message.complete`（附权威 `speaker`），群聊期间不发射成员的 `message.start`/`message.delta`，委派进行中与防双发仍由 `session.status`（running/idle）表达。Coordinator 自身 `agent.message`、`event_start`/`event_delta` 与 `agent.thread_message_sent` 全部屏蔽丢弃（不投影、不缓存），完整事件按 `cursor` 推进游标；`session.thread_created` 触发只读 thread 映射刷新但不发气泡。多轮接力与重复委派按每条完整事件真实 ID 幂等去重、按事件顺序投影，不假设一问一答一子线程。整轮（自 user.message 或 running 起至非取消 idle 止）零成员发言且非用户打断取消时，在 idle 帧后发射一次 `GROUP_NO_MEMBER_REPLY` 脱敏 `error` 帧；用户 cancel 或子线程 `stop_reason:cancelled` 导致的零发言不误报。历史回放不重放旧轮次提示。

会话轮换口径（v18，C025）：水位为本地代理口径——QCA 公开 API 不暴露 token usage（2026-12-14 真实云取证），以当前 Session 本地缓存消息文本字节数与条数对比内部预算（`min(context_window×3 字节, 512KiB)` 与 2048 条，取两者比例较大者），阈值 0.8，纯内部常量、零上下文 UI。Dream `completed` 且 outputs 含合法新 Memory Store 才切指针并轮换；`failed(no_output)`（短对话常见，输出为空 Store）不切不轮换。轮换仅在安全 `idle` 窗口执行，`running`/取消确认期延后，不打断当前轮；轮换新 Session 不写欢迎标记（复用会话规则「无标记会话不补发欢迎」口径）。旧 Memory Store 与 dream_output 孤儿 Store 不自动归档（保留人工处置）。无活跃流时不轮换，下次连接由 `GET /api/bots/:botId/session` 自然选中新 Session（旧已归档从可用集合消失）；错过轮换帧的断线客户端按既有重连/刷新路径发现新 Session。

例：
```text
id: evt_answer
event: qoderbot
data: {"type":"message.complete","sessionId":"sess_demo","message":{"id":"evt_answer","sessionId":"sess_demo","role":"assistant","text":"你好","createdAt":null}}

```
帧以两个换行结束。15秒无数据时写心跳注释，不转成 UI 消息。

生命周期固定：
1. 页面启动先GET config并显示自动恢复等待/失败重试GET入口；后端读取已存PAT只读验证和同步，不产生云写操作。已连接后独立POST environment/default检测/缺失创建qoder-bot-env，不显示环境选择；手动POST config仍先确保默认环境再保存PAT、激活。选择Bot先GET复用原Session及原环境，不产生云写。创建Bot的POST在确认Agent后自动创建Session和欢迎引导，直接进入聊天；部分失败保留Bot并显示初始化重试/核对。旧Bot无会话仍可显式POST开始，已存在无标记会话不补发欢迎。
2. 获取所连接 Session 的云首页历史与最近完整 `latestEventId`（单会话接口），并获取 Bot 级合并时间线快照 → 携带此 `Last-Event-ID` 打开 fetch SSE → 收到 `ready` 才允许发送。SSE、发送、打断与重连补齐仅作用于所连接的最老 Session；其他 Session 内容为进入时快照，刷新/切 Bot/重启后重新合成。后台在写本地 ready 前确认上游响应成功，不把本地响应头写出当作云端已订阅。
3. 空历史没有恢复游标时：先建立并缓冲上游流，再重查历史补齐建连前后的窗口，按完整事件 ID 合并后发送 ready；缓冲队列设 1 MiB 上限，溢出关闭并要求重同步，不能无限积压。
4. 连接断开后保留最终消息，清空未完成 delta 气泡，从最近成功处理的完整事件 ID 重连（1、2、4、8、15秒封顶，切 Bot/卸载即取消）。有在途delta消息时保存其start之前的完整事件ID作为恢复锚点，直到final complete；即使其间收到其他完整事件，重连仍从此锚点重建临时全文。无完整游标时重走补齐流程；失效游标400/404先刷新Session和首页历史，再重新订阅，不自动新建会话。
5. 每个完整事件按 ID 幂等处理；delta 不以消息 ID 整体去重，每条均需追加，但已拥有final complete的消息必须忽略迟到start/delta，不能再次变成临时气泡。最终 `message.complete` 覆盖临时内容。旧页面的历史加载不得倒退 live cursor；不以云事件 ID 的字典序判断新旧。
6. 发送失败区分“明确拒绝”和“可能已被云接收”；后一种保留草稿、显示“结果待确认”，同步历史与 Session 状态，不自动重发、不宣称 exactly-once。
7. 切换 Bot、卸载、修改/清空 PAT 都取消旧流；请求使用包含revision和对应cache引用的配置快照，禁止同一旧连接中混用新PAT或新数据库；断开后文件保留，旧回调不可重新打开库。后台给当前配置内每Session发送加锁，云Session状态仍为事实源；不宣称跨进程或跨客户端事务保证。
8. 收到 `session.rotated`（v18）即关闭旧流，按第 2 条建连流程接入 `newSessionId`：旧 Session 已缓存历史与草稿保留，不发送欢迎，不展示任何上下文数值或进度条；轮换帧丢失（断线/刷新）时由 GET session 发现新 Session，不自动新建会话。
