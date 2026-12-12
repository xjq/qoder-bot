# 2026-12-12 macOS 桌面端平台无关切片（原生菜单、更新通道与发布资产段）

- 来源：Issue https://github.com/xjq/qoder-bot/issues/25 （macOS 客户端；已随 PR 合并关闭；无独立 plan 编号，分支 `deployment/issue25-macos-client`）
- PR：https://github.com/xjq/qoder-bot/pull/44 （merge commit `ddc1f21`，2026-12-12 合入 master）
- 类型：新增实施（设计里程碑中 Linux 可验证的平台无关切片：M-B 代码段 / M-D / M-E + M-A 配置段）
- 适用范围：桌面端 macOS 分支路径 + CI 发布流水线；Windows 路径逐字不变

## 实际交付范围

- `desktop/src/menu.mjs`（新增）：mac 应用菜单纯模板（appMenu/editMenu/windowMenu roles，原生 Cmd 快捷键）；生产包无 reload/DevTools，开发包保留 viewMenu；`main.mjs` 仅 darwin 接线，Windows 隐藏菜单栏方案（#17）不受影响。
- `desktop/src/updates.mjs`：electron-updater 平台门禁放开 darwin；mac 对话框文案（Gatekeeper/未签名/Squirrel 签名要求）；darwin `quitAndInstall()` 无参语义；win32 路径与信任锚常量零改动。
- `desktop/src/preload.cjs`：darwin 设置 `data-mac` 属性，激活 `frame.css:33` 既有让位分支；**frame.css 冻结生成物零改动**（哈希契约测试锁定）。
- `desktop/package.json`：`build.mac` → universal 单 zip + URL-safe artifactName `QoderBot-${version}-mac.${ext}`；本期仅 zip 无 dmg，无签名配置（未签名降级路径）。
- `.github/workflows/mac-package.yml`（新增）：手动打包，镜像 windows-package.yml（dispatch + ref 输入、只读权限、--publish never）。
- `.github/workflows/release.yml`：新增 mac-assets 只读构建段（macos-latest，tag/版本核对 + latest-mac.yml sha512 自检）；publish `needs: [build, android-assets, mac-assets]` + mac 下载/复核/上传/读回。mac 资产 = zip + latest-mac.yml（不含 blockmap，全量下载回退安全）。

## 行为与边界

- 两段式（build 只读、publish 唯一写）与 Windows/Android 既有校验不回退。
- 未签名：不宣称已签名；Squirrel.Mac 覆盖升级需签名，当前不可用（全量下载回退）。
- 服务器/Web/移动源码零改动。

## 实现定位

- `desktop/src/menu.mjs`、`desktop/src/main.mjs`、`desktop/src/updates.mjs`、`desktop/src/preload.cjs`、`desktop/package.json`（build.mac）、`.github/workflows/mac-package.yml`、`.github/workflows/release.yml`（mac-assets + publish mac 段）；测试 `desktop/test/menu.test.mjs`、`release-mac-gates.test.mjs`、`updates.test.mjs`、`preload.test.mjs`。

## 测试与验收

- 2026-12-10，QA（qoder-bot测试），Linux x64，Node v24.22.3，独立 worktree `qa-worktrees/pr44-macos`（head `7dfde6d`，基线 `be0ba44`）。报告见 Issue #25 评论（2026-12-10T02:10:02Z）。
- 结论：**交付切片验收通过（22/22 PASS）**。`npm --prefix desktop test` 192/192（基线 179 + 新增 13：menu 3、release-mac-gates 3 真实 bash 门禁合成执行、updates darwin 3、preload darwin 标记 + frame.css 冻结核验）；`npm --prefix desktop run build` 通过（linux/x64）；工作流 YAML 解析通过。
- 实施侧披露的默认采纳：universal 单 zip、仅 zip 无 dmg、未签名降级、mac 生产菜单无 reload/DevTools。

## 未验证面与剩余范围

- mac 真机：universal zip 真实构建产物安装、原生菜单/Dock/窗口渲染、Keychain、Gatekeeper 提示、Squirrel 覆盖升级（需签名）——无 macOS 环境，未执行。
- CI macos runner 首次实跑已完成：v0.1.2 发布 run [48968579917](https://github.com/xjq/qoder-bot/actions/runs/48968579917)（2026-12-12）mac-assets job success——universal zip 真实构建（`QoderBot-0.1.2-mac.zip`，217022907 字节）、`latest-mac.yml verified: version=0.1.2 path=QoderBot-0.1.2-mac.zip sha512 OK`、签名按设计跳过（日志如实记录 `skipped macOS application code signing`，0 identities）；publish mac 段下载/复核/上传/读回通过，资产匿名下载 HTTP 200。
- 剩余里程碑：M-A mac 真机构建取证、M-B 真机 GUI 验收、M-C 签名公证（需证书授权）、M-D 覆盖升级烟测、mac 版包内集成测试；对应候选 plan [D301](../plans/deployment/2026-12-05-D301-macos-build.md)/[D302](../plans/deployment/2026-12-05-D302-macos-signing.md)/[D303](../plans/deployment/2026-12-05-D303-macos-native-smoke.md) 保留。
- Windows 真机 GUI 未重验（win32 合成路径逐字不变，残余风险低）。