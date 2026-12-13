# 2026-12-12 D002 GitHub Release 流水线 Android 资产段归档

- 原规划编号：D002（原 plan `docs/plans/deployment/2026-12-07-D002-release-android-assets.md` 随本记录移除；D001 后续片，R1 决策 3 定案归属）
- Issue：https://github.com/xjq/qoder-bot/issues/28 （已随 PR 合并关闭）
- PR：https://github.com/xjq/qoder-bot/pull/32 （merge commit `654db2e`，2026-12-08 合入 master；实施提交 `c46cd09`）
- 类型：新增实施（CI 发布流水线 + Android 更新源资产）
- 完成判定达成：获批 tag **v0.1.2**（2026-12-12，自动任务「每日发版」授权）真实 CI 运行证据齐全，见下。

## 实际交付范围

- `.github/workflows/release.yml` 新增 `android-assets` job（ubuntu-latest，`contents: read + actions: read`，不接触 Release API）：同构复制 D406（#26/PR #31）已验证签名序列，含 D1 修复（assembleRelease 注入签名后 apksigner CLI 显式重签 v1/v2/v3，`verify --min-sdk-version 23` 强制校验 v1 JAR 签名）；验签矩阵 v2/v3 true + 正式指纹 pin `37c177ca…`；aapt2 读回 versionCode/versionName/package（不信任构建输入，versionName==tag 去 v、versionCode==app.json）；篡改副本 + 测试签名 APK 双负对照；sha256 实算 → 重命名 `QoderBot-Android-<versionName>.apk` → 上传 workflow artifact。
- `publish` 扩展（`needs: [build, android-assets]`，mac 段后由 #25 扩为三构建段）：Android 资产 sha256 绑定 + meta/tag 一致性自检；versionCode 严格递增门禁（读上一 full release 清单，API 失败拒发，无清单/无上一 release 基线通过并记录，同 tag 补发排除当前 TAG）前置于 `gh release create`；APK 上传后读回资产 url 渲染冻结三字段清单 `android-update.json`（`{versionCode, url, sha256}`）`--clobber` 上传；三方一致读回（本地==清单==已发布资产）。
- 清单 url 机制澄清（随合入定案，**已由 Issue [#56](https://github.com/xjq/qoder-bot/issues/56) / PR [#71](https://github.com/xjq/qoder-bot/pull/71) 于 2026-12-13 修订**）：本记录交付时取 REST `gh api repos/…/releases/tags/$TAG` 的 `assets[].url`（api.github.com 资产 URL，与 `/releases/latest` 同源序列化），**不用** `gh release view --json assets` 的 browser_download_url；冻结契约值与三字段 schema 不变，结构断言锁定防回归。修订后清单 `url` 改为**构造** pinned `https://github.com/<repo>/releases/download/<tag>/QoderBot-Android-<version>.apk` 下载直链（读回 `assets[].url` 仅用于断言 APK 资产存在），以绕开匿名 REST 60 次/小时/IP 限流；三字段 schema、验签/指纹/递增门禁与三方哈希一致断言不变，详见 [Issue #56 切片交付记录](./2026-12-13-issue56-android-update-github-source.md)。v0.1.2/v0.1.3 已发布清单仍为旧形态，新形态自下一个 `v*` tag Release 起生效。
- 测试：`desktop/test/release-config.test.mjs` 结构回归扩展；`desktop/test/release-android-gates.test.mjs`（新增）从 YAML 提取真实 bash 门禁片段，mock gh + 合成夹具矩阵 20 例。

## 行为与边界

- D002 合入后每个合规 v* tag 须 Windows + Android（+ mac，#25 后）构建段全部成功才发布；4 个 release secret 成发布链硬依赖（fail-closed）。
- 测试签名 APK 永不进入发布链（负对照门禁强制拒绝）；不生成 AAB（D402）、不做商店、不建自建更新服务器、不借 PAT。
- Windows 段行为零改动。

## 实现定位

- `.github/workflows/release.yml`（android-assets job + publish Android 段）、`desktop/test/release-config.test.mjs`、`desktop/test/release-android-gates.test.mjs`；消费端契约对齐 `mobile/src/business/app-update.ts`（本记录交付时冻结未改；Issue #56 已解除冻结并同步改为 github.com 两跳检查 + 双形态清单 url，门禁夹具随之翻转，合计 60 例）。

## 测试与验收

**代码/夹具层（2026-12-08）**：`npm --prefix desktop test` 179/179（基线 157 + 结构 2 + 门禁夹具 20）；变异证明（递增门禁 `-le`→`-lt`、pinned 正则放宽）真实门禁均拒绝。QA 验收报告 10/10 PASS（Issue #28 评论 2026-12-08T11:05:57Z）。

**真实 CI 发布运行（2026-12-12，v0.1.2，run [48968579917](https://github.com/xjq/qoder-bot/actions/runs/48968579917)）**：

- android-assets job success：apksigner 验签 v1（`--min-sdk-version 23` 强制）/v2/v3 全 true；证书 SHA-256 指纹匹配正式 pin `37c177ca522a5629944636723d12795e017691699fa321602f1ae78f52db01d2`；aapt2 读回 `QoderBot-Android-0.1.2.apk versionCode=3 sha256=15566828884b980ab7af925f5662c1f3a3e77405d97ca225ce87b69d116ac3dd`（versionName==tag 去 v、versionCode==app.json 3）。
- 双负对照真实拒绝：`Tampered APK rejected as expected`、`Wrong-cert control rejected by release pin assertion as expected`（测试轨 artifact 真实下载对照）。
- 递增门禁真实执行：`previous full release v0.1.1 has no android-update.json, no Android baseline, pass`（无基线通过并记录，符合设计）。
- publish 三方一致读回：`Android release assets verified: versionCode=3 url=https://api.github.com/repos/xjq/qoder-bot/releases/assets/869844187 sha256 OK`。
- 发布后独立复核（本地，2026-12-12）：`android-update.json` 三字段与已发布资产一致；清单 url 匿名 `Accept: application/octet-stream` 首跳 302 → `release-assets.githubusercontent.com`（R1 实测链，D407 重定向白名单内）；经清单 url 匿名下载 APK 实算 sha256 与清单逐字一致；APK 资产匿名下载 HTTP 200。
- 发版准备：`mobile/app.json` version 0.1.0 → 0.1.2、versionCode 2 → 3（提交 `c0628cd`）；mobile ci + test 292/292 + typecheck 通过。

## 未验证面与剩余范围

- D407 真机全链路验收（新/同/旧 versionCode、损坏 sha256、错误证书、越界重定向、中断下载、系统安装拒绝 → 覆盖安装 → 冷启动只读恢复）：本发布提供首个真实更新源，真机执行仍待设备与授权（D407 plan 保留）。
- 递增门禁对真实「同/旧 versionCode」release 的拒绝路径：真实 CI 仅触发无基线通过分支；同/旧拒绝由夹具矩阵 20 例覆盖，留待下一次发布天然取证。
- D406 里程碑 B（同签名覆盖升级烟测）与密钥双离线备份持有人确认：仍待（D406 plan 保留）。
- 新形态清单（构造 github.com 下载直链）的真实 Release 端到端：Issue #56 修订后的门禁仅经 60 例夹具单测与 CI 验证，未真实跑发布；待下一个 `v*` tag Release 产出后补测，见 [Issue #56 切片交付记录](./2026-12-13-issue56-android-update-github-source.md)。