# Web 前端开发与验收

## 1. 职责与权威来源

- 后续共享 React 视觉设计统一参照 [QoderBot 跨平台设计系统](./design-system.md) 和 [设计 Token](./design-tokens.json)，覆盖服务器 Web 与 Windows/macOS 的共用表现层；Web 已按 v0.1.2 接入主题解析与专注控制台布局，见[专注控制台主题与外观设置](./features/2026-12-25-issue103-console-theme-web.md)。

- 产品总览、全局安全/授权约束与命令见 [AGENTS.md](../AGENTS.md)，功能索引见 [功能点索引](./features.md)。具体功能目标、行为及验收以各章链接的日期功能文档为唯一来源；本文件仅保留 Web 实施要点、源码/回归定位及日期证据。
- 请求、响应、字段表、错误码与事件格式只见 [HTTP/SSE 契约](./api-contract.md)。共享业务核心与 BFF 实现定位见[共享业务核心](./core.md)、[服务器版](./server.md)，不作为功能规则的替代来源。
- [web/package.json](../web/package.json) 使用 React/Vite、局部 hooks/reducer、API/SSE 适配、MSW 与 Playwright。桌面壳与移动端各自独立，见[桌面端](./desktop.md)、[移动端](./mobile.md)。
- 凭据与浏览器存储边界分别见 [凭据持久化](./features/2026-11-29-credential-storage.md)、[消息历史](./features/2026-11-29-message-history.md)；参考资产使用约束见 [AGENTS.md](../AGENTS.md#开发规范)。
- 2026-12-01 Windows 功能分支已接入[独立客户端架构](./features/2026-11-30-multi-platform-architecture.md)：Web/服务器版保留 BFF，桌面源码改为 IPC 与受信任业务层；macOS 尚未构建或运行，Android/iOS 仍只有表现层。Windows GUI/安装与真实云验收未通过或未执行，不将源码、测试和目录包当作平台完成。

下文 A1–A7、V1–V2 仅用于定位实施与历史证据，**不是完成状态**。第 10 节保留 2026-11-28 的记录与未完成项。

## 2. 模块与交互入口

| 职责 | 源码入口 | 维护边界 |
|---|---|---|
| 启动与配置门禁、列表/会话选择 | [App.jsx](../web/src/App.jsx)、[main.jsx](../web/src/main.jsx) | 配置、列表与会话各自持有代次和 controller；挂载/卸载由 StrictMode 生命周期驱动 |
| HTTP/IPC 与流适配 | [api.js](../web/src/api.js)、[sse.js](../web/src/sse.js)、[desktop-transport.js](../web/src/desktop-transport.js) | 浏览器使用 BFF；存在受限桌面桥时只调用固定方法与订阅，失败不回退 HTTP；不在组件层解析上游格式 |
| 聊天生命周期 | [chat-state.js](../web/src/chat-state.js)、[useChatSession.js](../web/src/useChatSession.js) | reducer 管理消息与控制状态；hook 管理请求、订阅、重连和核对 |
| 配置 | [ConfigDialog.jsx](../web/src/components/ConfigDialog.jsx) | 受控输入及等待/错误呈现，配置操作交给 App 回调 |
| Bot 管理 | [BotSidebar.jsx](../web/src/components/BotSidebar.jsx)、[CreateBotDialog.jsx](../web/src/components/CreateBotDialog.jsx)、[DeleteBotDialog.jsx](../web/src/components/DeleteBotDialog.jsx) | 侧栏选择与分页、创建草稿、目标确认框；不自行切换其它会话 |
| 群聊（C161） | [group-chat.js](../web/src/group-chat.js)、[CreateGroupDialog.jsx](../web/src/components/CreateGroupDialog.jsx)、[GroupMembersDialog.jsx](../web/src/components/GroupMembersDialog.jsx)、[useGroupMembers.js](../web/src/useGroupMembers.js) | 只消费契约 v17 群聊端点与 `speaker`/`mentions`；输入辅助与名录呈现，不复制共享核心名录权威、归属解析或接力排序 |
| 会话与聊天 | [SessionStart.jsx](../web/src/components/SessionStart.jsx)、[MessageList.jsx](../web/src/components/MessageList.jsx)、[Composer.jsx](../web/src/components/Composer.jsx) | 会话入口、消息排版/滚动、键盘与按钮事件适配 |
| 头像与提示词适配 | [avatar.js](../web/src/avatar.js)、[bot-avatars.js](../web/src/bot-avatars.js)、[BotAvatar.jsx](../web/src/components/BotAvatar.jsx)、[group-avatar.js](../web/src/group-avatar.js)、[GroupAvatar.jsx](../web/src/components/GroupAvatar.jsx)、[AvatarPicker.jsx](../web/src/components/AvatarPicker.jsx)、[bot-prompt.js](../web/src/bot-prompt.js) | 归一化/受控 SVG、群聊成员拼接头像、选择器与创建正文生成入口 |
| 主题与外观 | [theme](../web/src/theme/)、[SettingsMenu.jsx](../web/src/components/SettingsMenu.jsx)、[AppearanceSection.jsx](../web/src/components/AppearanceSection.jsx) | 纯函数解析设计 Token 并写入 `--qb-*` 变量；偏好只存本浏览器，不进入凭据、缓存或接口。连接后由侧栏底部的设置菜单（二级菜单）切换外观与动态效果，未连接时在连接弹窗的「外观」分区切换 |
| 主题表现层 | [WorkspaceFluid.jsx](../web/src/components/WorkspaceFluid.jsx)、[WorkspaceMascot.jsx](../web/src/components/WorkspaceMascot.jsx) | 流体背景与眨眼形象只读取 CSS 变量与主题状态，不读取聊天状态 |
| 视觉数据与页面组合 | [dsbot-ui](../web/src/dsbot-ui/)、[styles.css](../web/src/styles.css) | 冻结源的视觉值、DOM 与状态样式，业务状态由本项目控制 |
| 独立模拟运行 | [fixtures.js](../web/src/mocks/fixtures.js)、[handlers.js](../web/src/mocks/handlers.js)、[scenarios.js](../web/src/mocks/scenarios.js)、[browser.js](../web/src/mocks/browser.js) | 合成身份/场景、内存 Map 与 MSW worker 生命周期 |

## 3. API、mock 与故障显示（A1）

**功能规则与验收：**[异常提示与配置隔离](./features/2026-11-29-error-isolation.md)、[缓存与云端同步](./features/2026-11-29-cache-sync.md)；HTTP/SSE 格式只见 [接口契约](./api-contract.md)。

**前端实施要点：**

- `apiRequest` 在 [api.js](../web/src/api.js) 统一 JSON 序列化、响应类型检查及安全错误解码；fetch 和 body 解码阶段均保留 AbortError，非 JSON/损坏 JSON 不把原始正文交给组件。业务调用捕获 revision，适配器校验响应 revision。
- 缓存告警响应头提取为客户端 `cacheWarning:'CACHE_ERROR'`，由调用方呈现。204 分支跳过 body 解码并返回 `undefined`，配置回调另行核对；错误文案映射集中在适配器，不散落解析服务正文。
- [main.jsx](../web/src/main.jsx) 仅在 `DEV && MODE === 'mock'` 动态 import `startMocks`，`await` worker 启动后才渲染 App/MockPanel。生产构建隔离 worker、场景面板、截图入口及合成 PAT/测试模板/截图。
- [vite.config.js](../web/vite.config.js) 的 mock 模式不配置真实代理，[browser.js](../web/src/mocks/browser.js) 对未拦截 `/api` 失败关闭；边界检查定位 [mock-boundary.test.mjs](../web/scripts/mock-boundary.test.mjs)。
- [fixtures.js](../web/src/mocks/fixtures.js) 提供名字/头像/会话/历史不同的合成 A/B；[handlers.js](../web/src/mocks/handlers.js) 用内存 Map 模拟恢复、替换/断开与缓存；[scenarios.js](../web/src/mocks/scenarios.js) 提供可切换故障和延迟场景，不实现真实凭据或 SQLite 持久化。
- 场景职责包括空列表、无环境、候选/业务 401、403/404、429、首次同步失败、stale、缓存写失败、配置变更/迟到响应、断流、归档、完整消息/delta/分页、默认模型/上下文不可用，以及模型目录为空（`models-empty`）或不可用（`models-unavailable`）；具体预期从对应功能文档取用。

## 4. 配置、同步门禁与断开（A2）

**功能规则与验收：**[PAT 配置与更新](./features/2026-11-29-pat-configuration.md)、[启动自动恢复](./features/2026-11-29-startup-recovery.md)、[主动断开](./features/2026-11-29-disconnect.md)、[异常隔离](./features/2026-11-29-error-isolation.md)。

**前端实施要点：**

- [App.jsx](../web/src/App.jsx) 的 `configGeneration`/`configController` 管理配置操作；`configRef` 和 `alive` 用于异步回调判定，业务错误另核对捕获的 revision。启动 effect、`reconcileConfig`、`saveConfig`、`disconnect` 共用代次过滤，而非仅依赖渲染 state。
- `activate` 比较旧/新 `revision` 与 `configured`：相同仅更新配置值并返回，避免重新初始化列表或 remount 聊天；不同则 abort 列表/会话 controller、推进 `listEpoch`/`sessionEpoch` 并清选择及旧身份弹窗。聊天 key 为 revision/Session ID，保持同 revision 的草稿、在途守卫和现有 SSE。
- [ConfigDialog.jsx](../web/src/components/ConfigDialog.jsx) 接收 busy/error 和提交、断开、重试回调；恢复重试由 App 的 `bootRefresh` 驱动启动 effect，输入清理由表单生命周期承接，状态文案与清理条件取用功能文档。
- 列表 effect 依赖配置的 revision/configured 与刷新计数，不依赖整个配置对象；通过 `listEpoch`、controller 和 revision 三重判定过滤迟到页，避免同 revision 核对重置列表生命周期。

## 5. 创建、默认环境与会话入口（A3）

### 名字、提示词与头像适配

**功能规则与验收：**[Bot 创建](./features/2026-11-29-bot-creation.md)、[固定提示词](./features/2026-11-29-system-prompt.md)、[头像](./features/2026-11-29-avatar.md)、[默认模型](./features/2026-11-29-default-model.md)、[Bot 列表](./features/2026-11-29-bot-list.md)。提交字段和长度只见 [接口契约](./api-contract.md)。

**前端实施要点：**

- [CreateBotDialog.jsx](../web/src/components/CreateBotDialog.jsx) 持有草稿、头像、operationId 与同步在途 ref；按钮/键盘进入同一提交函数。Issue #120（契约 v20）起弹窗打开即按当前 revision 读取 `GET /api/models`，在名字与头像选择器之间展示「模型」下拉（默认选中目录的默认模型，否则首个可用模型），提交体携带 `modelId`；目录加载中、为空或失败时禁用「创建」，失败与为空提供「重新加载模型」，切换模型即更换 operationId。桌面桥存在但没有 `listModels` 时不请求目录、不显示菜单、提交体不含 `modelId`。[desktop-transport.js](../web/src/desktop-transport.js) 仅补充 `GET /api/models` 的桥接映射，未改动 `desktop/`。回归入口：[create-bot-models.test.jsx](../src/test/create-bot-models.test.jsx)、[desktop-transport.test.js](../src/test/desktop-transport.test.js)。创建正文调用 [bot-prompt.js](../web/src/bot-prompt.js) 的 `buildSystemPrompt`，测试模板注入与缺失模板分支在 [bot-prompt.test.js](../web/src/test/bot-prompt.test.js) 定位，不在本文件复制生产正文。
- 预览和列表头像共用 [avatar.js](../web/src/avatar.js)/[BotAvatar.jsx](../web/src/components/BotAvatar.jsx)，选择器见 [AvatarPicker.jsx](../web/src/components/AvatarPicker.jsx)；白名单值与默认值由头像功能文档定义。Issue #138 起图形为几何系列：[bot-avatars.js](../web/src/bot-avatars.js) 以纯数据保存 20 款造型 × 12 组配色（默认 `star/blue` 为电光蓝「折星」、`squircle/green` 为「小卷」，主绿 `#2ADB5C`），`avatar.js` 仍是全部头像图形与选中描边的单一受控入口；沿用既有 `shape/color` 白名单与存储，已创建的 Bot 无需迁移。回归入口：[bot-avatars.test.js](../web/src/test/bot-avatars.test.js)、[avatar.test.jsx](../web/src/test/avatar.test.jsx)。
- App 的 `created`/`checkedBots` 回调推进 `listEpoch` 并 abort `listController`，合并按 ID 返回的 Bot，再更新选择/列表告警；`created` 使用创建响应中的 Session 直接进入聊天，保留初始化部分失败并提供当前 Bot 的恢复入口，迟到空查询不能抹去已返回会话。创建框以 revision 为 key，并由配置激活路径关闭旧身份草稿。
- 欢迎引导由 BFF 按真实事件 ID 在历史/SSE/缓存中排除，前端不按文字或 role 隐藏普通用户消息；初始化 pending/unknown 阻止发送，用户可显式重试已确认 pending 或只读核对 unknown；retryable:false 不等于禁止用户恢复明确拒绝，结果未知仍禁止重发。带明确失败及 pending 状态的当前初始化 POST 响应允许回退在途 unknown，普通迟到 GET 不降级状态；不自动重发欢迎或创建 Bot。无会话的新 Bot 通过云标记在整页刷新后仍显示初始化恢复入口。因引导 ID 尚不可见而停止的历史/SSE，在只读核对确认欢迎已接受后重建订阅，保留草稿与已有消息，收到 ready 后才重新放行发送。

### 默认环境与会话入口适配

**功能规则与验收：**[默认环境准备](./features/2026-11-29-default-environment.md)、[会话生命周期](./features/2026-11-29-session-lifecycle.md)、[启动恢复](./features/2026-11-29-startup-recovery.md)。

**前端实施要点：**App 将已连接环境准备 effect 与启动配置 effect 分开，环境错误存入 `environmentError`；Bot 选择使用 `sessionEpoch`/`sessionController`，`SessionStart` 接收 loading/starting/error/cache/stale/blocked 与 owner 回调。`sessionGuard` 在更新异步 state 前阻止重复开始；查询复用与环境选择交由 BFF，API 调用格式不在这里另列。

### Bot 内联重命名

功能规则见[Bot 创建与内联重命名](./features/2026-11-29-bot-creation.md)，请求与核对格式只见[接口契约](./api-contract.md)。[BotSidebar.jsx](../web/src/components/BotSidebar.jsx) 的右键菜单进入名称原位输入，不另开对话框；自动聚焦并选中原名，Enter/失焦保存、Esc 取消并把焦点还给该行，输入法组合确认不提交，输入框不嵌套在打开 Bot 的按钮中，编辑时禁止该行拖动。云端确认后更新侧栏和聊天标题，不重新选择 Bot、不清除草稿、不重建 Session/SSE。

[useBotRename.js](../web/src/useBotRename.js) 持有编辑草稿、目标级在途状态、revision 与 controller。失败与未知状态留在原行，明确失败后即使修改草稿，失焦也只保留草稿，需 Enter 显式重试；结果未知保留原显示名与目标草稿，只读核对确认后再更新名称。重命名与同 Bot 分组/归档在途状态互斥，但不影响其它 Bot 和正常聊天。配置变化取消旧请求并丢弃晚回调；确认结果使旧列表失效，避免迟到旧名字回滚。

回归入口：[bot-rename.test.jsx](../web/src/test/bot-rename.test.jsx)、[bot-rename-http.test.js](../web/src/test/bot-rename-http.test.js)，覆盖原位输入、键盘/失焦/IME、空名/同名、失败核对、聊天保持和配置隔离。Mock 只访问独立本地 fixture；Web 测试与内置浏览器预览不代表真实云、Electron 或 Android/iOS 原生验收。

### Bot 分组

功能边界见[Bot 分组](./features/2026-11-29-bot-groups.md)，格式见[接口契约](./api-contract.md)。[BotSidebar.jsx](../web/src/components/BotSidebar.jsx) 按已加载 Bot 归属汇总分组、维护展开状态、右键菜单与内部拖动；加号只创建 Bot。Bot 行不再显示三点按钮：右键点击某一行会在鼠标位置弹出该 Bot 的操作菜单（Portal 到 `body` 的视口浮层，[context-menu-position.js](../web/src/context-menu-position.js) 负责视口防溢出定位），右键不切换当前 Bot，左键点击、拖拽与折叠态行为不变；折叠窄轨与行内重命名输入框内不响应。移动端（Android/iOS）的列表项入口见[移动端文档](./mobile.md)。[MoveBotDialog.jsx](../web/src/components/MoveBotDialog.jsx) 提供已有组、未分组和创建并移入，分页未完成时可继续加载，不持久化空组。

[useBotGroups.js](../web/src/useBotGroups.js) 持有归属写入与只读核对的 controller、revision 和目标级在途状态。App 的 `updateBot` 失效旧列表请求，更新已确认条目与当前 Bot 展示对象，但不调用 `select`，保持 Session、草稿和 SSE。未知写入及代理 5xx 不自动重发，只读核对入口可在关闭弹窗后重开；仅采纳后端按原始字段和观察版本判定的 confirmed，不以展示 null 证明移除。异步弹窗开关校验 owner/generation，旧结果不抢占后开的其它 Bot 窗口；配置变化取消旧更新与核对。归档菜单项继续遵守当前 Bot 运行和未知结果守卫。

回归入口：[bot-groups.test.jsx](../web/src/test/bot-groups.test.jsx)、[bot-groups-http.test.js](../web/src/test/bot-groups-http.test.js)，包括无空组、拖动、名称边界、运行中移动、消息/草稿/流保持及旧配置响应隔离。Web 自动回归不代表 Electron 或 Android/iOS 原生分组验收。

### Bot 列表最近消息预览（U173）

**功能规则与验收：**[U173 切片交付记录](./features/2026-12-13-U173-bot-list-preview-web.md)（已合入，仅待 Windows/macOS 真实桌面窗口验收）；数据字段来自 [C020](./features/2026-12-12-C020-bot-last-message-preview-core.md) 契约 v13 列表级 `previews` 映射。

**前端实施要点：**

- [preview.js](../web/src/preview.js) 为表现层首句规则独立实现（与 `server/bot-preview.mjs` 逐字对齐，不 import 后端代码）；[BotSidebar.jsx](../web/src/components/BotSidebar.jsx) 兜底分支按「选中 Bot 内存态预览 → 列表 `previews`（`Object.hasOwn` 守卫）→ 云端对话」取值，状态文案分支优先级不变，零新增 CSS。
- [App.jsx](../web/src/App.jsx) 消费列表级 `previews` 映射：初始/刷新替换、loadMore 合并、配置切换清空；不为列表新增云端拉取。选中 Bot 预览在消息完成确认后更新，SSE delta 期间不逐字刷新。

回归入口：[preview.test.js](../web/src/test/preview.test.js)、[bot-preview-ui.test.jsx](../web/src/test/bot-preview-ui.test.jsx)，覆盖首句规则矩阵、渲染回退、状态优先级、确认更新、delta 不更新与切换清空。Web 验收不代表桌面真机验收。

### 群聊创建、多成员对话与成员管理（C161）

**功能规则与验收：**上游共享核心 [C022 群聊 Bot 创建、列表投影与成员管理](./features/2026-12-13-C022-group-chat-bot-core.md)（契约 v16）与 [C023 群聊多成员对话流与发言归属投影](./features/2026-12-13-C023-group-chat-stream-core.md)（契约 v17）；本片只消费 [接口契约](./api-contract.md) v17，不定义或修改契约字段。Windows 真实窗口验收已由 C162 交付（见 [C162 归档](./features/2026-12-15-C162-group-chat-windows.md)），macOS 核验切片已合入（#63/PR #82，真机验收未执行，见 [C163 切片交付记录](./features/2026-12-15-C163-group-chat-macos-slice.md)），移动原生归 C164/C165。

**前端实施要点：**

- [group-chat.js](../web/src/group-chat.js) 为表现层纯逻辑：`@` token 解析（仅开头或空白后触发、到空白/下一个 `@` 结束）、`@显示名 ` 插入、成员匹配、`mentionsForDraft`（只保留草稿中仍存在的已选成员，去重 ≤10）、成员集合比较与群名/候选校验。不复制共享核心的名录权威、归属解析或接力排序规则。
- [CreateGroupDialog.jsx](../web/src/components/CreateGroupDialog.jsx) 复用 `Dialog` 与 `CreateBotDialog` 的受控表单、`operationId` 在途防重与未知结果只读核对模式，提交 `POST /api/bots/group`；候选只取已加载未归档普通 Bot（排除群聊），分页未完成提供「加载更多」而不断言未加载 Bot 不存在。群聊创建只返回 `{bot}`，[App.jsx](../web/src/App.jsx) 的 `createdGroup` 不写 `initializations`，因此走既有 `SessionStart` 显式开始路径而非欢迎恢复分支。
- 群聊拼接头像（Issue #134）：群聊没有自选头像，由成员头像拼接呈现。[group-avatar.js](../web/src/group-avatar.js) 为表现层纯模块，与共享核心 [group-avatar.mjs](../server/group-avatar.mjs) 保持同一算法——`computeGroupAvatarLayout`（0–9 格归一化 0–100 坐标布局：0 格空态、1 格居中、2 格并排、3 格上一下二、4 格 2×2、5–9 格 3 列居中网格，坐标均在 `[8, 92]` 内）与 `resolveGroupAvatarTiles`（按名录顺序取前 9 个成员、按成员 ID 去重；仅白名单 `shape`/`color` 进入瓦片，列表摘要缺头像时回退已加载 Bot，仍缺失则为中性占位点，绝不伪造默认角色）。[GroupAvatar.jsx](../web/src/components/GroupAvatar.jsx) 导出 `GroupAvatar` 与按 Bot 类型分派的 `EntityAvatar`，每个瓦片经 `avatarMarkup` 取得独立 mask/gradient ID；新建群聊弹窗不再提供头像选择器且提交体不带 `avatar`，侧栏（展开/折叠）、顶部胶囊、属性面板头部与开始会话页的群聊头像均为拼接视图，历史云端旧头像不再渲染，单聊 Bot 及群内单个成员头像保持原单头像（[BotAvatar.jsx](../web/src/components/BotAvatar.jsx) 未改动）。[App.jsx](../web/src/App.jsx) 以受 `revision` 隔离的 `groupRosters` 缓存已读取的权威名录，成员写成功后清除对应缓存并刷新。
- [BotSidebar.jsx](../web/src/components/BotSidebar.jsx) 顶部保留「新建群聊」「新建 Bot」两个独立按钮，浏览器服务器版在底栏设置按钮旁提供独立的「MCP 市场」入口（桌面壳不渲染该按钮）；群聊行以 `data-kind="group"` 与「群聊」徽记区分，与侧栏 Bot 分组正交，拖动/重命名/归档规则不变；群聊菜单新增「群成员…」。
- [MessageList.jsx](../web/src/components/MessageList.jsx) 仅在 `message.speaker` 非 null 时于 assistant 气泡上方渲染发言者头栏（`BotAvatar` + 纯文本昵称 + 归档徽记）；`speaker:null`（user 与单聊 assistant）排版逐字不变。归属只来自权威投影，绝不从正文 `@` 字串推断。
- [Composer.jsx](../web/src/components/Composer.jsx) 在群聊名录可用时提供 `@` 成员 listbox：上下移动、Enter/Tab 插入、Esc 关闭、点击插入，IME 组合期间不触发；[chat-state.js](../web/src/chat-state.js) 新增 `mentions` 草稿维度（随草稿清空），临时气泡显式 `speaker:null`。[useChatSession.js](../web/src/useChatSession.js) 发送时按草稿过滤已选成员并以 multipart `mentions` 字段提交，单聊恒不带。
- [useGroupMembers.js](../web/src/useGroupMembers.js) 镜像 `useBotGroups` 的 revision/controller/代次隔离：打开时读取 `GET /api/bots/:botId/members` 权威名录，更新走声明式全量集合，`BOT_UPDATE_CONFLICT` 零自动重试，结果未知只走 `members/check`。[GroupMembersDialog.jsx](../web/src/components/GroupMembersDialog.jsx) 展示归档徽记；归档成员保留历史但不计入可提交集合，且「脏」判定需用户显式勾选，避免打开弹窗即被当作待移出。成员变更只对之后新建会话生效的快照语义在弹窗明示。
- [App.jsx](../web/src/App.jsx) 选中群聊时按 epoch/controller/revision 读取权威名录供 `@` 补全（成员写成功后刷新），名录不可用时不弹层但仍可发送自动择员；成员 pending 纳入 `metadataBlockedIdsRef` 与重命名互斥集合。`GROUP_NO_MEMBER_REPLY` 按每轮脱敏提示处理（[chat-state.js](../web/src/chat-state.js) 保持连接、[useChatSession.js](../web/src/useChatSession.js) 不抛出停流），不进入 error 停流态。
- [desktop-transport.js](../web/src/desktop-transport.js) 受限桥新增固定路由：`POST /api/bots/group`→`createGroupBot`（先于 botId 段判定）、`GET/POST members`→`getGroupMembers`/`updateGroupMembers`、`members/check`→`checkGroupMembers`，FormData `mentions` 解析为 botId 数组进入 `sendMessage`；损坏/非法 mentions 明确拒绝，失败不回退 HTTP。[sse.js](../web/src/sse.js) 对 `message.complete.speaker` 做严格形状校验（null 或 `{botId,name,avatar,archived}`，avatar 走形状/颜色白名单），缺省按 null 兼容读取。
- 顶部 Bot 属性入口的桌面承载（Issue #127）：[desktop-transport.js](../web/src/desktop-transport.js) 在 `bots/:botId` 分支追加 7 条固定 IPC 路由——`GET/POST model`→`getBotModel`/`updateBotModel`、`POST model/check`→`checkBotModel`（三者不接受查询参数）、`GET routines[?page]`→`listRoutines`、`POST routines/:routineId/pause|resume|check`→`pauseRoutine`/`resumeRoutine`/`checkRoutine`（请求体不得携带 `botId`/`routineId`，身份只来自路径）；桥接缺方法或路径不匹配时失败关闭，不回退 HTTP。[App.jsx](../web/src/App.jsx) 以桥接能力检测取代对桌面端的整体屏蔽：浏览器始终显示顶部 Bot 胶囊，桌面壳仅在 `listModels`、`getBotModel`、`updateBotModel`、`checkBotModel`、`listRoutines`、`pauseRoutine`、`resumeRoutine`、`checkRoutine` 八个方法齐备时显示，[BotPropertiesPanel.jsx](../web/src/components/BotPropertiesPanel.jsx) 与 [useBotProperties.js](../web/src/useBotProperties.js) 原样复用。
- [styles.css](../web/src/styles.css) 追加发言者头栏、群聊徽记、`@` 弹层与成员清单规则，不改冻结源；群名/昵称/发言文本只按纯文本或受控基础 Markdown 渲染。
- Mock：[fixtures.js](../web/src/mocks/fixtures.js) 在 `group-chat`/`group-no-reply`/`group-member-conflict`/`group-member-unknown`/`group-slow-reply` 场景追加 Coordinator + 2 活跃成员 + 1 归档成员 + 1 群外普通 Bot 与多发言者历史；[handlers.js](../web/src/mocks/handlers.js) 模拟创建/名录/声明式增删/noWrite/OCC 冲突/未知核对/mentions 快照校验/成员接力与零发言兜底。`normal` 场景身份与列表分页不变，单聊夹具仅按批准的 v16/v17 加法补 `kind:'chat'` 与 `speaker:null`。

回归入口：[group-avatar.test.js](../web/src/test/group-avatar.test.js)、[group-avatar-ui.test.jsx](../web/src/test/group-avatar-ui.test.jsx)（拼接头像几何、瓦片解析与各落点）；[group-chat.test.js](../web/src/test/group-chat.test.js)（纯逻辑）、[group-transport.test.js](../web/src/test/group-transport.test.js)（受限桥与 speaker 校验）、[group-chat-http.test.js](../web/src/test/group-chat-http.test.js)（MSW 契约级）、[group-chat-ui.test.jsx](../web/src/test/group-chat-ui.test.jsx)（真实组件端到端）。合成上游通过只证明 Web UI 与传输适配正确，不代表真实云 Multiagent 验收；Windows/macOS 真实窗口与 Android/iOS 真机验收不以本片浏览器证据替代。

## 6. 删除确认与目标视图清理（A4）

**功能规则与验收：**[Bot 归档](./features/2026-11-29-bot-archive.md)、[Bot 列表与切换](./features/2026-11-29-bot-list.md)、[打断当前轮](./features/2026-11-29-cancel-turn.md)、[异常隔离](./features/2026-11-29-error-isolation.md)。

**前端实施要点：**

- [DeleteBotDialog.jsx](../web/src/components/DeleteBotDialog.jsx) 接收目标 Bot、busy/error 与 confirm/check/close 回调；App 在执行前捕获目标 ID/revision，`deleteGuard` 同步防重复。modal 打开时主界面 inert，目标阻止状态传入 `ChatView`/`SessionStart`。
- App 的 `deleteBot`/`checkDeletion` 共用目标结果处理：校验契约结果后失效旧列表 epoch/controller；仅目标是当前选择时调用 `select(null)`，由聊天卸载清理其请求、流与重连。未知结果使用 `blockedIds`/ref 保持目标级门禁，不重置其它聊天。
- 配置激活清 `deleting`/旧身份阻止集合；归档确认、精确核对、迟到列表及当前/非当前/最后 Bot 的回归入口见 [delete-bot.test.jsx](../web/src/test/delete-bot.test.jsx)。归档抑制与缓存告警是否完整覆盖仍须按功能文档检查，源码定位不等于验收通过。

### MCP 市场（Issue #149）

**功能规则与验收：**见 [Web 自建 MCP 市场](./features/2026-12-30-issue149-web-mcp-marketplace.md)（契约 v23）；市场仅在浏览器服务器版提供，桌面壳没有对应桥接，也不回退到 HTTP。

- [useMcpMarketplace.js](../web/src/useMcpMarketplace.js) 是市场页与 Bot 属性面板共用的状态源：按 `config.revision` 隔离，切换 PAT 或断开时中止在途请求并清空状态；重新打开市场只重新读取，不清除「待启用的 Bot」。
- [BotSidebar.jsx](../web/src/components/BotSidebar.jsx) 保留原「新建 Bot」「新建群聊」两个独立按钮不折叠；仅在传入市场回调时（浏览器服务器版）于底栏设置按钮旁渲染独立的「MCP 市场」图标按钮（展开态与折叠窄轨均可用）；[SettingsMenu.jsx](../web/src/components/SettingsMenu.jsx) 不增加入口。
- [McpMarketplaceDialog.jsx](../web/src/components/McpMarketplaceDialog.jsx) 固定尺寸弹窗（`720×560`、双列卡片网格），包含三个视图：首页（仅一张简洁 GitHub 卡片，展示名称、一句话说明、连接状态与「连接 GitHub」/「管理」按钮）、连接与管理（直接填入 GitHub PAT 即可自动创建/复用专用 QCA Vault 写入 `static_bearer` 凭据并完成连接检查、显示 GitHub 身份，支持原地「更换 PAT」与「重新检查连接」，无需跳转 OAuth 网页或手动建 Vault；接入 GitHub 官方完整读写端点 `https://api.githubcopilot.com/mcp/`，具体权限由 PAT 决定；支持逐 Bot 开关、会话生效态与停用待确认入口）、断开确认（受影响对象、Bot 停用 / 解除连接 / 在 GitHub 撤销令牌三层说明、可选的同步更新，以及未确认时的重试）。
- [BotPropertiesPanel.jsx](../web/src/components/BotPropertiesPanel.jsx) 在「定时任务」之后为单聊 Bot 提供唯一的 GitHub 开关；未连接时点击开关打开市场并直接进入连接视图，检查通过后仅为发起操作的 Bot 开启。
- [chat-state.js](../web/src/chat-state.js) 以 `mcpActivities` 按 `callId` 幂等合并历史页、实时帧与重放帧；[sse.js](../web/src/sse.js) 对两种 MCP 帧做字段与状态白名单校验并保留事件 ID 推进游标；[MessageList.jsx](../web/src/components/MessageList.jsx) 在所属消息轮次内显示状态条，令牌失效时可直达市场。
- Mock：[handlers.js](../web/src/mocks/handlers.js) 提供 `/api/mcp/services*` 与 `/api/bots/:botId/mcp/*` 处理器，场景 `mcp-unavailable-vault`、`mcp-auth-failed`、`mcp-check-timeout`、`mcp-update-unknown`、`mcp-disable-pending`、`mcp-repo-forbidden`、`mcp-service-unavailable`。

回归入口：[mcp-marketplace.test.jsx](../web/src/test/mcp-marketplace.test.jsx)、[mcp-chat-activity.test.jsx](../web/src/test/mcp-chat-activity.test.jsx)。

## 7. 历史、聊天流与控制状态（A5–A6）

### 历史和 SSE 适配（A5）

**功能规则与验收：**[消息历史与分页](./features/2026-11-29-message-history.md)、[SSE 聊天与重连](./features/2026-11-29-sse-chat.md)。游标、分页及帧字段只见 [接口契约](./api-contract.md)。

**前端实施要点：**

- [sse.js](../web/src/sse.js) 用 fetch/流式 TextDecoder/AbortSignal 解码，处理 UTF-8/事件跨 chunk、多行 data、注释/心跳、CRLF、同 chunk 多帧、取消与损坏 JSON；结构校验后才传给状态层。订阅错误分别处理 HTTP 建连、流内错误及 EOF，不假定写头后仍有 JSON HTTP 错误。
- [chat-state.js](../web/src/chat-state.js) 将历史载入、stream event、草稿、发送、取消与连接变化分为 reducer action，维护消息 ID 合并、临时片段与完成消息、分页状态及恢复锚点；各类 ID 的推进条件取用契约和功能文档，不在组件中另推顺序。
- [useChatSession.js](../web/src/useChatSession.js) 组织首页/旧页加载、订阅与实时状态核对；[MessageList.jsx](../web/src/components/MessageList.jsx) 承接气泡 DOM、换行/折行、streaming 外形与底部跟随：`user` 消息仍是纯文本节点，`assistant` 消息自 U121 起经 [MarkdownView.jsx](../web/src/components/MarkdownView.jsx) 把 [markdown.js](../web/src/markdown.js) 解析出的 AST 渲染为白名单 React 元素（文本作为 children 自动转义，超预算或解析异常降级回纯文本），消息渲染不使用 `dangerouslySetInnerHTML`。受控头像 SVG 的实现不属于消息渲染路径。
- 合并时间线（2026-12-08 C019，Issue #29）：进入时先取所连接 Session 云首页（游标/状态），再取 `GET /api/bots/:botId/messages` 合并快照，`timeline.loaded` 按共享 ID 归并跨 Session 消息且不改写 live 游标与 cache；`timelineReady` 后"加载更早"与 resync 走 Bot 级合并入口，SSE/发送/打断仍锚定所连接 Session。桌面承载经 `desktop-transport.js` 将同一路径映射到 `getTimeline` IPC。

### 跨 Bot 单向投递呈现（Issue #148）

**功能规则与验收：**[C002 / Issue #148 归档](./features/2026-12-30-bot-cross-session-relay.md)。帧与字段只见[接口契约](./api-contract.md) v22。

**前端实施要点：**

- [sse.js](../web/src/sse.js) 校验 `message.complete` 的可空 `message.sender` 与 `bot_message.result` 帧（三种状态、可空的目标与消息 ID、脱敏错误），通过后按完整事件 ID 推进游标；畸形帧按既有规则拒绝。
- [chat-state.js](../web/src/chat-state.js) 以 `relayResults` 保存本次打开期间收到的投递结果，按事件 ID 去重，并锚定到当时的用户指令消息；[useChatSession.js](../web/src/useChatSession.js) 在收到结果时通知界面所有者，并提供 `checkRelay`：对结果待确认的投递调用只读核对接口，确认后原地改为已发送，绝不重新发送。
- [MessageList.jsx](../web/src/components/MessageList.jsx) 在发送方对话的指令消息与 Bot 确认回复之间渲染紧凑状态条（成功含「查看对话」，失败显示原因，待确认含「核对结果」）；接收方对话里来自另一 Bot 的消息渲染为带「来自 <名字>」标头的独立气泡，仍按纯文本显示，发送方已归档时显示徽标。人类消息的行结构与排版不变。
- [App.jsx](../web/src/App.jsx) 维护目标 Bot 的未读标记（本地内存，打开该 Bot 后清除，切换配置时清空），并实现「查看对话」：目标不在已加载列表中时按 ID 只读读取后再打开，已归档时给出提示。桌面承载下不提供「核对结果」。
- 模拟服务的 `bot-relay`、`bot-relay-busy`、`bot-relay-unknown` 场景复现成功、目标忙碌与结果待确认三条路径。

### 发送、打断、重连与切换适配（A6）

**功能规则与验收：**[SSE 聊天](./features/2026-11-29-sse-chat.md)、[打断当前轮](./features/2026-11-29-cancel-turn.md)、[Bot 切换](./features/2026-11-29-bot-list.md)、[异常隔离](./features/2026-11-29-error-isolation.md)。

**前端实施要点：**

- hook 为每个 Session/revision/generation 建立 context/controller，`active(context)` 检查当前对象及 abort 状态；effect 清理同时终止请求、订阅及可取消退避 timer，覆盖卸载和 StrictMode 重建。依赖是 Session ID/revision，而不是整个配置对象。
- `commit` 在 dispatch 前同步推进 `stateRef`，发送/取消读取 ref 守卫，不能只靠异步 state 禁用按钮；[Composer.jsx](../web/src/components/Composer.jsx) 将按钮和键盘接入同一 owner 动作，IME/多行适配定位其回归测试。
- `send.accepted` 合并返回的用户消息与已到 SSE；reducer 的完成状态须承受 final 先到、202 后到，不重新置 busy。`statusEpoch` 排除旧历史/状态核对释放新轮的竞态，`cancelHttp` 与 `confirmCancellation` 分开接收阶段和实时核对。
- 缓存告警由 context 的 `actionError` 与 reducer 持有；读取/核对错误不得覆盖本轮告警，新动作清理旧轮持有值，避免重连丢警告或新轮复活旧告警。同 revision 配置核对不 remount 这段生命周期。
- 定点入口：[chat-state.test.js](../web/src/test/chat-state.test.js)、[useChatSession.test.jsx](../web/src/test/useChatSession.test.jsx)、[cancel-chat.test.jsx](../web/src/test/cancel-chat.test.jsx)，覆盖 EOF/重连、同步 guard、晚到接受响应、旧 idle 和告警持有；具体验收预期见功能文档。

## 8. 视觉来源、生成产物与回归（V1–V2）

**功能规则与平台验收：**[头像](./features/2026-11-29-avatar.md)；全局参考资产/许可与生成产物约束见 [AGENTS.md](../AGENTS.md#开发规范)。下列仅描述现有移植和夹具实现，不另立跨端产品验收规则。桌面壳与移动端的平台适配见[桌面端](./desktop.md)、[移动端](./mobile.md)。

### 冻结来源与移植定位（V1）

- 冻结 DS-Bot 提交为 `d104d9ca18d69a35460f14e15dff4d553181433a`，Web 与移动共用同一冻结版本。来源/输出哈希与提取记录见 [Web source.json](../web/visual/source.json)、[移动 source.json](../mobile/visual/source.json)；Reference 的固定 Git 对象、摘录、DOM adapters 与生成输出见 [reference/source.json](../web/visual/reference/source.json)，不使用参考工作区内容生成基线。
- 视觉来源与冻结版本以 [Web notices](../web/THIRD_PARTY_NOTICES.txt)、[Web source.json](../web/visual/source.json)、[移动 notices](../mobile/THIRD_PARTY_NOTICES.txt)、[移动 source.json](../mobile/visual/source.json) 为准。分发许可见 [Web licenses](../web/licenses/)、[移动 licenses](../mobile/licenses/)，包含 Apache-2.0、版权/适用 NOTICE、第三方许可及改动说明。
- Web 移植文件为 [characters.js](../web/src/dsbot-ui/characters.js)、[inks.js](../web/src/dsbot-ui/inks.js)、[icons.jsx](../web/src/dsbot-ui/icons.jsx)、[tokens.js](../web/src/dsbot-ui/tokens.js)、[base.css](../web/src/dsbot-ui/base.css)、[chat.css](../web/src/dsbot-ui/chat.css)、[frame.css](../web/src/dsbot-ui/frame.css)，组合入口为 [styles.css](../web/src/styles.css)。保留 `--bt-*` 派生值、图标路径、头像图层/眼睛遮罩、DOM 尺寸/间距/边框和状态样式；来源浅色值包括背景 #fcfcfc、侧栏 #f7f7f7、助手气泡 #eeeeee。
- `BotAvatar` 用 `useId` 派生每实例 clipPath/gradient ID；Issue #138 起图层与品牌双眼由 `bot-avatars.js` 生成，`characters.js` 的原头像图层/眼睛遮罩仅作为冻结参考保留、不再被页面渲染；这是受控本地数据路径。原头像函数/静态数据与消息/输入框 source-DOM adapter 的复用程度分别记录，不称为完整业务组件。

### 生成产物与视觉回归

[prepare-reference.mjs](../web/scripts/prepare-reference.mjs) 生成 [reference](../web/visual/reference/) 中标为 generated 的文件。修改生成器后，从仓库根目录重生成并验证来源；视觉回归也从根目录执行：

```sh
npm --prefix web run prepare:reference
npm --prefix web run test:reference
npm --prefix web run test:visual
```

生成文件不手工修改；视觉基线来自独立、固定来源的合成场景，不通过更新目标截图掩盖还原差异。桌面生成产物与对应生成器见[桌面端](./desktop.md)。

### 固定 Source/Target 夹具与截图实现（V2）

- Source/Target 独立合成场景，仅共享非视觉 host 定位规则；Source 的消息是 pure-paragraph adapter，输入框分 full-controls/commonOnly，后者移除 plus/tools 与 mic/voice 槽，不包含原业务 transport，也不能据此宣称 Stop 或完整应用一致。
- [reference/source.json](../web/visual/reference/source.json) 记录 Source 自身选择的 480px picker/960px chat host、源卡片 max-width 400px 及捕获 DOM/selector；Source 生成不读取 Target 尺寸、样式或截图回填。场景覆盖的组件/状态与已取得证据分别见 [visual.test.jsx](../web/src/test/visual.test.jsx)、[components.spec.js](../web/visual/components.spec.js) 和第 10 节，不外推整页或原生。
- [playwright.config.js](../web/playwright.config.js) 固定 1280×800、DPR1、zh-CN/light、reduced motion、动画禁用与隐藏 caret，`maxDiffPixels:0`、`updateSnapshots:'none'`、Chromium sandbox 保持启用；`components.spec.js` 缺固定 Source 基线即失败，不从 Target 首次渲染生成基线。来源/环境记录及源图、目标图、差异图的历史位置见第 10 节。
- 控件夹具捕获记录固定同平台的 OS/运行时、逻辑视口/缩放、字体及合成状态，并冻结时间等动态项；字体抗锯齿/阴影、产品文案/移除入口、窗口装饰逐项归因，不通过缩放图片、放宽全局阈值、大面积遮罩或整页差异掩盖控件偏移。这是固定夹具的捕获边界，不用它要求不同系统每个物理像素相同或替代原生安装验收。

## 9. 专项脚本、回归与代理定位（A7）

### 命令来源与前端专项脚本

常规安装、test/build/start、mock 预览和运行依赖见 [AGENTS.md：命令与运行边界](../AGENTS.md#命令与运行边界)；reference/visual 命令见 [生成产物与视觉回归](#生成产物与视觉回归)，全局测试纪律见 [验证与定位问题](../AGENTS.md#开发规范)，前端定点命令见下方回归入口。

[web/package.json](../web/package.json) 的前端专项边界脚本如下（仓库根目录执行）：

```sh
npm --prefix web run test:dev
```

它执行 [mock-boundary.test.mjs](../web/scripts/mock-boundary.test.mjs)，检查 mock 开发边界与生产隔离，不替代功能或视觉验收。

### 回归入口与证据定位

仓库根目录执行 API 适配定点回归：

```sh
npm --prefix web test -- --run src/test/api.test.js
```

实际 Browser 调试以脱敏错误码、请求 revision、Bot/Session ID、消息 ID/顺序及控制台/网络结果关联界面状态；不输出凭据或请求正文。自动测试与历史操作证据的具体入口如下。

- API 的 204、abort/body 解码、revision 与缓存告警适配：[api.test.js](../web/src/test/api.test.js)。
- 配置/创建：[App.test.jsx](../web/src/test/App.test.jsx)、[bot-prompt.test.js](../web/src/test/bot-prompt.test.js)、[avatar.test.jsx](../web/src/test/avatar.test.jsx)；删除：[delete-bot.test.jsx](../web/src/test/delete-bot.test.jsx)。
- 顶部 Bot 属性入口：[bot-properties.test.jsx](../web/src/test/bot-properties.test.jsx)（浏览器端胶囊与属性面板）、[desktop-transport.test.js](../web/src/test/desktop-transport.test.js)（7 条属性路由与拒绝矩阵）、[desktop-properties.test.jsx](../web/src/test/desktop-properties.test.jsx)（真实 App + 真实 `preload.cjs` + 真实受限 IPC + 真实共享运行时 + 模拟 QCA：桌面端胶囊展开面板、切换模型与 Session 热同步、定时任务启停与未知结果只读核对、Esc 关闭并归还焦点、桥接能力不全时隐藏胶囊，全程零 HTTP）。
- 流与状态：[sse.test.js](../web/src/test/sse.test.js)、[chat-state.test.js](../web/src/test/chat-state.test.js)、[useChatSession.test.jsx](../web/src/test/useChatSession.test.jsx)、[cancel-chat.test.jsx](../web/src/test/cancel-chat.test.jsx)。
- 跨 Bot 单向投递（Issue #148）：[bot-relay.test.jsx](../web/src/test/bot-relay.test.jsx)（契约 v22 帧校验、投递结果的会话状态、发送方状态条、接收方来源标头与归档徽标，以及真实组件配合模拟服务的成功、忙碌与待确认闭环）；桌面受限桥的帧透传见[桌面端](./desktop.md)。
- mock/生产隔离：[mock-boundary.test.mjs](../web/scripts/mock-boundary.test.mjs)；来源独立性与生成守卫：[reference.test.mjs](../web/scripts/reference.test.mjs)；视觉：[visual.test.jsx](../web/src/test/visual.test.jsx)、[components.spec.js](../web/visual/components.spec.js)、[playwright.config.js](../web/playwright.config.js)。
- 桌面运行层与移动业务/界面回归分别见[桌面端](./desktop.md)、[移动端](./mobile.md)。
- golden 路径及异常/IME/多行、删除未知结果、缓存告警和切 PAT 迟到响应分布在上述 App、创建/删除、hook/取消测试及视觉场景中。实际 Browser 核查定位控制台、请求路径/响应类型、消息 ID/顺序、草稿与状态；现有操作证据和未覆盖路径见第 10 节，预览操作纪律见 AGENTS。

### 本机代理与 Docker 实现

**功能规则与部署验收：**[本地运行与 Docker](./features/2026-11-29-local-docker.md)；运行命令、授权与用户数据保护取用 [AGENTS.md](../AGENTS.md)，不在这里复制完成清单。

**前端实施定位：**[vite.config.js](../web/vite.config.js) 承接开发代理；[Dockerfile](../web/Dockerfile)、[nginx.conf](../web/nginx.conf) 与 [compose.yaml](../compose.yaml) 承接生产静态资源/代理。nginx 的路径/Host 处理、SSE 缓冲/缓存/gzip/读超时及 API 与 SPA fallback 分离在配置文件定位；DNS 延迟解析用于后端未启动时仍提供静态 UI。构建/运行是否已验证仅见日期证据，不据文件存在作结论。

## 10. 已有证据与未完成项（历史日期：2026-11-28）

以下是当日实施记录的整理，**不是本文件编写时重新执行或确认通过**。源码、依赖及契约后续变化需重新验证，旧日期自动化结果不能充当凭据恢复生命周期或产品完整验收的当前证据。

| 范围 | 当日证据与可追溯入口 | 仍需完成/不可外推的边界 |
|---|---|---|
| A1–A6 Web 与生产构建 | 当日显式 Node 24.22.3 的 Web/后端合成验证、Web build 与真实 Vite mock 边界检查有通过记录。写缓存告警持有、EOF/瞬断/核对失败守卫、同 revision 配置重读保草稿/SSE/延迟列表等修复先失败后通过；见 [recovery-lifecycle-verification.json](../web/visual/artifacts/recovery-lifecycle-verification.json) 和相关测试 | 不代表真实云或全部验收；其它异常、IME 与所有平台安装运行未齐 |
| Browser mock 操作 | 当日实际操作配置、兔子/橙色创建、手动开始 Session、两轮/多行聊天、slow-reply 打断后同 Session 继续、跨 Bot 切换及分页恢复，消息 ID/顺序核对；取消删除零 DELETE，当前/非当前/最后 Bot 精确归档且未追加 cancel；截图保留在 [artifacts](../web/visual/artifacts/) | Shift+Enter 未发送有观察，但 Browser SDK 未插入换行，不能认定该物理换行路径已通过；完全无字符打断仅自动回归覆盖，实际操作中 HTTP 生效前已有 delta，不能当作空气泡实测 |
| V1 来源与适配边界 | 冻结 Git 对象的来源证明、来源/输出哈希、许可证以及独立 Source/Target 依赖/DOM/local-state/build/生产隔离守卫已有记录；见 [Web 来源](../web/visual/source.json)、[reference/source.json](../web/visual/reference/source.json)、[reference.test.mjs](../web/scripts/reference.test.mjs) | Source 是组件 fixture；消息限纯段落、输入框限 commonOnly，非完整 DS-Bot/DSH 应用，不能外推所有文案/状态与整页零差异 |
| A7/V2 所选组件视觉 | Windows Chromium 150、856×793、DPR2、相同绝对位置下，头像网格、12 色板、单段助手气泡、idle commonOnly 输入框有逐 RGBA 零差异/PNG SHA 相同记录；见 [aligned-capture.json](../web/visual/artifacts/aligned-capture.json)、[shared-controls-capture.json](../web/visual/artifacts/shared-controls-capture.json) 及其不可变 Source 清单。创建窗/输入框修正前差异图仍保留 | 仅上述组件/状态与捕获环境成立，不代表整页、全部状态或原生平台。正式配置为 1280×800/DPR1，不能将这批图冒充其基线 |
| 正式视觉回归环境 | [formal-browser-verification.json](../web/visual/artifacts/formal-browser-verification.json) 记录正式 Chromium 159/rev1255 下载至忽略的项目缓存；[playwright.config.js](../web/playwright.config.js) 保持 sandbox、零差异与 updateSnapshots:none | 沙箱启动仍以 0x80000003 退出，未生成正式基线；仅列出测试不算执行通过。未关沙箱、修改完整性或安装系统依赖以绕过限制 |
| A7 本机无凭据联调 | 隔离临时缓存的自有后端 4000 与非 mock Vite 5174，实际 Browser 密码框为空、无 mock 面板/ServiceWorker 控制；health/config 为 JSON 200，bots/SSE 为 401 PAT_REQUIRED，未发 PAT/云请求。见 [local-proxy-verification.json](../web/visual/artifacts/local-proxy-verification.json)、[local-backend-config.png](../web/visual/artifacts/local-backend-config.png)；自有服务已结束并释放端口 | 当时 5173 为自有 mock 占用，5174 来源写请求被既有 Origin 白名单拒绝；不代表 5174 认证写路径、真实云或原生联调通过，未更改白名单 |
| Docker、真实云与发布 | 文件和本地合成证据存在 | 当日无 Docker 命令/可用引擎，镜像与 Compose 未验证；真实云未授权/未测；安装包生成不等于签名、安装、GUI 或发布通过 |

桌面产物与 GUI、移动客户端的历史证据分别见[桌面端](./desktop.md)、[移动端](./mobile.md)。

### 待补证据的定位

- Browser 异常/IME、正式截图基线仍按上表缺口补证，实施权限取用 [AGENTS.md](../AGENTS.md)。
- 桌面 GUI/安装与原生平台缺口见[桌面端](./desktop.md)、[移动端](./mobile.md)。
- 恢复/凭据/缓存的重新验收取用 [启动恢复](./features/2026-11-29-startup-recovery.md)、[PAT 配置](./features/2026-11-29-pat-configuration.md)、[主动断开](./features/2026-11-29-disconnect.md)、[缓存同步](./features/2026-11-29-cache-sync.md) 与 [接口契约](./api-contract.md)；2026-11-28 的记录不自动升级为新契约通过。
