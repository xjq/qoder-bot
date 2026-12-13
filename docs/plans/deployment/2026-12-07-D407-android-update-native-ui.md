# 2026-12-07 D407 Android 应用内更新原生适配 + UI 接线 + 真机验收（D405 里程碑 C 实施片）

日期：2026-12-07
编号：D407（承接 #11 D405 里程碑 C；纯逻辑控制器已由 PR #20 合入 master 并冻结，本片不改不重做——该冻结约束已由 Issue #56/PR #71 于 2026-12-13 解除并修订更新源，见状态行）
类别：部署（deployment）
目标端：Android 原生客户端（iOS 共享表现层零行为变化）
状态：实施已合入 master（PR #36，merge commit `71f895e`，2026-12-12；Issue #27 已关闭）；QA Linux 可验证范围 19/19 PASS（2026-12-10，见 Issue #27 评论）。真机 mechanics 烟测、真实源全链路验收、Android UI 视觉截图未执行（缺真机/模拟器），整片完成判定未满足，plan 保留；真实更新源已随 v0.1.2 发布首次可达（versionCode=3 正式签名 APK + android-update.json，见 [D002 归档](../../features/2026-12-12-D002-release-android-assets.md)）。**2026-12-13 更新源修订**：Issue [#56](https://github.com/xjq/qoder-bot/issues/56)/PR [#71](https://github.com/xjq/qoder-bot/pull/71)（merge `dc996d9`）已解除本片「不改冻结控制器」约束，检查链路改两跳全 `github.com`、`manifest.url` 双形态兼容、`sizeBytes` 恒 null、适配器新增 `resolveLatestTag` 端口（详见 [Issue #56 切片交付记录](../../features/2026-12-13-issue56-android-update-github-source.md)）；本片剩余真机验收须覆盖新 github.com 检查/下载链路、旧形态清单（当前 latest v0.1.3）兼容不回归，以及下一个 `v*` tag 产出的新形态清单端到端与旧客户端 fail-closed 手动升级路径。
类型：新增实施 + 真机验收
基线：master `4b3b0bf2ada02698d38a2ef710df40de9bf0a4a2`；仅静态核验。
参考：#11 后续片设计（2026-12-07，含 SDK 58 依赖源码核验）、R1 修订（2026-12-06）、#26 D406（pin 锚点与签名身份）、D002 后续片（android-update.json 资产）。
Issue：https://github.com/xjq/qoder-bot/issues/27

## 单一目标

在不改动 PR #20 冻结控制器（`mobile/src/business/app-update.ts` + 103 项测试）的前提下（该前提已由 Issue #56 解除：控制器改为 github.com 两跳检查、双形态清单 url、`sizeBytes` 恒 null，测试扩至 193 项），实现其 6 个注入端口的真实适配与 Android-only UI 接线，使里程碑 C 在真机可执行；最终完成真实源全链路验收。pin=null 时 fail-closed 语义不变（测试签名包永不进入安装流程），任一环节失败保留原应用与用户数据。

## 本次范围与不做

适配器（新增 `mobile/src/business/app-update-adapters.ts`，纯 TS 可 jest）：
- `fetchJson` / `download`：expo/fetch `redirect:'manual'` 循环，每跳重定向前先 guard（复用控制器导出 `isAllowedRedirectUrl`），越界抛 `UPDATE_URL_FORBIDDEN` 且中止后续跳；最大 5 跳；Location 相对解析；download 首跳 Accept: application/octet-stream 不得丢弃；200 后 `response.body.pipeTo(File.writableStream())`。
- `hashFile`：`new File(path).digest('SHA-256')`（原生 64KB 流式，无全量 base64 内存风险）。
- `apkCertSha256`：本地 Expo 模块 `modules/qoderbot-apk-cert`（Kotlin 单 AsyncFunction）：`PackageManager.getPackageArchiveInfo(path, GET_SIGNING_CERTIFICATES)`（API 28+，以下回退 GET_SIGNATURES）→ 证书字节 SHA-256 lowercase hex；signingInfo 空/多签名者 fail-closed。
- `installApk`：`File.contentUri`（expo-file-system 自带 FileProvider，cache-path 已覆盖）→ expo-intent-launcher ACTION_VIEW，type `application/vnd.android.package-archive`，flags GRANT_READ_URI_PERMISSION|NEW_TASK；resolve=交接；不做前置 canRequestPackageInstalls 拦截。
- `deleteFile`：存在检查 + delete，catch 吞异常（缺失不抛）。
- 装配：`localVersionCode = Number(Application.nativeBuildVersion)`；`cacheDirectory = Paths.cache.uri`；`releaseCertSha256Pin` 在 #26 交付前恒 null（fail-closed），交付后写入公开指纹 `37c177ca522a5629944636723d12795e017691699fa321602f1ae78f52db01d2`；不提供任何 dev pin 覆盖/测试签名旁路。

权限与原生注入（不手改 prebuild 生成文件）：
- 本地 config plugin `mobile/plugins/with-request-install-packages.js` 经 app.json 注入 REQUEST_INSTALL_PACKAGES；仅此一项权限。
- 本地 Expo 模块 autolinking；FileProvider 复用 expo-file-system 自带，不自建。

UI 接线（建议方案，设计阶段定案）：
- 纯展示组件 `AppUpdateSection` + `useAppUpdate` hook，经 ConfigScreen 可选 slot 注入（保持其纯展示性）；仅 Platform.OS==='android' 渲染；不新增路由；不做下载百分比（不扩冻结契约）。
- 启动检查：`owner.init()` 成功后 Android-only fire-and-forget check()，独立 effect，失败静默，不阻塞启动、不干扰前台 reconcile；不轮询不自动重试。
- O-4：installing 终态后回前台重建控制器并 check()；仅丢更新相位，不碰业务 owner 与用户数据。
- 双重确认门槛不变：App 内确认 + 系统安装器确认；不静默安装。

依赖清单（建议，评审确认后引入，同步 THIRD_PARTY_NOTICES 与 licenses/）：expo-file-system ~58.0.16、expo-application ~58.1.2、expo-intent-launcher ~58.0.3、本地证书模块、本地权限插件；网络复用现有 expo/fetch，零新增网络依赖。

不做：不改冻结控制器与其测试（该边界已由 Issue #56 授权修订，本片自身仍不重做控制器）；不改 release.yml / android-package.yml（#26 / D002 边界；release.yml 清单 url 形态后由 Issue #56 修订）；不在本片改 app.json versionCode（归 #26）；不静默安装；不轮询/自动重试；不做 iOS/商店/AAB；不建自建更新服务器；不借 PAT 认证更新源；不读回传 PAT；不读取/迁移真实用户数据。

## 现状交叉核验（master 4b3b0bf）

- `mobile/src/business/app-update.ts` 已合入（PR #20，294 行控制器 + 103 测试）；无 app-update-adapters.ts；`mobile/package.json` 无 expo-file-system/application/intent-launcher；无 modules/ 与 plugins/ 目录；ConfigScreen 无更新区块；App.tsx 无启动检查挂接。
- 端口契约与两级 URL 校验导出（isPinnedAssetUrl / isAllowedRedirectUrl）以 PR #20 合入版为准。

## 前置依赖与实施顺序

1. 本片适配器 + UI 可先行（pin=null fail-closed 是设计内行为）；依赖清单与 UI 入口评审确认为前置。
2. 真机 mechanics 烟测（A 之前，明确标注非发布验收）：真实源 check 对 v0.1.0（Windows-only）优雅 upToDate；pin=null fail-closed 真机证据；digest/cert 端口对合成 APK 机械正确性；测试签名 APK 模拟器安装交接烟测。
3. 真实源全链路验收串行依赖：#26 A 交付（pin 锚点）→ D002 android-assets + 获批首个 Android 正式 full release → 真机矩阵（新/同/旧 versionCode、损坏 sha256、错误证书、越界重定向、中断下载、系统安装拒绝）→ 全链路检查→下载→双重确认→覆盖安装→冷启动只读恢复（与 #26 B 证据衔接）。

## 独立验证

- jest：适配器 mock 原生/expo 模块矩阵（逐跳守卫、越界中止、最大跳数、相对 Location、Accept 透传、install intent URI/type/flags、deleteFile 缺失不抛、pin=null 集成）；Prove-It 新增断言修复前失败；既有 235 项不弱化 + typecheck 全绿。
- 真机：mechanics 烟测与真实源矩阵分别取证；缺授权/环境如实标未验证；模拟/构建/其它端证据不能替代 Android 真机验收。

## 完成判定

- 适配器 + UI + jest + mechanics 证据齐全 = 实施完成；真实源全链路缺 #26/D002/获批发布/真机时如实标未验证，整片不宣称完成。
- 验收完成后先写 `docs/features/` 记录再移除 plan；通过不授权推送/合并/发布。

## 待确认项

1. 依赖清单批准（上述三项 first-party + 两个本地模块/插件）。
2. UI 入口：ConfigScreen 内区块（默认建议）vs 独立设置/关于屏。
3. 验收路径：改用获批正式 full release（对齐 D204 R2 先例；/releases/latest 排除 prerelease）；涉及修订 #11 正文验收表述，须用户批准；批准前标待决策。
4. 实施分支策略：基于 master 新分支（默认建议，冻结核心与新增适配不混评审单元）。

## 边界

本 Issue 创建经用户 2026-12-07 明确批准；不授权开发、提交、合并、推送或发布。plan 文件即本文件（2026-12-07 经用户批准提交 master），Issue 正文与本文件同源。
