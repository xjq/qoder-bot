# C164 Android 移动端群聊创建、多成员对话与成员管理（已交付）

日期：2026-12-14（合入）；归档：2026-12-15
编号：C164（原 plan：docs/plans/core/2026-12-13-C164-group-chat-android.md，已随本记录删除）
类别：core
目标端：Android 移动端（Expo React Native + App 内共享业务层直连 QCA；移动表现层共享，iOS 专项验收归 C165）
Issue：[#64](https://github.com/xjq/qoder-bot/issues/64)（Done）
PR：[#75](https://github.com/xjq/qoder-bot/pull/75)，merge commit `e237264`（2026-12-14T14:36:32Z）；含真机缺陷修复链 F1–F4，最终修复提交 `e834660`（群聊初始历史落定后一次性终态滚底）
状态：整片完结（满足原 plan 完成判定：mobile 全量测试与类型检查 + Android 真机端到端验收；iOS/上架/真实云实测不作为本片完成条件）

## 实际交付范围

业务层薄封装与缓存投影已随 C022/C023 合入，本片零重复实现；`server/`、`web/`、`desktop/`、`docs/api-contract.md` 零改动；零新增依赖/权限，app.json 零改动。

- **列表与创建**：`HomeScreen.tsx` 独立「＋ 新建群聊」入口（「创建 Bot」行为不变）、群聊行徽记「群聊 · N 成员」、创建成功刷新列表并进入群聊页；`CreateGroupScreen.tsx`（新）群名（trim 后 1–100 码点、拒控制字符）+ 头像 + 勾选已加载未归档普通 Bot（1–10，上限消费 C022 定案），复用 CreateBotScreen 受控锁/ack/未知结果范式，未知结果不残留本地伪群、不自动重发，分页未完成提供「加载更多候选」。
- **多成员时间线**：`MessageList.tsx` assistant 消息 speaker 非空时渲染成员头栏（小尺寸头像 + 纯文本昵称 + 归档灰色徽记），speaker 为 null 排版零退化；防御性过滤 speaker.botId === 群聊自身 ID（Coordinator 禁言红线，核心已拦截、UI 不放宽）；无逐成员占位气泡（C023 定案：成员完整消息经主 SSE 到达）。
- **初始锚定与键盘行为（F1–F4 修复链）**：软键盘弹起最近消息与实时回复可见、收键盘归零（F1/F2）；群聊重进初始锚定自锁修复（F3）；初始历史落定后一次性 400ms 延迟终态 scrollToEnd（`hasVisible` 布尔依赖、`atBottomRef` 守护保留上滑读历史不强拉语义，F4，`e834660`）。
- **`@成员` 输入辅助**：`Composer.tsx` 增量 diff 检测新插入 ASCII `@` 开浮层（组合态不重写受控值，IME 安全）；点选插入 `@显示名 `（尾随空格）并记录 botId；发送附去重 mentions，删除 @ 文本后对应 mention 不再发送；归档成员不可选；另提供「@」触控按钮；浮层渲染在 Composer 列内、keyboardShouldPersistTaps="handled"，不猜键盘高度。
- **成员管理**：`GroupMembersScreen.tsx`（新）查看/增删，声明式全量目标集合提交；BOT_UPDATE_CONFLICT 明确报错不自动重试；UPDATE_OUTCOME_UNKNOWN 进 checkGroupMembers 只读核对不重发；Session 快照提示常显；变更含归档成员提示先移除。
- **对话页与兜底**：`ChatScreen.tsx` 群聊头部「成员」入口（浮层屏幕，聊天状态保持挂载）、运行态「成员回复中…」文案、@ 名录（Bot.members 投影 + 按需 getGroupMembers）、mentions 发送接线；`useChatSession.ts` reducer 对 GROUP_NO_MEMBER_REPLY 特判为轮级提示（connection 保持 ready、不落消息缓存），send 支持可选 mentions（无 mentions 保持两参契约）；`errors.ts` 脱敏文案映射；`types.ts` UI Message 增可空 speaker。

## 实现定位

- 新增：`mobile/src/screens/CreateGroupScreen.tsx`、`mobile/src/screens/GroupMembersScreen.tsx`。
- 修改：`mobile/src/screens/HomeScreen.tsx`、`ChatScreen.tsx`、`mobile/src/components/MessageList.tsx`（含 `e834660` 终态滚底修复）、`Composer.tsx`、`mobile/src/chat/useChatSession.ts`、`mobile/src/business/errors.ts`、`mobile/src/types.ts`。
- 共享核心依赖：C022（契约 v16）/C023（契约 v17）已合入业务层投影与流帧口径。

## 测试与验收记录

- 自动化：`npm --prefix mobile test -- --runInBand` 477/477（PR 初版，既有 450 项零退化 + 新增 27 项）；修复链后最终 CI（head `e834660`，run 49178313732，2026-12-14）：CI gate / Mobile tests & typecheck 全绿（497/497 + typecheck）。
- **Android 真机验收（r1–r5 链，2026-12-14）**：无影云手机 `acp-9tbprwrbfxy73qzdz`（Android 12 / SDK 31 / arm64-v8a，授权 QA 实例）；本机增量 `./gradlew assembleRelease` 构建 head `e834660` APK（SHA-256 `1806d046…c6d89c1a`，V2 证书与已装包一致覆盖安装保留数据），eds-aic RunCommand/SendFile/FetchFile + OSS 中转执行。
  - r1（`cd84f42`）：全量矩阵发现 F1 软键盘遮挡；r2：F1 修复生效但引入 F2 键盘弹起最近消息裁剪；r3：F2 原路径修复生效但群聊重进初始锚定残留 F3；r4（`5c33bc3`）：F3 键盘纠正子项生效但初始锚定残留 F4（remount 2/2 + 冷启动 1/1 落短）；**r5（`e834660`）：全矩阵 PASS（T01–T10）**——F4 双路径修复（重进 2/2 + 冷启动 1/1 精确锚定）、F1/F2 全回归、上滑守护逐节点不变、新增终态滚底定时器拖动守护、@ 浮层键盘下点选与 mention 发送、列表徽记/预览/speaker 头栏/Coordinator 禁言抽查、单聊对照、安装与收尾守卫。
  - 真实云回合：授权测试 PAT 范围内 r5 共 4 回合（单聊 1 + 群聊自动择员 2 + mention 1），成员真实回复上屏。
- 测试报告：PR #75 测试评论 r1–r5（最终 r5 2026-12-13T23:54Z，结论通过）；证据本地留存 `/home/xjq/qa-outputs/qoder-bot/pr75-r5-20261214-072514/evidence/` 及 r1 目录（不入库）。

## 未验证面与剩余范围

- iOS 平台适配切片已合入（#65/PR #81，见 [C165 切片交付记录](2026-12-15-C165-group-chat-ios-slice.md)），iOS 模拟器/真机验收未执行；Android 16 等其他 ROM 矩阵未验（Android 12 结果不外推）。
- GROUP_NO_MEMBER_REPLY / BOT_UPDATE_CONFLICT / UPDATE_OUTCOME_UNKNOWN 真机未构造（CI 合成覆盖）；400ms 窗口内有效用户 drag 的真机精确时序为 RunCommand 通道限制（窗口内逻辑由 Jest 覆盖）；长历史（数百条）滚底性能未压测。
- 真实云 multiagent 大规模接力、429/配额与费用未系统实测（授权 PAT 小回合取证）。
- 评审披露（非阻断）：重名成员按名字匹配的 mention 残留由 Coordinator 名录校验兜底；浮层打开后先编辑文本的插入位置最坏偏差（有 draft[index]==='@' 守卫）；refreshRoster 依赖 owner revision 隔离兜底迟到结果。
- Windows 桌面群聊已由 C162 交付并通过真实窗口验收（#62/PR #79，见 [C162 归档](2026-12-15-C162-group-chat-windows.md)）；macOS 核验切片已合入（#63/PR #82，真机验收未执行，见 [C163 切片交付记录](2026-12-15-C163-group-chat-macos-slice.md)）；Web 群聊已由 C161 交付（见 [C161 归档](2026-12-14-C161-group-chat-web.md)）。