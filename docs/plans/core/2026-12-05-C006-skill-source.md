# C006 Skill 存储与调用来源取证

日期：2026-12-05
编号：C006
类别：core
目标端：共享纯核心（server 根；五端调用消费）
状态：候选未批准开发
类型：能力取证
基线：4ea085f67df86cd69a25f45a05eb805b052e6160

## 单一目标

核查一项已配置 Skill 的权威存储、可见性与显式调用语义。
不把全部内置工具或聊天提示词当成已接入 Skill 目录。

## 本次范围与不做

- 只取证 Skill 身份、配置归属、可调用条件与回执。
- 不实现市场、分享、公开发布、录制、Skill CRUD 或导入商店。
- 不自动执行读取到的 Skill，不迁移凭据或替换 Agent 工具配置。
- 不用 Forward 资源冒充当前 Managed 身份能力。

## 现状交叉核验

- [产品与身份规则](../../../AGENTS.md#L7-L13)为单用户 Managed Agent，不采用 Forward identity。
- [全部内置工具](../../features/2026-11-29-file-upload.md#L21-L23)是已批准能力，不等于无云执行。
- [创建体](../../../server/bot-format.mjs#L113-L120)已配置内置 toolset；[runtime 白名单](../../../server/runtime.mjs#L176-L214)没有 Skill 目录或显式调用操作。
- [云适配清单](../../../server/qca-client.mjs#L112-L151)仅接入现有 Agent/Session/附件；[Composer](../../../web/src/components/Composer.jsx#L7-L21)没有 Skill 选择与授权提交语义。

## 前置依赖与冲突

- 先证明 Managed 域 Skill 能力与用户配置归属，工具调用存在不能替代 Skill 存储证据。
- 结果供 [C131 Web 调用](2026-12-05-C131-skill-invocation-web.md)等五端消费；未落实上游时只用独立 fixture 验 UI。
- 任何工具/权限修改另批，固定职责和 idle 发送政策不自动改变。
- 后续 HTTP 仅在 [接口契约](../../api-contract.md#L1-L11)维护，不在候选命名端点或字段。

## 独立验证

- 黄金路径：公开 Skill 文档或获批探针指定一项已配置 Skill 与受控 Bot；预期证明其稳定身份、配置来源、显式调用及接收回执。
- 失败：合成未配置、无访问权或不可调用 Skill；预期明确阻塞，不退回自动执行任意文本。
- 边界：同名 Skill 两个 ID、只读可见但不可调用；预期按真实身份选择，读权限不自动升级执行权。
- 隔离：切 Bot/PAT 后旧 Skill 目录和回执晚到；预期不复用旧权限或提交到新 Session。
- 公开资料/合成上游先取证，真实读取或调用须后续资源及费用授权，本次不执行。
- 后续核心回归引用 [AGENTS 后端命令](../../../AGENTS.md#L33-L37)；不能以合成通过宣称云 Skill 已完成。

## 完成判定

仅完成一项 Skill 的存储与调用来源结论和明确限制，不代表市场或 Skill 管理完成。
本次验证未执行；若来源仅属 Forward 或不可调用，保留阻塞而不是擅自切换身份。
