# U172 侧栏滚动条平时隐藏、滚动时显示（Web 表现层，覆盖服务器 Web / Windows / macOS）

- 日期：2026-12-08
- 编号：U172
- 分类：ui（Issue 标签 `ui`）
- 状态：已评审并发布 Issue（2026-12-08 用户批准），设计/实施待对应角色接手
- Issue：https://github.com/xjq/qoder-bot/issues/34
- 来源：用户界面美化请求（2026-12-08，附桌面端展开侧栏截图，静止状态可见灰色滚动条 thumb）

## 单一目标

左侧 Bot 侧栏列表的滚动条在静止（无滚动活动）时不可见，仅在滚动活动期间及停止后的短暂余量内显示，消除静止态的视觉噪音；不改变滚动能力、布局与任何业务行为。

## 适用范围

- 服务器 Web：适用（改动位于 Web 表现层）。
- Windows / macOS：适用（桌面端承载同一 Web 表现层，无需桌面壳改动）。
- Android / iOS：不适用。移动端 Bot 列表为 `mobile/src/components/BotList.tsx:18` 的 RN FlatList，未设 `persistentScrollIndicator`，原生滚动指示默认滚动时闪现、静止淡出，已符合目标行为，本次不改。
- 共享业务核心 / 接口契约：不涉及，纯表现层改动。

## 现状证据

- 侧栏滚动容器：`web/src/components/BotSidebar.jsx:87` 为 `aside.dsb-side`，`:91` 为 `<div className="dsb-side-list bt-list" onScroll={() => setMenu(null)}>`；`.bt-list` 全仓仅此一处使用（grep `web/src/**/*.{jsx,js}`），且已有 `onScroll` 钩子可作为滚动活动信号接入点。
- 滚动能力：`web/src/dsbot-ui/base.css:18` `.bt-list{…overflow-y:auto…}`；`web/src/dsbot-ui/frame.css:29` `.dsb-side .bt-list{overflow-x:hidden}`。
- 静止态可见 thumb 的来源：全局源规则 `web/src/dsbot-ui/frame.css:7-10`（`::-webkit-scrollbar{width:12px…}`、thumb `var(--bt-line-2)` 常显），与冻结源 `web/visual/reference/source.css:12-15` 同源；自定义 `::-webkit-scrollbar` 使 Chromium 在 Windows/macOS 均不走系统 overlay 滚动条，故 thumb 常显，与用户截图一致。
- 死规则：`web/src/dsbot-ui/base.css:19-24` 的 `.bt-side:not(.bt-rail)>.bt-list` 系列 scrollbar 规则源自冻结源 `source.css:238-243`，但当前 DOM 侧栏类名为 `.dsb-side`（`frame.css:27`），全仓无 `.bt-side`/`.bt-rail` 类使用，该组规则不命中任何元素，不是现状 thumb 的来源。
- 布局现状：`frame.css:28` `.dsb-side-list{…margin:0 -12px 0 -4px;padding-left:4px}`，列表以负 margin 伸入侧栏 padding，滚动条槽位于 padding 区；隐藏/显示 thumb 不得引起行内容横向位移。
- 守卫边界：`web/scripts/reference.test.mjs:482` 按 `web/visual/reference/source.json` 的 `manifest.files` 做哈希冻结，清单仅含 `web/visual/reference/*` 捕获夹具，不含 `web/src/dsbot-ui/*` 与 `web/src/styles.css`；捕获组件仅 AvatarPicker / MessageList / Composer（`reference.test.mjs:193-238`），侧栏不在视觉对照范围。维护边界见 `docs/web.md:24,129`：保留冻结源视觉值与状态样式，故本项以产品层scoped override 实施，不改写冻结源全局滚动条规则。
- 测试现状：`web/src` 无断言侧栏滚动条可见性的单元测试；`BotSidebar` 现有回归（bot-groups 等）不依赖 thumb 常显。

## 范围（做）

1. 侧栏列表容器（展开态与折叠 rail 态同一容器）滚动条可见性改为活动驱动：静止时 thumb 不可见；发生滚动活动（滚轮/触控板/触摸、拖动滚动条、列表聚焦时键盘滚动、程序化滚动）时显示。
2. 滚动停止后保留短暂余量再隐藏（余量与淡出时长由设计阶段定，建议 600–1000ms 量级）；`prefers-reduced-motion` 下不做渐变动画，直接显隐。
3. 隐藏/显示切换不引起列表行横向或纵向布局位移（保持现有负 margin 槽位策略或等效不占位方案）。
4. 保留原生滚动与拖拽能力：thumb 隐藏时滚动条命中区仍可拖拽，拖拽即触发显示；键盘与触摸滚动不受影响。
5. 实施落在产品样式层（`web/src/styles.css` 或显式标注的项目适配规则）+ 必要的组件滚动活动状态（复用 `BotSidebar.jsx:91` 现有 `onScroll`），scoped 到侧栏列表容器。

## 不做范围

- 不改聊天区 `.dsb-scroll`、弹窗 `.qb-dialog`、设置/创建抽屉等其他滚动区域的滚动条行为；不改冻结源全局 `::-webkit-scrollbar` 规则（`frame.css:7-10`）。
- 不删除、不改写冻结源死规则 `base.css:19-24`（是否清理由后续独立评审决定，本项不预支）。
- 不改移动端表现层、共享核心、接口契约、后端与桌面壳。
- 不改侧栏分组、拖拽排序、菜单、分页加载等业务行为；`onScroll` 现有关闭菜单逻辑保留。
- 不引入第三方滚动条库；不做全应用统一 overlay 滚动条改造。
- 静止态 hover 列表不触发显示（用户诉求为「滚动时才显示」）；是否允许 hover 滚动条槽位提前显示列为设计待确认项，默认否。

## 冲突与依赖

- 与 U161–U165（薄荷主题，候选）：thumb 颜色沿用 `var(--bt-*)` 派生值，不硬编码颜色；主题落地后以主题 plan 评审为准。
- 与 U171（欢迎页品牌图标，已发 Issue #33）：区域不重叠，无依赖。
- 与冻结源维护边界（`docs/web.md:24,129`）：以 scoped override 实施，捕获夹具与哈希守卫不受影响；若设计阶段发现必须触碰冻结源规则，回 Issue 讨论，不擅自改边界。
- 无代码依赖，可独立实施与验证。

## 独立验证方式

1. `npm --prefix web test -- --run` 与 `npm --prefix web run build` 通过。
2. `npm --prefix web run dev:mock` 真实浏览器：压低视口高度使侧栏列表溢出；静止截图无 thumb；滚轮滚动中 thumb 可见；停止后余量结束隐藏；拖拽隐藏态滚动条命中区可滚动且 thumb 显示；列表聚焦键盘滚动触发显示；隐藏/显示前后列表行 bounding box 无位移；截图留证（本地保存，不入库）。
3. 折叠 rail 态重复上述溢出滚动核对；聊天区与弹窗滚动条行为回归不变。
4. 桌面端真实窗口验收：`npm --prefix desktop start` 后在 Windows 与 macOS 真实桌面窗口核对同一行为（缺环境时如实标注未验证，不以 Web 截图替代）。
5. `prefers-reduced-motion` 模拟下显隐无渐变动画。

## 完成判定

- 上述验证 1、2、3、5 通过，4 在可用环境通过或缺环境如实标注；`docs/features/` 写入带日期交付记录后移除本 plan。
- 类型：新增（表现层交互美化），非补齐、非取证。