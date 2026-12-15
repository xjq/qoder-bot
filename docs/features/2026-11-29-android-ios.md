# 2026-11-29 Android 与 iOS 移动端

日期：2026-11-29。更新：2026-12-13。Android 功能分支已有 Expo 入口与 App 内业务层；130 项移动测试、类型检查与 Release APK 构建通过。已在 Android 16 手机覆盖安装并核对启动闪退修复，尚未完成可见界面交互与真实云验收；iOS 工程链路配置切片已合入（Issue #24/PR #47，见[切片交付记录](./2026-12-13-issue24-ios-app-link-slice.md)），原生构建与真机验收未执行。

## 目标

以同一移动功能单元描述 Android/iOS 的原生聊天体验，目标由 App 内业务层直接访问 QCA、维护本地 SQLite 与系统保护凭据，两平台分别完成安装和独立运行。不能依赖服务器版、电脑配对、Relay 或手机内 Node HTTP BFF，也不能用 Web 响应式截图代表手机应用。共用业务核心、平台适配与前后台恢复见[服务器版与独立客户端架构](./2026-11-30-multi-platform-architecture.md)，服务器版前后端保持不变。

## 行为与边界

- 移动产品应具有 PAT 配置、Bot 列表/名字头像创建/自动欢迎/分组/重命名/归档、历史分页、两轮聊天、打断与恢复的共同语义；复用现有功能规则，不扩展新的业务。Android 与 iOS 共用需求不等于共用一次验收结果。
- Android 已有 Expo 应用入口、App 内业务层与原生适配；iOS 共享移动表现层与业务层源码，工程链路配置切片已合入（app.json iOS 段与 `ios`/`prebuild:ios`/`export:ios` 脚本，Issue #24/PR #47），但尚未原生构建、安装或验收。组件和依赖存在或 APK 已生成都不代表已在设备安装、启动或通过原生验收。
- 现有组件接收归一化数据及 owner 回调，不自行决定云状态、存凭据或直接访问 QCA/SQLite；不导入 react-dom、浏览器 MSW、电脑连接模块或参考产品运行时。
- 使用原生 RN tokens、字体、圆角、受控头像、气泡与输入框，依据同一冻结视觉来源并保留许可证/NOTICE、哈希与改动说明；不把 DOM/CSS 强转 RN，不增加主题、附件、工具审批或长期记忆。
- 保留原生安全区、键盘避让、触控/长按目标、旋转和字体缩放，不能拿桌面尺寸覆盖移动适配。发送/取消守卫、拒绝或未知结果保留草稿、纯文本展示及 Bot/revision 切换隔离与 Web 一致。
- 用户已授权 Android 功能分支实施、本地构建以及连接手机后的闪退修复和覆盖安装；2026-12-02 另批准提交、合并到 master 和清理本功能分支/工作树。授权不包含迁移用户数据、修改系统权限、真实云测试、推送或发布；不增加远程代理、电脑遥控器或保活权限，不为跑通绕过安全限制。
- 目标在前台逐块读取云流，进入后台不保证连接常驻；回到前台只读核对云状态/历史后恢复订阅。关闭本地流或系统杀进程不等于停止云任务；保留云优先、故障只读缓存、完整消息落盘及未知写入不重发语义，具体适配见跨平台架构文档。
- Android SDK/JDK 已在本机安装并产出 Release APK；iOS 仍需要 macOS/Xcode/设备与签名条件。电脑关机时手机仍可用是最终独立运行标准，但尚未在设备上验证，不能宣称已满足。
- 历史组件测试/类型检查只证明相应表现层；2026-11-28 记录不构成本次原生安装、接入或视觉验收通过。

## 2026-12-01 Android 实施记录

- 应用入口为 [App.tsx](../../mobile/App.tsx)：配置/首页/聊天路由、启动只读恢复、前台配置重读、未配置时强制配置页；Expo 配置见 [app.json](../../mobile/app.json)。
- App 内业务层复用 `server/` 纯核心：[runtime.ts](../../mobile/src/business/runtime.ts) 注入 `expo/fetch`、`expo-sqlite`、`expo-secure-store` 和 `expo-crypto`；[owner.ts](../../mobile/src/business/owner.ts) 维护 revision、配置切换、订阅中止与错误核对；[useChatSession.ts](../../mobile/src/chat/useChatSession.ts) 处理历史、增量、最终消息、cursor 恢复、打断确认和前后台重连。
- 业务缓存由 [sqlite-cache.ts](../../mobile/src/business/sqlite-cache.ts) 使用 `expo-sqlite` 同步 API 实现同一缓存接口；PAT 指纹使用本地同步 SHA-256（[sha256.ts](../../mobile/src/business/sha256.ts)），凭据只写入 `expo-secure-store`，缓存不得含 PAT。
- 共享核心的凭据接口已改为可 `await`（服务器/桌面同步适配器行为不变），并抽取纯缓存投影 [cache-shape.mjs](../../server/cache-shape.mjs) 供 Node 与移动适配共用，避免字段白名单分叉。
- 界面覆盖配置/更新/断开、Bot 列表分页、创建（名字/头像/固定提示词）、自动欢迎恢复、分组移动、重命名与核对、归档与核对、Session 复用/开始、历史分页、发送、流式回复、打断确认、前台/杀进程恢复后的只读核对；未增加附件、主题、工具审批或后台保活。
- 自动验证：`npm --prefix mobile test -- --runInBand` 127 项通过；`npm --prefix mobile run typecheck` 通过；`expo export --platform android --no-bytecode` 以 792 个模块生成 1.3 MB JS bundle。
- 本地构建环境：JDK 17 与 Android SDK（API 37、Build-Tools 37.0.0、NDK 27.1.12297006、CMake 3.22.1）安装在 `%LOCALAPPDATA%\QoderBot\toolchain`；Gradle 使用官方 9.4.1（SHA-256 已校验）。首次下载受官方 Gradle/Maven 网络阻塞，构建时在生成的 `android/` 工程中前置阿里云 Maven 镜像；SDK 自带 ninja 1.10 不支持 Windows 260 字符路径，替换为 ninja 1.13.1 并保留旧版备份。这些调整只作用于本机生成目录/工具链，`android/` 已忽略，不随仓库提交。
- 产物：`mobile/build/android/QoderBot-0.1.0-release.apk`（80,699,524 字节，SHA-256 `a310988ecaab5279fd82785c17a6918949ba356bbaf01bdda658649caac6c53a`）。包名 `com.qoderbot.mobile`，versionCode 1/versionName 0.1.0，minSdk 24、targetSdk 36、compileSdk 37；V2 签名证书为 Android Debug；含 Hermes 字节码 `assets/index.android.bundle` 与 arm64-v8a/armeabi-v7a/x86/x86_64 四种 ABI。APK 仅经 `apksigner verify`、`aapt2 dump badging` 与压缩包内容校验，未安装。
- 未验证：真实安装启动、前台增量与取消、Wi‑Fi/移动网络切换、后台与杀进程恢复、SecureStore/SQLite 真机生命周期、真实云请求、iOS 全部链路。合成测试、JS 打包与 APK 构建不能替代这些原生验收。

## 2026-12-02 Android 启动闪退修复

- Android 16 手机（型号 24031PN0DC）多次启动原包均在 `RCTText` 属性更新时抛出 `Invalid accessibility role value: status`。根因为 [App.tsx](../../mobile/App.tsx) 将状态文本标为 `accessibilityRole="status"`，该值不在当前 Android 原生 `AccessibilityRole` 枚举中；改为 `accessibilityRole="text"` 与 `accessibilityLiveRegion="polite"`，保留非打断播报。
- [app-startup.test.tsx](../../mobile/src/test/app-startup.test.tsx) 覆盖等待、未配置启动与脱敏失败/重试路径；修复前角色断言失败，修复后移动全量 130 项和类型检查通过。Gradle `assembleRelease` 成功，`apksigner verify --verbose` 确认 V2 签名与原包证书一致。
- 新包为 `mobile/build/android/QoderBot-0.1.0-startup-fix.apk`，SHA-256 `35103e8c96b6832d8a2fb7f5c3afe7a9dbe261035a085c4148624badc1150535`；原构建产物保留。已通过 `adb install -r` 覆盖安装，未卸载或清数据；冷启动及再次打开后进程存活，新 PID 的崩溃缓冲未出现原异常。
- 当前通知栏覆盖应用，未抓取通知栏截图；ADB 输入被系统以 `INJECT_EVENTS` 拒绝，不改手机安全设置。可见配置页、输入框与键盘交互待用户手动核对；未读取 PAT/缓存、未发起真实云测试、未提交或合并。

## Android 本机编译与排障经验（2026-12-02）

### 编译前先核对工具链

- Windows Git Bash 每次构建先激活 fnm 的 Node 24 并检查 `node --version`，不能相信会话环境提示，也不能让 Gradle 子进程落回系统 Node 25。
- 本机已安装工具放在 `%LOCALAPPDATA%/QoderBot/toolchain`，不要重复下载或改系统 PATH。当前 JDK 为 `jdk17/jdk-17.0.21.1+2`，SDK 为 `android-sdk`；Android SDK 许可已接受。下面的变量只影响当前构建进程。
- SDK/Build-Tools/NDK/Gradle 以 Expo 生成工程、版本目录及真实构建输出为准，不能只根据 React Native 源码猜版本。本次 APK 的 compileSdk 37、targetSdk 36、minSdk 24；除预装 Build-Tools 37 外，Gradle 还安装了 36，NDK 为 27.1.12297006、CMake 为 3.22.1。
- `android/` 是 `expo prebuild` 生成目录，保持 Git 忽略；不手改生成文件作为正式修复。应用配置改 [app.json](../../mobile/app.json) 后重新生成；不要随意执行 `prebuild --clean` 丢弃本机镜像调整、签名材料和可复用构建缓存。首次 `prebuild` 不等于已生成 APK。

在仓库根、已安装模块依赖的环境中执行：

```bash
eval "$(fnm env --shell bash)" && fnm use 24.22.3
node --version
export JAVA_HOME="$(cygpath -w "$LOCALAPPDATA/QoderBot/toolchain/jdk17/jdk-17.0.21.1+2")"
export ANDROID_HOME="$(cygpath -w "$LOCALAPPDATA/QoderBot/toolchain/android-sdk")"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
npm --prefix mobile run prebuild:android -- --no-install
```

### 网络卡住与长路径不要误判

| 现象 | 本次确认原因 | 下次处理 |
|---|---|---|
| Gradle 下载长时间停在百分比，无编译任务 | 官方发行包下载慢，首次一小时超时 | 查 wrapper 的 `.part` 和下载进度；从可信镜像下载同版本 ZIP，必须与官方 SHA-256 一致后才复用。Gradle 9.4.1 官方 ZIP SHA-256 为 `2ab2958f2a1e51120c326cad6f385153bb11ee93b3c216c5fccebfdfbb7ec6cb`。不要删其它任务持有的锁。 |
| 日志停在 configureCMake，但没有 CMake/Ninja 进程 | jstack 显示 Gradle 工作线程等待 HTTPS/TLS 依赖下载；锁等待不是死锁证明 | 先查当前构建 daemon 的线程栈与网络状态，再调整本次构建的 Maven 镜像。阿里云 google/public/gradle-plugin 仓库必须有唯一名字，保留官方源；不关闭 TLS 验证，不改全局 Gradle 仓库。 |
| init 脚本报 `Cannot add a repository ... already exists` | `repositories.maven { ... }` 已注册仓库，再 `addFirst` 同一对象导致重复；仅改名字不能修复 | 不把 `maven(...)` 返回值直接再传 `addFirst`。本次改为有唯一名字的仓库按声明顺序优先；可复用配置应在授权后做 Expo 配置插件或独立构建适配，不提交手改的生成副本。 |
| Ninja 报 `Filename longer than 260 characters` | CMake 3.22.1 附带 Ninja 1.10 的 Windows 长路径缺陷 | 构建前执行 SDK 内 `ninja.exe --version`；本机已换成官方 Ninja 1.13.1，旧版保留为 `ninja-1.10.2.exe.bak`。先复用修复后的工具，不重新装旧版、不关闭 RN 新架构、不改系统权限/长路径注册表来掩盖问题。 |
| Hermes 报临时文件 `permission denied` | 本次 JS export 曾失败在原生编译器写临时文件；并非 JS 解析失败 | 核对实际失败路径和工作树/进程环境。只用自有普通构建目录做对照，不改 ACL/完整性标签/沙箱；`--no-bytecode` 只能证明 JS 打包，不能代替最终含 Hermes 字节码的 APK。 |

本次采用腾讯 Gradle 镜像并核对官方校验值；Maven 使用阿里云镜像。镜像只是下载路径，不是放宽校验或上传代码的授权。生成目录的镜像调整会在重新 prebuild/清理工作树后丢失，不能假定下一次自动保留。停止卡住的构建只停止本任务和已核实属于它的 daemon；严禁批量强杀所有 `java.exe`，因为其它 Java 进程可能是用户程序。

### 构建成功必须读真实退出码

已生成 Android 工程时，从仓库根执行：

```bash
mkdir -p mobile/build
(cd mobile/android && ./gradlew.bat assembleRelease \
  --no-daemon --no-watch-fs --max-workers=2 \
  -Dorg.gradle.parallel=false --console=plain) > mobile/build/android-build.log 2>&1
build_status=$?
if [ "$build_status" -ne 0 ]; then
  exit "$build_status"
fi
```

- 不把 `tail`/`grep` 放在构建命令最后再将其退出码当成 Gradle 退出码。本次曾因末尾 `tail` 返回 0，把后台任务完成误报为构建成功；必须同时确认实际 Gradle 退出码、日志 `BUILD SUCCESSFUL` 与新 APK 文件，不能只看工具通知或旧产物存在。
- 后台构建用自动完成通知；需要进度时只提供已观察的阶段。日志不变、工作线程等锁、没有 clang 进程都不能推断死锁，也不能凭百分比估算编译完成。
- 原始 APK 为 `mobile/android/app/build/outputs/apk/release/app-release.apk`。先用 SDK 的 `apksigner.bat verify --verbose --print-certs` 校验签名，用 `aapt2.exe dump badging` 核对包名、版本和 SDK，用 `sha256sum` 计算完整哈希，再检查 Hermes bundle 和 ABI；不能从 Gradle/JS 成功推断安装或运行成功。
- 当前 Release 使用 Android Debug 测试签名，仅供测试；正式发布须另行提供自有签名。重建/升级测试包要保留原测试 keystore 与证书，不通过卸载应用解决签名不一致，避免丢失用户数据。
- 清理功能工作树前，把验收 APK、需要的本地签名材料与构建证据复制到主工作区忽略的 `mobile/build/android/` 并核对哈希。本次修复包为 `QoderBot-0.1.0-startup-fix.apk`，原闪退包只保留作对照，不再作为推荐安装包；产物/密钥/日志不提交 Git。

### 安装后必须验证原生启动

- TypeScript、jest 和 JS bundle 均没有执行 Android 的原生属性 setter。本次启动闪退正是 `accessibilityRole="status"` 在类型/组件测试中没有暴露、但原生 `RCTText` 拒绝接受；动态状态使用 `accessibilityRole="text"` 与 `accessibilityLiveRegion="polite"`，不是把 Web ARIA 值直接放进原生 `accessibilityRole`。
- 保留 [app-startup.test.tsx](../../mobile/src/test/app-startup.test.tsx) 的等待、未配置、失败与重试回归；每个 APK 至少在设备上冷启动、再次打开并检查当前应用 PID 的 crash buffer。`am start` 返回 `Status: ok` 只说明启动请求被接受，不证明随后没有崩溃。
- 用 `adb devices -l` 确认唯一目标，再指定 `-s <serial>` 安装/启动，使用 `install -r` 保留数据；日志限定应用崩溃栈，不记录 PAT、请求正文或其它应用内容。没有设备就明确未验证，不安装模拟器或访问真实云冒充已通过。
- 手机拒绝 `INJECT_EVENTS` 时不自动打开 USB 调试安全选项或提升权限；明确哪些点击/键盘路径需用户手动确认。应用被通知栏或锁屏遮挡时，不把其它界面截图当应用证据；完整聊天、取消和前后台恢复仍需单独验收。

## 2026-12-13 iOS 工程链路配置切片（Issue #24 / PR #47）

- Issue #24 按人工裁定（2026-12-12：视觉收敛为「iOS 渲染当前共享 tokens 无偏差」；先编码，构建验证后续再说）交付 Linux 可完成的配置切片，PR #47（merge `5b7672d`）合入 master：`mobile/app.json` 新增 `expo.ios` 段（`bundleIdentifier: com.qoderbot.mobile`、`supportsTablet: false`，iPhone-only、portrait、无新增权限/ATS 例外）；`mobile/package.json` 新增 `ios`/`prebuild:ios`/`export:ios` 脚本；新增配置契约单测 `mobile/src/test/ios-app-config.test.ts`。Android 段、共享核心、业务层、视觉 tokens 与接口契约零改动。
- 验收：Linux 下 `prebuild:ios` 工程生成核对（bundle id/仅 iPhone/portrait/权限面）与 `export:ios` JS 打包预检通过，移动全量 16 套件 295/295 与 typecheck 通过（CI run 49003692802）；详见[切片交付记录](./2026-12-13-issue24-ios-app-link-slice.md)与 Issue #24 测试报告评论。
- 未验证：真机签名安装（D502）、真机完整业务验收（D503 及超出其两轮聊天范围的 Issue #24 清单项）、Keychain/SQLite 真机生命周期与独立可用性。iOS 原生编译与模拟器构建取证已由 D501 交付合入（#83/PR #99，merge `4b89e1c`，见[切片交付记录](./2026-12-16-D501-ios-simulator-build.md)，仅待最终态 arm64 runner 全绿复核）。prebuild/export 成功不替代原生验收；真机产物证据回填待原生验收产出后执行。

## 验收要求

- 当前范围用合成归一化数据测试各屏、输入边界、异步锁、未知取消、草稿保留、头像与原生适配；不读用户凭据/历史，不启用新传输、工具或依赖。
- 后续获授权实施后，用合成身份分别验证原生网络流、SQLite 与系统凭据读写/删除故障、配置切换及旧回调隔离；服务器/Web 回归不能替代这些适配验收。
- Android 与 iOS 各自实际安装运行，完成配置、Bot 创建/欢迎/分组/重命名/归档、历史、两轮聊天、打断后同 Session 继续、网络切换、后台/前台及杀进程恢复；电脑与服务器版均关闭时仍独立可用。真实云操作另获指定资源与费用授权。
- 各平台固定 OS/运行时、设备/视口、缩放、字体和合成场景，分别保存来源、源图、目标图、差异及原生交互证据；Web 截图或另一平台结果不可替代。
- 真实云、安装、签名和发布分别取得相应授权；缺 App/transport、SDK、Xcode、设备或签名条件明确未实现/未验证，不缩小独立运行目标或宣称三端完成。

## 关联文档

- [项目总览与开发指引](../../AGENTS.md)：三端目标、移动现状与独立验收。
- [跨平台架构](./2026-11-30-multi-platform-architecture.md)：App 内业务层、原生网络、SQLite/系统凭据、前后台恢复与服务器版保留；[接口契约](../api-contract.md)维护 HTTP/SSE 格式，移动目标复用归一化语义，不复制字段表或要求手机启动 BFF。
- [共享业务核心](../core.md) §1、[服务器版](../server.md) §4 与 [移动端](../mobile.md)：待复用模块、当前移动表现层与历史定位。
- 定位入口：[移动清单](../../mobile/package.json)、[原生 tokens](../../mobile/src/ui/tokens.ts)、[输入框](../../mobile/src/components/Composer.tsx)、[组件回归](../../mobile/src/test/ui.test.tsx)。
- 视觉依据：[移动来源](../../mobile/visual/source.json)、[第三方声明](../../mobile/THIRD_PARTY_NOTICES.txt)；操作约束见[开发指引](../../AGENTS.md)。
- 配套功能：[桌面端](./2026-11-29-desktop.md)、[消息历史](./2026-11-29-message-history.md)、[打断当前轮](./2026-11-29-cancel-turn.md)。
