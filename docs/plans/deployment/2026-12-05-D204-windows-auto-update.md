# 2026-12-05 D204 Windows 自动更新（安装烟测 + electron-updater，合并片）

日期：2026-12-05
编号：D204（承接并合并 D202 更新检查提示、D203 安装烟测；原编号保留追溯，原文件已移除）
类别：部署（deployment）
目标端：Windows 独立桌面客户端
状态：部分合入（PR #16，merge commit `075ca33`，2026-12-07；Issue #10 已关闭 Done；实施切片已归档至 [D204 切片记录](../../features/2026-12-12-D204-windows-auto-update-slice.md)），仅待验收——里程碑 B 本地/dev 矩阵 Windows 真机 QA R4 PASS（13/13，2026-12-07）；`v0.1.1`/`v0.1.2` 均已正式发布，真实源升级全链路（检查→下载→sha512→确认→安装重启→凭据/缓存恢复）与里程碑 A 隔离安装矩阵已解除发布依赖、待 Windows 真机执行；macOS 更新通道已由 #25/PR #44 独立放开；整片完成判定未满足，plan 保留
类型：新增 + 验收补齐（合并片，内部按里程碑顺序验收）
基线：`5311882925237d2465f0dcf2975e20e328ea17a1`（master）；仅静态核验。
参考：DS-Bot 第三方参考仓库（本地 `DS-Bot/`，不入版本控制；下文 DS-Bot 路径相对其仓库根）。
Issue：[#10](https://github.com/xjq/qoder-bot/issues/10)

## 单一目标

Windows 客户端先取得已有 NSIS 包的隔离安装/启动/退出/卸载证据（里程碑 A），再经 electron-updater 从已批准 GitHub Releases 源完成"检查 → 提示 → 下载 → sha512 校验 → 用户确认后安装重启"（里程碑 B），任一环节失败保留原安装与用户数据。

## 评审决策记录（2026-12-05，用户批准）

- 可信锚点采用 DS-Bot 模式：**不签名 Windows 安装包**，信任链 = pin 死的 GitHub 仓库（xjq/qoder-bot）+ HTTPS + `latest.yml` sha512（electron-updater 内置校验）。原 D202"不得纯哈希自证可信"约束经评审批准由本锚点决策替代。
- [D201](./2026-12-05-D201-windows-signing.md)（Windows 签名）降级为可选体验改进项（消除 SmartScreen 警告），不再是本片前置。
- 与 DS-Bot 的有意偏差：DS-Bot `autoInstallOnAppQuit=true`（未确认也会在退出时安装）；本片 `autoInstallOnAppQuit=false`，仅明确确认后安装，严格贴合"提示确认后更新"策略。
- 未签名安装/更新会触发 SmartScreen 警告，属预期行为，提示文案须如实说明。

## 本次范围与不做

里程碑 A（原 D203 范围）：
- 固定包哈希/来源与隔离 Windows 环境，核验实际安装产物、配置门禁、启动、退出及卸载边界；GUI 操作经另行授权。
- 不删除/覆盖用户数据、不卸载未知既有应用、不强杀进程、不修改 ACL/沙箱；真实云聊天不纳入。

里程碑 B（原 D202 + 新增下载安装）：
- 引入 electron-updater（DS-Bot 锁定 6.8.10，`app/package.json` L69），GitHub feed 由包内 `app-update.yml` 提供（[D001](../../features/2026-12-05-D001-github-release-feed.md) 的 publish 配置产物）。
- `autoDownload=true`，下载完成弹窗询问是否立即重启安装（DS-Bot `app/src/updates.mjs` `watchUpdates` ask 模式，L151–200）；`autoInstallOnAppQuit=false`。
- 检查时机：启动一次 + 设置页手动检查；不做高频轮询。
- 更新状态/动作在主进程实现，renderer 仅经受控 IPC 订阅与触发；新增 IPC 方法按三处同步规则（[桌面端开发说明 §2](../../desktop.md)：`ipc.mjs` BUSINESS 白名单、`server/runtime.mjs` operations、web 传输分流）。
- 重定向白名单：`api.github.com` 与资产下载 302 目标 `objects.githubusercontent.com` 预先批准；越界重定向判失败，不回退陌生源。

不做：不静默安装；不做 macOS/Linux 更新；不做差分包/热更新；不 Authenticode 签名（D201 另片可选）；不读回传 PAT；不发布 Release（D001 职责，实际发布另行授权）。

## 现状交叉核验

- 主进程当前无更新入口（[main.mjs L44–71](../../../desktop/src/main.mjs#L44-L71)，转引原 D202 静态核验）；`desktop/package.json` 无更新依赖与可信源配置（转引原 D202）。
- 安装烟测现状（转引原 D203）：[桌面功能 L24–26](../../features/2026-11-29-desktop.md#L24-L26) 要求安装/GUI 与独立数据授权分别取证；[main.mjs L12–32](../../../desktop/src/main.mjs#L12-L32) 支持 QODERBOT_DATA_DIR；[desktop/package.json L38–40](../../../desktop/package.json#L38-L40) 已有用户级 NSIS；`npm --prefix desktop run test:startup` 仅验证目录包，不能代替安装验收。
- DS-Bot 更新实现：`app/src/updates.mjs`（版本比较、状态机、ask 弹窗、`feed` 参数支持本地 generic feed 测试）、`app/src/update-prompt.mjs`、`app/scripts/check-update.mjs`；失败路径测试 `app/test/main-fail-update.test.mjs`。
- 凭据/缓存位置：`userData/client-v1/secure/pat.bin`（safeStorage）与 `userData/client-v1/cache/pats`（[桌面端开发说明 §3](../../desktop.md)），升级后恢复验证以此为准。

## 前置依赖与冲突

- 里程碑 A 前置：指定安装包及哈希、获批 Windows VM/专用测试账户、安装/GUI/卸载权限；先确认应用 ID/单例锁与默认安装路径不碰既有用户应用。
- 里程碑 B 本地 feed 开发与验证无前置；真实源最终验收依赖 D001 + 一次获批 prerelease；真实安装/升级验收依赖里程碑 A 通过。
- 里程碑 A 失败（如环境受阻）时如实标注未验证，里程碑 B 本地 feed 部分可继续，但整片不得宣称完成。
- 原 D202/D203 文件已并入本片移除；D201 降级为可选，不阻塞。

## 独立验证

里程碑 A（隔离安装矩阵）：
- 环境：隔离 VM/专用账户、自有安装路径与 QODERBOT_DATA_DIR，禁真实 QCA 出口。
- 产物：安装前后清单、包哈希、可见窗口/配置门禁、进程退出、卸载结果与自有数据保留记录。
- 成功：从实际安装路径启动安全窗口；退出释放自有进程；卸载不删除未知数据。
- 失败：缺包内模块、启动崩溃、读取默认用户数据、卸载误删非自有目录。

里程碑 B（更新矩阵）：
- 本地 generic feed 矩阵（DS-Bot `watchUpdates` feed 参数先例）：当前版/较新版/无更新/损坏 sha512/篡改 latest.yml/中断下载/拒绝安装，各态可见提示且应用与用户数据不变。
- 真实源：获批 prerelease 上检查→下载→确认→安装重启全链路；相同/更旧版本不误报。
- 升级后 safeStorage 凭据与 SQLite 缓存只读恢复成功；失败保留原数据。
- 隔离：合成 PAT/合成历史，不触真实云；日志不落 PAT/请求正文。
- 失败判定：未批准源联网、校验失败仍安装、越界重定向、未经确认静默安装、renderer 获得任意下载/执行能力。
- 本次未写代码、未运行 GUI/测试、未联网下载、未安装。

## 完成判定

- 里程碑 A 隔离安装矩阵 + 里程碑 B 本地 feed 拒绝矩阵 + 真实 prerelease 全链路 + 升级数据恢复证据齐全为完成。
- 缺 D001、安装隔离/GUI 授权或真实安装授权时对应项标未验证，不以本地 feed 或目录包烟测冒充真实安装/真实源验收。
- SmartScreen 警告如实记录为已知体验代价，不宣称已签名；通过不代表其它平台或云聊天通过，不授权推送/发布。