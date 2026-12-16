# 2026-12-05 D001 GitHub Release 发布流水线归档

原规划编号：D001（docs/plans/deployment/2026-12-05-D001-github-release-feed.md，交付合入后按规划规则移除）。
Issue：[#9](https://github.com/xjq/qoder-bot/issues/9)（两段式流水线）、[#22](https://github.com/xjq/qoder-bot/issues/22)（改为推送 tag 自动发布，移除人工审批门禁），均已关闭。
PR：[#12](https://github.com/xjq/qoder-bot/pull/12)（Windows 段两段式实现，merge commit `fbff5ec`，2026-12-06T07:41:46Z，实施提交 `cb3421c`）；[#23](https://github.com/xjq/qoder-bot/pull/23)（tag 触发自动发布，merge commit `dde0d40`，2026-12-06T08:40:37Z，实施提交 `b5824c1`）。
发布状态：用户批准 0.1.0 正式发布（2026-12-06）；[Release v0.1.0](https://github.com/xjq/qoder-bot/releases/tag/v0.1.0) 已发布并验证（见「测试与验收记录」）。

## 实际交付范围

建立「推送合规 `v*` tag → CI 构建 Windows 资产 → 自动创建/挂载 GitHub Release」的发布流水线，作为可信更新源（GitHub Releases）的资产供给：

- **触发与格式门禁**：`on: push: tags: ['v*']`；tag 须匹配 `^v\d+\.\d+\.\d+(-rc\.\d+|-beta\.\d+)?$`（大小写敏感），且与 `desktop/package.json` version 精确一致（预发布 tag 要求 version 含相同后缀）；不合规或不一致 tag 在 build 首段失败，不产生任何公开 Release。
- **两段式结构**：build job（windows-latest，`contents: read`）构建 NSIS exe + blockmap + `latest.yml`，自检 exe 唯一、`latest.yml` version/path/sha512 与实际 exe 哈希一致后仅上传 workflow artifact，不接触 Release API；publish job（ubuntu-latest，`needs: build`，`contents: write`）下载 artifact、上传前二次 sha512/version 自检，`gh release create --verify-tag` + `gh release upload --clobber`，读回资产清单核对。
- **自动发布（Issue #22）**：移除 `workflow_dispatch`/inputs 与 `environment: release-approval` 人工门禁；prerelease 由 tag 后缀推导（`-rc.N`/`-beta.N` → prerelease，纯 `vX.Y.Z` → 正式版）；同 tag 补发通道为删除后重推（`--clobber` 覆盖上传）。
- **桌面 publish 配置**：`desktop/package.json` build.publish = `{provider: github, owner: xjq, repo: qoder-bot}`；`pack`/`dist` 保持 `--publish never`，构建生成 `latest.yml` 但绝不自行上传。
- **并发与权限**：`concurrency: release-<tag>`、`cancel-in-progress: false`；workflow 级 `contents: read`，仅 publish 提升 write。
- **Android 资产段**：原注释预留已由 [D002](./2026-12-12-D002-release-android-assets.md) 交付（#28/PR #32，正式签名 APK + `android-update.json` 清单 + 版本身份门禁；首个真实运行取证 v0.1.2）；正式签名能力见 [D406 plan](../plans/deployment/2026-12-07-D406-android-release-signing.md)（里程碑 B 待验收）；测试签名 APK 不得进入本流水线。清单 `url` 形态已由 [Issue #56](./2026-12-13-issue56-android-update-github-source.md)（PR #71，2026-12-13）改为构造 pinned `github.com` Releases 下载直链（不再读回 `assets[].url`），使 Android 客户端检查与下载零匿名 REST 配额消耗；三字段 schema、验签/指纹/递增门禁不变，新形态自下一个 `v*` tag Release 起生效。

## 行为与边界

- 发布授权由推送合规 `v*` tag 表达；任何可推送 `v*` tag 的主体都能产出公开 Release 并成为客户端更新源。tag 保护 ruleset 未创建（仓库治理变更，留待所有者决策）。
- 不做 macOS/iOS/Linux 资产（D001 原始范围；macOS universal zip 资产段后由 #25/PR #44 扩展，见 [macOS 平台无关切片记录](./2026-12-12-issue25-macos-platform-independent-slice.md)，iOS/Linux 仍不做）；不建自建更新服务器；不改 `windows-package.yml`/`android-package.yml`/`qoderwake-invoke.yml` 语义。
- 应用内自动更新（electron-updater 接入）属 D204（已随 PR #16 合入并发布 `v0.1.1`/`v0.1.2`，见 [D204 切片记录](./2026-12-12-D204-windows-auto-update-slice.md)，真实源升级与隔离安装验收待补，见 [D204 plan](../plans/deployment/2026-12-05-D204-windows-auto-update.md)）；本流水线只供给更新 feed（`latest.yml`）。
- 归档不等于已发布；每次实际发布以真实 tag 推送为准。

## 实现定位

- `.github/workflows/release.yml`：发版前归档兜底门禁（`archive-gate`，调用 `scripts/check-release-archive.mjs`）、Windows 构建与 `latest.yml` 自检（`build`）、Android 正式签名与 `android-update.json` 资产段（`android-assets`，见 [D002](./2026-12-12-D002-release-android-assets.md)）、macOS universal zip 与 `latest-mac.yml` 资产段（`mac-assets`，见 [Issue #25](./2026-12-12-issue25-macos-platform-independent-slice.md)）、以及三端汇聚二次自检/递增门禁/发布读回（`publish`）。
- `desktop/package.json`：build.publish 配置；`build.win.artifactName = QoderBot-Setup-${version}.${ext}`（URL 安全名，保证安装包/blockmap 与 `latest.yml` path 一致）；`pack`/`dist` 脚本 `--publish never`。
- `desktop/test/release-config.test.mjs`：结构回归（publish 配置与 --publish never、push tags 触发、无 environment、`github.ref_name`、prerelease 推导、大小写敏感门禁、版本/sha512 自检与发布命令）。

## 测试与验收记录

**PR #12 开发自测（2026-12-06，Linux）**：`npm --prefix desktop ci` + `test` 123 通过 / 0 失败；`npm --prefix desktop run build` 通过；YAML 解析与结构断言通过；publish 段真实 bash 自检脚本合成夹具 happy exit=0、sha512/version 不匹配 exit=1 拒发；`electron-builder --win zip --publish never` 本地打包成功（publish 配置被接受、不触发上传）。未验证：windows-latest CI dry-run（本地缺 wine）、真实发布门禁（当时仍为人工批准模型）。

**PR #23 开发自测（2026-12-06，Linux）**：`npm --prefix desktop ci` + `test` **124 通过 / 0 失败**；定向 `release-config.test.mjs` 4/4；YAML 解析 + 结构断言（触发器/无 environment/权限最小化）通过；从 YAML 提取真实正则与 bash 推导片段做边界矩阵：12 格式案例 + 4 推导案例全过（含 `v0.1.x`、`-alpha.1`、大写后缀、缺 `.N` 等拒绝案例）。未验证（如实标注）：真实推 tag 的 4 项独立验证、pwsh 原生执行（以 Python re 等价验证）、actionlint（以 YAML 解析替代）。

**真实 tag 验证（2026-12-06，v0.1.0 正式发布，用户批准）**：

- 首次推送 v0.1.0（master `7a712e5`，run 47645791873）：build 在「latest.yml path ↔ 安装包文件名」一致性校验失败——electron-builder 默认 artifactName 含空格（`QoderBot Setup 0.1.0.exe`），`latest.yml` path 为 URL 安全名（`QoderBot-Setup-0.1.0.exe`）。门禁按设计拒发，未产生任何公开 Release。
- 缺陷修复（master `d99caec`）：`desktop/package.json` 显式 `build.win.artifactName = QoderBot-Setup-${version}.${ext}`，使安装包、blockmap 与更新清单 path 一致（electron-updater GitHub feed 下载契约）；`release-config.test.mjs` 新增 artifactName URL 安全回归断言。验证：定向 4/4、`npm --prefix desktop ci` + `test` **124/124 通过**（Linux，Node v26.3.0，2026-12-06）。
- 删除后重推 v0.1.0（run 47646125509）：build 1m53s + publish 16s 全绿；tag 格式/版本一致性/latest.yml sha512 自检、上传前二次自检、资产读回核对全部通过。
- 发布结果核对：[Release v0.1.0](https://github.com/xjq/qoder-bot/releases/tag/v0.1.0) 正式版（非 draft/prerelease），资产 3 项：`QoderBot-Setup-0.1.0.exe`（约 121.9MB）、`.exe.blockmap`、`latest.yml`；`latest.yml` version=0.1.0、path 与资产名一致；`releases/latest` 返回 v0.1.0（prerelease=false）；exe 匿名下载 HTTP 200；Release 正文为用户向 changelog（读回与批准稿一致）。

**v0.1.1 正式发布（2026-12-08，自动任务「每日发版」，v0.1.0 后合并 5 个 PR 达阈值）**：

- 归档与版本 bump 提交 `81b56ac`（desktop/package.json 0.1.1，desktop ci + test 157/157）推送 master 后推 tag v0.1.1；run 48047223759 build + publish 全绿，一次通过，无门禁拒发。
- 发布结果核对：[Release v0.1.1](https://github.com/xjq/qoder-bot/releases/tag/v0.1.1) 正式版（非 draft/prerelease），资产 3 项：`QoderBot-Setup-0.1.1.exe`（122199562 字节）、`.exe.blockmap`、`latest.yml`；`latest.yml` version=0.1.1、path 与资产名一致、sha512 经 CI 双重自检；`releases/latest` 返回 v0.1.1；三资产匿名下载均 HTTP 200；Release 正文读回与批准稿一致（仅末尾换行归一化差异）。
- 本次发布使 D204 真实源升级全链路验收解除发布依赖（待 Windows 真机执行）；D406 CI 取证 dispatch 仍待执行。

**v0.1.2 正式发布（2026-12-12，自动任务「每日发版」，v0.1.1 后合并 6 个 PR 达阈值：#32/#35/#36/#41/#43/#44）**：

- 归档与版本 bump 提交 `c0628cd`（U171/U172/C020/macOS 切片归档；desktop/package.json 0.1.2 含 lockfile；mobile/app.json version 0.1.2、versionCode 3；desktop ci + test 193/193、mobile ci + test 292/292 + typecheck 通过）推送 master 后推 tag v0.1.2。
- run [48968579917](https://github.com/xjq/qoder-bot/actions/runs/48968579917)：build（Windows）∥ android-assets ∥ mac-assets ∥ publish 四段全绿，一次通过，无门禁拒发。这是**首个三端资产 Release**，也是 D002 Android 资产段与 #25 mac 资产段的首次真实 CI 运行（关键门禁日志见 [D002 归档记录](./2026-12-12-D002-release-android-assets.md)）。
- 发布结果核对：[Release v0.1.2](https://github.com/xjq/qoder-bot/releases/tag/v0.1.2) 正式版（非 draft/prerelease），资产 7 项：`QoderBot-Setup-0.1.2.exe`（122200926 字节）、`.exe.blockmap`、`latest.yml`、`QoderBot-Android-0.1.2.apk`（80891475 字节）、`android-update.json`、`QoderBot-0.1.2-mac.zip`（217022907 字节）、`latest-mac.yml`。
- `latest.yml` version=0.1.2、path 与 exe 名一致；`latest-mac.yml` version=0.1.2、path 与 zip 名一致；sha512 经 CI 双重自检（mac 段 openssl 实算比对）。`android-update.json` = `{versionCode:3, url:api 资产 URL, sha256:15566828…}`，经清单 url 匿名下载 APK 实算 sha256 逐字一致；清单 url 匿名首跳 302 → release-assets.githubusercontent.com。
- `releases/latest` 返回 v0.1.2（prerelease=false）；7 资产匿名下载均 HTTP 200；Release 正文读回与批准稿一致（仅末尾换行归一化差异）。
- 本次发布使 D407 真实源全链路验收解除更新源依赖（待 Android 真机执行）；D406 里程碑 A 级真实运行证据由 android-assets 段（同构签名序列）提供，里程碑 B 仍待专用设备。

**v0.1.3 正式发布（2026-12-13，自动任务「每日发版」，v0.1.2 后合并 9 个 PR 达阈值：#47–#55）**：

- 发版前补齐 U124 归档收尾（提交 `8f3b9c0`：Issue #46/PR #49 整片完结，features 记录 + plan 移除 + 索引/引用同步）；本地 gh 版本不支持 `stateReason`/`closingIssuesReferences` 字段导致门禁降级跳过 GitHub 交叉校验，经 GraphQL 注入数据完整复跑 `checkReleaseArchive` 通过（ok=true，无错误无警告）。
- 版本备料提交 `a33de0b`（desktop/package.json 0.1.3 含 lockfile；mobile/app.json version 0.1.3、versionCode 4；CHANGELOG.md 先行写入 0.1.3 条目——preflight 经 `extract-changelog.mjs` 从 CHANGELOG 提取 Release 正文，条目必须先于 tag 存在；desktop ci + test 218/218、mobile ci + test 313/313 + typecheck 通过）。
- 首跑 run [49104176121](https://github.com/xjq/qoder-bot/actions/runs/49104176121)：门禁与三端构建全绿，publish 在「Create draft release」步骤失败——`gh release create --draft` 成功后 ~0.3s 内 releases 列表尚读不到新 draft（tag 关联延迟），按 tag 过滤得 0 条误判失败，遗留空 draft（id 480350346）。根因为工作流竞态缺陷，最小修复提交 `f775a07`：RELEASE_ID 解析改为 10 次 × 3s 有界重试；desktop 守护测试 218/218、`bash -n` 与真实列表解析验证通过。
- 二跑 run [49105376200](https://github.com/xjq/qoder-bot/actions/runs/49105376200)（tag 删除重推至 `f775a07`）：android-assets Gradle 构建失败于 `foojay-resolver-convention:1.0.0` 插件瞬时解析失败（同代码首跑 Android 段已成功，判定 transient 基础设施故障，无代码改动），publish 跳过。
- 三跑 run [49105907165](https://github.com/xjq/qoder-bot/actions/runs/49105907165)（再次删除重推 tag）：preflight/archive-gate/verify/build/android-assets/mac-assets/publish 全绿；残留空 draft 由 publish 的 stale 清理逻辑自动删除，draft 态完成资产/哈希/正文回读校验后原子公开（release id 480365684，publishedAt 2026-12-13T12:03:37Z）。
- 发布结果核对：[Release v0.1.3](https://github.com/xjq/qoder-bot/releases/tag/v0.1.3) 正式版（非 draft/prerelease，标题经发布后编辑为「QoderBot v0.1.3」），资产 7 项：`QoderBot-Setup-0.1.3.exe`（122203298 字节）、`.exe.blockmap`（129193 字节）、`latest.yml`、`QoderBot-Android-0.1.3.apk`（80899667 字节）、`android-update.json`、`QoderBot-0.1.3-mac.zip`（217025554 字节）、`latest-mac.yml`。
- `latest.yml` version=0.1.3、path 与 exe 名一致；`latest-mac.yml` version=0.1.3、path 与 zip 名一致；sha512 经 CI 双重自检。`android-update.json` = `{versionCode:4, url:api 资产 URL（=APK assets[].url，读回核对一致）, sha256:9a3408ff…}`，独立匿名下载 APK 实算 sha256 逐字一致；versionCode 4 > v0.1.2 基线 3，递增门禁通过路径真实取证。
- `releases/latest` 返回 v0.1.3（prerelease=false）；7 资产匿名下载均 HTTP 200；Release 正文读回与 CHANGELOG 0.1.3 条目归一化后逐字一致。
- 本次发布为 0.1.2 正式包设备提供 Android 应用内更新真实源（D407 真机全链路验收仍待执行）；Windows D204 真实源升级验收同样解除版本依赖待真机执行。v0.1.3 清单 `url` 仍为旧 api 资产形态（Issue #56 于本次发布后合入），新客户端检查走 github.com 不受限流、APK 下载仍走 api 资产 URL 的过渡期残留限流面随下一 Release 消除，见 [Issue #56 切片交付记录](./2026-12-13-issue56-android-update-github-source.md)。

**v0.1.4 正式发布（2026-12-15，自动任务「每日发版」，v0.1.3 后合并 9 个 PR 达阈值：#68/#69/#70/#71/#73/#74/#75/#76/#77）**：

- 发版前补齐 C025/C161/C164 归档收尾（提交 `f3d3234`：#67/#61/#64 整片完结，features 记录 + plan 移除 + 索引/引用同步）；本地 gh 版本不支持 `stateReason`/`closingIssuesReferences` 字段导致门禁降级跳过 GitHub 交叉校验，经 GraphQL 注入数据完整复跑 `checkReleaseArchive` 通过（ok=true，无错误无警告，9 个 PR 关联 Issue 全覆盖）。
- 版本备料提交 `92dd7b5`（desktop/package.json 0.1.4 含 lockfile；mobile/app.json version 0.1.4、versionCode 5；CHANGELOG.md 先行写入 0.1.4 条目；desktop ci + test 247/247、mobile test 498/498 + typecheck 通过——首跑 1 例负载抖动超时，复跑两次全绿）。
- run [49529989150](https://github.com/xjq/qoder-bot/actions/runs/49529989150)：preflight（tag/版本/versionCode 递增/CHANGELOG 提取）/archive-gate/test-build-gate/build（Windows）/android-assets/mac-assets/publish 全绿，一次通过，无门禁拒发（release id 483133925，publishedAt 2026-12-15T11:43:50Z）。
- 发布结果核对：[Release v0.1.4](https://github.com/xjq/qoder-bot/releases/tag/v0.1.4) 正式版（非 draft/prerelease，标题经发布后编辑为「QoderBot v0.1.4」），资产 7 项：`QoderBot-Setup-0.1.4.exe`（122220203 字节）、`.exe.blockmap`（129422 字节）、`latest.yml`、`QoderBot-Android-0.1.4.apk`（81006163 字节）、`android-update.json`、`QoderBot-0.1.4-mac.zip`（217047790 字节）、`latest-mac.yml`。
- `latest.yml` version=0.1.4、path 与 exe 名一致、size 与资产一致；`latest-mac.yml` version=0.1.4、path 与 zip 名一致；sha512 经 CI 双重自检。**`android-update.json` 首次为新形态**：`{versionCode:5, url:"https://github.com/xjq/qoder-bot/releases/download/v0.1.4/QoderBot-Android-0.1.4.apk", sha256:"8532bc17e1d4ecb42b71918afd7b982707282356dbd4c44906e26b05f91e7428"}`（Issue #56 pinned 下载直链生效）；独立匿名按清单 url 下载 APK 实算 sha256 逐字一致；versionCode 5 > v0.1.3 基线 4，递增门禁通过路径再次真实取证。
- `releases/latest` 返回 v0.1.4（prerelease=false）；7 资产匿名下载均 HTTP 200；Release 正文读回与 CHANGELOG 0.1.4 条目归一化后逐字一致（publish 自动写入并校验）。
- 本次发布为 0.1.3 正式包设备提供 Android 应用内更新真实源与首个新形态清单（D407 真机全链路验收仍待执行，旧测试签名包设备 fail-closed 需一次性手动升级）；Windows D204 真实源升级验收同样待真机执行。

**v0.1.5 正式发布（2026-12-16，自动任务「每日发版」，v0.1.4 后合并 7 个 PR 达阈值：#79/#80/#81/#82/#97/#99/#100）**：

- 发版前本地 `check-release-archive.mjs` 门禁 PASSED（features=58、plans=155），无待归档 plan；U175/D501/C028 等切片归档收尾均已在合入后完成。
- 版本备料提交 `22c3213`（desktop/package.json 0.1.5 含 lockfile 根部两处 version 同步；mobile/app.json version 0.1.5、versionCode 6；CHANGELOG.md 先行写入 0.1.5 条目并经 `extract-changelog.mjs` 本地提取校验通过；desktop ci + test 255/255、mobile test 532/532 + typecheck 通过）。
- run [49783708348](https://github.com/xjq/qoder-bot/actions/runs/49783708348)：preflight（tag/版本/versionCode 递增/CHANGELOG 提取）/archive-gate/test-build-gate/build（Windows）/android-assets/mac-assets/publish 全绿，一次通过，无门禁拒发（release id 484695613，publishedAt 2026-12-16T11:32:16Z）。
- 发布结果核对：[Release v0.1.5](https://github.com/xjq/qoder-bot/releases/tag/v0.1.5) 正式版（非 draft/prerelease，标题经发布后编辑为「QoderBot v0.1.5」），资产 7 项：`QoderBot-Setup-0.1.5.exe`（122221979 字节）、`.exe.blockmap`（129287 字节）、`latest.yml`、`QoderBot-Android-0.1.5.apk`（81022547 字节）、`android-update.json`、`QoderBot-0.1.5-mac.zip`（217049644 字节）、`latest-mac.yml`。
- `latest.yml` version=0.1.5、path 与 exe 名一致、size 与资产一致；`latest-mac.yml` version=0.1.5、path 与 zip 名一致、size 与资产一致；sha512 经 CI 双重自检。`android-update.json` = `{versionCode:6, url:"https://github.com/xjq/qoder-bot/releases/download/v0.1.5/QoderBot-Android-0.1.5.apk", sha256:"5123d082c3d1b9276817a476abe3a772d336e4a39b6cd169958ac386de7d15d7"}`（pinned 下载直链形态）；独立匿名按清单 url 下载 APK 实算 sha256 逐字一致；versionCode 6 > v0.1.4 基线 5，递增门禁通过路径再次真实取证。
- `releases/latest` 返回 v0.1.5（prerelease=false）；7 资产匿名下载均 HTTP 200；Release 正文读回与 CHANGELOG 0.1.5 条目归一化后逐字一致（publish 自动写入并校验）。
- 本次发布为 0.1.4 正式包设备提供 Android 应用内更新真实源（D407 真机全链路验收仍待执行）；Windows D204 真实源升级验收同样待真机执行。

## 未验证面与剩余范围

- 预发布语义验证（`-rc.N`/`-beta.N` tag 的 `releases/latest` 不返回 prerelease）：未执行，留待首次预发布。
- 不合规 tag / 版本不一致 tag 的真实 CI 拒绝路径：静态与边界矩阵已验证，真实 CI 未触发。
- Android 资产段：已随 v0.1.2 真实运行取证（见 D002 归档记录）；递增门禁对真实同/旧 versionCode 的拒绝路径留待下次发布天然取证。
- tag 保护 ruleset（`target=tag` 的 `v*` 保护规则）：未创建，建议所有者决策。
- Windows 真机安装烟测与 electron-updater 接入：D204 范围。

## 关联

- [Issue #9](https://github.com/xjq/qoder-bot/issues/9) · [Issue #22](https://github.com/xjq/qoder-bot/issues/22) · [PR #12](https://github.com/xjq/qoder-bot/pull/12) · [PR #23](https://github.com/xjq/qoder-bot/pull/23)
- 下游候选：[D204 Windows 自动更新切片归档](./2026-12-12-D204-windows-auto-update-slice.md)（剩余真机验收见 [D204 plan](../plans/deployment/2026-12-05-D204-windows-auto-update.md)）、[D405 Android 应用内更新纯逻辑核心归档](./2026-12-08-D405-android-app-update-core.md)（剩余范围见 [D406](../plans/deployment/2026-12-07-D406-android-release-signing.md)/[D407](../plans/deployment/2026-12-07-D407-android-update-native-ui.md)）、[D002 Android 资产段归档](./2026-12-12-D002-release-android-assets.md)、[Issue #56 Android 更新源改用 github.com Releases](./2026-12-13-issue56-android-update-github-source.md)、D201 Windows 签名。