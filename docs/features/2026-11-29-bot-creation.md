# 2026-11-29 Bot 创建与防重复

日期：2026-11-29。本文记录功能需求与验收要求，不代表已完成或已验证。

## 目标

用户仅填写名字并可选择头像，即可创建独立 Agent；避免重复提交，云结果未知时先核对，不把本地取消或缓存失败当作云创建失败。

## 行为与边界

- 名字是唯一必填可编辑文本，trim 后 1–100 字符；云名增加一次 `qoderbot_` 前缀，UI 展示原名字。头像可选并预览，默认 star/blue；无上下文档位或提示词输入、无提示词预览。2026-12-27 按 Issue #120（契约 v20）增加模型菜单：弹窗打开后读取 `GET /api/models`，在名字与头像选择器之间展示「模型」下拉，目录含默认模型时默认选中它，否则选中首个可用模型；不提供上下文窗口选择。提示词、模型和头像分别见独立文档。
- 每次草稿生成 UUID operationId，提交 name/system/avatar/operationId。operationId 经统一 UUID 工具生成，非安全上下文（公网 HTTP）下用 getRandomValues 拼装 UUID v4 回退，见[非安全上下文 UUID 回退](./2026-12-03-nonsecure-context-uuid.md)。创建按钮与 Enter 共用同步在途守卫，双击/双 Enter 最多一次 POST，输入法组合状态不提交。
- 后端捕获固定 PAT/revision/cache，校验名字、非空且最多 10000 字符的 system、白名单头像、UUID 和可选的 `modelId`；拒绝客户端 model、context_window、tools、description 或 MCP 覆盖，不另拼提示词。创建前按当前 PAT 实时目录解析模型：未提交 `modelId` 时验证默认模型及档位；提交时精确匹配该 id 的启用条目并取 1000000 或其最大可用档位，未命中报 `MODEL_UNAVAILABLE`、无合法档位报 `CONTEXT_WINDOW_UNSUPPORTED`，均不创建 Agent、不回退到默认模型。
- 模型菜单的状态：目录加载中禁用下拉与「创建」；目录为空或加载失败时展示脱敏提示、禁用「创建」并提供「重新加载模型」；创建结果未知时下拉冻结、不再重载目录。切换模型属于修改草稿，重新生成 operationId 并清除上次提交的错误。桌面壳未桥接模型目录时不请求目录、不显示菜单、提交体不含 `modelId`。
- 云 Agent 使用 name/model/system/description，并显式 `tools:[]`，不默认启用 shell、文件操作或 MCP。Bot 创建成功后自动创建云 Session 并生成欢迎语，不需要用户再点击开始；默认环境由后端选择，不接收 UI environmentId。会话复用、欢迎初始化与失败恢复按[会话生命周期](./2026-11-29-session-lifecycle.md)执行。
- operationId 作为创建 Agent 的 `Idempotency-Key`。同草稿的受控重试保持键、规范化正文和原 PAT 作用域，修改草稿才换键；切 PAT 关闭旧草稿，不在新 PAT 重放旧请求。
- 响应丢失、提交后 abort 或配置切换可能已创建；结果未知显示 `CREATE_OUTCOME_UNKNOWN`，保留草稿及 operationId，先同步原 PAT 列表，不按名字猜成功、不自动重发。仅确认可安全重试后复用原键/正文/PAT；无法确认先人工核对。上游幂等期限与冲突行为须对应 Managed 端点证据，不承诺无限期或跨重启 exactly-once。
- 云 Agent 200 映射本地 201，按 agentId 写当前缓存、失效相关列表页。随后自动初始化会话；Bot 成功而会话/欢迎失败仍返回 201、Bot 与初始化错误，不回滚或重建 Bot，界面只重试当前 Bot 的初始化或核对未知结果。UI 加入并选中新 Bot，立即使用已返回会话，忽略创建前迟到列表及空会话查询；云写确认后缓存失败仍返回成功及缓存警告，不丢 Bot、不重发创建。旧 revision 回调不写新库或新侧栏，本地取消不冒充云回滚。

## 验收要求

- 用合成名字/system/头像、模拟上游和专用临时目录覆盖 trim/长度、恶意覆盖、UUID、双击/Enter/IME、同草稿键与正文、改草稿换键、200→201、正确云字段及空 tools；文件上传为零，成功创建后自动初始化一个 Session 并发送一次欢迎引导，重复创建键复用同一会话且不重发欢迎。
- 覆盖默认模型错误、创建结果未知、配置切换、云成功缓存失败及旧列表晚到；证明不按同名判断、不自动重发、不污染新 PAT，成功 Bot 不被旧列表抹去。
- 模型菜单（Issue #120）：覆盖目录加载中/为空/失败及重试、默认选中规则、切换模型更换 operationId、卸载或 revision 变化中止在途目录请求、结果未知后冻结、桌面未桥接时隐藏菜单；所选模型未知/禁用/无档位时 409 且 Agent 创建为零，原始上游模型字段仍被拒绝。回归入口：[models.test.mjs](../../server/test/models.test.mjs)、[create-bot-models.test.jsx](../../web/src/test/create-bot-models.test.jsx)、[api.test.js](../../web/src/test/api.test.js)、[desktop-transport.test.js](../../web/src/test/desktop-transport.test.js)。
- 2026-12-27 本片执行记录：合成上游与模拟 BFF 的自动化回归通过，真实 Chromium 的 `dev:mock` 流程（打开弹窗 → 切换模型 → 创建 Bot → 自动欢迎会话，浅/深色）通过；真实 QCA 目录下的菜单与所选模型创建未在本片执行，桌面与移动端界面未开放该菜单。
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
