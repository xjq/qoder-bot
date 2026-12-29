# 2026-12-29 群聊头像拼接应用到四端

日期：2026-12-29。关联 Issue #136「群聊头像拼接应用到四端」，PR #137（merge `a04d1e9`）。本文记录需求范围、实现要点、自动化证据与**尚未完成的人工验收**；未列出的人工验收项目不能视为已验收。

## 目标

复用 Issue #134（PR #135）的共享核心与 Web 拼接实现，补齐 Android/iOS 移动双端群聊拼接头像，并为 Windows/macOS 桌面双端补齐全链路回归验证。

## 实现要点

- **移动原生拼接**：[mobile/src/ui/marks.tsx](../../mobile/src/ui/marks.tsx) 新增原生 `GroupMark`，布局与白名单直接复用共享核心 [server/group-avatar.mjs](../../server/group-avatar.mjs)（与 Web/桌面同源，`mobile/` 不复制九宫格几何或过滤算法，零 `Platform.OS` 分叉）：0 格显示群聊占位图标（`PeopleIcon`）、1–9 格按成员头像拼接（超过 9 个截断、按名录顺序去重），每格独立 SVG 且 mask/渐变 ID 以 `useId` 派生、同屏全局唯一；缺失头像或被 `sanitizeGroupAvatar` 拦截的成员为中性占位块，绝不进入 SVG 生成器也不回退默认角色。
- **分派与旧头像忽略**：`BotMark` 对 `kind:'group'` 自动分派到拼接视图并忽略云端 description 中的旧自选头像，单聊 Bot 保持单头像。
- **落点**：新建群聊页（移除头像选择器、提示「群聊头像由成员头像自动拼接」、预览随勾选实时拼接）、首页列表行与底部操作面板头部、聊天页顶栏胶囊与开始会话空态、属性面板头部与 `BotList`；权威名录到达后补齐归档成员真实头像，成员管理保存后拼接视图即时更新。
- **提交体**：`BusinessOwner.createGroupBot` 不再传 `avatar`（也不传 `modelId`）。
- **桌面端**：零生产代码改动（界面产物由 `web/dist` 提供，拼接与无 `avatar` 提交由 Issue #134 交付）；补齐全链路回归 [desktop/test/ipc-group.test.mjs](../../desktop/test/ipc-group.test.mjs)（沙箱加载真实 `preload.cjs` → 真实业务 IPC → 真实共享运行时 → 模拟 QCA，win32 与 darwin 平台标记各一遍：省略 `avatar` 创建成功且上游写默认 description、旧客户端合法 `avatar` 被忽略、非法 `avatar` 被桥接拒绝且上游零调用、成员头像经 IPC 应答原样返回）与渲染侧 [web/src/test/desktop-group-avatar.test.jsx](../../web/src/test/desktop-group-avatar.test.jsx)（真实 App + 真实 preload + 真实 IPC + 真实共享运行时 + 模拟 QCA，渲染进程 `fetch` 被禁用以证明零 HTTP 回退）。

## 交付物

1. `mobile/src/ui/marks.tsx`、`mobile/src/ui/icons.tsx`、`mobile/src/business/owner.ts`、`mobile/src/types.ts`、`mobile/src/components/`（`AvatarPicker`、`BotList` 等）与 `mobile/src/screens/`（`CreateGroupScreen`、`HomeScreen`、`ChatScreen`、`BotPropertiesScreen`、`GroupMembersScreen` 等）。
2. 测试：新增 `mobile/src/test/group-avatar.test.tsx`、`group-avatar-ui.test.tsx`，更新 `group-bots.test.ts`、`owner.test.ts` 等；桌面新增/扩展 `desktop/test/ipc-group.test.mjs` 与 `web/src/test/desktop-group-avatar.test.jsx`。
3. 文档：本文、[功能点索引](../features.md)、[移动端](../mobile.md)、[桌面端](../desktop.md)。

## 证据

### 自动化测试与 E2E（PR #137 描述）

- 独立测试第 1/3 轮通过：四端群聊拼接头像核心验证通过；**iOS 模拟器因云端排队超时未跑成**。
- mobile 50 套件 756 项 + typecheck 通过（见[移动端文档](../mobile.md)）。
- E2E 截图原始运行：[Android 52496115406](https://github.com/xjq/qoder-bot/actions/runs/52496115406)、[Web 52494060318](https://github.com/xjq/qoder-bot/actions/runs/52494060318)、[Windows 52494045174](https://github.com/xjq/qoder-bot/actions/runs/52494045174)、[macOS 52494052777](https://github.com/xjq/qoder-bot/actions/runs/52494052777)。

### 未执行的人工验收

以下项目在 PR #137 中列为需要人工真机验证，本文归档时**未补记结果**：

- 在 Android 真机上新建群聊，勾选和取消成员时确认顶部拼接头像实时变化，创建后首页列表和聊天页显示一致。
- 在 Android 深色模式下查看群聊拼接头像（含渐变色成员头像），确认颜色和位置显示正常。
- 在 iOS 真机或模拟器上复跑新建群聊、顶栏胶囊和属性面板流程（本轮云端模拟器排队超时未能执行）。
- 在真实云端找一个以前带自选头像的老群聊，确认四端不再显示旧头像，且已归档成员的头像在打开聊天后能补齐。
- 在群成员管理里增删成员并保存，确认首页、聊天顶部和属性面板的拼接头像立即更新，同时确认安卓返回键和键盘避让正常。

## 后续

- 上述人工验收完成后补记证据并更新本文状态。
- 共享核心与 Web 实现见 [Issue #134 归档记录](./2026-12-29-issue134-group-chat-avatar-web.md)。