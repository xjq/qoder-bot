# 2026-12-08 D405 Android 应用内更新纯逻辑核心归档（里程碑 C 先行切片）

原规划编号：D405（docs/plans/deployment/2026-12-05-D405-android-auto-update.md，合并片；本记录仅归档已交付的**里程碑 C 纯逻辑核心切片**，整片未完成）。
Issue：[#11](https://github.com/xjq/qoder-bot/issues/11)（设计评论 2026-12-06、R1 修订 2026-12-06），已随 PR 合并关闭（原生状态 Done）。
PR：[#20](https://github.com/xjq/qoder-bot/pull/20)（merge commit `747e765`，2026-12-07T14:41:46Z；R1 迭代 head `4e0a7a2`）。
剩余范围跟踪：里程碑 A（正式签名实施）/B（同签名覆盖升级烟测）→ [D406 plan](../plans/deployment/2026-12-07-D406-android-release-signing.md)（Issue #26）；里程碑 C 原生适配 + UI 接线 + 真机验收 → [D407 plan](../plans/deployment/2026-12-07-D407-android-update-native-ui.md)。D405 原 plan 移除后由上述两片接续，不保留两份现行计划。

> **后续修订（2026-12-13，Issue [#56](https://github.com/xjq/qoder-bot/issues/56) / PR [#71](https://github.com/xjq/qoder-bot/pull/71)，merge `dc996d9`）**：本记录中的 `api.github.com` 检查链路与 R1 URL 锚点定案已被取代——检查改两跳全 `github.com` Releases 下载链路（零匿名 REST 配额），`manifest.url` 双形态兼容（新 pinned 下载直链 + 旧 api 资产 URL），`sizeBytes` 恒 null；「控制器冻结」声明由 Issue #56 显式解除。现行行为以 [Issue #56 切片交付记录](./2026-12-13-issue56-android-update-github-source.md) 为准，下文保留为 D405 交付时点的历史记录。

## 实际交付范围

Android 应用内更新编排的**纯逻辑核心**（零新增依赖、零原生 import，经注入端口与 jest 合成夹具独立验证；本切片暂无消费方，端到端 App 行为属 D407）：

- `AppUpdateController` + 适配端口接口（fetchJson/download/hashFile/apkCertSha256/installApk/deleteFile）；状态机 `idle→checking→available→downloading→verifying→ready→installing/failed`，相位守卫串行化，无自动重试。
- 检查（历史形态，已由 Issue #56 改为 github.com 两跳）：匿名 `GET api.github.com/repos/xjq/qoder-bot/releases/latest`，draft/prerelease 防御，定位 `android-update.json` 资产；无 Android 资产（仅 Windows release）优雅判无更新。
- 清单：D001 冻结 schema `{versionCode,url,sha256}` 严格校验；versionCode 严格大于才升级，同/旧不降级。
- URL 信任锚点（R1 定案，**已由 Issue #56 修订**：首跳改 pinned `github.com` 下载直链，旧 api 资产形态保留为兼容第二形态，`github.com` 重定向跳附加 pinned-repo 路径前缀）：首跳 pinned-repo 资产路径 `https://api.github.com/repos/xjq/qoder-bot/releases/assets/<纯数字>`（无 query/fragment）；重定向 host 白名单 `release-assets.githubusercontent.com` + `objects.githubusercontent.com` + `api.github.com`；https 强制、拒显式非默认端口、拒 userinfo/子域伪装；download 逐跳 guard，越界 fail-closed 中止后续跳且错误码不被覆盖；下载显式 `Accept: application/octet-stream`。
- 校验：先 sha256 后证书指纹；pin null/畸形 fail-closed（`UPDATE_CERT_PIN_UNAVAILABLE`），测试签名证书不符拒绝（`UPDATE_CERT_MISMATCH`），测试签名包不得进入安装。
- 失败语义：任一下载后失败删除自身半成品、保留原应用与用户数据、脱敏静态文案、无半安装状态；下载/安装双重确认，不静默安装。

## 行为与边界

- 不借云 PAT 认证更新源；不发布 Release（D001/D002 职责）；不改共享核心、BFF、`docs/api-contract.md`、release.yml、UI/app.json；不做商店渠道/AAB（D402）/iOS。
- 模块冻结（历史约束，**已由 Issue #56 显式解除**）：D407 不改不重做本控制器与其 103 项测试（Issue #11 后续片设计评论定案）；Issue #56 授权修改 `app-update.ts` 及其单测以切换更新源，六端口原有职责与 fail-closed 语义不变（新增 `resolveLatestTag` 端口）。

## 实现定位

- [mobile/src/business/app-update.ts](../../mobile/src/business/app-update.ts)（控制器与端口接口）。
- [mobile/src/test/app-update.test.ts](../../mobile/src/test/app-update.test.ts)（交付时 103 项合成夹具：版本比较、清单校验、两级白名单越界矩阵、pin/sha256 失败、多跳中止、双重门槛、失败保留、release 防御等；Issue #56 后扩至 193 项，覆盖 github.com 两跳、双形态清单与 tag 交叉校验）。

## 测试与验收记录

**开发自测（2026-12-07，Linux x64 / Node v26.3.0，R1 迭代后）**：`npm --prefix mobile test -- --runInBand` 235/235（11 套件；既有 132 项无失败、断言未弱化；app-update 69→103）；`npm --prefix mobile run typecheck` 通过。Prove-It：旧行为套用新测试 28 失败/75 通过，新行为 103/103。改动面仅 2 个 mobile 文件，零新增依赖。

**QA 复验（2026-12-07，PR #20 head `4e0a7a2`）**：黑盒 164/164、Prove-It 6/6、静态 14/14，PASS 不阻塞合入（Issue #11 后续片设计评论引用）。用户确认后合入 master。

## 未验证面与剩余范围

- 里程碑 A 正式签名身份、里程碑 B 同签名覆盖升级烟测：A 实施已随 PR #31 合入，A 级 CI 真实运行证据由 v0.1.2 android-assets 段（同构签名序列）提供；B 专用设备授权仍待补，见 D406 plan 状态。
- 里程碑 C 原生适配真实实现与 UI 接线：已随 D407（PR #36，2026-12-12）合入；真机 mechanics 矩阵与真实 GitHub Releases 源全链路仍待真机执行。真实更新源已随 v0.1.2 发布首次可达（[D002 归档](./2026-12-12-D002-release-android-assets.md)）。
- 待确认项 5（UI 入口）/6（大文件哈希真机评估）/7（versionCode 策略）/8（新增依赖选型）归 D407 评审。
- 本切片为纯逻辑合成证据，不构成 Android 真机验收，也不代表应用内更新对用户可用。

## 关联

- [Issue #11](https://github.com/xjq/qoder-bot/issues/11) · [PR #20](https://github.com/xjq/qoder-bot/pull/20) · [D001 发布流水线](./2026-12-05-D001-github-release-feed.md)
- 接续候选：[D406](../plans/deployment/2026-12-07-D406-android-release-signing.md) · [D407](../plans/deployment/2026-12-07-D407-android-update-native-ui.md) · [D002 归档](./2026-12-12-D002-release-android-assets.md)
- 后续修订：[Issue #56 Android 更新源改用 github.com Releases（PR #71）](./2026-12-13-issue56-android-update-github-source.md)