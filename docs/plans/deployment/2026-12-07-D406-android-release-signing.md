# 2026-12-07 D406 Android 正式签名实施 + 同签名覆盖升级烟测（D405 里程碑 A 实施 + B）

日期：2026-12-07
编号：D406（承接 #11 D405 里程碑 A/B；D405 纯逻辑核心已由 PR #20 合入，A/B 验收未完成，#11 随合并关闭后由本片接续跟踪）
类别：部署（deployment）
目标端：Android 原生客户端 + CI 签名流水线
状态：里程碑 A 已实施合入（PR #31，merge commit `8391459`，2026-12-08；Issue #26 已关闭 Done）；A 级 CI 真实运行证据已由 v0.1.2 发布 run 48968579917 的 android-assets 段（同构复制本片签名序列）提供：v1/v2/v3 验签全 true + 正式指纹匹配 + 双负对照真实拒绝 + aapt2 读回 versionCode=3（2026-12-12，见 [D002 归档](../../features/2026-12-12-D002-release-android-assets.md)）；里程碑 B 专用设备授权未批、密钥双离线备份待持有人确认；整片完成判定未满足，plan 保留
类型：新增实施 + 验收补齐（A→B 严格串行）
基线：master `4b3b0bf2ada02698d38a2ef710df40de9bf0a4a2`；仅静态核验。
参考：#11 设计评论（2026-12-06）、R1 修订（2026-12-06）、后续片设计（2026-12-07）。
Issue：https://github.com/xjq/qoder-bot/issues/26

## 单一目标

把已授权的正式签名身份落成 CI 签名能力（里程碑 A 实施），并在专用设备上完成同正式签名覆盖升级后凭据/缓存只读恢复烟测（里程碑 B）；任一环节失败保留原应用与用户数据。

## 已就绪的授权与物料（2026-12-07 核验）

- 密钥持有人：仓库所有者 xjq；keystore 于 2026-12-07 本地生成，alias `qoderbot`，RSA 2048 / SHA384withRSA，有效期 2026-12-07 → 2056-11-29。
- 4 个 CI secret 已配置（2026-12-07 15:23–15:24 UTC，仅核验名称与更新时间，不读取值）：`ANDROID_RELEASE_KEYSTORE_BASE64`、`ANDROID_RELEASE_STORE_PASSWORD`、`ANDROID_RELEASE_KEY_ALIAS`、`ANDROID_RELEASE_KEY_PASSWORD`。
- 正式证书 SHA-256 指纹（公开 pin 锚点）：`37c177ca522a5629944636723d12795e017691699fa321602f1ae78f52db01d2`。
- 测试 secret `ANDROID_TEST_KEYSTORE_BASE64` 保留，测试轨不受影响。

## 本次范围与不做

里程碑 A 实施：
- CI 正式签名路径：secret 注入 → base64 解码临时 keystore → Gradle `-Pandroid.injected.signing.*` 注入（与 android-package.yml L57–64 同构）；口令全部走 secret，不再明文；产物与测试路径隔离，测试 workflow 保留供开发/测试包。
- 验签矩阵：`apksigner verify --verbose --print-certs` v1/v2/v3 全过 + 证书 SHA-256 指纹断言匹配上述 pin 锚点；错误证书/篡改包对照必须失败。
- `mobile/app.json` 增加显式 `android.versionCode`（建议起始 2、每发布 +1，保留 1 为测试包历史；起始值设计阶段定案）；versionName ↔ tag ↔ versionCode 一致性门禁归 D002。
- 正式证书指纹与密钥身份事实记录入正式文档（公开信息），作为 D407 pin 常量来源。
- 工作流落点（android-package.yml 增 job vs 独立 workflow）设计阶段定案。

里程碑 B：
- 用 A 的批准身份构建同签名旧/新两个 versionCode 测试包（合成配置，非发布产物）。
- 专用设备 + 独立测试用户 + 合成 PAT/历史 + 模拟上游（禁真实云）：旧包写入合成数据 → `adb install -r` 覆盖 → 冷启动只读恢复一致性（SecureStore 凭据可读、SQLite 按 PAT 指纹恢复、启动 init 与前台 reconcile 正常、crash buffer 检查）。
- 恢复失败保留原数据；不卸载清数据、无明文回退。

不做：不生成 AAB（D402）；不做商店发布；不做 iOS；不发布 Release（D002 职责，实际发布另行授权）；不读取/迁移真实用户数据；不把测试→正式换证当普通覆盖升级（现有测试签名设备保留测试轨，重装须另行批准）；不改 `release.yml`（D002）；不改 D407 冻结控制器。

## 现状交叉核验（master 4b3b0bf）

- `.github/workflows/android-package.yml` L48–76：仅测试 keystore 解码 + `androiddebugkey`/`android` 测试签名 + 测试指纹 `fac61745…` 断言；无正式签名 job。
- `mobile/app.json`：无显式 `android.versionCode`（prebuild 默认 1）。
- `docs/features/2026-11-29-android-ios.md` L30/L90：现有 APK 为 Android Debug 测试签名，正式发布须自有签名。
- #11 已关闭但关闭原因为 PR #20 合并（仅 C 纯逻辑）；A/B 无验收证据，`docs/features/` 无 D405 记录。

## 前置依赖与冲突

- A 实施前置已解除（密钥授权 + secret 就绪）；签名机由 CI ubuntu-latest + setup-android 承载（沿用现有 workflow 模式）。
- B 前置：专用设备 + 合成数据授权（待确认项 2）；缺则 B 如实标未验证。
- D407 的 pin 常量与 D002 的签名消费均依赖本片 A 交付。

## 独立验证

- A：CI 真实运行产物 `apksigner verify` v1/v2/v3 全过且指纹匹配 `37c177ca…`；错误证书/篡改对照明确失败；versionCode 读回与设定一致；mobile jest/typecheck 回归全绿（app.json 改动后 prebuild 验证）。
- B：升级前后包/证书/版本哈希、合成数据一致性对照、冷启动只读恢复与 crash buffer 证据；失败保留原数据。
- 不以测试签名冒充发行签名；模拟或其它端证据不能替代 Android 真机验收。

## 完成判定

- A 证据齐全 = A 完成；B 缺设备/授权时如实标未验证，整片不宣称完成。
- 验收完成后按规划规则先写 `docs/features/` 记录再移除 plan；通过不授权推送/合并/发布。

## 待确认项

1. 密钥备份方式确认（持有人已生成并配置 secret；双离线备份落实情况由持有人确认）。
2. B 专用设备与合成数据授权。
3. versionCode 起始值与递增规则定案（建议 2 起、+1/发布）。
4. 正式签名工作流落点（增 job vs 独立 workflow）。

## 边界

本 Issue 创建经用户 2026-12-07 明确批准；不授权开发、提交、合并、推送或发布。plan 文件即本文件（2026-12-07 经用户批准提交 master），Issue 正文与本文件同源。
