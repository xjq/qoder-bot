# C025 静默上下文水位监测、QCA Dream 记忆整理与无感会话轮换共享核心（已交付）

日期：2026-12-14（合入）；归档：2026-12-15
编号：C025（原 plan：docs/plans/core/2026-12-13-C025-context-dream-session-rotation-core.md，已随本记录删除）
类别：core
目标端：共享纯核心（server 根）+ 服务器版 BFF / Web / 桌面 IPC / 移动 App 内业务层无感切会话适配
Issue：[#67](https://github.com/xjq/qoder-bot/issues/67)（Done）
PR：[#76](https://github.com/xjq/qoder-bot/pull/76)，merge commit `8610d2f`（2026-12-14T14:42:27Z）
状态：整片完结（满足原 plan 完成判定；真实云 Dream 质量/费用明确不在完成条件内）

## 实际交付范围

- **本地代理水位监测（人工裁定方案 A）**：QCA 公开 API 不暴露 token usage（2026-12-14 真实云取证定稿），以当前 Session 已缓存消息文本字节数/条数对比内部预算 `min(context_window×3 字节, 512KiB)` 与 2048 条，取较大比例，阈值 0.8；非法输入返回 null 静默跳过；纯内部常量，零上下文 UI、零 token 数值上屏。
- **异步 QCA Dream 整理**：达阈值后台发起一次 `POST /dreams`（`inputs` 必含恰好一个 memory_store 与 `session_ids`，附受控整理 instructions；无绑定先经 C024 ensureBinding）；同 Session 防重、同身份活动 Dream 上游 409 退避 60s；轮询 5s 指数退避封顶 60s、总超时 10min；失败/超时/429/5xx 脱敏冷却 30min，不归档、不阻断聊天。
- **copy-on-write 指针切换与无感轮换**：`completed` 且 outputs 含合法新 Store 才经 C024 `switchBinding`（OCC + expectedCurrentId）切指针；仅 Session `idle` 且无 sending/cancel/pending 锁、`withBotMutation` 守卫内归档旧 Session（archive 200→terminated）、创建挂载新 Store 且**免欢迎**的新 Session；半成功（archive/create 响应丢失）只读核对收养唯一候选，不重放写；revision 捕获 + 每步 assertCurrent，CONFIG_CHANGED/BOT_ARCHIVED 立即中止。
- **`failed(no_output)` 良性终态（人工裁定自定语义）**：不切指针不轮换，30min 冷却；dream_output 孤儿 Store 不自动归档（观察项，关联 C024 O1 待人工处置）。
- **契约 v18（additive）**：SSE 新增 `session.rotated {type,botId,sessionId,newSessionId}`（不写 SSE id），发帧后优雅结束旧流（无 error 帧）；恢复流程第 8 条与轮换口径段；旧客户端忽略未知帧不破坏现行语义。
- **三端无感切换适配（零上下文 UI）**：Web `sse.js` rotated 帧校验 + `useChatSession` 上抛轮换回调停旧流重连 + `App.jsx` 经既有 sessionRefresh 切新 Session（草稿跨 remount 保留）；桌面 `ipc.mjs` normalizedFrame 白名单新增 rotated（严格校验）+ `prepare-runtime.mjs` 拷贝清单登记 2 新模块；移动 `types.ts` StreamFrame 增字段 + `useChatSession.ts` 消费 rotated 中止旧流保留草稿 + `ChatScreen` 经既有 load() 切新 Session。
- 正式文档同步：session-lifecycle 补「自动轮换新 Session 免欢迎」例外；error-isolation 补 Dream 冷却/半成功/身份隔离口径。

## 行为与边界

- 低水位零触发；全程不展示上下文进度条或 token 数值；不打断当前轮（running/取消确认期延后轮换）。
- 旧 Session 已缓存历史按 v12 合并时间线继续保留，后续消息落新 Session；错过轮换帧的断线客户端按既有重连/刷新路径由 GET session 发现新 Session。
- 旧 Memory Store 不自动归档；Dream/轮换错误码（DREAM_BUSY/DREAM_CREATE_OUTCOME_UNKNOWN/SESSION_ARCHIVE_OUTCOME_UNKNOWN）仅共享核心内部使用，无 HTTP 入口。
- 观察项 O1（文档措辞）：契约写「无活跃流时不轮换」，实现在 Dream completed 时即使流已关闭仍执行安全轮换（仅无帧可通知），行为安全自洽，措辞澄清留后续文档修订。

## 实现定位

- 水位：`server/context-watermark.mjs`；轮换状态机（dreaming→awaiting_idle→rotating→cooldown）：`server/context-rotation-service.mjs`（rotationTiming 可注入供合成测试）。
- 上游适配：`server/qca-client.mjs`（createDream/getDream/listDreams/archiveSession）；内部错误码：`server/errors.mjs`。
- 流旁路：`server/stream.mjs`（message.complete 后 noteMessages、idle 后 noteIdle，永不抛入聊天流；轮换通知器写 session.rotated 后优雅结束）；`server/session-service.mjs` 暴露内部 isSessionBusy；runtime/app/routes/sse 装配。
- Web：`web/src/sse.js`、`web/src/useChatSession.js`、`web/src/App.jsx`；桌面：`desktop/src/ipc.mjs`、`desktop/scripts/prepare-runtime.mjs`；移动：`mobile/src/types.ts`、`mobile/src/chat/useChatSession.ts`、`mobile/src/screens/ChatScreen.tsx`。
- 契约：`docs/api-contract.md` v18（SSE 表、轮换口径段、恢复流程第 8 条）。

## 测试与验收记录

- CI（head `59f3ca9`，run 49148977515，2026-12-14）：CI gate / Server 583/583 / Web 496/496+build / Desktop 247/247+build / Mobile 451/451+typecheck 全绿；既有测试零削弱。
- 合成抽查（PR worktree，2026-12-14）：`node --test test/context-rotation.test.mjs test/context-watermark.test.mjs` → 19/19 pass（黄金路径/低水位/忙碌延后/no_output/创建丢失核对/409 退避/轮询 5xx/总超时/重配置中止/归档中止/create 半成功/archive 未知/无 Store 兼容/并发防重）。
- 真实浏览器 E2E（test 阶段，2026-12-14，Linux x64 / Node v24.22.3 / Playwright Chromium 1255 headless；PR 代码真实 BFF 127.0.0.1:4000 + 合成上游（形态按真实云探针定稿）+ vite dev）：12/12 pass（无感切换/草稿保留/合并时间线连续/新消息落新 Session/刷新后仍新 Session/低水位零触发/零上下文 UI）。
- 测试报告：PR #76 测试评论（2026-12-13T19:12Z，结论 PASS，14 项验收逐条通过）；截图与证据本地留存 `qa-outputs/qoder-bot/20261214-0250-c025-pr76/evidence/`（不入库）。

## 未验证面与剩余范围

- 真实云 Dream 整理质量/费用、真实云大水位触发未实测（明确不在本片完成条件内；合成上游 + 探针定稿形态验证）。
- Windows/macOS 真实桌面窗口、Android/iOS 真机对轮换帧的端到端验收未执行（CI fixture/类型检查绿）。
- 归档后上游是否向旧流推 terminated 事件未取证（客户端有既有失效/刷新兜底）；不同 PAT 切换隔离未单测（记录键含 cache.id 天然隔离）。
- dream_output 孤儿 Store 处置口径与 C024 O1 一并待人工裁定；记忆条目读写/查看 UI 归 C004/C111–C115。