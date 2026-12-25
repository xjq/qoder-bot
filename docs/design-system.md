# QoderBot 跨平台设计系统

版本 `0.1.2` · 2026-12-25 · 未来统一设计基线，实施待评审（0.1.1：取消最左侧全局导航栏，改为双栏结构；0.1.2：取消工作区顶栏，主题设置移入设置，工作区空态仅保留眨眼形象）

适用 Windows、macOS、Android、iOS 四个独立客户端。服务器版 Web 与桌面客户端共用 React 表现层，因此也应消费同一套视觉语义。本文定义界面、主题、组件和动效的目标规范，数值来源为同目录的 [design-tokens.json](./design-tokens.json)。业务规则继续遵循各功能文档与[跨平台架构](./features/2026-11-30-multi-platform-architecture.md)。服务器 Web 已按本版接入主题解析与专注控制台布局（[实现记录](./features/2026-12-25-issue103-console-theme-web.md)），四个独立客户端尚未接入。

## 1. 设计原则

- **有个性的轻量工具**。保留 QoderBot 标志、现有彩色 Bot 头像和明确的工作区结构，使用低饱和度界面背景与较高可读性的正文。
- **动态主题**。主题主色、深浅模式、背景染色、选中态、焦点、按钮、链接与输入区使用同一语义颜色系统。切换任意主色时自动派生适合当前模式的颜色。
- **统一节奏**。以 4 个逻辑单位为基础间距，2 和 6 等用于微调。相关元素靠近，分组保有清晰的区隔，所有界面使用一致的对齐基准。
- **状态明确**。列表悬停、键盘焦点、当前 Bot、加载、错误、断开与未知结果均有可辨认的反馈。主要操作拥有清晰的视觉层级。
- **柔和动效**。Bot 切换、菜单、择色与侧栏折叠使用短而轻的过渡，主界面的主题色流体使用慢速低振幅运动，并支持静态显示。

## 2. 视觉方向：专注控制台 `console`

本设计系统统一采用**专注控制台（`console`）**作为跨端视觉与布局方向，可自由搭配任意主题主色和浅/深外观模式（默认配置为 `console` / `cobalt` / `system`）。

以下插图来自可交互设计稿，使用合成 Bot 名称和消息，供视觉与结构参考；生产尺寸以 Token 数值为准。

![专注控制台，鸢尾紫深色主题](./design/console.png)

- **双栏桌面结构**：不设独立的最左侧全局导航栏，工作区上方也不设顶栏/导航分栏。Bot 列表侧栏承载品牌、全局操作、连接状态与设置（含主题色），会话工作区从窗口顶端开始。
- **极简工作区空态**：未进入会话时工作区不放任何按钮、标题或列表，只在中央展示去掉底板的 QoderBot 形象，并周期性眨眼（见 7.3）。

![QoderBot 眨眼形象](../assets/brand/mascot-blink.svg)
- **高效信息密度**：主要内容靠左对齐，使用细分割线、紧凑圆角（行圆角 6）和简洁入口，适合高频在多个 Bot 间切换的用户。
- **基准尺寸与响应适配**：列表侧栏 228，最小行高 48，头像 32，分组间隔 16。窄窗口收起侧栏，移动端采用原生单列导航。

| 维度 | 专注控制台 `console` |
|---|---|
| 参考图配色 | 鸢尾紫 · 深色（实际支持全预设与自定义色、浅/深模式） |
| 界面结构 | Bot 列表侧栏 + 会话工作区 |
| 圆角侧重 | 紧凑（行圆角 6） |
| 主要操作 | 高频切换 Bot 与专注对话 |

## 3. Token 分层与命名

`design-tokens.json` 是本版数值与主题生成参数的权威文件。组件使用语义名称，平台适配器负责映射到原生样式。颜色值由基础配置和共享主题解析器产生，几何数值由平台和布局配置产生。

| 层级 | 示例 | 作用 |
|---|---|---|
| 基础 Token | `space.sm`、`radius.control`、`color.accents.mint.seed` | 数值、种子颜色与平台无关的标准 |
| 语义 Token | `color.text.primary`、`color.surface.workspace`、`color.action.primary.background` | 页面角色及交互状态 |
| 组件 Token | `layout.desktop.profiles.console.rowMinHeight`、`size.mobileTouchTarget`、`motion.duration.page` | 可直接验证的组件尺寸和过渡参数 |

命名采用 `lowerCamelCase` 键与点分路径。Web/Electron 可生成 `--qb-color-action-primary-background` 等 CSS 变量，React Native 使用等价对象键。语义名称在不同平台和主题下保持一致。业务模块无需读取设计 Token。

尺寸采用逻辑单位，Windows/macOS 对应 CSS px，Android 对应 dp，iOS 对应 pt。字体采用原生可缩放字体单位。逻辑尺寸由平台转换为设备像素，字体缩放和安全区始终参与布局计算。

## 4. Color System

### 4.1 主题输入与预设

主题输入由三个独立维度组成。

| 维度 | 候选值 | 暂定默认 |
|---|---|---|
| 外观 `appearance` | `system` / `light` / `dark` | `system` |
| 主色 `accent` | 预设 ID / `custom` 与有效 `#RRGGBB` | `cobalt` |
| 动效 `motion` | `system` / `off` | `system` |

`system` 外观跟随操作系统变化，手动设置浅色或深色后按该模式解析。专注控制台布局与主色、深浅模式相互独立，可自由搭配任意预设色或自定义色，预设颜色和自定义颜色共用一个解析过程。

| ID | 主题 | Accent seed | 说明 |
|---|---|---|---|
| `cobalt` | 钴蓝 | `#4169DC` | 清爽的工具型主色 |
| `mint` | 薄荷 | `#16866B` | 与产品绿色标志相呼应 |
| `iris` | 鸢尾紫 | `#8B65D6` | 柔和而清晰的深浅主题 |
| `amber` | 琥珀 | `#B76535` | 温暖的工作空间 |
| `rose` | 玫瑰 | `#BE5077` | 具有鲜明个性的配色 |
| `custom` | 自定义 | 用户选择 | 只接受6位十六进制 sRGB 颜色 |

### 4.2 中性表面

专注控制台（`console`）拥有浅色和深色两套中性表面配置。以下为主画布、侧栏、主要文字及次级文字的代表值，完整的面板、边框和悬停色在 `color.profiles.console` 中定义。

| 外观 | Canvas | Sidebar | Primary text | Secondary seed |
|---|---|---|---|---|
| Console light | `#FCFCFE` | `#F2F3F7` | `#202231` | `#646C80` |
| Console dark | `#161820` | `#1B1E29` | `#EEF0F7` | `#A1A8BB` |

主色只对少量表面染色。侧栏和文本阅读区保持稳定中性，主界面由 `canvas`、主题染色与流体层共同形成。弹窗及输入区使用不透明面板底色。主题色的饱和度再高，也不应遮盖正文、头像和错误状态。

### 4.3 统一主题生成规则

以下规则为四客户端共同的颜色计算规范，避免 CSS 与 RN 各自计算导致偏差。设计预览使用浏览器颜色混合表现概念，正式实现统一使用 sRGB 三通道计算。

1. `mix(A, B, t)` 对 A 和 B 的 8-bit sRGB 通道进行 `A × (1 − t) + B × t`，四舍五入到整数通道。`t` 为 B 的占比。
2. `contrast(A, B)` 先将 sRGB 通道 `v` 归一化到 0–1。当 `v ≤ 0.04045` 取 `v / 12.92`，否则取 `((v + 0.055) / 1.055)^2.4`。相对亮度使用 `0.2126R + 0.7152G + 0.0722B`，对比度为 `(较亮亮度 + 0.05) / (较暗亮度 + 0.05)`。
3. `ensure(C, surfaces, ratio)` 先检查原色 C 在所有所给表面上的最小对比度。若不足，浅色模式向黑色、深色模式向白色按 5% 步进混合原色，返回满足阈值的第一个值。在角色所允许的表面范围内都无法满足时，使用对比度最高的中性前景并报告该组合进入设计修订。
4. 主色 `A` 的初始值为浅色模式的 seed，深色模式为 `mix(seed, white, 0.25)`。以工作区基础画布、侧栏和面板作为表面调用 `ensure`，目标为 3:1。保留用户原始 seed，派生结果只参与渲染。
5. 实心主按钮前景 `on(B)` 优先选择与背景 B 对比度达到 4.5:1 的白色，否则选择黑色。主按钮默认、悬停和按压分别计算自己的前景，主题切换也更新图标颜色。
6. 主色文字、选中文字和链接使用 `ensure` 修正到目标 4.7:1，保证正文至少达到 4.5:1。通常保持在相同色相范围内。极浅、极深自定义色也能够获得合格的前景和背景。

下面的语义角色使用 `P` 表示当前 `color.profiles[profile][appearance]`，`A` 表示解析后的主色，`D` 表示 `color.derive`。有 `.mode` 的混合比例按当前浅色或深色读取。直接赋值使用 `P` 的基础值，派生值由共享解析器在主题变化时一次生成。

#### 表面、文字、边框与交互

| 语义 Token | 解析规则 | 使用位置 |
|---|---|---|
| `color.surface.canvas` | `P.canvas` | 应用基础画布 |
| `color.surface.workspace` | `mix(P.canvas, A, D.canvasTint.mode)` | 主题染色工作区 |
| `color.surface.sidebar` / `panel` | `P.sidebar` / `P.panel` | 侧栏、列表、弹层和卡片 |
| `color.text.primary` | `P.text`，必要时 `ensure` 到 4.7 | 标题、名称、正文 |
| `color.text.secondary` | `ensure(P.muted, 实际使用表面, 4.7)` | 摘要、分组数量、次级信息 |
| `color.text.disabled` | `mix(P.muted, P.sidebar, D.disabledTextTint)` | 真实禁用控件 |
| `color.border.subtle` | `P.border` | 分栏、非关键分隔线 |
| `color.border.control` | `ensure(P.border, 实际控件内外表面, 3)` | 需要依赖轮廓识别的输入和控件 |
| `color.state.hover` | `P.hover` | 普通可点击元素悬停 |
| `color.state.pressed` | `mix(P.hover, P.text, D.pressedNeutralTint)` | 普通按压态 |
| `color.state.selected` | `mix(P.sidebar, A, D.selectionTint.mode)` | 当前 Bot、当前项 |
| `color.state.selectedBorder` | `mix(P.border, A, D.selectionBorderTint)` | 选中辅助边界 |
| `color.state.selectedText` | `ensure(A, selected, 4.7)` | 选中文本与选中图标 |
| `color.focus.ring` | `ensure(A, 控件实际相邻表面, 3)` | 键盘与辅助技术焦点 |

`border.subtle` 和 `state.selectedBorder` 是辅助边界。需要承担状态识别时，另使用满足 3:1 的焦点环、当前项指示条或其他可感知标记。`text.primary` 与 `text.secondary` 的表面检查应包括主题染色背景、流体最大峰值、列表悬停/按压/选中与卡片。若同一个语义角色使用于多个表面，选出同时满足全部表面的一个前景。

#### 操作、聊天与反馈

| 语义 Token | 解析规则 | 使用位置 |
|---|---|---|
| `color.accent.base` | 规则 4 的 A | 主题传递与派生颜色 |
| `color.accent.ink` / `color.link.text` | `ensure(A, 常用文字表面, 4.7)` | 品牌强调文字、链接 |
| `color.action.primary.background` | A | 创建、确认、可用发送 |
| `color.action.primary.foreground` | `on(A)` | 实心按钮文字和图标 |
| `color.action.primary.hover` / `pressed` | `mix(A, 高对比方向, D.actionHoverTint / actionPressedTint)` | 主按钮悬停、按压。浅色向黑，深色向白 |
| `color.action.primary.hoverForeground` / `pressedForeground` | `on(对应状态背景)` | 对应按钮状态文字与图标 |
| `color.action.disabled.background` | `mix(P.panel, P.text, D.disabledSurfaceTint)` | 禁用按钮 |
| `color.action.disabled.foreground` | `ensure(P.muted, disabled.background, 3)` | 禁用按钮标识 |
| `color.action.secondary.background` / `foreground` | `P.panel` / `color.text.primary` | 次级操作 |
| `color.action.ghost.foreground` | `color.text.secondary` | 默认工具栏图标，悬停使用通用 state |
| `color.chat.assistant.background` | `mix(P.canvas, P.text, D.assistantBubbleTint.mode)` | assistant 气泡或消息卡片 |
| `color.chat.user.background` | `mix(P.panel, A, D.userBubbleTint.mode)` | user 气泡 |
| `color.chat.assistant.foreground` / `user.foreground` | `ensure(P.text, 对应气泡背景, 4.7)` | 消息正文及相应原生元素 |
| `color.chat.code.background` | `mix(P.panel, P.text, D.codeSurfaceTint.mode)` | 代码区、内联代码底色 |
| `color.chat.code.foreground` | `ensure(P.text, code.background, 4.7)` | 代码正文 |
| `color.overlay.scrim` | `rgba(0,0,0,D.scrimOpacity.mode)` | 对话框遮罩 |

用户和助手通过对齐、身份、分组、背景共同区分。群聊发言者仍使用具有身份语义的原有头像、名称和角色 INKS。交互状态需要确保正常、悬停、按压、选中、禁用、焦点各自可理解。

配色解析示例（`console` 布局下的基础派生结果，按下列规则在 sRGB 中逐通道计算）

| 输入 | `accent.base` | `action.primary.foreground` | `surface.workspace` | `state.selected` | `state.selectedText` |
|---|---|---|---|---|---|
| 钴蓝 · 浅色 | `#4169DC` | `#FFFFFF` | `#F3F5FC` | `#DFE4F4` | `#3759BB` |
| 薄荷 · 浅色 | `#16866B` | `#FFFFFF` | `#F1F6F7` | `#DAE7E8` | `#126B56` |
| 鸢尾紫 · 浅色 | `#8B65D6` | `#000000` | `#F6F4FC` | `#E7E3F3` | `#6F51AB` |
| 钴蓝 · 深色 | `#718FE5` | `#000000` | `#1D2230` | `#2C354F` | `#86A0E9` |
| 鸢尾紫 · 深色 | `#A88CE0` | `#000000` | `#22212F` | `#37344E` | `#B198E3` |
| 自定义白 · 浅色 | `#8C8C8C` | `#000000` | `#F6F6F8` | `#E7E8EB` | `#626262` |
| 自定义黑 · 深色 | `#707070` | `#FFFFFF` | `#1D1F26` | `#2C2E37` | `#9B9B9B` |

#### 功能语义色

成功、警告、错误和信息各自以固定的浅深 seed 为基础，不跟随主题主色换色。对应 `color.status.<kind>.seed` 从 `color.status` 取当前模式的值。

| 类型 | 浅色 seed | 深色 seed | 适用状态 |
|---|---|---|---|
| `success` | `#087F5B` | `#50D8A1` | 已连接、已完成 |
| `warning` | `#996313` | `#F3BF69` | 缓存过期、等待核对、需要注意 |
| `danger` | `#B72E3A` | `#FF9AA6` | 错误、归档或删除确认 |
| `info` | `#275BC2` | `#8DB9FF` | 普通状态提示 |

每个 kind 生成 `background = mix(P.panel, seed, D.statusSurfaceTint.mode)`、`text = ensure(seed, [background, P.panel], 4.7)`、`icon = ensure(seed, [background, P.panel], 3)`、`border = mix(P.border, seed, D.statusBorderTint)`。状态必须同时有适当的文案或图标及无障碍语义。流式、正在处理、未知结果、连接中与异常重试的业务含义由既有功能规范决定。

### 4.4 Theme Preference 交互

- 外观设置统一放在「设置」中：桌面经侧栏底部的设置入口打开，在设置内以独立的「外观」分区提供预设色、自定义颜色、系统/浅色/深色和动效开关。侧栏与工作区不再提供独立的主题选择菜单。移动在设置页面提供等价选择。
- 选择时即时更新全部语义 Token。系统模式响应系统变化。无效自定义色或损坏偏好回退至默认，存储失败需提示，同时本次运行仍可使用临时选择。
- 偏好按本安装实例、本浏览器或本 App 本地保存，主题配置不进入 PAT、云 Bot description、消息缓存、QCA 请求或 HTTP/SSE 协议。键值只接受受控模式、预设 ID 与规范十六进制颜色。本版不要求跨设备同步。
- `motion=off` 或系统要求减少动态效果时，执行静态模式。主题转换可立即生效。

## 5. Spacing、Typography 与几何

### 5.1 Spacing Scale

| Token | 值 | 用途 |
|---|---:|---|
| `space.none` | 0 | 无外边距 |
| `space.micro` | 2 | 微小文字分隔、行间细距 |
| `space.xs` / `compact` | 4 / 6 | 标签、密集工具栏、细节微调 |
| `space.sm` / `smPlus` | 8 / 10 | 图标与文字、列表内边距 |
| `space.md` / `lg` | 12 / 16 | 常规元素组合、移动端边距 |
| `space.xl` / `2xl` | 20 / 24 | 区域、标题与操作间距 |
| `space.3xl` / `4xl` | 32 / 40 | 大块内容分组 |
| `space.5xl` / `6xl` / `7xl` | 48 / 56 / 64 | 区域留白与大组件 |

布局规则以列表、弹窗、聊天列和工具栏为纵向节奏基准。侧栏选中背景的左右间距对称，分组折叠箭头与文字对齐，Avatar、名称和摘要按同一列布局。长文本在剩余宽度内省略，触控/键盘方式可访问完整名称。所有高度为最小值，内容扩大后允许行高自然增长。

### 5.2 Typography

字体优先使用平台系统字体。Windows 使用 Segoe UI 与中文系统字体 fallback，macOS/iOS 使用系统 SF 与苹方等 CJK fallback，Android 使用系统 Roboto 与 Noto CJK fallback。中文、英文、emoji 和数字在字体 fallback 下测试实际字重与基线。代码使用系统等宽字体。避免引入仅为设计复刻服务的额外字体资源。

下表值为 `字号 / 行高 / 字重`，与机器可读 Token 一致。桌面和移动共享文字层级名称，移动端保留系统字体缩放空间。

| 语义 Token | Desktop | Mobile |
|---|---|---|
| `type.hero` | 28 / 36 / 600 | 28 / 36 / 600 |
| `type.pageTitle` | 20 / 28 / 600 | 20 / 28 / 600 |
| `type.title` | 16 / 24 / 600 | 17 / 24 / 600 |
| `type.body` | 14 / 22 / 400 | 16 / 24 / 400 |
| `type.rowName` | 14 / 20 / 500 | 16 / 22 / 500 |
| `type.rowPreview` | 12 / 16 / 400 | 14 / 20 / 400 |
| `type.group` | 12 / 16 / 600 | 13 / 18 / 600 |
| `type.button` | 13 / 20 / 500 | 15 / 22 / 500 |
| `type.caption` | 12 / 16 / 400 | 12 / 16 / 400 |
| `type.code` | 13 / 20 / 400 | 14 / 21 / 400 |

### 5.3 Radius、Border、Elevation

| Token | 值 | 用途 |
|---|---:|---|
| `radius.tag` | 4 | 小标签 |
| `radius.compact` | 6 | 控制台密集控件 |
| `radius.control` / `row` | 8 | 标准按钮、输入、列表项 |
| `radius.card` / `composer` | 12 | 卡片、消息输入区 |
| `radius.panel` / `dialog` / `bubble` | 16 | 内容面板、弹窗与消息气泡 |
| `radius.pill` | 999 | 圆形与胶囊形的必要元素 |
| `border.hairline` | 1 | 普通边框与分隔线，平台可转换为合适物理像素 |
| `border.focus` / `focusOffset` | 2 / 2 | 焦点轮廓宽度和外间距 |
| `border.selectedIndicator` | 2 | 辅助当前项色条 |

投影使用四级 `elevation`。常驻侧栏和行默认采用 `flat`。可浮起的卡片用 `raised`。菜单用 `popover`。全局弹窗用 `modal`。完整 x/y、模糊半径、各模式不透明度和 Android elevation 均由 JSON 指定。避免在大面积内容上叠加高强度阴影。

### 5.4 组件尺寸

| Token | 桌面 | 移动 |
|---|---:|---:|
| 常用图标 | 16，较大操作 20 | 24 |
| Bot 头像 | 32 | 40 |
| 工具栏图标按钮/实际点击目标 | 32 | ≥48 |
| 标准按钮最小高度 | 36 | 48 |
| 输入框最小高度 | 40 | 48 |
| Bot 行最小高度 | 48 | 64 |
| 分组标题最小高度 | 28 | 48 |
| 导航头最小高度 | 不设工作区顶栏 | 56 + 系统安全区（仅聊天页原生返回） |
| 工作区形象 | 96 | 88 |
| 状态圆点 | 8 | 8 |

头像容器不改变原形，图标采用统一线性风格、圆润线端和一致视觉重量，标准参考线宽为 1.7（原有图标路径和实心图形按光学效果适配）。按钮在图标之外保留足够命中区域。手机分组折叠控件与菜单的实际命中范围使用最小 48 的触控 Token，即使其视觉图标或标题尺寸较小。

## 6. 核心组件与页面规范

### App Shell 与 Bot List

- 桌面顶部、列表、底部连接状态及设置位置遵守统一内边距。宽窗口使用布局预设，窄窗口按可用宽度收起侧栏或展开侧栏；收起态属于 Bot 列表侧栏自身，不另设全局导航栏。保留原生标题栏按钮和拖动区，禁止可点击控件与拖拽区重叠。
- 原导航栏承载的全局入口并入侧栏：侧栏顶部左侧为品牌名（激活后返回工作区），右侧依次为新建群聊、创建 Bot、折叠侧栏三个图标按钮；侧栏底部左侧为连接状态，右侧为设置（主题色与外观在设置内调整）。
- 工作区不设顶栏/导航分栏：当前 Bot 由侧栏选中态标识，原聊天头部的 Bot 名称胶囊不再单独展示；群聊「群成员」等会话级入口移入对应行的三点菜单。桌面端窗口拖动区由工作区顶部空白带承担，不放置可点击控件。
- 列表项从左到右为原 Bot 头像、两行文本、操作菜单。名称使用 `rowName`，最近消息使用 `rowPreview` 和次级文字色。行间 2，文本间 2，头像与文字间 8（移动 12）。分组之间使用对应布局的 `groupGap`。
- 正常项为透明列表背景，悬停为中性 `state.hover`，按压为 `state.pressed`，选中为 `state.selected` 加上选中名称/标记与可访问的 current/selected 状态。选中必须与当前会话对应，回到工作区时清除当前高亮。
- 三点菜单在桌面默认为低强调，悬停/焦点/当前项时清晰。移动端提供可发现的菜单，保留长按行为和菜单同等入口。折叠分组采用一致的箭头状态。如果展示数量，以已加载归属数据计算并妥善表达分页状态。
- 保留 Bot 创建、群聊创建、内联重命名、分组移动、拖动、归档确认、异常重试、分页、设置等已有交互及相应业务守卫。视觉精简通过操作位置和强调度体现。
- 摘要仍使用[最近消息预览规则](./features/2026-12-13-U173-bot-list-preview-web.md)，按纯文本显示并在展示层抑制残留的 Markdown 标记，保持已确认内容、欢迎引导和流式过滤语义。摘要变更与现行跨端规则存在差异时需在实现前评审并使用统一处理逻辑。

### Welcome 与 Chat

- 未连接、Bot 列表为空、拥有 Bot 但未选择时，工作区均为同一空态：只在水平、垂直居中的位置展示 QoderBot 形象，不放置任何按钮、标题、说明文字或「继续对话」列表。连接配置经侧栏底部设置，创建 Bot / 新建群聊经侧栏顶部入口，连接与列表加载的状态和异常在侧栏底部状态区与列表区内反馈。
- 形象复用 [U171 的品牌来源](./features/2026-12-12-U171-welcome-brand-icon-web.md) `favicon.svg` 的角色图层，去掉白色圆角底板及任何容器底色、描边和投影，只保留角色本体，设计来源见 [mascot-blink.svg](../assets/brand/mascot-blink.svg)。尺寸取 `size.workspaceMascot`（桌面 96 / 移动 88），为装饰性元素（辅助技术不可感知、不可点击）。角色绿色与眼睛黑白为品牌固定色，不随主题主色变化，浅、深模式下都直接置于工作区流体背景之上。
- 已选择 Bot 后展示其会话、恢复、加载或真实的异常视图；聊天视图保留发送区、打断、异常重试等业务必需的操作，「不放按钮」仅约束上述空态。
- 聊天正文和发送区在桌面共用 800 的最大内容宽度与水平边距 24，在手机使用随屏宽流动的单列内容与水平边距 16。长文本、代码、图片、流式消息和输入法需保持原有行为。
- 主题染色或流体层放在工作区内容之下。消息卡片、代码区和输入框使用可阅读的语义表面，避免在低对比度动态背景上直接铺设密集文本。

### Button、Input、Dialog 与 Feedback

- 每组操作提供主要按钮与次级/弱强调按钮，主按钮使用 `action.primary`，图标和文字一起切换合格前景。图标按钮默认轻量，在悬停和焦点时显示容器反馈。可用发送、打断、操作禁用、等待核对等状态依据真实业务状态呈现。
- 输入框使用 `surface.panel`、`text.primary`、有效控件边框和 2 的焦点轮廓。placeholder 使用次级文字色，输入错误时保留已输入内容，并在控件附近显示错误文案以及对应辅助语义。
- 桌面弹窗最大宽度 440，内容内边距 24，8–12 的操作间隔。移动端遵循原生弹窗、底部面板与安全区，均可滚动以适应字体和键盘。
- 状态反馈保持短、明确、位置稳定。颜色可辅助辨认错误、连接和等待状态，文本或图标表达相应含义。危险操作保留实际确认流程。

### Brand 与 Avatar

- 品牌图标以 [assets/brand/](../assets/brand/) 为唯一权威源（含 `icon.svg`、`icon.png`、`icon.icns`、`mascot-blink.svg`，经 [scripts/sync-assets.mjs](../scripts/sync-assets.mjs) 同步至 Web、桌面与移动端打包目录）。在设计规范中使用同一品牌，Logo 本身保持原色。
- Bot 保留当前 20 种形状与 12 种颜色的 [白名单头像规范](./features/2026-11-29-avatar.md)。复用已有 [Web avatar renderer](../web/src/components/BotAvatar.jsx)、[RN marks](../mobile/src/ui/marks.tsx) 和共享来源的角色图层，保留原本的深浅适配与渐变规则。
- 用户切换应用主题只改变周边界面的主色和表面，Bot 的 shape/color 以及角色身份颜色仍由 Bot 自己的受控数据决定，主题系统不修改云端头像或分组信息。

## 7. Motion System

### 7.1 交互时长与曲线

| Token | 时长 | 运用 |
|---|---:|---|
| `motion.duration.instant` | 0 ms | 静态模式、无需过渡的状态 |
| `press` | 120 ms | 轻量按压反馈，缩放至 0.97 |
| `hover` | 160 ms | 颜色、阴影和工具栏反馈 |
| `popover` | 180 ms | 菜单与弹层 |
| `page` | 210 ms | Bot 或工作区切换，透明度 0.55→1、Y 方向 5→0 |
| `layout` | 240 ms | 侧栏展开/收起、分组展开/收起 |
| `theme` | 280 ms | 表面、文字和主色切换 |
| `fluidColor` | 420 ms | 流体色渐变与新主题同步 |

普通交互曲线 `cubic-bezier(0.20, 0.70, 0.30, 1.00)`，主题使用 `cubic-bezier(0.25, 0.10, 0.25, 1.00)`，背景使用 `cubic-bezier(0.42, 0.00, 0.58, 1.00)`。过渡只作用于相关视觉属性，避免整页无差别的 `transition: all`。菜单使用 4 单位轻微位移与 0.985→1 缩放。用户快速切换时取消旧过渡并响应最新选择，焦点、滚动位置和输入草稿由真实当前界面保持。

### 7.2 主题色流体背景

主界面整体先绘制 `color.surface.workspace`，再绘制两层大尺寸柔和径向渐变。渐变中心使用解析主色 `color.accent.base`，向外围渐变至透明。位置分别从主界面右上和左下进入，使内容中部大部分保持稳定。

| Token | Light | Dark |
|---|---|---|
| `motion.fluid.layerCount` | 2 | 2 |
| Layer A 中心不透明度 | 0.14 | 0.17 |
| Layer B 中心不透明度 | 0.08 | 0.09 |
| A / B 往返单程时长 | 27 s / 34 s | 27 s / 34 s |
| 模糊半径 | 桌面 35 / 移动 24 | 桌面 35 / 移动 24 |
| 移动端运动幅度 | 桌面轨迹的 0.6 | 桌面轨迹的 0.6 |

每层大小为工作区宽度的 90% 与高度的 79%，具体起始锚点采用 `motion.fluid.layerA.anchor` / `layerB.anchor`，径向渐变在距中心的 72% / 74% 处完全透明。每层仅轻微调整 transform 的位移、旋转及缩放，轨迹采用 `motion.fluid.layerA` / `layerB` 精确值，往返重复且无跳帧式重置。两层使用独立周期，产生自然的缓慢流动。主题切换时渐变颜色在 420ms 内平滑过渡，空间轨迹可继续原位运动。

流体层在内容后方、不可点击、辅助技术不可感知。对比度检查覆盖两层叠加最大亮度/暗度的情况。低饱和度背景和轻位移始终以阅读和性能优先。App 非前台、窗口不可见或工作区被完全覆盖时暂停循环，恢复时平滑继续。桌面使用 CSS transform，RN 可使用现有动画系统驱动 transform，移动端必要时使用预渲染柔和渐变或静态染色以维持帧率。

### 7.3 工作区形象眨眼

空态形象的两只眼睛（眼白 + 瞳孔）作为独立图层，各自以眼白椭圆中心为原点做纵向缩放模拟眨眼，身体与头顶卷须保持静止。数值见 `motion.blink`。

| Token | 值 | 说明 |
|---|---:|---|
| `motion.blink.intervalMs` | 2800–6000 | 两次眨眼之间的随机间隔，避免机械感 |
| `closeMs` / `holdMs` / `openMs` | 60 / 40 / 100 | 闭合、保持闭眼、睁开；一次眨眼共 200 ms |
| `closedScaleY` | 0.1 | 闭眼时眼睛纵向比例，保留一条细线 |
| `doubleBlinkChance` / `doubleBlinkGapMs` | 0.2 / 140 | 每次眨眼有 20% 概率紧接第二次 |
| `initialDelayMs` | 1200 | 工作区进入空态后首次眨眼的延迟 |

闭合与睁开使用 `ambient` 曲线，两眼同步。动画只作用于 transform；Web/Electron 可由 CSS 关键帧配合随机延时驱动，RN 使用现有动画系统驱动。空态不可见、窗口或 App 不在前台时暂停；`motion=off` 或系统减少动态效果时保持睁眼静态。参考稿 [mascot-blink.svg](../assets/brand/mascot-blink.svg) 以 5.2 s 固定周期演示一次单眨和一次二连眨。

### 7.4 降低动态效果与性能降级

- 系统减少动态效果偏好优先，其次为产品动效开关。静态模式保留主题染色及一帧柔和渐变，循环、位移、缩放和淡入动画立即停止。
- 高频 SSE、每字输入、滚动、长列表渲染和后台同步不应驱动流体重建。所有动效仅影响表现层，可单独停用。
- 动画不能延迟点击、表单提交、取消、键盘焦点或菜单关闭。新页面显示之前旧界面残留的点击区域必须清理。
- 性能验证使用真实设备。若目标设备存在持续掉帧或输入延迟，允许降低渐变分辨率、减少为一层或显示静态主题背景。

## 8. 四客户端共用与平台映射

未来实现应将纯色彩解析与 Token 数据放在一个平台无关的表现层共享模块，解析器输入仅为版本、profile、系统/用户外观、accent seed 和动效偏好。输出为扁平或类型化的语义 Token 和平台布局配置。它不访问网络、浏览器、React、RN、Node 文件系统或业务数据库。四客户端通过各自表现层适配使用同一解析结果。

| 客户端 | 技术实现位置 | 共享责任与平台差异 |
|---|---|---|
| Windows | React + Electron，复用 Web 产物 | 消费共享 CSS Token。适配 Win 标题栏、DPI、键盘与鼠标 |
| macOS | React + Electron，复用相同 Web 产物 | 消费相同 CSS Token。适配 Traffic Lights、系统深浅模式和系统字体 |
| Android | Expo / RN | 通过共享主题 Context 消费 Token。dp、字体缩放、48dp 命中区、edge-to-edge、TalkBack |
| iOS | Expo / RN，共享移动表现层 | 选用同一主题 Context 与 RN 组件。pt、安全区、Dynamic Type、VoiceOver 及系统动效偏好 |
| 服务器 Web | 同一 React 表现层，HTTP/SSE BFF | 消费与桌面相同的 CSS Token。浏览器偏好与响应式布局适配 |

桌面采用双栏控制台布局（Bot 列表侧栏 + 会话工作区，不设最左侧全局导航栏），窄窗口遵循已有约 700 CSS px 的响应断点并核验最小窗口、标题栏占用和缩放。Android/iOS 使用单列 Bot 列表与聊天导航，维持现有手势、安全区、键盘及系统返回行为。移动以共享语义、色彩、间距和阅读层级体现统一性，选择符合触控习惯的布局。

### 现状证据与迁移位置

| 层级 | 现有位置与差距 | 将来适配位置 |
|---|---|---|
| Web/Electron 色彩 | [tokens.js](../web/src/dsbot-ui/tokens.js) 保存静态 palette，[base.css](../web/src/dsbot-ui/base.css) 实际使用 `--bt-*`。[frame.css](../web/src/dsbot-ui/frame.css) 维护侧栏与窗口布局 | 统一主题解析器的 Web CSS 变量适配，产品样式见 [styles.css](../web/src/styles.css) |
| RN 色彩 | [themes.js](../mobile/src/visual/themes.js) 含静态主题。[tokens.ts](../mobile/src/ui/tokens.ts) 自行派生语义颜色、字型、圆角与投影 | 继续通过现有 `ThemeContext` 和 `useTheme()` 消费共享解析结果，适配原生布局 Token |
| 移动模式 | [App.tsx](../mobile/App.tsx) 读取 `useColorScheme` 并生成 palette | 接入应用本地外观、主色、动效偏好，与系统变化协调 |
| 桌面装配 | [prepare-runtime.mjs](../desktop/scripts/prepare-runtime.mjs) 将 Web 构建产物复制到桌面包。[window.css](../desktop/src/window.css) 提供壳层适配 | 仅保留窗口平台差异，复用同一 React 实现 |
| Avatar / Brand | [Web 头像](../web/src/avatar.js) 与 [移动角色](../mobile/src/visual/characters.js) 来自既有冻结视觉来源 | 应用主题覆盖周边组件颜色，保留来源、许可、形状、角色配色和取色规则 |

迁移期可维护到旧 `--bt-*` 及 RN `Palette` 的兼容映射。语义应一一对应，例如下表。需要保留不同含义的背景与文本应在组件级更新到明确语义。

| 新语义 | Web/Electron | React Native |
|---|---|---|
| `surface.canvas` | `--bt-main` | `p.main` |
| `surface.sidebar` | `--bt-sidebar` | `p.sidebar` |
| `surface.panel` | `--bt-card` | `p.card` |
| `text.primary` / `secondary` | `--bt-ink` / `--bt-ink-2` | `p.ink` / `p.ink2` |
| `border.subtle` / `control` | `--bt-line` / `--bt-line-2` | `p.line` / `p.line2` |
| `state.hover` / `selected` | `--bt-hover` / `--bt-active` | `p.hover` / `p.active` |
| `accent.base` / `action.primary.foreground` | `--bt-accent` / 新增独立前景变量 | `p.accent` / `p.accentInk` |
| `chat.assistant.background` / `user.background` | `--bt-bubble` / `--bt-user` | `p.bubble` / `p.user` |
| `chat.user.foreground` | `--bt-user-ink` | `p.userInk` |
| `status.danger.text` / `success.icon` | `--bt-danger` / `--bt-green` | `p.danger` / `p.green` |

`surface.workspace`、`focus.ring`、`state.selectedText`、`chat.assistant.foreground`、主按钮 hover/pressed 前景和流体 Token 均有独立语义。当前租户身份、Bot选择、草稿、列表分页、Session/SSE、请求在途状态及取消控制应可在换主题前后继续使用，表现层状态更新无需重建业务运行时。

## 9. 兼容性、独立验证和后续实现

### 规划衔接

- [U101](./plans/ui/2026-12-05-U101-theme-mode-web.md)、[U102](./plans/ui/2026-12-05-U102-theme-mode-windows.md)、[U103](./plans/ui/2026-12-05-U103-theme-mode-macos.md)、[U104](./plans/ui/2026-12-05-U104-theme-mode-android.md)、[U105](./plans/ui/2026-12-05-U105-theme-mode-ios.md) 仍为模式偏好候选。本规范新增的动态主色和流体动效需要在后续评审中纳入共享设计能力。
- [U161](./plans/ui/2026-12-05-U161-mint-theme-web.md)、[U162](./plans/ui/2026-12-05-U162-mint-theme-windows.md)、[U164](./plans/ui/2026-12-05-U164-mint-theme-android.md) 已以 Not planned 关闭。[U163](./plans/ui/2026-12-05-U163-mint-theme-macos.md)、[U165](./plans/ui/2026-12-05-U165-mint-theme-ios.md) 的前置已关闭。新设计采用不同的动态色彩规则与慢速背景动效，实施前应按现有规划流程重新评审适用范围及依赖。
- [Web 视觉来源与回归](./web.md#8-视觉来源生成产物与回归v1v2) 保留冻结来源、许可、独立 Source/Target 证据的要求。后续正式实施需建立经评审的产品视觉基线，现有第三方来源记录和旧回归证据继续可追溯。

建议依赖顺序为共享纯 Token 解析与偏好语义、React 表现层与桌面适配、RN 共享表现层与移动适配、四端独立视觉/交互验收。在不同层级选择可单独验证的实施切片，遵循项目候选计划和 Issue 流程。布局方向已收敛为 `console`，Token 的版本与所有实现同步。

### 验收矩阵

| 验收面 | 检查方式 |
|---|---|
| Token 一致性 | 对 `console` 布局 × 每个预设 × 浅/深模式及自定义极端色运行纯逻辑 fixture，四端解析出相同语义色值、尺寸、状态和时长 |
| 颜色可读性 | 正文及按钮文字 ≥4.5:1，大字与必要图形/焦点/控件边界 ≥3:1。验证选中、悬停、按压、错误、动态背景峰值、#000000 与 #FFFFFF 自定义色 |
| 主题状态 | 预设/自定义、系统/浅/深、重启恢复、损坏数据回退、保存失败、减少动态效果。换色期间保持原会话与草稿 |
| 布局 | 检查桌面 1280×800、常用窄窗口、最小窗口、Windows 100%/125%/150% DPI、macOS 原生窗口与 Retina。手机覆盖 Android/iOS 窄屏、大屏、旋转、安全区及系统字体放大 |
| 已有组件 | Bot 列表、创建/群聊、分组、菜单、重命名、移动、归档、设置、空状态、聊天、长消息、附件、IME、取消、分页和异常反馈 |
| Motion | 实际切换、折叠、主题过渡与空态形象眨眼录屏核验，持续输入/流式更新下维持响应。模拟后台/不可见和静态模式，检查背景运动与眨眼暂停及恢复 |
| 无障碍 | 键盘完整操作、焦点可见、辅助技术识别选中/展开和禁用、VoiceOver/TalkBack、系统字号、触控命中区及减少运动 |
| 平台证据 | Windows/macOS 真实桌面窗口、Android/iOS 真机或对应模拟器分别验证。服务器 Web 单独真实浏览器核对。设计参考图、合成测试和另一端证据仅覆盖其本身 |

2026-12-23 文档阶段已按当前计算规则检查覆盖 `console` 布局（两种模式 × 五种预设及六种自定义颜色，共 22 组设计输入），覆盖主题背景、流体叠加峰值、主按钮状态、文本、焦点、语义反馈和消息气泡的颜色派生，所测组合均达到设定阈值。JSON 可解析且文档的相对文件/图片链接已核对。

当前交付范围为专注控制台（`console`）设计方向、共享 Token 定义与跨平台验收标准。机器可读文件已由服务器 Web 的主题解析器消费（运行时副本经 [scripts/sync-assets.mjs](../scripts/sync-assets.mjs) 同步并校验一致），四个独立客户端尚无原生平台实现和验收记录。
