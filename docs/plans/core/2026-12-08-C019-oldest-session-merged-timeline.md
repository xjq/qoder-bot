# C019 连接最老可用 Session 与全 Session 合并时间线

日期：2026-12-08
编号：C019
类别：核心功能（core）
目标端：共享核心、服务器 Web、Windows、macOS、Android、iOS
状态：已实施，PR 待评审（Issue #29 原生状态 In review）；四模块合成回归与构建/typecheck 全绿，五端真实环境验收待测试阶段执行，本 plan 保留至验收归档
类型：变更已交付行为（连接策略反转 + 合并渲染新增）
基线：origin/master 0560098
Issue：https://github.com/xjq/qoder-bot/issues/29（设计评论 2026-12-07T16:05:03Z）

## 单一目标

让用户在多 Session 的 Bot 上始终连接最老可用会话，并看到全部会话按时间无感合并的完整历史，消除历史割裂。

## 本次范围与不做

- 做：共享核心会话选择策略反转（完整分页、按云创建时间升序取最老可用）；归一化 Session 增加 `createdAt`；新增纯模块 `server/timeline-service.mjs`（合并/去重/排序/逐 Session 欢迎过滤/本地不透明分页令牌）；`session-service.getTimeline` 缓存优先编排（进入时零全量云拉取、无缓存 Session 顺序补拉仅首页、加载更早按各 Session 云游标续拉）；BFF 新增 `GET /api/bots/:botId/messages`；契约 v11→v12；桌面 IPC `getTimeline` 通道与 web desktop-transport 映射；移动 owner/runtime 接入；web 与 mobile `useChatSession`/chat-state 合并渲染；正式文档与回归修订。
- 不做：其他 Session 实时更新/轮询；跨 Session 上下文补偿；长期记忆；Session 归档 API 取证与"归档+写入记忆"方案；欢迎引导机制本身变更；不改 `listSessions` 云请求参数（含 `include_archived`）。

## 现状交叉核验（设计评论证据，实施前复核）

- 倒序复用最新可用：`docs/features/2026-11-29-session-lifecycle.md`；`server/session-service.mjs` findFresh 页序首个可用即返回。
- 历史仅单会话：`server/session-service.mjs` getHistory；`docs/api-contract.md` GET session/messages 行。
- 归一化 Session 无创建时间：`server/sync-service.mjs` normalizeSession；`server/cache-shape.mjs` projectSession。
- 启动同步完整分页缓存全部未归档 Session 元数据：`server/sync-service.mjs` syncMetadata；缓存消息按 (session_id,event_id) 隔离：`server/cache-store.mjs`。
- web/mobile 历史、SSE、加载更早均锚定单会话：`web/src/useChatSession.js`、`mobile/src/chat/useChatSession.ts`。

## 关键决策与假设（设计待确认项按提案默认执行，PR 中显式披露）

1. null 时间消息锚定同 Session 内前一条已知时间消息之后，保持会话内相对顺序（稳定归并，不造时间）。
2. 归档 Session 以"只读缓存快照"纳入：缓存中存在的归档 Session 行进入时间线；不改 sync/listSessions 的 include_archived 参数，不主动云拉归档对象；补拉失败仅保留缓存快照。
3. 无缓存 Session 进入时顺序补拉、每 Session 仅首页（≤100 原始事件）、可被 revision/generation/abort 打断。
4. welcome pending/unknown 的 Session 整段不进入合并时间线，直至核对恢复。
5. createdAt 并列取 desc 遍历位置更靠后者；createdAt 为 null 的可用对象排在所有已知时间之后。

## 交付物

- 共享核心：normalizeSession/projectSession `createdAt`；findFresh 最老选择；`server/timeline-service.mjs` 纯模块（纳入 core-boundary 清单）；`session-service.getTimeline`；runtime `getTimeline` 操作。
- BFF：`GET /api/bots/:botId/messages?page=…` → `200 {items:[Message],nextPage:string|null,cache}`；`GET /api/bots/:botId/session` 语义改"最老创建"。
- 契约：`docs/api-contract.md` v12（Session.createdAt、合并历史行、生命周期第 2 步）；各端独立 fixture 同步。
- 桌面：IPC BUSINESS `getTimeline:['botId','page']`；web `desktop-transport.js` bots/:id/messages GET 映射。
- 移动：`types.ts` Session.createdAt 与 TimelinePage；`owner.ts getTimeline`；`useChatSession.ts`/reducer 合并渲染。
- Web：`useChatSession.js` 进入时"单会话云首页（游标/状态）+ Bot 级合并快照"，loadOlder/resync 走合并入口；`chat-state.js` timeline.loaded 合并 upsert。
- 文档：session-lifecycle、message-history、startup-recovery 关联段、core/server/web/desktop/mobile.md 定位段、AGENTS.md 索引。
- 测试：server 回归修订 + timeline 新回归；web/desktop/mobile fixture 与测试同步。

**Out of scope**：五端真实环境验收（测试阶段执行，缺环境如实标注）；真实云多 Session 费用实测（需另行授权）。

## 验收标准

- AC-1（happy）合成多页乱序 Session（含归档/terminated/后页对象），GET session 恒返回最老可用；判定按创建时间，不按 ID 字典序、不解析页令牌；POST 复用同一对象。
- AC-2（error）全部不可用/无 Session 时 GET 零创建零发送；分页失败、401/403/404/410 不当作"没有会话"、不回退缓存（所连接 Session 边界不变）。
- AC-3（happy）合并时间线含全部缓存 Session 消息，事件时间严格升序、跨 Session 按真实事件 ID 去重不丢不重；≥205 原始事件规模；null 时间按决策 1；逐 Session 欢迎按各自已核对 ID 过滤，后续同文本用户消息照常显示。
- AC-4（edge）缓存优先：二次进入对其他 Session 云 List Events 为零；无缓存 Session 顺序补拉仅首页、可打断；加载更早按令牌逐页续拉、旧页不倒退 live 游标；失败分页不删除不覆盖已缓存历史；归档 Session 补拉失败仅保留快照。
- AC-5（兼容）发送/打断/SSE 重连补齐仅作用于所连接 Session；刷新/切 Bot/重启恢复后选择与合并渲染稳定可复现；既有单会话接口、SSE 表、stale 只读边界不变。
- AC-6（跨端）web/desktop/mobile 合成回归与构建/typecheck 通过；契约 v12 与 fixture 一致；五端真实环境验收留待测试阶段。

## 实施路径

复杂度：Large — 共享核心行为变更 + 新模块 + 新接口 + 五端接入，接口形状必须先稳定。

1. 共享核心：createdAt 投影 + findFresh 反转 + timeline-service 纯模块 + getTimeline 编排 + runtime 操作（先定接口形状）。
2. BFF 路由 + 契约 v12 + server 回归修订/新增，`npm --prefix server test` 全绿。
3. Web 接入（useChatSession/chat-state/desktop-transport/mock fixture）+ web 测试与构建。
4. 桌面 IPC 通道 + desktop 测试与构建。
5. 移动 types/owner/useChatSession + mobile 测试与 typecheck。
6. 正式文档修订 + AGENTS 索引；code-review 自审；提交推送、PR（Closes #29）、状态 In review。

## Open Questions

无阻塞项。设计待确认项 1–5 按提案默认执行并在 PR 披露；归档 Session 云端 List Events 可读性未验证（Issue 待验证方向），以缓存快照边界兜底。