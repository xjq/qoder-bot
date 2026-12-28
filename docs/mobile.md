# 移动端开发与验收

## 1. 职责与权威来源

- Android/iOS 的未来视觉与交互规范见 [QoderBot 跨平台设计系统](./design-system.md) 和 [设计 Token](./design-tokens.json)，通过共享 RN 表现层使用同一语义及原生触控、字体、布局适配。

- 产品总览、全局安全/授权约束与命令见 [AGENTS.md](../AGENTS.md)，功能索引见 [功能点索引](./features.md)。具体功能目标、行为及验收以 [Android/iOS 功能文档](./features/2026-11-29-android-ios.md) 为唯一来源；本文件仅保留移动实施要点、源码/回归定位及日期证据。
- 跨平台边界见[服务器版与独立客户端架构](./features/2026-11-30-multi-platform-architecture.md)。移动客户端以 Expo 应用入口和 App 内业务层直连 QCA，不依赖服务器版或电脑。
- 业务核心见[共享业务核心](./core.md)；移动不走 HTTP/SSE 契约，HTTP 契约只覆盖服务器版，见[接口契约](./api-contract.md)。
- [mobile/package.json](../mobile/package.json) 标明 Expo/React Native 受控视觉组件。参考资产使用约束与生成产物纪律见 [AGENTS.md](../AGENTS.md#开发规范)。
- Android 客户端已接入业务层（合成测试、类型检查与 Release APK 构建通过，Android 16 真机安装及启动闪退修复已核对，完整交互和真实云未验）；iOS 共享移动表现层与业务层，工程链路配置切片已合入（Issue #24/PR #47：`app.json` iOS 段与 `ios`/`prebuild:ios`/`export:ios` 脚本，Linux prebuild/export 预检通过，见[切片交付记录](./features/2026-12-13-issue24-ios-app-link-slice.md)）；模拟器无签名构建流水线已合入（D501/#83/PR #99：真实 CI 构建与产物取证通过，仅待最终态 arm64 runner 全绿复核，见[切片交付记录](./features/2026-12-16-D501-ios-simulator-build.md)），真机签名与真机验收未执行（待 D502–D503）。

## 2. 应用入口与原生适配

- 原生数据/绘制入口：[tokens.ts](../mobile/src/ui/tokens.ts)、[marks.tsx](../mobile/src/ui/marks.tsx)、[icons.tsx](../mobile/src/ui/icons.tsx)；组件/屏入口：[Composer.tsx](../mobile/src/components/Composer.tsx)、[MessageList.tsx](../mobile/src/components/MessageList.tsx)、[AvatarPicker.tsx](../mobile/src/components/AvatarPicker.tsx)、[BotList.tsx](../mobile/src/components/BotList.tsx)、[ConfigScreen.tsx](../mobile/src/screens/ConfigScreen.tsx)、[CreateBotScreen.tsx](../mobile/src/screens/CreateBotScreen.tsx)。
- Android 功能分支新增应用入口 [App.tsx](../mobile/App.tsx)、首页 [HomeScreen.tsx](../mobile/src/screens/HomeScreen.tsx)、聊天 [ChatScreen.tsx](../mobile/src/screens/ChatScreen.tsx) 与通用弹窗；Expo 配置、Metro 共享核心和依赖见 [app.json](../mobile/app.json)、[metro.config.js](../mobile/metro.config.js)、[package.json](../mobile/package.json)。
- 视觉来源与冻结版本以 [移动 notices](../mobile/THIRD_PARTY_NOTICES.txt)、[移动 source.json](../mobile/visual/source.json) 为准，分发许可见 [移动 licenses](../mobile/licenses/)；冻结提交与跨端共用说明见[Web 前端 §8](./web.md#8-视觉来源生成产物与回归v1v2)。

## 3. App 内业务层

- [runtime.ts](../mobile/src/business/runtime.ts) 注入 `expo/fetch`/`expo-sqlite`/`expo-secure-store`/`expo-crypto`；[owner.ts](../mobile/src/business/owner.ts) 管理 revision、配置切换和订阅；[sqlite-cache.ts](../mobile/src/business/sqlite-cache.ts) 实现业务缓存；[useChatSession.ts](../mobile/src/chat/useChatSession.ts) 处理历史、增量、打断与前台重连。2026-12-08 C019（Issue #29）：owner 暴露 `getTimeline(botId, page?)` 复用共享核心合并时间线，Session 类型含 `createdAt`，聊天进入时合成跨 Session 快照、"加载更早"走 Bot 级本地令牌；缓存投影复用共享 `cache-shape`，不在移动端复制合并逻辑。
- Android 附件（2026-12-27 Issue #116）：[multipart.ts](../mobile/src/business/multipart.ts) 以纯 `Uint8Array` 生成 RFC 7578 请求体并经 `createQcaClient` 的 `encodeFileUpload` 注入（Web/桌面默认表单路径不变）；[attachment-picker.ts](../mobile/src/business/attachment-picker.ts) 经系统文档选择器（零新增权限）把文档流式复制到私有缓存并复用共享 `server/attachments.mjs` 的魔数/扩展名/限额校验；[useChatSession.ts](../mobile/src/chat/useChatSession.ts) 持有附件草稿、纯附件发送与按会话视图的取消/释放。共享核心 `server/attachments.mjs` 同步改为不依赖服务端专有字节方法的纯字节实现（`isBytes`/`detectImageType`/`bytesToBase64`）。仅 Android 启用，iOS 无入口；合成测试通过，Android 真机选择与真实网络上传未验，见 [Issue #116 交付记录](./features/2026-12-27-issue116-android-file-image-upload.md)。
- 凭据只进系统安全存储，缓存不含 PAT。
- 共享核心的凭据接口改为可 `await`，Node 与移动适配共用 [cache-shape.mjs](../server/cache-shape.mjs) 的纯投影。纯核心模块必须放在 `server/` 目录根，边界由 [core-boundary.test.mjs](../server/test/core-boundary.test.mjs) 守护。
- Android 应用内更新：[app-update.ts](../mobile/src/business/app-update.ts) 纯逻辑控制器（状态机、清单校验、URL 信任锚点、SHA-256 + 正式签名证书指纹 pin、双重确认）+ [app-update-adapters.ts](../mobile/src/business/app-update-adapters.ts) 原生端口适配。2026-12-13 Issue #56（PR #71，merge `dc996d9`）：检查链路改**两跳全 `github.com`**（`releases/latest` 302 定位 pinned tag → `releases/download/<tag>/android-update.json`），零 `api.github.com` 匿名 REST 配额消耗（60 次/小时/IP 限流面消除）；`manifest.url` 双形态兼容（新 pinned 下载直链 + 旧 api 资产 URL，新形态交叉校验 tag 一致）；`github.com` 重定向跳附加 pinned-repo 路径前缀；仅定位/清单跳 404 优雅判无更新；`sizeBytes` 恒 null，UI 零改动；适配器新增 `resolveLatestTag` 端口。安全边界与清单三字段 schema 不变，iOS 零行为。真机全链路与新形态清单端到端待验，见 [Issue #56 切片交付记录](./features/2026-12-13-issue56-android-update-github-source.md)。

## 4. 界面与交互适配

- 组件接收归一化数据和 owner 回调，保留原生 tokens/字体/圆角/头像/气泡/输入框尺寸；草稿清理与异步锁由受控动作结果驱动。
- 布局/交互适配涉及安全区、键盘避让、触控/长按、旋转及字体缩放，不以桌面 DOM/CSS 尺寸覆盖 RN。
- 2026-12-13 U174（Issue #39/PR #51）：HomeScreen 列表项名字下方单行副标题显示最近消息首句（消费 C020 列表级 `previews` 映射，分页 append 合并），优先级 pending「结果待确认」→ 预览 → 兜底「云端对话」；当前聊天 Bot 预览经互斥路由 remount 重读更新。Android 云手机真机验收通过，iOS 核验切片已随 U175 合入（仅待 iOS 模拟器/真机业务验收），见 [U174 归档记录](./features/2026-12-13-U174-bot-list-preview-android.md)。
- 2026-12-13 U124（Issue #46/PR #49）：`assistant` 消息经 `Markdown.tsx` 原生组件树渲染安全基础 Markdown（共享零依赖解析器 [server/markdown.mjs](../server/markdown.mjs)，白名单 AST，超预算/异常降级纯文本），`user` 保持纯文本；围栏代码卡显式高度 = 行数 × 20dp × fontScale（D1 修复 Android Fabric 误测量）。Android 云手机真机复测通过，iOS 独立验收待 U125，见 [U124 归档记录](./features/2026-12-13-U124-markdown-basic-android.md)。
- 2026-12-15 Issue #78（PR #80，merge `301d845`）：HomeScreen 分组标题（含「未分组」）点击独立折叠/展开，文本箭头 ▸/▾ + 成员数 + a11y 状态；折叠态经 [ui-prefs.ts](../mobile/src/business/ui-prefs.ts) 存独立偏好库 `qoderbot-ui-prefs.sqlite`（scope=PAT sha256，独立于每 PAT 业务缓存，缓存重建不丢），杀进程重开恢复，读写失败静默降级默认展开；折叠仅影响展示不改分页语义，残留 key 清理仅在分页完结时执行。Android 云手机真机验收 A01–A09 通过，iOS 共享表现层随动、独立验收另立候选，见 [Issue #78 归档记录](./features/2026-12-15-issue78-android-group-collapse.md)。
- 2026-12-15 C165（Issue #65/PR #81，merge `e364ccc`）：iOS 群聊平台适配切片——CreateGroupScreen iOS-only KAV padding、MessageList `keyboardShouldPersistTaps="handled"`、成员浮层打开时 `Keyboard.dismiss()`，复用 C164 共享 RN 群聊 UI 零分叉；mobile 505/505 + typecheck 通过，iOS 模拟器/真机端到端验收未执行（Linux 环境无 macOS/Xcode），Android 真机 tap 语义复验待补，见 [C165 切片交付记录](./features/2026-12-15-C165-group-chat-ios-slice.md)。
- 2026-12-16 U175（Issue #40/PR #100，merge `7f91385`）：iOS Bot 列表副标题核验切片——共享 HomeScreen 渲染路径逐项核对零 iOS 偏差（零生产代码改动，无 `Platform.OS` 分叉），补齐 2 条群聊行（`kind:'group'`）副标题合成回归（`home-screen.test.tsx:163-192`）；mobile 532/532 + typecheck + CI 全绿，PR head iOS arm64 模拟器真实构建产物断言通过（主二进制与 D501 master 基线逐字节一致）；iOS 交互式业务验收与真实云 previews 实效未验（plan 保留跟踪），见 [U175 切片交付记录](./features/2026-12-16-U175-bot-list-preview-ios-slice.md)。

## 5. 本机编译与回归入口

本机编译前必读 [Android 本机编译与排障经验](./features/2026-11-29-android-ios.md#android-本机编译与排障经验2026-12-02)：工具链复用、Gradle/Maven 下载、Ninja 长路径、真实退出码、产物/签名保存及真机启动验证。

移动业务与界面回归入口：

- 业务层：[owner.test.ts](../mobile/src/test/owner.test.ts)、[sqlite-cache.test.ts](../mobile/src/test/sqlite-cache.test.ts)、[credentials.test.ts](../mobile/src/test/credentials.test.ts)、[sha256.test.ts](../mobile/src/test/sha256.test.ts)、[ui-prefs.test.ts](../mobile/src/test/ui-prefs.test.ts)（折叠态偏好 PAT scope 隔离、读写失败降级、未配置 PAT no-op）。
- 聊天与界面：[chat-reducer.test.ts](../mobile/src/test/chat-reducer.test.ts)、[use-chat-session.test.tsx](../mobile/src/test/use-chat-session.test.tsx)、[home-screen.test.tsx](../mobile/src/test/home-screen.test.tsx)、[ui.test.tsx](../mobile/src/test/ui.test.tsx)、[app-startup.test.tsx](../mobile/src/test/app-startup.test.tsx)。
- 新建 Bot 模型选择（Issue #122）：[create-bot-models.test.tsx](../mobile/src/test/create-bot-models.test.tsx)（原生创建页的目录加载中/为空/失败/形状异常与重试、默认选中、弹层选择与多模型列表、切换模型或修改草稿更换 operationId、在途防重、结果未知冻结与只读核对、iOS/Android 键盘避让差异、模型弹层与失败/冻结态的浅色/深色主题取色）、[ui.test.tsx](../mobile/src/test/ui.test.tsx)（创建页输入面：有模型目录时只增加模型选择，不提供 system 或上下文窗口输入）、[home-screen.test.tsx](../mobile/src/test/home-screen.test.tsx)（经 Home 页接线以所选模型创建、`MODEL_UNAVAILABLE` 与 `CREATE_OUTCOME_UNKNOWN` 流程、群聊创建不读取目录）、[owner.test.ts](../mobile/src/test/owner.test.ts)（`listModels({ signal })`、本地中止不触发配置同步、`createBot` 可选 `modelId`）、[errors.test.ts](../mobile/src/test/errors.test.ts)（「所选模型…」文案）。
- 顶部 Bot 属性入口（Issue #127）：[bot-properties.test.tsx](../mobile/src/test/bot-properties.test.tsx)（顶栏胶囊为 ≥48 触控区入口且点击先收键盘；打开/关闭属性浮层不重建 Session、不断开 SSE、不清空草稿；尚未建立会话也可打开；切换 Bot 自动关闭；Android 硬件返回键先关浮层；单聊的模型读取、弹窗单选与 `sessionSync` 三态提示、切换未知只读核对不重放、归档核对通知离开；定时任务列表、分页、启停与不补跑提示、离线缓存只读、启停未知只读核对；群聊仅展示权威成员与已归档标记并可进入既有成员管理、保存后回显，且不请求模型与定时任务；不渲染任务正文等上游字段）、[owner-bot-properties.test.ts](../mobile/src/test/owner-bot-properties.test.ts)（七个方法的固定入参与 revision、读取携带本地 signal 而写入不携带、本地中止不触发配置同步）、[routine-schedule.test.ts](../mobile/src/test/routine-schedule.test.ts)（上下文与 cron 显示格式化，不在本地编造下次执行时间，时区异常回退）、[chat-routine-stream.test.tsx](../mobile/src/test/chat-routine-stream.test.tsx)（`routine.result` 帧触发刷新回调，旧调用方不受影响）。
- Android 返回导航（Issue #129）：[android-back.test.tsx](../mobile/src/test/android-back.test.tsx)（聊天页在尚未建立会话、读取中与离线缓存只读时返回 Bot 列表；属性面板 → Composer 内联浮层（附件菜单、`@` 成员选择）→ 聊天页逐级返回；群成员管理经属性面板打开后的返回层级、保存进行中返回被消费且浮层不关闭；主界面「创建 Bot」/「新建群聊」子页返回关闭，创建页的内联模型下拉先于子页关闭，主界面本体不拦截；启动恢复态与未配置初始页不拦截；App 全路由切换全程至多一个返回监听；`app.json` 显式关闭预测性返回手势）。上述为 Jest 渲染的自动化验证，不替代 Android 真机边缘右滑验收。
- 工程配置契约：[ios-app-config.test.ts](../mobile/src/test/ios-app-config.test.ts)（iOS 身份/iPhone-only/portrait、iOS 脚本与 Android 脚本不变、无额外 iOS 权限面）。
- 应用内更新：[app-update.test.ts](../mobile/src/test/app-update.test.ts)、[app-update-adapters.test.ts](../mobile/src/test/app-update-adapters.test.ts)（github.com 两跳检查、双形态清单与 tag 交叉校验、重定向越界拒绝矩阵、404 优雅无更新、pin/sha256 fail-closed、双重确认与残留清理）；发布侧门禁见 [release-android-gates.test.mjs](../desktop/test/release-android-gates.test.mjs)、[release-config.test.mjs](../desktop/test/release-config.test.mjs)。

验证命令见 [AGENTS.md：命令与运行边界](../AGENTS.md#命令与运行边界)；移动依赖不支持 Node 25。合成测试、类型检查与 APK 构建不能替代原生平台验收。

## 6. 已有证据与未完成项

以下是历史实施记录的整理，**不是本文件编写时重新执行或确认通过**。

| 范围 | 已有证据与可追溯入口 | 仍需完成/不可外推的边界 |
|---|---|---|
| V3 移动客户端 | 2026-12-01 Android 功能分支新增 Expo 入口、App 内业务层、原生适配与完整首版界面；127 项移动测试、类型检查与 Release APK 构建通过（debug keystore 签名，未安装），入口见 [App.tsx](../mobile/App.tsx)、[owner.test.ts](../mobile/src/test/owner.test.ts)、[sqlite-cache.test.ts](../mobile/src/test/sqlite-cache.test.ts)、[home-screen.test.tsx](../mobile/src/test/home-screen.test.tsx)、[use-chat-session.test.tsx](../mobile/src/test/use-chat-session.test.tsx) | 本机已安装 JDK 17/Android SDK 并构建 Release APK（`mobile/build/android/QoderBot-0.1.0-release.apk`，SHA-256 `a310988e…`），但未安装到设备、未访问真实云；前台增量/取消、网络切换、后台与杀进程恢复、SecureStore/SQLite 真机生命周期、iOS 全部链路未验。APK 构建成功不替代原生验收 |
| Android 文件与图片上传 | 2026-12-27 Issue #116：共享核心纯字节适配 + 移动端 multipart 编码、选择器暂存、发送编排与隔离的合成测试通过（server 617、mobile 634、web 630、desktop 全绿，typecheck 通过），见 [交付记录](./features/2026-12-27-issue116-android-file-image-upload.md) | Android 真机/模拟器的系统选择、真实网络上传与历史刷新未执行（本机无 adb/模拟器），iOS 适配另立 Issue |
| Android 16 真机 | 2026-12-02 已在 Android 16 手机覆盖安装并核对启动闪退修复 | 可见界面交互和真实云未验；启动通过不等于完整交互验收 |
| iOS 配置切片 | 2026-12-13 Issue #24/PR #47（merge `5b7672d`）合入工程链路配置切片：`app.json` iOS 段（`com.qoderbot.mobile`、iPhone-only）、三个 iOS 脚本与配置契约单测；Linux `prebuild:ios` 工程生成核对 + `export:ios` JS 打包预检 + 移动全量 295/295 与 typecheck 通过，见[切片交付记录](./features/2026-12-13-issue24-ios-app-link-slice.md) | iOS 原生编译与模拟器构建取证已由 D501 合入（#83/PR #99，仅待 arm64 全绿复核）；真机签名安装（D502）、真机完整业务验收（D503 及超出其范围的 Issue #24 清单项）、Keychain/SQLite 真机生命周期与独立可用性未验；prebuild/export 预检不替代原生验收，真机产物路径/哈希/验收记录回填待原生验收产出后执行 |
| iOS 模拟器构建流水线 | 2026-12-15 D501/#83/PR #99（merge `4b89e1c`）合入 iOS 模拟器打包工作流（现名 `.github/workflows/package-ios.yml`）：workflow_dispatch、macos-latest、prebuild:ios → CocoaPods → xcodebuild iphonesimulator 无签名（Debug）、产物取证断言 + artifact 上传、best-effort 冷启动烟测；SKIP_BUNDLING 编译期修复闭环。真实 CI run 49604483331 全绿（macOS 26.7.3 / Xcode 26.6），QA 产物独立复核全项一致（universal fat x86_64+arm64、Hermes `main.jsbundle`、无 BFF 载荷）、SMOKE PASS（冷启动 15s 存活）、mobile 523/523 + typecheck，见[切片交付记录](./features/2026-12-16-D501-ios-simulator-build.md) | 最终态 `macos-latest`（arm64）全绿运行复核待平台容量恢复后首次 workflow_dispatch 执行（全绿取证在 x64 runner 完成，arm64 编译步骤已有真实成功证据）；不接入 release.yml；真机签名/分发（D502）、真机安装与完整业务验收（D503）、真实云聊天未验，模拟器烟测不证明凭据生命周期 |
| 新建 Bot 模型选择（Issue #122，2026-12-28） | `mobile/src/business/owner.ts` 暴露 `listModels({ signal })` 与 `createBot(..., modelId?)`，`mobile/src/screens/CreateBotScreen.tsx` 提供原生「模型」选择区与弹层，`mobile/src/business/errors.ts` 的两个模型错误文案与共享核心对齐；`npm --prefix mobile test -- --runInBand` 与 `npm --prefix mobile run typecheck` 通过，回归入口见 §5 | 仅合成目录与 Jest 渲染的自动化验证：未构建或安装 APK/iOS 产物，未在 Android/iOS 真机或模拟器操作模型选择与软键盘避让，未用真实云目录在选择模型后创建 Bot |
| 顶部 Bot 属性入口（Issue #127，2026-12-28） | `mobile/src/business/owner.ts` 新增 `getBotModel`/`updateBotModel`/`checkBotModel`/`listRoutines`/`pauseRoutine`/`resumeRoutine`/`checkRoutine`，`mobile/src/business/routine-schedule.ts` 提供显示格式化，`mobile/src/chat/useChatSession.ts` 增加 `onRoutineChanged` 回调，`mobile/src/screens/ChatScreen.tsx` 顶栏胶囊为属性入口并挂载原生 `BotPropertiesScreen`（`useBotProperties` 状态与 Web 同语义；群成员名录上提到 ChatScreen 与 `@` 选择共用）；`npm --prefix mobile test -- --runInBand` 与 `npm --prefix mobile run typecheck` 通过，回归入口见 §5 | 仅 Jest 渲染的自动化验证：未构建或安装 APK/iOS 产物，未在 Android/iOS 真机或模拟器核对触控区、软键盘与安全区避让、硬件返回键及深浅色主题下的实际呈现，未用真实云切换既有 Bot 的模型或启停定时任务 |
| Android 返回导航（Issue #129，2026-12-28） | `mobile/App.tsx` 已配置态设置页拦截返回并回主界面，`mobile/src/screens/HomeScreen.tsx` 在创建 Bot / 新建群聊子页拦截返回（创建页的内联模型下拉经 `CreateBotScreen.dismissPickerRef` 先行关闭），`mobile/src/screens/ChatScreen.tsx` 按成员管理（保存中不关闭，经 `GroupMembersScreen.onBusyChange` 上报）→ 属性面板 → Composer 内联浮层（经 `Composer.dismissPopoverRef`）→ 返回主界面的顺序处理，`mobile/app.json` 显式 `android.predictiveBackGestureEnabled: false`；任意时刻至多一个 `BackHandler` 监听，仅主界面本体与启动/未配置页交由系统退出；`npm --prefix mobile test -- --runInBand` 与 `npm --prefix mobile run typecheck` 通过，回归入口见 §5 | 仅 Jest 渲染的自动化验证：未构建或安装 APK，未在 Android 真机核对边缘右滑手势、Android 16 预测性返回关闭后的实际表现及各 ROM 的手势导航差异 |
| Android 应用内更新 | D405 纯逻辑核心（#11/PR #20）+ D407 原生适配与 UI 接线（#27/PR #36）+ Issue #56 更新源改造（PR #71，merge `dc996d9`）均已合入；2026-12-13 QA 真实网络匿名取证与真实控制器链路 11/11 PASS（github.com 三跳零 REST 配额、真实 APK SHA-256 与证书 pin 实算一致、篡改/pin 缺失 fail-closed），归档复核 mobile 439、desktop 240（含发布门禁 60）与 typecheck 通过，见 [Issue #56 切片交付记录](./features/2026-12-13-issue56-android-update-github-source.md) | Android 真机全链路（检查→下载→校验→安装 intent→覆盖安装→冷启动只读恢复）未执行，expo 原生适配器未在真机运行；新形态清单端到端待下一个 `v*` tag Release 产出后补测；403 限流现场未直接复现（差分证据支撑）；旧客户端对新清单 fail-closed 需一次性手动升级未实测；D406 里程碑 B 与 [D407 真机验收](./plans/deployment/2026-12-07-D407-android-update-native-ui.md)仍待 |

### 待补证据的定位

- 原生 App/transport 接入依赖、现授权范围及 Android/iOS 分别验收见 [移动功能文档](./features/2026-11-29-android-ios.md)。
- Android 手动打包工作流的 CI 状态见仓库 GitHub Actions 中 `.github/workflows/package-android.yml` 的运行记录，CI 产物与真机安装不替代完整交互与真实云验收。
