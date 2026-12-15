# 2026-12-15 C163 macOS 群聊生命周期与 IME 回归核验切片（Issue #63）

- 来源：Issue https://github.com/xjq/qoder-bot/issues/63 （C163 macOS 桌面端群聊交互与真实窗口验收；已随 PR 合并由 `Closes #63` 自动关闭）；plan [docs/plans/core/2026-12-13-C163-group-chat-macos.md](../plans/core/2026-12-13-C163-group-chat-macos.md)（保留跟踪剩余真机验收），分支 `core/c163-macos-group-chat`
- PR：https://github.com/xjq/qoder-bot/pull/82 （merge commit `58fb56d6ca5ad60108b0f88913b777cf684ef00d`，2026-12-15T14:44:30Z 合入 master，PR head `15d4c48`，合入人 xjq 本人）
- 类型：**切片合入**（macOS 适配面代码级核验 + 生命周期/IME 回归测试补齐；macOS 真机端到端验收未执行，不满足原 plan 完成判定）
- 适用范围：仅 `desktop/test/macos-group-lifecycle.test.mjs`（新增）与 `web/src/test/group-chat-ui.test.jsx`（追加）两个测试文件，合计 +144 行；**零生产代码改动**，契约、IPC 白名单、共享核心、移动端、服务器版、package.json/lockfile 均零改动
- 人工裁定：仓库所有者于 2026-12-15 22:22 (+0800) 在 Issue #63 评论「先不用真机验证，你先写吧」——macOS 真机端到端验收暂缓，先行交付代码级核验切片；测试阶段报告 PASS 后由所有者本人合入

## 代码级核验结论（master 基线 `54fb564`）

按 Issue #63 设计评论（2026-12-13 基线 + 2026-12-15 复核）逐项核对 macOS 适配面，共享层均已就位，**未发现需要修复的生产缺陷**：

- 群聊 IPC 四方法白名单与 speaker 帧严格校验、`PRIVATE_KEYS` 剥离、1MiB 帧限：`desktop/src/ipc.mjs:8-9,149-159`（C162 已合入）。
- preload 群聊桥接与防漂移测试、darwin `data-mac` 标记：`desktop/src/preload.cjs:5,36`；`desktop/test/preload.test.mjs:34-53`。
- mac 原生菜单 roles 与 darwin 接线：`desktop/src/menu.mjs`、`desktop/src/main.mjs:81`。
- `@成员` 弹窗 IME 守卫（composing ref / isComposing / keyCode 229 / 组合期间抑制弹窗）：`web/src/components/Composer.jsx:10,29,52,58,90`。
- 窗口销毁/PAT 切换群聊流清理：`desktop/src/ipc.mjs` disposeOwner/updateRevision。
- `frame.css` mac 让位分支为冻结生成物，未手改（sha256 哈希锁定测试继续生效）。

## 实际交付范围（补齐两处覆盖缺口）

1. **窗口级 `closed` 事件零行为覆盖**（macOS「关最后窗口不退出 → Dock activate 重建」关键路径）——新增 `desktop/test/macos-group-lifecycle.test.mjs` 3 条，直接 import 真实 `desktop/src/ipc.mjs` 行为驱动：
   - `closed` 中止在途群聊请求（`ok:false` + `CONFIG_CHANGED`）、终止群聊 speaker 流、不向已关闭渲染器推送任何帧；迟到 speaker 帧被拒绝；已处置流的 ACK 被拒绝。
   - 重建窗口（模拟 Dock activate）不能 ACK/unsubscribe 旧流，旧订阅迟到帧不达新窗口；新窗口群聊订阅正常投递权威 speaker。
   - 锁定 `main.mjs` darwin 生命周期接线（window-all-closed darwin 守卫、activate 重建条件、closed 置空、second-instance 恢复聚焦、before-quit 先清资源再退出），沿用 `menu.test.mjs` 既有源码断言风格。
2. **@ 弹窗打开时 IME 组合确认 Enter 边界**——`web/src/test/group-chat-ui.test.jsx` 追加 1 条：弹窗打开时 compositionstart 即收起；keyCode 229 / isComposing 的 Enter 既不选中成员也不发送；compositionend 后弹窗恢复；正常 Enter 才插入 `@显示名 `。

## 行为与边界

- 零生产代码改动、零 UI 可视行为变化；本片不新增任何 macOS 专属业务逻辑，群聊能力仍由 C022/C023 共享核心 + C161 Web 表现层 + C162 桌面受限 IPC 提供。
- 新增桌面测试第 3 条为源码正则锁定（防接线漂移），**非 darwin 行为级验证**；真机行为仍属未验证面。
- macOS 签名/公证归 D302，不在本片；真实云 Multiagent 联调不在本片完成判定内。

## 实现定位

- 新增回归：`desktop/test/macos-group-lifecycle.test.mjs`、`web/src/test/group-chat-ui.test.jsx`（IME 边界用例）。
- 被核验生产定位（零改动）：`desktop/src/ipc.mjs`、`desktop/src/preload.cjs`、`desktop/src/main.mjs`、`desktop/src/menu.mjs`、`web/src/components/Composer.jsx`。

## 测试与验收

- 编码自测（Linux x64，2026-12-15，实施记录见 PR #82 评论 2026-12-15T14:36:26Z）：`npm --prefix desktop test` **252/252 通过**（含新增 3 条，原 249 条零回归）；`npm --prefix web test -- --run` **577/577 通过**（含新增 1 条）；`npm --prefix web run build` 与 `npm --prefix desktop run build` 通过。
- CI：run [49564935797](https://github.com/xjq/qoder-bot/actions/runs/49564935797) headSha 与 PR head `15d4c48` 一致，`CI gate`、Desktop tests & build、Web tests & build、Mobile tests & typecheck 全部 pass（Server tests 零改动跳过，符合预期）。
- 独立测试阶段报告（2026-12-15 22:38–22:45 +0800，同时发布于 PR #82 与 Issue #63）：**通过（PASS）**，验收项 A1–A6 全部 PASS（范围核对、行号证据逐项核对、新增断言实质审查、新增测试独立复跑 desktop 3/3 + web 1/1、frame.css 冻结核对）；证据本地留存于 `qa-outputs/qoder-bot/20261215-223806/evidence/`（不入库），人工核验 worktree `qa-worktrees/pr82` 保留。
- 零 UI 生产改动，按测试口径无需截图；新增 web 测试为 jsdom 组件级断言，非真实浏览器渲染证据。
- 人工合入：所有者本人在测试报告 PASS 后合入 PR #82（2026-12-15T14:44:30Z），即本片验收批准。

## 未验证面与剩余范围

- **macOS 真机端到端验收未执行**（原 plan 完成判定的必要条件，人工裁定暂缓）：真实 Electron 窗口群聊全流程、中文/日文 IME 真机核验、Cmd+A/C/V/Z 快捷键、关最后窗口不退出与 Dock activate 真机恢复（不串旧 PAT）、`data-mac` 侧栏让位布局、多成员流式滚动锚定、未签名 universal zip 安装与 Gatekeeper——均待 macOS 环境就绪后按 Issue #63 设计评论第 6 节清单执行。Windows/Web/Linux 构建与 CI 证据不替代 macOS 真机验收；环境前置对应 D301/D303，签名公证归 D302。
- 真实云 Multiagent 群聊联调未验（Windows 真实云群聊接力已随 C162 取证，不外推至 macOS）。
- 剩余范围未拆独立 plan，由原 plan [C163](../plans/core/2026-12-13-C163-group-chat-macos.md) 保留跟踪（头部状态已更新为部分合入）；Issue #63 已随合并关闭，剩余真机验收完成后按切片补齐口径回填本记录，不宣称 macOS 群聊已完成真实窗口验收。归档不等于产品发布。