# 2026-12-15 C165 iOS 群聊平台适配切片（Issue #65）

- 来源：Issue https://github.com/xjq/qoder-bot/issues/65 （C165 iOS 移动端群聊适配与真机/模拟器验收；已随 PR 合并由 `Closes #65` 自动关闭）；plan [docs/plans/core/2026-12-13-C165-group-chat-ios.md](../plans/core/2026-12-13-C165-group-chat-ios.md)（保留跟踪剩余验收），分支 `core/c165-ios-group-chat`
- PR：https://github.com/xjq/qoder-bot/pull/81 （merge commit `e364ccc0e348393f500eecc27943ca669d38a34f`，2026-12-15T14:21:09Z 合入 master，实现 commit `d21920b`，合入人 xjq 本人）
- 类型：**切片合入**（iOS 平台适配编码 + Jest/typecheck 降级口径；iOS 模拟器/真机端到端验收未执行，不满足原 plan 完成判定）
- 适用范围：`mobile/` 共享 RN 表现层三处 iOS 差异修复与新增回归测试；共享核心、App 内业务层、`docs/api-contract.md`、桌面 IPC、Android 行为零改动（`Platform.OS` 守卫）
- 人工裁定：`needs-confirmation` 门禁由仓库所有者于 2026-12-14T14:58:01Z 手动移除，接受设计 §5.1 降级口径（适配编码 + Jest/typecheck，iOS 端到端如实标注未验证）；PR 由所有者本人直接合入

## 实际交付范围

按设计评论（2026-12-13T10:33:41Z）§2 核对后，C164 已满足 SafeArea insets（聊天页/创建页/成员页）、聊天页 KAV padding + `@` 浮层容器内渲染、IME 增量 diff `@` 检测（组合态不重写受控 value）、FlatList 无 `removeClippedSubviews`；本片仅修三处 iOS 实际缺口（+9/-5）：

- `mobile/src/screens/CreateGroupScreen.tsx`：iOS-only `KeyboardAvoidingView behavior="padding"` 包裹 ScrollView——iOS 键盘弹起时「创建群聊」按钮与候选成员行可滚动到键盘上方；Android `behavior` 保持 `undefined`（C164 零退化）。
- `mobile/src/components/MessageList.tsx`：FlatList `keyboardShouldPersistTaps="handled"`（设计 §2.4）——键盘弹起时「加载更早消息」等可点按元素首次点按即生效，与 Composer 浮层 ScrollView 现行范式一致。
- `mobile/src/screens/ChatScreen.tsx`：打开群成员管理浮层时 `Keyboard.dismiss()`，避免 iOS 键盘残留压缩 absoluteFill 成员页。
- `mobile/src/test/group-chat-ios.test.tsx`（新增）：7 条回归用例——iOS/Android 创建页 KAV、`@` 浮层随 KAV 抬升与点选插入、中文 IME 组合态不重写受控 value、全角＠负例、触发位替换关闭浮层、列表 tap 持久化、成员浮层收键盘。

## 行为与边界

- 群聊 UI 零分叉：iOS 复用 C164 交付的同一套 RN 群聊屏幕/组件与 C022/C023 共享业务层，无 iOS 专属屏幕或组件树。
- 已知外观边界（有意不动）：键盘弹起时 composer 底部保留 34px 安全区视觉间隙（不遮挡，避免 Android 退化风险）。
- MessageList tap 语义 `'never'→'handled'` 为设计 §2.4 明确要求，双端生效；Android 真机复验未执行（见下）。
- 取证细节：RN 0.88 iOS KAV 订阅 `keyboardWillShow/WillHide`（Android 为 `keyboardDidShow/DidHide`），已按 `node_modules` 源码核对并在测试 mock 中区分。

## 实现定位

- `mobile/src/screens/CreateGroupScreen.tsx`、`mobile/src/components/MessageList.tsx`、`mobile/src/screens/ChatScreen.tsx`；回归 `mobile/src/test/group-chat-ios.test.tsx`。

## 测试与验收

- 编码自测（2026-12-15，Linux x64，实施记录见 Issue #65 评论 2026-12-15T06:55:20Z）：`npm --prefix mobile test -- --runInBand` 27 suites / **505 tests 全绿**（含新增 7 用例；C164 既有 chat-keyboard / chat-scroll-anchor / group-chat-* 与单聊用例零退化、零削弱）；`npm --prefix mobile run typecheck` 通过。
- CI：merge commit `e364ccc` 上 `CI gate`、Server tests、Web tests & build、Desktop tests & build、Mobile tests & typecheck 全部 success（GitHub checks 现读核对）。
- **无独立测试阶段报告**：PR #81 与 Issue #65 均无 test 阶段测试报告评论、无 Review 记录，由仓库所有者本人直接合入；本记录的验收结论仅覆盖自动化回归与 CI，不构成 iOS 原生验收证据。

## 未验证面与剩余范围

- **iOS 模拟器/真机端到端验收未执行**（原 plan 完成判定的必要条件）：执行环境为 Linux，无获批 macOS + Xcode。设计 §6 的 iOS 原生逐项验收——创建群聊 → 列表区分与切换 → 软键盘/中文 IME `@` 补全与发送 → 多成员互相 `@` 回复渲染 → 成员增删 → 打断当前轮 → 杀进程重启恢复、刘海/灵动岛机型 SafeArea 目视核对——全部未验；Jest/Android 证据不替代 iOS 原生验收。环境前置 D501 iOS 模拟器构建流水线已合入（#83/PR #99，见[切片交付记录](./2026-12-16-D501-ios-simulator-build.md)，仅待 arm64 全绿复核），可产出模拟器包供后续验收；真机路线另需 [D502 签名分发](../plans/deployment/2026-12-05-D502-ios-distribution.md)。
- **Android 真机 tap 语义复验未执行**：MessageList `keyboardShouldPersistTaps` 变更对 Android 真机键盘交互的影响待复验（C164 既有 Android 12 真机结论不外推到本改动后状态）。
- 真实云 Multiagent 群聊联调未验（沿 C022/C023/C164 既有未验证面，不在本片完成条件内）。
- 剩余范围未拆独立 plan，由原 plan [C165](../plans/core/2026-12-13-C165-group-chat-ios.md) 保留跟踪（头部状态已更新为部分合入）；Issue #65 已随合并关闭，剩余验收完成后按切片补齐口径回填本记录，不宣称 iOS 群聊已完成原生验收。