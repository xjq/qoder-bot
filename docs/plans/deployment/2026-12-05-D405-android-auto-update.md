# 2026-12-05 D405 Android 自动更新（正式签名 + 覆盖升级烟测 + 应用内更新，合并片）

日期：2026-12-05
编号：D405（承接并合并 D401 正式签名、D403 覆盖升级烟测；原编号保留追溯，原文件已移除）
类别：部署（deployment）
目标端：Android 原生客户端
状态：已评审（2026-12-05），待开发
类型：新增 + 验收补齐（合并片，三个里程碑严格串行）
基线：`5311882925237d2465f0dcf2975e20e328ea17a1`（master）；仅静态核验。
参考：DS-Bot 第三方参考仓库（本地 `DS-Bot/`，不入版本控制；下文 DS-Bot 路径相对其仓库根）。
Issue：[#11](https://github.com/xjq/qoder-bot/issues/11)

## 单一目标

为 Android 建立正式签名身份（里程碑 A），验证同签名覆盖升级后凭据/缓存只读恢复（里程碑 B），并实现 App 内"检查 → 提示 → 下载 APK → sha256 + 证书指纹校验 → 引导系统安装"（里程碑 C），失败保留原应用与用户数据。

## 参考边界（如实说明）

- DS-Bot 移动端**没有应用内 APK 自更新**：其 Updates 设置页管理插件/Bot 更新（`mobile/src/screens/settings-pages.tsx` L715–761），APK 仅作为 Release 资产供手动下载（`.github/workflows/release.yml` L328–420）。里程碑 C 为 qoder-bot 新增设计，无直接先例。
- 借鉴 DS-Bot：自生成 upload keystore + CI secret 注入 + `apksigner verify` v1/v2/v3 验签矩阵（`release.yml` L371–409）；Release 资产结构。

## 本次范围与不做

里程碑 A（原 D401 范围）：
- 生成/批准长期 release keystore，明确密钥持有人、保管与备份；CI 经 secret 注入签名（不写入 Git/日志/文档）。
- 正式签名 APK 产物身份核对：包名/版本、公开证书指纹、完整哈希、错误证书/篡改拒绝。
- 先决策测试→正式签名路径：不同证书默认不兼容覆盖，现有测试签名应用保留，不卸载清数据、不直接换证覆盖；当前 0.1.0 未发布无存量用户，换证窗口成本最低（评审记录）。
- 不生成 AAB（D402 另片）、不做商店发布。

里程碑 B（原 D403 范围）：
- 同一批准签名身份的旧/新两个测试包，隔离设备/合成配置与历史，`adb install -r` 覆盖升级 + 冷启动只读恢复一致性/失败保留。
- 不读取/迁移真实用户数据，不把测试→正式签名转换当普通覆盖升级，不新增缓存迁移功能。

里程碑 C（新增应用内更新）：
- 检查：`GET https://api.github.com/repos/xjq/qoder-bot/releases/latest`（排除 draft/prerelease），比对 `versionCode`（升级必须更高）与 `versionName`。
- 清单：消费 [D001](../../features/2026-12-05-D001-github-release-feed.md) 挂载的 `android-update.json`（versionCode、apk url、sha256）。
- 校验：下载 APK 先验 sha256，再验签名证书指纹与 App 内 pin 的里程碑 A 正式证书指纹一致（PackageManager 读取 APK 签名证书），任一失败明确提示并删除半成品。
- 安装：提示确认后经 FileProvider + 系统安装器引导（`REQUEST_INSTALL_PACKAGES` 权限），App 内确认与系统安装确认双重门槛。
- 检查时机：启动一次 + 设置页手动；不轮询（匿名 API 60 次/小时/IP）；更新检查不得干扰启动 init 与前台 reconcile。
- 重定向白名单：`api.github.com` + `objects.githubusercontent.com`，越界判失败。

不做：不静默安装；不做商店渠道（上架另行决策）；不做 iOS；不借云 PAT 认证更新源；不发布 Release（D001 职责，实际发布另行授权）。

## 现状交叉核验

- 现有 Release APK 为测试 keystore 签名（[android-package.yml L48–76](../../../.github/workflows/android-package.yml#L48-L76)，转引原 D401）；[移动功能 L89–91](../../features/2026-11-29-android-ios.md#L89-L91) 要求正式发布自有签名且不得卸载解决不一致。
- 同测试证书覆盖安装/启动修复已有记录（[移动功能 L33–38](../../features/2026-11-29-android-ios.md#L33-L38)，转引原 D403），但未读取真实凭据/缓存，不能外推正式签名升级通过。
- 启动链路：[App.tsx L42–62](../../../mobile/App.tsx#L42-L62) 启动 init 与前台 reconcile（转引原 D403）。
- 存储：[credentials.ts L12–22](../../../mobile/src/business/credentials.ts#L12-L22) 系统凭据适配、[runtime.ts L8–17](../../../mobile/src/business/runtime.ts#L8-L17) 本地缓存注入（转引原 D403）。
- 版本/包名：[app.json L5–11](../../../mobile/app.json#L5-L11) com.qoderbot.mobile（转引原 D401）。

## 前置依赖与冲突

- 里程碑 A 前置：密钥保管授权、签名机器/工具、测试→正式路径决策；缺任一项标未验证。
- 里程碑 B 依赖 A 的批准身份与同签名旧/新两包、专用设备/合成数据授权。
- 里程碑 C 依赖 A 的公开证书指纹（pin 锚点）与 D001 的正式 APK + 清单资产；测试签名包不得进入 C 流程。
- 新增权限（REQUEST_INSTALL_PACKAGES）与原生安装适配已经评审确认范围，不顺带扩其他权限。
- 原 D401/D403 文件已并入本片移除；[D402](./2026-12-05-D402-android-aab.md) 的签名依赖改指向本片里程碑 A。

## 独立验证

里程碑 A：
- 环境：批准签名机与隔离产物目录，不连接用户手机、不打开真实 App 数据。
- 成功：`apksigner verify` v1/v2/v3 全过且证书匹配批准身份；错误证书/篡改对照明确失败。
- 失败：正式包仍用测试证书、证书误匹配、签名失败被当成功、换证覆盖/卸载清数据。

里程碑 B：
- 环境：专用设备/独立测试用户、合成 PAT/历史、模拟上游，禁真实云。
- 产物：升级前后包/证书/版本哈希、合成数据一致性、冷启动只读恢复结果。
- 成功：覆盖升级保留合成配置/已确认历史；恢复失败保留原数据。
- 失败：不同签名误入流程、升级清数据、凭据丢失/明文回退、只看启动成功忽略崩溃。

里程碑 C：
- 矩阵：新版本/同版本/更旧 versionCode/损坏 sha256/错误证书指纹/越界重定向/中断下载/系统安装拒绝，各态可见提示、原应用与数据不变、无半安装状态。
- 真机全链路：获批 prerelease 源检查→下载→双重确认→覆盖安装→冷启动只读恢复（与里程碑 B 证据衔接）。
- 隔离：不输出 PAT/正文；拒绝后不卸载清数据重试。
- 本次未写代码、未签名、未安装、未联网。

## 完成判定

- 三个里程碑证据齐全为完成；任一里程碑缺授权/环境时如实标未验证，整片不宣称完成。
- 不以模拟源冒充真实源验收，不以测试签名冒充发行签名，不以其它端证据替代真机验收。
- 不包含 D402 AAB、商店发布、iOS 或真实用户数据迁移；通过不授权推送/发布。