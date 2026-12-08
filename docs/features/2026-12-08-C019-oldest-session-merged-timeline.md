# 2026-12-08 C019 连接最老可用 Session 与全 Session 合并时间线归档

原规划编号：C019（docs/plans/core/2026-12-08-C019-oldest-session-merged-timeline.md，交付合入并验收后按规划规则移除）。
Issue：[#29](https://github.com/xjq/qoder-bot/issues/29)（设计评论 2026-12-07T16:05:03Z），已关闭（原生状态 Done）。
PR：[#30](https://github.com/xjq/qoder-bot/pull/30)（merge commit `bda144d`，2026-12-08T07:15:54Z，实施提交 `9004230`，基线 master `0560098`）。
合入批准：用户确认后合入 master（测试阶段人工结论）；本记录不等于发布，发布以真实 tag 推送为准。

## 实际交付范围

同一 Bot 存在多个云 Session 时，连接复用**最老可用 Session**（按云端创建时间升序），聊天页把该 Bot 全部已缓存 Session 的消息按事件时间升序无感合并为一条时间线；新消息仍发送到所连接 Session，仅该 Session 走 SSE 实时更新。共享核心实现一次，五端接入：

- **共享核心**：`normalizeSession`/`projectSession` 增加 `createdAt`（合法 ISO 才保留，缺失/非法读 null）；`findFresh` 完整分页收集后按创建时间升序取最老可用（并列取 desc 遍历更靠后者，null 排最后）；新增纯模块 `server/timeline-service.mjs`（排序/归并/真实事件 ID 去重/逐 Session 欢迎过滤/null 时间锚定/本地不透明续拉令牌）；`session-service.getTimeline` 缓存优先编排（进入时零全量云拉取、无缓存 Session 顺序补拉仅首页 ≤100 原始事件可打断、加载更早按各 Session 云游标续拉、失败分页不删不覆盖）。
- **契约 v11→v12**（docs/api-contract.md）：`GET /api/bots/:botId/session` 语义改"最老创建"；新增 `GET /api/bots/:botId/messages?page=…` → `{items,nextPage,cache}`；Session 对象加 `createdAt`；单会话历史/SSE/发送/取消接口全部保留。
- **服务器 Web**：`useChatSession` 进入时单会话云首页 + Bot 级合并快照；`chat-state` 新增 `timeline.loaded`（共享 ID 归并，live 游标与 cache 不被快照改写）；`timelineReady` 后加载更早/resync 走合并入口；mock fixtures/handlers 同步 v12。
- **桌面**：IPC `getTimeline:['botId','page']` 三处同步（BUSINESS/runtime fields/desktop-transport），preload 暴露，prepare-runtime 打包白名单纳入 timeline-service。
- **移动**：types `Session.createdAt`/`TimelinePage`，owner `getTimeline`，`useChatSession` 合并渲染与加载更早双路由；缓存投影复用共享 cache-shape。

## 行为与边界

- 设计待确认项 1–5 按提案默认执行（PR 正文披露，随合入批准定案）：null 时间消息锚定同 Session 前一条已知时间消息之后（不造时间）；归档 Session 以只读缓存快照纳入（不改 `include_archived`、不主动云拉归档对象，补拉失败仅保留快照）；无缓存 Session 顺序补拉仅首页可打断；welcome pending/unknown Session 整段隐藏直至核对恢复；createdAt 并列取 desc 更靠后、null 排所有已知时间之后。
- 不做：其他 Session 实时更新/轮询；跨 Session 上下文补偿；长期记忆；Session 归档 API 取证；欢迎引导机制本身变更。
- 发送/打断/SSE 重连补齐仅作用于所连接 Session；stale 只读边界与既有单会话接口不变。

## 实现定位

- [server/session-service.mjs](../../server/session-service.mjs)（findFresh 最老选择、getTimeline 编排）、[server/timeline-service.mjs](../../server/timeline-service.mjs)（纯模块）、[server/sync-service.mjs](../../server/sync-service.mjs) 与 [server/cache-shape.mjs](../../server/cache-shape.mjs)（createdAt 投影）。
- [server/routes/](../../server/routes/) bots 路由合并历史入口；[web/src/useChatSession.js](../../web/src/useChatSession.js)、[web/src/chat-state.js](../../web/src/chat-state.js)、[web/src/desktop-transport.js](../../web/src/desktop-transport.js)。
- [desktop/src/ipc.mjs](../../desktop/src/ipc.mjs)、[desktop/scripts/prepare-runtime.mjs](../../desktop/scripts/prepare-runtime.mjs)；[mobile/src/business/owner.ts](../../mobile/src/business/owner.ts)、[mobile/src/chat/useChatSession.ts](../../mobile/src/chat/useChatSession.ts)。
- 功能规则正式文档：[会话复用与开始](./2026-11-29-session-lifecycle.md)、[消息历史与分页](./2026-11-29-message-history.md)（2026-12-08 已按 C019 修订）；定位段见 [core.md](../core.md)、[server.md](../server.md)、[web.md](../web.md)、[desktop.md](../desktop.md)、[mobile.md](../mobile.md)。

## 测试与验收记录

**开发自测（2026-12-08，Linux x64 / Node v26.3.0）**：`npm --prefix server test` 482/482（新增 oldest-session ×5、timeline ×9、createdAt 投影回归）；`npm --prefix web test -- --run` 434/434 + 新增合并加载更早 UI 测试文件级复跑 13/13，`web run build` 通过；`npm --prefix desktop test` 157/157，`desktop run build` 通过；`npm --prefix mobile test -- --runInBand` 238/238，`mobile run typecheck` 通过。既有 flaky「mock-ui 创建返回会话…」在干净 master `0560098` 同样失败，PR 内仅测试时序修复（等待发送按钮可用），断言未改。

**QA 验收（2026-12-08，PR #30 head，报告 [PR 评论](https://github.com/xjq/qoder-bot/pull/30#issuecomment-7491244475)）**：CLI 契约 v12 42/42 通过；服务器 Web 真实浏览器 8/8 旅程通过、控制台 0 错误；最老选择/合并排序去重/缓存优先/续拉与 live 游标/实时边界/失败分页与 401/重启复现全部符合设计。本范围 PASS，用户确认后合入。QA 证据与人工核验环境：`/home/xjq/qa-outputs/qoder-bot/pr30-20261208-014307/`（Web 预览 http://127.0.0.1:5173/，合成 PAT）。

## 未验证面与剩余范围

- Windows/macOS/Android/iOS 真机验收未执行（缺环境/授权，如实标注；Web 真实浏览器与合成回归不能替代目标端验收）。
- 真实云多 Session 费用实测需另行授权，未执行。
- 归档 Session 云端 List Events 可读性未验证，以缓存快照边界兜底。
- welcome pending/unknown 隐藏与补拉可打断的中断注入场景未执行。
- 已知边界：本地续拉令牌受 16000 字符页令牌上限约束；仅有 send/SSE 缓存消息而无首页缓存的 Session 无续拉游标。观察项（非缺陷）：刷新后缓存已全覆盖时"加载更早"按钮仍出现，点击由去重吸收。

## 关联

- [Issue #29](https://github.com/xjq/qoder-bot/issues/29) · [PR #30](https://github.com/xjq/qoder-bot/pull/30) · [接口契约 v12](../api-contract.md)
- 发布：已随 [Release v0.1.1](https://github.com/xjq/qoder-bot/releases/tag/v0.1.1) 正式发布（2026-12-08，自动任务「每日发版」核验 v0.1.0 后合并 5 个 PR 达阈值触发；run 48047223759 全绿，资产三件套与 latest.yml 核对通过）。