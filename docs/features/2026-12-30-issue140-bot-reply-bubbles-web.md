# 2026-12-30 Bot 回复独立气泡（Web）

日期：2026-12-30。关联 Issue #140「聊天界面中，Bot 回复也应像用户消息一样显示气泡」，PR #144（merge `eb0694d`）。本文记录需求范围、实现要点、自动化证据与**尚未完成的人工验收**；未列出的人工验收项目不能视为已验收。

## 目标

Web 聊天界面的每条 Bot 回复改为独立气泡，圆角与内边距同用户消息一致，并保留左右位置区分。移动端按设计暂不启用 Bot 回复气泡，仅保证既有排版不回归。

## 实现要点

- **设计 Token**：[docs/design-tokens.json](../design-tokens.json) 的 console 浅/深色 `assistantBubble` 由 `transparent` 改为 `#F4F4F2` / `#1F1F1C`，经 sync-assets 同步至 Web/Mobile 运行时副本。
- **Web 表现层**：[web/src/styles.css](../../web/src/styles.css) 的 `.bt-bubble` 与 `.bt-ububble` 统一 12px 圆角、8px 14px 内边距与 80% 最大宽度，Bot 气泡加细描边；覆盖群聊头栏触发的 6px 首角缩减；气泡内代码区改用画布底色加描边；窄屏双方最大宽度 88%。
- **移动端零回归**：[mobile/src/components/MessageList.tsx](../../mobile/src/components/MessageList.tsx) 助手行不再注入 `p.bubble`（Token 变为非透明后避免零内边距着色矩形），保持现有无底通透排版；移动气泡 UI 留待后续独立 Issue 启用。Token 断言与对比度检查同步。

## 交付物

1. `docs/design-tokens.json`、`docs/design-system.md` 与 `web/src/theme/design-tokens.json`、`mobile/src/theme/design-tokens.json` 运行时副本。
2. `web/src/styles.css`、`mobile/src/components/MessageList.tsx`。
3. 测试：`web/src/test/components.test.jsx` 新增气泡几何一致性、左右归属、群聊圆角、长内容与流式/打断包裹回归；`web/src/test/theme.test.js`、`mobile/src/test/theme.test.ts` Token 断言同步。

## 证据

### 自动化测试与 E2E（PR #144 描述）

- 独立测试第 1/3 轮通过：Bot 回复气泡在网页端与桌面端实测通过，移动端既有排版无回归。
- E2E 截图原始运行：[Web 52725627620](https://github.com/xjq/qoder-bot/actions/runs/52725627620)、[Windows 52725636582](https://github.com/xjq/qoder-bot/actions/runs/52725636582)、[macOS 52725643032](https://github.com/xjq/qoder-bot/actions/runs/52725643032)、[Android 52725651063](https://github.com/xjq/qoder-bot/actions/runs/52725651063)。

### 未执行的人工验收

以下项目在 PR #144 中列为需要人工真机验证，本文归档时**未补记结果**：

- iOS 云端模拟器启动失败未产出截图，建议在真机 iPhone 上打开应用确认连接和聊天界面正常。
- 移动端按设计暂不启用 Bot 回复气泡，本轮仅确认原有聊天排版未受影响，可在真机上再看一眼手机端聊天界面是否合意。

## 后续

- 上述人工验收完成后补记证据并更新本文状态。
- 移动端启用 Bot 回复气泡另立候选（尚未创建）。