# 2026-12-26 客户端 UI 按设计系统 v0.2.0 重构

日期：2026-12-26。关联 Issue #108「按新的ui设计重构所有客户端的ui」，PR #110（merge `85305f8`）。本文记录需求范围、设计决策、交付物、自动化证据与**尚未完成的人工验收**；未列出的人工验收项目不能视为已验收。

## 目标

复用已完成的 Web v0.2.0 界面，补齐桌面端（Windows/macOS）深浅底色与外观偏好持久化，并将移动端（Android/iOS）整体重构至设计系统 v0.2.0，使四个独立客户端与服务器 Web 的视觉保持一致。

## 设计决策

- **共享主题核心**：主题解析引擎抽到 `web/src/theme/core.js`（纯函数，`web/src/theme/resolver.js` 改为薄封装），并新增 `web/src/test/theme-core.test.js` 回归。
- **移动端主题层**：新增 `mobile/src/theme/`（`core.js` 与类型声明、`design-tokens.json`、`resolver.ts`、`preferences.ts`、`ThemeProvider.tsx`）；`scripts/sync-assets.mjs` 同步设计 Token 副本，保持与 `docs/design-tokens.json` 一致。
- **桌面端外观**：新增 `desktop/src/window-theme.mjs`，`desktop/src/main.mjs` 负责应用窗口底色，渲染层使用持久分区保存外观偏好，退出重启后保留。
- **移动端界面**：首页、聊天页、配置页、新建 Bot/群聊、群成员等屏幕，以及 Composer、MessageList、Dialog、Markdown、头像选择等组件按新 Token 重写 `mobile/src/ui/tokens.ts` 配色；新增 `mobile/src/components/AppearanceSection.tsx`（外观设置）与 `WorkspaceMascot.tsx`（工作区眨眼形象）。
- **端到端截图流程**：`.github/workflows/e2e-clients.yml` 随改动调整，用于三端外观截图取证。

## 交付物

1. `web/src/theme/`：`core.js`、`resolver.js`、`preferences.js` 与 `test/theme-core.test.js`。
2. `desktop/src/window-theme.mjs`、`desktop/src/main.mjs`，测试 `desktop/test/window-theme.test.mjs` 与 `desktop/test/startup.smoke.mjs`。
3. `mobile/src/theme/`、`mobile/src/ui/tokens.ts`、`mobile/src/ui/icons.tsx`、`mobile/App.tsx` 与各屏幕/组件。
4. 移动端测试：`theme`、`theme-provider`、`theme-preferences`、`workspace-mascot`，以及 `home-screen`、`ui`、`markdown` 等既有测试的适配更新。
5. 文档：本文、[功能点索引](../features.md)。

## 证据

### 自动化测试（PR #110 描述的测试轮次）

- 第 1 轮：桌面端切换深色模式后退出重启，外观设置丢失，未通过。
- 第 2 轮：修复后复测通过，桌面端、Web 端与全部单元测试绿灯。
- E2E 截图原始运行：Windows [51933206135](https://github.com/xjq/qoder-bot/actions/runs/51933206135)、macOS [51934804787](https://github.com/xjq/qoder-bot/actions/runs/51934804787)、Web [51932990224](https://github.com/xjq/qoder-bot/actions/runs/51932990224)、iOS [51932977274](https://github.com/xjq/qoder-bot/actions/runs/51932977274)。

### 未执行的人工验收

以下项目在 PR #110 中列为需要人工真机验证，本文归档时**未补记结果**：

- Android 真机：安装 APK 后切换深色/浅色，彻底退出再打开，确认设置保留、聊天页与首页排版正常（云端 E2E 因脚本安装路径问题未出图）。
- iPhone 真机：正式签名包的深浅色切换、杀进程重开与聊天页界面（云端无签名包无法读取系统钥匙串，未进入主界面）。
- 桌面端：应用运行中系统外观切换时窗口是否实时跟随。
- 真实 PAT 登录后的聊天页视觉（气泡、代码块、眨眼空态、附件菜单）。

## 后续

- 上述人工验收完成后补记证据并更新本文状态。
- 各端后续界面调整按新的 Issue 推进。
