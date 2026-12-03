# 2026-12-03 非安全上下文 UUID 回退与顶层错误边界

日期：2026-12-03。本文记录 issue #5（公网 HTTP 入口点击「新建 Bot」整页白屏）的修复需求与验收要求。

## 目标

公网 HTTP（非安全上下文）部署下，新建 Bot、创建新分组与添加附件旅程可用；单组件渲染异常不再导致整页白屏。安全上下文（HTTPS/localhost/桌面 127.0.0.1）行为不变。

## 行为与边界

- `crypto.randomUUID` 仅安全上下文可用；浏览器侧操作 ID 统一经 `web/src/uuid.js` 生成：优先 `crypto.randomUUID`，缺失时用 `crypto.getRandomValues` 拼装 UUID v4（version/variant 位符合 RFC 4122，与服务端 `bot-format.mjs` 的 UUID 校验兼容）。两者均不可用时抛出明确错误，不静默降级为弱随机 ID。
- 替换的调用点：创建弹窗草稿/改名字/改头像的 operationId（CreateBotDialog）、创建新分组的分组 ID（MoveBotDialog）、附件 ID（attachments.makeAttachment）。operationId 幂等语义、改草稿换键、结果未知保留原键等契约不变，见 [Bot 创建](./2026-11-29-bot-creation.md)。
- 顶层错误边界（ErrorBoundary）包裹 App：子树渲染异常降级为全屏提示与「刷新页面」按钮，`#root` 不再被清空；不记录原始异常正文，避免泄露敏感信息。
- 不改服务端、接口契约与桌面/移动端：桌面经 `http://127.0.0.1` 加载属安全上下文（desktop-transport 不改）；移动端使用 expo-crypto；`mocks/handlers.js` 仅 dev:mock（localhost）使用。公网入口 HTTPS 属部署运维项，不在本修复范围。

## 验收要求

- happy：安全上下文下既有行为与测试全部保持；回退工具优先走 `crypto.randomUUID`。
- error：`crypto.randomUUID` 缺失时创建弹窗可挂载、可提交，operationId/分组 ID/附件 ID 均为合法 UUID v4 且通过服务端校验格式。
- edge：回退 ID 连续生成不重复；crypto 完全不可用时抛明确错误并被错误边界降级；子组件渲染异常时页面保留可恢复提示而非白屏。
- 自动验收不读取用户缓存或创建真实资源；真实公网部署入口与真实云验收须另行执行，合成 stub 不代表云端已验证。

## 验证记录（2026-12-03）

- TDD：新增 `web/src/test/uuid.test.js`（4 项）与 `web/src/test/nonsecure-uuid.test.jsx`（5 项）；修复前 3 个调用点测试以 `TypeError: crypto.randomUUID is not a function` 失败（与 issue 控制台签名一致），修复后 9/9 通过。
- web 全量 421/421 通过、`npm --prefix web run build` 通过。基线（master cbb42b8 干净检出）411/412，唯一失败 mock-ui「创建返回会话…」在 trunk 单独复跑 3 次中 2 次同签名失败、修复分支亦间歇复现，判定既有 flaky（与 2026-12-03 桌面文件上传条目记录一致），与本改动无关。
- 真实浏览器（headless Chromium，`http://172.16.0.204` 非回环 HTTP 入口，探针 `isSecureContext=false / typeof crypto.randomUUID=undefined`）：trunk 构建复现整页白屏（`#root` 清空 + 同一 TypeError）；修复构建 6/6 步通过——新建 Bot 弹窗、提交 operationId 为合法 UUID v4、新 Bot 入侧栏、创建新分组 UUID、添加附件。API 用合成 stub（Playwright 路由拦截 + 本地 SSE stub 服务），证据存操作机 `qa-outputs/issue-5/`（报告 JSON 与截图）。
- 未验证：issue 所述现网公网入口（8.140.58.0 / 47.94.54.177）未重新部署验证；真实云创建未执行。

## 关联文档

- [项目总览与开发指引](../../AGENTS.md)、[Bot 创建](./2026-11-29-bot-creation.md)、[Bot 分组](./2026-11-29-bot-groups.md)、[文件上传](./2026-11-29-file-upload.md)、[前端与跨端开发](../frontend.md)。
- 定位：[UUID 工具](../../web/src/uuid.js)、[错误边界](../../web/src/components/ErrorBoundary.jsx)、[入口装配](../../web/src/main.jsx)、[创建弹窗](../../web/src/components/CreateBotDialog.jsx)、[分组弹窗](../../web/src/components/MoveBotDialog.jsx)、[附件输入](../../web/src/attachments.js)。