# 2026-11-29 Bot 创建与防重复

日期：2026-11-29。本文记录功能需求与验收要求，不代表已完成或已验证。

## 目标

用户仅填写名字并可选择头像，即可创建独立 Agent；避免重复提交，云结果未知时先核对，不把本地取消或缓存失败当作云创建失败。

## 行为与边界

- 名字是唯一必填可编辑文本，trim 后 1–100 字符；云名增加一次前缀（普通单聊 `qoderbot_`；群聊 Bot 自 2026-12-28 Issue #130 起为 `qoder-group_`，历史 `qoderbot_` 群聊经重命名切换，普通单聊保持不变），UI 展示原名字。头像可选并预览，默认 star/blue；无上下文档位或提示词输入、无提示词预览。2026-12-27 按 Issue #120（契约 v20）增加模型菜单：弹窗打开后读取 `GET /api/models`，在名字与头像选择器之间展示「模型」下拉，目录含默认模型时默认选中它，否则选中首个可用模型；不提供上下文窗口选择。提示词、模型和头像分别见独立文档。
- 每次草稿生成 UUID operationId，提交 name/system/avatar/operationId。operationId 经统一 UUID 工具生成，非安全上下文（公网 HTTP）下用 getRandomValues 拼装 UUID v4 回退，见[非安全上下文 UUID 回退](./2026-12-03-nonsecure-context-uuid.md)。创建按钮与 Enter 共用同步在途守卫，双击/双 Enter 最多一次 POST，输入法组合状态不提交。
- 后端捕获固定 PAT/revision/cache，校验名字、非空且最多 10000 字符的 system、白名单头像、UUID 和可选的 `modelId`；拒绝客户端 model、context_window、tools、description 或 MCP 覆盖，不另拼提示词。创建前按当前 PAT 实时目录解析模型：未提交 `modelId` 时验证默认模型及档位；提交时精确匹配该 id 的启用条目并取 1000000 或其最大可用档位，未命中报 `MODEL_UNAVAILABLE`、无合法档位报 `CONTEXT_WINDOW_UNSUPPORTED`，均不创建 Agent、不回退到默认模型。
- 模型菜单的状态：目录加载中禁用下拉与「创建」；目录为空或加载失败时展示脱敏提示、禁用「创建」并提供「重新加载模型」；创建结果未知时下拉冻结、不再重载目录。切换模型属于修改草稿，重新生成 operationId 并清除上次提交的错误。桌面壳未桥接模型目录时不请求目录、不显示菜单、提交体不含 `modelId`（Issue #122 起桌面壳已桥接，该兼容分支只对缺少 `listModels` 的旧壳生效）。
- 四端界面（Issue #122，2026-12-28）：不改动 `server/` 与 `web/` 的生产代码，也不改动接口契约（保持 v20）。桌面端（Windows/macOS 共用 `desktop/`）在 [ipc.mjs](../../desktop/src/ipc.mjs) 的业务白名单注册 `listModels`（不接受任何输入字段）与 `createBot` 的可选 `modelId`（复用共享 `validateModelId`，非法值在 IPC 层以 `INVALID_INPUT` 拒绝、不触达运行时；原始 `model`/`context_window`/`tools`/`description` 字段仍被拒绝），[preload.cjs](../../desktop/src/preload.cjs) 暴露冻结具名方法 `listModels`，共用的 Web 新建弹窗据此启用上述模型菜单；preload 方法表与 IPC 通道保持精确一致。移动端（Android/iOS 共用 `mobile/`）由 [owner.ts](../../mobile/src/business/owner.ts) 的 `listModels({ signal })` 读取目录、`createBot(..., modelId?)` 提交；本地主动中止的目录请求不触发配置同步，真实的配置变更或 PAT 失效仍会触发。[CreateBotScreen.tsx](../../mobile/src/screens/CreateBotScreen.tsx) 在 Bot 名字与头像之间展示原生「模型」选择区与弹层（不展示上下文窗口或系统提示词输入），加载中、目录为空或加载失败时禁用「创建」并提供「重新加载模型」，修改名字、头像或切换模型（含重载后默认项变化）即更换 operationId，重复点选当前模型不更换；创建结果未知时冻结名字、模型、头像与「创建」，隐藏「重新加载模型」，只提供只读「核对 Bot 列表」，不按同名判断成功、不自动重发。打开弹层前收起软键盘；iOS 由 `KeyboardAvoidingView`（padding）包裹，Android 行为不变。群聊创建（`CreateGroupScreen`）不读取目录、不展示模型选择。
- 云 Agent 使用 name/model/system/description，并显式 `tools:[]`，不默认启用 shell、文件操作或 MCP。Bot 创建成功后自动创建云 Session 并生成欢迎语，不需要用户再点击开始；默认环境由后端选择，不接收 UI environmentId。会话复用、欢迎初始化与失败恢复按[会话生命周期](./2026-11-29-session-lifecycle.md)执行。
- operationId 作为创建 Agent 的 `Idempotency-Key`。同草稿的受控重试保持键、规范化正文和原 PAT 作用域，修改草稿才换键；切 PAT 关闭旧草稿，不在新 PAT 重放旧请求。
- 响应丢失、提交后 abort 或配置切换可能已创建；结果未知显示 `CREATE_OUTCOME_UNKNOWN`，保留草稿及 operationId，先同步原 PAT 列表，不按名字猜成功、不自动重发。仅确认可安全重试后复用原键/正文/PAT；无法确认先人工核对。上游幂等期限与冲突行为须对应 Managed 端点证据，不承诺无限期或跨重启 exactly-once。
- 云 Agent 200 映射本地 201，按 agentId 写当前缓存、失效相关列表页。随后自动初始化会话；Bot 成功而会话/欢迎失败仍返回 201、Bot 与初始化错误，不回滚或重建 Bot，界面只重试当前 Bot 的初始化或核对未知结果。UI 加入并选中新 Bot，立即使用已返回会话，忽略创建前迟到列表及空会话查询；云写确认后缓存失败仍返回成功及缓存警告，不丢 Bot、不重发创建。旧 revision 回调不写新库或新侧栏，本地取消不冒充云回滚。

## 验收要求

- 用合成名字/system/头像、模拟上游和专用临时目录覆盖 trim/长度、恶意覆盖、UUID、双击/Enter/IME、同草稿键与正文、改草稿换键、200→201、正确云字段及空 tools；文件上传为零，成功创建后自动初始化一个 Session 并发送一次欢迎引导，重复创建键复用同一会话且不重发欢迎。
- 覆盖默认模型错误、创建结果未知、配置切换、云成功缓存失败及旧列表晚到；证明不按同名判断、不自动重发、不污染新 PAT，成功 Bot 不被旧列表抹去。
- 模型菜单（Issue #120）：覆盖目录加载中/为空/失败及重试、默认选中规则、切换模型更换 operationId、卸载或 revision 变化中止在途目录请求、结果未知后冻结、桌面未桥接时隐藏菜单；所选模型未知/禁用/无档位时 409 且 Agent 创建为零，原始上游模型字段仍被拒绝。回归入口：[models.test.mjs](../../server/test/models.test.mjs)、[create-bot-models.test.jsx](../../web/src/test/create-bot-models.test.jsx)、[api.test.js](../../web/src/test/api.test.js)、[desktop-transport.test.js](../../web/src/test/desktop-transport.test.js)。
- 四端界面（Issue #122）：桌面端覆盖 `listModels` 拒绝任何多余字段并校验 revision、`createBot` 接受合法 `modelId` 而拒绝空串/非字符串/超 256 字符/首尾空白/控制字符/孤立代理及原始覆盖字段（均不触达运行时）、含私密键的目录结果被拦截、abort/窗口销毁/配置变更中止在途目录请求，以及 preload 方法表与 IPC 通道精确一致；回归入口：[ipc.test.mjs](../../desktop/test/ipc.test.mjs)、[preload.test.mjs](../../desktop/test/preload.test.mjs)。全链路回归 [ipc-models.test.mjs](../../desktop/test/ipc-models.test.mjs) 以真实 preload、真实业务 IPC、真实共享运行时与模拟 QCA 断言所选模型的 id 与档位确实写入上游 `POST /agents`（无 1M 档位时取该模型最大档位），被拒绝的模型 Agent 写入为零，并覆盖 win32 与 darwin。移动端覆盖目录加载中/为空/失败/形状异常与重试、默认选中规则、弹层选择与多模型列表、切换模型或修改草稿更换 operationId、在途防重、结果未知冻结与只读核对、本地中止不触发配置同步、iOS/Android 键盘避让差异、模型弹层与加载失败/结果未知冻结态在浅色与深色主题下均取主题色，以及群聊创建不读取目录；回归入口：[create-bot-models.test.tsx](../../mobile/src/test/create-bot-models.test.tsx)、[ui.test.tsx](../../mobile/src/test/ui.test.tsx)（创建页输入面：有目录时只增加模型选择）、[home-screen.test.tsx](../../mobile/src/test/home-screen.test.tsx)、[owner.test.ts](../../mobile/src/test/owner.test.ts)、[errors.test.ts](../../mobile/src/test/errors.test.ts)。
- 2026-12-27 本片执行记录：合成上游与模拟 BFF 的自动化回归通过，真实 Chromium 的 `dev:mock` 流程（打开弹窗 → 切换模型 → 创建 Bot → 自动欢迎会话，浅/深色）通过；真实 QCA 目录下的菜单与所选模型创建未在本片执行，桌面与移动端界面未开放该菜单。
- 2026-12-28 Issue #122 执行记录（四端界面）：仅新增桌面 IPC/preload 桥接与移动端原生选择器，`server/`、`web/` 生产代码与接口契约（v20）未改动。自动化回归通过：`npm --prefix server test` 637 项（含 `core-boundary.test.mjs` 2 项）、`npm --prefix web test -- --run` 675 项与 `npm --prefix web run build`、`npm --prefix desktop test` 271 项与 `npm --prefix desktop run build`（Linux 上仅完成运行时准备，未产出 Windows/macOS 安装包）、`npm --prefix mobile test -- --runInBand` 616 项与 `npm --prefix mobile run typecheck`。**未执行**：真实 Electron 窗口中的模型菜单操作，Android/iOS 真机或模拟器上的模型选择、软键盘避让与暗/浅色主题实机表现，以及真实 QCA 目录下选择模型后创建 Bot；这些不由自动化回归替代。
- 2026-12-28 Issue #122 第二轮记录：分支已变基到 `master` 的 `d49cb01`（含 #116 Android 文件与图片上传）。两者都给 `BusinessOwner.run()` 加了中止信号，合并后保留同一方法，并保留「本地主动中止不触发配置同步」的判定，该判定同样适用于 #116 带信号的 sendMessage。新增桌面全链路回归与移动端浅色/深色主题用例。变基后四端门禁通过：`npm --prefix server test` 650 项、`npm --prefix web test -- --run` 675 项与 `npm --prefix web run build`、`npm --prefix desktop test` 278 项与 `npm --prefix desktop run build`、`npm --prefix mobile test -- --runInBand` 686 项与 `npm --prefix mobile run typecheck`、`node scripts/sync-assets.mjs --check`。真机、真实窗口与真实云目录下的验证仍未执行。
- 自动验收不读取用户缓存或创建真实资源；真实 Agent 创建须另获指定目标及云费用范围授权，幂等能力不能仅凭合成 fixture 宣称云端已验证。

## 内联重命名

- 从侧栏 Bot 三点菜单选择重命名，名字原位置显示输入框并自动选中原名，不另开窗口，不自动选中未选中的 Bot。Enter 或失焦保存，Esc 取消；输入法组合确认不提交，空名、控制字符、孤立代理及 trim 后超过 100 个 Unicode 字符不提交，同名不发写请求。
- 在途提交同步去重；明确拒绝后原行提示并保留草稿，可修改再显式提交，不因再次失焦自动重试。未知结果保留目标名字和旧展示名，只提供原行核对入口，不自动重发；后端按原始云名、更新前版本及必要的默认提示词确认，不凭列表同名或缓存判定成功。
- 云名保留一次项目附加的前缀，用户名字自身的同名字面前缀不剥离；仅同步精确匹配旧默认正文的提示词，保留自定义正文、头像、分组、模型、工具及其它 Agent 字段。既有会话快照、欢迎元数据、历史、草稿和 SSE 不修改或重建。
- 同 Bot 重命名、分组更新和归档互斥，不阻断聊天；其它 Bot 独立。切凭据取消旧编辑与请求并隔离晚回调，确认更新后失效旧列表，云确认后缓存失败仍保持成功。
- 验收覆盖 Enter/失焦去重、Esc、IME、名字边界、未选中编辑、错误原位提示、未知只读核对、损坏成功响应、旧列表与旧 PAT 晚到、元数据互斥及聊天保持。后端回归见 [bot-rename.test.mjs](../../server/test/bot-rename.test.mjs)，Web 回归见 [bot-rename.test.jsx](../../web/src/test/bot-rename.test.jsx)。接口格式仅见契约；自动模拟测试不代表真实云或 Electron/移动原生验收。

## 关联文档

- [项目总览与开发指引](../../AGENTS.md)、[接口契约](../api-contract.md)、[共享业务核心](../core.md)、[Web 前端](../web.md)。请求/响应、错误及缓存告警格式以接口契约为准。
- [固定提示词](./2026-11-29-system-prompt.md)、[默认模型](./2026-11-29-default-model.md)、[头像](./2026-11-29-avatar.md)、[Bot 列表](./2026-11-29-bot-list.md)、[业务缓存同步](./2026-11-29-cache-sync.md)。
- 定位：[创建服务](../../server/bot-service.mjs)、[输入与映射](../../server/bot-format.mjs)、[创建弹窗](../../web/src/components/CreateBotDialog.jsx)、[界面入口](../../web/src/App.jsx)。
