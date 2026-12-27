# C016 移动附件的无 Node 字节适配

日期：2026-12-05
编号：C016
类别：核心功能（core）
目标端：共享纯核心与移动平台边界
状态：部分合入（2026-12-27 Issue #116 已实现并通过合成测试，Android 真机验收未执行，见[交付记录](../../features/2026-12-27-issue116-android-file-image-upload.md)）
类型：补齐
基线：4ea085f67df86cd69a25f45a05eb805b052e6160；仅静态核验。

## 单一目标

使来自移动适配层的普通 Uint8Array 能按既有规则正确进行图片识别、编码和通用文件提交，不依赖 Node Buffer。

## 本次范围与不做

- 只验证字节读取、魔数判断、base64 编码及 Blob 文件正文的跨运行时语义。
- 不做文件选择、相机、消息 UI、权限申请或新增附件类型。
- 共用字节规则不在 Android/iOS 复制两份，不修改服务器上传行为或限额。

## 现状交叉核验

- [核心边界](../../core.md#L14-L30)禁止纯核心依赖 Buffer；[移动装配](../../../mobile/src/business/runtime.ts#L1-L17)注入原生网络而非 Node。
- [runtime 字节准入](../../../server/runtime.mjs#L13-L34)接受 Uint8Array，但注释也要求 latin1/base64 的 toString 支持。
- [魔数与内容生成](../../../server/attachments.mjs#L10-L18)及[图片编码](../../../server/attachments.mjs#L49-L55)使用编码参数 toString；普通 Uint8Array 不提供 Buffer 的该语义。
- [云文件提交](../../../server/qca-client.mjs#L136-L145)使用 Blob/FormData，仍须原生运行时验证，不能把桌面 Buffer 测试外推为移动通过。

## 前置依赖与冲突

- 沿用 [现有附件规则](../../features/2026-11-29-file-upload.md#L18-L35)，不扩大数量、MIME 或大小。
- 实施前评审纯字节转换或平台注入边界，不修改全局 Uint8Array 原型、不伪造 Node 对象。
- [C211 Android 图片发送](2026-12-05-C211-android-image-send.md)与 iOS/通用文件切片依赖此字节边界通过。
- 不改 HTTP 字段；格式仍引用 [唯一契约](../../api-contract.md#L1-L11)。

## 独立验证

- 成功：同一小型 PNG/JPEG/GIF/WebP 字节分别以普通 Uint8Array 和既有桌面字节进入校验，MIME 与 base64 解码结果一致。
- 失败：损坏魔数、伪造 MIME、超限及非法字节输入在上传前拒绝，不把逗号分隔数字当 base64。
- 边界：空文件、非 ASCII 文件名、超过一个传输块的文件；Blob 正文与输入逐字节相同。
- 隔离：纯模块导入检查不得引入 Node、Buffer 或移动 UI；既有 Web/桌面上传合成回归不改变。
- 后续运行受影响 server/desktop/mobile 验证，命令见 [AGENTS](../../../AGENTS.md#L35-L40)；本次不执行。

## 完成判定

普通移动字节与现有字节行为一致且纯核心边界通过，才完成适配；合成通过仍不等于原生网络上传通过。
本片不包含任何一端文件选择或聊天操作，本次仅编写候选文档。
