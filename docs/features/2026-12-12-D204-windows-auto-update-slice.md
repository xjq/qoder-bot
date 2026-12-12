# 2026-12-12 D204 Windows 自动更新实施切片归档（electron-updater + 受控 IPC）

- 原规划编号：D204（合并片，承接原 D202/D203；本记录仅归档已合入并随 `v0.1.1`/`v0.1.2` 发布的**里程碑 B 代码实施与本地/dev 矩阵切片**，整片完成判定尚未满足，[D204 plan](../plans/deployment/2026-12-05-D204-windows-auto-update.md) 保留以跟踪真实源升级全链路与隔离安装验收）
- Issue：https://github.com/xjq/qoder-bot/issues/10 （已随 PR 合并关闭，原生状态 `Done`）
- PR：https://github.com/xjq/qoder-bot/pull/16 （merge commit `075ca33`，2026-12-07T14:36:35Z；R4 迭代提交 `572c59d`）
- 发布状态：已随 [Release v0.1.1](https://github.com/xjq/qoder-bot/releases/tag/v0.1.1)（2026-12-08）与 [Release v0.1.2](https://github.com/xjq/qoder-bot/releases/tag/v0.1.2)（2026-12-12）正式发布，真实源升级依赖已解除

## 实际交付范围

- **主进程更新状态机**（`desktop/src/updates.mjs`）：封装锁定版 `electron-updater@6.8.10`；`autoDownload=true`、`autoInstallOnAppQuit=false`、`allowDowngrade=false`；信任锚固定 `xjq/qoder-bot` GitHub Releases + HTTPS + `latest.yml` sha512 校验；状态机 `idle → checking → available → downloading → downloaded → installing / error / up-to-date`。
- **重定向白名单与 fail-closed**：在更新下载使用的 Electron `netSession` 上校验重定向目标，仅放行 `api.github.com`、`objects.githubusercontent.com`、`release-assets.githubusercontent.com`（R3 补齐）及显式 dev loopback 覆盖；越界即中止下载并保留结构化错误码不被覆盖；dev loopback 模式在临时目录生成隔离 `dev-app-update.yml` 夹具并在 `setFeedURL` 前注入 `updateConfigPath`（R4 D7 修复），退出清理。
- **双重确认与非静默安装**：下载完成后经主进程原生 `dialog.showMessageBox` 询问「立即重启安装 / 稍后」，仅明确确认后调用 `quitAndInstall()`；文案如实提示未签名安装包可能触发 SmartScreen 警告。
- **受控 IPC 与设置页入口**：`desktop/src/ipc.mjs`、`desktop/src/preload.cjs`、`web/src/desktop-transport.js`、`web/src/api.js` 同步暴露 `getUpdateState` / `checkForUpdates` / `installUpdate`；`web/src/components/ConfigDialog.jsx` 仅在桌面端渲染「应用更新」区；服务器 Web 返回显式不支持。
- **后续跨端扩展**：PR #44（Issue #25，2026-12-12）在保持 `win32` 路径逐字不变的前提下，于 `desktop/src/updates.mjs` 放开 `darwin` 更新通道并补充 macOS 对话框文案，见 [macOS 平台无关切片记录](./2026-12-12-issue25-macos-platform-independent-slice.md)。

## 行为与边界

- 不做静默安装；不 Authenticode 签名（SmartScreen 提示属已知体验代价，签名属可选 [D201](../plans/deployment/2026-12-05-D201-windows-signing.md)）；不借云 PAT 认证更新源；日志不记录 PAT 或敏感请求体；任一环节失败保留原安装与 `userData`。
- 0.1.0 未内置更新组件，须手动升级至 0.1.1 及以上版本后方可在应用内检查并更新。

## 实现定位

- `desktop/src/updates.mjs`、`desktop/src/main.mjs`、`desktop/src/ipc.mjs`、`desktop/src/preload.cjs`、`desktop/package.json`（`electron-updater@6.8.10`）
- `web/src/components/ConfigDialog.jsx`、`web/src/desktop-transport.js`、`web/src/api.js`
- 测试：`desktop/test/updates.test.mjs`、`desktop/test/ipc.test.mjs`、`desktop/test/preload.test.mjs`、`web/src/test/desktop-update.test.jsx`

## 测试与验收记录

- **R4 开发自测（2026-12-07，PR #16 head `572c59d`，Linux x64 / Node v26.3.0）**：`npm --prefix desktop ci` + `test` 157/157 通过；`npm --prefix desktop run build` 通过；Prove-It 4/4 新增回归在修复前失败、修复后通过。
- **QA R4 复验（2026-12-07，Windows 真机本地/dev 矩阵）**：13/13 PASS（覆盖本地/loopback feed 检查→下载→ask→稍后→重启安装触发、损坏 sha512 拒绝、302 越界拦截与粘滞错误码、dev 无 feed 分类）。

## 未验证面与剩余范围

- **里程碑 A（隔离安装/启动/退出/卸载边界完整矩阵）**与 **里程碑 B 真实 GitHub Releases 源升级全链路**（从已安装 `v0.1.1` 检查→下载 `v0.1.2`→sha512→确认→非静默安装重启→`safeStorage` 凭据与 SQLite 缓存只读恢复）：`v0.1.1`/`v0.1.2` 已发布、更新源依赖已解除，待 Windows 真机执行并补录证据。
- 上述验收全部完成后，更新本记录并移除 [D204 plan](../plans/deployment/2026-12-05-D204-windows-auto-update.md)。

## 关联

- [Issue #10](https://github.com/xjq/qoder-bot/issues/10) · [PR #16](https://github.com/xjq/qoder-bot/pull/16) · [D001 发布流水线](./2026-12-05-D001-github-release-feed.md) · [D204 待验收跟踪 plan](../plans/deployment/2026-12-05-D204-windows-auto-update.md)
