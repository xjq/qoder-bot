# 2026-12-16 U175 Bot 列表副标题显示最近消息首句（iOS，核验切片交付记录）

- 原规划编号：U175（原 plan 由 Issue #40 正文承载，未落盘；归档时按切片合入口径落盘为 `docs/plans/ui/2026-12-08-U175-bot-list-last-message-preview-ios.md` **保留**，仅待 iOS 模拟器/真机业务验收，验收完成后移除）
- Issue：https://github.com/xjq/qoder-bot/issues/40 （已随 PR 合并自动关闭，原生状态 `Done`）
- PR：https://github.com/xjq/qoder-bot/pull/100 （merge commit `7f91385`，2026-12-16 合入 master；head `025090b`，base `8e391cf`，分支 `ui/u175-ios-bot-list-preview`）
- 类型：核验切片（**零生产代码改动**）；**切片合入**——设计 §5.1 渲染路径核对与合成回归全部完成，iOS 模拟器/真机交互式业务验收未执行
- 适用范围：iOS（共享 RN 表现层随动核验）；Web/Windows/macOS/Android、共享核心、契约（v19，previews 语义自 v13 起不变）、server、桌面壳零改动
- 数据依赖：[C020 最近消息预览共享核心](2026-12-12-C020-bot-last-message-preview-core.md)（列表级 `previews` 映射）；表现层随 [U174 Android 归档记录](2026-12-13-U174-bot-list-preview-android.md) 定案的 inline 渲染自动随动；iOS 模拟器环境由 [D501 构建流水线](2026-12-16-D501-ios-simulator-build.md) 提供

## 实际交付范围

- 逐项核对设计 §5.1 iOS 渲染路径，**未发现 iOS 特有偏差，零生产代码改动**：共享 `mobile/src/screens/HomeScreen.tsx` 副标题渲染已随 U174 存在——`:37` previews state、`:77` 分页 append 合并、`:382` 名字行 `flexShrink:1`、`:383-387` 群聊徽记、`:389-390` blocked「结果待确认」优先否则 `previews[item.id] || '云端对话'` + `numberOfLines={1}` 单行省略、`:393-395` 「⋯」管理按钮；全文件无 `Platform.OS`/`Platform.select`/iOS 分叉。
- 为设计 §5.1 明列但此前全仓无合成覆盖的「群聊 Bot 行（`kind:'group'`）副标题按同一规则」补齐 2 条合成回归用例（`mobile/src/test/home-screen.test.tsx:163-192`，+31 行，本 PR 唯一改动）：有预览键 → 单行副标题 + 群聊徽记/管理按钮共存；无预览键 → 回退「云端对话」+ 徽记/管理按钮不受影响。参照 C163 核验切片先例（零生产改动 + 补回归）。

## 行为与边界

- iOS 与 Android 共享同一 HomeScreen 渲染路径，副标题语义（最近消息首句、≤100 码点由契约保证、单行尾部省略、blocked 提示优先、无键回退「云端对话」）跨端一致；显示层省略归 UI（RN `numberOfLines={1}`），与 U174 Android 验收 A06 口径一致。
- 共享代码随动存在不等于 iOS 已验收（AGENTS.md 验收规则）；本切片仅完成代码级核对与合成回归，iOS 目标端业务验收仍为剩余范围。

## 测试与验收

- 2026-12-16，QA（qoder-bot测试），两份报告均发布至 PR #100 与 Issue #40：
  - **Linux 可验证范围报告（2026-12-16T02:13:18Z，最终口径）**：A1–A8 全 PASS——diff 边界（仅测试文件 +31 行）、CI gate 绿（run 49694743441）、渲染路径行号核对、无 iOS 分叉（grep 0 命中）、新增 2 条用例 verbose 单跑、`npm --prefix mobile test -- --runInBand` 29 套件 / 532 用例两次独立全量全绿、`npm --prefix mobile run typecheck` exit 0。独立 worktree `/tmp/qa-pr100`（head `025090b`）。
  - **iOS arm64 构建取证报告（2026-12-16T02:05:40Z）**：A1–A10 PASS（A11 业务验收 UNVERIFIED）——PR head 首次 `macos-latest`（arm64）`workflow_dispatch` 真实构建 run 49693110311 success，QA 本地下载 artifact 独立复核：universal fat（x86_64+arm64）、Bundle ID `com.qoderbot.mobile`、仅 iPhone、Hermes bundle、无 Node/BFF 载荷；**主二进制 SHA-256 与 D501 master 基线（run 49604483331）逐字节一致**，二进制级证实零生产改动；冷启动烟测复跑 run 49694683225 SMOKE PASS。
- 披露项 D1（非本 PR 缺陷）：arm64 首跑烟测 FAIL 为 D501 workflow 检查脚本 `pipefail` + `grep -q` SIGPIPE 时序假阴性（launchctl 已返回存活 PID），同 ref 复跑 SMOKE PASS 证实；脚本加固与「全绿」口径归 D501 plan 裁定跟踪。
- 非确定性观察：worktree 冷缓存隔离跑单文件偶发首用例 5000ms 超时，多路径交叉复跑定性为 RN Jest 冷启动环境性 flake，非本改动回归。
- 证据本地留存（不入库）：`/home/xjq/.qoderwake-cn/data/public-projects/proj_c1d6c2a9/qa-outputs/qoder-bot/20261216-101040-pr100/`（reports/、evidence/、publish-log/）；人工核验 worktree `/tmp/qa-pr100` 保留。

## 未验证面与剩余范围

- **iOS 模拟器/真机交互式业务验收（设计 §5.2 全集）**：已聊 Bot 显示首句、发送后更新、未聊回退「云端对话」、长文本单行省略与管理按钮不重叠、群聊行表现、窄屏自适应、暗色可读——Linux 环境无 macOS/Xcode 交互环境未执行；不以合成用例或 Android U174 A01–A14 替代。建议后续在人工 Mac 模拟器（D501 artifact 经 `xcrun simctl install` 直接安装）+ pat-test 授权下执行；U175 plan 保留跟踪，验收完成后补记并移除 plan。
- **真实云 PAT 联调（iOS 端 previews 实效）**：须另行授权（沿用 pat-test 先例），本次未获授权未执行。
- 真机签名/分发归 D502、完整端到端聊天链路归 D503，不在本项范围。
- D501 烟测脚本假阴性加固与 arm64「全绿」口径裁定归 D501 plan（本次 arm64 首次 dispatch 构建/取证/烟测复跑全绿的事实已记入该 plan 观察注）。