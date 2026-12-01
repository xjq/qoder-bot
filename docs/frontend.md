# 界面、桌面与移动开发

## 1. 职责与权威来源

- 产品总览、全局安全/授权约束、命令与功能索引见 [AGENTS.md](../AGENTS.md)。具体功能目标、行为及验收以各章链接的日期功能文档为唯一来源；本文件仅保留前端实施要点、源码/回归定位及日期证据。
- 请求、响应、字段表、错误码与事件格式只见 [HTTP/SSE 契约](./api-contract.md)。后端实现定位见 [后端开发](./backend.md)，不作为功能规则的替代来源。
- 模块清单：[web/package.json](../web/package.json) 使用 React/Vite、局部 hooks/reducer、API/SSE 适配、MSW 与 Playwright；[desktop/package.json](../desktop/package.json) 是 Electron 壳；[mobile/package.json](../mobile/package.json) 标明 Expo/React Native 受控视觉组件。各端具体实现见第 8 节。
- 凭据与浏览器存储边界分别见 [凭据持久化](./plans/2026-11-29-credential-storage.md)、[消息历史](./plans/2026-11-29-message-history.md)；参考资产使用约束见 [AGENTS.md](../AGENTS.md#rules)。
- 2026-12-01 Windows 功能分支已接入[独立客户端架构](./plans/2026-11-30-multi-platform-architecture.md)：Web/服务器版保留 BFF，桌面源码改为 IPC 与受信任业务层；macOS 尚未构建或运行，Android/iOS 仍只有表现层。Windows GUI/安装与真实云验收未通过或未执行，不将源码、测试和目录包当作平台完成。

下文 A1–A7、V1–V3 仅用于定位实施与历史证据，**不是完成状态**。第 10 节保留 2026-11-28 的记录与未完成项。

## 2. 模块与交互入口

| 职责 | 源码入口 | 维护边界 |
|---|---|---|
| 启动与配置门禁、列表/会话选择 | [App.jsx](../web/src/App.jsx)、[main.jsx](../web/src/main.jsx) | 配置、列表与会话各自持有代次和 controller；挂载/卸载由 StrictMode 生命周期驱动 |
| HTTP/IPC 与流适配 | [api.js](../web/src/api.js)、[sse.js](../web/src/sse.js)、[desktop-transport.js](../web/src/desktop-transport.js) | 浏览器使用 BFF；存在受限桌面桥时只调用固定方法与订阅，失败不回退 HTTP；不在组件层解析上游格式 |
| 聊天生命周期 | [chat-state.js](../web/src/chat-state.js)、[useChatSession.js](../web/src/useChatSession.js) | reducer 管理消息与控制状态；hook 管理请求、订阅、重连和核对 |
| 配置 | [ConfigDialog.jsx](../web/src/components/ConfigDialog.jsx) | 受控输入及等待/错误呈现，配置操作交给 App 回调 |
| Bot 管理 | [BotSidebar.jsx](../web/src/components/BotSidebar.jsx)、[CreateBotDialog.jsx](../web/src/components/CreateBotDialog.jsx)、[DeleteBotDialog.jsx](../web/src/components/DeleteBotDialog.jsx) | 侧栏选择与分页、创建草稿、目标确认框；不自行切换其它会话 |
| 会话与聊天 | [SessionStart.jsx](../web/src/components/SessionStart.jsx)、[MessageList.jsx](../web/src/components/MessageList.jsx)、[Composer.jsx](../web/src/components/Composer.jsx) | 会话入口、消息排版/滚动、键盘与按钮事件适配 |
| 头像与提示词适配 | [avatar.js](../web/src/avatar.js)、[BotAvatar.jsx](../web/src/components/BotAvatar.jsx)、[AvatarPicker.jsx](../web/src/components/AvatarPicker.jsx)、[bot-prompt.js](../web/src/bot-prompt.js) | 归一化/受控 SVG、选择器与创建正文生成入口 |
| 视觉数据与页面组合 | [dsbot-ui](../web/src/dsbot-ui/)、[styles.css](../web/src/styles.css) | 冻结源的视觉值、DOM 与状态样式，业务状态由本项目控制 |
| 独立模拟运行 | [fixtures.js](../web/src/mocks/fixtures.js)、[handlers.js](../web/src/mocks/handlers.js)、[scenarios.js](../web/src/mocks/scenarios.js)、[browser.js](../web/src/mocks/browser.js) | 合成身份/场景、内存 Map 与 MSW worker 生命周期 |

## 3. API、mock 与故障显示（A1）

**功能规则与验收：**[异常提示与配置隔离](./plans/2026-11-29-error-isolation.md)、[缓存与云端同步](./plans/2026-11-29-cache-sync.md)；HTTP/SSE 格式只见 [接口契约](./api-contract.md)。

**前端实施要点：**

- `apiRequest` 在 [api.js](../web/src/api.js) 统一 JSON 序列化、响应类型检查及安全错误解码；fetch 和 body 解码阶段均保留 AbortError，非 JSON/损坏 JSON 不把原始正文交给组件。业务调用捕获 revision，适配器校验响应 revision。
- 缓存告警响应头提取为客户端 `cacheWarning:'CACHE_ERROR'`，由调用方呈现。204 分支跳过 body 解码并返回 `undefined`，配置回调另行核对；错误文案映射集中在适配器，不散落解析服务正文。
- [main.jsx](../web/src/main.jsx) 仅在 `DEV && MODE === 'mock'` 动态 import `startMocks`，`await` worker 启动后才渲染 App/MockPanel。生产构建隔离 worker、场景面板、截图入口及合成 PAT/测试模板/截图。
- [vite.config.js](../web/vite.config.js) 的 mock 模式不配置真实代理，[browser.js](../web/src/mocks/browser.js) 对未拦截 `/api` 失败关闭；边界检查定位 [mock-boundary.test.mjs](../web/scripts/mock-boundary.test.mjs)。
- [fixtures.js](../web/src/mocks/fixtures.js) 提供名字/头像/会话/历史不同的合成 A/B；[handlers.js](../web/src/mocks/handlers.js) 用内存 Map 模拟恢复、替换/断开与缓存；[scenarios.js](../web/src/mocks/scenarios.js) 提供可切换故障和延迟场景，不实现真实凭据或 SQLite 持久化。
- 场景职责包括空列表、无环境、候选/业务 401、403/404、429、首次同步失败、stale、缓存写失败、配置变更/迟到响应、断流、归档、完整消息/delta/分页及默认模型/上下文不可用；具体预期从对应功能文档取用。

## 4. 配置、同步门禁与断开（A2）

**功能规则与验收：**[PAT 配置与更新](./plans/2026-11-29-pat-configuration.md)、[启动自动恢复](./plans/2026-11-29-startup-recovery.md)、[主动断开](./plans/2026-11-29-disconnect.md)、[异常隔离](./plans/2026-11-29-error-isolation.md)。

**前端实施要点：**

- [App.jsx](../web/src/App.jsx) 的 `configGeneration`/`configController` 管理配置操作；`configRef` 和 `alive` 用于异步回调判定，业务错误另核对捕获的 revision。启动 effect、`reconcileConfig`、`saveConfig`、`disconnect` 共用代次过滤，而非仅依赖渲染 state。
- `activate` 比较旧/新 `revision` 与 `configured`：相同仅更新配置值并返回，避免重新初始化列表或 remount 聊天；不同则 abort 列表/会话 controller、推进 `listEpoch`/`sessionEpoch` 并清选择及旧身份弹窗。聊天 key 为 revision/Session ID，保持同 revision 的草稿、在途守卫和现有 SSE。
- [ConfigDialog.jsx](../web/src/components/ConfigDialog.jsx) 接收 busy/error 和提交、断开、重试回调；恢复重试由 App 的 `bootRefresh` 驱动启动 effect，输入清理由表单生命周期承接，状态文案与清理条件取用功能文档。
- 列表 effect 依赖配置的 revision/configured 与刷新计数，不依赖整个配置对象；通过 `listEpoch`、controller 和 revision 三重判定过滤迟到页，避免同 revision 核对重置列表生命周期。

## 5. 创建、默认环境与会话入口（A3）

### 名字、提示词与头像适配

**功能规则与验收：**[Bot 创建](./plans/2026-11-29-bot-creation.md)、[固定提示词](./plans/2026-11-29-system-prompt.md)、[头像](./plans/2026-11-29-avatar.md)、[默认模型](./plans/2026-11-29-default-model.md)、[Bot 列表](./plans/2026-11-29-bot-list.md)。提交字段和长度只见 [接口契约](./api-contract.md)。

**前端实施要点：**

- [CreateBotDialog.jsx](../web/src/components/CreateBotDialog.jsx) 持有草稿、头像、operationId 与同步在途 ref；按钮/键盘进入同一提交函数。创建正文调用 [bot-prompt.js](../web/src/bot-prompt.js) 的 `buildSystemPrompt`，测试模板注入与缺失模板分支在 [bot-prompt.test.js](../web/src/test/bot-prompt.test.js) 定位，不在本文件复制生产正文。
- 预览和列表头像共用 [avatar.js](../web/src/avatar.js)/[BotAvatar.jsx](../web/src/components/BotAvatar.jsx)，选择器见 [AvatarPicker.jsx](../web/src/components/AvatarPicker.jsx)；白名单值与默认值由头像功能文档定义。
- App 的 `created`/`checkedBots` 回调推进 `listEpoch` 并 abort `listController`，合并按 ID 返回的 Bot，再更新选择/列表告警；`created` 使用创建响应中的 Session 直接进入聊天，保留初始化部分失败并提供当前 Bot 的恢复入口，迟到空查询不能抹去已返回会话。创建框以 revision 为 key，并由配置激活路径关闭旧身份草稿。
- 欢迎引导由 BFF 按真实事件 ID 在历史/SSE/缓存中排除，前端不按文字或 role 隐藏普通用户消息；初始化 pending/unknown 阻止发送，用户可显式重试已确认 pending 或只读核对 unknown；retryable:false 不等于禁止用户恢复明确拒绝，结果未知仍禁止重发。带明确失败及 pending 状态的当前初始化 POST 响应允许回退在途 unknown，普通迟到 GET 不降级状态；不自动重发欢迎或创建 Bot。无会话的新 Bot 通过云标记在整页刷新后仍显示初始化恢复入口。因引导 ID 尚不可见而停止的历史/SSE，在只读核对确认欢迎已接受后重建订阅，保留草稿与已有消息，收到 ready 后才重新放行发送。

### 默认环境与会话入口适配

**功能规则与验收：**[默认环境准备](./plans/2026-11-29-default-environment.md)、[会话生命周期](./plans/2026-11-29-session-lifecycle.md)、[启动恢复](./plans/2026-11-29-startup-recovery.md)。

**前端实施要点：**App 将已连接环境准备 effect 与启动配置 effect 分开，环境错误存入 `environmentError`；Bot 选择使用 `sessionEpoch`/`sessionController`，`SessionStart` 接收 loading/starting/error/cache/stale/blocked 与 owner 回调。`sessionGuard` 在更新异步 state 前阻止重复开始；查询复用与环境选择交由 BFF，API 调用格式不在这里另列。

### Bot 内联重命名

功能规则见[Bot 创建与内联重命名](./plans/2026-11-29-bot-creation.md)，请求与核对格式只见[接口契约](./api-contract.md)。[BotSidebar.jsx](../web/src/components/BotSidebar.jsx) 的三点菜单进入名称原位输入，不另开对话框；自动聚焦并选中原名，Enter/失焦保存、Esc 取消、输入法组合确认不提交，输入框不嵌套在打开 Bot 的按钮中，编辑时禁止该行拖动。云端确认后更新侧栏和聊天标题，不重新选择 Bot、不清除草稿、不重建 Session/SSE。

[useBotRename.js](../web/src/useBotRename.js) 持有编辑草稿、目标级在途状态、revision 与 controller。失败与未知状态留在原行，明确失败后即使修改草稿，失焦也只保留草稿，需 Enter 显式重试；结果未知保留原显示名与目标草稿，只读核对确认后再更新名称。重命名与同 Bot 分组/归档在途状态互斥，但不影响其它 Bot 和正常聊天。配置变化取消旧请求并丢弃晚回调；确认结果使旧列表失效，避免迟到旧名字回滚。

回归入口：[bot-rename.test.jsx](../web/src/test/bot-rename.test.jsx)、[bot-rename-http.test.js](../web/src/test/bot-rename-http.test.js)，覆盖原位输入、键盘/失焦/IME、空名/同名、失败核对、聊天保持和配置隔离。Mock 只访问独立本地 fixture；Web 测试与内置浏览器预览不代表真实云、Electron 或 Android/iOS 原生验收。

### Bot 分组

功能边界见[Bot 分组](./plans/2026-11-29-bot-groups.md)，格式见[接口契约](./api-contract.md)。[BotSidebar.jsx](../web/src/components/BotSidebar.jsx) 按已加载 Bot 归属汇总分组、维护展开状态、三点菜单与内部拖动；加号只创建 Bot。[MoveBotDialog.jsx](../web/src/components/MoveBotDialog.jsx) 提供已有组、未分组和创建并移入，分页未完成时可继续加载，不持久化空组。

[useBotGroups.js](../web/src/useBotGroups.js) 持有归属写入与只读核对的 controller、revision 和目标级在途状态。App 的 `updateBot` 失效旧列表请求，更新已确认条目与当前 Bot 展示对象，但不调用 `select`，保持 Session、草稿和 SSE。未知写入及代理 5xx 不自动重发，只读核对入口可在关闭弹窗后重开；仅采纳后端按原始字段和观察版本判定的 confirmed，不以展示 null 证明移除。异步弹窗开关校验 owner/generation，旧结果不抢占后开的其它 Bot 窗口；配置变化取消旧更新与核对。归档菜单项继续遵守当前 Bot 运行和未知结果守卫。

回归入口：[bot-groups.test.jsx](../web/src/test/bot-groups.test.jsx)、[bot-groups-http.test.js](../web/src/test/bot-groups-http.test.js)，包括无空组、拖动、名称边界、运行中移动、消息/草稿/流保持及旧配置响应隔离。Web 自动回归不代表 Electron 或 Android/iOS 原生分组验收。

## 6. 删除确认与目标视图清理（A4）

**功能规则与验收：**[Bot 归档](./plans/2026-11-29-bot-archive.md)、[Bot 列表与切换](./plans/2026-11-29-bot-list.md)、[打断当前轮](./plans/2026-11-29-cancel-turn.md)、[异常隔离](./plans/2026-11-29-error-isolation.md)。

**前端实施要点：**

- [DeleteBotDialog.jsx](../web/src/components/DeleteBotDialog.jsx) 接收目标 Bot、busy/error 与 confirm/check/close 回调；App 在执行前捕获目标 ID/revision，`deleteGuard` 同步防重复。modal 打开时主界面 inert，目标阻止状态传入 `ChatView`/`SessionStart`。
- App 的 `deleteBot`/`checkDeletion` 共用目标结果处理：校验契约结果后失效旧列表 epoch/controller；仅目标是当前选择时调用 `select(null)`，由聊天卸载清理其请求、流与重连。未知结果使用 `blockedIds`/ref 保持目标级门禁，不重置其它聊天。
- 配置激活清 `deleting`/旧身份阻止集合；归档确认、精确核对、迟到列表及当前/非当前/最后 Bot 的回归入口见 [delete-bot.test.jsx](../web/src/test/delete-bot.test.jsx)。归档抑制与缓存告警是否完整覆盖仍须按功能文档检查，源码定位不等于验收通过。

## 7. 历史、聊天流与控制状态（A5–A6）

### 历史和 SSE 适配（A5）

**功能规则与验收：**[消息历史与分页](./plans/2026-11-29-message-history.md)、[SSE 聊天与重连](./plans/2026-11-29-sse-chat.md)。游标、分页及帧字段只见 [接口契约](./api-contract.md)。

**前端实施要点：**

- [sse.js](../web/src/sse.js) 用 fetch/流式 TextDecoder/AbortSignal 解码，处理 UTF-8/事件跨 chunk、多行 data、注释/心跳、CRLF、同 chunk 多帧、取消与损坏 JSON；结构校验后才传给状态层。订阅错误分别处理 HTTP 建连、流内错误及 EOF，不假定写头后仍有 JSON HTTP 错误。
- [chat-state.js](../web/src/chat-state.js) 将历史载入、stream event、草稿、发送、取消与连接变化分为 reducer action，维护消息 ID 合并、临时片段与完成消息、分页状态及恢复锚点；各类 ID 的推进条件取用契约和功能文档，不在组件中另推顺序。
- [useChatSession.js](../web/src/useChatSession.js) 组织首页/旧页加载、订阅与实时状态核对；[MessageList.jsx](../web/src/components/MessageList.jsx) 承接气泡 DOM、纯文本节点、换行/折行、streaming 外形与底部跟随，消息渲染不使用 `dangerouslySetInnerHTML`。受控头像 SVG 的实现不属于消息渲染路径。

### 发送、打断、重连与切换适配（A6）

**功能规则与验收：**[SSE 聊天](./plans/2026-11-29-sse-chat.md)、[打断当前轮](./plans/2026-11-29-cancel-turn.md)、[Bot 切换](./plans/2026-11-29-bot-list.md)、[异常隔离](./plans/2026-11-29-error-isolation.md)。

**前端实施要点：**

- hook 为每个 Session/revision/generation 建立 context/controller，`active(context)` 检查当前对象及 abort 状态；effect 清理同时终止请求、订阅及可取消退避 timer，覆盖卸载和 StrictMode 重建。依赖是 Session ID/revision，而不是整个配置对象。
- `commit` 在 dispatch 前同步推进 `stateRef`，发送/取消读取 ref 守卫，不能只靠异步 state 禁用按钮；[Composer.jsx](../web/src/components/Composer.jsx) 将按钮和键盘接入同一 owner 动作，IME/多行适配定位其回归测试。
- `send.accepted` 合并返回的用户消息与已到 SSE；reducer 的完成状态须承受 final 先到、202 后到，不重新置 busy。`statusEpoch` 排除旧历史/状态核对释放新轮的竞态，`cancelHttp` 与 `confirmCancellation` 分开接收阶段和实时核对。
- 缓存告警由 context 的 `actionError` 与 reducer 持有；读取/核对错误不得覆盖本轮告警，新动作清理旧轮持有值，避免重连丢警告或新轮复活旧告警。同 revision 配置核对不 remount 这段生命周期。
- 定点入口：[chat-state.test.js](../web/src/test/chat-state.test.js)、[useChatSession.test.jsx](../web/src/test/useChatSession.test.jsx)、[cancel-chat.test.jsx](../web/src/test/cancel-chat.test.jsx)，覆盖 EOF/重连、同步 guard、晚到接受响应、旧 idle 和告警持有；具体验收预期见功能文档。

## 8. 跨端视觉来源、许可与平台适配（V1–V3）

**功能规则与平台验收：**[桌面端](./plans/2026-11-29-desktop.md)、[Android/iOS](./plans/2026-11-29-android-ios.md)、[头像](./plans/2026-11-29-avatar.md)；全局参考资产/许可与生成产物约束见 [AGENTS.md](../AGENTS.md#rules)。下列仅描述现有移植和夹具实现，不另立跨端产品验收规则。

### 冻结来源与移植定位（V1）

- 冻结 DS-Bot 提交为 `d104d9ca18d69a35460f14e15dff4d553181433a`。来源/输出哈希与提取记录见 [Web source.json](../web/visual/source.json)、[移动 source.json](../mobile/visual/source.json)；Reference 的固定 Git 对象、摘录、DOM adapters 与生成输出见 [reference/source.json](../web/visual/reference/source.json)，不使用参考工作区内容生成基线。
- 视觉来源与冻结版本以 [Web notices](../web/THIRD_PARTY_NOTICES.txt)、[Web source.json](../web/visual/source.json)、[移动 notices](../mobile/THIRD_PARTY_NOTICES.txt)、[移动 source.json](../mobile/visual/source.json) 为准。分发许可见 [Web licenses](../web/licenses/)、[移动 licenses](../mobile/licenses/)，包含 Apache-2.0、版权/适用 NOTICE、第三方许可及改动说明。
- Web 移植文件为 [characters.js](../web/src/dsbot-ui/characters.js)、[inks.js](../web/src/dsbot-ui/inks.js)、[icons.jsx](../web/src/dsbot-ui/icons.jsx)、[tokens.js](../web/src/dsbot-ui/tokens.js)、[base.css](../web/src/dsbot-ui/base.css)、[chat.css](../web/src/dsbot-ui/chat.css)、[frame.css](../web/src/dsbot-ui/frame.css)，组合入口为 [styles.css](../web/src/styles.css)。保留 `--bt-*` 派生值、图标路径、头像图层/眼睛遮罩、DOM 尺寸/间距/边框和状态样式；来源浅色值包括背景 #fcfcfc、侧栏 #f7f7f7、助手气泡 #eeeeee。
- `BotAvatar` 用 `useId` 派生每实例 mask/gradient ID，`characters.js` 保留眼睛遮罩与图层生成；这是受控本地数据路径。原头像函数/静态数据与消息/输入框 source-DOM adapter 的复用程度分别记录，不称为完整业务组件。
### 生成产物与视觉回归

[prepare-reference.mjs](../web/scripts/prepare-reference.mjs) 生成 [reference](../web/visual/reference/) 中标为 generated 的文件。修改生成器后，从仓库根目录重生成并验证来源；视觉回归也从根目录执行：

```sh
npm --prefix web run prepare:reference
npm --prefix web run test:reference
npm --prefix web run test:visual
```

生成文件不手工修改；视觉基线来自独立、固定来源的合成场景，不通过更新目标截图掩盖还原差异。桌面生成产物与对应生成器见下方桌面壳实施定位。

### 固定 Source/Target 夹具与截图实现（V2）

- Source/Target 独立合成场景，仅共享非视觉 host 定位规则；Source 的消息是 pure-paragraph adapter，输入框分 full-controls/commonOnly，后者移除 plus/tools 与 mic/voice 槽，不包含原业务 transport，也不能据此宣称 Stop 或完整应用一致。
- [reference/source.json](../web/visual/reference/source.json) 记录 Source 自身选择的 480px picker/960px chat host、源卡片 max-width 400px 及捕获 DOM/selector；Source 生成不读取 Target 尺寸、样式或截图回填。场景覆盖的组件/状态与已取得证据分别见 [visual.test.jsx](../web/src/test/visual.test.jsx)、[components.spec.js](../web/visual/components.spec.js) 和第 10 节，不外推整页或原生。
- [playwright.config.js](../web/playwright.config.js) 固定 1280×800、DPR1、zh-CN/light、reduced motion、动画禁用与隐藏 caret，`maxDiffPixels:0`、`updateSnapshots:'none'`、Chromium sandbox 保持启用；`components.spec.js` 缺固定 Source 基线即失败，不从 Target 首次渲染生成基线。来源/环境记录及源图、目标图、差异图的历史位置见第 10 节。
- 控件夹具捕获记录固定同平台的 OS/运行时、逻辑视口/缩放、字体及合成状态，并冻结时间等动态项；字体抗锯齿/阴影、产品文案/移除入口、窗口装饰逐项归因，不通过缩放图片、放宽全局阈值、大面积遮罩或整页差异掩盖控件偏移。这是固定夹具的捕获边界，不用它要求不同系统每个物理像素相同或替代原生安装验收。

### 桌面壳实施定位（V2）

2026-12-01 的 Windows 功能分支已替换独立 BFF；工作区 Low 标签导致的原生启动失败已通过固定普通目录运行时解决，真实可见 GUI 和系统保护存储有通过证据。功能、测试命令和缓存位置见[桌面功能文档](./plans/2026-11-29-desktop.md)，跨平台边界见[架构](./plans/2026-11-30-multi-platform-architecture.md)。不把启动通过当作安装、真实云或全部平台完成。

- [main.mjs](../desktop/src/main.mjs) 装配窗口和生命周期，[runtime.mjs](../desktop/src/runtime.mjs) 注入 Node 网络、SQLite 与密码学适配，[ipc.mjs](../desktop/src/ipc.mjs) 校验合法主窗口、主 frame、静态 origin 和固定方法参数；[preload.cjs](../desktop/src/preload.cjs) 仅暴露具名业务入口和受控订阅，不暴露原始 IPC、文件、SQL、shell 或读取 PAT。
- 主窗口保持 `contextIsolation:true`、`sandbox:true`、`nodeIntegration:false`；[http.mjs](../desktop/src/http.mjs) 只提供静态资源，拒绝所有 `/api`，CSP 禁止 renderer 直接网络请求和 frame。流以 owner/revision/Session 隔离，逐帧 ACK、有界积压及期限控制；注销只取消本地读取，不调用云取消。
- [credentials.mjs](../desktop/src/credentials.mjs) 将 safeStorage 密文原子保存到 `userData/client-v1/secure/pat.bin`；业务库位于 `userData/client-v1/cache/pats`。不读取、迁移或删除旧明文库；加密不可用不降级明文。
- [prepare-runtime.mjs](../desktop/scripts/prepare-runtime.mjs) 生成 frontend、白名单业务模块和 manifest，不再复制外部 Node/Express/服务器入口。ASAR 保留 `desktop/src` 与 `server` 的相对结构；开发和包内入口分别是 `src/main.mjs`、`desktop/src/main.mjs`。`pack`/`dist` 仍使用 `--publish never`。
- [electron-runtime.mjs](../desktop/scripts/electron-runtime.mjs) 将精确版本运行时固定到普通应用缓存，[start.mjs](../desktop/scripts/start.mjs) 供 npm 默认启动；不改源目录权限、不回退 Low 目录中的 exe。缓存校验与测试方式见桌面功能文档。
- [runtime.integration.mjs](../desktop/test/runtime.integration.mjs) 与 [startup.smoke.mjs](../desktop/test/startup.smoke.mjs) 分别使用真实缓存运行时和普通目录中的同字节实际目录包验证主进程加密及可见 GUI，并生成 JSON/截图证据。包内 Node 模式、模拟 IPC/加密或浏览器证据不能替代这些结果。

### Android/iOS 原生客户端定位（2026-12-01）

- 原生数据/绘制入口：[tokens.ts](../mobile/src/ui/tokens.ts)、[marks.tsx](../mobile/src/ui/marks.tsx)、[icons.tsx](../mobile/src/ui/icons.tsx)；组件/屏入口：[Composer.tsx](../mobile/src/components/Composer.tsx)、[MessageList.tsx](../mobile/src/components/MessageList.tsx)、[AvatarPicker.tsx](../mobile/src/components/AvatarPicker.tsx)、[BotList.tsx](../mobile/src/components/BotList.tsx)、[ConfigScreen.tsx](../mobile/src/screens/ConfigScreen.tsx)、[CreateBotScreen.tsx](../mobile/src/screens/CreateBotScreen.tsx)。
- Android 功能分支新增应用入口 [App.tsx](../mobile/App.tsx)、首页 [HomeScreen.tsx](../mobile/src/screens/HomeScreen.tsx)、聊天 [ChatScreen.tsx](../mobile/src/screens/ChatScreen.tsx) 与通用弹窗；Expo 配置、Metro 共享核心和依赖见 [app.json](../mobile/app.json)、[metro.config.js](../mobile/metro.config.js)、[package.json](../mobile/package.json)。
- App 内业务层：[runtime.ts](../mobile/src/business/runtime.ts) 注入 `expo/fetch`/`expo-sqlite`/`expo-secure-store`/`expo-crypto`；[owner.ts](../mobile/src/business/owner.ts) 管理 revision、配置切换和订阅；[sqlite-cache.ts](../mobile/src/business/sqlite-cache.ts) 实现业务缓存；[useChatSession.ts](../mobile/src/chat/useChatSession.ts) 处理历史、增量、打断与前台重连。凭据只进系统安全存储，缓存不含 PAT。
- 组件接收归一化数据和 owner 回调，保留原生 tokens/字体/圆角/头像/气泡/输入框尺寸；草稿清理与异步锁由受控动作结果驱动。布局/交互适配涉及安全区、键盘避让、触控/长按、旋转及字体缩放，不以桌面 DOM/CSS 尺寸覆盖 RN。
- 共享核心的凭据接口改为可 `await`，Node 与移动适配共用 [cache-shape.mjs](../server/cache-shape.mjs) 的纯投影。2026-12-02 已在 Android 16 手机覆盖安装并核对启动闪退修复；可见界面交互和真实云未验，iOS 未单独验收。
- 本机编译前必读 [Android 本机编译与排障经验](./plans/2026-11-29-android-ios.md#android-本机编译与排障经验2026-12-02)：工具链复用、Gradle/Maven 下载、Ninja 长路径、真实退出码、产物/签名保存及真机启动验证。源码测试覆盖见 [app-startup.test.tsx](../mobile/src/test/app-startup.test.tsx)。

## 9. 专项脚本、回归与代理定位（A7）

### 命令来源与前端专项脚本

常规安装、test/build/start、mock 预览和运行依赖见 [AGENTS.md：命令与运行边界](../AGENTS.md#命令与运行边界)；reference/visual 命令见 [生成产物与视觉回归](#生成产物与视觉回归)，全局测试纪律见 [验证与定位问题](../AGENTS.md#rules)，前端定点命令见下方回归入口。桌面重建/打包与原生测试边界分别取用 [桌面端](./plans/2026-11-29-desktop.md)、[Android/iOS](./plans/2026-11-29-android-ios.md)。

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
- 流与状态：[sse.test.js](../web/src/test/sse.test.js)、[chat-state.test.js](../web/src/test/chat-state.test.js)、[useChatSession.test.jsx](../web/src/test/useChatSession.test.jsx)、[cancel-chat.test.jsx](../web/src/test/cancel-chat.test.jsx)。
- mock/生产隔离：[mock-boundary.test.mjs](../web/scripts/mock-boundary.test.mjs)；来源独立性与生成守卫：[reference.test.mjs](../web/scripts/reference.test.mjs)；视觉：[visual.test.jsx](../web/src/test/visual.test.jsx)、[components.spec.js](../web/visual/components.spec.js)、[playwright.config.js](../web/playwright.config.js)。
- 桌面运行层：[desktop/test](../desktop/test/)，包内集成 [package.integration.mjs](../desktop/test/package.integration.mjs) 与 GUI 烟测 [startup.smoke.mjs](../desktop/test/startup.smoke.mjs) 分别由 manifest 的 `test:package`/`test:startup` 定位。
- 移动业务与界面：[owner.test.ts](../mobile/src/test/owner.test.ts)、[sqlite-cache.test.ts](../mobile/src/test/sqlite-cache.test.ts)、[credentials.test.ts](../mobile/src/test/credentials.test.ts)、[chat-reducer.test.ts](../mobile/src/test/chat-reducer.test.ts)、[use-chat-session.test.tsx](../mobile/src/test/use-chat-session.test.tsx)、[home-screen.test.tsx](../mobile/src/test/home-screen.test.tsx)、[sha256.test.ts](../mobile/src/test/sha256.test.ts) 与 [ui.test.tsx](../mobile/src/test/ui.test.tsx)。
- golden 路径及异常/IME/多行、删除未知结果、缓存告警和切 PAT 迟到响应分布在上述 App、创建/删除、hook/取消测试及视觉场景中。实际 Browser 核查定位控制台、请求路径/响应类型、消息 ID/顺序、草稿与状态；现有操作证据和未覆盖路径见第 10 节，预览操作纪律见 AGENTS。

### 本机代理与 Docker 实现

**功能规则与部署验收：**[本地运行与 Docker](./plans/2026-11-29-local-docker.md)；运行命令、授权与用户数据保护取用 [AGENTS.md](../AGENTS.md)，不在这里复制完成清单。

**前端实施定位：**[vite.config.js](../web/vite.config.js) 承接开发代理；[Dockerfile](../web/Dockerfile)、[nginx.conf](../web/nginx.conf) 与 [compose.yaml](../compose.yaml) 承接生产静态资源/代理。nginx 的路径/Host 处理、SSE 缓冲/缓存/gzip/读超时及 API 与 SPA fallback 分离在配置文件定位；DNS 延迟解析用于后端未启动时仍提供静态 UI。构建/运行是否已验证仅见日期证据，不据文件存在作结论。

## 10. 已有证据与未完成项（历史日期：2026-11-28）

以下是当日实施记录的整理，**不是本文件编写时重新执行或确认通过**。源码、依赖及契约后续变化需重新验证，旧日期自动化结果不能充当 v6 凭据恢复生命周期或产品完整验收。

| 范围 | 当日证据与可追溯入口 | 仍需完成/不可外推的边界 |
|---|---|---|
| A1–A6 Web 与生产构建 | 当日显式 Node 24.22.3 的 Web/后端合成验证、Web build 与真实 Vite mock 边界检查有通过记录。写缓存告警持有、EOF/瞬断/核对失败守卫、同 revision 配置重读保草稿/SSE/延迟列表等修复先失败后通过；见 [recovery-lifecycle-verification.json](../web/visual/artifacts/recovery-lifecycle-verification.json) 和相关测试 | 不代表真实云或 v6 全部验收；其它异常、IME 与所有平台安装运行未齐 |
| Browser mock 操作 | 当日实际操作配置、兔子/橙色创建、手动开始 Session、两轮/多行聊天、slow-reply 打断后同 Session 继续、跨 Bot 切换及分页恢复，消息 ID/顺序核对；取消删除零 DELETE，当前/非当前/最后 Bot 精确归档且未追加 cancel；截图保留在 [artifacts](../web/visual/artifacts/) | Shift+Enter 未发送有观察，但 Browser SDK 未插入换行，不能认定该物理换行路径已通过；完全无字符打断仅自动回归覆盖，实际操作中 HTTP 生效前已有 delta，不能当作空气泡实测 |
| V1 来源与适配边界 | 冻结 Git 对象的来源证明、来源/输出哈希、许可证以及独立 Source/Target 依赖/DOM/local-state/build/生产隔离守卫已有记录；见 [Web 来源](../web/visual/source.json)、[reference/source.json](../web/visual/reference/source.json)、[reference.test.mjs](../web/scripts/reference.test.mjs) | Source 是组件 fixture；消息限纯段落、输入框限 commonOnly，非完整 DS-Bot/DSH 应用，不能外推所有文案/状态与整页零差异 |
| A7/V2 所选组件视觉 | Windows Chromium 150、856×793、DPR2、相同绝对位置下，头像网格、12 色板、单段助手气泡、idle commonOnly 输入框有逐 RGBA 零差异/PNG SHA 相同记录；见 [aligned-capture.json](../web/visual/artifacts/aligned-capture.json)、[shared-controls-capture.json](../web/visual/artifacts/shared-controls-capture.json) 及其不可变 Source 清单。创建窗/输入框修正前差异图仍保留 | 仅上述组件/状态与捕获环境成立，不代表整页、全部状态或原生平台。正式配置为 1280×800/DPR1，不能将这批图冒充其基线 |
| 正式视觉回归环境 | [formal-browser-verification.json](../web/visual/artifacts/formal-browser-verification.json) 记录正式 Chromium 159/rev1255 下载至忽略的项目缓存；[playwright.config.js](../web/playwright.config.js) 保持 sandbox、零差异与 updateSnapshots:none | 沙箱启动仍以 0x80000003 退出，未生成正式基线；仅列出测试不算执行通过。未关沙箱、修改完整性或安装系统依赖以绕过限制 |
| V2 桌面产物与 GUI | 运行层及包内 Node/后端无凭据启动/API 门禁有通过记录。最新当日产物为 [installable-229/QoderBot Setup 0.1.0.exe](../desktop/build/installable-229/QoderBot%20Setup%200.1.0.exe)，未发布、未安装；旧产物锁定后改用新输出目录，未删旧包或强杀未知进程 | GUI 旧烟测失败仍未恢复；只读诊断显示初始 Low 完整性与 CreateWindowStation 错误 5。未修改 Token/ACL/权限/沙箱或换权限环境绕过；普通用户 GUI、安装、签名、产品图标及 macOS/原生视觉均待验 |
| A7 本机无凭据联调 | 隔离临时缓存的自有后端 4000 与非 mock Vite 5174，实际 Browser 密码框为空、无 mock 面板/ServiceWorker 控制；health/config 为 JSON 200，bots/SSE 为 401 PAT_REQUIRED，未发 PAT/云请求。见 [local-proxy-verification.json](../web/visual/artifacts/local-proxy-verification.json)、[local-backend-config.png](../web/visual/artifacts/local-backend-config.png)；自有服务已结束并释放端口 | 当时 5173 为自有 mock 占用，5174 来源写请求被既有 Origin 白名单拒绝；不代表 5174 认证写路径、真实云或原生联调通过，未更改白名单 |
| V3 移动客户端 | 2026-12-01 Android 功能分支新增 Expo 入口、App 内业务层、原生适配与完整首版界面；127 项移动测试、类型检查与 Release APK 构建通过（debug keystore 签名，未安装），入口见 [App.tsx](../mobile/App.tsx)、[owner.test.ts](../mobile/src/test/owner.test.ts)、[sqlite-cache.test.ts](../mobile/src/test/sqlite-cache.test.ts)、[home-screen.test.tsx](../mobile/src/test/home-screen.test.tsx)、[use-chat-session.test.tsx](../mobile/src/test/use-chat-session.test.tsx) | 本机已安装 JDK 17/Android SDK 并构建 Release APK（`mobile/build/android/QoderBot-0.1.0-release.apk`，SHA-256 `a310988e…`），但未安装到设备、未访问真实云；前台增量/取消、网络切换、后台与杀进程恢复、SecureStore/SQLite 真机生命周期、iOS 全部链路未验。APK 构建成功不替代原生验收 |
| Docker、真实云与发布 | 文件和本地合成证据存在 | 当日无 Docker 命令/可用引擎，镜像与 Compose 未验证；真实云未授权/未测；安装包生成不等于签名、安装、GUI 或发布通过 |

### 待补证据的定位

- Browser 异常/IME、正式截图基线与桌面 GUI/安装仍按上表缺口补证，实施权限取用 [AGENTS.md](../AGENTS.md)。
- 原生 App/transport 接入依赖、现授权范围及 Android/iOS 分别验收见 [移动功能文档](./plans/2026-11-29-android-ios.md)。
- v6 恢复/凭据/缓存的重新验收取用 [启动恢复](./plans/2026-11-29-startup-recovery.md)、[PAT 配置](./plans/2026-11-29-pat-configuration.md)、[主动断开](./plans/2026-11-29-disconnect.md)、[缓存同步](./plans/2026-11-29-cache-sync.md) 与 [接口契约](./api-contract.md)；2026-11-28 的记录不自动升级为新契约通过。
