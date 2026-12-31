# 2026-12-30 移动端与桌面端应用几何 Bot 头像

日期：2026-12-30。关联 Issue #147「移动端和桌面端都应用新的bot头像」，PR #150（变基合入，提交 `e6aa609` + `75e4ac8`）。本文记录需求范围、实现要点、自动化证据与**尚未完成的人工验收**；未列出的人工验收项目不能视为已验收。

## 目标

复用 Web 已有几何头像实现（Issue #138 / PR #146），将移动端（Android/iOS）切换为新版 Bot 头像，并补齐桌面双端（Windows/macOS）全链路回归验证。

## 实现要点

- **同源不复制**：[mobile/src/ui/bot-avatars.js](../../mobile/src/ui/bot-avatars.js) 薄重导出 `web/src/bot-avatars.js`（配 `bot-avatars.d.ts`），`mobile/` 不复制几何路径与配色表。
- **原生渲染**：[mobile/src/ui/marks.tsx](../../mobile/src/ui/marks.tsx) 的 `Mark` 与 `GroupMark` 瓦片经 `SvgXml` 在 `0 0 100 100` viewBox 下渲染 `geometricAvatarMarkup`；新增只读白名单 `AVATAR_SHAPES`/`AVATAR_COLORS`；`dark` 改为可选。
- **选择器**：[mobile/src/components/AvatarPicker.tsx](../../mobile/src/components/AvatarPicker.tsx) 20 款造型按选中配色实时渲染，11 款纯色色块取 `GEOMETRIC_COLORS` 主色并加细描边，aurora 为三色线性渐变圆片。
- **零核心改动**：`server/`、接口契约、`web/src/bot-avatars.js` 与冻结 `visual/` 资产零变更；桌面端零生产代码改动（界面产物由 `web/dist` 提供）。
- **误删用例恢复**：首轮提交重写 `ui.test.tsx` 头像用例时误删同一 describe 内 4 条无关的消息气泡样式回归（助手气泡通透、用户气泡背景/圆角/内边距/对齐，浅深各一）；第二个提交 `75e4ac8` 按 `origin/master` 原文恢复，`ui.test.tsx` 用例数回到 49。

## 交付物

1. `mobile/src/ui/bot-avatars.js`、`bot-avatars.d.ts`、`marks.tsx`、`tokens.ts`、`components/AvatarPicker.tsx`、`mobile/src/types.ts`、`business/types.ts`、`business/sqlite-cache.ts`。
2. 测试：新增 `mobile/src/test/bot-avatar.test.tsx`（20×12 逐字符一致、ID 唯一、品牌双眼、卷线、极光渐变、恶意输入回退、选择器）与 `web/src/test/desktop-bot-avatar.test.jsx`（win32/darwin 真实 preload + IPC + 运行时全链路回归）；`group-avatar-ui`/`ui`/`group-avatar` 测试随动；`web/src/test/bot-avatars.test.js` 增加跨端纯净度守卫。
3. 文档：本文、[功能点索引](../features.md)、[移动端](../mobile.md)、[桌面端](../desktop.md)。

## 证据

### 自动化测试与 E2E（PR #150 描述）

- 独立测试第 1 轮 ❌：功能与截图验证通过，但提交误删 4 条无关且仍通过的气泡回归测试。
- 第 2/3 轮 ✅：恢复误删用例后，手机端新版几何头像自动化与安卓实测通过；**iOS 模拟器未启动成功，需人工补验**。
- E2E 截图原始运行：[Android（round-2）52777259774](https://github.com/xjq/qoder-bot/actions/runs/52777259774)。

### 未执行的人工验收

以下项目在 PR #150 中列为需要人工真机验证，本文归档时**未补记结果**：

- 本轮 iOS 模拟器未能启动应用，请在 iOS 模拟器或真机上登录后确认首页列表与新建 Bot 页的几何头像正常显示。
- 在 Android 与 iOS 真机的深色主题下确认几何头像和 12 个颜色色块的细描边清晰可见。
- 在真机上打开一个多成员群聊，确认拼接的各格头像造型与极光渐变互不串色、不互相串用。
- 在真实的 Windows 和 macOS 桌面窗口中确认新建 Bot 选型、创建后侧栏与属性面板的新头像显示正常。

## 后续

- 上述人工验收完成后补记证据并更新本文状态。
- Web 端实现见 [Issue #138 归档记录](./2026-12-30-issue138-web-geometric-bot-avatars.md)。