# 2026-12-29 群聊头像由成员头像拼接（Web）

日期：2026-12-29。关联 Issue #134「群聊头像」，PR #135（merge `1ee9f1e`）。本文记录需求范围、实现要点、自动化证据与**尚未完成的人工验收**；未列出的人工验收项目不能视为已验收。

## 目标

群聊不再支持自选头像，改为按群成员头像自动拼接群聊头像。本片交付共享纯核心、服务端兼容与 Web 界面（含桌面端共用的 Web 表现层），移动双端由 Issue #136（PR #137）补齐。

## 实现要点

- **共享纯核心**：新增 [server/group-avatar.mjs](../../server/group-avatar.mjs)——`computeGroupAvatarLayout` 给出 0–9 格在归一化 0–100 坐标系中的布局（统一 8% 边距、对称居中、互不重叠：0 格空态、1 格居中、2 格并排、3 格上一下二、4 格 2×2、5–9 格 3 列居中网格）；`sanitizeGroupAvatar` 只放行白名单 `shape`/`color`，其余值（含恶意对象）一律返回 null；`resolveGroupAvatarTiles` 按名录顺序取前 9 个成员并按成员 ID 去重，缺头像时回退已加载的同 ID 单聊 Bot，仍缺失则为中性占位，绝不伪造默认角色。不访问云或缓存。
- **创建兼容**：[server/bot-format.mjs](../../server/bot-format.mjs) 的群聊创建校验不再采纳自选头像——`avatar` 为兼容性可选字段，旧客户端传入时仍按白名单校验（非法报 400 INVALID_INPUT），校验通过后一律忽略，云端 `description` 恒写 `{shape:'star',color:'blue',group:null}`。契约 `POST /api/bots/group` 形状与版本号不变（见[接口契约](../api-contract.md)）。
- **Web 表现层**：新增 [web/src/group-avatar.js](../../web/src/group-avatar.js)（与共享核心同一算法）与 [GroupAvatar.jsx](../../web/src/components/GroupAvatar.jsx)（`GroupAvatar` 与按 Bot 类型分派的 `EntityAvatar`，每瓦片独立 mask/gradient ID）；新建群聊弹窗移除头像选择器且提交体不带 `avatar`；侧栏（展开/折叠）、顶部胶囊、属性面板头部与开始会话页的群聊头像均为拼接视图，历史云端旧头像不再渲染；单聊 Bot 与群内单个成员头像保持原单头像。[App.jsx](../../web/src/App.jsx) 以受 `revision` 隔离的 `groupRosters` 缓存权威名录，成员写成功后清除对应缓存并刷新。
- **桌面端**：零生产代码改动，界面产物由 `web/dist` 提供；桌面受限 IPC 的群聊创建省略 `avatar` 即正常创建，旧字段兼容语义与 BFF 一致。

## 交付物

1. `server/group-avatar.mjs`、`server/bot-format.mjs` 与测试 `server/test/group-avatar.test.mjs`、`server/test/group-bots.test.mjs`、`server/test/core-boundary.test.mjs`。
2. `web/src/group-avatar.js`、`web/src/components/GroupAvatar.jsx`、`CreateGroupDialog.jsx`、`BotSidebar.jsx`、`BotPropertiesPanel.jsx`、`SessionStart.jsx`、`App.jsx`、`styles.css`、mock 与测试 `group-avatar.test.js`、`group-avatar-ui.test.jsx`、`group-chat-http.test.js`。
3. 文档：本文、[功能点索引](../features.md)、[接口契约](../api-contract.md)、[共享核心](../core.md)、[Web 前端](../web.md)。

## 证据

### 自动化测试与 E2E（PR #135 描述）

- 独立测试第 1/3 轮通过：群聊头像拼接在网页、Windows 和 macOS 实测通过，全部自动化测试与构建全绿，未发现阻断问题。
- E2E 截图原始运行：[Web 52470514204](https://github.com/xjq/qoder-bot/actions/runs/52470514204)、[Windows 52470520761](https://github.com/xjq/qoder-bot/actions/runs/52470520761)、[macOS 52470527543](https://github.com/xjq/qoder-bot/actions/runs/52470527543)。

### 未执行的人工验收

以下项目在 PR #135 中列为需要人工真机验证，本文归档时**未补记结果**：

- 在手机真机上确认群聊列表与创建群聊仍能正常使用（本片未改手机端，仍显示原有单头像；移动双端拼接已由 Issue #136/PR #137 交付，真机验收见其归档记录）。
- 在真实云端账号中实际创建一次群聊，肉眼确认新群在侧栏、顶部和开始会话页的拼接头像与成员一致，并清理测试群。
- 在真实 5–10 人群聊下用浅色和深色外观肉眼确认 22px、32px 小尺寸拼接头像的清晰度。

## 后续

- 上述人工验收完成后补记证据并更新本文状态。
- 移动双端与桌面全链路回归见 [Issue #136 归档记录](./2026-12-29-issue136-group-avatar-clients.md)。