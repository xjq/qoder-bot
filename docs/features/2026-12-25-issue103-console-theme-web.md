# 2026-12-25 Issue #103 专注控制台主题与外观设置（Web 表现层）

- Issue：https://github.com/xjq/qoder-bot/issues/103 （根据 UI 设计更新网页端的 UI）
- 状态：已在独立分支 `ui/issue103-console-theme-web` 完成实现与自测，待评审与合并；本文档随 PR 合并归档
- 设计基线：[设计系统 v0.1.2](../design-system.md)、[设计 Token](../design-tokens.json)、[参考图](../design/console.png)
- 类型：界面改造（Web 优先垂直闭环）
- 适用范围：服务器 Web / Windows / macOS（桌面承载同一 Web 产物，壳零改动）；Android/iOS 不在本次范围

## 实际交付范围

- **主题引擎**（`web/src/theme/`）：`resolver.js` 按[设计系统 §4.3](../design-system.md#43-统一主题生成规则) 的六条规则在 sRGB 中派生全部语义颜色（表面、文字、边框、交互态、按钮三态前景、聊天气泡与代码区、遮罩、四类功能语义色、投影）；`preferences.js` 归一化并持久化本地偏好；`css-vars.js` 把解析结果写成 `--qb-*` CSS 变量；`store.js` 组合本地偏好与系统深浅/减少动态效果。
- **设置中的「外观」分区**（`AppearanceSection.jsx`，挂在 `ConfigDialog.jsx`）：外观模式（跟随系统/浅色/深色）、主题主色（钴蓝、薄荷、鸢尾紫、琥珀、玫瑰 + `#RRGGBB` 自定义）、动态效果（跟随系统/关闭动效）。已连接时弹窗标题由「连接设置」改为「设置」，侧栏入口的无障碍名称同步改为「设置」。
- **专注控制台双栏布局**：侧栏 228（折叠 56）、行最小高度 48、头像 32、行圆角 6、分组间隔 16、分组标题显示已加载数量、32×32 轻量图标按钮（品牌名 · 新建群聊 · 创建 Bot · 折叠侧栏）、底栏连接状态点 + 设置。
- **工作区**：取消顶栏与 Bot 名称胶囊；群成员入口只保留侧栏三点菜单；聊天正文与输入区共用 800 最大宽度与 24 水平边距；连接状态收进顶部空白带，异常与恢复提示改为流式排布。
- **极简空态**：未连接、列表为空、未选择 Bot 时只在居中位置展示 96×96 的眨眼形象（`WorkspaceMascot.jsx`），不放标题、标语或按钮；点击侧栏品牌名返回该空态并清除当前高亮。这取代了 U171 的品牌图标 + 「Just for fun」标语与空态内的创建按钮。
- **主题色流体背景**（`WorkspaceFluid.jsx`）：两层慢速径向渐变位于内容之下，页面不可见时暂停；静态模式停止循环。
- **窄窗口**：宽度 ≤768 CSS px 时侧栏改为带遮罩的浮层抽屉（与冻结 `frame.css` 的断点一致），选中 Bot、点击遮罩或 Escape 后收起。

## 行为与边界

- 纯 Web 表现层：不改 `server/`、[HTTP/SSE 契约](../api-contract.md)、`desktop/`、`mobile/` 与共享业务核心。
- 主题偏好只保存在本浏览器 `localStorage` 的 `qoderbot:theme:v1`：不进入 PAT、云 Bot description、消息缓存、QCA 请求或任何接口，不跨设备同步。只接受受控模式、预设 ID 与规范十六进制颜色；缺失、损坏或注入型输入回退默认值。写入被拒绝时界面如实提示「仅在当前页面有效」。
- 换主题只更新 CSS 变量与文档属性，不重建会话、SSE、分页或草稿；流体背景与眨眼形象不读取聊天状态。
- 冻结的 DS-Bot 移植文件（`web/src/dsbot-ui/`）保持原样：产品样式在 [styles.css](../../web/src/styles.css) 中覆盖，并维护 `--bt-*` → `--qb-*` 兼容映射；深色模式下 Bot 头像墨色取 `inks.js` 的深色值，头像形状与配色不变。
- 设计 Token 与眨眼形象由 [scripts/sync-assets.mjs](../../scripts/sync-assets.mjs) 从权威源同步到 Web 运行时目录并校验无漂移（`web/Dockerfile` 只能访问 `./web`）。

## 实现定位

- 主题：[resolver.js](../../web/src/theme/resolver.js)、[preferences.js](../../web/src/theme/preferences.js)、[css-vars.js](../../web/src/theme/css-vars.js)、[store.js](../../web/src/theme/store.js)、[design-tokens.json](../../web/src/theme/design-tokens.json)
- 组件：[AppearanceSection.jsx](../../web/src/components/AppearanceSection.jsx)、[WorkspaceFluid.jsx](../../web/src/components/WorkspaceFluid.jsx)、[WorkspaceMascot.jsx](../../web/src/components/WorkspaceMascot.jsx)、[App.jsx](../../web/src/App.jsx)、[BotSidebar.jsx](../../web/src/components/BotSidebar.jsx)、[ConfigDialog.jsx](../../web/src/components/ConfigDialog.jsx)
- 样式与入口：[styles.css](../../web/src/styles.css)、[main.jsx](../../web/src/main.jsx)
- 回归：[theme.test.js](../../web/src/test/theme.test.js)、[appearance.test.jsx](../../web/src/test/appearance.test.jsx)、[App.test.jsx](../../web/src/test/App.test.jsx)

## 与设计基线的差异

- 窄窗口断点采用 768 CSS px 而非 Token 的 `narrowBreakpoint: 700`：冻结的 `frame.css` 在 768 px 起隐藏侧栏，沿用同一断点才能避免 700–768 px 之间侧栏消失且无入口。
- 设计系统 §4.3 示例表中「薄荷 · 浅色」的工作区颜色按规则 1 计算为 `#F1F6F7`（文档原为设计稿浏览器混色值 `#F0F6F7`，相差 1 个通道），本次已按规则更正文档。
- 解析器额外输出适配层变量 `color.border.strong`（对话框与滚动条分隔，介于 `subtle` 与 `control` 之间）和 `color.surface.fluidPeak`（对比度校验用的流体峰值表面）。
- 侧栏 Markdown 预览去噪未纳入：`preview.js` 与服务端 `bot-preview.mjs` 保持一致，不做单端分叉。

## 测试与验收

- 2026-12-25，开发者本机（Windows），Node v24.22.3：
  - `npm --prefix web test -- --run`：38 个文件 662 项全部通过。新增主题回归覆盖 22 组设计输入（console × 5 预设与 6 种极端自定义色 × 浅/深）：正文、链接与按钮三态文字 ≥4.5:1，焦点环、控件边界与选中标记 ≥3:1，无角色退回中性前景；文档 §4.3 七组示例的主色、按钮前景与选中态逐项一致；另有偏好注入/损坏回退/写入失败、眨眼时序与暂停、空态、设置交互回归。
  - `npm --prefix web run build`、`npm --prefix web run test:dev` 通过；`node scripts/sync-assets.mjs --check` 通过。
  - `dev:mock` + 无头 Chromium 截图核对 1280×800（浅色、鸢尾紫、深色玫瑰静态）与 640×720（抽屉打开/收起）、折叠侧栏：侧栏 228、行高 48、头像 32、形象 96 居中、无顶栏，控制台 0 报错。截图未入库。
- 未执行：
  - Windows/macOS 真实桌面窗口、DPI 与系统减少动态效果的系统级验证。
  - `npm --prefix web run test:reference`（需要本机存在固定的 `DS-Bot/` 源码检出）与 `test:visual`（仓库缺固定源基线）。
  - `npm --prefix desktop test` 全量：其中 `frame.css` 字节哈希用例在本机因 `core.autocrlf=true` 把工作副本转成 CRLF 而失败，`git diff` 确认该文件未改动（LF 归一化后哈希与记录一致）；其余已单独运行的资产同步用例通过。
  - 深色偏好已保存时，页面加载到脚本执行前可能短暂显示浅色背景（桌面端 CSP 禁止内联脚本，未加入首屏引导脚本）。

## 后续

- 其余四端按[项目开发指引](../../AGENTS.md#功能规划)在 Web 合入后另开 Issue。
- [U101](../plans/ui/2026-12-05-U101-theme-mode-web.md) 的三模式选择已由本次外观设置覆盖，可在合并后归档。
