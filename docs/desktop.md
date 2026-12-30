# 桌面端开发与验收

## 1. 职责与权威来源

- Windows/macOS 的未来视觉与交互规范见 [QoderBot 跨平台设计系统](./design-system.md) 和 [设计 Token](./design-tokens.json)。共用 React 表现层负责主题与组件视觉，桌面壳提供窗口与平台适配。

- 产品总览、全局安全/授权约束与命令见 [AGENTS.md](../AGENTS.md)，功能索引见 [功能点索引](./features.md)。具体功能目标、行为及验收以 [桌面端功能文档](./features/2026-11-29-desktop.md) 为唯一来源；本文件仅保留桌面实施要点、源码/回归定位及日期证据。
- 跨平台边界见[服务器版与独立客户端架构](./features/2026-11-30-multi-platform-architecture.md)。桌面独立客户端以受限 IPC 访问 Electron 内受信任业务层，不依赖服务器版或电脑。
- 业务核心与 HTTP/SSE 契约分别见[共享业务核心](./core.md)、[接口契约](./api-contract.md)；桌面不走 HTTP 契约，IPC 字段表不在其它文档维护副本。
- [desktop/package.json](../desktop/package.json) 是 Electron 壳；界面由 [web](../web/) 构建产物承载，实施要点见[Web 前端](./web.md)。
- 参考资产使用约束与生成产物纪律见 [AGENTS.md](../AGENTS.md#开发规范)。

## 2. 桌面壳与受信任业务层

2026-12-01 的 Windows 功能分支已替换独立 BFF；工作区 Low 标签导致的原生启动失败已通过固定普通目录运行时解决，真实可见 GUI 和系统保护存储有通过证据。不把启动通过当作安装、真实云或全部平台完成。

- [main.mjs](../desktop/src/main.mjs) 装配窗口和生命周期，[runtime.mjs](../desktop/src/runtime.mjs) 注入 Node 网络、SQLite 与密码学适配，[ipc.mjs](../desktop/src/ipc.mjs) 校验合法主窗口、主 frame、静态 origin 和固定方法参数；[preload.cjs](../desktop/src/preload.cjs) 仅暴露具名业务入口和受控订阅，不暴露原始 IPC、文件、SQL、shell 或读取 PAT。
- 主窗口保持 `contextIsolation:true`、`sandbox:true`、`nodeIntegration:false`；[http.mjs](../desktop/src/http.mjs) 只提供静态资源，拒绝所有 `/api`，CSP 禁止 renderer 直接网络请求和 frame。
- 业务操作字段必须三处同步：`desktop/src/ipc.mjs` 的 `BUSINESS` 白名单（声明允许字段并逐字段做类型校验，多余字段直接判非法）、[server/runtime.mjs](../server/runtime.mjs) 中该方法的 operations 实现与 fields 字段表、[web/src/desktop-transport.js](../web/src/desktop-transport.js) 与 [web/src/api.js](../web/src/api.js) 的传输分流。只改服务端会让桌面调用在 IPC 校验层被拒，只改白名单则共享核心仍按旧签名处理。2026-12-08 C019（Issue #29）按此同步新增 `getTimeline:['botId','page']`（Bot 级合并时间线），打包白名单 `prepare-runtime.mjs` 同步纳入 `timeline-service`。
- `desktop/src/ipc.mjs` 另有 `FRAME_LIMIT=1MiB` 的单帧上限，大体积二进制不应直接进 IPC 帧；附件经 `stageAttachment` 分块暂存通道传输（≤1MiB/块、严格顺序、单附件与全局 100MB 预算、≤32 暂存请求、120s 超时、abort/revision 切换/窗口销毁/close 清理）。
- 流以 owner/revision/Session 隔离，逐帧 ACK、有界积压及期限控制；注销只取消本地读取，不调用云取消。
- 纯核心模块位置受镜像构建上下文约束：跨端共享的纯模块必须放在 `server/` 目录根，桌面端只打包纯模块与缓存适配，不包含 HTTP BFF 与外部 Node；边界由 [core-boundary.test.mjs](../server/test/core-boundary.test.mjs) 守护。

## 3. 凭据与用户数据

- [credentials.mjs](../desktop/src/credentials.mjs) 将 safeStorage 密文原子保存到 `userData/client-v1/secure/pat.bin`；业务库位于 `userData/client-v1/cache/pats`。
- 不读取、迁移或删除旧明文库；加密不可用不降级明文。桌面目标采用系统保护存储，与服务器版已批准的明文存储策略不同，适配与迁移按跨平台架构文档执行。
- 凭据生命周期、缓存与多设备一致性见[架构 §7](./features/2026-11-30-multi-platform-architecture.md#7-缓存凭据与多设备一致性)。

## 4. 运行时准备与打包

- [prepare-runtime.mjs](../desktop/scripts/prepare-runtime.mjs) 生成 frontend、白名单业务模块和 manifest，不再复制外部 Node/Express/服务器入口。ASAR 保留 `desktop/src` 与 `server` 的相对结构；开发和包内入口分别是 `src/main.mjs`、`desktop/src/main.mjs`。`pack`/`dist` 仍使用 `--publish never`。
- [electron-runtime.mjs](../desktop/scripts/electron-runtime.mjs) 将精确版本运行时固定到普通应用缓存，[start.mjs](../desktop/scripts/start.mjs) 供 npm 默认启动；不改源目录权限、不回退 Low 目录中的 exe。缓存校验与测试方式见桌面功能文档。

## 5. 回归入口与证据

桌面运行层测试位于 [desktop/test](../desktop/test/)：

- [runtime.integration.mjs](../desktop/test/runtime.integration.mjs) 使用真实缓存运行时验证主进程加密与业务装配。
- [startup.smoke.mjs](../desktop/test/startup.smoke.mjs) 使用普通目录中的同字节实际目录包验证主进程与可见 GUI，并生成 JSON/截图证据。
- 包内集成 [package.integration.mjs](../desktop/test/package.integration.mjs) 与 GUI 烟测分别由 manifest 的 `test:package`/`test:startup` 定位。
- 新建 Bot 模型选择桥接回归（Issue #122）[ipc.test.mjs](../desktop/test/ipc.test.mjs)（`listModels` 零输入字段与 revision 校验、`createBot.modelId` 经共享 `validateModelId` 校验且非法值与原始覆盖字段不触达运行时、含私密键的目录结果被拦截、abort/窗口销毁/配置变更中止在途目录请求）与 [preload.test.mjs](../desktop/test/preload.test.mjs)（`listModels` 具名方法、方法表与 IPC 通道精确一致）。
- 新建 Bot 模型选择全链路回归（Issue #122）[ipc-models.test.mjs](../desktop/test/ipc-models.test.mjs)：沙箱加载真实 `preload.cjs` → 真实业务 IPC → 真实共享运行时 → 模拟 QCA，中间无桩。断言界面选定的非默认模型 id 与 1000000 档位（无 1M 时取该模型最大档位）确实写入上游 `POST /agents`，省略 `modelId` 走默认模型，未知/禁用/按显示名匹配的 id 报 `MODEL_UNAVAILABLE` 且 Agent 写入为零，非法 `modelId` 与原始覆盖字段在桥接层拒绝且上游调用为零；win32 与 darwin 两个平台标记各跑一遍。
- 顶部 Bot 属性入口桥接回归（Issue #127）[ipc.test.mjs](../desktop/test/ipc.test.mjs)（`getBotModel` 零额外字段、`updateBotModel`/`checkBotModel` 的 `modelId` 为必填且经共享 `validateModelId` 校验，省略、非法或携带原始上游字段均以 `INVALID_INPUT` 拒绝且不触达运行时；`createBot` 省略 `modelId` 保持兼容；revision 不符的应答与含私密键的结果被拦截）与 [preload.test.mjs](../desktop/test/preload.test.mjs)（三个具名方法进入冻结桥接表，方法表与 IPC 通道精确一致）。
- 顶部 Bot 属性入口全链路回归（Issue #127）[ipc-models.test.mjs](../desktop/test/ipc-models.test.mjs)：真实 `preload.cjs` → 真实业务 IPC → 真实共享运行时 → 模拟 QCA。既有单聊 Bot 经桥接读取当前模型、切换模型（Agent 仅写一次且只含 `model` 与 `version`，最老可用 Session 经 beta 头热更新一次，返回 `sessionSync.status`），随后只读确认不再写入；非法 `modelId` 与原始覆盖字段在桥接层拒绝且上游调用为零。界面侧经真实 App + 真实 preload + 真实 IPC 的渲染回归见 [Web 前端](./web.md) 的 [desktop-properties.test.jsx](../web/src/test/desktop-properties.test.jsx)。
- 群聊受限桥接回归 [ipc-group.test.mjs](../desktop/test/ipc-group.test.mjs)（vm 真实 preload → 真实 IPC handler 全链路）与 [preload.test.mjs](../desktop/test/preload.test.mjs)（具名方法表与 IPC 注册通道防漂移断言）；Windows 真实窗口群聊端到端验收已由 C162 交付，见 [C162 归档](./features/2026-12-15-C162-group-chat-windows.md)。
- 群聊拼接头像全链路回归（Issue #136）[ipc-group.test.mjs](../desktop/test/ipc-group.test.mjs)：沙箱加载真实 `preload.cjs`（`DOMContentLoaded` 后写入 `dataset.platform` 与 darwin 专属 `dataset.mac`）→ 真实业务 IPC → 真实共享运行时 → 模拟 QCA，win32 与 darwin 各跑一遍。断言省略 `avatar` 创建群聊成功且上游 `POST /agents` 写入默认 description、旧客户端传入的合法 `avatar` 被忽略、非法 `avatar` 与缺省 `avatar` 的 `createBot` 被桥接拒绝且上游调用为零、`getGroupMembers`（含已归档成员的真实头像）与 `updateGroupMembers`（仅写名录，不改写 description）的成员头像经 IPC 应答原样返回。本 Issue 桌面端零生产代码改动：界面产物由 `web/dist` 提供，拼接头像本身与无 `avatar` 提交由 Issue #134（PR #135）交付。
  界面侧全链路回归见 [Web 前端](./web.md) 的 [desktop-group-avatar.test.jsx](../web/src/test/desktop-group-avatar.test.jsx)：真实 Web App + 真实 preload + 真实 IPC + 真实共享运行时 + 模拟 QCA，渲染进程 `fetch` 被禁用以证明零 HTTP 回退。
- 几何头像全链路回归（Issue #147）界面侧见 [Web 前端](./web.md) 的 [desktop-bot-avatar.test.jsx](../web/src/test/desktop-bot-avatar.test.jsx)：真实 Web App + 真实 preload + 真实 IPC + 真实共享运行时 + 模拟 QCA，win32 与 darwin 平台标记各一遍，渲染进程 `fetch` 被禁用以证明零 HTTP 回退。既有单聊 Bot（默认 `star/blue`、带白色额前卷线的 `squircle/black`、极光渐变 `gem/aurora`）在侧栏展开与折叠轨、顶栏胶囊、开始会话页与属性面板中的头像与共享源逐字符一致；「新建 Bot」弹窗的选择器渲染 20 款几何造型（含几何轮廓环）与 12 款新配色色块，点选非默认造型与配色后预览实时更新，经真实 IPC `createBot` 写入云端 `{ shape, color, group: null }`，创建完成后侧栏、顶栏胶囊与属性面板即时呈现所选头像，全页面 SVG `id` 全局唯一。本 Issue 桌面端生产代码零改动：`desktop/src/`、`prepare-runtime.mjs` 与 `ipc.mjs` 白名单均未变更，打包时继续由 `prepare-runtime.mjs` 复制含几何头像的 `web/dist`。

包内 Node 模式、模拟 IPC/加密或浏览器证据不能替代真实运行时与 GUI 结果。桌面重建/打包命令与原生测试边界取用 [桌面端功能文档](./features/2026-11-29-desktop.md)。

## 6. 已有证据与未完成项

以下是历史实施记录的整理，**不是本文件编写时重新执行或确认通过**。源码、依赖及契约后续变化需重新验证。

| 范围 | 已有证据与可追溯入口 | 仍需完成/不可外推的边界 |
|---|---|---|
| V2 桌面产物与 GUI | 运行层及包内 Node/后端无凭据启动/API 门禁有通过记录。最新当日产物为 [installable-229/QoderBot Setup 0.1.0.exe](../desktop/build/installable-229/QoderBot%20Setup%200.1.0.exe)，未发布、未安装；旧产物锁定后改用新输出目录，未删旧包或强杀未知进程 | GUI 旧烟测失败仍未恢复；只读诊断显示初始 Low 完整性与 CreateWindowStation 错误 5。未修改 Token/ACL/权限/沙箱或换权限环境绕过；普通用户 GUI、安装、签名、产品图标及 macOS/原生视觉均待验 |
| 新建 Bot 模型选择（Issue #122，2026-12-28） | `desktop/src/ipc.mjs` 与 `desktop/src/preload.cjs` 补齐 `listModels` 与 `createBot.modelId`，Windows/macOS 共用的 Web 新建弹窗启用模型菜单；`desktop/test/ipc.test.mjs`、`desktop/test/preload.test.mjs` 与全链路 `desktop/test/ipc-models.test.mjs` 回归通过，`platform` 与 darwin 的 `data-mac` 标记未改动 | 仅自动化回归：未在真实 Electron 窗口操作模型菜单，未用真实云目录在选择模型后创建 Bot；macOS 原生构建与真机验收未执行 |
| 顶部 Bot 属性入口（Issue #127，2026-12-28） | `desktop/src/ipc.mjs` 与 `desktop/src/preload.cjs` 补齐 `getBotModel`/`updateBotModel`/`checkBotModel`（`modelId` 必填校验收紧，`createBot` 可选语义不变），Windows/macOS 共用 Web 表现层的顶部 Bot 胶囊与右侧属性面板经 `web/src/desktop-transport.js` 的 7 条固定 IPC 路由工作；`desktop/test/ipc.test.mjs`、`desktop/test/preload.test.mjs`、`desktop/test/ipc-models.test.mjs` 回归通过，`dataset.platform` 与 darwin 专属 `dataset.mac` 标记未改动，运行时打包清单无需变更 | 仅自动化回归：未在真实 Electron 窗口操作胶囊、属性面板、窗口宽度切换与 Esc 归还焦点，未用真实云切换既有 Bot 的模型或启停定时任务；macOS 原生构建与真机验收未执行 |
| 群聊拼接头像（Issue #136，2026-12-29） | 桌面端零生产代码改动（`server/`、`web/src/`、`desktop/src/` 与 `prepare-runtime.mjs` 均未变更）；补齐全链路回归 `desktop/test/ipc-group.test.mjs`（真实 preload → 真实 IPC → 真实共享运行时 → 模拟 QCA，win32/darwin 平台标记各一遍）与渲染侧 `web/src/test/desktop-group-avatar.test.jsx`（真实 App 经真实桥接创建无头像群聊，历史群聊在侧栏展开/折叠、顶栏胶囊、属性面板与开始会话页展示成员拼接，成员增删保存后即时更新，单聊 Bot 零退化，零 HTTP 回退） | 仅自动化回归：未在真实 Windows/macOS 窗口与真实云核对拼接头像的实际呈现、多瓦片 SVG 的原生渲染效果及成员管理后的刷新；macOS 原生构建与真机验收未执行 |
| 移动端与桌面端几何头像（Issue #147，2026-12-30） | 桌面端零生产代码改动（`desktop/src/`、`desktop/scripts/`、`server/` 与接口契约均未变更）；补齐渲染侧全链路回归 `web/src/test/desktop-bot-avatar.test.jsx`（真实 preload → 真实 IPC → 真实共享运行时 → 模拟 QCA，win32/darwin 各一遍：既有单聊在侧栏展开/折叠、顶栏胶囊、开始会话页、属性面板渲染几何头像；新建 Bot 弹窗选择器、实时预览、经 IPC 创建及创建后即时呈现；零 HTTP 回退）；`npm --prefix desktop test` 与 `npm --prefix desktop run build` 通过 | 仅自动化回归与打包构建：未在真实 Windows/macOS 窗口、真实云与安装包中核对几何头像（含极光渐变与额前卷线）的实际渲染效果与深色主题呈现；macOS 原生构建与真机验收未执行 |
| 桌面生成产物 | 桌面生成产物与对应生成器由 [prepare-runtime.mjs](../desktop/scripts/prepare-runtime.mjs) 产出，视觉来源与许可见[Web 前端 §8](./web.md#8-视觉来源生成产物与回归v1v2) | 生成文件不手工修改；不更新目标截图掩盖还原差异 |

### 待补证据的定位

- 桌面 GUI/安装、签名与 macOS 平台缺口按上表补证，实施权限取用 [AGENTS.md](../AGENTS.md)。
- Windows/macOS 客户端手动打包工作流与 Android 工作流的 CI 状态见仓库 GitHub Actions 中对应工作流（`.github/workflows/package-windows.yml`、`package-macos.yml`、`package-android.yml`）的运行记录，工作流产物不替代本机安装与 GUI 验收。macOS 平台无关切片见 [Issue #25 切片记录](./features/2026-12-12-issue25-macos-platform-independent-slice.md)。
