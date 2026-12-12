# U164 Android 薄荷绿主题与聊天工作台视觉收敛

日期：2026-12-05
编号：U164
类别：UI
目标端：android（Expo／React Native；共享移动表现层影响 iOS，iOS 验收归 U165）
状态：已关闭（Not planned，Issue #15 于 2026-12-06 以 NOT_PLANNED 关闭，PR #21 未合入关闭；保留记录备查，如需重启须重新评审）
类型：现有默认移动主题与聊天界面的原生视觉改造
基线：5311882925237d2465f0dcf2975e20e328ea17a1
Issue：[#15](https://github.com/xjq/qoder-bot/issues/15)

## 单一目标

将默认移动应用主题改为薄荷绿，并用移动原生 Token 和组件样式收敛首页、输入框与消息气泡的中性色层级、4px 间距、圆角和轻反馈。
学习 QoderWork 的色彩与层级原则，不复制其其他品牌资产，也不把桌面固定宽度或 DOM 样式移植到手机。

## 本次范围与不做

- 在 [tokens.ts](../../../mobile/src/ui/tokens.ts)、[themes.js](../../../mobile/src/visual/themes.js)及现有组件中调整共享移动视觉；颜色继续通过 `useTheme().p`，不新增裸色组件分支。
- 默认 `deepseek` 应用主题的浅／深 accent 采用 `#8EE5A1`；浅绿背景参考 `#F1FAF3`、边框参考 `#CDEFD9`、悬停／激活参考 `#73CD94`，必要派生色由 `palette()` 统一输出。
- `accentInk` 在主色背景上使用 `#141414` 等合格深色，禁止默认白色；继续复用现有 luminance 前景计算并增加对比度回归。
- 薄荷绿覆盖首页主操作、创建／配置、弹窗、链接、选中、焦点和聊天控件；错误、警告等语义色保持可区分，不把所有表面铺成绿色。
- 保留 `mono`、`paper`、`moonlight` 的历史主题数据结构，不新增主题选择器，也不宣称这些备选主题已改成薄荷绿；本项默认界面验收只针对 `deepseek`。
- 首页标题、创建入口、分组、Bot 行和状态提示按 4px 节奏与 8／12px 卡片圆角整理层级；保留 44px 以上触控目标。
- 输入框由大胶囊外观收敛为较清晰的卡片边界、细边框和低强度阴影；覆盖焦点、多行、键盘、错误、禁用、发送与打断。
- 气泡调整背景、留白和圆角，保留 16px 正文、原生选择、流式状态和窄屏流式宽度；不设置桌面 800px 固定列宽。
- 同时核对默认主题的现有浅色／系统深色 palette；手选模式不在本项实现。
- 保留 DS-Bot 头像和角色 INKS 色板，不因应用 accent 改色而重写 Bot 形状／颜色；不引入 QoderWork 字体、SVG 图标、GIF／Rive、第三方 UI 库或桌面 CSS。
- 不新增附件、建议卡片、快捷提示词、业务字段或云接口，不改变导航、聊天 reducer、发送锁、取消和分页语义。

## 现状交叉核验

- [mobile.md §4](../../mobile.md#4-界面与交互适配)要求保留原生 tokens、字体、圆角、安全区、键盘与字体缩放，不能用桌面尺寸覆盖 RN。
- [tokens.ts L15–58](../../../mobile/src/ui/tokens.ts#L15-L58)已有 accentInk 对比度计算和 palette 派生；[tokens.ts L77–100](../../../mobile/src/ui/tokens.ts#L77-L100)已有移动字号、18／22px 气泡与输入圆角及平台阴影。
- [themes.js L2–24](../../../mobile/src/visual/themes.js#L2-L24)已有四主题双模式数据，默认 `deepseek` 当前浅／深 accent 为蓝色；只改默认应用主题，不改角色 INKS。
- [App.tsx L15–23](../../../mobile/App.tsx#L15-L23)已跟随系统深浅，但没有手选模式；手选能力归 [U104](./2026-12-05-U104-theme-mode-android.md)。
- [HomeScreen L257–323](../../../mobile/src/screens/HomeScreen.tsx#L257-L323)已有原生首页，[Composer L75–99](../../../mobile/src/components/Composer.tsx#L75-L99)当前输入圆角 18／22px，[MessageList L12–26](../../../mobile/src/components/MessageList.tsx#L12-L26)气泡圆角 18px、最大宽 92%。
- 设计参考只采用薄荷绿色值和抽象原则；QoderWork 下载资源目录不是 Metro、字体或运行时依赖。

## 前置依赖与冲突

- U104 负责系统／浅色／深色手选；本项只保证当前系统浅／深两态的新外观，不重复实现偏好保存。
- 共享修改会影响 iOS，但只能据 Android 证据判定 Android；iOS 由 [U165](./2026-12-05-U165-mint-theme-ios.md)独立验收。
- 与移动附件、Markdown、工具卡和 Bot 详情候选并行时，不顺带实现其功能或接口。
- 遵守移动依赖 Node 版本、安全区和冻结来源规则；不修改 Web Source／Target 截图来证明 RN 外观。

## 独立验证

- 运行 `npm --prefix mobile test -- --runInBand` 与 `npm --prefix mobile run typecheck`，重点核对 `home-screen.test.tsx`、`ui.test.tsx`、`app-startup.test.tsx` 和聊天回归。
- 在 Android 真机或对应模拟器检查首页、配置、创建、弹窗、空聊天、长列表、多轮消息、输入、多行、发送、打断和分页；系统浅／深切换均无不可读状态。
- 逐项核对默认主题的主按钮、链接、选中、焦点和发送图标均为薄荷绿，无遗留默认蓝色主操作；主色背景不使用白色前景。
- 覆盖小／大屏、横竖屏、系统字体放大、安全区、键盘避让、长中英文、长 Bot 名和 20000 字符边界；无内容被遮挡。
- 所有主要触控目标至少 44px；焦点、TalkBack 标签、文本选择和错误／选中不只靠颜色表达。
- 正文对比度至少 4.5:1，必要图形和大字至少 3:1；减少动态效果设置下无强制持续动效。
- 保存本地截图／录屏并记录设备、系统、主题和构建方式；保留 APK 或开发构建供人工核验，构建成功不替代界面验收。

## 完成判定

- 只判定 Android 默认 `deepseek` 主题在系统浅／深模式下的薄荷绿外观，不判定其他历史主题、iOS、桌面、手选主题或真实云全链路完成。
- 无桌面固定宽度、无 QoderWork 吉祥物／字体／图标／动画、无业务／接口行为变化；DS-Bot 头像与角色色板继续可用。
- 原生界面未验收或必要回归失败时保留候选，不以合成测试、类型检查或 APK 构建冒充通过。
- 本次仅修订候选规划，未实施、构建或运行移动应用，不授权开发、提交、合并或发布。
