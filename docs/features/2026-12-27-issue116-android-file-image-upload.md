# 2026-12-27 Android 客户端文件与图片上传

日期：2026-12-27。关联 Issue #116「Android 客户端支持文件与图片上传」。本文记录需求、设计决策、合成测试证据与**尚未完成的真机验收**；Android 真机/模拟器实测未执行，不能视为已验收。

## 目标

Android 独立客户端随消息选择并发送图片（PNG/JPEG/WebP/GIF，base64 内联）与通用文件（上传至 QCA Managed Files → 挂载 Session → 追加确定性附注），复用服务器版与桌面端已交付的共享核心编排，不自建移动 BFF。

## 现状核验（基线 `master` `2c6acf8`）

- `server/runtime.mjs`、`server/session-service.mjs` 已具备附件发送编排（发送锁 → 云状态复核 → `FILE_TOOLS_UNAVAILABLE` → 上传 → 挂载 → 附注 → 发送 → 仅缓存图片元数据）。
- `server/attachments.mjs` 仍依赖服务端专有的字节转码方法，普通 `Uint8Array` 在移动原生运行时不可直接使用；`mobile/src/business/owner.ts` 的 `sendMessage` 仅支持文本与群聊 `mentions`。
- 移动端 SQLite 缓存与 `MessageImage` 类型已支持图片元数据持久化。

## 设计决策

- **共享核心无 Node 字节适配（C016）**：`server/attachments.mjs` 新增 `isBytes`、`detectImageType`（逐字节魔数）、`isAllowedFileName`、`bytesToBase64`（分块 RFC 4648 编码）与数量常量 `IMAGE_MAX_COUNT`/`FILE_MAX_COUNT`，`validateAndBuild`/`buildContent` 与 `runtime.mjs` 的附件入口改用它们；不修改全局原型，`core-boundary` 边界不变。
- **单一限额来源**：移动端直接导入共享常量与校验函数，不复制白名单；限额仍为图片 ≤7.5MB/张、≤4 张，文件 ≤20MB/个、≤5 个，总量 ≤100MB。
- **原生 multipart 编码**：`mobile/src/business/multipart.ts` 按 RFC 7578 生成纯 `Uint8Array` 请求体，`createQcaClient` 新增可选 `encodeFileUpload` 注入点；未注入时 Web/桌面仍走 `FormData` + `Blob`，行为零变更。
- **系统选择器**：复用已安装的 `expo-file-system@58.0.16` 的 `File.pickFileAsync`（Android `ACTION_OPEN_DOCUMENT`），零新增权限、`app.json` 零改动。
- **临时副本所有权**：选中文件流式复制到应用私有缓存 `qoderbot-draft-attachments/`（随机 UUID 文件名），边读边限额、超限即停并删除半成品；发送成功、移除、切换会话/配置、退出聊天页时释放；进入聊天页清理上次残留。
- **视图隔离**：会话视图持有 `AbortController`，选择/读取/上传途中切换 PAT、切换会话或退出时中止在途请求并丢弃旧结果，不串发至新会话；C025 无感轮换保留草稿附件。
- **分类规则**（与 Web 一致）：图片入口以魔数为准；文件入口中声明为图片类型或魔数为图片的文档按图片内联，`.svg` 始终按文件处理，非白名单扩展且非图片字节在上传前拒绝。
- **渲染边界**：仅展示图片元数据占位卡片（`images[].data = null`），不做真图渲染。
- **iOS**：`Platform.OS === 'android'` 门控，iOS 无新增入口、无权限面变化。

## 与设计方案的差异

- 文件入口中「声明 MIME 为图片类型」的文档按图片内联（方案原文为「白名单扩展名一律按文件」）；选择该差异是为了与 Web 分类顺序一致，避免旧 `tools=[]` Bot 因图片走文件通道而被拒。
- 附件读取失败提示（`attachError`）为提示性文案，不阻断已校验附件与文字的发送，避免一次选择失败后无法继续发送。

## 交付物

1. `server/attachments.mjs`、`server/runtime.mjs`、`server/qca-client.mjs`（`encodeFileUpload` 注入）。
2. `mobile/src/business/`：`multipart.ts`、`attachment-picker.ts`、`owner.ts`（`sendMessage` 选项形态与取消信号）、`runtime.ts`、`errors.ts`、`types.ts`。
3. `mobile/src/chat/`：`useChatSession.ts`（附件状态、发送编排、视图隔离）、`attachments.ts`（聚合限额）。
4. `mobile/src/components/`：`Composer.tsx`（附件入口、菜单、chip、纯附件发送锁）、`MessageList.tsx`（图片元数据卡片）；`mobile/src/screens/ChatScreen.tsx`、`mobile/src/ui/icons.tsx`。
5. 测试：`server/test/attachments-bytes.test.mjs`、`server/test/file-upload-client.test.mjs`；`mobile/src/test/` 下 `multipart`、`attachment-picker`、`attachments`、`owner-attachments`、`runtime-upload`、`use-chat-session-attachments`、`composer-attachments`、`message-images`、`chat-attachments-screen` 测试。
6. 文档：本文、[功能点索引](../features.md)、[移动端文档](../mobile.md)。

## 证据

### 合成测试（本机 Linux，2026-12-27 执行）

| 命令 | 结果 |
|---|---|
| `npm --prefix server test` | 617 项通过（含 `core-boundary.test.mjs`） |
| `npm --prefix mobile test -- --runInBand` | 634 项通过（42 个套件） |
| `npm --prefix mobile run typecheck` | 通过 |
| `npm --prefix web test -- --run` | 630 项通过 |
| `npm --prefix web run build` | 构建通过 |
| `npm --prefix desktop test` | 266 项通过 |

覆盖：普通 `Uint8Array`（含跨 realm、非零 `byteOffset` 切片）的魔数识别、base64 与限额校验和服务端字节类逐字节一致；multipart 请求体经独立解析器还原后字节/文件名/MIME 一致（空文件、超单块、中文文件名、控制字符清洗）；选择器暂存规则（伪造 MIME、损坏魔数、超限即停、临时副本清理）；纯附件发送、确定性拒绝保留草稿、`SEND_OUTCOME_UNKNOWN` 不自动重发、切换会话/轮换/卸载时的隔离与释放；Android/iOS 入口门控。

### 未执行的真机证据

本机无 adb 与 Android 模拟器/真机，以下均**未实测**，不以外推替代：

- Android 系统选择器的实际交互（`image/*` 与 `*/*` 过滤、多选、取消）。
- `content://` 文档经 `File.stream()` 读取与 `file://` 缓存缩略图显示。
- `expo/fetch` 对 `Uint8Array` 请求体与显式 `Content-Type` 的真实网络上传、云端对 multipart 的接受。
- 真实云历史刷新后图片元数据恢复、旧 `tools=[]` Bot 的实际拒绝文案。

## 后续

- Android 真机/模拟器完成选择、真实上传与历史刷新验证后，补记实测证据并更新本文状态。
- iOS 适配（C212 等）、移动端历史真图渲染、相机拍摄与后台上传另立 Issue。
