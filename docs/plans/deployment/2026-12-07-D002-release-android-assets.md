# 2026-12-07 D002 GitHub Release 流水线 Android 资产段（android-assets job + android-update.json，D001 后续片）

日期：2026-12-07
编号：D002（D001 #9 / #22 发布流水线后续片；R1 决策 3 定案归属：android-assets job 归 D001 后续片，D405/D407 不改 release.yml）
类别：部署（deployment）
目标端：CI 发布流水线（release.yml）+ Android 更新源资产
状态：已发布（2026-12-07 用户批准创建）；设计承接 #11 R1 修订决策 1/2/3 与后续片设计 §4.4，待确认项在设计阶段定案
类型：新增实施
基线：master `4b3b0bf2ada02698d38a2ef710df40de9bf0a4a2`；仅静态核验。
参考：#11 R1 修订（2026-12-06）、#11 后续片设计（2026-12-07）、#26 D406（签名身份/secret/验签能力）、#27 D407（消费端契约）。
Issue：https://github.com/xjq/qoder-bot/issues/28

## 单一目标

在现有两段式发布流水线（tag 触发 build→publish）中新增 Android 资产能力：正式签名 APK 产出 + `android-update.json` 清单挂载 + 版本身份门禁，使 D407 应用内更新在真实源可达；测试签名 APK 永不进入发布链。

## 本次范围与不做

- `release.yml` 新增 android-assets job（替换 L157–161 预留注释）：消费 #26 交付的正式签名能力与 4 个 release secret；产出正式签名 APK（versionCode/versionName 与 tag 对齐）。
- 清单 `android-update.json` 字段冻结 `{versionCode, url, sha256}`：
  - versionCode 用 aapt/apkanalyzer 从 APK 读回（不信任构建输入）；
  - **url 冻结为该 tag 正式 APK 资产的 Release API `assets[].url`（api.github.com 资产 URL，R1 决策 1）**，不得用 github.com browser_download_url（首跳越出 D407 pinned-repo 校验即失败）；
  - sha256 为 APK 实际哈希。
- 门禁：tag ↔ versionName ↔ versionCode 一致性 + versionCode 严格递增（读回比对上一 release 清单）；apksigner v1/v2/v3 + 正式指纹断言复用 #26 验签矩阵；任一失败拒绝挂载。
- publish job 扩展：Android 资产与清单随同 tag 挂载并读回验证（沿用现有 Windows 段读回模式）。
- 更新预留注释中 url 表述为 R1 决策 1 形态。

不做：不生成 AAB（D402）；不做商店；不改 Windows 段行为；不建自建更新服务器；不实际发布 Release（推 tag 发布另行授权，沿用 #22 自动发布语义但首个 Android 正式 release 须用户获批）；不改 D407 控制器/适配器；不借 PAT。

## 现状交叉核验（master 4b3b0bf）

- `.github/workflows/release.yml`：build/publish 仅 Windows 资产（exe/blockmap/latest.yml）；尾部 Android 段为注释预留（「依赖 D405 签名段」）。
- v0.1.0 Release（full）资产仅 Windows 三件；无 android-update.json → D407 真实源检查当前优雅 upToDate。
- `docs/features/2026-12-05-D001-github-release-feed.md` L17/L49：Android 段标未验证、依赖 D405 签名段。
- #26 已就绪：4 个 release secret + 公开指纹 `37c177ca522a5629944636723d12795e017691699fa321602f1ae78f52db01d2`；CI 签名 job 实施归 #26，本片消费其产物模式。

## 前置依赖与冲突

- 依赖 #26 A 交付（正式签名 job/验签矩阵/versionCode 策略）；#26 未合入前本片仅可设计/夹具验证。
- 与 #27 契约互锁：url 形态、清单 schema、重定向白名单（R1 决策 2：release-assets/objects/api）以冻结契约为准，任一侧变更须回 Issue 评审。
- 首个 Android 正式 release 的 tag/versionName/versionCode 组合须用户获批（建议搭乘下一次获批 tag，如 v0.1.1，versionCode 2）。

## 独立验证

- 获批 tag 的 CI 真实运行：APK 验签矩阵全过 + 指纹匹配；清单三字段读回校验（versionCode 读回一致、url 为 pinned api 资产 URL 形态、sha256 与资产哈希一致）；递增门禁对同/旧 versionCode 对照拒绝。
- 匿名 curl 复测清单 url 首跳 302 → release-assets.githubusercontent.com（R1 §2 实测链，真实源验收前复测）。
- 测试签名 APK 注入对照必须被门禁拒绝。
- Windows 段回归：既有 tag 门禁与读回验证不弱化。

## 完成判定

- 获批 tag 运行证据齐全 = 完成；缺 #26 合入或获批发布时如实标未验证，不宣称完成。
- 验收完成后先写 `docs/features/` 记录（更新 D001 features 文档 Android 段状态）再移除 plan；通过不授权推送/合并/发布。

## 待确认项

1. android-assets job 与 #26 签名 job 的复用方式（同 workflow 复用 vs 独立构建后下载 artifact，设计阶段定案，避免重复签名构建）。
2. 首个 Android 正式 release 的 tag 与 versionCode 组合获批。
3. 递增门禁的「上一 release 清单」读取源（GitHub API 匿名读 latest 清单 vs workflow 变量，设计阶段定案）。

## 边界

本 Issue 创建经用户 2026-12-07 明确批准；不授权开发、提交、合并、推送或发布。plan 文件即本文件（2026-12-07 经用户批准提交 master），Issue 正文与本文件同源。
