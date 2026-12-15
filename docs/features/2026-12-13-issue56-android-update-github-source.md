# 2026-12-13 Issue #56 Android 应用内更新改用 github.com Releases 下载源（切片交付记录）

- 编号：无独立 plan 编号（缺陷修复 Issue 直接建单，分类 `deployment`）；修订 D405 R1 URL 锚点定案与 D002 清单 url 机制
- Issue：[#56](https://github.com/xjq/qoder-bot/issues/56)（设计评论 2026-12-13T09:56:29Z，测试报告 2026-12-13T14:38:07Z；已随 PR 合并关闭）
- PR：[#71](https://github.com/xjq/qoder-bot/pull/71)（merge commit `dc996d90b38771fa3f276f41aa298e9ca7ac7a93`，2026-12-13T14:53:22Z 合入 master；实施提交 `933a2f0`，分支 `deployment/issue56-android-update-github-source`）
- 类型：缺陷修复 / 更新源链路改造（Android 业务层 + GitHub Release 流水线 + 门禁测试，7 个文件）
- 完成判定：**切片合入，待真机与新形态清单端到端验收**。单一目标（绕开 `api.github.com` 匿名 REST 限流）在可验证范围内达成并有真实网络差分证据；Android 真机全链路（检查→下载→校验→安装）与「新形态清单真实 Release 端到端」未执行，D406 里程碑 B / D407 真机验收既有待验项不因本记录视为完成。

## 背景与根因（实测证据）

真机点击 Android 设置页「检查更新」提示「检查更新失败，请稍后重试」，共享代理/VPN 出口 IP 下高频复现。

- 旧检查链路两跳匿名 `api.github.com` REST（`releases/latest` + `releases/assets/<id>` 取 `android-update.json`），清单 `url` 又是第 3 次 api 资产请求。
- GitHub 匿名 REST 配额 **60 次/小时/IP**（实测响应头 `x-ratelimit-limit: 60`），耗尽返回 HTTP 403 `API rate limit exceeded`。
- 适配器非 200 抛不带 `status` 的普通 `Error`，控制器 `fail()` 统一折叠为 `UPDATE_CHECK_FAILED`，无法区分限流与普通网络故障。
- 对照桌面端 `desktop/src/updates.mjs` 走 `github.com` 网页下载链路，不消耗该配额（本次未改桌面行为）。

## 实际交付范围

### Android 更新核心（`mobile/src/business/app-update.ts`）

- **检查链路改两跳全 `github.com`，零 `api.github.com` 配额消耗**：`releases/latest` 302 → pinned tag 正则捕获 `vX.Y.Z` → `releases/download/<tag>/android-update.json`（302 → CDN → 200）。
- 新增端口 `resolveLatestTag(url): Promise<string | null>`；`fetchJson`/`download` 非 200 错误携带 `status` 供控制器区分。
- **`manifest.url` 双形态兼容**：新形态 pinned `github.com` 下载直链（正则反向引用绑定 tag 版本与 APK 文件名版本），旧形态 api 资产 URL（v0.1.3 及更早清单）继续接受；新形态额外交叉校验清单 tag == 解析出的 latest tag，拒绝跨 Release 拼接。
- **重定向白名单**：新增 `github.com`，且其跳附加路径前缀 `^/xjq/qoder-bot/releases/(download|tag)/`（严于纯 host 白名单）；`release-assets.githubusercontent.com` / `objects.githubusercontent.com` 维持 host 级白名单；`api.github.com` 保留仅供旧形态清单的资产下载跳。
- **404 语义**：仅定位跳与清单跳的 404 映射为优雅无更新（`upToDate`）；403/429/500 等保持既有脱敏文案，**不新增用户可见错误码**。
- `sizeBytes` 恒 `null`（删除 `resolveSize`，不再读 API `assets[].size`）；UI 既有 null 隐藏大小路径，**零 UI 改动**。
- 移除检查跳的 `Accept: application/vnd.github+json`；下载首跳 `Accept: application/octet-stream` 保留（旧形态 api 资产下载必需）。
- `versionName` 继续取 latest tag 去 `v` 前缀；清单三字段 schema `{versionCode, url, sha256}` 与 versionCode 严格大于才升级的规则不变。

### 适配层（`mobile/src/business/app-update-adapters.ts`）

- `resolveLatestTag`：首跳先过 `isPinnedLatestUrl` guard、`redirect: 'manual'`、只读 `Location` 不跟随；`404` 与 `200`（无 tag 重定向）→ `null`（保守判无更新，PR 披露的非阻塞默认项 7），其余非 3xx 抛携带 `status` 的错误。
- `fetchJson` / `download` 非 200 错误携带 `status`；`MAX_HOPS=5`、逐跳先 guard 后请求、越界零后续请求语义不变。

### Release 流水线（`.github/workflows/release.yml`）

- 清单 `url` 改为**构造** `https://github.com/${GITHUB_REPOSITORY}/releases/download/${TAG}/${apk}`，不再读回 `assets[].url`；按 `RELEASE_ID` 读回仅用于断言 APK 资产存在。
- pinned 门禁校验构造 URL 的 repo/tag/文件名三段 + 传输约束（https、`github.com`、无显式端口/userinfo/query/fragment）；tag 规则含 `-rc.N`/`-beta.N`，**prerelease 发布通道不受影响**（客户端侧更严的 `vX.Y.Z` 正则只消费正式 Release）。
- publish 读回断言改为 `pub_url == 构造下载直链`；三方哈希一致与 versionCode 递增门禁不变（继续走 CI 认证 `gh api`，5000 次/小时，无匿名限流问题）。
- 头部与步骤注释同步改写：R1 决策 1「不用 browser_download_url / 取 `assets[].url`」表述更新为「清单 url 用构造的 pinned github.com 下载直链」。

### 测试

`mobile/src/test/app-update.test.ts`（103 → 193）、`mobile/src/test/app-update-adapters.test.ts`（30 → 61）、`desktop/test/release-android-gates.test.mjs` + `desktop/test/release-config.test.mjs`（合计 60，夹具与拒绝矩阵翻转为新形态合法、api 资产 URL 作为清单 url 被拒）。

## 行为与边界

**保留的安全边界（全部不变）**：匿名不借用户云 PAT、强制 HTTPS、拒非默认端口与 userinfo、首跳 pinned-repo 校验、逐跳先 guard 后请求、越界 `UPDATE_URL_FORBIDDEN` 且零后续请求、`MAX_HOPS=5`、先 SHA-256 再正式签名证书指纹 pin（`37c177ca…01d2`，pin 缺失/畸形 fail-closed）、下载与安装双重用户确认、失败删除自身半成品并保留原应用与用户数据、脱敏静态文案。

**不改**：桌面端（Windows/macOS）更新行为、共享核心、`docs/api-contract.md`（契约版本不变）、iOS（`useAppUpdate` enabled=false 零行为）、`AppUpdateSection.tsx` / `useAppUpdate.ts` UI 层、证书 pin 值、清单三字段 schema、preflight/increment gate。

**不做**：自建更新服务器/CDN、借用 PAT 认证 GitHub、iOS/AAB/应用商店、自动重试或轮询、为旧客户端保留旧形态过渡 Release。

### 跨版本兼容矩阵（设计 §3.5 披露，随合入定案）

| 客户端 | latest Release 清单 | 行为 |
|---|---|---|
| 新 | 旧形态（实测 v0.1.3，api 资产 url） | 检查走 github.com 不受限流；APK 下载仍走 api 资产 URL（**过渡期残留限流面**，随下一 Release 消除） |
| 新 | 新形态（下一 Release 起） | 检查与下载全链路 github.com，零 REST 配额消耗 |
| 旧（v0.1.2/v0.1.3） | 新形态 | 旧 `isPinnedAssetUrl` fail-closed 拒绝（`UPDATE_URL_FORBIDDEN`），无法应用内自升级，需一次性从 Releases 页手动下载安装；D406/D407 验收未完成，受影响仅测试设备 |

归档时点（2026-12-13）线上 latest 仍为 **v0.1.3 旧形态清单**：`{"versionCode":4,"url":"https://api.github.com/repos/xjq/qoder-bot/releases/assets/874435650","sha256":"9a3408ff…"}`，即当前处于矩阵第一行过渡期。

## 实现定位（master `dc996d9`）

- [mobile/src/business/app-update.ts](../../mobile/src/business/app-update.ts)：`:48-51` 端口契约（`resolveLatestTag` + status 语义）、`:76-81` `RELEASE_LATEST_URL`/`MANIFEST_ASSET_NAME`/`RELEASE_TAG_LOCATION`、`:88-92` `REDIRECT_HOSTS`、`:96` `GITHUB_REDIRECT_PATH`、`:101` 旧形态 `PINNED_ASSET_PATH`、`:105` 新形态 `PINNED_DOWNLOAD_PATH`（反向引用 `\1`）、`:142-148` `parseHttpsUrl`、`:151-166` `isPinnedAssetUrl`/`isPinnedDownloadUrl`、`:170-174` `pinnedDownloadTag`、`:177-183` `isPinnedLatestUrl`、`:187-192` `isAllowedRedirectUrl`、`:199-210` `parseUpdateManifest`（`:207` 双形态）、`:254-291` `check()`（`:258-263` tag 解析、`:264` 清单 URL 拼接、`:270-271` 清单 404、`:276-277` tag 交叉校验、`:284` `sizeBytes: null`）、`:107-116` 错误文案表（未新增码）。
- [mobile/src/business/app-update-adapters.ts](../../mobile/src/business/app-update-adapters.ts)：`:25` `MAX_HOPS`、`:102-104` `statusError`、`:110-120` `resolveLatestTag`、`:124` `fetchJson` status、`:135-139` `download` Accept 透传与 status、`:181` 端口装配。
- [.github/workflows/release.yml](../../.github/workflows/release.yml)：`:14-17` 头部契约注释、`:488-493` APK 上传与存在性读回、`:494-496` `download_url` 构造、`:497-516` pinned 门禁、`:517-518` 清单渲染与 `--clobber` 上传、`:582-585` publish `pub_url` 断言；`:120-127`/`:403-415` preflight 与递增门禁（未改）。
- 回归入口：[app-update.test.ts](../../mobile/src/test/app-update.test.ts)、[app-update-adapters.test.ts](../../mobile/src/test/app-update-adapters.test.ts)、[release-android-gates.test.mjs](../../desktop/test/release-android-gates.test.mjs)、[release-config.test.mjs](../../desktop/test/release-config.test.mjs)。

## 测试与验收记录

**CI（PR head `933a2f0`）**：`CI gate` 全绿，run [49121520567](https://github.com/xjq/qoder-bot/actions/runs/49121520567)（Desktop tests & build / Mobile tests & typecheck / Web tests & build 均 pass，Server 按路径过滤 skip）。

**开发自测（2026-12-13，PR 正文）**：基线 master app-update 4 套件 154 通过；Prove-It 将生产代码临时还原为 `origin/master` 后新测试 30+ 用例失败，还原后 `cmp` 字节一致、同批 265 通过；mobile 全量 18 套件 439 通过、typecheck 干净；desktop 全量 240 通过（含发布门禁 60）。

**QA 验收（2026-12-13，Issue #56 / PR #71 测试报告，结论通过）**：

- 设计一致性 A1–A8 全部 ✅（7 个改动文件逐项对照设计 §3.1–§3.4；「不改」边界经 diff 文件清单确认零触碰）。
- 真实网络匿名取证 N1–N7：`api.github.com/rate_limit` 基线 limit=60；旧链路每跳消耗配额（used 0→1）；`github.com/releases/latest` 302 → `releases/tag/v0.1.3`；`releases/download/v0.1.3/android-update.json` 单次 302 → CDN → 200（170 字节三字段清单）；APK Range 请求 302 → CDN → 206（total 80899667，首 1KB 经 `file` 确认 APK）；旧形态清单 url 匿名 302 兼容路径 intact；**三跳 github.com 零 REST 配额消耗**（复核 used=2）。
- 真实控制器链路 S1–S5（导入生产 `app-update.ts` + 按适配器语义实现的 node-fetch 端口，真实公网）：`localVersionCode=1` → available（`0.1.3`/versionCode 4/`sizeBytes:null`，请求日志零 api 请求）；`=4` → upToDate 零下载；`confirmDownload()` 经旧形态 api url 下载完整 80,899,667 字节 APK，实算 SHA-256 `9a3408ff…62158` 与清单一致、openssl 提取证书 DER SHA-256 `37c177ca…01d2` 与 pin 一致 → ready；篡改 1 字节 → `UPDATE_HASH_MISMATCH` 且残留清理；pin=null → `UPDATE_CERT_PIN_UNAVAILABLE` 先于证书读取拒绝。**合计 11/11 PASS**。
- 安全回归 fail-closed：篡改 SHA-256、错误证书签名、pin 缺失/畸形、非本仓库路径、非白名单重定向、`github.com` 跨仓库跳、错 tag/错文件名/query/fragment/http/userinfo/非默认端口/子域伪装均拒绝且错误码不被覆盖；越界跳后续零请求。
- 零 UI 改动，无 UI 截图项。证据与可复跑脚本保留在本机 `qa-outputs/qoder-bot/20261213-223500-pr71/`（`evidence/` curl 与 live 日志、`cases/live-update-chain.mjs`、真实 APK 保留 7 天）。

**归档阶段复核（2026-12-13，本地 master `dc996d9`，Linux x64 / Node v26.3.0，仅只读验证不改代码）**：

```bash
npm --prefix mobile test -- --runInBand                                  # 18 套件 439 通过
npm --prefix mobile test -- --runInBand --testPathPatterns app-update    # 4 套件 275 通过
npm --prefix mobile run typecheck                                        # tsc --noEmit 干净
npm --prefix desktop test                                                # 240 通过
(cd desktop && node --test test/release-android-gates.test.mjs test/release-config.test.mjs)  # 60 通过
curl -sS -o /dev/null -D - https://github.com/xjq/qoder-bot/releases/latest                   # 302 → releases/tag/v0.1.3
curl -sSL https://github.com/xjq/qoder-bot/releases/download/v0.1.3/android-update.json       # 旧形态 api 资产 url（过渡期）
```

## 未验证面与剩余范围

1. **Android 真机全链路未执行**（设置页检查→下载→SHA-256/证书校验→安装 intent→覆盖安装→冷启动只读恢复）：QA 主机无 adb/真机/云手机接入；expo 原生适配器（expo/fetch、File 流式写、PackageManager 证书指纹、IntentLauncher）未在真机运行，S3 证书指纹为 Linux openssl 提取实算（方法学差异已披露）。归 [D407 plan](../plans/deployment/2026-12-07-D407-android-update-native-ui.md) 继续跟踪。
2. **新形态清单端到端未实测**：~~当前 latest v0.1.3 清单仍为旧形态~~（2026-12-15 更新：v0.1.4 已产出首个新形态清单并验证——`android-update.json` = `{versionCode:5, url:"https://github.com/xjq/qoder-bot/releases/download/v0.1.4/QoderBot-Android-0.1.4.apk", sha256:"8532bc17…"}`，release.yml 新门禁真实 CI 运行通过（run 49529989150）；独立匿名按清单 url 下载 APK 实算 sha256 逐字一致，检查与下载全链路 github.com 零 REST 配额。**真机**检查→下载→安装端到端仍待执行，归 D407）。
3. **403 限流现场未直接复现**：QA 出口配额新鲜（60/60），根因由「旧链路每跳消耗配额 vs 新链路零消耗」差分证据 + Issue 既有 403 实测记录支撑。
4. **旧客户端对新形态清单 fail-closed 需一次性手动升级**：设计已披露，未实测（依赖第 2 项），受影响仅测试设备。
5. **过渡期残留限流面**：latest 仍为旧形态时 APK 下载仍走 api 资产 URL（S3 实测消耗 1 次配额），随下一 Release 消除，非缺陷。（2026-12-15 更新：v0.1.4 起 latest 清单已为新形态下载直链，该残留限流面已消除。）
6. D406 里程碑 B（同签名覆盖升级烟测、专用设备授权、密钥双离线备份持有人确认）仍待，见 [D406 plan](../plans/deployment/2026-12-07-D406-android-release-signing.md)。
7. `web`/`desktop` 构建与 `server` 测试在 PR 本地未跑（零源码改动于这些表面），由 PR `CI gate` 覆盖。

## 关联

- 上游被修订记录：[D405 Android 应用内更新纯逻辑核心](./2026-12-08-D405-android-app-update-core.md)（R1 URL 锚点与「控制器冻结」声明由本 Issue 显式解除）、[D002 Release 流水线 Android 资产段](./2026-12-12-D002-release-android-assets.md)（清单 url 机制）、[D001 GitHub Release 发布流水线](./2026-12-05-D001-github-release-feed.md)。
- 剩余范围跟踪：[D407 原生适配 + 真机验收](../plans/deployment/2026-12-07-D407-android-update-native-ui.md) · [D406 正式签名与覆盖升级烟测](../plans/deployment/2026-12-07-D406-android-release-signing.md)。
- 移动端实施与回归入口：[docs/mobile.md](../mobile.md)。