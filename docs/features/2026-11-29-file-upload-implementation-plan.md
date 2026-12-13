# 文件上传功能实施计划

日期：2026-11-29。**状态：已实施完毕（2026-11-30 验收）。** 本文是文件上传功能的任务分解与检查点，需求与设计见 [2026-11-29-file-upload.md](2026-11-29-file-upload.md)，实测结论与验收记录见该文档的「实测结论」与「验收记录」两节。

文中 `- [ ]` 复选框未随执行逐条回写，不代表任务未完成；实际产出以仓库源码与上述验收记录为准。Task 6 要求的 `projectMessage` 现位于 [cache-shape.mjs](../../server/cache-shape.mjs)（Node 与移动共用的纯投影），不再是计划所写的 `cache-store.mjs`。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Web 聊天支持图片（base64 image 块、气泡内渲染）与通用文本文件（QCA 上传+会话挂载+消息文本附注）随消息发送。

**Architecture:** 单次 multipart 发送：`POST /api/sessions/:id/messages` 改 multipart/form-data，后端 busboy 解析后在现有发送锁内编排 uploadFile→addSessionResource→sendMessage(content 块)。图片 base64 存于云事件历史；SQLite 缓存只存元数据；SSE 帧 images 一律 data:null（单帧 1MB 上限），前端 upsert 按索引保留已知 data。新建 Bot 云 tools 改全内置工具集（用户批准）；旧 Bot 既有会话发通用文件被 FILE_TOOLS_UNAVAILABLE 拒绝（Agent 快照无工具），图片不受影响。文件白名单含二进制扩展（用户批准）；单文件 ≤20MB、总量 ≤100MB（实测云端 100MB 仍接受）。

**Tech Stack:** Node 24 内置 fetch/FormData/Blob/node:sqlite、express 5、busboy（新增，仅 server）、React 19、vitest 5、MSW 2、node:test。

**Spec:** `docs/features/2026-11-29-file-upload.md`（工作树内，含云端取证、设计决策、实测探针要求）

## Global Constraints

- 只在 worktree `C:/Users/xjq/src/qoder-bot-file-upload`（分支 `feat/file-upload`）内工作；不碰 master 工作区。
- Node 命令前置：`eval "$(fnm env --shell bash)" && fnm use 24.22.3`，确认 `node --version` 为 v24.22.3（≥24.15）。
- 各模块独立安装依赖：本计划只给 server 新增 busboy；不假定根级 workspace。
- UI 只访问本地 BFF；不直接调 QCA、不导入后端模块。消息纯文本安全渲染 + 受控 `<img>`（白名单 mediaType 的 data: URL）；绝不渲染 SVG/HTML/CSS/URL 内容。（2026-12-13 注：此为本计划交付时点的历史约束；assistant 呈现已由 U121 修订为受控基础 Markdown，见 [U121 归档](2026-12-13-U121-markdown-basic-web.md)，不执行 HTML/SVG/外链的边界不变。）
- 不记录 PAT、Authorization、文件内容、请求正文或原始云异常。
- **仅在用户明确要求时提交**；每次提交前同步根 CHANGELOG.md（实际日期、主题、变更、验证结果，倒序）。计划中的「检查点」= 运行验证并向用户汇报，不是自动 commit。
- 视觉冻结：idle 空草稿 composer 卡片（`[data-composer-card]`）与首条助手气泡（`.bt-bubble`）像素零变化；`web/visual/` 基线不可更新；`dsbot-ui/*.css` 冻结不改；新样式只进 `web/src/styles.css` qb-* 区段。附件按钮与 chip 行放在卡片**之外**（上方新行）。
- TDD：先写失败测试→运行确认失败→最小实现→确认通过。每个任务结束跑受影响模块完整测试。
- 契约唯一来源 `docs/api-contract.md`；两端 fixture 同步 v10。
- 发送未知纪律：SEND_OUTCOME_UNKNOWN retryable:false，不自动重发；上传/挂载失败发生在云发送前=明确拒绝，可重试；孤儿云文件不自动删除。

---

### Task 1: 云端实测探针（真实 PAT）

**Files:**
- Create: `scripts/probe-file-upload.mjs`（仓库根 scripts/，一次性取证脚本，保留供复核）
- Modify: `docs/features/2026-11-29-file-upload.md` §实测探针（回写结论）

**Interfaces:**
- Consumes: 用户提供的真实 PAT（仅经环境变量 `QODER_PROBE_PAT` 传入，脚本不打印、不落盘）
- Produces: 类型支持矩阵、大小上限、base64 识图、挂载读取、downloadable 行为的实测结论；后续任务按结论确认 base64 路线（默认）

**前置授权：** 运行前向用户确认 PAT 提供方式与云资源费用授权。脚本创建的 Agent/Session/File 记录 ID 输出供后续清理授权，不自动删除。

- [ ] **Step 1: 写探针脚本**

```js
// scripts/probe-file-upload.mjs
// 用法: QODER_PROBE_PAT=<pat> node scripts/probe-file-upload.mjs
const BASE = 'https://api.qoder.com/api/v1/cloud';
const PAT = process.env.QODER_PROBE_PAT;
if (!PAT) { console.error('missing QODER_PROBE_PAT'); process.exit(1); }
const headers = { authorization: `Bearer ${PAT}` };
const log = (...args) => console.log(...args); // 绝不打印 PAT/Authorization
async function call(method, path, body, isForm = false) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) { if (isForm) init.body = body; else { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(body); } }
  const res = await fetch(BASE + path, init);
  let data = null; try { data = await res.json(); } catch {}
  return { status: res.status, data };
}
const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
function upload(name, buffer, type) {
  const form = new FormData();
  form.append('file', new Blob([buffer], { type }), name);
  form.append('name', name);
  return call('POST', '/files', form, true);
}
// 1) 类型矩阵
const samples = [
  ['note.md', Buffer.from('# hello\n'), 'text/markdown'],
  ['data.csv', Buffer.from('a,b\n1,2\n'), 'text/csv'],
  ['code.py', Buffer.from('print(1)\n'), 'text/x-python'],
  ['config.json', Buffer.from('{"a":1}'), 'application/json'],
  ['dockerfile', Buffer.from('FROM scratch\n'), 'application/octet-stream'],
  ['pixel.png', PNG_1PX, 'image/png'],
  ['pixel.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]), 'image/jpeg'],
  ['doc.pdf', Buffer.from('%PDF-1.4\n%%EOF\n'), 'application/pdf'],
  ['sheet.xlsx', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ['archive.zip', Buffer.from([0x50, 0x4b, 0x03, 0x04]), 'application/zip'],
  ['audio.mp3', Buffer.from([0x49, 0x44, 0x33, 0x03]), 'audio/mpeg'],
  ['video.mp4', Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]), 'video/mp4'],
];
const uploaded = {};
for (const [name, buffer, type] of samples) {
  const r = await upload(name, buffer, type);
  log('TYPE', name, r.status, r.status === 200 ? r.data.id : (r.data?.error?.type + ': ' + r.data?.error?.message));
  if (r.status === 200) uploaded[name] = r.data;
}
// 2) 大小上限（文本）
for (const mb of [4, 5, 6]) {
  const r = await upload(`big-${mb}mb.txt`, Buffer.alloc(mb * 1024 * 1024, 0x61), 'text/plain');
  log('SIZE', mb + 'MB', r.status, r.data?.error?.message ?? r.data?.size_bytes);
}
// 3) base64 图片发送 + 识图；4) 文件挂载 + Agent 读取
const envs = await call('GET', '/environments?limit=100');
const env = envs.data?.data?.find(e => e.name === 'qoder-bot-env');
if (!env) { log('NOENV', 'qoder-bot-env 不存在，先运行主应用创建'); process.exit(2); }
const agent = await call('POST', '/agents', { name: `qoderbot_probe_${Date.now()}`, model: 'auto', tools: [] });
log('AGENT', agent.status, agent.data?.id);
const session = await call('POST', '/sessions', { agent: agent.data.id, environment_id: env.id });
log('SESSION', session.status, session.data?.id);
const sid = session.data.id;
const imgSend = await call('POST', `/sessions/${sid}/events`, { events: [{ type: 'user.message', content: [
  { type: 'text', text: '这张图片是什么颜色？只回答颜色。' },
  { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG_1PX.toString('base64') } }] }] });
log('IMGSEND', imgSend.status, imgSend.data?.error?.message ?? 'accepted');
async function waitReply(marker) {
  for (let i = 0; i < 60; i++) {
    await new Promise(r => setTimeout(r, 3000));
    const events = await call('GET', `/sessions/${sid}/events?limit=100&order=desc`);
    const reply = events.data?.data?.find(e => e.type === 'agent.message');
    const text = reply?.content?.filter(b => b.type === 'text').map(b => b.text).join('') ?? '';
    if (text && (!marker || text.includes(marker))) return text;
    const status = await call('GET', `/sessions/${sid}`);
    if (status.data?.status === 'idle' && reply) return text;
  }
  return '(timeout)';
}
log('IMGREPLY', await waitReply());
const note = uploaded['note.md'];
if (note) {
  const mount = await call('POST', `/sessions/${sid}/resources`, { type: 'file', file_id: note.id });
  log('MOUNT', mount.status, mount.data?.mount_path ?? mount.data?.error?.message);
  const dup = await call('POST', `/sessions/${sid}/resources`, { type: 'file', file_id: note.id });
  log('MOUNTDUP', dup.status, dup.data?.error?.message ?? 'accepted');
  await call('POST', `/sessions/${sid}/events`, { events: [{ type: 'user.message', content: [{ type: 'text', text: `读取 ${mount.data.mount_path} 文件，原样输出其中内容。` }] }] });
  log('FILEREPLY', await waitReply('hello'));
  const meta = await call('GET', `/files/${note.id}`);
  log('FILEMETA', meta.status, JSON.stringify({ downloadable: meta.data?.downloadable, scope: meta.data?.scope }));
  const content = await call('GET', `/files/${note.id}/content`);
  log('FILECONTENT', content.status, content.data?.url ? 'presigned-url-present' : content.data?.error?.message);
}
log('CLEANUP_IDS', JSON.stringify({ agent: agent.data?.id, session: sid, files: Object.values(uploaded).map(f => f.id) }));
```

- [ ] **Step 2: 运行探针**

Run: `eval "$(fnm env --shell bash)" && fnm use 24.22.3 && QODER_PROBE_PAT=<用户提供> node scripts/probe-file-upload.mjs`
Expected: 输出 TYPE/SIZE/IMGSEND/IMGREPLY/MOUNT/FILEREPLY/FILEMETA 各行。PAT 由用户在执行时提供（环境变量），不写入任何文件。

- [ ] **Step 3: 回写结论**

把矩阵结果（每类接受/拒绝+错误体）、实际大小上限、识图与挂载读取是否成功、downloadable 行为、与文档矛盾裁决，写入 spec §实测探针（替换「未实测」表述，注明日期）。若图片上传被拒（预期）确认 base64 路线；若意外接受，记录但不改本计划（file 源留待后续评估）。

- [ ] **Step 4: 检查点** — 向用户汇报实测结论与 CLEANUP_IDS；云资源清理须用户另行授权。

---

### Task 2: 契约 v10 与文档索引

**Files:**
- Modify: `docs/api-contract.md`（v9→v10）
- Modify: `AGENTS.md`（功能点文档表新增一行）

**Interfaces:**
- Produces: 契约 v10 文本，后续所有任务以此为准（字段名、限额、错误码、SSE data:null 规则）

- [ ] **Step 1: 更新 api-contract.md**

精确修改：
1. 标题节 `## 共同接口契约 v9` → `## 共同接口契约 v10`；说明段改为「v10 增加消息附件：messages 发送改 multipart/form-data，Message 新增 images；保留 v9 全部既有语义。旧日期实测记录不代表 v10 已验收。」
2. 对象节 `const message = ...` 示例改为：
```js
const message = { id: 'evt_demo', sessionId: 'sess_demo', role: 'assistant', text: '你好', images: [], createdAt: null };
```
并追加段落：「`images` 恒为数组，仅 user 消息可能非空，assistant 恒为 `[]`。元素 `{mediaType, sizeBytes, data}`：mediaType 为 image/png|jpeg|webp|gif 或 null（url/file 源未知类型），sizeBytes 为整数或 null，data 为 base64 字符串（云来源）或 null（缓存来源/SSE）。SSE `message.complete` 的 images data 一律 null（单帧 1MB 上限）；前端 upsert 按索引保留已知非 null data。纯图 user 消息 text 为空串，不再被历史过滤。」
3. HTTP 表 messages 行改为：
```
| POST `/api/sessions/:sessionId/messages` | multipart/form-data：`text`（≤20000字符，有附件可空）、`image` 部分（≤4个，PNG/JPEG/WebP/GIF，单个≤7.5MB）、`file` 部分（≤5个，文本白名单扩展名，单个≤4MB）；总量≤60MB | 202 `{sessionId,userMessage:Message}` | 仅空闲且无取消在途时发送；后端编排上传→挂载→发送；通用文件以 `[附件] 文件名 已挂载到 路径` 附注写入正文；202只是接收，按真实事件ID与SSE去重 |
```
4. 错误代码固定列表追加：`FILE_TOO_LARGE`(413)、`FILE_TYPE_UNSUPPORTED`(415)（插入 410 与 429 之间，保持状态码升序）。
5. SSE 表 `message.complete` 行处理列追加「images data 恒 null，真图来自 POST 响应与云历史」。
6. HTTP 表前写请求说明追加：「messages POST 为 multipart/form-data（不设 application/json），其余写请求仍 application/json；两者都须 X-QoderBot-Client: web。」

- [ ] **Step 2: AGENTS.md 功能点文档表新增行**

在「SSE 聊天与重连」行后插入：
```
| 文件上传 | 图片 base64 随消息、文本文件上传挂载、气泡渲染与缓存元数据 | [2026-11-29-file-upload.md](docs/features/2026-11-29-file-upload.md) |
```

- [ ] **Step 3: 一致性检查**

Run: `grep -n "v10\|FILE_TOO_LARGE\|images" docs/api-contract.md | head -20`
Expected: 上述各处均存在且无 v9 残留标题。

- [ ] **Step 4: 检查点** — 汇报文档变更（无代码测试）。

---

### Task 3: server 错误码、安全门 multipart 放行、测试 helper

**Files:**
- Modify: `server/errors.mjs:1-30`（DEFINITIONS）
- Modify: `server/security.mjs:45-48`（Content-Type 门）
- Modify: `server/test/helpers.mjs:68-79`（api() 支持 rawBody）
- Test: `server/test/multipart-gate.test.mjs`（新建）

**Interfaces:**
- Produces: `AppError('FILE_TOO_LARGE')`→413、`AppError('FILE_TYPE_UNSUPPORTED')`→415；security 门仅对 `POST /api/sessions/:id/messages` 放行 multipart；`api(origin, path, { rawBody, headers, ... })` rawBody 直传且不强制 JSON Content-Type（Task 4/7 测试用）

- [ ] **Step 1: 写失败测试**

```js
// server/test/multipart-gate.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSecurityMiddleware } from '../security.mjs';
import { AppError } from '../errors.mjs';

const run = (method, path, contentType) => {
  const middleware = createSecurityMiddleware({ allowedOrigins: ['http://localhost'] });
  let passed = null;
  const req = { method, path, headers: { origin: 'http://localhost', 'x-qoderbot-client': 'web', 'content-type': contentType } };
  middleware(req, {}, error => { passed = error ?? null; });
  return passed;
};
test('multipart 只放行 messages POST', () => {
  assert.equal(run('POST', '/api/sessions/sess_demo/messages', 'multipart/form-data; boundary=x'), null);
  assert.ok(run('POST', '/api/bots', 'multipart/form-data; boundary=x') instanceof AppError);
  assert.ok(run('POST', '/api/sessions/sess_demo/cancel', 'multipart/form-data; boundary=x') instanceof AppError);
  assert.ok(run('POST', '/api/sessions/sess_demo/messages', 'text/plain') instanceof AppError);
  assert.equal(run('POST', '/api/bots', 'application/json'), null);
});
test('新错误码映射固定状态', () => {
  assert.equal(new AppError('FILE_TOO_LARGE').status, 413);
  assert.equal(new AppError('FILE_TYPE_UNSUPPORTED').status, 415);
  assert.equal(new AppError('FILE_TOOLS_UNAVAILABLE').status, 409);
});
```

注意：先读 security.mjs 确认 createSecurityMiddleware 的实际导出名与 req 依赖字段（如 headers 大小写），按实际签名调整 req 构造；断言语义不变。

- [ ] **Step 2: 运行确认失败**

Run: `eval "$(fnm env --shell bash)" && fnm use 24.22.3 && npm --prefix server test 2>&1 | grep -A2 "multipart"`
Expected: FAIL（multipart 被拒 / 未知错误码回退 CLOUD_ERROR 502）

- [ ] **Step 3: 实现**

errors.mjs DEFINITIONS 在 `BOT_ARCHIVED: [410, ...]` 后加：
```js
FILE_TOOLS_UNAVAILABLE: [409, '该 Bot 不支持文件读取'],
FILE_TOO_LARGE: [413, '附件超过大小限制'],
FILE_TYPE_UNSUPPORTED: [415, '不支持的附件类型'],
```
（FILE_TOOLS_UNAVAILABLE 归入 409 组位置亦可，保持状态码分组清晰。）
security.mjs 将 L45-48 条件替换为：
```js
const contentType = req.headers['content-type'] ?? '';
const isJson = /^application\/json(?:\s*;|\s*$)/i.test(contentType);
const isMultipart = req.method === 'POST' && /^\/api\/sessions\/[^/]+\/messages\/?$/.test(req.path)
  && /^multipart\/form-data(?:\s*;|\s*$)/i.test(contentType);
if (!['GET', 'HEAD'].includes(req.method)
  && (req.headers['x-qoderbot-client'] !== 'web' || (!isJson && !isMultipart))) {
  return next(new AppError('INVALID_INPUT'));
}
```
helpers.mjs api()：签名加 `rawBody`；`rawBody !== undefined` 时 `init.body = rawBody` 且不设 Content-Type（FormData 由 fetch 生成 boundary，字符串/Buffer 由调用方经 headers 传入）；否则维持 JSON.stringify(body) 与 application/json。

- [ ] **Step 4: 运行确认通过 + 全量**

Run: `npm --prefix server test`
Expected: 新测试 PASS，既有 378 测试不受影响（JSON 路径不变）。

- [ ] **Step 5: 检查点** — 汇报。

---

### Task 4: server multipart 解析与附件校验模块

**Files:**
- Create: `server/multipart.mjs`
- Create: `server/attachments.mjs`
- Modify: `server/package.json`（新增 busboy 依赖）
- Test: `server/test/attachments.test.mjs`（新建）

**Interfaces:**
- Consumes: Task 3 错误码
- Produces:
  - `parseMessageMultipart(req) → Promise<{text: string|null, images: [{buffer, filename, mimeType, truncated}], files: [同形状]}>`（text 字段缺失为 null；超限抛 AppError）
  - `validateAndBuild(parsed) → {text: string, images: [{buffer, mediaType, filename}], files: [{buffer, filename, mimeType}]}`（抛 INVALID_INPUT/FILE_TOO_LARGE/FILE_TYPE_UNSUPPORTED）
  - `fileNote(filename, mountPath) → string`（`\n\n[附件] ${清洗文件名} 已挂载到 ${mountPath}`）
  - `buildContent({text, images}, notes) → content块数组`（text 非空先 text 块，后 image base64 块）
  - `IMAGE_MEDIA_TYPES = ['image/png','image/jpeg','image/webp','image/gif']`

- [ ] **Step 1: 安装依赖**

Run: `npm --prefix server install busboy`
Expected: server/package.json dependencies 出现 busboy，锁文件更新；只动 server。

- [ ] **Step 2: 写失败测试**

```js
// server/test/attachments.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { parseMessageMultipart } from '../multipart.mjs';
import { validateAndBuild, fileNote, buildContent } from '../attachments.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
export function buildMultipart(parts) { // 也供 Task 7 集成测试 import
  const boundary = '----qoderbot-test-boundary';
  const chunks = [];
  for (const part of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\n`));
    if (part.field === 'text') {
      chunks.push(Buffer.from(`Content-Disposition: form-data; name="text"\r\n\r\n${part.value}\r\n`));
    } else {
      chunks.push(Buffer.from(`Content-Disposition: form-data; name="${part.field}"; filename="${part.filename}"\r\nContent-Type: ${part.type}\r\n\r\n`));
      chunks.push(part.buffer, Buffer.from('\r\n'));
    }
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { body: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` };
}
const parse = parts => {
  const { body, contentType } = buildMultipart(parts);
  const req = new PassThrough();
  req.headers = { 'content-type': contentType };
  const promise = parseMessageMultipart(req);
  req.end(body);
  return promise;
};
test('解析 text 与 image/file 部分', async () => {
  const parsed = await parse([
    { field: 'text', value: '看看' },
    { field: 'image', filename: 'a.png', type: 'image/png', buffer: PNG },
    { field: 'file', filename: 'n.md', type: 'text/markdown', buffer: Buffer.from('# hi') },
  ]);
  assert.equal(parsed.text, '看看');
  assert.equal(parsed.images.length, 1);
  assert.equal(parsed.files.length, 1);
});
test('魔数校验拒绝伪装图片', async () => {
  const parsed = await parse([{ field: 'text', value: 'x' }, { field: 'image', filename: 'evil.png', type: 'image/png', buffer: Buffer.from('MZ exe bytes') }]);
  assert.throws(() => validateAndBuild(parsed), { code: 'FILE_TYPE_UNSUPPORTED' });
});
test('扩展名白名单拒绝可执行文件，接受 PDF', async () => {
  const parsed = await parse([{ field: 'text', value: 'x' }, { field: 'file', filename: 'a.exe', type: 'application/octet-stream', buffer: Buffer.from('MZ') }]);
  assert.throws(() => validateAndBuild(parsed), { code: 'FILE_TYPE_UNSUPPORTED' });
  const pdf = await parse([{ field: 'text', value: 'x' }, { field: 'file', filename: 'doc.pdf', type: 'application/pdf', buffer: Buffer.from('%PDF-1.4') }]);
  assert.equal(validateAndBuild(pdf).files.length, 1);
});
test('file 超 20MB 拒绝（解析层截断标记）', async () => {
  const parsed = await parse([{ field: 'text', value: 'x' }, { field: 'file', filename: 'big.md', type: 'text/markdown', buffer: Buffer.alloc(20 * 1024 * 1024 + 1, 0x61) }]);
  assert.throws(() => validateAndBuild(parsed), { code: 'FILE_TOO_LARGE' });
});
test('空文本无附件拒绝，纯图允许', async () => {
  assert.throws(() => validateAndBuild({ text: '  ', images: [], files: [] }), { code: 'INVALID_INPUT' });
  const ok = validateAndBuild({ text: '', images: [{ buffer: PNG, filename: 'a.png', mimeType: 'image/png', truncated: false }], files: [] });
  assert.equal(ok.images[0].mediaType, 'image/png');
});
test('数量上限', async () => {
  const image = { buffer: PNG, filename: 'a.png', mimeType: 'image/png', truncated: false };
  assert.throws(() => validateAndBuild({ text: 'x', images: Array(5).fill(image), files: [] }), { code: 'INVALID_INPUT' });
});
test('附注与 content 组装', () => {
  assert.equal(fileNote('n.md', '/mnt/session/uploads/file_1'), '\n\n[附件] n.md 已挂载到 /mnt/session/uploads/file_1');
  const content = buildContent({ text: '读文件', images: [{ buffer: PNG, mediaType: 'image/png' }] }, [fileNote('n.md', '/m/n.md')]);
  assert.equal(content[0].type, 'text');
  assert.ok(content[0].text.includes('[附件] n.md'));
  assert.deepEqual(content[1], { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG.toString('base64') } });
});
```

- [ ] **Step 3: 运行确认失败**

Run: `npm --prefix server test 2>&1 | grep -A2 attachments`
Expected: FAIL（模块不存在）

- [ ] **Step 4: 实现 multipart.mjs**

```js
import busboy from 'busboy';
import { AppError } from './errors.mjs';

const IMAGE_MAX = 7.5 * 1024 * 1024;
const FILE_MAX = 20 * 1024 * 1024;
const TOTAL_MAX = 100 * 1024 * 1024;

export function parseMessageMultipart(req) {
  return new Promise((resolve, reject) => {
    let parser;
    try { parser = busboy({ headers: req.headers, limits: { fileSize: FILE_MAX, files: 9, fields: 5, parts: 20 } }); }
    catch { reject(new AppError('INVALID_INPUT')); return; }
    const out = { text: null, images: [], files: [] };
    let total = 0, error = null, open = 0, done = false;
    const finish = () => { if (!done) { done = true; error ? reject(error) : resolve(out); } };
    const fail = code => { if (!error) { error = new AppError(code); req.unpipe(parser); finish(); } };
    parser.on('field', (name, value) => {
      if (name !== 'text') return;
      if (out.text !== null) fail('INVALID_INPUT'); else out.text = value;
    });
    parser.on('file', (name, stream, info) => {
      if (name !== 'image' && name !== 'file') { stream.resume(); return; }
      const chunks = []; let truncated = false;
      open++;
      stream.on('data', chunk => {
        total += chunk.length;
        if (total > TOTAL_MAX) { fail('FILE_TOO_LARGE'); stream.resume(); return; }
        if (!error) chunks.push(chunk);
      });
      stream.on('limit', () => { truncated = true; });
      stream.on('error', () => fail('INVALID_INPUT'));
      stream.on('end', () => {
        open--;
        if (!error) out[name === 'image' ? 'images' : 'files'].push({ buffer: Buffer.concat(chunks), filename: info.filename, mimeType: info.mimeType, truncated });
      });
    });
    parser.on('error', () => fail('INVALID_INPUT'));
    parser.on('close', finish);
    req.pipe(parser);
  });
}
```

- [ ] **Step 5: 实现 attachments.mjs**

```js
import { AppError } from './errors.mjs';

export const IMAGE_MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const IMAGE_MAX = 7.5 * 1024 * 1024;
const EXTENSIONS = new Set(['txt','md','csv','json','xml','yaml','yml','toml','ini','conf','cfg','env','log','html','htm','css','scss','less','js','jsx','ts','tsx','vue','svelte','py','go','rs','java','kt','scala','c','cpp','cc','h','hpp','rb','php','swift','r','lua','pl','sh','bash','zsh','fish','ps1','sql','graphql','gql','proto','dockerfile','makefile','gitignore','editorconfig','eslintrc','prettierrc','tex','rst','adoc','org','svg','pdf','doc','docx','xls','xlsx','ppt','pptx','zip','tar','gz','7z','rar','mp3','wav','m4a','flac','ogg','mp4','mov','avi','mkv','webm','epub']);
const EXTENSIONLESS = new Set(['dockerfile','makefile','gemfile','rakefile','procfile','vagrantfile','justfile','brewfile']);

function detectImageType(buffer) {
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'image/png';
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= 6 && buffer.subarray(0, 6).toString('latin1') === 'GIF89a' || buffer.length >= 6 && buffer.subarray(0, 6).toString('latin1') === 'GIF87a') return 'image/gif';
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString('latin1') === 'RIFF' && buffer.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}
const cleanName = name => String(name).replace(/[\u0000-\u001f\u007f]/g, '_').slice(0, 255);

export function validateAndBuild(parsed) {
  if (parsed.text === null || typeof parsed.text !== 'string') throw new AppError('INVALID_INPUT');
  const text = parsed.text.trim();
  if ([...text].length > 20000) throw new AppError('INVALID_INPUT');
  if (parsed.images.length > 4 || parsed.files.length > 5) throw new AppError('INVALID_INPUT');
  if (!text && !parsed.images.length && !parsed.files.length) throw new AppError('INVALID_INPUT');
  const images = parsed.images.map(image => {
    if (image.truncated || image.buffer.length > IMAGE_MAX) throw new AppError('FILE_TOO_LARGE');
    const mediaType = detectImageType(image.buffer);
    if (!mediaType) throw new AppError('FILE_TYPE_UNSUPPORTED');
    return { buffer: image.buffer, mediaType, filename: cleanName(image.filename) };
  });
  const files = parsed.files.map(file => {
    if (file.truncated) throw new AppError('FILE_TOO_LARGE');
    const base = String(file.filename).split(/[\\/]/).pop().toLowerCase();
    const ext = base.includes('.') ? base.slice(base.lastIndexOf('.') + 1) : base;
    if (!EXTENSIONS.has(ext) && !EXTENSIONLESS.has(base)) throw new AppError('FILE_TYPE_UNSUPPORTED');
    return { buffer: file.buffer, filename: cleanName(file.filename), mimeType: file.mimeType };
  });
  return { text, images, files };
}
export const fileNote = (filename, mountPath) => `\n\n[附件] ${cleanName(filename)} 已挂载到 ${mountPath}`;
export function buildContent({ text, images }, notes) {
  const fullText = text + notes.join('');
  const content = [];
  if (fullText.trim()) content.push({ type: 'text', text: fullText.trim() ? (text ? fullText : fullText.replace(/^\n\n/, '')) : fullText });
  for (const image of images) content.push({ type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.buffer.toString('base64') } });
  if (!content.length) throw new AppError('INVALID_INPUT');
  return content;
}
```

- [ ] **Step 6: 运行确认通过 + 全量**

Run: `npm --prefix server test`
Expected: attachments 测试全 PASS，既有测试不变。

- [ ] **Step 7: 检查点** — 汇报。

---

### Task 5: qca-client 上传/挂载/内容发送 + mockCloud 路由

**Files:**
- Modify: `server/qca-client.mjs`（request 支持 formData/timeoutMs；httpError file 资源；新增 uploadFile/addSessionResource；sendMessage 改 content）
- Modify: `server/session-service.mjs:70`（欢迎语调用适配新签名）
- Modify: `server/test/helpers.mjs`（mockCloud 新增 POST /files 与 POST /sessions/:id/resources）
- Test: `server/test/file-upload-client.test.mjs`（新建）

**Interfaces:**
- Consumes: Task 3 错误码
- Produces:
  - `client.uploadFile(buffer, filename, mimeType) → Promise<File对象>`（multipart，120s 超时；失败 CLOUD_ERROR/PAT_INVALID 等，无 unknown 映射）
  - `client.addSessionResource(sessionId, fileId) → Promise<{id, type:'file', file_id, mount_path, ...}>`（默认挂载路径，120s）
  - `client.sendMessage(sessionId, content)`（content 为块数组，直接透传）
  - mockCloud：`state.files` Map；上传返回 file_ 对象；挂载写 session.resources，重复 409

- [ ] **Step 1: 写失败测试**

```js
// server/test/file-upload-client.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createQcaClient } from '../qca-client.mjs';

const ok = body => ({ ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), json: async () => body });
test('uploadFile 发 multipart 且不带 JSON content-type', async () => {
  let seen;
  const client = createQcaClient({ pat: 't', fetchImpl: async (url, init) => { seen = { url, init }; return ok({ id: 'file_1', filename: 'n.md', size_bytes: 4 }); } });
  const file = await client.uploadFile(Buffer.from('# hi'), 'n.md', 'text/markdown');
  assert.equal(file.id, 'file_1');
  assert.equal(seen.url, 'https://api.qoder.com/api/v1/cloud/files');
  assert.ok(seen.init.body instanceof FormData);
  assert.equal(seen.init.headers.get('content-type'), null); // fetch 自动设 boundary
});
test('addSessionResource 只传 type/file_id', async () => {
  let seen;
  const client = createQcaClient({ pat: 't', fetchImpl: async (url, init) => { seen = { url, body: JSON.parse(init.body) }; return ok({ id: 'sesr_1', mount_path: '/mnt/session/uploads/file_1' }); } });
  const resource = await client.addSessionResource('sess_1', 'file_1');
  assert.equal(resource.mount_path, '/mnt/session/uploads/file_1');
  assert.deepEqual(seen.body, { type: 'file', file_id: 'file_1' });
});
test('sendMessage 透传 content 块', async () => {
  let seen;
  const client = createQcaClient({ pat: 't', fetchImpl: async (url, init) => { seen = JSON.parse(init.body); return ok({ data: [] }); } });
  const content = [{ type: 'text', text: 'hi' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AA==' } }];
  await client.sendMessage('sess_1', content);
  assert.deepEqual(seen.events[0].content, content);
});
test('上传 5xx 为可重试 CLOUD_ERROR 而非 unknown', async () => {
  const client = createQcaClient({ pat: 't', fetchImpl: async () => ({ ok: false, status: 503, headers: new Headers(), body: null }) });
  await assert.rejects(client.uploadFile(Buffer.from('x'), 'n.md', 'text/markdown'), { code: 'CLOUD_ERROR', retryable: true });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npm --prefix server test 2>&1 | grep -A2 "file-upload-client"`
Expected: FAIL（方法不存在）

- [ ] **Step 3: 实现 qca-client 扩展**

request() 签名解构加 `formData, timeoutMs: perRequestTimeout`；定时器用 `perRequestTimeout ?? timeoutMs`；body 分支：
```js
if (input !== undefined) { headers.set('content-type', 'application/json'); init.body = JSON.stringify(input); }
else if (formData !== undefined) init.body = formData;
```
httpError 404 分支加 `resource === 'file' ? 'CLOUD_ERROR'`（在 environment 兜底前）。返回对象新增/修改：
```js
uploadFile: async (buffer, filename, mimeType) => {
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: mimeType }), filename);
  form.append('name', filename);
  return request('/files', { operation: 'uploadFile', resource: 'file', method: 'POST', formData: form, timeoutMs: 120000 });
},
addSessionResource: async (sessionId, fileId) => request('/sessions/' + segment(sessionId) + '/resources',
  { operation: 'addSessionResource', resource: 'session', method: 'POST', input: { type: 'file', file_id: fileId }, timeoutMs: 120000 }),
sendMessage: async (sessionId, content) => request('/sessions/' + segment(sessionId) + '/events', {
  operation: 'sendMessage', resource: 'session', method: 'POST', input: { events: [{ type: 'user.message', content }] } }),
```
session-service.mjs:70 改 `context.client.sendMessage(session.id, [{ type: 'text', text: prompt.text }])`。
unknownCode 不加 uploadFile/addSessionResource（发送前失败=明确拒绝）。

- [ ] **Step 4: mockCloud 新增路由**（helpers.mjs，在 events 路由附近）

```js
// state 初始化加 files: new Map(), fileSeq: 0, resourceSeq: 0
if (method === 'POST' && path === '/files') {
  const form = await request.formData();
  const file = form.get('file');
  const id = `file_${++state.fileSeq}`;
  const record = { id, type: 'file', filename: form.get('name') || file.name, mime_type: file.type, size_bytes: file.size, downloadable: false, scope: null, metadata: {}, created_at: '2026-11-29T00:00:00Z' };
  state.files.set(id, record);
  return json(record);
}
const resourceMatch = path.match(/^\/sessions\/([^/]+)\/resources$/);
if (method === 'POST' && resourceMatch) {
  const session = state.sessions.get(resourceMatch[1]);
  if (!session) return json({ error: { type: 'not_found_error' } }, 404);
  const body = await request.json();
  const file = state.files.get(body.file_id);
  if (body.type !== 'file' || !file) return json({ error: { type: 'invalid_request_error' } }, 400);
  if (session.resources.some(r => r.file_id === body.file_id)) return json({ error: { type: 'invalid_request_error', message: 'already attached' } }, 409);
  const resource = { id: `sesr_${++state.resourceSeq}`, type: 'file', file_id: body.file_id, mount_path: body.mount_path || `/mnt/session/uploads/${body.file_id}`, created_at: '2026-11-29T00:00:00Z', updated_at: '2026-11-29T00:00:00Z' };
  session.resources.push(resource);
  return json(resource);
}
```
按 helpers.mjs 实际 json()/request 形态适配（json 助手签名、body 读取方式与现有路由一致）。

- [ ] **Step 5: 运行确认通过 + 全量**

Run: `npm --prefix server test`
Expected: 新测试 PASS；既有发送/欢迎测试因签名适配仍 PASS（mockCloud events 路由已透传 content）。

- [ ] **Step 6: 检查点** — 汇报。

---

### Task 6: normalizeMessage images、缓存投影、SSE data 置 null

**Files:**
- Modify: `server/sync-service.mjs:50-61`（normalizeMessage）
- Modify: `server/cache-store.mjs:34-40`（projectMessage）及 PAGE_PROJECTORS 相关投影
- Modify: `server/sse.mjs:130-132`（message.complete 写出）
- Modify: `server/test/sessions.test.mjs:76-80`（image-only 过滤断言改为占位保留）
- Test: `server/test/message-images.test.mjs`（新建）

**Interfaces:**
- Consumes: Task 5 sendMessage content
- Produces: Message 形状 `{id, sessionId, role, text, images, createdAt}`；images 元素 `{mediaType, sizeBytes, data}`；缓存读出 data 恒 null；SSE complete images data 恒 null；纯图 user 消息 text='' 保留

- [ ] **Step 1: 写失败测试**

```js
// server/test/message-images.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeMessage } from '../sync-service.mjs';
import { normalizeCloudFrame } from '../sse.mjs';

const PNG_DATA = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
test('user base64 图片提取元数据与 data', () => {
  const message = normalizeMessage({ id: 'evt_1', type: 'user.message', content: [
    { type: 'text', text: '看图' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG_DATA } }] }, 'sess_1');
  assert.equal(message.text, '看图');
  assert.equal(message.images[0].mediaType, 'image/png');
  assert.equal(message.images[0].data, PNG_DATA);
  assert.ok(Number.isSafeInteger(message.images[0].sizeBytes));
});
test('纯图 user 消息保留，text 空串', () => {
  const message = normalizeMessage({ id: 'evt_2', type: 'user.message', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG_DATA } }] }, 'sess_1');
  assert.equal(message.text, '');
  assert.equal(message.images.length, 1);
});
test('url/file 源图片为占位元数据', () => {
  const message = normalizeMessage({ id: 'evt_3', type: 'user.message', content: [{ type: 'image', source: { type: 'url', url: 'https://x/i.png' } }] }, 'sess_1');
  assert.deepEqual(message.images, [{ mediaType: null, sizeBytes: null, data: null }]);
});
test('assistant 消息 images 恒空', () => {
  const message = normalizeMessage({ id: 'evt_4', type: 'agent.message', content: [{ type: 'text', text: 'hi' }] }, 'sess_1');
  assert.deepEqual(message.images, []);
});
test('SSE complete 帧 images data 置 null', () => {
  const frame = normalizeCloudFrame({ id: 'evt_5', data: JSON.stringify({ id: 'evt_5', type: 'user.message', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG_DATA } }] }) }, 'sess_1');
  assert.equal(frame.event.message.images[0].data, null);
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npm --prefix server test 2>&1 | grep -A2 "message-images"`
Expected: FAIL（images  undefined / 纯图返回 null）

- [ ] **Step 3: 实现 normalizeMessage**

替换 sync-service.mjs L50-61：
```js
export function normalizeMessage(event, sessionId) {
  if (!['user.message', 'agent.message'].includes(event?.type)) return null;
  if (typeof event.id !== 'string' || !event.id || !Array.isArray(event.content)) throw new AppError('CLOUD_ERROR');
  if (event.content.some(block => block === null || typeof block !== 'object' || Array.isArray(block)
    || typeof block.type !== 'string' || !block.type.trim())) throw new AppError('CLOUD_ERROR');
  const role = event.type === 'user.message' ? 'user' : 'assistant';
  const blocks = event.content.filter(block => block.type === 'text');
  if (blocks.some(block => typeof block.text !== 'string')) throw new AppError('CLOUD_ERROR');
  const images = [];
  if (role === 'user') for (const block of event.content) {
    if (block.type !== 'image') continue;
    const source = block.source;
    if (source === null || typeof source !== 'object' || Array.isArray(source)) throw new AppError('CLOUD_ERROR');
    if (source.type === 'base64') {
      if (typeof source.data !== 'string' || typeof source.media_type !== 'string') throw new AppError('CLOUD_ERROR');
      images.push({ mediaType: source.media_type, sizeBytes: Math.floor(source.data.length * 3 / 4), data: source.data });
    } else if (source.type === 'url' || source.type === 'file') {
      images.push({ mediaType: null, sizeBytes: null, data: null });
    } else throw new AppError('CLOUD_ERROR');
  }
  if (!blocks.length && !images.length) return null;
  return { id: event.id, sessionId, role, text: blocks.map(block => block.text).join(''), images,
    createdAt: typeof event.processed_at === 'string' && Number.isFinite(Date.parse(event.processed_at)) ? event.processed_at : null };
}
```

- [ ] **Step 4: 缓存投影与 SSE**

cache-store.mjs projectMessage 输出加：
```js
images: Array.isArray(value.images) ? value.images.map(image => ({
  mediaType: typeof image?.mediaType === 'string' ? image.mediaType : null,
  sizeBytes: Number.isSafeInteger(image?.sizeBytes) ? image.sizeBytes : null,
  data: null,
})) : [],
```
检查 PAGE_PROJECTORS 的 projectItems/projectPageMessage：凡经 projectMessage 的自动生效；若有独立白名单字段列表，加入 images。用测试验证：upsertMessages 带 data 的消息 → listMessages 读出 data:null；savePage/readPage 历史页同样剥离。
sse.mjs L131-132 改：
```js
const message = normalizeMessage(raw, sessionId);
if (message) return wrap({ type: 'message.complete', message: { ...message, images: message.images.map(image => ({ ...image, data: null })) } }, id);
```

- [ ] **Step 5: 更新既有 image 过滤测试**

sessions.test.mjs L76-80：原断言 image-only（url 源）被历史过滤 → 改为断言该消息保留且 `images` 为 `[{mediaType:null,sizeBytes:null,data:null}]`、text 空串。测试名同步改为「url 源图片消息保留为占位」。

- [ ] **Step 6: 运行确认通过 + 全量**

Run: `npm --prefix server test`
Expected: 全 PASS（含缓存剥离新断言、既有欢迎/SSE 测试）。

- [ ] **Step 7: 检查点** — 汇报。

---

### Task 7: 发送编排与 multipart 路由（后端集成）

**Files:**
- Modify: `server/routes/sessions.mjs:13-16`
- Modify: `server/session-service.mjs:235-273`（sendMessage）
- Modify: `server/bot-format.mjs:116`（新建 Bot tools 改全内置工具集）
- Modify: `server/attachments.mjs`（新增 hasFileTools 导出）
- Modify: `server/test/helpers.mjs`（cloudSession fixture 的 agent 快照加 tools；import buildMultipart 或内联等价构造）
- Test: `server/test/file-upload-send.test.mjs`（新建）

**Interfaces:**
- Consumes: Task 4 parseMessageMultipart/validateAndBuild/fileNote/buildContent；Task 5 client 三方法；Task 6 normalizeMessage
- Produces: 完整 multipart 发送链路；`sessionService.sendMessage(context, id, parsed)` 接收解析对象

- [ ] **Step 1: 写失败测试**

```js
// server/test/file-upload-send.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { api, withApp, mockCloud } from './helpers.mjs';
import { buildMultipart } from './attachments.test.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const connect = async origin => (await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } })).data.revision;
const send = (origin, revision, parts) => {
  const { body, contentType } = buildMultipart(parts);
  return api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', rawBody: body, revision, headers: { 'Content-Type': contentType } });
};
test('纯文本 multipart 发送 202', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await send(origin, revision, [{ field: 'text', value: '你好' }]);
    assert.equal(result.status, 202);
    assert.deepEqual(result.data.userMessage.images, []);
  });
});
test('图片发送：content 含 base64 块，响应带 data，缓存仅元数据', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const result = await send(origin, revision, [{ field: 'text', value: '看图' }, { field: 'image', filename: 'a.png', type: 'image/png', buffer: PNG }]);
    assert.equal(result.status, 202);
    assert.equal(result.data.userMessage.images[0].data, PNG.toString('base64'));
    const cached = app.locals.configStore.snapshot().cache.listMessages('sess_demo');
    assert.equal(cached[0].images[0].data, null);
    assert.equal(cached[0].images[0].mediaType, 'image/png');
  });
});
test('文件发送：先上传挂载后发送，附注入正文', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await send(origin, revision, [{ field: 'text', value: '读文件' }, { field: 'file', filename: 'n.md', type: 'text/markdown', buffer: Buffer.from('# hi') }]);
    assert.equal(result.status, 202);
    assert.ok(result.data.userMessage.text.includes('[附件] n.md 已挂载到 /mnt/session/uploads/file_1'));
    const paths = cloud.calls.map(call => call.method + ' ' + call.path);
    assert.ok(paths.indexOf('POST /files') < paths.findIndex(p => p.endsWith('/events')));
    assert.ok(paths.some(p => p.endsWith('/resources')));
  });
});
test('伪装图片 415 且零云调用', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await send(origin, revision, [{ field: 'text', value: 'x' }, { field: 'image', filename: 'evil.png', type: 'image/png', buffer: Buffer.from('MZ') }]);
    assert.equal(result.status, 415);
    assert.equal(result.data.error.code, 'FILE_TYPE_UNSUPPORTED');
    assert.equal(cloud.calls.filter(c => c.method === 'POST').length, 0);
  });
});
test('上传失败为明确拒绝，不发送消息', async () => {
  const cloud = mockCloud();
  cloud.hooks.set('POST /files', () => cloud.json({ error: { type: 'api_error' } }, 503));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await send(origin, revision, [{ field: 'text', value: 'x' }, { field: 'file', filename: 'n.md', type: 'text/markdown', buffer: Buffer.from('hi') }]);
    assert.equal(result.status, 502);
    assert.equal(result.data.error.code, 'CLOUD_ERROR');
    assert.equal(cloud.calls.filter(c => c.path.endsWith('/events')).length, 0);
  });
});
test('发送未知不重发，缓存为空', async () => {
  const cloud = mockCloud();
  cloud.hooks.set('POST /sessions/sess_demo/events', () => { throw new Error('network'); });
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const result = await send(origin, revision, [{ field: 'text', value: 'x' }, { field: 'image', filename: 'a.png', type: 'image/png', buffer: PNG }]);
    assert.equal(result.data.error.code, 'SEND_OUTCOME_UNKNOWN');
    assert.equal(app.locals.configStore.snapshot().cache.listMessages('sess_demo').length, 0);
  });
});
test('旧 Bot 无文件工具：发文件 409，发图片仍 202', async () => {
  const cloud = mockCloud();
  cloud.hooks.set('GET /sessions/sess_demo', () => cloud.json({ ...cloudSession(), agent: { tools: [] } }));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const fileResult = await send(origin, revision, [{ field: 'text', value: 'x' }, { field: 'file', filename: 'n.md', type: 'text/markdown', buffer: Buffer.from('hi') }]);
    assert.equal(fileResult.status, 409);
    assert.equal(fileResult.data.error.code, 'FILE_TOOLS_UNAVAILABLE');
    assert.equal(cloud.calls.filter(c => c.method === 'POST' && c.path === '/files').length, 0);
    const imageResult = await send(origin, revision, [{ field: 'text', value: 'x' }, { field: 'image', filename: 'a.png', type: 'image/png', buffer: PNG }]);
    assert.equal(imageResult.status, 202);
  });
});
test('空文本无附件 400；超量图片 400', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    assert.equal((await send(origin, revision, [{ field: 'text', value: '  ' }])).status, 400);
    const image = { field: 'image', filename: 'a.png', type: 'image/png', buffer: PNG };
    assert.equal((await send(origin, revision, [{ field: 'text', value: 'x' }, ...Array(5).fill(image)])).status, 400);
  });
});
```

按 helpers.mjs 实际 cloud.json/withApp 签名适配（json 助手可能名为 json(body, status)）；mockCloud events 路由需回显 image 块（现成透传 body.events[0]，已满足）。

- [ ] **Step 2: 运行确认失败**

Run: `npm --prefix server test 2>&1 | grep -A2 "file-upload-send"`
Expected: FAIL（路由仍 validateObject(req.body) → 400）

- [ ] **Step 3: 实现路由**

routes/sessions.mjs POST messages 替换为：
```js
router.post('/:sessionId/messages', business, async (req, res) => {
  const { parseMessageMultipart } = await import('../multipart.mjs');
  const parsed = await parseMessageMultipart(req);
  res.status(202).json(await sessionService.sendMessage(req.context, req.params.sessionId, parsed));
});
```
移除该路由对 validateObject 的使用（其余路由不动）。

- [ ] **Step 4: 实现编排**

session-service.mjs sendMessage 替换 L235-273 主体（守卫结构保持）：
```js
const sendMessage = async (context, id, input) => {
  const prepared = validateAndBuild(input);
  const control = controlFor(context, id);
  if (control.sending || control.cancel?.phase === 'pending' || control.cancel?.phase === 'unknown') throw new AppError('SESSION_BUSY');
  const sending = {};
  control.sending = sending;
  let releaseReservation;
  try {
    let indexed;
    try { indexed = context.cache.readSession(id); } catch { context.cacheWarning?.(); }
    releaseReservation = botService.reserveSession(context, id, indexed?.botId);
    const state = await getRawSession(context, id);
    if (control.cancel || state.raw.status !== 'idle' || state.session.archived
      || (state.session.welcome && state.session.welcome.status !== 'sent')) throw new AppError('SESSION_BUSY');
    releaseReservation();
    releaseReservation = null;
    return await botService.withBotMutation(context, state.session.botId, async () => {
      const botGeneration = cacheGeneration(context);
      const { raw, session, bot } = await getRawSession(context, id);
      if (raw.status !== 'idle' || session.archived || control.cancel
        || (session.welcome && session.welcome.status !== 'sent')) throw new AppError('SESSION_BUSY');
      const notes = [];
      if (prepared.files.length && !hasFileTools(raw.agent?.tools)) throw new AppError('FILE_TOOLS_UNAVAILABLE');
      for (const file of prepared.files) {
        const uploaded = await context.client.uploadFile(file.buffer, file.filename, file.mimeType);
        assertCurrent(context);
        if (typeof uploaded?.id !== 'string' || !uploaded.id) throw new AppError('CLOUD_ERROR');
        const resource = await context.client.addSessionResource(id, uploaded.id);
        assertCurrent(context);
        if (typeof resource?.mount_path !== 'string' || !resource.mount_path) throw new AppError('CLOUD_ERROR');
        notes.push(fileNote(uploaded.filename || file.filename, resource.mount_path));
      }
      const accepted = await context.client.sendMessage(id, buildContent(prepared, notes));
      assertCurrent(context);
      if (!Array.isArray(accepted?.data)) throw new AppError('SEND_OUTCOME_UNKNOWN');
      let userMessage;
      try { userMessage = accepted.data.map(event => normalizeMessage(event, id)).find(message => message?.role === 'user'); }
      catch { throw new AppError('SEND_OUTCOME_UNKNOWN'); }
      if (!userMessage) throw new AppError('SEND_OUTCOME_UNKNOWN');
      try {
        saveSession(context.cache, session, bot, botGeneration);
        context.cache.upsertMessages(id, [userMessage]);
      } catch { context.cacheWarning?.(); }
      return { sessionId: id, userMessage };
    });
  } finally { releaseReservation?.(); if (control.sending === sending) control.sending = false; }
};
```
顶部 import 加 `import { validateAndBuild, fileNote, buildContent, hasFileTools } from './attachments.mjs';`。欢迎语路径（L70）已在 Task 5 适配。

attachments.mjs 新增导出：
```js
export const hasFileTools = tools => Array.isArray(tools) && tools.some(tool => tool?.type === 'agent_toolset_20260401'
  && (!Array.isArray(tool.enabled_tools) || tool.enabled_tools.length === 0 || tool.enabled_tools.includes('Read')));
```
bot-format.mjs:116 `tools: []` 改 `tools: [{ type: 'agent_toolset_20260401' }]`（省略 enabled_tools=全部内置工具，实测确认）。既有 Bot 创建测试断言 tools=[] 的同步更新。
helpers.mjs cloudSession() 的 agent 快照加 `tools: [{ type: 'agent_toolset_20260401' }]`（新 Bot 默认形态）；旧 Bot 拒绝测试用 hooks 覆写 getSession 返回 tools: []。

- [ ] **Step 5: 运行确认通过 + 全量**

Run: `npm --prefix server test`
Expected: 全 PASS。既有 JSON 发送测试（sessions.test.mjs 等）需同步改为 multipart 构造（用 buildMultipart）——这是契约 v10 的预期破坏，逐个更新而非兼容分支。

- [ ] **Step 6: 检查点** — 汇报后端完成。

---

### Task 8: web api FormData、chat-state 附件与 images 合并、SSE 校验

**Files:**
- Modify: `web/src/api.js:70-81`（FormData 分支）及 messages 文案表（L1-30）
- Modify: `web/src/chat-state.js`（initialChatState、attachments.changed、send.accepted、upsert 合并、cancel.confirmed）
- Modify: `web/src/sse.js:59-63`（checkedEvent images 校验）
- Test: `web/src/test/chat-state.test.js`、`web/src/test/api.test.js`（追加用例）

**Interfaces:**
- Consumes: 契约 v10 Message.images
- Produces: `apiRequest(path, {body: FormData})` 直传；state.attachments 数组；`attachments.changed` action；upsert 保留已知 image data；checkedEvent 接受合法 images

- [ ] **Step 1: 写失败测试**

chat-state.test.js 追加：
```js
import { chatReducer, initialChatState } from '../chat-state.js';
test('attachments.changed 与 send.accepted 清空', () => {
  const attachment = { id: 'a1', kind: 'image', name: 'a.png' };
  let state = chatReducer(initialChatState, { type: 'attachments.changed', attachments: [attachment] });
  assert.deepEqual(state.attachments, [attachment]);
  state = chatReducer({ ...state, draft: '看图' }, { type: 'send.accepted', message: { id: 'evt_1', role: 'user', text: '看图', images: [] }, draft: '看图' });
  assert.deepEqual(state.attachments, []);
  assert.equal(state.draft, '');
});
test('upsert 保留已知 image data，不被 null 覆盖', () => {
  const withData = { id: 'evt_1', role: 'user', text: '', images: [{ mediaType: 'image/png', sizeBytes: 68, data: 'AA==' }] };
  const fromSse = { ...withData, images: [{ mediaType: 'image/png', sizeBytes: 68, data: null }] };
  let state = chatReducer(initialChatState, { type: 'stream.event', payload: { event: { type: 'message.complete', message: withData }, frameId: 'evt_1' } });
  state = chatReducer(state, { type: 'stream.event', payload: { event: { type: 'message.complete', message: fromSse }, frameId: 'evt_1' } });
  assert.equal(state.messages.find(m => m.id === 'evt_1').images[0].data, 'AA==');
});
```
（stream.event 的 payload 形状按 chat-state.js L111-115 实际结构调整；若 reducer 直接收 event 则去掉 payload 包装。）
api.test.js 追加：FormData body 时 fetch 收到的 body 即 FormData 实例且 headers 无 Content-Type（vi.stubGlobal fetch 捕获）。

- [ ] **Step 2: 运行确认失败**

Run: `eval "$(fnm env --shell bash)" && fnm use 24.22.3 && npm --prefix web test -- --run 2>&1 | grep -B1 -A3 "attachments\|FormData"`
Expected: FAIL

- [ ] **Step 3: 实现**

api.js apiRequest：
```js
const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
if (method.toUpperCase() !== 'GET' && method.toUpperCase() !== 'HEAD') {
  if (!isForm) headers.set('Content-Type', 'application/json');
  headers.set('X-QoderBot-Client', 'web');
}
// fetch init:
body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
```
messages 表加 `FILE_TOO_LARGE: '附件超过大小限制'`、`FILE_TYPE_UNSUPPORTED: '不支持的附件类型'`、`FILE_TOOLS_UNAVAILABLE: '该 Bot 不支持文件读取'`。
chat-state.js：initialChatState 加 `attachments: []`；reducer 加 `case 'attachments.changed': return { ...state, attachments: action.attachments };`；send.accepted 加 `attachments: state.draft === action.draft ? [] : state.attachments`；upsert 替换路径合并 images：
```js
const mergeImages = (previous, next) => {
  if (!Array.isArray(next?.images) || !Array.isArray(previous?.images)) return next;
  return { ...next, images: next.images.map((image, index) => image.data === null && previous.images[index]?.data
    ? { ...image, data: previous.images[index].data, mediaType: image.mediaType ?? previous.images[index].mediaType }
    : image) };
};
```
cancel.confirmed 的 `message.text.length > 0` 改 `(message.text.length > 0 || message.images?.length > 0)`。
sse.js checkedEvent message.complete 条件追加：
```js
&& Array.isArray(message.images) && message.images.every(image => image && typeof image === 'object'
  && (image.mediaType === null || ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(image.mediaType))
  && (image.sizeBytes === null || Number.isSafeInteger(image.sizeBytes))
  && (image.data === null || typeof image.data === 'string'))
```

- [ ] **Step 4: 运行确认通过 + 全量**

Run: `npm --prefix web test -- --run`
Expected: 新用例 PASS；既有用例若因 message fixture 缺 images 失败，更新 fixture（见 Task 10 fixtures.js，可提前在此任务把 message 工厂加 `images: []`）。

- [ ] **Step 5: 检查点** — 汇报。

---

### Task 9: web 附件模块、Composer UI、hook 发送接线

**Files:**
- Create: `web/src/attachments.js`
- Modify: `web/src/components/Composer.jsx`
- Modify: `web/src/useChatSession.js:135-162,218`（send FormData、setAttachments、切换清理）
- Modify: `web/src/App.jsx:49`（接线）
- Modify: `web/src/styles.css`（qb-* 区段新样式）
- Test: `web/src/test/attachments.test.js`（新建）、`web/src/test/components.test.jsx`、`web/src/test/useChatSession.test.jsx`（追加）

**Interfaces:**
- Consumes: Task 8 state.attachments/attachments.changed/apiRequest FormData
- Produces:
  - `makeAttachment(file) → {id, kind:'image'|'file', file, name, size, previewUrl, error}`（error 为错误码字符串或 null）
  - `releaseAttachment(attachment)`（revokeObjectURL）
  - `attachmentsError(attachments) → string|null`（数量超限文案键）
  - Composer props 扩展 `{attachments, onAttach, onRemoveAttachment, attachError}`
  - hook 返回 `setAttachments`；send 用 FormData

- [ ] **Step 1: 写失败测试**

attachments.test.js：
```js
import { makeAttachment, attachmentsError, LIMITS } from '../attachments.js';
const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'a.png', { type: 'image/png' });
test('图片与文本文件分类', () => {
  expect(makeAttachment(png).kind).toBe('image');
  expect(makeAttachment(new File(['# hi'], 'n.md', { type: 'text/markdown' })).kind).toBe('file');
});
test('拒绝类型与超大', () => {
  expect(makeAttachment(new File(['x'], 'a.exe', { type: 'application/octet-stream' })).error).toBe('FILE_TYPE_UNSUPPORTED');
  expect(makeAttachment(new File(['x'], 'doc.pdf', { type: 'application/pdf' })).error).toBe(null);
  expect(makeAttachment(new File([new Uint8Array(LIMITS.fileSize + 1)], 'big.md', { type: 'text/markdown' })).error).toBe('FILE_TOO_LARGE');
});
test('数量上限', () => {
  const five = Array.from({ length: 5 }, (_, i) => makeAttachment(new File(['x'], `n${i}.md`, { type: 'text/markdown' })));
  expect(attachmentsError(five)).toBe(null);
  expect(attachmentsError([...five, makeAttachment(new File(['x'], 'n5.md', { type: 'text/markdown' }))])).not.toBe(null);
});
```
components.test.jsx 追加：附件按钮在卡片外（`card.querySelector('.qb-attach-btn')` 为 null，`container.querySelector('.qb-attach-btn')` 存在）；有附件时 chip 渲染与移除回调；仅附件无文本时发送按钮可用。
useChatSession.test.jsx 追加：fetch stub POST 分支捕获 FormData（`options.body instanceof FormData`），断言 text/image 字段；发送失败后 state.attachments 保留。

- [ ] **Step 2: 运行确认失败**

Run: `npm --prefix web test -- --run 2>&1 | grep -A3 "attachments"`
Expected: FAIL

- [ ] **Step 3: 实现 attachments.js**

```js
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
export const LIMITS = { images: 4, files: 5, imageSize: 7.5 * 1024 * 1024, fileSize: 20 * 1024 * 1024 };
const EXTENSIONS = new Set(['txt','md','csv','json','xml','yaml','yml','toml','ini','conf','cfg','env','log','html','htm','css','scss','less','js','jsx','ts','tsx','vue','svelte','py','go','rs','java','kt','scala','c','cpp','cc','h','hpp','rb','php','swift','r','lua','pl','sh','bash','zsh','fish','ps1','sql','graphql','gql','proto','dockerfile','makefile','gitignore','editorconfig','eslintrc','prettierrc','tex','rst','adoc','org','svg','pdf','doc','docx','xls','xlsx','ppt','pptx','zip','tar','gz','7z','rar','mp3','wav','m4a','flac','ogg','mp4','mov','avi','mkv','webm','epub']);
const EXTENSIONLESS = new Set(['dockerfile','makefile','gemfile','rakefile','procfile','vagrantfile','justfile','brewfile']);
export function classifyFile(file) {
  if (IMAGE_TYPES.includes(file.type)) return { kind: 'image', error: file.size > LIMITS.imageSize ? 'FILE_TOO_LARGE' : null };
  const base = file.name.split(/[\\/]/).pop().toLowerCase();
  const ext = base.includes('.') ? base.slice(base.lastIndexOf('.') + 1) : base;
  if (!EXTENSIONS.has(ext) && !EXTENSIONLESS.has(base)) return { kind: 'file', error: 'FILE_TYPE_UNSUPPORTED' };
  return { kind: 'file', error: file.size > LIMITS.fileSize ? 'FILE_TOO_LARGE' : null };
}
export function makeAttachment(file) {
  const { kind, error } = classifyFile(file);
  return { id: crypto.randomUUID(), kind, file, name: file.name, size: file.size,
    previewUrl: kind === 'image' && !error ? URL.createObjectURL(file) : null, error };
}
export function releaseAttachment(attachment) { if (attachment.previewUrl) URL.revokeObjectURL(attachment.previewUrl); }
export function attachmentsError(attachments) {
  if (attachments.filter(a => a.kind === 'image').length > LIMITS.images) return '图片最多 4 张';
  if (attachments.filter(a => a.kind === 'file').length > LIMITS.files) return '文件最多 5 个';
  return null;
}
```
宽高 ≤8000px 校验：makeAttachment 不做同步解码；在 Composer onAttach 流程用 `typeof createImageBitmap === 'function'` 时异步解码校验，超限置 error='FILE_TOO_LARGE'（jsdom 无此 API 时跳过，云端兜底）。

- [ ] **Step 4: Composer 改造**

props 加 `{ attachments, onAttach, onRemoveAttachment, attachError }`。卡片**外**上方新行（dsb-composer-wrap 内、dsb-composer 前）：
```jsx
<div className="qb-attach-bar">
  <button type="button" className="qb-attach-btn" aria-label="添加附件" disabled={!ready || canceling} onClick={() => picker.current.click()}>
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 015.66 5.66l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48" /></svg>
  </button>
  <input ref={picker} type="file" multiple hidden accept="image/png,image/jpeg,image/webp,image/gif,.txt,.md,.csv,.json,.xml,.yaml,.yml,.toml,.ini,.conf,.cfg,.env,.log,.html,.htm,.css,.scss,.less,.js,.jsx,.ts,.tsx,.vue,.svelte,.py,.go,.rs,.java,.kt,.scala,.c,.cpp,.cc,.h,.hpp,.rb,.php,.swift,.r,.lua,.pl,.sh,.bash,.zsh,.fish,.ps1,.sql,.graphql,.gql,.proto,.dockerfile,.makefile,.gitignore,.editorconfig,.eslintrc,.prettierrc,.tex,.rst,.adoc,.org,.svg"
    onChange={event => { onAttach([...event.target.files]); event.target.value = ''; }} />
  {attachments.length > 0 && <div className="qb-attach-row">{attachments.map(attachment =>
    <span key={attachment.id} className="qb-attach-chip" data-error={attachment.error || undefined}>
      {attachment.previewUrl ? <img className="qb-attach-thumb" src={attachment.previewUrl} alt="" /> : null}
      <span className="qb-attach-name">{attachment.name}</span>
      <button type="button" className="qb-attach-remove" aria-label={`移除 ${attachment.name}`} onClick={() => onRemoveAttachment(attachment.id)}>×</button>
    </span>)}</div>}
</div>
```
卡片加 `onDragOver={event => event.preventDefault()}` `onDrop={event => { event.preventDefault(); onAttach([...event.dataTransfer.files]); }}`；textarea 加 `onPaste={event => { if (event.clipboardData?.files?.length) { event.preventDefault(); onAttach([...event.clipboardData.files]); } }}`。
canSend 改：`ready && !busy && !canceling && (draft.trim().length > 0 || attachments.length > 0) && draft.trim().length <= 20000 && !attachError && attachments.every(a => !a.error)`。
错误行：attachError 或附件 error 显示对应文案（FILE_TOO_LARGE→'附件超过大小限制'，FILE_TYPE_UNSUPPORTED→'不支持的附件类型'）。
**idle 无附件时 qb-attach-bar 只有按钮，位于卡片外，卡片 DOM 与像素不变。**

- [ ] **Step 5: hook 与 App 接线**

useChatSession send（L139-146）改：
```js
const draft = now.draft;
const text = draft.trim();
const attachments = now.attachments;
if ((!text && !attachments.length) || text.length > 20000 || attachments.some(a => a.error)) return;
// ...send.started 后：
const form = new FormData();
form.append('text', text);
for (const attachment of attachments) form.append(attachment.kind === 'image' ? 'image' : 'file', attachment.file, attachment.name);
const response = await request(context, `${sessionPath(context)}/messages`, { method: 'POST', body: form });
```
返回对象加 `setAttachments: attachments => commit({ type: 'attachments.changed', attachments })`。会话切换/卸载的 effect cleanup 中：`stateRef.current.attachments.forEach(releaseAttachment); commit({ type: 'attachments.changed', attachments: [] });`（放入现有 context  teardown 逻辑，确保旧回调不污染新视图）。
App.jsx：`onAttach={files => setAttachments([...attachments, ...files.map(makeAttachment)])}`（先 release 被替换项不适用——追加模式）；`onRemoveAttachment={id => { const target = attachments.find(a => a.id === id); if (target) releaseAttachment(target); setAttachments(attachments.filter(a => a.id !== id)); }}`；`attachError={attachmentsError(attachments)}`。

- [ ] **Step 6: styles.css qb-* 区段追加**（单行模式，禁改 dsbot-ui/）

```css
.qb-attach-bar { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 0 4px 4px; }
.qb-attach-btn { display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; border: none; border-radius: 8px; background: transparent; color: var(--bt-muted, #888); cursor: pointer; }
.qb-attach-btn:hover { background: rgba(127, 127, 127, 0.12); }
.qb-attach-row { display: flex; gap: 6px; flex-wrap: wrap; }
.qb-attach-chip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px; border-radius: 8px; background: rgba(127, 127, 127, 0.12); font-size: 12px; max-width: 220px; }
.qb-attach-chip[data-error] { outline: 1px solid #d33; }
.qb-attach-thumb { width: 24px; height: 24px; object-fit: cover; border-radius: 4px; }
.qb-attach-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.qb-attach-remove { border: none; background: transparent; cursor: pointer; color: inherit; font-size: 14px; line-height: 1; padding: 0 2px; }
```

- [ ] **Step 7: 运行确认通过 + 全量 + 视觉**

Run: `npm --prefix web test -- --run && npm --prefix web run test:visual`
Expected: 全 PASS；composer.png/assistant-bubble.png 零差异（按钮在卡片外）。若视觉测试缺 playwright 浏览器，先 `npx --prefix web playwright install chromium`。

- [ ] **Step 8: 检查点** — 汇报。

---

### Task 10: 气泡图片渲染、mock handlers multipart、fixture 同步

**Files:**
- Modify: `web/src/components/MessageList.jsx:23-25`
- Modify: `web/src/mocks/handlers.js`（jsonBody 守卫、POST messages、startRun、SSE complete 剥离）
- Modify: `web/src/mocks/fixtures.js:23`（message 工厂加 images: []）
- Modify: `web/src/test/msw-ui-helper.jsx:29-50`（observeHttp FormData 兼容）
- Modify: `web/src/test/useChatSession.test.jsx:26`（fetch stub POST 分支 FormData）
- Modify: `web/src/styles.css`（图片与占位样式）
- Test: `web/src/test/file-upload.test.jsx`（新建，MSW 集成）

**Interfaces:**
- Consumes: Task 8/9 全部
- Produces: user 气泡图片渲染；dev:mock 与 MSW 测试支持 multipart；SSE mock 帧 data:null 与真 BFF 一致

- [ ] **Step 1: 写失败测试**

```jsx
// web/src/test/file-upload.test.jsx
import { render, screen } from '@testing-library/react';
import { MessageList } from '../components/MessageList.jsx';
const PNG_DATA = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
test('user 气泡渲染 data 图片与 null 占位', () => {
  const messages = [
    { id: 'evt_1', sessionId: 's', role: 'user', text: '看图', createdAt: null, images: [{ mediaType: 'image/png', sizeBytes: 68, data: PNG_DATA }] },
    { id: 'evt_2', sessionId: 's', role: 'user', text: '', createdAt: null, images: [{ mediaType: null, sizeBytes: null, data: null }] },
  ];
  const { container } = render(<MessageList messages={messages} />);
  const img = container.querySelector('img.qb-msg-image');
  expect(img.getAttribute('src')).toBe(`data:image/png;base64,${PNG_DATA}`);
  expect(container.querySelectorAll('.qb-img-placeholder').length).toBe(1);
});
test('非白名单 mediaType 不构造 data URL', () => {
  const messages = [{ id: 'evt_3', sessionId: 's', role: 'user', text: '', createdAt: null, images: [{ mediaType: 'image/svg+xml', sizeBytes: 10, data: 'PHN2Zz4=' }] }];
  const { container } = render(<MessageList messages={messages} />);
  expect(container.querySelector('img')).toBe(null);
  expect(container.querySelector('.qb-img-placeholder')).not.toBe(null);
});
```
（MessageList 实际 props 按现有组件签名调整，必要时补 onLoadOlder 等空实现。）
MSW 集成用例（同文件）：用 mock-server 启动，走 App 或 hook 发送带 image 的 FormData → 断言气泡出现 img；刷新历史（GET messages）→ img 仍在；SSE complete 回放 data:null 不丢图（合并规则）。

- [ ] **Step 2: 运行确认失败**

Run: `npm --prefix web test -- --run 2>&1 | grep -A3 "file-upload"`
Expected: FAIL

- [ ] **Step 3: MessageList 渲染**

L23 空判定改 `message.interrupted && !message.text && !message.images?.length ? null : ...`；user 气泡内：
```jsx
<div className="bt-ububble">
  {message.images?.length > 0 && <div className="qb-msg-images">{message.images.map((image, index) =>
    image.data && ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(image.mediaType)
      ? <img key={index} className="qb-msg-image" src={`data:${image.mediaType};base64,${image.data}`} alt="附件图片" />
      : <div key={index} className="qb-img-placeholder">[图片] 离线，同步后可查看</div>)}</div>}
  {message.text ? <div className="md_markdown qb-plaintext">{message.text}</div> : null}
</div>
```
styles.css 追加：
```css
.qb-msg-images { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 4px; }
.qb-msg-image { max-width: 240px; max-height: 240px; border-radius: 10px; display: block; }
.qb-img-placeholder { padding: 6px 10px; border-radius: 10px; background: rgba(127, 127, 127, 0.15); font-size: 12px; }
```

- [ ] **Step 4: mock handlers multipart**

POST messages 路由（L518-527）改：
```js
parameterRoute('post', '/api/sessions/[^/?]+/messages', async ({ request, id, store, revision }) => {
  const contentType = request.headers.get('content-type') ?? '';
  if (!/^multipart\/form-data/i.test(contentType) || request.headers.get('x-qoderbot-client') !== 'web') return reject('INVALID_INPUT');
  const form = await request.formData();
  const text = String(form.get('text') ?? '').trim();
  const imageParts = form.getAll('image');
  const fileParts = form.getAll('file');
  if ((!text && !imageParts.length && !fileParts.length) || text.length > 100000 || imageParts.length > 4 || fileParts.length > 5) return reject('INVALID_INPUT');
  const images = [];
  for (const part of imageParts) {
    const buffer = new Uint8Array(await part.arrayBuffer());
    let binary = ''; for (const byte of buffer) binary += String.fromCharCode(byte);
    images.push({ mediaType: part.type, sizeBytes: buffer.length, data: btoa(binary) });
  }
  const notes = fileParts.map(part => `\n\n[附件] ${part.name} 已挂载到 /mnt/session/uploads/file_mock`);
  const session = /* 现有会话查找逻辑 */;
  const userMessage = startRun(store, session, (text + notes.join('')).trim(), images);
  return reply({ sessionId: id, userMessage }, 202, revision, true);
}),
```
startRun（L210-240）签名加 images 参数，userMessage 构造加 `images: images ?? []`。
SSE complete 帧（streamResponse 回放与 complete() emit 处）：user 消息 images 映射为 `{...image, data: null}`（与真 BFF 一致）；历史 GET 响应保留 data。
faults 表（L7-31）加 FILE_TOO_LARGE/FILE_TYPE_UNSUPPORTED。
observeHttp：`body: options.body instanceof FormData ? { formData: true } : JSON.parse(options.body)`。
useChatSession.test.jsx stub POST 分支：FormData 时从 `options.body.get('text')` 取文本构造 userMessage（images: []）。
fixtures.js message 工厂：`({ id, sessionId, role, text, images: [], createdAt: MOCK_TIME })`。

- [ ] **Step 5: 运行确认通过 + 全量 + 边界**

Run: `npm --prefix web test -- --run && npm --prefix web run test:dev && npm --prefix web run build`
Expected: 全 PASS，build 成功。

- [ ] **Step 6: 检查点** — 汇报前端完成。

---

### Task 11: 全量验证与真实验收

**Files:**
- Modify: `docs/features/2026-11-29-file-upload.md`（验收结果回写）
- Modify: `CHANGELOG.md`（仅当用户要求提交时）

**Interfaces:**
- Consumes: 全部前置任务
- Produces: 验证证据与合并审批材料

- [ ] **Step 1: 全量回归**

Run:
```sh
eval "$(fnm env --shell bash)" && fnm use 24.22.3
npm --prefix server test
npm --prefix web test -- --run
npm --prefix web run build
npm --prefix web run test:reference
npm --prefix web run test:visual
npm --prefix desktop ci && npm --prefix desktop test
```
Expected: 全绿；视觉基线零差异。desktop 测试若因已知启动烟测问题失败，如实记录，不冒充通过。

- [ ] **Step 2: dev:mock 浏览器验收**

启动 `npm --prefix web run dev:mock`，用浏览器（playwright MCP 或内置浏览器）实际操作：选图/选文件/拖拽/粘贴 → chip 预览 → 发送 → 气泡真图 → 刷新历史恢复 → 移除附件 → 超限报错 → 打断互斥。检查控制台无错误、网络请求为 multipart。截图留证。

- [ ] **Step 3: 本地联调 + 真实云验收（用户提供 PAT）**

`npm --prefix server start` + `npm --prefix web run dev`，浏览器配置真实 PAT 后：
1. 发图片消息 → 模型识图回复正确
2. 发 .md 文件 → Agent 回复读到文件内容（附注路径生效）
3. 刷新页面 → 历史图片恢复（云来源 data）
4. 断网/stale → 图片占位卡片，同步后恢复
5. 超 20MB 文件/伪装图片 → 413/415 提示，草稿附件保留
6. 旧 Bot（tools=[] 快照）发文件 → FILE_TOOLS_UNAVAILABLE 提示；同 Bot 发图片正常
7. 新 Bot 发 PDF → Agent 用工具解析并回复内容（全工具集生效）
8. 发送中打断 → 附件状态与互斥正确
记录每项结果；云资源 ID 留存，清理须用户授权。

- [ ] **Step 4: 回写文档并汇报**

验收结果（含未验证项如实标注）写入 spec §验收要求下方「验收记录」节。向用户提交变更说明 + 验证证据，**等待合并批准**；不自动 commit/merge/push。用户要求提交时先更新 CHANGELOG（日期、主题、变更、验证结果）再随同提交。

---

## Self-Review 记录

- 规格覆盖：类型矩阵探针（Task 1）、契约 v10（Task 2）、错误码/安全门（Task 3）、解析校验（Task 4）、上传挂载（Task 5）、缓存元数据/SSE null（Task 6）、编排与未知纪律（Task 7）、FormData/合并（Task 8）、UI 三入口/视觉冻结（Task 9）、渲染/mock/fixture（Task 10）、全量与真实验收（Task 11）。无遗漏。
- 占位符扫描：无 TBD/TODO；所有代码步骤含实际代码；「按实际签名适配」处均给出了断言语义与目标行为。
- 类型一致：`validateAndBuild(parsed)`、`buildContent({text,images}, notes)`、`fileNote(filename, mountPath)`、`client.sendMessage(sessionId, content)`、`makeAttachment(file)`、`attachments.changed`、Message.images `{mediaType,sizeBytes,data}` 在各任务间一致。