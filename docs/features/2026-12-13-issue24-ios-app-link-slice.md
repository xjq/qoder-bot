# 2026-12-13 iOS 独立应用链路配置切片（Issue #24）

- 来源：Issue https://github.com/xjq/qoder-bot/issues/24 （iOS 客户端独立应用链路；已随 PR 合并自动关闭，原生状态 `Done`；无独立 plan 编号，分支 `deployment/issue24-ios-app-link`）
- PR：https://github.com/xjq/qoder-bot/pull/47 （merge commit `5b7672d`，2026-12-13 合入 master）
- 类型：**切片合入**（设计分片中 Linux 可完成的工程链路配置部分；原生构建、签名与真机验收未执行）
- 适用范围：`mobile/` iOS 工程配置与脚本；Android 段、共享核心、App 内业务层、组件、视觉 tokens、`docs/api-contract.md` 零改动
- 人工裁定（2026-12-12，Issue #24 评论）：① 视觉范围收敛为「iOS 渲染当前共享 tokens 无偏差」（本切片视觉 tokens 零改动）；② 先编码，构建验证后续再说

## 实际交付范围

- `mobile/app.json`：新增 `expo.ios` 段——`bundleIdentifier: com.qoderbot.mobile`（采用设计建议值，与 Android 包名一致，随 PR #47 披露定案）、`supportsTablet: false`（iPhone-only，落实设计「不放开 iPad」）；图标复用顶层 `icon`，不新增权限声明、无 ATS 例外；`orientation: portrait` 保持不变，Android 段与 plugins 零改动。
- `mobile/package.json`：新增 `ios`（`expo run:ios`）、`prebuild:ios`（`expo prebuild --platform ios`）、`export:ios`（`expo export --platform ios --output-dir build/export`）三个脚本，与 Android 入口对齐；Android 三脚本原样保留。
- `mobile/src/test/ios-app-config.test.ts`（新增）：配置契约单测 3 用例（iOS 身份/iPhone-only/portrait、iOS 脚本存在且 Android 脚本不变、无额外 iOS 权限面）。
- 生成工程 `mobile/ios/` 按既有 `mobile/.gitignore` 不入库；不手改生成工程，配置变更一律回 `app.json`。

## 行为与边界

- 本切片只交付工程链路配置与预检入口，不证明 iOS 可编译、可安装或可运行；prebuild 成功仅证明工程生成，export 成功仅证明 JS 打包。
- 权限面：无新增 iOS 权限声明；`NSFaceIDUsageDescription` 为既有 expo-secure-store 插件默认声明（PR 前已在 plugins 中），非本切片新增；无相机/麦克风/定位声明。
- ATS：无 `NSExceptionDomains` 例外；`NSAllowsArbitraryLoads=false`、`NSAllowsLocalNetworking=true` 为 Expo 模板默认（开发期本地 Metro 用），非本切片新增。
- 观察项（非缺陷）：`export:ios` 与 `export:android` 共用 `build/export` 输出目录，先后执行互相覆盖，属既有 Android 脚本口径的延续。

## 实现定位

- `mobile/app.json`（`expo.ios` 段）、`mobile/package.json`（`ios`/`prebuild:ios`/`export:ios` 脚本）；契约回归 `mobile/src/test/ios-app-config.test.ts`。

## 测试与验收

- 2026-12-13（Asia/Shanghai），QA（qoder-bot测试），Linux x64，Node v26.3.0，独立 worktree 检出 PR head `5f381ae`。报告见 Issue #24 评论（2026-12-12T17:42:41Z）。
- 结论：**本切片验收范围内全部通过（11/11 PASS）**；CI gate 与 Mobile tests & typecheck 通过（run 49003692802，16 套件 295/295，含新增 3 用例；typecheck 通过）。
- 真实执行：`CI=1 npm --prefix mobile run prebuild:ios` exit=0，生成工程核对 `PRODUCT_BUNDLE_IDENTIFIER=com.qoderbot.mobile`、`TARGETED_DEVICE_FAMILY=1`（仅 iPhone）、仅 Portrait 方向、图标由顶层 `assets/icon.png` 生成；`CI=1 npm --prefix mobile run export:ios` exit=0，824 模块 Hermes bundle 2.3MB（SHA-256 `ae6598c87ea1f5cdf518b0107fc1328bd793efe00d65fe1e59fdaaefd15c67f5`，仅 JS 打包预检）。
- 证据本地留存：`/home/xjq/.qoderwake-cn/data/public-projects/proj_c1d6c2a9/qa-outputs/qoder-bot/20261213-012928/`（npm-ci/prebuild/export/工程核对/哈希日志）；可复核 worktree `qa-worktrees/pr47`。截图不适用（纯工程配置，无 UI 改动）。

## 未验证面与剩余范围

- **iOS 原生编译（CocoaPods/Xcode）与模拟器运行取证**：本切片当时（Linux 环境）未执行；后续已由 D501 交付合入（#83/PR #99，merge `4b89e1c`，真实 CI 构建与产物取证通过，仅待最终态 arm64 runner 全绿复核），见 [D501 切片交付记录](./2026-12-16-D501-ios-simulator-build.md)。
- **真机签名安装与受控分发**：无 Apple 团队/证书与 iOS 真机；`bundleIdentifier` 已定案，但签名身份与分发方式仍待批准；对应候选 plan [D502](../plans/deployment/2026-12-05-D502-ios-distribution.md)。
- **真机完整业务验收**：Issue #24 正文验收清单（真机安装启动、PAT 配置、Bot 创建/欢迎/分组/重命名/归档、历史分页、两轮聊天、打断后同 Session 继续、Wi-Fi/蜂窝切换、后台/前台切换、杀进程恢复、Keychain/SQLite 真机生命周期、电脑与服务器版均关闭时独立可用）全部未验；两轮聊天部分对应候选 plan [D503](../plans/deployment/2026-12-05-D503-ios-native-chat.md)，**超出 D503 两轮聊天范围的其余清单项暂无独立 plan 承接，需后续规划补充或人工裁定扩展 D503**。
- 产物路径/哈希/验收记录回填 `docs/mobile.md` 与移动功能文档：待原生验收产出后执行。
- 本切片不满足 Issue #24 正文的整体完成判定（真机验收），仅满足人工裁定（2026-12-12）授权的本环境配置切片完成判定；Issue 已随 PR 合并关闭，剩余范围由 D501–D503 及后续规划跟踪，不宣称 iOS 已完成原生验收。