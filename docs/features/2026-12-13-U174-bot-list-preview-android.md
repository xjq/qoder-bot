# 2026-12-13 U174 Bot 列表副标题显示最近消息首句（Android）

- 原规划编号：U174（原 plan 为本地工作副本，从未提交 master，规划由 Issue 正文与设计评论承载；归档时移除本地副本）
- Issue：https://github.com/xjq/qoder-bot/issues/39 （已随 PR 合并自动关闭，原生状态 `Done`）
- PR：https://github.com/xjq/qoder-bot/pull/51 （merge commit `2c55956`，2026-12-13 合入 master；head `8853363`，分支 `ui/u174-bot-list-preview-android`）
- 类型：新增（移动端表现层信息展示）
- 适用范围：Android（Expo/RN 表现层 + App 内业务层数据消费）；iOS 仅共享 HomeScreen 代码随动，独立验收属 U175（#40，核验切片已合入 PR #100，仅待 iOS 模拟器/真机业务验收，见 [U175 切片交付记录](2026-12-16-U175-bot-list-preview-ios-slice.md)）；Web/桌面属 U173（#38）；共享核心与契约零改动，消费 C020（#37/PR #43）列表级 `previews` 映射，见 [C020 归档记录](2026-12-12-C020-bot-last-message-preview-core.md)

## 设计定案

Issue #39 曾有两份互斥设计评论，人工裁定「按设计2走」（2026-12-12T17:05:26Z）：依赖 home/chat 互斥路由（`mobile/App.tsx` 条件渲染，进入聊天页 HomeScreen 卸载、返回重挂载即 `load()` 重读 `listBots`）自然刷新当前聊天 Bot 预览，不新增跨屏状态管道。previews 消费形态按 C020 定稿对齐：列表级 `BotPage.previews` 映射，不改 `Bot` 对象类型（设计评论原「Bot 内可选字段」假定作废，对齐过程见 Issue 2026-12-11 预检与 2026-12-13 门禁核对回报）。

## 实际交付范围

- `mobile/src/screens/HomeScreen.tsx`：
  - 新增 `previews` 状态；`load()` 保存 `data.previews`（分页 append 时合并映射，非 append 整体替换）。
  - renderItem 名字下方新增单行副标题 `Text numberOfLines={1}`（`type.caption` / `p.ink3`），显示优先级：pending「结果待确认」→ `previews[item.id]` → 兜底「云端对话」（与 Web 一致）。
  - 当前聊天 Bot 预览更新由既有互斥路由 remount 重读机制满足（`message.complete` 已写缓存），未新增跨屏状态管道。
- `mobile/src/test/home-screen.test.tsx`：新增 6 用例（渲染真实 HomeScreen + fake `owner.listBots`）：预览首句单行渲染、映射缺失兜底、空串兜底、pending 优先、remount 重读更新预览、分页 append 合并 previews。

## 行为与边界

- 首句语义完全由共享核心 C020 决定（句末标点 `。！？!?…` 切断、不含 ASCII `.`、≤100 码点、不加省略号）；UI 侧不做截断，尾部省略为 RN `numberOfLines` 渲染。
- 零契约改动；不改共享核心、server、Web、桌面端、`Bot` 类型与死代码 `BotList.tsx`、`App.tsx`。
- 不为列表新增云端消息拉取；无缓存回退兜底文案。
- 不做流式逐字刷新（消息完成后返回时更新）、未读数、时间戳、多行预览。

## 实现定位

- [HomeScreen.tsx](../../mobile/src/screens/HomeScreen.tsx)（previews 状态、load 合并、renderItem 副标题）
- [home-screen.test.tsx](../../mobile/src/test/home-screen.test.tsx)（6 个新增用例）

## 测试与验收

- CI gate：run 49051659331 全绿（`Mobile tests & typecheck`：15 suites / 298 tests，含 6 新增；`npm --prefix mobile run typecheck` 通过）。
- 真机验收：2026-12-13，test 阶段（qoder-bot测试），无影云手机 Android 12 / SDK 31 / arm64-v8a，PR 分支本机 `assembleRelease` APK 覆盖安装（签名与已装包一致，保留数据）；设备既有真实云 PAT 登录态，写操作仅限 QA 前缀 Bot。验收项 A01–A14 全部通过：冷启动无崩溃、已聊 Bot 首句副标题（SQLite 缓存经 `botPreviews` 计算对照一致）、未聊兜底、发送完成返回列表预览更新、长文本单行省略、与「⋯」按钮不重叠、窄屏 360x720 自适应、分组/管理菜单/下拉刷新回归、暗色可读；pending 优先与空串兜底以 CI 合成用例覆盖（真机未构造）。
- 报告：Issue #39 评论（2026-12-13T03:19:59Z）；证据与截图本地留存 `/home/xjq/qa-outputs/qoder-bot/pr51-20261213-094500/`（不入库），验收 APK 与云手机实例保留供人工核验。
- 测试期间一次并发会话换包污染已甄别为环境问题（非缺陷），复装 PR 包后重测通过，详见报告披露。

## 未验证面与残留风险

- iOS 独立验收不在本项（U175/#40，核验切片已合入 PR #100，仅待 iOS 模拟器/真机业务验收）；Web/桌面展示由 U173 承接。
- pending 优先、空串兜底真机未构造（合成覆盖）；云手机为 Android 12（CPU 渲染），与 Android 16 真机 ROM 差异属残留风险，不以云手机结果外推全真机矩阵。
- 流式逐字刷新、未读数、时间戳等不做范围未验（设计明确不做）。

## 完成判定

原 plan 完成判定（验证 1、3 通过且验证 2 在真实 Android 环境通过）**满足**，整片完结归档；无代码剩余范围。