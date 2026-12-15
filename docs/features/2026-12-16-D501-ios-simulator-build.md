# 2026-12-16 D501 iOS 模拟器无签名构建流水线与编译取证（Issue #83）

- 来源：Issue https://github.com/xjq/qoder-bot/issues/83 （D501 iOS 模拟器无签名构建流水线与编译取证；已随 PR 合并自动关闭，原生状态 `Done`；plan [D501](../plans/deployment/2026-12-05-D501-ios-build.md)，分支 `deployment/d501-ios-simulator-build`）
- PR：https://github.com/xjq/qoder-bot/pull/99 （merge commit `4b89e1c`，2026-12-15 合入 master）
- 类型：**切片合入**（构建链路、产物取证、编译期修复闭环与回归全部通过；唯一保留项为最终态 `macos-latest`（arm64）全绿运行复核，见「未验证面与剩余范围」）
- 适用范围：仅新增 `.github/workflows/ios-simulator-package.yml`（+198 行）；`app.json`/config plugin/共享核心/`docs/api-contract.md`/Android 脚本与构建/`release.yml` 零改动

## 实际交付范围

- 新增 workflow `iOS Simulator Package`（`.github/workflows/ios-simulator-package.yml`），完全对齐 `mac-package.yml` 模式：`workflow_dispatch` + 可选 `ref` 输入、`permissions: contents: read`、按 ref 并发组、`timeout-minutes: 60`、`runs-on: macos-latest`；不接入正式 `release.yml`。
- 构建链路：整仓 checkout（满足 metro 跨目录 `watchFolders`）→ Node 24（mobile lockfile 缓存）→ 环境取证（Xcode/SDK/CocoaPods 版本）→ `npm --prefix mobile ci` → `CI=1 prebuild:ios`（自动 pod install，缺失时显式补装）→ `xcodebuild -list` 动态解析 workspace/scheme → `xcodebuild -sdk iphonesimulator CODE_SIGNING_ALLOWED=NO FORCE_BUNDLING=1`（Debug）。
- 编译期最小修复：Expo 模板 pbxproj 对 Debug 硬编码 `SKIP_BUNDLING=1`（优先于 FORCE_BUNDLING），经模板自带 `.xcode.env.updates` 钩子 `unset SKIP_BUNDLING`，使模拟器包嵌入 Hermes `main.jsbundle`；生成目录 `mobile/ios/` 继续不入库，零 app.json/插件改动。
- 产物取证内建断言：`lipo` 架构、`Info.plist`（Bundle ID `com.qoderbot.mobile`、`UIDeviceFamily=[1]` 仅 iPhone、仅竖屏、权限面仅 `NSFaceIDUsageDescription`）、Hermes magic、无 `node_modules/server/routes` 目录、zip 与主二进制 SHA-256；取证日志随 artifact `qoderbot-ios-simulator-app` 上传（`if-no-files-found: error`）。
- best-effort 模拟器冷启动烟测（无 Metro、无云出口），runner 无可用 runtime 时如实记录 SKIPPED。

## 行为与边界

- 本片只证明 iOS 模拟器无签名构建链路与包内模块装配，不证明真机签名/安装、真实云聊天或凭据生命周期。
- 失败闭环实录：run 49585866660（`macos-latest` arm64）prebuild→CocoaPods→xcodebuild 全部 success，仅取证步因 `main.jsbundle` 缺失失败 → 定位模板 `SKIP_BUNDLING=1` → `.xcode.env.updates` 修复 → run 49604483331 嵌入成功。
- 取证期间临时偏差（定稿已恢复设计口径）：① 临时 push 触发（`workflow_dispatch` 需文件先存在于默认分支才注册），定稿仅保留 `workflow_dispatch`；② 全绿取证 run 使用 `macos-26-intel`（x64）——`macos-latest`（arm64）池连续 3 次排队约 15 分钟后被平台容量取消，`macos-15-intel` 仅 Xcode 16.4（Swift 6.1 < ExpoModulesJSI 要求 6.2）不可用；定稿已恢复 `macos-latest`，与取证 run 差异仅 runner 标签与触发器（compare 实证）。
- 观察项（非阻塞，QA 记录）：O1 Hermes magic/权限面为取证记录非硬断言（可后续升级为断言）；O2 取证产物基线早于 C028 合入（bundle 无 `qoderbot_vault_ids_v1` 标记，属预期）；O3 `NSAppTransportSecurity` 为 Expo 模板默认非新增权限；O4 `group-chat-ui.test.tsx` 1 例负载下计时性 flaky（复跑全绿，本 PR 对 mobile/ 零改动）。

## 实现定位

- `.github/workflows/ios-simulator-package.yml`（唯一改动文件）；构建源码复用 `mobile/`（`app.json` iOS 段与 `prebuild:ios` 脚本来自 Issue #24/PR #47，metro 跨目录共享核心打包见 `mobile/metro.config.js`）。

## 测试与验收

- 测试报告：Issue #83 / PR #99 评论（2026-12-16，Asia/Shanghai），QA 验收 PR head `5c40e2b`；结论 **PASS（附保留项 A9）**，A1–A8/A10 全 PASS。无 UI 改动，不适用截图取证。
- 真实 CI 构建：run 49604483331 conclusion=success（macOS 26.7.3 / Xcode 26.6 / iphonesimulator26.5 SDK / Node 24.19.0 / CocoaPods 1.17.0）。
- 产物 QA 本地下载独立复核全项一致：zip SHA-256 `a78ca973477b2e11196607d3aec7b58bd4022481cc962d521b7dd54e643f80b6`、主二进制 `011e417328277548976d4661d4cfc984b5d0ae04cc88d99e9dd09e0b772e4f67`；universal fat（x86_64+arm64）、`CFBundleSupportedPlatforms=[iPhoneSimulator]`、Bundle ID/仅 iPhone/仅竖屏/权限面仅 FaceID；`main.jsbundle` 4,488,053 字节、Hermes magic `c61fbc03`，共享核心标记（`GROUP_NO_MEMBER_REPLY`/`qoderbot_memory_store_v1`/`create_skill`）bundle 内命中；顶层无 Node/BFF 载荷；版本 0.1.4 / MinimumOSVersion 16.4。
- **SMOKE PASS**：模拟器冷启动后 15s 进程存活（无 Metro、无云）。
- 回归：`npm --prefix mobile test -- --runInBand` 523/523 + `npm --prefix mobile run typecheck` 通过（修复前与最终态各一次，QA 复跑确认）；CI gate 通过；Android 脚本与 `release.yml` 零影响。
- 证据本地留存（不入库）：`/home/xjq/.qoderwake-cn/data/public-projects/proj_c1d6c2a9/qa-outputs/qoder-bot/20261216-022625/`（artifact 原始 zip/解包产物/回归日志/测试报告）；QA worktree `qa-worktrees/pr99`。

## 未验证面与剩余范围

- **最终态 `macos-latest`（arm64）全绿运行复核（A9，唯一保留项）**：arm64 编译链路已被 run 49585866660 真实证明可跑通（仅取证步失败，后已修复），全绿取证在 x64 完成且差异仅 runner 标签；arm64 全绿复核被平台容量阻塞，且 `workflow_dispatch` 需文件先在默认分支注册，PR 阶段无法补全。**合入后 arm64 容量恢复时执行首次 `workflow_dispatch` 复核**；该项未拆独立 plan，由原 plan [D501](../plans/deployment/2026-12-05-D501-ios-build.md) 保留跟踪（头部状态已更新为部分合入）。
- **真机签名/证书/TestFlight/App Store 分发**：归 [D502](../plans/deployment/2026-12-05-D502-ios-distribution.md)，未执行。
- **真机安装与完整业务验收**：归 [D503](../plans/deployment/2026-12-05-D503-ios-native-chat.md)，未执行。
- 烟测仅证明冷启动进程存活与模块装配，不证明真实云聊天/凭据生命周期；QA 本机无 macOS/Xcode/模拟器，产物运行态证据全部来自 CI runner 实录 + 本地静态交叉复核。
- 原 plan 完成判定：除「`macos-latest` 真实执行 exit 0」以 PARTIAL 如实标注外，其余判定项全部满足；人工已接受保留项合入（PR #99 合并）。剩余复核完成后按切片补齐口径回填本记录，不宣称 iOS 真机已完成验收。