# 2026-12-30 桌面端 Bot 列表右键菜单

日期：2026-12-30。关联 Issue #142「桌面端主界面：移除 Bot 列表的三点按钮，改用右键打开菜单」，PR #143（merge `55e69ae`）。本文记录需求范围、实现要点、自动化证据与**尚未完成的人工验收**；未列出的人工验收项目不能视为已验收。

## 目标

移除桌面端（Web/Windows/macOS 共用表现层）侧栏 Bot 行的三点按钮，改为右键在鼠标位置打开该 Bot 的操作菜单；移动端保持不变。

## 实现要点

- **移除三点按钮与占位**：[web/src/components/BotSidebar.jsx](../../web/src/components/BotSidebar.jsx) 不再渲染每行的「…」按钮，行内右侧 34px 占位一并移除。
- **右键在鼠标位置弹出菜单**：右键 Bot 行阻止默认菜单且不切换当前 Bot；菜单 Portal 到 `body` 并以 fixed 定位，靠近视口边缘时自动翻转/钳制。定位由纯函数 [web/src/context-menu-position.js](../../web/src/context-menu-position.js) 负责（默认左上角对齐指针，右/下缘越界优先向左/向上翻转，放不下时贴齐视口安全边距）。
- **保留全部菜单项、文案、守卫与回调**；折叠窄轨与行内重命名输入框内不响应右键。
- **关闭时机与键盘可达**：补齐菜单外点击、滚动、拖拽、折叠分组/侧栏、设置菜单、resize/blur、目标 Bot 消失等关闭时机；Escape/Tab、方向键导航与键盘 ContextMenu/Shift+F10 入口。
- **重命名焦点归还**：行内重命名取消后焦点回到还原后的行按钮。

## 交付物

1. `web/src/components/BotSidebar.jsx`、`web/src/context-menu-position.js`、`web/src/styles.css`。
2. 测试：新增 `web/src/test/bot-context-menu.test.jsx`（右键菜单与定位纯函数）；既有 `App`、`bot-groups`、`bot-rename`、`delete-bot`、`desktop-group-avatar`、`group-avatar-ui`、`group-chat-ui`、`sidebar-scrollbar` 等测试改为右键打开菜单。
3. 文档：本文、[功能点索引](../features.md)、[Web 前端](../web.md)、[设计系统](../design-system.md)。

## 证据

### 自动化测试与 E2E（PR #143 描述）

- 独立测试第 1/3 轮通过：桌面端 Bot 行三点按钮已移除，右键菜单与全端回归验证通过。
- E2E 截图原始运行：[Web (Chromium) 52726753586](https://github.com/xjq/qoder-bot/actions/runs/52726753586)、[Windows Electron 52726760712](https://github.com/xjq/qoder-bot/actions/runs/52726760712)、[macOS Electron 52726768017](https://github.com/xjq/qoder-bot/actions/runs/52726768017)。

### 未执行的人工验收

以下项目在 PR #143 中列为需要人工真机验证，本文归档时**未补记结果**：

- 在 Windows 和 macOS 真机上用鼠标或触控板右键（含 Ctrl+点击）Bot 行，确认菜单在鼠标旁弹出且不超出窗口边缘。
- 把侧栏滚动到最底部再右键最后几个 Bot，确认菜单自动向上翻转、全部选项可见。
- 在深色主题和关闭动画模式下右键 Bot，确认菜单文字与背景清晰、出现时不闪烁。
- 在 Android/iOS 手机端确认列表仍保留原来的「…」按钮和长按菜单。

## 后续

- 上述人工验收完成后补记证据并更新本文状态。
- 移动端列表项入口已于 Issue #141（PR #145）移除三点按钮并改为长按，见 [Issue #141 归档记录](./2026-12-30-issue141-mobile-bot-menu-removal.md)；本条「手机端仍保留…按钮」的人工核对项以 Issue #141 交付后的实际形态为准。