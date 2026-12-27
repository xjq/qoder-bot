# 2026-12-27 Web 设置侧栏原地紧凑菜单

日期：2026-12-27。关联 Issue #113「web端设置菜单优化」，PR #117（merge `c4913d5`）。本文记录需求范围、设计决策、交付物、自动化证据与**尚未完成的人工验收**；未列出的项目不能视为已验收。

## 目标

把网页端的设置入口改为在侧栏原地弹出的紧凑菜单，菜单项自上而下为外观、动态效果、检查更新、更新 PAT、断开连接；外观与动态效果收进二级菜单，更新 PAT 改为小窗，网页端不显示「检查更新」。

## 设计决策

- **原地菜单**：新增 `web/src/components/SettingsMenu.jsx`，由侧栏底部触发。设置菜单与 Bot 行菜单、行内重命名互斥；点击侧栏其他区域或发生滚动时菜单自动收起。
- **二级菜单**：外观、动态效果各带一个子菜单。尚未连接时，强制连接弹窗内仍保留独立的「外观」分区。
- **检查更新与更新 PAT**：桌面端的检查更新状态与操作从设置弹窗移到新组件；更新 PAT 使用独立小窗，断开连接后给出提示。
- **文档同步**：[设计系统](../design-system.md) 与 [Web 前端文档](../web.md) 更新了设置入口的描述。

## 交付物

1. `web/src/components/SettingsMenu.jsx`（设置菜单与二级菜单）、`web/src/components/UpdateDialog.jsx`（检查更新与更新 PAT 小窗）。
2. `web/src/components/BotSidebar.jsx`、`ConfigDialog.jsx`、`AppearanceSection.jsx`、`web/src/App.jsx`、`web/src/styles.css`。
3. 测试：新增 `web/src/test/settings-menu.test.jsx`；`App`、`appearance`、`bot-groups`、`bot-rename`、`desktop-app`、`desktop-update`、`group-chat-ui` 测试随入口调整更新。
4. 文档：本文、[功能点索引](../features.md)、`docs/design-system.md`、`docs/web.md`。

## 证据

### 自动化测试（PR #117 描述）

- 独立测试第 1 轮通过：网页端设置原地小菜单在真实浏览器中实测通过，菜单顺序与二级菜单符合设计。
- E2E 截图原始运行：[52090461006](https://github.com/xjq/qoder-bot/actions/runs/52090461006)。

### 未执行的人工验收

以下项目在 PR #117 中列为需要人工验证，本文归档时**未补记结果**：

- 桌面版设置菜单比网页多一项「检查更新」，能看到当前版本、手动检查、已下载时重启安装。
- 桌面版退出再打开，上次选择的外观和动效仍在。
- Bot 长时间回复时切换外观或动效，回复不中断、草稿不丢失。
- 手机浏览器窄屏打开侧栏抽屉再点设置，二级菜单在抽屉内展开、不超出屏幕。
- 系统开启「减少动态效果」时，动态效果菜单有提示且页面静止。

## 后续

- 上述人工验收完成后补记证据并更新本文状态。
