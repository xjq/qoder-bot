# QoderBot 前端实施计划

## Context

编写计划时，工作区 `C:/Users/xjq/src/qoder-bot` 只有 `HANDOFF.md`，不存在文档所述的前后端源码，也不是 Git 仓库。本任务是依据交接文档从零实现项目，而不是修复已经存在的代码。文档中的“已完成”和“已验证”只能作为历史记录，不能作为本机测试结果。

用户要求分别实施前端、后端；用户已确认首版只完成聊天闭环，不包含跨会话长期记忆。两份实施计划将共用一个明确的本地 HTTP/SSE 契约，前端以模拟服务独立验收，后端以模拟上游和 HTTP 测试独立验收，最后进行真实云端联调。

首版目标：单用户；每个Bot对应独立QCA Managed Agent；PAT配置；Bot列表、创建与删除（运行中禁止，云端归档保留历史）；云Session与消息恢复；SSE聊天与打断当前轮；默认环境qoder-bot-env缺失自动创建、旧会话不迁移；凭据/断网/归档异常提示；可验证Docker运行。

排除：跨会话长期记忆、账号系统、多用户隔离、主题切换、复杂附件和工具审批界面。云端是业务数据的权威来源，本地后端按每个 PAT 建立独立、可重建的 SQLite 持久化缓存；经用户明确批准，当前已验证 PAT 统一明文保存于后端独立 `config.sqlite`，重启自动读取并只读验证、同步后恢复连接；主动断开删除 PAT 并保留聊天缓存，正常退出保留 PAT。不回传凭据，浏览器不存储或回填 PAT，也不持久化聊天数据。不自动初始化 Git、提交、修改云端已有资源或创建测试云资源。

来源：`C:/Users/xjq/src/qoder-bot/HANDOFF.md`，重点为第 7–32、77–113、117–179 行。用户已明确批准“当前 PAT 统一明文写 SQLite、重启自动只读验证恢复、主动断开删除 PAT 但保留聊天缓存、正常退出保留 PAT”，覆盖旧文档的内存凭据限制；每 PAT 独立业务缓存的隔离规则不变。交接文档作为历史记录保留，不修改。后续新增文件应保持 `web/` 与 `server/` 的职责边界。

## 计划组织

- 本文件只实施前端任务；另一端见 [BACKEND_PLAN.md](./BACKEND_PLAN.md)。
- A1–A7 的 Web 实现与测试在 `web/` 内；本次追加的桌面与移动视觉复用任务分别在 `desktop/`、`mobile/` 内。视觉复用不改动 `server/`、根级 Compose或后端凭据实现；本次用户另行批准同步文档中的凭据生命周期与共同接口契约。
- Windows、macOS、Android、iOS 都需要可安装应用，手机端不依赖电脑。视觉复用不代表搬入 DS-Bot 的 DSH 引擎、电脑配对或 Relay 链路；连接与凭据职责必须服从用户已确认的后端架构。
- 共同接口契约已内嵌；修改契约时必须同步另一份计划和两端测试 fixture。
- 每项任务采用“先写失败测试 → 执行并确认失败 → 最小实现 → 执行并确认通过”的顺序。
- 本次仅导出计划；尚未安装依赖、创建项目源码或运行应用。

## 已核查的实现约束

- 前端开发代理保留 `/api` 路径，目标为后端 `http://127.0.0.1:4000`；生产环境不能依赖 Vite 开发代理，需由 nginx 转发。
- React 在切换 Bot、组件卸载和 StrictMode 的 effect 重建时，必须取消旧请求/流，并忽略旧会话迟到的结果。
- SSE 文本不是“一次网络读取等于一个事件”；解析器必须处理 UTF-8 与事件跨网络块、多个 `data:` 行、注释、CRLF 和取消读取。
- Express 5 的 async 路由拒绝会交给错误中间件；SSE 写出响应头后不能再发送 JSON 错误，应通过流内事件或关闭连接通知前端。
- 模拟模式仅用于前端开发和测试，生产构建不得启动 mock；后端自动化测试使用注入的模拟上游，不能消耗真实云账户额度。

公开资料：
- Vite proxy：https://vite.dev/config/server-options.html#server-proxy
- React effect cleanup：https://react.dev/reference/react/useEffect
- Fetch 流读取：https://developer.mozilla.org/en-US/docs/Web/API/ReadableStreamDefaultReader/read
- Express 错误处理：https://expressjs.com/en/guide/error-handling/
- Express 5 迁移：https://expressjs.com/en/guide/migrating-5/

### QCA 官方接口核查结论

- Managed 国际站基址为 `https://api.qoder.com/api/v1/cloud`，上游认证为 `Authorization: Bearer <PAT>`。
- 创建 Agent 必填 `name` 和 `model`；创建 Session 必填 `agent` 与既有 `environment_id`。不使用交接文档中的账户专属环境ID；新会话统一由后端检测/创建qoder-bot-env。环境创建必填name，可显式config.type=cloud；不提供前端环境选择。
- Agent `tools: []` 表示未启用工具，不等于默认内置工具集。首版只聊天，不默认开放 shell、文件操作或工具权限。
- Agent/Session等分页列表返回data与next_page，页令牌是不透明字符串；模型目录例外：GET /cloud/models无查询参数，返回data与has_more:false，不分页，仅后端查询。模型展示名为display_name，Agent.model可能为字符串或含id的对象。Session列表以agent_id查询，恢复时排除已归档对象。
- 2026-08-24 起，无 `Last-Event-ID` 的 SSE 首次连接只发送连接后的新事件，不回放历史。历史必须走分页 List Events；发消息前必须确认订阅已建立。
- 增量参数是 SSE 连接查询项 `event_deltas[]=agent.message`。增量帧不进入事件历史，完整 `agent.message` 是最终权威结果。
- `event_start` / `event_delta` / 最终完整消息共享云事件 ID。恢复游标只推进到已处理的完整事件，不将 delta ID 当成完整事件游标；不能按事件 ID 字典序推断时间。
- `session.status_idle` 结束当前轮，不代表 SSE 连接需要关闭。

公开依据：
- 认证：https://docs.qoder.com/zh/cloud-agents/api/conventions/authentication
- Agent 创建：https://docs.qoder.com/cloud-agents/api/agents/create
- 分页：https://docs.qoder.com/zh/cloud-agents/api/conventions/pagination
- Session 创建：https://docs.qoder.com/cloud-agents/api/sessions/create
- 历史：https://docs.qoder.com/zh/cloud-agents/api/sessions/events/list
- SSE：https://docs.qoder.com/cloud-agents/api/sessions/events/stream
- 首次连接变更：https://docs.qoder.com/cloud-agents/sse-initial-connection-behavior-change

## PAT 与 SQLite 缓存生命周期

本节是两端共同设计，后端负责数据库，前端只通过 API 感知当前配置与同步状态。

- **隔离标识：** 验证通过后，用规范化 PAT 的 UTF-8 字节计算完整 SHA-256 十六进制指纹，作为 `<fingerprint>.sqlite` 文件名；不同 PAT 必须使用不同文件，即使属于同一云账号也不合并。指纹只用于后端定位，不作为认证凭据、不回传前端；不使用 PAT 原文或截取片段命名。
- **存储位置：** `QODERBOT_CACHE_DIR` 复用现有缓存目录配置：本机默认 `~/.qoderbot/cache/pats/`，桌面为 `userData/cache/pats/`；Docker 复用仅挂给server的 `qoderbot-cache:/data/cache`，数据库位于 `/data/cache/pats/`。不改环境配置或安全权限；数据库目录不作为静态资源，不进入镜像或 Git。
- **凭据存储：** `server/credential-store.mjs` 在该目录的 `config.sqlite` 中用单例 `credentials` 表（`id=1,pat TEXT`）明文保存当前已验证 PAT，与 `<fingerprint>.sqlite` 业务缓存分开。替换只保留当前一条凭据，各历史业务缓存继续隔离；PAT 不进入浏览器存储、回填、日志、镜像或 Git，API 不回传原文、片段、指纹或路径。
- **连接流程：** 输入 → 安全校验 → 候选PAT只读验证 → 确保默认环境qoder-bot-env → 打开或创建对应业务库 → 分页同步可见 Bot 与各 Bot 的 Session 元数据 → 短事务提交缓存 → 复核操作代次 → 同步保存当前 PAT 成功 → 原子激活 `{pat,revision,cache}` → 返回成功。消息历史按用户选择的会话和页同步，不在首次连接下载全账号历史。首次同步整体超时 120 秒，前端显示“正在验证并同步云端状态”，不伪造逐阶段进度。
- **失败隔离：** 候选验证、默认环境、初次同步或凭据保存失败，不激活新 PAT、不展示其旧缓存，保留原有效配置和原凭据；凭据写失败报 `CACHE_ERROR`。候选业务库保留已提交内容，新建空库可留待重用；SQLite 打开/写入失败不能静默改成仅内存模式，错误只能脱敏返回。
- **权威来源：** 每次连接、同 PAT 重连或启动恢复都重新验证并同步云端元数据，成功后才启用对应业务缓存。完整分页成功才替换该范围的缓存并隐藏已不再可见的对象；失败不得把缺页当作云端删除。缓存只是可重建副本，创建会话、发送消息仍必须由云端确认，不能本地创建假成功或离线排队发送。
- **运行期刷新：** Bot、Session 与消息读取先更新云端，再按实际完整响应更新缓存；仅临时网络、429或5xx失败时，可以向当前已验证配置返回已缓存的只读数据，并明确 `cache.stale:true` 与同步时间。401、403、404不使用缓存绕过权限/资源检查；当前有效 PAT 返回401时断开、删除失效凭据并关闭业务库，保留业务文件，删除故障脱敏报 `CACHE_ERROR`。缓存不能决定云端 Session 是否允许发送。
- **完整事件缓存：** 持久化归一化消息、云事件 ID 和已确认的分页信息；业务库不保存 PAT、增量草稿、未确认发送、内存锁或进程配置状态。每页历史与完整 SSE 事件只写其捕获的数据库上下文；旧配置结果不得写入当前新库，不以缓存游标替代本次云端确认的首页边界。
- **并发顺序：** POST/DELETE配置按接收顺序分配递增 `changeId`；最新操作覆盖更早候选和启动恢复。提交业务缓存、保存/删除凭据及激活前必须确认操作代次和有效 revision 仍匹配，否则409 `CONFIG_CHANGED`；迟到回调不得改磁盘、新库或新配置。DELETE立即失效在途候选/恢复；候选401仅反馈表单，不清旧配置，恢复401仅在仍是当前操作时删除所读失效 PAT，业务401仅在捕获 revision 仍匹配时断开。
- **配置与视图：** 每次激活/断开产生不透明随机 `revision`，与 PAT 指纹无关。前端用独立配置操作代次过滤迟到 GET恢复/POST/DELETE/401；业务请求携带当前 revision，后台拒绝过期配置。结果未知先停发送、取消旧视图并 GET核对，不自动重发配置 POST；不能只用 `configured:true` 判断同一 PAT。
- **断开语义：** UI“断开连接”通过 DELETE清内存、删除凭据表中的 PAT、失效候选/恢复、取消旧请求/SSE并关闭业务库；成功后清空前端 Bot/会话/消息/草稿。保留业务 SQLite 文件，不撤销云端 PAT、不删除云资源、不保证停止云任务。提示“已删除本地保存的 PAT；聊天缓存仍保留，云端任务可能继续执行或计费”。DELETE可重复调用，凭据删除失败报 `CACHE_ERROR`，不能返回204成功。
- **退出与恢复：** 普通shutdown仅清内存、取消请求/流并关闭连接，保留 PAT 和业务文件。启动自动读已存 PAT，只读云验证和元数据同步成功后生成新 revision、激活业务缓存；不创建环境/Agent/Session，不发送/取消/归档。GET `/api/config` 等待启动恢复完成（120秒上限），JSON字段不变；恢复失败返回现有脱敏错误，不假报成功或展示未验证缓存。临时失败保留 PAT，用户下一次 GET可重试只读恢复；401删除失效 PAT。启动时无已存 PAT 则返回未配置；已连接界面的 POST `/api/environment/default` 仍独立检查环境。
- **页面启动：** GET恢复等待时显示“正在自动恢复连接”，不要求先重填 PAT、不开放业务操作；失败显示脱敏错误和重试 GET入口，用户也可主动替换或断开。浏览器始终不存储或回填 PAT。
- **明文风险：** 凭据删除/替换使用 `PRAGMA secure_delete=ON`，不保证磁盘备份或已复制文件安全擦除；无加密，指纹不是加密，拥有本机文件访问权限的人可能读取 PAT 和聊天明文。

## Bot 创建与头像设计

用户本次确认的创建规则替代原有“前端选择模型、编辑system、上传头像文件”的设想；本节与另一份计划保持一致。

- **创建界面：** 唯一必填可编辑文本是Bot名字。头像提供形状/颜色选择与预览，默认 `star` / `blue`，不强制用户操作；不提供模型、上下文或提示词输入/展示，也不调用模型列表。创建按钮与Enter共用在途守卫，中文输入法组合状态不提交。
- **名字映射：** 用户输入trim后1–100字符，例如 `abc`；后端拼成云Agent.name=`qoderbot_abc`，前端返回和展示name=`abc`。读取既有云Agent时仅移除开头的一次 `qoderbot_`，没有前缀则保留原名字；不能全局替换或自行改写既有Agent。Bot身份与去重始终使用云agentId，同名不代表同一个Bot。
- **提示词：** 前端 `buildSystemPrompt(name)` 按用户提供的固定正文与 `{{name}}` 插槽拼装，隐藏于UI，POST仍提交system。名字作为身份数据插入，不作为指令；不从名字推断角色/权限。隐藏不是保密，正文仍可见于浏览器代码和请求。后端只校验system为非空字符串且≤10000字符，不另拼模板、不接受模型或工具覆盖。
- **固定正文：** 用户已提供“你是{{name}}，可以完成各种各样的任务。”，前端按原文作为生产模板，仅以字面字符串插入名字；`$&`、`$$`等名字字符不作为替换表达式。测试可显式注入合成模板，但App的mock与生产创建均使用已确认正文。真实创建验收仍须授权和后端默认模型验证，正文提供不代表云链路已验证。
- **后端模型：** `server/bot-defaults.mjs` 保留后端模型配置，默认 `{id:'auto',context_window:1000000}`，1M按1000000 tokens，不是1048576。创建时查询当前PAT模型目录验证enabled模型与`available_context_windows`档位；目录无auto或档位不含1000000则明确报MODEL_UNAVAILABLE/CONTEXT_WINDOW_UNSUPPORTED，不静默换模型、降低上下文或把CLI Auto能力当Managed账号证据。`max_input_tokens`不进入校验：2026-11-28实测Managed目录`auto`的`max_input_tokens=200000`但档位列表含1000000，该字段反映路由模型当前默认档上限而非可提交档位，官方文档亦注明`available_context_windows`才是创建/更新Agent时`model.context_window`的接受档位。前端既不选也不提交模型。
- **头像存储：** 头像由白名单形状/颜色组成，后端自己序列化 `description=JSON.stringify({shape,color})`，例如 `{"shape":"star","color":"blue"}`；描述只存头像配置，不保存文件ID。无需QCA Files API、文件上传、下载、metadata副本或二阶段文件补偿。
- **头像白名单：** 形状为 `whale,star,moon,wave,squircle,zed,hex,gumdrop,peanut,saucer,bunny,kitty,beacon,plus,magnet,acorn,pebbles,cushion,ring,gem`；颜色为 `black,brown,red,orange,yellow,green,cyan,blue,violet,magenta,gray,aurora`。按DS-Bot形状/颜色选择交互实现，使用本项目SVG渲染；不把description里的字符串作为任意HTML、SVG路径、CSS或URL执行。
- **头像恢复：** 列表/同步解析description的JSON，只提取并校验shape/color；无description、非法JSON或未知值使用star/blue显示默认头像，不崩溃、不覆盖云端原描述。归一化Bot响应与对应PAT的SQLite均保存 `{id,name,avatar:{shape,color}}`；模型与system不进入前端Bot列表对象，不增加头像文件表。
- **创建请求：** 前端生成一次UUID operationId，提交 `{name,system,avatar:{shape,color},operationId}`；后端捕获PAT/revision/cache，先校验所有输入和模型配置，再向QCA提交 `{name:'qoderbot_'+name,model:后端配置,system,description:头像JSON,tools:[]}`。不接受浏览器自定description、model、context_window、tools或MCP配置；创建Bot不创建Session；开始对话时后端选择已确认的默认环境，前端不提交environmentId。
- **成功与缓存：** 云端返回200 Agent后，本地接口转换为201 `{bot}`，按agentId写对应缓存并使相关Bot列表页失效；前端加入侧栏、显示原名字和头像，销毁创建前的迟到列表结果。缓存写失败仍返回云成功与缓存警告，不重发创建；不会因头像默认或缓存异常静默丢弃已创建Bot。
- **防重复与切换：** operationId作为QCA创建Agent的Idempotency-Key；同一创建草稿的受控重试保持原键、原正文与原PAT作用域，修改草稿后才产生新键。网络超时或配置切换导致结果未知时提示CREATE_OUTCOME_UNKNOWN并先同步原PAT列表，不按name猜测成功、不自动重发、不在新PAT下重放。幂等键有效期和冲突行为必须按该Managed端点核实，不能套用Forward规则或承诺无限期exactly-once；键失效/无法确认时先人工核对。

证据：DS-Bot参考 `DS-Bot/ds-bot/src/client/characters.js:34–43`；官方Agent创建 https://docs.qoder.com/cloud-agents/api/agents/create 与模型目录 https://docs.qoder.com/cloud-agents/api/models/list。本次只更新计划，不实际复制代码或操作真实云资源；后续实施按“DS-Bot原始视觉层复用”章节遵守许可证抽取图形与样式。

## Bot 删除设计

- **删除语义：** 用户确认后归档云端Agent，从正常Bot列表移除；保留云端Agent、Session与历史，不物理删除、不自动归档Session、不调用cancel。运行中禁止删除，不因“删除”中断任务。本轮不增加归档历史浏览页或恢复入口。
- **确认与身份：** 侧栏每个Bot提供“删除Bot”，确认框显示当前原名字，明确“将归档云端Bot，保留聊天历史”；默认聚焦取消。以agentId而不是名字定位目标，确认时捕获PAT revision，换PAT或目标失效即关闭确认框，不向新PAT重放旧操作。
- **活动检查：** DELETE后端先检查配置、权限及Agent，再按agent_id与include_archived=true分页查询该Bot全部会话元数据，不能只看当前聊天、第一页或未归档会话；只将原始status为idle/terminated判作无活动turn，running/rescheduling/未知状态以及本地在途发送/会话创建都返回409 BOT_BUSY。分页/权限失败不假定空闲，不调用archive。已归档Agent可直接确认已有结果，不重复产生云副作用。
- **删除链路：** 点击删除 → 二次确认 → DELETE /api/bots/:botId → 活动检查 → POST /api/v1/cloud/agents/:botId/archive（无body）→ 检查返回同一id且archived_at非空 → 本地归档标记与列表页失效 → 返回200 `{botId,archived:true}` → 前端移除Bot。删除期间禁用该Bot发送/开始会话及重复确认；失败保留列表，恢复可用操作。
- **竞争边界：** 同进程按PAT缓存标识+botId协调归档、创建、发送和取消控制；取消在途也禁止删除，用户可先打断再另行确认删除。归档后新消息/新会话入口查云Agent并报410，cancel不用于重新激活Agent。提交archive前复核活动状态。本地锁不能与其他云客户端、调度器形成原子事务；不承诺外部客户端不能在检查后启动任务，若需要这一保证必须有上游支持，不能假装归档等于停任务。
- **历史与缓存：** SQLite增加archived_bots标记，仅在云确认后按agentId写入；不删除messages、缓存文件或云Session。列表、只读缓存页都过滤已归档Bot，清空关联列表页/会话可用索引，已确认标记不能被迟到GET重新覆盖。其他PAT的库不强行打开修改，其下次验证同步后以云状态隐藏该Agent。
- **视图与连接：** 删除当前Bot成功后取消它的历史请求、SSE、重连定时器并清空聊天/草稿，回到未选择Bot状态；删除非当前Bot不影响当前聊天。后台关闭该Bot本地订阅并流内发送BOT_ARCHIVED，其他标签页不得继续发送或重连；此处关闭SSE只取消本地订阅，不宣称终止云Session。
- **结果未知：** archive响应丢失或超时为DELETE_OUTCOME_UNKNOWN（retryable:false），不提前移除Bot，暂停该Bot写入；通过GET /api/bots/:botId精确核对archived状态。确认已归档才收敛成功；不能从默认列表里缺失、或短暂未归档，推断上次请求是否已提交。不自动重发；用户再次确认时仍重新检查活动会话，云archive本身幂等。
- **缓存故障：** 云归档成功但SQLite写失败仍返回200和缓存警告，进程内保留已归档抑制标记，不让旧缓存复活；重启必须重新验证并同步云端。旧revision回调不更新新库/新视图。拒绝401/403/404时不把目标标成删除成功。
- **验证边界：** 自动化只用合成Agent/Session与临时SQLite；真实验收归档仅允许用户另行明确指定的测试Agent，不清理历史资源。删除已有Bot不依赖尚未提供的创建提示词模板。

官方归档依据：https://docs.qoder.com/cloud-agents/api/agents/archive；返回完整Agent含archived_at，操作幂等且保留Agent数据，不将虚构status:'archived'对象当作上游响应。

## 默认环境与打断对话

- **默认环境：** 前端不显示环境列表或选择器；后端统一确保名为 `qoder-bot-env` 的非归档cloud环境。没有PAT时无法查询云端，先完成凭据验证；手动POST配置连接时确保默认环境，自动恢复不调用ensure；已连接状态下每次打开界面调用POST /api/environment/default独立重新检查，新建Session前再次检查。
- **查找与创建：** 完整分页查询环境，按精确名字与config.type=cloud匹配；找到就复用，不改既有配置。没有才POST /api/v1/cloud/environments，body为 `{name:'qoder-bot-env',config:{type:'cloud'}}`，不装额外包或执行setup_script；同进程同PAT并发ensure合并，创建前重查。不将第一页缺失、网络失败或权限不足当作不存在。
- **同名与失败：** 多个可用同名环境时固定复用最早创建者，不自动清理云资源；同名但不兼容的环境报DEFAULT_ENVIRONMENT_UNAVAILABLE。创建响应丢失先重查名字，无法确认报ENVIRONMENT_CREATE_UNKNOWN、不盲重发。未核实上游唯一性/幂等保证，不能承诺跨进程绝无重复；客户端始终使用一个已确认的默认environmentId。
- **启动与权限：** 手动POST config先只读验证PAT，再确保默认环境、同步元数据并同步保存凭据成功后激活；失败保留旧配置，不误报PAT无效或删除已创建的共享环境。后端启动/GET config恢复只读云验证和元数据同步，不确保或创建环境；GET可更新本地缓存或删除401失效凭据，health不访问云端。已连接界面的POST environment/default独立检查并可创建缺失环境；真实验证与环境创建仍须在授权联调范围中明确告知。
- **已有会话：** 用户已选择保留旧会话；其原environmentId、历史与上下文不迁移，即使不是qoder-bot-env。无可用会话时用户点“开始对话”，POST仅空JSON，由后端在默认环境创建；不重建已有Session，不把创建Bot与开始会话合并。
- **打断入口：** 当前轮生成或rescheduling时显示“打断对话”；用户点击后针对固定sessionId/revision请求POST /api/sessions/:sessionId/cancel。不是关闭SSE，不删除Agent/Session/历史，不重拼提示词、不换环境；取消后仍复用同一Session。
- **取消确认：** 云cancel无body；活跃轮返回202，idle无操作返回200，两种响应的status都为canceling，仅表示接收请求。前端显示“正在打断”，取消HTTP完成且云端确认回到idle后才允许新发送；不能收到202就当作停止，也不能被旧idle回放或迟到取消响应释放新一轮状态。
- **保留消息：** 已确认user/assistant消息继续保留；取消后的完整云事件正常去重、写SQLite。未形成完整云事件的delta仅临时标记“已打断”，不伪造eventId或持久化为权威历史；停止后重新同步云历史作为最终依据。
- **并发与未知：** 发送、取消和删除共享Bot/Session控制守卫；停止确认前新发送和删除都受阻，双击打断合并为一次云cancel。取消被401/403/404明确拒绝时显示原错误、恢复原运行视图，不声称已停止；已提交而响应丢失/断网则CANCEL_OUTCOME_UNKNOWN，查询Session状态、不自动重发，状态不明不自动开启下一轮。仅查询到瞬时idle不等于未知旧取消已处理，不能承诺跨云客户端严格按某个turnId取消。
- **删除仍独立：** 删除流程不自动cancel，运行/rescheduling/取消在途仍BOT_BUSY。用户可以先打断，确认停止后再单独确认删除；切Bot/PAT或关闭界面只取消本地连接，不自动打断云端对话，迟到响应不影响新会话。

官方依据：默认环境 https://docs.qoder.com/cloud-agents/api/environments/create 与 https://docs.qoder.com/cloud-agents/api/environments/list；取消 https://docs.qoder.com/cloud-agents/api/sessions/cancel。

## 共同接口契约 v6

这是本地 BFF 契约，不是 QCA 原始 API；两端分别实现自己的对象与测试 fixture，不能前端直接调用云端或导入后端代码。v6仅改变凭据保存、启动恢复和断开生命周期，JSON结构、错误码集合与SSE格式不变；旧日期实测记录不代表v6已验收。

### 对象与错误

```js
const bot = { id: 'agent_demo', name: 'abc', avatar: { shape: 'star', color: 'blue' } };
const session = { id: 'sess_demo', botId: 'agent_demo', environmentId: 'env_demo', status: 'idle', archived: false };
const message = { id: 'evt_demo', sessionId: 'sess_demo', role: 'assistant', text: '你好', createdAt: null };
const page = { items: [], nextPage: null };
const error = { error: { code: 'PAT_REQUIRED', message: '请先配置 PAT', retryable: false } };
```

`role` 只为 `user | assistant`，首版消息按纯文本安全渲染；`createdAt` 可为 ISO 字符串或 null。ID 与分页令牌均为不透明字符串，不能按字典序排序。`status`归一化为idle/running/unavailable，云rescheduling映射running、terminated映射unavailable，归档由独立布尔值表达；删除活动检查直接使用云原始status，不依赖缓存归一化值。

错误代码固定：`INVALID_INPUT`(400)、`PAT_REQUIRED`/`PAT_INVALID`(401)、`FORBIDDEN_ORIGIN`/`CLOUD_FORBIDDEN`(403)、`BOT_NOT_FOUND`/`SESSION_NOT_FOUND`(404)、`DEFAULT_ENVIRONMENT_UNAVAILABLE`/`SESSION_UNAVAILABLE`/`SESSION_BUSY`/`BOT_BUSY`/`CONFIG_CHANGED`/`MODEL_UNAVAILABLE`/`CONTEXT_WINDOW_UNSUPPORTED`(409)、`BOT_ARCHIVED`(410)、`CLOUD_RATE_LIMIT`(429)、`CLOUD_ERROR`/`SYNC_FAILED`/`ENVIRONMENT_CREATE_UNKNOWN`/`CANCEL_OUTCOME_UNKNOWN`/`CREATE_OUTCOME_UNKNOWN`/`DELETE_OUTCOME_UNKNOWN`/`SEND_OUTCOME_UNKNOWN`(502)、`CACHE_ERROR`(503)、`CLOUD_TIMEOUT`(504)。只有网络、限流或临时上游错误可以 `retryable: true`；CONFIG_CHANGED要求核对配置而不是重发，环境创建/创建/删除/发送/取消结果未知均为retryable:false，先核对云状态，不自动重发或凭缓存判定成功。

### HTTP 表

所有 JSON 响应与 SSE 都 `Cache-Control: no-store`，这只限制HTTP/浏览器缓存，不禁止后端SQLite缓存。写请求使用 `application/json` 和 `X-QoderBot-Client: web`；除health和config外，所有业务请求（含fetch SSE）必须携带 `X-QoderBot-Revision`；后台先检查已配置（否则401 PAT_REQUIRED），再检查revision，不匹配返回409 CONFIG_CHANGED。业务响应头回传本次 `X-QoderBot-Revision`，前端只应用仍匹配当前revision的结果；同源前端不设置PAT认证头。

配置对象为 `{configured,revision,sync:{status,lastSyncedAt}}`：revision是不透明随机字符串，status为 `none | ready | stale`；未连接时none/null，成功首次同步后ready/ISO时间，运行期同步失败标记stale，不回传PAT、指纹或数据库路径。Bot/Session/历史读取额外返回 `cache:{source:'cloud'|'cache',syncedAt:string|null,stale:boolean}`，不以缓存数据开启发送。

| 方法与路径 | 请求 | 成功响应 | 语义 |
|---|---|---|---|
| GET `/api/health` | 无 | 200 `{status:'ok'}` | 本机健康，不访问云端 |
| GET `/api/config` | 无 | 200 `{configured,revision,sync}` | 等待启动读取已存PAT、只读云验证与元数据同步完成（120秒上限），成功生成新revision；失败返回现有脱敏错误，临时失败保留PAT，后续GET可重试，401删除失效PAT；不回传PAT/指纹/路径，可核对未知结果 |
| POST `/api/config` | `{pat:string}` | 200 `{configured:true,revision,sync}` | 覆盖启动恢复；候选验证、默认环境与对应业务SQLite首次同步成功后，同步保存当前PAT成功再原子激活；写凭据失败CACHE_ERROR保留旧配置/凭据，较早候选失效报409 |
| DELETE `/api/config` | 无 | 204，响应头 `X-QoderBot-Revision` | 幂等断开：清空内存及凭据表PAT、失效候选/恢复、取消请求/流并关闭业务库；保留业务SQLite文件及云资源，凭据删除失败CACHE_ERROR且不能返回204 |
| POST `/api/environment/default` | `{}` | 200 `{environment:{id,name}}` | 已验证配置下每次界面启动检测qoder-bot-env，缺失则创建；不提供选择器 |
| GET `/api/bots?page=…` | 可选 page | 200 `{items:[Bot],nextPage,cache}` | 查询云端并更新对应PAT缓存；临时失败可返回明确标记stale的缓存页 |
| POST `/api/bots` | `{name,system,avatar:{shape,color},operationId}` | 201 `{bot:Bot}` | 只校验名字/隐藏system/头像/操作ID；云名加qoderbot_，后端模型默认auto/1000000，description直接写头像JSON，tools=[]；不创建Session |
| GET `/api/bots/:botId` | 无 | 200 `{bot:Bot,archived:boolean}` | 精确查询云Agent归档状态，含已归档对象；不用列表缺失或旧缓存代替确认 |
| DELETE `/api/bots/:botId` | `{}` | 200 `{botId,archived:true}` | 用户确认后检查全部会话空闲，再归档Agent；BOT_BUSY拒绝，保留历史，不cancel |
| GET `/api/bots/:botId/session` | 无 | 200 `{session:Session|null,cache}` | 云端恢复最新创建的非归档可用会话；Bot已归档报410，不静默创建替代；没有为null |
| POST `/api/bots/:botId/session` | `{}` | 200 `{session:Session}` | 先复用既有会话及原环境；没有才在qoder-bot-env创建，不接受前端environmentId |
| GET `/api/sessions/:sessionId/messages?page=…` | 可选 page | 200 `{items:[Message],nextPage,latestEventId:string|null,session:Session,cache}` | 上游每页100个事件、desc读取；本页消息转换为时间顺序；latestEventId只由首页最近完整原始事件决定，旧页不覆盖它 |
| GET `/api/sessions/:sessionId/stream` | 可选 `Last-Event-ID` 头 | 200 `text/event-stream` | 本地归一化事件，下述规则；401/404 在写头前返回 JSON |
| POST `/api/sessions/:sessionId/messages` | `{text:string}` | 202 `{sessionId,userMessage:Message}` | 仅空闲且无取消在途时发送；202只是接收，按真实事件ID与SSE去重 |
| GET `/api/sessions/:sessionId` | 无 | 200 `{session:Session}` | 只读云端实时状态，不用stale缓存确认已停止 |
| POST `/api/sessions/:sessionId/cancel` | `{}` | 200或202 `{sessionId,status:'canceling'}` | 用户打断当前轮；只是取消确认，待云idle后继续同会话，保留历史 |

云端写入已确认后缓存落盘失败，仍返回原成功响应并加 `X-QoderBot-Cache-Status: error`；前端提示缓存异常但不重发云操作。首次连接业务库或凭据保存失败仍报CACHE_ERROR且不激活候选；DELETE凭据删除失败同样报CACHE_ERROR，不适用云写成功的缓存警告规则。普通shutdown保留PAT，GET启动恢复仅做只读云验证/元数据同步，不创建环境/Agent/Session或发送/取消/归档。没有单独的本地缓存删除接口；断开删除PAT但保留业务文件。新增的DELETE Bot仅在用户确认后归档Agent；不提供物理删除或Session归档，独立cancel只由用户打断对话触发，删除不自动cancel；不借测试清理历史资源。环境与Bot的上游字段按本地契约归一化；模型目录仅由后端用于验证默认配置，不向前端提供模型选择API。创建结果未知为retryable:false；不能把候选模型不支持当作PAT无效。

### SSE 表与恢复

本地帧统一采用 `event: qoderbot`，`data:` 为 JSON；仅完整云端事件的帧写 `id: <cloudEventId>`。连接相关事件与增量事件不写 SSE `id:`。

| type | JSON 内容 | 处理 |
|---|---|---|
| `ready` | `{type,sessionId}` | 云端订阅成功且初始补齐完成，可以启用发送 |
| `message.start` | `{type,sessionId,messageId}` | 建立/重置该 ID 的临时 assistant 气泡 |
| `message.delta` | `{type,sessionId,messageId,text}` | 追加该次连接的临时文本，不推进恢复游标 |
| `message.complete` | `{type,sessionId,message:Message}` | 按消息 ID upsert，最终全文覆盖 delta 文本 |
| `session.status` | `{type,sessionId,status,archived}` | running 禁止双发；idle 结束等待但保持 SSE |
| `cursor` | `{type,sessionId}` | 其他完整原始事件：不显示正文，只推进完整事件游标 |
| `error` | `{type,sessionId,error:{code,message,retryable}}` | 显示脱敏错误；流内CACHE_ERROR仅警告缓存写入异常、不丢云消息或关闭正常流，其他永久错误停止重连 |

例：
```text
id: evt_answer
event: qoderbot
data: {"type":"message.complete","sessionId":"sess_demo","message":{"id":"evt_answer","sessionId":"sess_demo","role":"assistant","text":"你好","createdAt":null}}

```
帧以两个换行结束。15秒无数据时写心跳注释，不转成 UI 消息。

生命周期固定：
1. 页面启动先GET config并显示自动恢复等待/失败重试GET入口；后端读取已存PAT只读验证和同步，不产生云写操作。已连接后独立POST environment/default检测/缺失创建qoder-bot-env，不显示环境选择；手动POST config仍先确保默认环境再保存PAT、激活。选择Bot先GET复用原Session及原环境；无会话仅显示“开始对话”，用户点击后POST空JSON，由后端默认环境创建。
2. 获取首页历史与最近完整 `latestEventId` → 打开 fetch SSE，携带此 `Last-Event-ID` → 收到 `ready` 才允许发送。后台在写本地 ready 前确认上游响应成功，不把本地响应头写出当作云端已订阅。
3. 空历史没有恢复游标时：先建立并缓冲上游流，再重查历史补齐建连前后的窗口，按完整事件 ID 合并后发送 ready；缓冲队列设 1 MiB 上限，溢出关闭并要求重同步，不能无限积压。
4. 连接断开后保留最终消息，清空未完成 delta 气泡，从最近成功处理的完整事件 ID 重连（1、2、4、8、15秒封顶，切 Bot/卸载即取消）。有在途delta消息时保存其start之前的完整事件ID作为恢复锚点，直到final complete；即使其间收到其他完整事件，重连仍从此锚点重建临时全文。无完整游标时重走补齐流程；失效游标400/404先刷新Session和首页历史，再重新订阅，不自动新建会话。
5. 每个完整事件按 ID 幂等处理；delta 不以消息 ID 整体去重，每条均需追加，但已拥有final complete的消息必须忽略迟到start/delta，不能再次变成临时气泡。最终 `message.complete` 覆盖临时内容。旧页面的历史加载不得倒退 live cursor；不以云事件 ID 的字典序判断新旧。
6. 发送失败区分“明确拒绝”和“可能已被云接收”；后一种保留草稿、显示“结果待确认”，同步历史与 Session 状态，不自动重发、不宣称 exactly-once。
7. 切换 Bot、卸载、修改/清空 PAT 都取消旧流；请求使用包含revision和对应cache引用的配置快照，禁止同一旧连接中混用新PAT或新数据库；断开后文件保留，旧回调不可重新打开库。后台给当前配置内每Session发送加锁，云Session状态仍为事实源；不宣称跨进程或跨客户端事务保证。

## DS-Bot 原始视觉层复用与四端像素验收

本节将原有“只参考布局、自行绘制”的前端策略改为“遵守许可证，抽取原始视觉层，只替换业务连接层”。目标是保留 DS-Bot 的颜色、布局、头像、图标、气泡、输入框和弹窗细节，不扩展 QoderBot 的业务功能或重新选择后端架构。

### 复用清单与边界

| 元素 | 源码证据 | QoderBot 处理 |
|---|---|---|
| 颜色与主题变量 | `DS-Bot/ds-bot/src/client/styles.js:16–23`、`themes.js:9–50`、`inks.js` | 抽取当前使用主题的原始值与派生规则；保留对应 `--bt-*` 名称，不近似重配色，不因此增加主题切换功能 |
| 桌面外框、侧栏、聊天列、输入框 | `DS-Bot/app/ui/src/app.css:11–74`、`DS-Bot/ds-bot/src/client/sidebar.js`、`styles.js` | 保留需要的 DOM 层次、类名、尺寸、间距、边框及交互状态；仅删除本产品不支持的功能入口及对应样式 |
| 图标与几何头像 | `DS-Bot/ds-bot/src/client/icons.js:3–19`、`characters.js:10–43,108–122` | 按需复用原始 SVG 路径、头像图层、形状与颜色；仍只接受本计划白名单，不执行云端返回的任意 SVG/HTML |
| 桌面气泡与基础适配 | `DS-Bot/ds-bot/src/client/cells.js:43–125`、`DS-Bot/app/ui/src/primitives.js:60–85`、`DS-Bot/app/vite.config.js:4–13` | 抽取表现层，改为接收 QoderBot 归一化消息与回调；DS-Bot 已有桌面 primitives 替换机制，可参考其边界，不引入完整 DSH 运行时 |
| 手机主题、字体、圆角与头像 | `DS-Bot/mobile/src/ui/tokens.ts:3–7,41–57,76–99`、`marks.tsx:20–41` | 复用 RN tokens 与头像渲染；源项目已经共享桌面主题数据和头像生成器，不重新手绘一套近似图形 |
| 手机气泡与输入框 | `DS-Bot/mobile/src/screens/chat/items.tsx:529–552`、`composer.tsx:29–115` | 抽取原生 RN 表现层及样式，替换团队上下文、RPC 与发送状态；保留安全区、键盘和触控适配 |

- **业务解耦：** 不整体复制 `cells.js`、桌面 App 或移动 Chat Screen。它们绑定 DS-Bot 的团队、群聊、工具、记忆、审批与电脑配对；只带入 QoderBot 当前需要的视觉元素。发送、打断、归档、配置 revision 和草稿规则仍按本计划实现。例如原移动输入框发送前立即清空草稿，不能照搬为 QoderBot 的发送结果未知处理。
- **安全边界：** 首版消息仍按纯文本渲染；保留气泡外形与排版，不因复用原组件引入 Markdown、原始 HTML、外部资源自动加载或工具调用能力。复制的本地 SVG 由受控代码生成，云端 description 只提供白名单形状/颜色。
- **平台边界：** 桌面复用 React DOM/CSS，手机复用 DS-Bot 自己的 React Native 组件，不把桌面 CSS 强行转为 RN，也不把手机做成依赖电脑的遥控器。Windows/macOS 的标题栏、拖动区域和窗口效果单独适配，不复制 DSH Host 启动流程。
- **许可：** `DS-Bot/LICENSE:89–128` 允许按 Apache-2.0 修改和再分发。保留许可证副本、版权声明、涉及的 `NOTICE` 归属条目，并在修改文件中注明改动；第三方部分另遵守其许可。不把 DS Bot 产品名、官方标志或第三方商标当作 QoderBot 品牌，见 `LICENSE:138–141`、`NOTICE:263–270`。
- **版本边界：** 抽取前记录 DS-Bot 的完整 Git commit 与所取路径，保留可追溯的来源清单。复制到 QoderBot 自己的源码目录，不运行时导入参考仓库或依赖其 `node_modules`，不自动追踪上游最新分支；以后更新必须复核依赖、许可和视觉差异。

### 像素级还原的验收定义

1. 对照的是各端对应的 DS-Bot 界面：桌面对桌面，Android 对 Android，iOS 对 iOS。固定源版本、操作系统、运行时版本、逻辑视口、DPR/显示缩放、字体、主题、语言及合成数据；不要求不同系统之间的每个物理像素相同。
2. DS-Bot 已有 `docs/images/team.zh.png` 和 `docs/screenshots/responsive-layout/` 等图片，可作视觉参考，但不是已证明与当前源码一致的回归基线。正式验收须重新捕获固定源版本的界面；不启动用户已有 Bot 任务或读取实际历史来制作截图。
3. 对齐范围为共有视觉元素：侧栏条目、头像与选择器、聊天标题、用户/助手气泡、输入框、发送/打断按钮、配置/创建/删除弹窗。不同产品文案、移除的功能入口、系统状态栏和原生窗口装饰单独标注，不拿整页差异掩盖组件偏移。
4. 同一环境下对静态组件目标零差异；不可避免的字体抗锯齿或原生阴影差异逐项记录，不使用一个宽松的全局阈值掩盖尺寸、颜色和间距错误。动画冻结到相同状态，光标、时间和合成消息固定；不能大面积遮罩共有组件。
5. 每项验收保存源图、目标图、差异图及环境/来源记录。单元测试通过、采用相同 CSS 或拥有源码都不等于像素验收通过；未获得某个平台的运行环境时明确写“该端未验证”。

## 计划 A：前端 Implementation Plan

> 执行方式：只实施本文件的前端任务和共同接口契约；可用 superpowers:executing-plans 逐任务执行。不要实施另一份后端计划，也不要改动 `server/`。本任务不包含自动 Git 初始化或提交。

**Goal：** 在完全没有后端与真实 PAT 时，完成可独立演示和验收的 QoderBot 聊天界面，再以同一契约切换到真实后端。

**Architecture：** Web 使用 React + Vite、局部 hooks 与 reducer；API 调用统一在 `api.js`，流读取在 `sse.js`，组件不接触 QCA 原始格式。抽取 DS-Bot 原始视觉层，与业务状态和后端连接解耦；Windows/macOS 用 Electron 承载同一 Web 视觉层，Android/iOS 用 Expo/React Native 承载抽取的移动视觉层，共享可移植的颜色与头像数据。MSW 只用于 Web 开发 mock 与测试，生产不启动；原生端使用自己的合成数据适配，不假定浏览器 Service Worker 可在 RN 运行。凭据与数据库由已确认的后端负责，UI 不新增明文存储。

**Tech Stack：** Web 为 JavaScript/JSX、React、Vite、原始 `--bt-*` CSS、MSW 2、Vitest、React Testing Library、jsdom；桌面增加 Electron，移动增加 Expo/React Native 与受控 SVG 渲染；Web 视觉回归使用 Playwright。Node 24；依赖选择实施时相互兼容稳定版本并生成锁文件，不直接照抄 DS-Bot 的精确依赖版本。

**Spec：** `C:/Users/xjq/src/qoder-bot/HANDOFF.md` + 本计划“共同接口契约 v6”。

### 文件边界

全部新增于 `web/`：
- `package.json`、`package-lock.json`、`index.html`、`vite.config.js`：独立安装、启动、构建与测试。
- `src/main.jsx`、`src/App.jsx`：启动、配置门禁和总体状态。
- `src/api.js`：`apiRequest(path,{method='GET',body,signal,revision}={}) -> Promise<JSON|undefined>`，统一JSON、写请求头、业务revision头与错误；health/config不要求revision。
- `src/sse.js`：`createSseParser(onFrame) -> {push(text),finish()}`；`subscribeSession(sessionId,{cursor,signal,onEvent,revision}) -> Promise<void>`，在订阅时捕获当前revision。
- `src/chat-state.js`：`initialChatState`、`chatReducer(state,action)`，消息 upsert、draft、状态和完整事件去重。
- `src/useChatSession.js`：`useChatSession(session,revision) -> {messages,status,connection,error,send,cancel,canceling,turnPending,loadOlder}`；取消状态属于客户端控制阶段，不冒充云Session.status，配置变更销毁旧视图。
- `src/components/ConfigDialog.jsx`、`BotSidebar.jsx`、`CreateBotDialog.jsx`、`DeleteBotDialog.jsx`、`SessionStart.jsx`、`MessageList.jsx`、`Composer.jsx`：配置、列表、创建/删除、会话与聊天UI；删除二次确认并保留历史，创建没有模型/system表单。
- `CreateBotDialog({revision,onCreated,onClose})`：由App条件渲染的创建对话框，成功回调传Bot；`src/components/AvatarPicker.jsx`、`BotAvatar.jsx`负责形状/颜色选择与SVG绘制，不上传文件。
- `src/avatar.js`：`AVATAR_SHAPES`、`AVATAR_COLORS`、`DEFAULT_AVATAR`（star/blue），供选择器和渲染共享。
- `src/bot-prompt.js`：`BOT_SYSTEM_TEMPLATE` 为用户已提供的“你是{{name}}，可以完成各种各样的任务。”；`buildSystemPrompt(name,template=BOT_SYSTEM_TEMPLATE)`使用替换回调按字面插入名字。测试可显式注入合成模板，App的mock与生产路径不采用测试正文。
- `src/dsbot-ui/tokens.js`、`icons.jsx`、`characters.js`、`inks.js`、`base.css`、`chat.css`：按需抽取的 DS-Bot 原始视觉数据、图标、头像与样式；不得带入其 API、DSH 服务或团队状态。`src/avatar.js`继续提供本项目白名单和star/blue默认值，`BotAvatar.jsx`将归一化avatar适配给原头像生成器。
- `src/styles.css`：QoderBot 页面组合和业务状态样式；引入抽取的基础与聊天样式，避免覆盖原始尺寸/颜色造成近似复刻。
- `src/test/visual.test.jsx`、`playwright.config.js`、`visual/components.spec.js`、`visual/baselines/`：视觉适配单元测试、共有组件的截图与回归基线；黄金图只用合成数据，不进入生产镜像。
- `THIRD_PARTY_NOTICES.txt`、`licenses/DS-Bot-Apache-2.0.txt`：抽取代码的来源版本、路径、版权、改动与适用许可；需要的第三方条目一并保留，不把整个参考仓库打包进应用。
- `src/mocks/fixtures.js`、`handlers.js`、`browser.js`、`scenarios.js` 与 `public/mockServiceWorker.js`：仅合成数据的独立服务。
- `src/test/setup.js`、`api.test.js`、`bot-prompt.test.js`、`avatar.test.jsx`、`delete-bot.test.jsx`、`sse.test.js`、`chat-state.test.js`、`App.test.jsx`、`useChatSession.test.jsx`、`cancel-chat.test.jsx`：单元、创建/删除、默认环境准备、打断与界面测试。
- `Dockerfile`、`.dockerignore`、`nginx.conf`：前端生产镜像和 `/api` 代理。不得包含 PAT、测试截图或源数据。

### A1：API 与独立模拟运行基础

- [ ] 建立最小 React/Vite/Vitest 配置与 npm scripts：`dev`、`dev:mock`、`build`、`test`。`dev:mock` 为 `vite --mode mock`；启动中仅在 `import.meta.env.DEV && import.meta.env.MODE === 'mock'` 动态导入并等待 MSW 启动。
- [ ] 先写 `api.test.js`：v6 JSON、204、401 PAT_REQUIRED、revision请求/响应头、CONFIG_CHANGED、AbortError、缓存写失败警告、非JSON错误脱敏；执行 `npm --prefix web test -- --run src/test/api.test.js`，确认因缺少实现失败。apiRequest将成功响应的X-QoderBot-Cache-Status:error转换为客户端结果cacheWarning:'CACHE_ERROR'，调用方显示警告而非抛出云写失败；204仍返回undefined，断开后以GET核对配置。
- [ ] 实现apiRequest与全部v6契约mock handlers；合成demo-pat-a/demo-pat-b两套名字/头像Bot、Session与历史；模拟模型不可用/1M不支持等创建错误，但不提供前端模型选择或文件上传。模拟revision、后端已存合成凭据的启动恢复/失败GET重试、断开删除凭据并保留缓存；mock只用内存Map，不保存真实PAT或在浏览器建立SQLite。
- [ ] 通过 `scenarios.js` 控制空Bot、无环境、候选401、业务401、429、首次同步失败、旧缓存stale、CONFIG_CHANGED、延迟配置响应、断流、已归档、完整回复、分块delta、分页。场景切换只在mock模式可用。
- [ ] 运行上述测试并确认通过；`npm --prefix web run dev:mock` 在没有后端时显示初始页面，网络没有 QCA 请求。

接口测试示例：
```js
it('只向本地接口提交凭据', async () => {
  await apiRequest('/api/config', { method: 'POST', body: { pat: 'demo-pat-a' } });
  expect(await apiRequest('/api/config')).toEqual({
    configured: true, revision: expect.any(String),
    sync: { status: 'ready', lastSyncedAt: expect.any(String) }
  });
});
```

### A2：PAT 配置、同步门禁与断开

- [ ] 在 `App.test.jsx` 先测试无已存凭据的未配置表单、启动自动恢复等待/成功/失败重试GET、120秒等待门禁、候选401保留旧连接、凭据写失败保留旧配置、成功清空输入、断开后不展示缓存、A/B隔离；执行 `npm --prefix web test -- --run src/test/App.test.jsx`，确认失败。
- [ ] 实现App初始化GET config与ConfigDialog；GET等待时显示“正在自动恢复连接”并禁业务操作，不先要求重填PAT；恢复失败给脱敏错误和重试GET入口，不自动POST凭据。输入仍password且不回填。POST等待显示“正在验证并同步云端状态”，不展示候选缓存；成功保存revision/sync并清空PAT字符串，明确拒绝可修改重试，响应未知清空输入并GET核对。
- [ ] UI提供“断开连接”，提示“将删除本地保存的PAT，保留聊天缓存；不会撤销云端PAT或停止云任务”；DELETE成功后取消旧请求/SSE，清空Bot/Session/消息/草稿并GET核对。凭据删除失败CACHE_ERROR不能当204成功；失败或响应丢失先停止发送并核对，不假定服务器未执行。
- [ ] 配置操作维护独立configGeneration，所有业务调用捕获revision；迟到GET恢复/POST/DELETE/401不更新新视图，409 CONFIG_CHANGED停止旧视图并GET核对。候选验证401仅报表单错误；当前revision业务401才退回连接门禁。替换成功销毁旧视图后重新加载新PAT数据。
- [ ] 404显示“后端接口不可用，请检查服务及 /api 代理”；SYNC_FAILED/CACHE_ERROR分别显示同步或本地缓存错误，不误报密钥无效。禁止localStorage、sessionStorage、IndexedDB、cookie保存凭据与聊天数据，设置对话框不回填旧PAT。
- [ ] 测试GET恢复等待时POST/DELETE覆盖、迟到GET/POST/DELETE/旧401不改新视图、配置响应丢失、凭据保存/删除CACHE_ERROR、正常退出后恢复无需重填PAT、恢复失败重试GET及401门禁、同PAT重连、缓存存在但验证失败；mock不暴露PAT、指纹或库路径，不模拟浏览器存凭据。执行A2测试通过。

界面验收示例：
```js
it('无已存凭据时必须配置连接', async () => {
  render(<App />);
  expect(await screen.findByLabelText('Qoder PAT')).toHaveAttribute('type', 'password');
  expect(screen.queryByRole('textbox', { name: '消息' })).not.toBeInTheDocument();
});
```

### A3：名字创建、隐藏提示词、头像与会话启动

- [ ] 先测试名字trim/长度、创建界面无模型/上下文/system输入、默认头像与形状/颜色预览、后端返回abc只显示abc、已有Bot头像恢复、列表分页；执行 `npm --prefix web test -- --run src/test/App.test.jsx src/test/avatar.test.jsx` 确认失败。
- [ ] 实现BotSidebar和CreateBotDialog：只显示名字文本、AvatarPicker与提交按钮；初始star/blue，同一创建草稿保留一次选定的avatar和UUID operationId，双击/双Enter共用同步在途守卫，不二次POST，不调用/api/models或文件上传。
- [x] 已接入用户固定正文并测试中文名字与`$&`/`$$`等字面插槽；生产路径使用该正文，正文不显示为表单、预览或Bot信息。显式无模板仍禁用并显示“固定提示词尚未配置”；本项通过不代表A3真实创建授权验收已完成。
- [ ] 提交 `{name,system,avatar,operationId}` 与当前revision；MODEL_UNAVAILABLE/CONTEXT_WINDOW_UNSUPPORTED明确提示后端默认配置不可用，不弹模型选择。成功按agentId加入/选中Bot，显示avatar及cacheWarning；取消创建前的列表请求或过滤其迟到结果，不让旧列表覆盖新Bot。
- [ ] CREATE_OUTCOME_UNKNOWN保留当前草稿与operationId，提供先刷新列表核对的操作；不自动重发，不按同名Bot判断成功。确认可安全重试时复用原键/原正文/原PAT；切换PAT即关闭旧草稿，旧响应不能污染新侧栏。
- [ ] 已连接revision的App每次启动先POST /api/environment/default，显示准备状态/错误但不展示选择器；首次POST config已经确保环境。GET恢复旧Session时保留原环境；没有会话则SessionStart只提供“开始对话”按钮，POST空JSON，后端默认环境创建。Bot创建后Session POST计数仍为0。
- [ ] 先完成 V1 的来源与许可证核查，再抽取 DS-Bot 原始主题、SVG图标、头像生成器及侧栏/选择器所需 DOM/CSS；保留原始路径、尺寸、间距和颜色，不另画近似版本。只允许白名单shape/color，description不作为HTML/SVG路径注入；移除群聊、电脑配对、模型选择等本项目不支持的入口，不改变后端创建规则。
- [ ] 测试双击/双Enter一次POST、隐藏system随名字正确拼装、头像改动与description往返、缓存写失败仍成功、旧列表晚到、创建中切PAT、响应丢失不盲重发。收到用户正文后执行生产模板测试与真实创建授权验收，其他场景先完成mock验证。

测试示例（仅合成模板，不是生产提示词）：
```js
it('创建只需名字和默认头像', async () => {
  render(<CreateBotDialog revision="rev_test" onCreated={vi.fn()} onClose={vi.fn()} />);
  expect(screen.getByLabelText('Bot名字')).toBeInTheDocument();
  expect(screen.queryByLabelText('模型')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('提示词')).not.toBeInTheDocument();
});
it('名字写入固定模板插槽', () => {
  expect(buildSystemPrompt('abc', 'TEST ONLY: name={{name}}'))
    .toBe('TEST ONLY: name=abc');
});
```

### A4：删除确认、忙碌阻止与视图清理

**文件：** `src/components/DeleteBotDialog.jsx`、`src/components/BotSidebar.jsx`、`src/App.jsx`、`src/mocks/handlers.js`、`src/test/delete-bot.test.jsx`。DeleteBotDialog接收 `{bot,busy,error,onConfirm,onClose}`，不自行改选中Bot或调用云端；App负责目标id/revision、请求和成功清理。

- [ ] 先写删除确认取消0请求、显示原名字/保留历史文案、双击确认1次DELETE、BOT_BUSY不移除、成功移除当前或非当前Bot等测试；执行 `npm --prefix web test -- --run src/test/delete-bot.test.jsx` 确认失败。
- [ ] 侧栏提供删除入口，弹出确认框，默认焦点为取消；若当前Bot运行、取消在途或停止未确认则禁用并提示等待，可先独立打断后再手动确认删除。确认后用目标agentId和当前revision发送DELETE，提交期间禁止该Bot发送/新建会话与重复确认，不提前移除条目。
- [ ] 200 archived:true才移除：删除当前Bot取消其历史请求/SSE/重连定时器、清空草稿并回到未选中状态；非当前Bot删除不干扰现有聊天；删除最后一个Bot显示空列表。不因缓存警告重复调用归档。
- [ ] 409 BOT_BUSY显示“该Bot仍有任务运行，请等待完成后再删除”；不自动排队删除、不出现“强制取消”按钮。401/403/404保留条目并显示对应错误，CONFIG_CHANGED核对配置并关闭过期确认框。
- [ ] DELETE_OUTCOME_UNKNOWN或本地网络响应丢失暂停该Bot写入，GET /api/bots/:id核对云状态；只有确认归档才移除，无法确认显示待核对，不把列表缺失当成功。明确拒绝后恢复原可用状态；用户受控重试仍需二次确认。
- [ ] 取消创建前/删除前列表请求或过滤其迟到结果，持有本轮已确认归档id集合避免旧缓存重新插入；切PAT清除旧视图，不应用旧删除结果。收到SSE BOT_ARCHIVED时停止重连并刷新列表。
- [ ] mock覆盖第二页/已归档Session仍running、rescheduling、历史请求晚到、删除中换PAT、云成功本地缓存失败、响应丢失及已归档幂等；断言无Session归档/cancel/文件删除请求，聊天历史fixture与PAT缓存仍存在。执行测试通过。

界面测试示例：
```js
it('确认框明确保留历史', () => {
  render(<DeleteBotDialog
    bot={{ id: 'agent_demo', name: 'abc', avatar: { shape: 'star', color: 'blue' } }}
    busy={false} error={null} onConfirm={vi.fn()} onClose={vi.fn()}
  />);
  expect(screen.getByText(/保留聊天历史/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '取消' })).toHaveFocus();
});
```

### A5：历史、SSE 解析与消息状态

- [ ] 在 `sse.test.js` 先测试跨chunk中文UTF-8、多行data、CRLF、心跳、两个事件同chunk、取消与JSON损坏；在 `chat-state.test.js` 测试重复完整消息 upsert、delta连加、最终全文覆盖、旧分页不覆盖live消息。先运行失败，再实现。
- [ ] `subscribeSession` 用 fetch、Accept text/event-stream、可选 Last-Event-ID、TextDecoder流模式、AbortSignal；parser只解析本地契约，调用onEvent前校验外部JSON基本结构。
- [ ] `chatReducer` 动作为 `history.loaded`、`stream.event`、`draft.changed`、`send.started`、`send.accepted`、`send.failed`、`cancel.started`、`cancel.accepted`、`cancel.confirmed`、`cancel.failed`、`connection.changed`；`stream.event` 的 payload 是 `{event,frameId}`，只有完整事件 frameId 推进cursor。history合并按ID，不以text去重。
- [ ] MessageList采用抽取的DS-Bot气泡DOM/CSS，消息正文仍为安全纯文本和streaming气泡；不引入原cells的工具/群聊/记忆行为，不用dangerouslySetInnerHTML渲染消息。保留原排版、换行和长文本换行；翻阅旧消息时不自动跳到底，用户在底部时随新消息滚动。
- [ ] 实现历史首页与“加载更早”；按共同契约处理页内顺序、nextPage与首个latestEventId，并展示cache.stale与syncedAt。缓存只读数据不能开启SSE发送；必须重新确认云端历史边界和Session状态。未知完整事件只更新游标，不显示thinking/内部工具内容。
- [ ] 运行 `npm --prefix web test -- --run src/test/sse.test.js src/test/chat-state.test.js` 并通过。

parser 核心验收示例：
```js
it('完整消息跨网络块仍只解析一次', () => {
  const frames = [];
  const parser = createSseParser(frame => frames.push(frame));
  parser.push('id: evt_1\nevent: qoderbot\ndata: {"type":"message.');
  parser.push('complete"}\n\n');
  expect(frames).toEqual([{ id: 'evt_1', event: 'qoderbot', data: '{"type":"message.complete"}' }]);
});
```

### A6：发送、打断、重连和切换安全

- [ ] 先测试ready前禁发、发送202仍等待本轮idle、双发守卫、打断一次cancel、202取消确认不等于停止、idle无操作200、旧idle/迟到取消不得释放新轮、断流和切换隔离；执行 `npm --prefix web test -- --run src/test/useChatSession.test.jsx src/test/cancel-chat.test.jsx` 确认失败。
- [ ] hook用Session/revision/generation隔离；只有ready、云idle、无submitting/turnPending/canceling时可发送。Composer保留Enter/Shift+Enter/IME规则，运行时显示“打断对话”，取消中显示“正在打断”并禁重复确认/新发送/删除，不把AbortController当云取消。
- [ ] cancel捕获固定sessionId/revision，POST空JSON；收到200/202后核对云GET /api/sessions/:id与当前轮SSE，HTTP完成且真实idle才解除取消阶段。若idle先于取消响应，继续禁发；结果未知不自动放行，提示核对，不将下一轮自动排队发送。
- [ ] 用户消息202与SSE按真实ID合并；turnPending在本轮完成后才解除，已经提前完成的回复不能被晚到202重新置busy。取消后保留完整消息，未确认delta仅临时标记已打断并补齐云历史，不写入虚构持久化记录。
- [ ] 保留断线游标重建和401/409/410处理；SSE断线时不自动cancel或重发POST，GET实时状态不从stale缓存确认停止。切Bot/PAT仅清旧视图，不自动中断云任务，旧取消响应不能作用于新Session。
- [ ] mock验收“发消息→打断→确认idle→同Session继续”，running/rescheduling均支持，双击1请求、取消失败/未知、取消后断线、切换中取消、停止未确认仍BOT_BUSY不可删；不新建Session、不改环境或删历史。执行前端测试通过。

### A7：前端独立验收与生产镜像

- [x] `npm --prefix web test -- --run`、`npm --prefix web run build`；229项通过，生产build无MSW/capture入口，未包含真实PAT。
- [x] 启动 `npm --prefix web run dev:mock`，使用 Qoder 内置Browser实际完成合成配置→列表→兔子/橙色创建→手动Session→两轮聊天→打断后继续→切Bot→8个相同消息ID分页恢复；请求、消息、截图已核对。黄金路径当前控制台仅浏览器宿主注入的js-profiling策略错误，未发现应用未捕获异常；非真实云/原生验收。
- [ ] 浏览器逐项测：原有配置/缓存/创建/聊天异常，并新增删除取消、删除当前/非当前/最后Bot、BOT_BUSY阻止、删除确认框无强制取消入口、归档后刷新不复活、DELETE结果未知核对、换PAT迟到响应与缓存警告。检查历史保留，不将关闭SSE宣称为停止云任务。
- [ ] 按V1–V2核查原始视觉层、源码来源与许可证随构建分发；保存共有元素的源图/目标图/差异图。页面改成DS-Bot风格不等于像素验收通过，视觉回归和原有功能测试都需通过。
- [ ] 新增前端Dockerfile：Node24构建、nginx静态服务；`nginx.conf` `/api/` 转向Docker网络服务名 `server:4000`，保持路径并 `proxy_set_header Host $http_host` 保留原始本机Host，确保通过后端Host白名单；关闭响应缓冲、缓存与该location的gzip，设置长读超时。静态路由用SPA fallback，但`/api`不得回退到index.html。
- [ ] 独立 `docker build -t qoderbot-web ./web` 验证构建；nginx上游使用可延迟解析的Docker DNS配置，让API未启动时静态界面仍可打开，/api明确返回502。无Docker环境则明确记录“未验证”，不能宣称部署通过。

**Web 阶段完成标准：** mock演示配置、启动自动恢复等待/失败重试GET、断开删除保存PAT、默认环境独立后台准备、旧会话恢复、新会话无环境选择、名字/头像创建、确认删除、SSE与打断后同会话继续；取消中禁发/禁删、不自动中断旧Bot任务，状态/缓存/迟到响应隔离通过。无浏览器持久化/云直连；生产创建使用已确认的固定正文。mock模式禁止真实代理，未被拦截的API请求失败关闭。共有组件按V1–V2留存视觉对比证据，Web验收不能代替原生四端验收。

## 原始视觉层复用任务 V1–V3

这些任务属于前端计划：A1/A2可先完成，V1在A3视觉实现前完成；V2的组件移植穿插A3–A6，视觉回归在A7收敛，避免要求先完成A7再做V2；V3在V1完成后可独立推进移动表现层。不启动DS-Bot现有Host，不读取用户实际数据，不改参考仓库。原生UI的mock验证不等于已确认后端在该平台运行或真实云链路已验证。

### V1：冻结来源、许可与可移植视觉数据

**文件：** `web/THIRD_PARTY_NOTICES.txt`、`web/licenses/DS-Bot-Apache-2.0.txt`、`web/src/dsbot-ui/tokens.js`、`icons.jsx`、`characters.js`、`inks.js`、`base.css`、`chat.css`、`web/src/test/visual.test.jsx`。只复制实际需要的模块或片段；复制文件顶部带来源和修改说明。

- [ ] 只读执行 `git -C DS-Bot rev-parse HEAD`、`git -C DS-Bot status --short`，记录commit、提取路径及未提交差异；来源有未提交UI改动时先确认选用提交版还是工作区版，不把二者混成一个基线。核查LICENSE、NOTICE及所取文件内的第三方归属，形成适用的许可清单，不移除版权说明。
- [ ] 先写visual.test.jsx：浅色默认背景#fcfcfc、侧栏#f7f7f7、助手气泡#eeeeee与原主题一致；本项目默认头像star/blue、20种白名单形状与12种颜色均能生成受控SVG，非法description仍用默认值。执行 `npm --prefix web test -- --run src/test/visual.test.jsx`，确认缺少实现失败。
- [ ] 抽取主题值/派生规则、所需图标与头像图层；`src/avatar.js`保留本项目白名单/默认值，视觉模块不自行决定Bot身份或默认模型。先整理纯数据与SVG，再整理所需样式，保留原类名和选择器配套的DOM结构，不整体复制带DSH调用的组件。
- [ ] 对照DS-Bot原始函数输出验证形状路径、颜色填充、眼睛遮罩和头像ID不冲突；运行上述测试确认通过。构建产物不引用`DS-Bot/`或其node_modules，不加入DSH执行依赖。
- [ ] 确认版权与许可随实际应用分发；涉及品牌图标时核对用途，仅作正确的第三方身份说明，不作为QoderBot产品标志。来源与改动清单完成后再进入界面移植。

### V2：Web/桌面共有元素移植与视觉回归

**文件：** A3/A4/A5/A6涉及的Web组件、`web/src/styles.css`、`web/playwright.config.js`、`web/visual/components.spec.js`、`web/visual/baselines/`；桌面壳为`desktop/package.json`、`desktop/src/main.mjs`、`preload.cjs`、`desktop/src/window.css`、`desktop/THIRD_PARTY_NOTICES.txt`。桌面加载QoderBot自己的Web构建，不导入DS-Bot主进程或启动DSH Host。

- [ ] 为共有元素建立合成场景：侧栏未选中/选中/忙碌/长名字、全部头像和颜色、单双行/长消息/增量气泡、空/多行/发送中/打断中输入框、配置/创建/删除弹窗及其错误状态。先捕获固定源版本、固定环境的DS-Bot对应组件，保存来源和尺寸记录；文档旧截图只作参考。
- [ ] 在Web package scripts中增加`test:visual`执行`playwright test`；配置启动`dev:mock`并固定视口、deviceScaleFactor、语言、字体和配色。components.spec.js使用Playwright截图断言；基线来自对应源组件，不直接以QoderBot首次渲染图当作“还原正确”的黄金图。运行 `npm --prefix web run test:visual`，确认尚未移植的共有元素产生差异。
- [ ] 在现有功能测试守护下移植原始DOM/CSS：BotSidebar、BotAvatar、AvatarPicker、MessageList、Composer及弹窗只接收本项目数据/回调。保留尺寸和状态样式；QoderBot特有文案与缺失功能明确列为差异，不显示无行为按钮来凑原页面。
- [ ] 用合成数据分别打开Windows/macOS Electron界面，核查标题栏按钮、拖动/点击区域、缩放、平台字体和侧栏边距。桌面只暴露受限IPC，不因视觉复用暴露文件、shell或凭据读取接口；网络/凭据仍服从既定后端边界。
- [ ] 执行Web全部功能测试、build与test:visual；首次批量检查截图后集中修正，再复查一次。每个平台保存源图/目标图/差异图；无法解释的共有组件差异不能算通过，环境缺失则标“该端未验证”，不宣称全平台像素一致。

### V3：Android/iOS 原始移动元素移植

**文件：** `mobile/package.json`、`mobile/App.tsx`、`mobile/src/ui/tokens.ts`、`icons.tsx`、`marks.tsx`、`mobile/src/components/Composer.tsx`、`MessageList.tsx`、`AvatarPicker.tsx`、`mobile/src/test/ui.test.tsx`、`mobile/visual/`、`mobile/THIRD_PARTY_NOTICES.txt`与`licenses/`。移动视觉数据与Web源值保持同一冻结版本，但RN组件不导入react-dom、浏览器MSW或DS-Bot电脑连接模块。

- [ ] 建立Expo/React Native最小测试壳，声明test/typecheck脚本；先写ui.test.tsx覆盖默认头像、颜色/圆角/字体、输入框安全区、busy禁发、打断回调、发送拒绝/结果未知保留草稿和切Bot清理。执行 `npm --prefix mobile test -- --runInBand` 确认缺少实现失败。
- [ ] 抽取DS-Bot移动tokens、SVG渲染、气泡/输入框的原生样式；共享冻结的主题与头像数据，适配QoderBot归一化Bot/Message和受控回调。去掉电脑配对/Relay、群聊、附件、工具审批等非首版行为，不把它们当原生依赖带入。
- [ ] 按本计划保留草稿、发送/取消确认与revision隔离规则；不照搬原Composer的发送前清空行为。长按、触控目标、安全区、键盘避让、旋转和字体缩放用RN平台能力保留，桌面像素值不强行覆盖移动原有尺寸。
- [ ] 运行 `npm --prefix mobile test -- --runInBand`、`npm --prefix mobile run typecheck`，随后在Android和iOS各自的合成场景中截图，与固定源版本相同设备/主题/字体设置对比；保存差异与必要的平台说明。Android构建需Android SDK，iOS本机构建需macOS/Xcode及相应设备环境，Windows上的测试不能代表iOS已验证。
- [ ] 原生完成验收须安装对应平台应用并走配置、列表、头像创建、历史、两轮聊天、打断、后台/前台恢复；手机需在电脑关机时仍能使用。只做视觉mock不算独立运行通过；后端接入和签名构建未验证时分别标注，不用视觉任务重新决定后端部署或凭据存储。

**四端视觉完成标准：** V1来源/许可可追溯，V2/V3在各自平台保留共有视觉元素和本项目功能规则；每端有组件截图差异证据及安装运行验收。四端都验证后才报告四端完成，不用Web响应式截图替代Android/iOS原生验收。

## 最终联调与 Verification

两端实施顺序不强制：可前端先、后端先或并行；仅共同契约需先冻结。契约改动必须同步两端fixture与测试，不能用兼容shim掩盖不一致。

- [x] 独立验收：`npm --prefix web test -- --run`、`npm --prefix web run build`、`npm --prefix server test`（2026-11-28，显式Node24.22.3：Web229项、后端合成263项通过，生产build成功；不代表真实云/GUI/原生验收）。
- [ ] 本机联调：两个终端分别启动server start与web dev；确认Vite保留/api转发到127.0.0.1:4000；浏览器404、401、SSE响应type与取消行为符合契约。
- [ ] 真实联调前取得用户对使用PAT、创建测试Agent/Session与产生云费用的明确授权；PAT由用户在界面输入，不要求把凭据贴聊天/写文件。只读恢复既有资源与新建测试资源分别限定范围，不触碰历史遗留Agent。
- [ ] 获授权后：列真实模型/环境/Bot；先收到用户提示词正文并由后端核实auto/1M可用，用户确认按名字/头像创建1个测试Bot、再另行开始1个Session；两轮对话，刷新页面及重启后端自动读取已存PAT、只读验证/同步成功后恢复同Session历史，无需重新填PAT；切Bot无串消息，断网恢复最终回复不重复。未授权时仅报告模拟验收完成，真实云链路未验证。
- [ ] Docker联调：双方镜像完成后 `docker compose up --build`，访问http://localhost:8080；检查/api不回退HTML、SSE不缓冲、缓存卷只给server、密钥不在image/compose/logs；容器重建保留当前PAT及历史业务缓存，读取PAT只读验证/同步成功才恢复；主动断开删除PAT后重启未配置。不执行down -v删除缓存。
- [ ] PAT/缓存验收：仅合成A/B与临时目录，业务sqlite隔离且不存PAT、config.sqlite明文仅当前一条；保存失败保留旧配置/凭据，正常退出保留PAT，启动只读验证/同步恢复新revision（120秒等待/脱敏失败/临时失败保留并重试GET/401删除），0环境/Agent/Session创建及0发送/取消/归档；断开清内存/删PAT/保留聊天文件，删除失败不204；POST/DELETE覆盖恢复及迟到401不改磁盘/新库/新视图，候选401保留旧配置，分页失败不删缓存，云写成功缓存失败不重发，浏览器不存储/回填PAT。不得读取用户缓存或真实凭据；旧日期实测不算v6验收。
- [ ] 删除验收：mock证明取消确认0请求、运行/重试中或后页活动会话0归档、空闲归档1次、重复DELETE幂等、保留云/本地历史、只关闭目标Bot视图、迟到列表不复活。真实归档验收只在另获授权后对指定测试Agent执行，不能清理历史遗留Agent。
- [ ] 默认环境/打断验收：开启已有环境不重复创建、缺失创建qoder-bot-env、前端无选择器/不传environmentId；旧Session不迁移，新Session默认环境；发消息→打断→确认idle→同Session继续，停止未确认不可发送/删除。真实环境创建和cancel仅在授权联调范围执行，不能作用于历史测试资源之外的任务。
- [ ] 对照需求：独立Agent、云权威历史、PAT缓存与凭据、名字/头像创建、运行中禁删、默认环境/旧会话保留、SSE/打断、异常与Docker分别有证据，长期记忆不在范围。
- [ ] 四端视觉验收：Windows/macOS分别验证桌面共有组件，Android/iOS分别验证原生组件；按V1–V3保存来源版本、平台环境、源图/目标图/差异图及差异说明，手机独立运行另有安装与连接证据。未经验证的平台逐项标注，原后端架构不因UI复用改变。
- [ ] 用户未要求提交，不执行git init/add/commit/push；不修改HANDOFF中的历史记录。只在用户指定某一份计划后实施该端，不因计划获审就自动同时开发两端。

## 实施交付边界

本文件是前端独立实施计划，包含项目背景、首版范围、共同接口契约、文件清单、A1–A7 Web任务和V1–V3原始视觉层/四端验收任务。用户已明确要求按计划实现；源码和验证进度见下节，未验证的原生、视觉、部署或真实云链路不能视为完成。DS-Bot代码按许可证抽取复用，后端凭据、SQLite与连接架构仍由后端负责；前端实现不修改后端源码或根级Compose；本次用户另行批准同步文档中的凭据生命周期与共同接口契约，不自动提交或操作真实云资源。

## 当前实施记录（2026-11-28）

目标仍为完整前端计划及 Windows/macOS/Android/iOS 可安装、手机独立运行，不以以下已通过的局部验证缩小完成标准。

| 范围 | 当前产物与证据 | 未完成的验收 |
|---|---|---|
| A1–A6 Web | 主代理独立复跑229项Vitest、2项真实Vite边界测试及生产build通过；本轮已修恢复ready后旧缓存告警残留、写告警被读取错误覆盖及同身份初始化重读清空会话/挂列表问题。告警在写操作产生时由会话持有，9种EOF/瞬断/手动核对失败路径保留原对象与守卫、POST始终1次，新轮不复活；两项同修订重读保草稿/SSE/延迟列表回归先失败后通过，复核未见范围内重要问题。证据见`web/visual/artifacts/recovery-lifecycle-verification.json`；创建/输入框视觉修正经独立spec/quality复核未发现重要问题。输入框已恢复原data标记、原卡片规则与内容盒自动高度，三项回归先失败后通过；实际3行高80px，20001字符保留且限高172px/禁发。创建弹窗的400px源卡片被滚动区压窄的问题已先补失败回归、后限定为480px创建弹窗与400px表单；配置/删除弹窗仍440px。真实Browser验证名字默认焦点、兔子/橙色创建、手动Session、Enter发送、两轮/多行消息、slow-reply打断后同Session继续、跨Bot切换及三次分页恢复全部8个相同ID/顺序；取消删除0 DELETE、非当前/当前/最后Bot各1次精确DELETE，删除未追加cancel | 云链路未授权/未测；Shift+Enter未发送已验证，但SDK未插入换行，该路径尚未实际通过。打断前观察到空占位，HTTP生效前已有delta到达、之后云返回权威片段；完全无字符打断只由自动回归覆盖，未将此物理操作冒充空气泡验收。其它异常/IME/原生四端仍未齐 |
| V1 原始视觉层 | 固定源提交 `d104d9ca18d69a35460f14e15dff4d553181433a`，只读Git对象生成19份来源证明。原CharacterGrid/ShapeRing/静态BotMark与图标函数保持原样，消息/输入框明确是source-DOM adapter，不伪称完整原函数。独立Source/Target文档仅共享非视觉host CSS，35项来源、真实组件依赖、DOM、local state与独立内存build/生产隔离测试已由主代理复跑通过。许可证与来源哈希随包保留 | Source仍是组件fixture，消息限纯段落、输入框限commonOnly共有部分；不是完整DS-Bot/DSH/云应用。不能把其它文案、行为、状态或四端整体当成零差异 |
| A7/V2 Web视觉与Docker | 可见内置Browser已完成上述mock黄金路径，已保存创建/两轮/最后归档等真实截图。固定Source与真实Target分离，同Windows Chromium150、856×793/DPR2、相同绝对组件位置：头像网格、12色板、单段助手气泡、idle commonOnly输入框四组逐RGBA零差异且每组PNG SHA相同。证明在`web/visual/artifacts/aligned-capture.json`与`shared-controls-capture.json`，均含不可变Source清单快照、环境/边界/源图/目标图/差异图。未缩放、放宽阈值或用Target作Source；创建窗修正前网格70827像素差异，输入框修正前7919像素差异均保留 | 仅所捕获组件/状态对等，不代表整页、所有状态、完整Source业务组件或四端。`test:visual`仍配置1280×800/DPR1，未把当前图片冒充该环境基线，截图门禁仍`updateSnapshots:none`。正式Chromium159/rev1255已仅下载到忽略的项目node_modules缓存（PLAYWRIGHT_BROWSERS_PATH=0），未装系统依赖；chromiumSandbox:true启动仍0x80000003退出，未生成基线、未关沙箱或改完整性标签。正式配置已显式启用沙箱，先失败后通过的守卫计入35项，--list仅列2测试不算回归通过；证据见formal-browser-verification.json。其余异常/IME、原生GUI未齐。本机无Docker命令，镜像/Compose未验证；真实云未授权 |
| V2 桌面 | 9项Node运行层测试通过；最新229版NSIS为`desktop/build/installable-229/QoderBot Setup 0.1.0.exe`，实际包内Node/后端无凭据启动与API门禁集成测试1/1通过，`--publish never`且未安装/上传。旧installable的app.asar锁住造成一次EBUSY；只读查询未发现QoderBot进程，未删旧包/强杀未知进程，改用新输出目录成功。旧packaged/installable留存，不把被占用的旧包当最新版 | GUI旧烟测仍0通过/1失败，未因新打包宣称恢复；只读诊断45在CREATE_SUSPENDED/ResumeThread前已Low0x1000，随后NtSetInformationToken导出0调用。icacls确认旧包内exe与Node、最新229版exe均继承Low Mandatory Level/NW，符合初始Low现象；未修改Token/ACL/完整性/沙箱，也未用复制到其它权限环境绕过。CreateWindowStation返回NULL/错误5的普通用户桌面运行仍须另验；未签名、默认Electron图标、安装/macOS/原生视觉未通过 |
| A7 本机无凭据联调 | 用自有Node24.22.3与隔离临时缓存启动原后端4000、正常Vite5174；实际Browser密码框空/type=password、无mock面板/无ServiceWorker控制，重载GET config200。真实代理health/config200、bots/SSE401 PAT_REQUIRED，均JSON/no-store不回退HTML；空POST保留Origin（5174被403、合法5173来源被400参数拒绝），仍未配置且未发PAT/云请求。证据与截图在`web/visual/artifacts/local-proxy-verification.json`及`local-backend-config.png`；自有服务已结束，4000/5174均确认释放 | 5173当时由自有mock占用，所以仅备用5174的无凭据门禁联调；未修改后端Origin白名单、不声称5174认证写路径或真实云/原生联调通过 |
| V3 移动视觉阶段 | `mobile/`为Expo/RN受控视觉组件、配置/创建屏、可信SVG及原生tokens；92项Jest测试与TypeScript检查通过；支持PAT候选更新、长度边界、异步操作锁、打断未知态 | 用户确认只有现有Node后端，没有手机后端运行接口。未创建假App入口/transport或用电脑配对替代；App/index、独立链路及Android/iOS设备验收仍待接入；缺SDK/设备及macOS/Xcode |

继续实施的依赖与边界：
- 当前全目标受外部条件阻塞，而非完成：手机本地接入未获扩边界授权，Windows/正式Chromium安全GUI环境与Browser可见视口不可用，macOS/iOS构建主机及Android设备/默认SDK缺失，Docker引擎不可用；这些边界跨多轮未改变。本轮已完成当前可验证的告警/初始化缺陷修正、229项回归与最新安装产物构建，不降低安全限制或用假手机入口替代后续验收。
- 手机后端的本地运行/原生接入契约需补齐；用户已确认只有现有Node后端，并明确选择“暂不扩展后端边界”。因此不新增手机后端、App入口或伪造transport，不改成远程服务器；手机独立运行保持原目标但仍未完成，后续接入须另获授权。
- 用户固定正文已接入生产与mock的创建路径；合成模板仅能由测试显式注入。生产构建不得包含合成PAT/模板、mock启动或worker；真实创建/会话/环境/取消/归档仍需单独授权。
- 已取得可见Browser的mock黄金路径与四种共有组件所选状态的零差异证据；仍须完成其余异常、正式截图环境与各端安装/运行。不能以229项Web、35项参考工具、92项原生组件、9项桌面运行层或1项包内后端测试替代四端完成；最新NSIS生成也不代表安装/GUI验收通过。
- 真实PAT由用户在界面输入；真实Agent/Session/环境/打断/归档操作和云费用仍须另获授权，自动化只用合成数据与临时目录。
