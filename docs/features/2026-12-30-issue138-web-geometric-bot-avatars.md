# 2026-12-30 Web 端接入 QoderBot 几何头像

日期：2026-12-30。关联 Issue #138「Web 端接入新版 QoderBot 几何头像，保留现有 Bot 的造型和配色选择」，PR #146（merge `df6285d`）。本文记录需求范围、实现要点、自动化证据与验收状态；未列出的人工验收项目不能视为已验收。

## 目标

Web 端 Bot 头像切换为新版 QoderBot 几何系列（20 款造型 × 12 组配色），保留现有 Bot 的造型和配色选择；素材来自 PR #139 收录的 `assets/bot-avatars/`。移动双端与桌面全链路回归由 Issue #147（PR #150）补齐。

## 实现要点

- **受控矢量数据**：新增 [web/src/bot-avatars.js](../../web/src/bot-avatars.js)——20 款造型 × 12 组配色的受控矢量数据与渲染入口，路径与双眼取自素材提交 `9131ebc` 的离线选色页，输出与 240 张 SVG 逐张一致；沿用品牌白眼与偏右黑瞳（右倾 10°、右眼略低），black 配色下额前卷线为白色。
- **渲染与选择器**：[web/src/avatar.js](../../web/src/avatar.js) 改用几何头像，新增 `avatarColorCss` 与 `avatarRingMarkup`；选择器色块采用新配色（主绿 `#2ADB5C`、电光蓝 `#2456FF`、三色极光）。
- **选中描边**：沿「底层部件 + 主体 + 顶层部件」的轮廓并集生成，不再使用 evenodd。
- **零迁移**：shape/color 白名单、默认 star/blue 与存储格式不变，已创建 Bot 无需迁移。
- **群聊随动**：群聊拼接头像瓦片同步使用新几何头像；桌面端共用 Web 表现层自动随动。

## 交付物

1. `web/src/bot-avatars.js`、`web/src/avatar.js`、`web/src/components/AvatarPicker.jsx`、`ShapeRing.jsx`、`BotSidebar.jsx`、`MessageList.jsx`、`web/src/styles.css`。
2. 测试：新增 `web/src/test/bot-avatars.test.js`；`avatar.test.jsx`、`visual.test.jsx`、群聊拼接与视觉回归测试更新。
3. 文档：本文、[功能点索引](../features.md)、[Web 前端](../web.md)。

## 证据

### 自动化测试与 E2E（PR #146 描述）

- 独立测试第 1/3 轮通过：几何头像接入完整，实测创建、重载、群聊与双主题截图均通过。
- E2E 截图原始运行：[Web 52760137816](https://github.com/xjq/qoder-bot/actions/runs/52760137816)。

### 人工验收

PR #146 明确「需要人工真机验证：无，自动化已覆盖全部核心项」。桌面真实窗口与移动真机的几何头像人工核对随 Issue #147 跟踪（见 [Issue #147 归档记录](./2026-12-30-issue147-mobile-desktop-bot-avatars.md)）。

## 后续

- 移动双端与桌面全链路回归见 Issue #147（PR #150）。