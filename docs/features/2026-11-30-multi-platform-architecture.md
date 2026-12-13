# 2026-11-30 服务器版与独立客户端架构

日期：2026-11-30。文档更新：2026-12-02。Windows 独立客户端已合入主分支，共用核心、桌面 IPC、固定运行时和密文凭据已有源码及验证。Android 已补齐 Expo 入口、App 内业务层与原生适配；130 项移动测试、类型检查和 Release APK 构建通过（debug keystore 签名），已在 Android 16 手机覆盖安装并验证启动闪退修复。可见界面交互、完整云聊天及其它原生平台未验；本次用户批准 Android 提交、合并与功能工作树清理，不授权推送或发布。

## 1. 决策与范围

同时保留两类产品形态，而不是以客户端取代服务器版：

- **服务器版**：保留现有 Web 前端与 Node BFF 后端，支持本地及服务器部署。浏览器只访问 BFF，BFF 访问 QCA 并保存凭据与业务缓存；不改成纯静态直连云端，也不降为仅供开发的工具。
- **独立客户端**：Windows/macOS 使用 Electron 的受信任业务层，Android/iOS 使用 App 内业务层；各自访问 QCA、维护自己的缓存与凭据，不依赖服务器版、电脑配对或 Relay。
- **复用方式**：共用平台无关的业务逻辑与归一化语义，分别适配 HTTP、桌面 IPC、原生网络、存储及生命周期；共用代码不等于共用进程、凭据、数据库或操作锁。

2026-11-30 架构讨论仅编写文档。2026-12-01 的独立 Windows 功能分支按用户另行批准开始开发，允许实现 IPC、系统保护凭据和桌面打包；服务器版接口、存储及部署配置保持不变，不读取或迁移现有用户凭据与缓存。开发批准不等于提交、合并、安装、真实云访问或发布授权。

### 文档适用边界

- 本文维护产品形态、跨平台分层与目标平台适配决策；桌面和移动的功能/平台要求分别见[桌面端](./2026-11-29-desktop.md)、[Android/iOS](./2026-11-29-android-ios.md)。
- [api-contract.md](../api-contract.md)仍是 HTTP/SSE 格式唯一来源。本轮不增加端点、不改字段或事件、不升级契约版本；客户端复用其中的归一化对象、错误及事件语义，不复制另一份字段表，也不把 IPC 或 App 内调用伪装成 HTTP。
- 各功能文档的业务规则继续适用。其 Express、响应头、Node SQLite 驱动和后端明文凭据等运行时描述保留用于现有服务器版；客户端目标的运行位置、凭据保护和平台适配以本文为准，不据此改变服务器版。
- 源码定位和历史证据仍见[共享业务核心](../core.md)、[服务器版](../server.md)、[Web 前端](../web.md)、[桌面端](../desktop.md)、[移动端](../mobile.md)。目标不能冒充当前实现或历史验收结果。

## 2. 当前实现与目标对照

| 产品/平台 | 当前实现 | 已确定的目标 | 业务缓存位置 |
|---|---|---|---|
| 服务器版 Web | React/Vite 经 HTTP/SSE 访问 Node BFF；Docker 中 nginx 转发 `/api` | 保留该前后端架构与现有 HTTP/SSE 行为 | BFF 管理的 SQLite；容器仍仅 server 挂载缓存卷 |
| Windows | 功能分支使用 Electron 内可信业务、固定 IPC 和只提供静态资源的服务；已构建目录包，普通目录同字节包的可见 GUI 启动通过 | Electron 界面经受限 IPC 访问 App 内受信任业务层，由其访问 QCA | 应用 `userData/client-v1/cache/pats` 下的 SQLite |
| macOS | 共用桌面源码已改为 IPC；未构建或运行 macOS，不能使用 Windows 证据替代 | 与 Windows 共用逻辑，独立适配运行时、凭据与签名 | 目标为应用私有数据目录；平台行为未验收 |
| Android | 已有 Expo 入口、App 内业务层与原生适配；130 项测试、类型检查和 Release APK 构建通过，Android 16 真机覆盖安装与启动闪退修复已核对；完整界面与云聊天未验 | 原生界面调用 App 内业务层，经原生网络访问 QCA | App 私有数据目录中的 SQLite（`expo-sqlite`，PAT 命名空间） |
| iOS | 与 Android 共用移动表现层和业务层源码；工程链路配置切片已合入（Issue #24/PR #47，见[切片交付记录](./2026-12-13-issue24-ios-app-link-slice.md)），原生构建与真机验收未执行 | 同一移动业务层，独立适配 iOS 生命周期、凭据、签名 | App 私有数据目录中的 SQLite |

服务器版依赖与装配见[server/package.json](../../server/package.json)、[app.mjs](../../server/app.mjs)和[共用 runtime](../../server/runtime.mjs)；桌面启动见[main.mjs](../../desktop/src/main.mjs)、[桌面 runtime](../../desktop/src/runtime.mjs)及[IPC](../../desktop/src/ipc.mjs)；移动现状见[mobile/package.json](../../mobile/package.json)。源码接入不等于各平台完成验收。

## 3. 共用业务核心与适配边界

目标依赖方向为：界面调用业务操作入口，业务核心通过注入的平台能力访问 QCA、业务缓存和凭据存储。服务器版入口是 BFF，桌面入口是受限 IPC，移动入口是 App 内调用；界面不直接解析原始云对象、操作数据库或读取已保存 PAT。

### 3.1 共用业务职责

- PAT 候选验证、首次同步、激活、只读启动恢复、主动断开及配置切换隔离。
- Bot 列表、创建、默认模型/上下文、头像、固定提示词、自动欢迎、分组、重命名及归档。
- Session 查询复用、显式开始、历史分页、发送、取消及结果未知时的只读核对。
- 云资源/消息归一化、完整事件 ID、增量与最终消息处理、恢复游标、去重和缓存准入。
- 操作 ID、revision/changeId、缓存 generation、资源归档与在途操作守卫；错误脱敏、缓存告警及限流处理。

共用纯业务入口为[server/runtime.mjs](../../server/runtime.mjs)，流解析和订阅循环为[server/stream.mjs](../../server/stream.mjs)，复用 Bot/Session/sync/QCA/config 与格式/默认值模块。模块实体保持在 `server/` 内以兼容现有 Docker `*.mjs` 构建上下文；纯核心测试禁止其导入 Node 或 HTTP 适配。2026-12-01 起凭据适配接口允许返回 Promise（Node/桌面同步实现行为不变），业务缓存投影抽取为纯 [cache-shape.mjs](../../server/cache-shape.mjs)；移动端由 [sqlite-cache.ts](../../mobile/src/business/sqlite-cache.ts) 与 [credentials.ts](../../mobile/src/business/credentials.ts) 提供 `expo-sqlite`/`expo-secure-store` 适配，`expo-secure-store` 的异步删除是核心改为异步凭据接口的原因。

### 3.2 平台职责

| 适配职责 | 服务器版 | Windows/macOS | Android/iOS |
|---|---|---|---|
| 操作入口 | 现有 Express 路由与 HTTP/SSE | 固定业务方法与受控流事件的 IPC | App 内业务调用与订阅 |
| 云网络 | 现有 Node fetch | 受信任业务层网络实现 | 原生 `expo/fetch` |
| 业务缓存 | 现有 Node SQLite 与 server-only 目录 | 兼容 Electron 实际运行时的 SQLite 适配 | `expo-sqlite` 适配 |
| 凭据 | 现有单例明文保存，行为不变 | `safeStorage` 保护的本地密文，由受信任业务层管理 | `expo-secure-store`，不进入普通消息库 |
| 生命周期 | HTTP 连接、服务启动与退出 | 窗口、订阅、应用启动与退出 | 前后台、网络切换、系统挂起与进程重启 |

业务核心不得依赖 Express 的 req/res、Electron、DOM、React/RN 组件、`node:fs`、`node:sqlite`、Node Buffer 或进程环境变量。网络、存储、哈希/UUID 等平台能力在运行时适配边界提供；不以弱随机数、弱哈希或静默兼容分支掩盖缺失能力。

现有同步 SQLite 调用、凭据保存以及 HTTP 连接清理不能简单替换驱动：异步适配必须保留事务边界和失败语义，尤其在每次异步等待后重新检查配置代次，避免旧请求写入新配置或旧候选覆盖新凭据。网络等待不得进入数据库事务。

2026-12-01 功能分支新增纯 `runtime/stream/validation` 模块，平台由参数注入网络、缓存、凭据、UUID 和 SHA-256。桌面 ASAR 保留 `desktop/src` 与白名单 `server` 模块的相对结构，不带服务器 HTTP 入口、Express 或外部 Node。服务器与客户端分别维护独立 fixture 验证共同语义，不用同一份期望生成器证明一致。

## 4. 服务器部署版本保持不变

- 保留现有 `server/` 与 `web/` 产品职责及可运行入口；未来抽取业务核心也不得移除 BFF 或改变现有浏览器调用方式。
- 保留 `/api` 原路径、既有 HTTP/SSE 契约、错误映射、revision 检查、来源白名单、写请求标记及 SSE 代理行为。浏览器不设置云 PAT 认证头、不持久化或回填 PAT，不读取服务器数据库。
- 保留当前凭据存储与删除行为，不因客户端改用系统安全存储而修改服务器版的已批准明文策略；安全边界见[凭据持久化](./2026-11-29-credential-storage.md)。
- 保留缓存目录、Compose 端口/卷、镜像构建与 server-only 挂载边界，详见[本地运行与 Docker](./2026-11-29-local-docker.md)。本轮不修改 Compose、Dockerfile、nginx 或白名单。
- “需要服务器部署版”不表示已完成公网访问、多用户认证或账号隔离。当前 BFF 是单个活跃 PAT 的本地访问设计；公网入口、访问认证、TLS、域名/来源政策或多用户改造须另行评审与授权，不通过取消校验实现部署。

## 5. Windows/macOS 独立桌面客户端

### 5.1 运行方式

Electron 保留现有 React 界面，业务由主进程侧的受信任层统一管理，通过固定的 IPC 操作和事件订阅向 renderer 提供归一化结果。renderer 不导入服务端/Node 模块，不直接访问 QCA、文件、SQLite 或已保存凭据。

目标不再启动独立 Node HTTP BFF，不依赖 `4000` 业务端口。现有静态资源服务可在迁移期保留为界面加载方式，但不能继续承担隐藏的业务代理；是否取消静态端口属于后续独立决策，不在本轮顺带更改。

Windows 功能分支不再复制外部 Node 或启动 BFF。Electron 45.5.0 的内置 Node 24.22.3 在 Node 模式下通过 SQLite、fetch/流、取消及包内业务加载检查；早期原生 `0x80000003` 已定位为源目录继承 Low 强制完整性标签。用户批准后，运行时固定到 `%LOCALAPPDATA%/QoderBot/runtime` 的精确版本目录，真实主进程 SQLite/DPAPI 与可见 GUI 测试通过，详见[桌面测试说明](./2026-11-29-desktop.md#固定运行时与后续测试)。没有改权限、Token、完整性标签或沙箱，不以 Node 模式代替 GUI，也不保留 HTTP BFF 冒充迁移完成。

### 5.2 IPC 与生命周期

- 保留 `contextIsolation:true`、`sandbox:true`、`nodeIntegration:false`，限制导航、新窗口与权限，不为迁移放宽 renderer 安全边界。
- 一项业务能力对应受限方法；校验调用窗口/来源和参数。不暴露原始 ipcRenderer、任意频道、任意 URL、文件路径、SQL、shell 或读取凭据接口。
- 流事件只携带归一化业务数据，不把 Electron 事件对象、原始云响应或 PAT 交给 renderer。订阅具有 owner/revision/Session 归属，切换、卸载和退出时注销，限制积压并保持事件顺序。
- IPC 不传递原始 AbortSignal；受信任层管理在途操作和 controller，使用明确的取消/注销操作处理生命周期。取消本地读取与取消云任务是两种操作，不能混用。
- 普通退出关闭本地流和数据库，保留凭据及缓存；重启先只读验证与同步再激活。Windows 关闭窗口与 macOS 保留应用进程的行为按平台分别验收。

### 5.3 凭据与用户数据

目标 PAT 由受信任业务层使用 Electron `safeStorage` 加密后持久化，密文与普通业务缓存分开，保留在应用用户数据目录；不把解密能力或已保存 PAT 暴露给界面。Windows 采用系统 DPAPI，macOS 采用 Keychain 支持，实际 API 可用性和签名行为按所用 Electron 版本验证。

存储不可用、写入或删除失败时脱敏报错，不回退明文、不伪报断开成功。系统保护不等于抵御所有同用户进程、已受控设备或内存读取；业务 SQLite 也不因此自动加密。

旧桌面数据含明文凭据。新客户端使用独立 `userData/client-v1` 命名空间：密文位于 `secure/pat.bin`，业务库位于 `cache/pats`；不读取、迁移、删除或重命名旧数据库。升级迁移须另获用户数据授权并说明失败保留与回滚；服务器版凭据策略不变。

## 6. Android/iOS 独立原生客户端

### 6.1 应用与能力

沿用 Expo/React Native 表现层，后续补齐应用入口、业务操作 owner、原生网络、SQLite 和凭据适配；不嵌入 Express 或 Node HTTP 服务，不连接电脑 localhost，不以配对、Relay 或依赖服务器版代替独立运行。

业务网络通过 `expo/fetch` 消费 JSON 与逐块响应，流解析、归一化和状态核对由业务层负责。现有依赖对应的[FetchResponse 实现](https://github.com/expo/expo/blob/expo@58.1.0/packages/expo/src/winter/fetch/FetchResponse.ts)提供原生流式读取基础，但源码证据不能替代 Android/iOS 真机的增量、断流、取消和网络切换测试，也不能泛化为所有 global fetch 实现都相同。

业务缓存采用 `expo-sqlite`，在 App 私有数据目录保存；优先使用不阻塞界面的数据库调用，明确事务所有者，避免无关异步写入混入同步事务。不能把服务器 Node SQLite 代码原样导入 RN。

PAT 采用 `expo-secure-store`，Android/iOS 使用各自系统保护机制。该能力用于小型凭据，不是聊天记录存储；写入容量、设备锁定、备份/恢复、卸载重装及 iOS 签名/Keychain 行为须按平台验证。失败不回退 AsyncStorage、普通 SQLite 或仅内存激活；不增加生物识别开关等未要求的功能。

### 6.2 前后台与恢复

- 前台完成配置、Bot 管理、分页历史、至少两轮聊天、流式回复、真实取消确认及同 Session 继续。
- 进入后台后不承诺 SSE 常驻；不为常驻引入前台保活服务、后台权限或推送服务。系统挂起/杀进程不等于停止云任务。
- 返回前台时核对配置代次、云 Session/归档状态与已确认历史，补齐缺失消息，再恢复订阅与发送守卫。保持增量事件与完整事件的游标语义，不把部分增量 ID 当成已确认完整消息。
- 进程重启遵守只读恢复，不自动创建 Agent/Session、不发送欢迎或普通消息、不取消/归档。启动未验证或失效凭据不展示缓存为有效业务数据；不新增离线启动解锁。
- 旋转、键盘避让、安全区、字体缩放、长按/触控目标分别验证；不以 Web 响应式截图或另一系统结果代替原生验收。

### 6.3 独立平台要求

| 平台 | 实施与验收条件 | 必须单独取得的证据 |
|---|---|---|
| Android | Android SDK、可用设备/模拟器及原生构建条件 | 安装启动、前台增量与取消、Wi-Fi/移动网络切换、后台/杀进程恢复、缓存与凭据生命周期、电脑和服务器版关闭后仍可用 |
| iOS | macOS/Xcode、设备或模拟器与对应签名条件 | 安装启动、Keychain/应用升级行为、后台挂起与进程重启、流恢复、键盘/安全区/字体、电脑和服务器版关闭后仍可用 |

设备条件、签名、安装、真实云操作与发布分别取得授权。当前移动包没有完整入口或这些适配，不编造尚不存在的启动、打包、签名命令，不以组件测试标记独立客户端完成。

## 7. 缓存、凭据与多设备一致性

### 7.1 每端持久化

各设备独立保存缓存，服务器版保存服务器缓存；彼此不共享 SQLite 文件，也不通过复制数据库同步。云端仍是 Bot、Session 与最终消息的权威，清理本地缓存不等于删除云资源，允许按业务准入重新同步。

保留[缓存同步](./2026-11-29-cache-sync.md)的业务规则：每个规范化 PAT 使用独立缓存命名空间，不把同账号不同 PAT 自动合并；保存已确认的归一化资源、完整消息和分页信息，不保存 PAT、增量草稿、未确认发送或进程锁。指纹不是认证，也不是加密，不能向界面或日志暴露。

连接/重启必须先验证并完整同步元数据；运行期云优先，仅临时故障对当前已验证配置提供明确标记的只读缓存。权限/资源失效不回退，缓存不能证明发送可用、任务停止或归档成功；不增加离线发送、排队或自动重发结果未知写操作。

### 7.2 凭据生命周期

普通退出保留当前已验证凭据；主动断开或当前有效 PAT 的失效处理按既有规则删除本端凭据、清视图、关闭库并保留业务文件/云资源。删除失败不能显示成功。候选失败或旧请求迟到不能清除当前新凭据。

安全存储的可用性、容量、锁定与备份/卸载行为不是跨平台统一保证；不能以“卸载必然删除凭据”代替主动断开。系统恢复出的凭据与缓存也必须重新验证，不自动启用旧配置。密文与系统安全存储不保证历史备份安全擦除。

### 7.3 跨端访问同一云资源

- 多端通过 QCA 同步同一资源，各端 revision、generation、锁与在途状态仅在本端有效。
- 分组/名称更新保留云版本冲突与未知结果核对，归档/取消/发送以云状态和确认结果为准，不用本地锁宣称跨设备互斥。
- 必须验证两端同时访问同一 Session、发送与取消交错、运行中更新名称/分组，以及归档后另一端恢复；云接口的原子性与并发保证不能由本地代码推定。
- 不额外建立客户端间同步服务器、分布式锁或消息转发链路；遇到无法满足的云并发边界先报告并调整方案，不擅自扩展业务。

## 8. 实施拆分与验证门槛

下表是后续实施顺序及通过信号，不是本轮执行清单或实施授权。

| 阶段 | 交付边界 | 进入下一阶段的验证信号 |
|---|---|---|
| 1. 抽取共用核心 | 分离平台依赖，由现有 BFF 接入，服务器版不改对外行为 | 受影响 server/Web 全量验证与 build；HTTP/SSE 独立 fixture；实际浏览器配置、聊天、取消与异常路径不回归；具备条件和授权时另验 Docker |
| 2. Windows/macOS 桌面接入 | 用受限 IPC 接入业务层，替代独立 HTTP BFF；先验证运行时与凭据，再迁移业务 | IPC 来源/参数/订阅清理与凭据泄露检查；无业务 BFF 依赖；两系统各自安装、聊天闭环、缓存/重启恢复和视觉验收 |
| 3. Android 接入 | 补完整原生入口及网络、SQLite、安全存储、生命周期适配 | 合成故障与配置交错覆盖；真机独立聊天、取消、网络/后台/杀进程恢复；不依赖电脑或服务器版 |
| 4. iOS 接入 | 复用移动业务逻辑并适配系统差异 | iOS 独立安装与签名证据、凭据生命周期、前后台恢复、聊天闭环及原生视觉，不复用 Android 通过结论 |
| 5. 跨产品回归 | 同时保留服务器版与四个平台客户端 | 服务器版 HTTP/SSE/部署不回归；多端同资源交错操作、云冲突/未知结果、凭据与数据库互不污染 |

各阶段按失败测试、确认失败、最小实现、确认通过推进，再运行受影响模块完整验证；用户审阅结果后决定是否合并。真实云测试需要指定资源及费用范围；缺 Docker、SDK、设备、macOS/Xcode、签名或运行环境时如实标记未验证，不降低产品完成标准。

## 9. 本轮文档检查与证据边界

2026-11-30 文档轮只核对架构。2026-12-01 Windows 功能分支已运行服务器/Web/桌面自动测试、模拟 IPC 整链路聊天、目录包构建及包内 Electron Node 模式检查；早期 Windows 原生失败已定位并通过普通目录运行时修复，真实可见 GUI、系统加密和 SQLite 检查通过；固定缓存、测试命令及生成证据在桌面功能文档记录。未安装、未签名或发布，未访问真实云，未运行 Docker、macOS 或移动真机。

2026-12-01 Android 功能分支运行了移动 127 项 jest 合成测试、TypeScript 检查和 `expo export --platform android --no-bytecode`（792 模块、1.3 MB JS）；Hermes 字节码生成因 Windows 临时目录写入权限被拒绝，未绕过。随后安装了 JDK 17/Android SDK 并执行 `expo prebuild` 与 Gradle `assembleRelease`，产物为 `mobile/build/android/QoderBot-0.1.0-release.apk`（debug keystore 签名，含 Hermes 字节码与四种 ABI），已通过 `apksigner`/`aapt2` 静态校验；未安装到设备，未读写真实用户凭据/缓存，未访问真实云。合成适配测试、JS 打包与 APK 构建均不等于 Android 原生验收，iOS 未运行。

以下参考仅支持方案选型，具体接口仍须按实际安装版本核验；Electron 文档查询未提供当前项目版本的精确索引，不能据最新版文档直接采用新 API：

- [Electron context isolation](https://github.com/electron/electron/blob/main/docs/tutorial/context-isolation.md)、[Electron security](https://github.com/electron/electron/blob/main/docs/tutorial/security.md)、[safeStorage](https://github.com/electron/electron/blob/main/docs/api/safe-storage.md)。
- [Expo 原生凭据存储说明](https://github.com/expo/expo/blob/expo@58.1.0/docs/pages/guides/authentication.mdx)、[Expo SQLite 适配说明](https://github.com/expo/expo/blob/expo@58.1.0/packages/expo-sqlite/skills/expo-sqlite/SKILL.md)。
- QCA 的认证、资源、分页及流文档沿用[开发指引](../../AGENTS.md#参考依据)中的入口。本轮没有以真实云请求验证跨设备并发或恢复行为。
