# 2026-12-05 D001 GitHub Release 两段式发布流水线

日期：2026-12-05
编号：D001（新编号组 D0xx=跨端共享部署，已经评审确认）
类别：部署（deployment）
目标端：共享（Windows 资产优先；Android 资产待 D405 签名段交付后接入）
状态：已评审（2026-12-05），待开发
类型：新增
基线：`5311882925237d2465f0dcf2975e20e328ea17a1`（master）；仅静态核验。
参考：DS-Bot 第三方参考仓库（本地 `DS-Bot/`，不入版本控制；下文 DS-Bot 路径相对其仓库根）。
Issue：[#9](https://github.com/xjq/qoder-bot/issues/9)

## 单一目标

建立"CI 构建产物 → 人工批准后才挂 GitHub Release"的两段式发布流水线，产出 Windows 安装包 + `latest.yml` + Android 更新清单，作为已批准可信更新源（GitHub Releases，用户 2026-12-05 决策）的资产供给。

## 本次范围与不做

- tag 规范 `vX.Y.Z`，与 `desktop/package.json` version、Android `versionName/versionCode` 同步核对。
- 桌面 `publish` 配置改为 `{provider: github, owner: xjq, repo: qoder-bot}`，构建仍 `--publish never`；`latest.yml` 由构建生成、随批准发布挂载（DS-Bot 同模式：`app/electron-builder.yml` L114–120）。
- release workflow 两段式：构建 job 只上传 workflow artifact（DS-Bot `.github/workflows/release.yml` L185–194，含 `latest.yml`）；发布 job 须人工批准触发，`gh release upload <tag> … --clobber` 挂资产（DS-Bot `release.yml` L453–470）。
- Android 资产：正式签名 APK（依赖 [D405](./2026-12-05-D405-android-auto-update.md) 签名段）+ `android-update.json` 清单（versionCode、apk url、sha256），供 D405 应用内更新段消费。
- 不做：不自动发布（无批准不产生任何公开 Release）；不做 macOS/iOS/Linux 资产；不建自建更新服务器；不改现有测试签名工作流的语义。

## 现状交叉核验

- qoder-bot 当前 0 个 Release（GitHub API `list_releases` 空，2026-12-05 核验）；仓库 public，客户端可匿名读取。
- 桌面 `pack/dist` 用 `--publish never`（[桌面端开发说明 §4](../../desktop.md)）。
- [windows-package.yml L39–46](../../../.github/workflows/windows-package.yml#L39-L46) 上传安装包 artifact，不等于更新源（转引原 D202 静态核验，D202 已并入 D204）。
- DS-Bot 先例：构建产物先落 artifact、批准后 `gh release upload` 挂 exe/zip/AppImage/APK 与 latest.yml（`release.yml` L185–194、L419–420、L453–470）。

## 前置依赖与冲突

- Android 正式资产依赖 D405 签名段批准身份；此前流水线验收仅用 Windows 资产，测试签名 APK 不得冒充正式资产。
- 发布 Release 是独立授权动作（AGENTS.md 规则）；本 plan 获批不等于批准任何一次实际发布。
- 原 D202"不发布更新清单、不建服务或改 CI"约束由本片承接（D202 已写明发布元数据是独立后续授权，现已并入 [D204](./2026-12-05-D204-windows-auto-update.md)）。
- 改 CI 需专属工作树与明确授权，不顺带改其他工作流。

## 独立验证

- dry-run：workflow 产出 NSIS exe + `latest.yml`，latest.yml 内 sha512 与 exe 实际哈希一致，artifact 完整可下载。
- 发布门禁：未批准触发时不产生任何公开 Release；批准后资产清单（exe、latest.yml、android-update.json）与 tag 版本一致。
- 真实源验证：经一次批准的 prerelease 验证 `releases/latest` 语义（draft/prerelease 不被 latest 返回）。
- 失败判定：构建即发布、sha512 不一致仍挂载、测试签名 APK 标为正式资产。
- 本次未改 CI、未构建、未发布。

## 完成判定

- 以 dry-run 哈希一致 + 发布门禁证据 + 一次获批 prerelease 资产核对通过为完成。
- Android 资产段在 D405 签名段完成前标未验证，不阻塞 Windows 段交付。
- 实际正式版发布另行授权，不由本 plan 推定。