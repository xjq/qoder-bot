# QoderBot 后端实施计划

## Context

编写计划时，工作区 `C:/Users/xjq/src/qoder-bot` 只有 `HANDOFF.md`，不存在文档所述的前后端源码，也不是 Git 仓库。本任务是依据交接文档从零实现项目，而不是修复已经存在的代码。文档中的“已完成”和“已验证”只能作为历史记录，不能作为本机测试结果。

用户要求分别实施前端、后端；用户已确认首版只完成聊天闭环，不包含跨会话长期记忆。两份实施计划将共用一个明确的本地 HTTP/SSE 契约，前端以模拟服务独立验收，后端以模拟上游和 HTTP 测试独立验收，最后进行真实云端联调。

首版目标：单用户；每个Bot对应独立QCA Managed Agent；PAT配置；Bot列表、创建与删除（运行中禁止，云端归档保留历史）；云Session与消息恢复；SSE聊天与打断当前轮；默认环境qoder-bot-env缺失自动创建、旧会话不迁移；凭据/断网/归档异常提示；可验证Docker运行。

排除：跨会话长期记忆、账号系统、多用户隔离、主题切换、复杂附件和工具审批界面。云端是业务数据的权威来源，本地后端按每个 PAT 建立独立、可重建的 SQLite 持久化缓存；经用户明确批准，当前已验证 PAT 统一明文保存于后端独立 `config.sqlite`，重启自动读取并只读验证、同步后恢复连接；主动断开删除 PAT 并保留聊天缓存，正常退出保留 PAT。不回传凭据，浏览器不存储或回填 PAT，也不持久化聊天数据。不自动初始化 Git、提交、修改云端已有资源或创建测试云资源。

来源：`C:/Users/xjq/src/qoder-bot/HANDOFF.md`，重点为第 7–32、77–113、117–179 行。用户已明确批准“当前 PAT 统一明文写 SQLite、重启自动只读验证恢复、主动断开删除 PAT 但保留聊天缓存、正常退出保留 PAT”，覆盖旧文档的内存凭据限制；每 PAT 独立业务缓存的隔离规则不变。交接文档作为历史记录保留，不修改。后续新增文件应保持 `web/` 与 `server/` 的职责边界。

## 计划组织

- 本文件只实施后端任务；另一端见 [FRONTEND_PLAN.md](./FRONTEND_PLAN.md)。
- 实现与测试主要在 `server/` 内；根级 Compose 仅承担最终联调，不改动前端组件。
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
- **外部输入依赖：** 固定提示词正文由用户提供，目前尚未收到。可以完成头像、接口、mock和其他任务，但A3的生产提示词拼装及真实创建验收须在收到正文后完成；不能自行拟定生产模板。测试可注入明确标为合成的模板，不能把它作为生产默认值或宣称生产创建完成。
- **后端模型：** `server/bot-defaults.mjs` 保留后端模型配置，默认 `{id:'auto',context_window:1000000}`，1M按1000000 tokens，不是1048576。创建时查询当前PAT模型目录验证enabled模型与`available_context_windows`档位；目录无auto或档位不含1000000则明确报MODEL_UNAVAILABLE/CONTEXT_WINDOW_UNSUPPORTED，不静默换模型、降低上下文或把CLI Auto能力当Managed账号证据。`max_input_tokens`不进入校验：2026-11-28实测Managed目录`auto`的`max_input_tokens=200000`但档位列表含1000000，该字段反映路由模型当前默认档上限而非可提交档位，官方文档亦注明`available_context_windows`才是创建/更新Agent时`model.context_window`的接受档位。前端既不选也不提交模型。
- **头像存储：** 头像由白名单形状/颜色组成，后端自己序列化 `description=JSON.stringify({shape,color})`，例如 `{"shape":"star","color":"blue"}`；描述只存头像配置，不保存文件ID。无需QCA Files API、文件上传、下载、metadata副本或二阶段文件补偿。
- **头像白名单：** 形状为 `whale,star,moon,wave,squircle,zed,hex,gumdrop,peanut,saucer,bunny,kitty,beacon,plus,magnet,acorn,pebbles,cushion,ring,gem`；颜色为 `black,brown,red,orange,yellow,green,cyan,blue,violet,magenta,gray,aurora`。按DS-Bot形状/颜色选择交互实现，使用本项目SVG渲染；不把description里的字符串作为任意HTML、SVG路径、CSS或URL执行。
- **头像恢复：** 列表/同步解析description的JSON，只提取并校验shape/color；无description、非法JSON或未知值使用star/blue显示默认头像，不崩溃、不覆盖云端原描述。归一化Bot响应与对应PAT的SQLite均保存 `{id,name,avatar:{shape,color}}`；模型与system不进入前端Bot列表对象，不增加头像文件表。
- **创建请求：** 前端生成一次UUID operationId，提交 `{name,system,avatar:{shape,color},operationId}`；后端捕获PAT/revision/cache，先校验所有输入和模型配置，再向QCA提交 `{name:'qoderbot_'+name,model:后端配置,system,description:头像JSON,tools:[]}`。不接受浏览器自定description、model、context_window、tools或MCP配置；创建Bot不创建Session；开始对话时后端选择已确认的默认环境，前端不提交environmentId。
- **成功与缓存：** 云端返回200 Agent后，本地接口转换为201 `{bot}`，按agentId写对应缓存并使相关Bot列表页失效；前端加入侧栏、显示原名字和头像，销毁创建前的迟到列表结果。缓存写失败仍返回云成功与缓存警告，不重发创建；不会因头像默认或缓存异常静默丢弃已创建Bot。
- **防重复与切换：** operationId作为QCA创建Agent的Idempotency-Key；同一创建草稿的受控重试保持原键、原正文与原PAT作用域，修改草稿后才产生新键。网络超时或配置切换导致结果未知时提示CREATE_OUTCOME_UNKNOWN并先同步原PAT列表，不按name猜测成功、不自动重发、不在新PAT下重放。幂等键有效期和冲突行为必须按该Managed端点核实，不能套用Forward规则或承诺无限期exactly-once；键失效/无法确认时先人工核对。

证据：DS-Bot参考 `DS-Bot/ds-bot/src/client/characters.js:34–43`；官方Agent创建 https://docs.qoder.com/cloud-agents/api/agents/create 与模型目录 https://docs.qoder.com/cloud-agents/api/models/list。这里只更新计划，不复制参考项目图形代码或操作真实云资源。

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

## 计划 B：后端 Implementation Plan

> 执行方式：只实施本文件的后端任务和共同接口契约；可用 superpowers:executing-plans 逐任务执行。不要实施另一份前端计划、改动前端组件或在测试中调用真实云账户。本任务不包含自动 Git 初始化或提交。

**Goal：** 在没有前端的情况下，完成可单独测试的 QCA Managed 薄代理、SQLite明文凭据及只读自动恢复、Bot/Session/消息 API 与可靠 SSE。

**Architecture：** Express app与启动文件分离；上游客户端、PAT配置、凭据存储、每PAT缓存、元数据同步、Session服务与流适配独立，所有请求可注入fetch与缓存目录。云端是权威来源；config.sqlite仅保存当前已验证PAT，各PAT独立业务SQLite保存归一化元数据和已确认历史。启动读取已存PAT，只读验证/同步成功后生成新revision并激活，正常退出保留凭据，主动断开删除凭据但保留业务文件。

**Tech Stack：** Node24原生fetch/AbortController/stream与 `node:sqlite` DatabaseSync、Express5、JavaScript ESM `.mjs`、`node:test`/`node:assert`，临时目录SQLite和HTTP fixture；Docker持久化缓存卷。DatabaseSync同步执行，仅用短事务，不在事务中等待云网络。测试不依赖前端、真实PAT或外网。

SQLite API依据：https://nodejs.org/docs/latest-v24.x/api/sqlite.html；实施时核对实际Node24小版本支持情况，不静默安装另一种数据库。

**Spec：** `C:/Users/xjq/src/qoder-bot/HANDOFF.md` + 本计划“共同接口契约 v6”与核查的当前官方接口。

### 文件边界

全部新增：
- `server/package.json`、`package-lock.json`：独立依赖与 `start`、`dev`、`test` scripts。
- `server/server.mjs`：监听与普通shutdown，清内存/关连接但保留PAT；`createApp` 不在import时监听。
- `server/app.mjs`：`createApp({fetchImpl=fetch,baseUrl,allowedOrigins,cacheDir}) -> expressApp`，协调启动凭据只读恢复与GET等待/重试；测试注入临时缓存目录与模拟上游，不从HTTP输入读任意URL或文件路径。
- `server/config-store.mjs`：`createConfigStore() -> {snapshot(),beginChange(),activate(changeId,context),clear(),registerAbort(controller,revision)}`；snapshot为 `{pat,revision,cache,sync}`，beginChange覆盖较早候选/启动恢复，activate仅提交最新操作；内存clear与凭据删除分离，DELETE路由必须确认凭据删除成功才能204，shutdown不删PAT，业务文件保留。
- `server/credential-store.mjs`：在cacheDir/config.sqlite以单例credentials表（id=1,pat TEXT）明文读取/同步保存/删除当前已验证PAT；参数化SQL，删除/替换启用PRAGMA secure_delete=ON，无加密或备份/副本安全擦除保证，失败脱敏报CACHE_ERROR。
- `server/cache-store.mjs`：`openPatCache({cacheDir,pat}) -> {id,applyMetadata(bots,sessions,syncedAt),upsertBot(bot),markBotArchived(botId,archivedAt),upsertMessages(sessionId,items),savePage(scope,page),readPage(scope),close()}`；upsertBot写归一化名字/头像并失效相关Bot列表页，所有SQL值参数绑定。
- `server/sync-service.mjs`：`syncMetadata(client,cache,{signal,isCurrent}) -> Promise<{status:'ready',lastSyncedAt}>`，完整分页收集后检查操作代次，再短事务替换Bot/Session缓存；禁止全账号历史预下载。
- `server/bot-defaults.mjs`：`DEFAULT_AGENT_MODEL={id:'auto',context_window:1000000}`，仅后端保留模型配置，不通过前端表单或配置接口覆盖。
- `server/bot-format.mjs`：`normalizeAgent(agent)->Bot`、`parseAvatarDescription(description)->{shape,color}`、`buildAgentBody({name,system,avatar},modelConfig)->cloudAgentInput`；名字前缀与头像白名单由创建/列表/同步共同使用，缺失或非法描述只在本地使用默认头像。
- `server/qca-client.mjs`：`createQcaClient({fetchImpl,baseUrl,pat,signal})`；方法 `listModels()`（无分页）、`listEnvironments(page)`、`createEnvironment(input)`、`listAgents(page)`、`createAgent(input,{operationId})`（Idempotency-Key）、`getAgent(id)`、`archiveAgent(id)`（无body、幂等）、`listSessions(agentId,page,{includeArchived=false}={})`、`createSession(agentId,environmentId)`、`getSession(id)`、`listEvents(sessionId,page)`、`sendMessage(sessionId,text)`、`cancelSession(sessionId)`（无body）、`openStream(sessionId,cursor)`；异步返回上游对象/Response，不实现头像文件API。
- `server/bot-service.mjs`：`createBotService()->{deleteBot(context,botId),getBotState(context,botId),withBotMutation(context,botId,action),registerBotStream(context,botId,stop)}`；context捕获revision/cache/client/isCurrent，守卫按PAT缓存标识+botId共享，stop发送归档提示并关闭本地流，注册返回清理函数。
- `server/environment-service.mjs`：`DEFAULT_ENVIRONMENT_NAME='qoder-bot-env'`、`ensureDefaultEnvironment(context)->Promise<{id,name}>`；分页精确匹配，缺失创建，同PAT并发合并；供config初始化、POST environment/default与新Session调用。
- `server/session-service.mjs`：`findSession(botId)`、`startSession(botId)`（不收前端environmentId）、`getHistory(sessionId,page)`、`getSessionState(sessionId)`、`sendMessage(sessionId,text)`、`cancelSession(sessionId)`；发送/取消/删除共享控制守卫，旧Session不迁移，新的使用默认环境。
- `server/sse.mjs`：`createSseParser(onFrame)`、`writeSse(res,event,frameId)`、`normalizeCloudFrame(frame,sessionId)`、`proxySessionStream(req,res,client,sessionId,cursor)`。
- `server/routes/config.mjs`、`environment.mjs`、`bots.mjs`、`sessions.mjs`：配置、默认环境准备、Bot与聊天/取消控制路由，前端不能提交任意环境配置；`server/errors.mjs`：脱敏上游错误及本地映射；`server/security.mjs`：Host/Origin/写请求标记验证。
- `server/test/helpers.mjs`：`withServer(app,fn)`临时端口HTTP运行器、每测试独立临时缓存目录、模拟fetch与帧fixture；`config.test.mjs`（含凭据保存/替换/删除、只读启动恢复与失败重试）、`environment.test.mjs`、`cancel-chat.test.mjs`、`cache-store.test.mjs`、`sync-service.test.mjs`、`qca-client.test.mjs`、`bot-format.test.mjs`、`bots.test.mjs`、`delete-bot.test.mjs`、`sessions.test.mjs`、`sse.test.mjs`、`security.test.mjs`。测试不能触碰用户实际缓存。
- `server/Dockerfile`、`.dockerignore`：独立API镜像，排除sqlite/db/wal/shm及缓存目录；根 `compose.yaml`：缓存卷只挂给server，不与web共享，config.sqlite仅运行时在现有卷内生成，不另挂或注入凭据文件。

### B1：独立服务、配置与本地安全边界

- [ ] 建立Express5/ESM/node:test脚手架与start/dev/test脚本；先测试health、未配置门禁、v6响应不泄漏密钥/指纹/路径、候选401保留旧配置、DELETE幂等，再执行 `npm --prefix server test` 确认失败。
- [ ] 实现createApp/config-store/credential-store与config；PAT规范化/限长保留原规则。POST候选只读验证后ensureDefaultEnvironment、打开业务库并同步，复核代次后同步保存凭据成功才activate；环境/同步/凭据失败保留旧配置和凭据，不删除共享环境。启动读取已存PAT，仅只读验证与元数据同步，不ensure环境；GET config等待恢复（120秒上限）、返回原JSON，失败脱敏，临时失败保留PAT并可由后续GET重试，401删除失效PAT。POST environment/default独立用于已连接界面环境检查，拒绝客户端名字/config覆盖。
- [ ] environment-service分页精确查找非归档qoder-bot-env，完整查询后缺失才创建config.type=cloud，单PAT并发合并；同名多个可用对象固定复用最早者，不创建多个选择项。创建前重查，失败不伪报无环境，不设置软件包/setup_script。
- [ ] environment.test覆盖已有复用、第二页才找到、缺失创建一次、重复启动与StrictMode并发、归档/不兼容同名、权限/分页失败0创建、创建响应丢失先核对、旧PAT回调隔离、后续缓存失败不删除已建环境。真实自动创建另获授权，单元只用模拟上游。

默认环境云请求验收：
```js
assert.equal(environmentRequest.method, 'POST');
assert.deepEqual(JSON.parse(environmentRequest.body), {
  name: 'qoder-bot-env', config: { type: 'cloud' }
});
assert.equal(defaultEnvironment.name, 'qoder-bot-env');
```
- [ ] 默认HOST=127.0.0.1、PORT=4000；保持Host/Origin白名单与写请求JSON/custom header检查。业务请求捕获并校验X-QoderBot-Revision；缺少/过期revision报409，不允许旧客户端请求落到新PAT账户。日志不记录请求body、密钥、指纹或完整云异常。
- [ ] POST/DELETE按接收顺序分配changeId；latest-wins覆盖启动恢复，业务缓存/凭据提交与激活前检查changeId和有效revision。DELETE和当前业务401失效候选/恢复；旧401不得删新凭据或清新配置，候选401不清旧配置，旧操作被覆盖返回CONFIG_CHANGED。
- [ ] clear/替换失效旧上下文、abort请求/同步并关闭业务库，保留各PAT业务文件；DELETE config清内存并删除credentials当前PAT，删除失败报CACHE_ERROR而非204。SIGINT/SIGTERM及普通shutdown只清内存/关连接，保留PAT和缓存；不撤销云PAT或取消云任务，DELETE Bot仍按B6独立确认归档。
- [ ] 测试保存失败保留旧配置/凭据、A→B单例替换、DELETE删除失败/响应丢失、正常退出保留PAT、重启新revision只读恢复（无环境/Agent/Session创建或发送/取消/归档）、恢复120秒等待/临时失败保留并GET重试/401删除、恢复与POST/DELETE及旧401竞争、反序候选和同PAT重连；GET核对最终revision，迟到回调不改磁盘或新库。执行config/security测试通过。

配置脱敏测试示例（`withServer` 在helpers里保证 finally关闭监听，fn接收临时origin；临时cacheDir避免自动恢复读取用户凭据）：
```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../app.mjs';
import { withServer } from './helpers.mjs';
test('无已存凭据时只返回未配置状态', async t => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'qoderbot-config-'));
  t.after(() => rm(cacheDir, { recursive: true, force: true }));
  await withServer(createApp({ cacheDir }), async origin => {
    const res = await fetch(`${origin}/api/config`);
    assert.equal(res.status, 200);
    const state = await res.json();
    assert.equal(state.configured, false);
    assert.equal(typeof state.revision, 'string');
    assert.deepEqual(state.sync, { status: 'none', lastSyncedAt: null });
    assert.deepEqual(Object.keys(state).sort(), ['configured', 'revision', 'sync']);
  });
});
```

### B2：名字/头像映射、后端模型与 Bot API

- [ ] 在qca-client/bot-format/bots测试先断言Bearer、固定基址、无PAT不访问云、abc→qoderbot_abc→abc、头像JSON序列化/解析、body无客户端模型覆盖、Idempotency-Key透传、200云响应转201；执行 `npm --prefix server test` 确认失败。
- [ ] 实现DEFAULT_AGENT_MODEL、bot-format与客户端。listModels只调用无参数的GET /api/v1/cloud/models，处理data/has_more:false；不要套用next_page。创建前核对auto存在/启用且available_context_windows档位含1000000，不校验max_input_tokens；不满足报MODEL_UNAVAILABLE或CONTEXT_WINDOW_UNSUPPORTED，不降级。
- [ ] POST bots仅接受name、非空system、白名单avatar与UUID operationId；name trim后1–100字符，system≤10000字符，头像未知值作为用户输入时报INVALID_INPUT；由后端拼云名字、固定模型和description的紧凑JSON，显式tools=[]。不接受客户端description/model/context_window/tools/MCP，不上传头像文件。
- [ ] 环境分页只由后端ensure使用，实现cloud环境创建与Session cancel客户端；不提供前端环境列表、模型选择API，Bot列表仍分页。normalizeAgent仅返回 `{id,name,avatar}`，一次去除qoderbot_前缀；读取既有描述非法时默认star/blue，不覆盖云description。不同模型响应形状不影响前端对象；列表读取不修改Agent，只有用户明确确认的DELETE才归档目标。
- [ ] 每次云创建发送当前草稿operationId作为Idempotency-Key；相同草稿保持相同规范化上游正文，确认创建结果前不生成新键。响应丢失、提交后abort或配置切换可能已创建，报CREATE_OUTCOME_UNKNOWN/停止旧请求，不向新PAT缓存写入、不盲重发；重连原PAT后云同步恢复。不得按名字假定唯一、把本地取消当作回滚。
- [ ] 云创建成功后normalizeAgent并调用当前cache.upsertBot，失效受影响页；防创建前旧GET的响应反写新列表缓存。缓存异常仍返回201和Cache-Status警告；创建Bot期间不调用Session创建接口。
- [ ] 客户端JSON请求超时30秒，SSE只限制建连；模型目录错误与PAT401分开处理，429保留Retry-After，不自动重试创建或发送。真实幂等有效期/冲突语义只按Managed Agent端点验证，暂不声称跨重启无限期去重。
- [ ] 测试无auto、无1M档位、模型目录临时失败、空名字、隐藏system缺失、恶意description/模型覆盖、非法shape/color、既有非JSON描述、重复操作、创建响应丢失、切换PAT、缓存写失败、旧GET晚到；断言没有文件请求、没有自动Session创建。执行后端测试通过。

客户端请求验收示例（system是合成测试数据，不是用户生产模板）：
```js
assert.equal(request.headers.get('authorization'), 'Bearer test-only-pat');
assert.equal(request.headers.get('idempotency-key'), operationId);
assert.deepEqual(JSON.parse(request.body), {
  name: 'qoderbot_abc',
  model: { id: 'auto', context_window: 1000000 },
  system: 'TEST ONLY: name=abc',
  description: JSON.stringify({ shape: 'star', color: 'blue' }),
  tools: []
});
assert.deepEqual(normalizeAgent(cloudAgent), {
  id: cloudAgent.id, name: 'abc', avatar: { shape: 'star', color: 'blue' }
});
```
测试模型目录使用合成auto/1M条目，只证明适配逻辑，不证明用户云账号实际支持该配置。

### B3：每 PAT SQLite 缓存、云同步与会话历史

- [ ] 先写 `cache-store.test.mjs`、`sync-service.test.mjs`：同PAT文件稳定、A/B业务库独立且不含配置PAT、config.sqlite只存当前一条合成PAT、断开删除凭据但保留业务文件/关闭句柄、正常退出保留凭据、重启只读验证/同步成功才启用缓存、无凭据或验证失败不展示缓存、分页失败回滚、旧revision不改凭据或新库；执行 `npm --prefix server test` 确认失败。
- [ ] 用node:crypto计算完整SHA-256指纹，node:sqlite打开业务库；cacheDir来自启动配置，不接受前端传路径。仅验证成功后打开；只允许64位十六进制指纹生成业务文件名，数据库不在静态目录。下方最小业务schema与参数化SQL不增加PAT/Authorization/configured字段；PAT只在独立config.sqlite的credentials(id=1,pat TEXT)保存，删除/替换启用PRAGMA secure_delete=ON。
- [ ] 实现syncMetadata：分页列全部可见Agent，再分页列各Agent的Session元数据；不拉全部消息历史。成功收齐后检查操作代次，在一个短事务提交bots/sessions并更新sync_state。网络等待发生在事务外，任何分页失败不删旧数据、不激活候选；检查过期操作后才提交，禁止数据库上下文从全局新PAT取得。
- [ ] 同步与列表先用normalizeAgent解析名字/description头像，再写bots.payload_json；不保存头像文件引用或原始system/model到前端Bot对象。元数据完整替换时同时失效相关列表页，创建前旧读取不能覆盖后来创建的Bot；不再可见对象从缓存索引移除，不将中断分页当删除。云列表并非跨资源原子快照，必要时重取确认。旧消息可留文件但不能通过已经失效的Session读取；已归档对象不作为新Bot展示，保持原有权限/归档检查。
- [ ] 实现findSession，云端按创建时间desc与agent_id查询并遍历至非归档可用结果；GET没有返回null，不创建。startSession保留同请求并发合并，进入与归档共享的Bot操作守卫后重查云Agent与Session；Agent已归档返回410，不创建替代。已有Session继续使用原environmentId；只有没有会话时ensureDefaultEnvironment再用 `{agent:botId,environment_id:defaultEnvironment.id}` 创建。不接受前端environmentId，不从空环境列表回退为选择页面。
- [ ] 历史上游desc分页，每页100个原始事件；本页消息转asc，首页latestEventId来自最新完整原始事件而非缓存猜测；createdAt缺失为null。归一化消息按(session_id,event_id) upsert，并按查询scope记录该页、nextPage、latestEventId与syncedAt；旧页不推进live游标。
- [ ] Bot/Session/历史GET先检查父Agent归档/本地确认标记；归档后的正常会话入口报410，历史数据保留但本轮不提供归档浏览页。成功结果写对应缓存并返回cache；临时失败只返同revision/scope缓存且stale=true；401/403/404/410不fallback，已归档Bot不能从旧页复活，缓存不作为发送或删除空闲证据。
- [ ] 云端创建Bot/Session或发送已确认成功后才更新缓存；若本地写入失败，保留云成功响应并以 `X-QoderBot-Cache-Status: error` 提示缓存异常，不把已接受操作改判为云失败、不自动重发。首次配置缓存失败仍报CACHE_ERROR且不激活。
- [ ] 测试至少205个事件、2个PAT含相同云ID、2页Bot列表、多Session与归档；旧会话只读缓存不可被另一PAT查询，完整事件幂等写入。执行cache/sync/sessions及config集成测试通过。

最小缓存schema（payload只序列化本地契约允许字段，不保存完整云原始对象或资源凭据）：
```sql
CREATE TABLE IF NOT EXISTS bots (
  id TEXT PRIMARY KEY, payload_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS archived_bots (
  bot_id TEXT PRIMARY KEY, archived_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, bot_id TEXT NOT NULL, payload_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  session_id TEXT NOT NULL, event_id TEXT NOT NULL, payload_json TEXT NOT NULL,
  PRIMARY KEY (session_id, event_id)
);
CREATE TABLE IF NOT EXISTS pages (
  scope TEXT PRIMARY KEY, items_json TEXT NOT NULL,
  next_page TEXT, latest_event_id TEXT, synced_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sync_state (
  scope TEXT PRIMARY KEY, last_synced_at TEXT NOT NULL
);
```
写入示例：
```js
const putMessage = database.prepare(
  'INSERT INTO messages (session_id, event_id, payload_json) VALUES (?, ?, ?) '
  + 'ON CONFLICT(session_id, event_id) DO UPDATE SET payload_json=excluded.payload_json'
);
putMessage.run(message.sessionId, message.id, JSON.stringify(message));
```
每测试使用mkdtemp创建专用目录，finally关闭连接后只清理该测试目录；不访问真实用户缓存。

归一化对象验收形状：
```js
assert.deepEqual(result.session, {
  id: 'sess_demo', botId: 'agent_demo', environmentId: 'env_demo',
  status: 'idle', archived: false
});
assert.equal(history.latestEventId, 'evt_latest_status');
```

### B4：消息发送、打断与结果不确定性

- [ ] 先测试text边界、上游运行中409、单Session并发发送锁、成功返回真实userMessage、显式拒绝可修改后再发、网络响应丢失不自动重试；先运行失败。
- [ ] 实现sendMessage，发送前获取云Session与父Agent状态，使用与删除共享的Bot操作守卫及Session发送锁；父Agent已归档报410 BOT_ARCHIVED，不从缓存继续发送。body为 `{events:[{type:'user.message',content:[{type:'text',text}]}]}`。用Send Events实际响应的用户事件ID映射202，不生成虚假云ID。
- [ ] 锁覆盖上游提交到已接受/明确拒绝，运行状态随后以云端Session与SSE为准；云返回明确失败可释放，提交后连接断开不能证明未接受，返回SEND_OUTCOME_UNKNOWN，下一次读取与发送检查云状态。
- [ ] 不用进程内锁宣称云端全局幂等；对超时/失败POST不后台重发。敏感错误body不写日志、不回前端。
- [ ] 先写cancel-chat.test.mjs：running/rescheduling返回202、idle无操作200、固定canceling确认正文、无body、HTTP完成前旧idle不放行、双取消合并、与发送/删除竞争和未知结果；执行后确认失败。
- [ ] 实现本地POST cancel与GET实时Session状态；取消仅针对sessionId和当前PAT/revision，调用云cancel无body，映射200/202确认。取消不是新消息，不重新激活归档Bot；保留Agent/Session/历史、不改环境。
- [ ] 设置取消控制阶段，云确认HTTP完成且当前轮确实idle才放行下一条发送；取消在途/结果未确认时新消息SESSION_BUSY、删除BOT_BUSY。不得把canceling当云持久status，也不得在原发送尚未确认接受时先取消idle再让旧消息继续提交。
- [ ] 通过当前轮SSE或独立新GET状态核对停止；断流可只读查询，但stale缓存不能确认idle。网络失败不重发cancel，标记CANCEL_OUTCOME_UNKNOWN并阻止自动下一轮；旧配置/旧轮回调不解锁新状态。仅关闭本地SSE不调用cancel。
- [ ] 测试打断后同Session继续、消息行保留、未完成delta不造假落盘、取消成功后还需再次确认才能删除、其他Bot/Session不受影响；HTTP模拟发送与取消路径通过，真实停止行为另获授权验证。

取消请求验收：
```js
assert.equal(cancelRequest.method, 'POST');
assert.equal(new URL(cancelRequest.url).pathname,
  '/api/v1/cloud/sessions/sess_demo/cancel');
assert.ok(cancelRequest.body == null);
assert.deepEqual(cancelAck, { sessionId: 'sess_demo', status: 'canceling' });
assert.equal(sessionAfter.id, sessionBefore.id);
assert.equal(messagesAfter.length >= messagesBefore.length, true);
```

### B5：归一化SSE与安全恢复

- [ ] sse测试先覆盖chunk解析、完整/增量/idle映射、只有完整帧id、游标透传、建连失败不发ready、空历史窗口补齐、最终消息覆盖、客户端断开上游Abort、背压与PAT替换；执行失败。
- [ ] openStream前检查父Agent归档状态并registerBotStream；删除确认后发BOT_ARCHIVED并关闭本地订阅、清理登记，不取消云任务。请求Accept:text/event-stream、可选Last-Event-ID和 `event_deltas[]=agent.message`；按官方frame解析content_delta，忽略thinking输出；完整user/agent消息映射message.complete，非显示完整事件映射cursor，状态事件映射session.status。
- [ ] 上游HTTP成功后才写本地SSE头，必要的空历史补齐成功后发ready；按共同契约确保历史→订阅窗口不漏消息。实际表征未知上游字段须先补fixture再做适配，不猜测数据结构。
- [ ] 缓冲期按完整ID去重；增量消息开始事件重置临时状态。完整user/agent消息先检查捕获revision，再幂等写对应SQLite并映射message.complete；delta不落盘。缓存失败不能丢弃已收到的云消息，继续转发并流内提示CACHE_ERROR；不分配只能在当前进程恢复的自造cursor。
- [ ] `writeSse` 尊重res.write返回false并等待drain/close后继续读取，不无限累积；关闭后取消reader与controller。res.close而非请求body完成事件作为客户端断开依据；移除定时器和listener。
- [ ] 流内错误脱敏，HTTP401/404建连错误保持JSON；upstream结束时关闭本地流，让前端按契约重连；idle保持连接、心跳15秒、终止/归档停止重连。运行所有SSE测试通过。

writer 验收示例：
```js
assert.equal(normalized.event.type, 'message.complete');
assert.equal(normalized.frameId, 'evt_answer');
assert.equal(normalized.event.message.text, '你好');
assert.equal(deltaNormalized.frameId, null);
```

### B6：活动检查、云归档与缓存隐藏

**文件：** `server/bot-service.mjs`、`server/routes/bots.mjs`、`server/session-service.mjs`、`server/sse.mjs`、`server/cache-store.mjs`、`server/qca-client.mjs`、`server/test/delete-bot.test.mjs`。复用getAgent、Session分页、配置revision、缓存事务与已确认Bot映射，本任务不新增物理删除，删除不调用cancel；独立打断接口由B4实现。

- [ ] 先测试idle可删除、running/rescheduling/未知状态或本地提交中BOT_BUSY、第二页及已归档Session活跃、401/403/404、已归档幂等、断线结果未知；执行 `npm --prefix server test` 确认失败。
- [ ] 实现DELETE /api/bots/:id与GET /api/bots/:id；DELETE接受空JSON对象/写请求标记/revision，不接受名字定位。取得匹配配置快照后使用该PAT的getAgent确认资源；已归档只返回已确认结果，不再次产生归档副作用。
- [ ] 在同进程PAT缓存标识+botId操作守卫内查询所有Session，include_archived=true、limit=100并遍历next_page；仅idle/terminated无活跃turn，running/rescheduling/未知禁止。锁已有发送/创建时立即BOT_BUSY，不等待任务结束再偷偷删除；校验失败/分页中断不调用archive。
- [ ] 持守卫检查完立即POST /api/v1/cloud/agents/:id/archive，无body；确认响应id相同且archived_at非空。本地200只返回botId/archived，不泄漏上游system/model。归档保留Agent与历史，不改头像description、不归档Session、不调用cancel。
- [ ] 云确认后cache.markBotArchived写tombstone并失效Bot列表页与会话可用索引；保留messages/文件。关闭本地该Bot订阅、发BOT_ARCHIVED；同时对Session创建/发送入口使用同一守卫并getAgent校验，归档后410，读取正常聊天入口也不得通过缓存继续旧会话。
- [ ] 归档成功缓存失败仍返回200/缓存警告，在内存抑制已归档id；同PAT重连重新核对云状态，其他PAT缓存留给各自下次同步。晚到页面写入先查tombstone与revision，不能复活已归档条目。
- [ ] archive超时/失联后通过有效同revision的新只读请求getAgent核对，不复用已abort的网络信号；已归档收敛成功，否则不能仅凭瞬时未归档断言原请求失败，返回DELETE_OUTCOME_UNKNOWN并暂停该Bot写入。不得自动重试；用户再次DELETE时重新检查活动状态。当前revision变化后不在新PAT重放，旧响应不改新缓存。
- [ ] 测试删除与开始会话/发送并发、两个同名不同id、删除当前SSE、其他Bot连接不受影响、重复DELETE、缓存写失败/重启同步、迟到GET复活防护；保留原消息行且没有Session归档/cancel调用。模拟只能证明同进程守卫，上游外部客户端原子保证需另行验证，不能伪称已有。

上游与缓存验收示例：
```js
assert.equal(archiveRequest.method, 'POST');
assert.equal(new URL(archiveRequest.url).pathname,
  '/api/v1/cloud/agents/agent_demo/archive');
assert.ok(archiveRequest.body == null);
assert.deepEqual(result, { botId: 'agent_demo', archived: true });
assert.equal(archivedMarker.bot_id, 'agent_demo');
assert.equal(messagesAfter.length, messagesBefore.length);
assert.equal(cancelCalls.length, 0);
```

### B7：后端独立验收与API镜像

- [ ] `npm --prefix server test` 全绿；启动 `npm --prefix server start`，不配置PAT时health/config可用、bots返回401而不是404。HTTP模拟上游验证配置→后端auto/1M校验→名字/description头像Bot→环境/Session→消息→SSE；创建Bot不上传文件、不自动开始会话。
- [ ] 新增server/Dockerfile：Node24、npm ci --omit=dev、非root运行、HOST=0.0.0.0、QODERBOT_CACHE_DIR=/data/cache/pats；确保缓存卷目录可由该用户写入。image不包含PAT、.env、sqlite/db/wal/shm或真实缓存；.dockerignore排除缓存，仅运行时持久化。
- [ ] `docker build -t qoderbot-server ./server`；`docker run --rm -p 127.0.0.1:4000:4000 -v qoderbot-cache:/data/cache qoderbot-server` 后检查health/config；以合成PAT和模拟上游验证重建容器后从卷内config.sqlite自动只读验证/同步恢复、新revision及业务缓存复用；主动断开后重启未配置，正常退出保留PAT。无已存凭据时config返回configured=false；不填真实PAT。
- [ ] 根compose.yaml由后端实施方负责：server内部expose4000，web发布127.0.0.1:8080:80，两端独立build context；命名卷qoderbot-cache只挂server的/data/cache，web不可读取。不通过环境变量或独立文件注入PAT；仅运行时在现有server-only卷内保存config.sqlite，不执行down -v删除用户缓存。前端未实现时只启动server，不阻塞API独立验收。
- [ ] 没有Docker时报告未验证，不绕过权限或安装系统Docker；普通本机Node服务仍需可运行。

**后端完成标准：** 模拟上游+临时SQLite验证v6契约；默认环境按名字检测/缺失创建、旧Session保留环境、新Session不收前端environmentId；独立cancel支持200/202确认、真实idle后同会话继续，不删历史；发送/取消/删除守卫、未知结果与PAT缓存隔离完整测试。删除仍不自动cancel。真实自动建环境、打断、归档与模型可用性分别授权验证，缺少用户模板不宣称生产创建完成。

## 最终联调与 Verification

两端实施顺序不强制：可前端先、后端先或并行；仅共同契约需先冻结。契约改动必须同步两端fixture与测试，不能用兼容shim掩盖不一致。

- [ ] 独立验收：`npm --prefix web test -- --run`、`npm --prefix web run build`、`npm --prefix server test`。
- [ ] 本机联调：两个终端分别启动server start与web dev；确认Vite保留/api转发到127.0.0.1:4000；浏览器404、401、SSE响应type与取消行为符合契约。
- [ ] 真实联调前取得用户对使用PAT、创建测试Agent/Session与产生云费用的明确授权；PAT由用户在界面输入，不要求把凭据贴聊天/写文件。只读恢复既有资源与新建测试资源分别限定范围，不触碰历史遗留Agent。
- [ ] 获授权后：列真实模型/环境/Bot；先收到用户提示词正文并由后端核实auto/1M可用，用户确认按名字/头像创建1个测试Bot、再另行开始1个Session；两轮对话，刷新页面及重启后端自动读取已存PAT、只读验证/同步成功后恢复同Session历史，无需重新填PAT；切Bot无串消息，断网恢复最终回复不重复。未授权时仅报告模拟验收完成，真实云链路未验证。
- [ ] Docker联调：双方镜像完成后 `docker compose up --build`，访问http://localhost:8080；检查/api不回退HTML、SSE不缓冲、缓存卷只给server、密钥不在image/compose/logs；容器重建保留当前PAT及历史业务缓存，读取PAT只读验证/同步成功才恢复；主动断开删除PAT后重启未配置。不执行down -v删除缓存。
- [ ] PAT/缓存验收：仅合成A/B与临时目录，业务sqlite隔离且不存PAT、config.sqlite明文仅当前一条；保存失败保留旧配置/凭据，正常退出保留PAT，启动只读验证/同步恢复新revision（120秒等待/脱敏失败/临时失败保留并重试GET/401删除），0环境/Agent/Session创建及0发送/取消/归档；断开清内存/删PAT/保留聊天文件，删除失败不204；POST/DELETE覆盖恢复及迟到401不改磁盘/新库/新视图，候选401保留旧配置，分页失败不删缓存，云写成功缓存失败不重发，浏览器不存储/回填PAT。不得读取用户缓存或真实凭据；旧日期实测不算v6验收。
- [ ] 删除验收：mock证明取消确认0请求、运行/重试中或后页活动会话0归档、空闲归档1次、重复DELETE幂等、保留云/本地历史、只关闭目标Bot视图、迟到列表不复活。真实归档验收只在另获授权后对指定测试Agent执行，不能清理历史遗留Agent。
- [ ] 默认环境/打断验收：开启已有环境不重复创建、缺失创建qoder-bot-env、前端无选择器/不传environmentId；旧Session不迁移，新Session默认环境；发消息→打断→确认idle→同Session继续，停止未确认不可发送/删除。真实环境创建和cancel仅在授权联调范围执行，不能作用于历史测试资源之外的任务。
- [ ] 对照需求：独立Agent、云权威历史、PAT缓存与凭据、名字/头像创建、运行中禁删、默认环境/旧会话保留、SSE/打断、异常与Docker分别有证据，长期记忆不在范围。
- [ ] 用户未要求提交，且工作区非Git，不执行git init/add/commit/push；不修改HANDOFF中的历史记录。只在用户指定某一份计划后实施该端，不因计划获审就自动同时开发两端。

## 实施交付边界

本文件是后端独立实施计划，已包含项目背景、首版范围、共同接口契约、文件清单、7项实施任务及验收说明。另一端见 [FRONTEND_PLAN.md](./FRONTEND_PLAN.md)，共同接口契约必须保持一致。当前仅交付计划，不创建应用源码、不安装依赖、不启动应用；后续用户明确指定“实现后端”时，只执行本文件对应任务。
