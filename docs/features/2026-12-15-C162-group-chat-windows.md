# C162 Windows 桌面端群聊交互与真实窗口验收（已交付）

日期：2026-12-15（合入与归档）
编号：C162（原 plan：docs/plans/core/2026-12-13-C162-group-chat-windows.md，已随本记录删除）
类别：core
目标端：Windows 桌面端（Electron 受限 IPC + 受信任业务层，复用 C161 Web 表现层）
Issue：[#62](https://github.com/xjq/qoder-bot/issues/62)（Done）
PR：[#79](https://github.com/xjq/qoder-bot/pull/79)，merge commit `9fea494`（2026-12-15T14:20:46Z）
状态：整片完结（满足原 plan 完成判定：接线联调 + desktop 测试构建全绿 + Windows 真实窗口端到端验收；macOS/移动端与 NSIS 安装包路径不作为本片完成条件）

## 实际交付范围

调查确认上游切片已交付绝大部分桌面接线（C022/C023：`ipc.mjs` 群聊白名单与 speaker 帧校验；C161：`desktop-transport.js` 群聊路径映射与 mentions 解析；打包白名单已含 `group-prompt`/`group-speakers`），**唯一生产代码缺口为 `preload.cjs` 具名方法表缺群聊四方法**，导致 `globalThis.qoderbot.createGroupBot` 为 undefined、桌面群聊桥接整体不可用。本片补齐该缺口并加防漂移与全链路回归：

- **preload 桥接补齐（纯加法）**：`desktop/src/preload.cjs` methods 表新增 `createGroupBot`/`getGroupMembers`/`updateGroupMembers`/`checkGroupMembers`，沿用既有冻结桥接；主进程逐字段校验、`PRIVATE_KEYS` 私有键剥离、`FRAME_LIMIT=1MiB`、PAT 切换与窗口销毁的订阅/abort 清理全部不变，无新通道、无新能力。
- **防漂移测试**：`desktop/test/preload.test.mjs` 期望方法表同步，并新增断言——preload 具名方法集合与真实 `installBusinessIpc` 注册通道集合严格一一对应，杜绝白名单/桥接再次不同步。
- **全链路回归**：`desktop/test/ipc-group.test.mjs` 新增 vm 加载真实 preload（JSON 克隆模拟 contextBridge 序列化边界）→ 真实 IPC handler → runtime stub 的全链路用例，覆盖群聊四方法精确入参/返回、非法入参（空 members、多余 system 键）零到达 runtime、权威 speaker 帧经 subscribe→onStream→acknowledge 送达、非法 speaker 帧 end 拒绝（INVALID_INPUT）。
- **不做（如实边界）**：共享核心群聊逻辑（C022/C023 已交付）、Web UI（C161 已交付）、macOS/Android/iOS 验收（C163/C164/C165）、签名与自动更新、唯一契约改动（零改动，消费契约 v17）。`subscribeDesktop` 单 sessionId 订阅形态与 C023「仅主 Session 单路 SSE」定稿一致，无需改动。

## 实现定位

- 修改：`desktop/src/preload.cjs`（methods 表 +4 具名方法）。
- 测试：`desktop/test/preload.test.mjs`（期望表同步 + 防漂移用例）、`desktop/test/ipc-group.test.mjs`（全链路用例，新增 2 例）。
- 上游接线（非本片改动，核对依据）：`desktop/src/ipc.mjs` 群聊白名单与 normalizedFrame speaker 校验（C022/C023）、`web/src/desktop-transport.js` 群聊路由与 mentions 解析（C161）、`desktop/scripts/prepare-runtime.mjs` 打包白名单含 `group-prompt.mjs`/`group-speakers.mjs`。

## 测试与验收记录

- 修复前/后对照：还原 master 版 preload 跑新全链路用例 → `TypeError: api.createGroupBot is not a function`（4 fail）；恢复修复 → 11/11 pass。
- 开发自测（Linux x64，Node v24.22.3，2026-12-15）：`npm --prefix desktop test` **249/249 通过**（含新增 2 例）；`npm --prefix desktop run build` 通过（web 产物 + 包内业务模块含群聊模块，Electron 45.5.0 linux/x64）；`npm --prefix web test -- --run` **576/576 通过**（消费方无回归）。
- CI gate 绿（head `097c4cc`，run 49480262850），测试阶段未重复跑四端常规单测。
- **Windows 真实 Electron 窗口端到端验收（test 阶段，2026-12-15）：PASS**。环境：无影云电脑 ecd-duil7bdalas716rx9（cn-beijing，Windows Server 2022 Datacenter 4c8g）；Electron 45.5.0 win32/x64，Node v24.23.0，dev 模式直启（设计允许），隔离 userData，真实云测试 PAT（用户授权）；被测树 PR head `097c4cc`（预合并 `6ab600f`）。逐条结果：preload 四方法桥接、修复前后对照、防漂移用例、打包运行时群聊模块、创建群聊（真实云 QA-C162-桌面群）、侧栏「群聊」徽记、群成员名录 2/10、`@成员` 补全与 mentions 发送、多成员回复与权威 speaker 归属（首次真实云群聊多成员接力取证）、成员增删（3/10↔2/10）、打断当前轮、退出重启缓存恢复、控制台/主进程零异常、非法入参/非法 speaker 帧拒绝——均 PASS；「成员互相 @ 展示」PARTIAL（本轮成员回复未含互 @ 文本，渲染路径与用户 mention 同源，残留低风险）。
- 测试报告：PR #79 与 Issue #62 测试评论（2026-12-15T07:09Z，结论 PASS，人工批准后合入）；截图 21 张本地留存 `/home/xjq/qa-outputs/qoder-bot/pr79-20261215-143937/evidence/shots/`（不入库）；RunCommand InvokeId 全表见同目录 `evidence/execution-record.md`。
- 人工核验环境保留：云电脑 `C:\qa\pr79-20261215`（源码+依赖+build+userdata）保留待复验；测试群 QA-C162-桌面群留存于测试账号；.pat 明文已清理。

## 未验证面与剩余范围

- 剩余范围：无阻塞项，原 plan 完成判定已满足。
- NSIS 安装/卸载与自动更新链路：本片零改动，未测；dev 模式启动未覆盖安装包路径（设计允许二选一）。
- Windows 10/11 消费者版体验（SmartScreen 等）未覆盖（本次为 Server 2022）。
- 成员互 @ 文本上屏未直接观察到（PARTIAL，低风险残留）。
- 真实云 429/配额、半成功组合故障：上游 C022/C023 边界，未测。
- macOS 核验切片已合入（#63/PR #82，真机验收未执行，见 [C163 切片交付记录](2026-12-15-C163-group-chat-macos-slice.md)）；Android 已由 C164 交付并真机验收（见 [C164 归档](2026-12-14-C164-group-chat-android.md)）；iOS 归 C165（#65）。归档不等于产品发布。