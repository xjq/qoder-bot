# C161 Web 群聊创建、多成员对话与成员管理（已交付）

日期：2026-12-14（合入）；归档：2026-12-15
编号：C161（原 plan：docs/plans/core/2026-12-13-C161-group-chat-web.md，已随本记录删除）
类别：core
目标端：Web（服务器版浏览器界面；桌面壳复用同一前端源码，Windows 真实窗口验收已由 C162 交付，macOS 核验切片已合入、真机验收未执行）
Issue：[#61](https://github.com/xjq/qoder-bot/issues/61)（Done）
PR：[#77](https://github.com/xjq/qoder-bot/pull/77)，merge commit `30af290`（2026-12-14T14:35:23Z）
状态：整片完结（满足原 plan 完成判定；其它端与真实云实测不作为本片完成条件）

## 实际交付范围

只消费已合入契约 v17（C022 #59/PR #73 + C023 #60/PR #74），仅在 `web/` 落地群聊 UI；`server/`、`desktop/`、`mobile/` 与 `docs/api-contract.md` 零改动。

- **创建群聊**：`CreateGroupDialog.jsx` 群名 + 头像 + 勾选 1–10 个已有普通 Bot；operationId 在途防重、未知结果只读核对 Bot 列表，不残留本地伪群、不自动重放；候选排除群聊自身与归档 Bot，分页未完成提供「加载更多」。侧栏加号行为不变（仍只创建普通 Bot），并列新增独立「新建群聊」入口（展开态与折叠态各一）。
- **侧栏区分与切换**：群聊行 `data-kind="group"` + 「群聊」徽记（折叠态 CSS 圆点），菜单新增「群成员…」；与 Bot 分组正交，拖动/重命名/归档规则不变；切换无串扰，单聊零退化。
- **多成员时间线**：`MessageList.jsx` 按权威 `message.speaker` 渲染发言成员头像 + 纯文本昵称 + 归档徽记；`speaker:null`（user 与单聊 assistant）DOM 逐字不变；归属绝不从正文 `@` 字串推断；支持加载更早与重连恢复。
- **`@成员` 输入辅助**：`Composer.jsx` 群聊名录可用时提供 `@` listbox（上下/Enter/Tab/Esc/点击，IME 组合期间不触发）；`chat-state.js` 新增 mentions 草稿维度；发送按草稿过滤已选成员以 multipart `mentions` 提交，单聊恒不带；不带 `@` 交由 Coordinator 自动择员。
- **成员管理**：`useGroupMembers.js` + `GroupMembersDialog.jsx` 镜像 useBotGroups 的 revision/controller/代次隔离；打开读权威名录，声明式全量集合更新，BOT_UPDATE_CONFLICT 零自动重试，未知只走 members/check；归档成员保留历史与徽记但不计入可提交集合；明示「成员变更只对之后新建会话生效」。
- **兜底与打断**：GROUP_NO_MEMBER_REPLY 按每轮脱敏提示处理（保持连接）；运行中一键打断（cancelSession 复用）。
- **桌面受限桥保护**：`desktop-transport.js` `POST /api/bots/group` 先于 botId 段判定路由 createGroupBot，members/members-check 固定路由，FormData mentions 解析为 botId 数组，损坏/非法明确拒绝，失败不回退 HTTP。
- **安全与兼容**：`sse.js` speaker 严格形状校验（avatar 形状/颜色白名单，缺省按 null 兼容）；XSS 纯文本渲染；PAT 切换隔离；mock 新增群聊场景与身份，normal 场景零变化，单聊夹具仅按 v16/v17 加法补 kind/speaker，断言无弱化。

## 实现定位

- 新增：`web/src/group-chat.js`（表现层纯逻辑）、`web/src/components/CreateGroupDialog.jsx`、`web/src/useGroupMembers.js`、`web/src/components/GroupMembersDialog.jsx`；测试 4 文件 80 例（group-chat/group-transport/group-chat-http/group-chat-ui）。
- 修改：`web/src/components/BotSidebar.jsx`、`MessageList.jsx`、`Composer.jsx`、`web/src/chat-state.js`、`useChatSession.js`、`App.jsx`、`desktop-transport.js`、`sse.js`、`api.js`、`styles.css`、`web/src/mocks/`、`web/scripts/reference.test.mjs`（模块图加法 +src/group-chat.js）。
- 文档：`docs/web.md` 模块表与「群聊创建、多成员对话与成员管理（C161）」小节。

## 测试与验收记录

- CI（head `cf56744`，run 49151594647，2026-12-14）：CI gate / Web tests & build / Desktop tests & build / Mobile tests & typecheck 全绿（Server skipping，server/ 零改动）。
- 开发自测：web 572/572（35 文件，新增 80 例零退化）+ build；test:dev mock 边界 2/2；desktop 246/246 + build；mobile typecheck 通过。
- 真实浏览器端到端（test 阶段，2026-12-14，Playwright 1.65.1 + Chromium 1255 headless 1440×900，`dev:mock` 合成上游，QA worktree detached @ `cf56744`）：**19/19 PASS**（创建/校验/未知核对纪律、侧栏区分与单聊零退化、@ 插入、多成员归属/接力/归档降级、成员增删与 OCC 冲突/未知核对、打断、加载更早、XSS、PAT 隔离、零发言兜底、折叠态、控制台/网络审计 130 条请求全在 v17 契约路径内、非预期 console/pageerror 0）。
- 测试报告：PR #77 测试评论（2026-12-13T19:37Z，结论通过）；截图与日志本地留存 `qa-outputs/qoder-bot/20261214-0315-pr77/evidence/`（不入库）。

## 未验证面与剩余范围

- 真实云 Multiagent 联调未执行：Coordinator 提示词实效、真实委派/接力、429/配额与费用未验（上游依据 C001 取证）；本片证据为合成上游，不外推真实云。
- Windows 真实窗口验收已由 C162 交付并通过（#62/PR #79，含首次真实云群聊多成员接力取证，见 [C162 归档](2026-12-15-C162-group-chat-windows.md)）；macOS 核验切片已合入（#63/PR #82，真机验收未执行，见 [C163 切片交付记录](2026-12-15-C163-group-chat-macos-slice.md)）；Android 原生已由 C164 交付并真机验收（见 [C164 归档](2026-12-14-C164-group-chat-android.md)），iOS 适配切片已合入（#65/PR #81，见 [C165 切片交付记录](2026-12-15-C165-group-chat-ios-slice.md)），iOS 原生验收未执行。
- IME 组合不触发 @ 与断流重连恢复为单测覆盖（CI 绿），浏览器未单独复验；`test:reference` 未执行（需 DS-Bot/ 参考仓库，已用真实 vite 构建逐项核对模块图断言）。
- 成员逐字 delta 为 v17 明确不做（仅主 Session 单路 SSE）。
- 非阻断后续建议：@ 弹层 aria-activedescendant 读屏增强、managing 快照名字滞后一次渲染、归档成员文案口径。