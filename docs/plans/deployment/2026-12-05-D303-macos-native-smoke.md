# 2026-12-05 D303 macOS 原生生命周期与凭据烟测

日期：2026-12-05
编号：D303
类别：部署（deployment）
目标端：macOS 独立桌面客户端
状态：候选，未批准开发
类型：验收补齐
基线：`4ea085f67df86cd69a25f45a05eb805b052e6160`；仅静态核验。

## 单一目标

在 macOS 对批准包独立验证安装启动、关闭窗口/activate 与 Keychain 支持的凭据恢复。
- 本片不以 Windows GUI/DPAPI 测试代替 macOS 原生证据，不迁移真实凭据。

## 本次范围与不做

- 限定指定架构/OS、隔离安装与数据目录，验安全窗口、进程保留/退出和重新激活。
- 合成凭据验证普通退出/重启只读恢复与系统保护失败拒绝，不扩大云聊天验收。
- 不新增 UI、真实凭据迁移、后台服务或更新机制，不修改 Keychain/系统权限。
- 不访问真实 QCA、不卸载用户已有客户端、不发布；窗口与系统提示操作须独立 GUI 授权。

## 现状交叉核验

- 正式平台规则：[跨端架构 L82–96](../../features/2026-11-30-multi-platform-architecture.md#L82-L96)要求 macOS 生命周期、Keychain 与独立数据隔离。
- 正式验收：[桌面功能 L24–26](../../features/2026-11-29-desktop.md#L24-L26)要求实际系统 GUI，不能由包内/模拟结果代替。
- 代码：[main.mjs L44–64](../../../desktop/src/main.mjs#L44-L64)已区分 darwin 窗口关闭与 activate，并装配 IPC 而非 BFF。
- 凭据：[credentials.mjs L21–40](../../../desktop/src/credentials.mjs#L21-L40)已有系统加解密/错误边界；[main.mjs L12](../../../desktop/src/main.mjs#L12)可隔离 userData。
- 测试：[package.integration.mjs L13–15](../../../desktop/test/package.integration.mjs#L13-L15)限定 Windows，现有测试跳过不能代表 macOS 恢复通过。

## 前置依赖与冲突

- 依赖 [D301](./2026-12-05-D301-macos-build.md) 包内证据与 [D302](./2026-12-05-D302-macos-signing.md) 签名、公证/Gatekeeper 证据。
- 前置：获批 macOS VM/专用账户、指定包、GUI 操作和自有系统保护存储测试条目授权。
- 合成恢复须模拟上游；实际安全凭据仍使用该账户系统机制，不读取用户既有条目或复制旧密文。
- 若缺 macOS harness，另批专属工作树；不得改变 Windows 通过结论或绕过系统安全提示。

## 独立验证

- 环境：真实 macOS、专用账户、QODERBOT_DATA_DIR 自有空目录与模拟上游，禁真实云出口。
- 产物：安装/可见窗口、关闭后进程、activate 再建窗口、退出清理及合成凭据恢复的脱敏记录。
- 成功：关闭最后窗口按 macOS 规则保留应用；activate 可恢复安全窗口；重启只读验证后恢复合成配置。
- 失败：关闭后错误退出/残留订阅、activate 无窗口、系统保护失败转明文、恢复读取旧真实凭据或自发云写。
- 隔离：只处置自有合成条目/目录，不迁移旧 userData，不承诺卸载或系统保护可擦除全部备份。
- 现有 `npm --prefix desktop run test:startup` 是 Windows 目录包烟测；macOS 原生专项流程未定义，不猜命令。
- 本次未运行 macOS、安装、操作窗口/Keychain、执行测试或联网。

## 完成判定

- 本片只在指定 macOS/架构原生生命周期及合成凭据恢复矩阵取得真实证据后完成。
- 缺设备、签名、模拟上游/GUI 授权标未验证；Windows 结果、Node 模式或 fake safeStorage 均不能替代。
- 通过不覆盖完整云聊天、全平台视觉或升级迁移，更不授权用户数据访问、推送或发布。
