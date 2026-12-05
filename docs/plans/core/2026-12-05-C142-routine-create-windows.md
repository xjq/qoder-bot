# C142 Windows 当前 Bot 对话创建单个周期例程

日期：2026-12-05
编号：C142
类别：core
目标端：windows
状态：候选未批准开发
类型：新增
基线：4ea085f67df86cd69a25f45a05eb805b052e6160

## 单一目标

仅让 Windows 用户在当前 Bot 的对话中用明确指令创建一个周期例程。
任务内容、周期和时区齐全后由 Agent 直接创建；信息不足时可在对话中追问，追问不是确认卡。不设置独立创建表单、确认卡或详情页“新建”入口，也不在桌面业务层另造调度服务。

## 本次范围与不做

- 只包含当前 Bot 对话中的明确创建指令、缺失信息追问、一次创建提交及创建结果反馈；创建前必须明确任务内容、周期和时区。
- 复用当前 Bot 与既有聊天/Session 生命周期，不为创建另建 Bot 或 Session，不附带即时执行任务。
- 创建生成客户端操作 ID，仅用于本地在途防重和回执关联；QCA Managed Deployment 创建没有 `operationId` 或 `Idempotency-Key`，不能保证云端幂等。回执丢失时可只读查询，但不能保证 exactly-once，不盲目重试，不仅凭任务同名或缓存判断结果。
- 复用 [C141 Web 创建](2026-12-05-C141-routine-create-web.md)交付的共用 renderer 对话交互；本片作为桌面首端只实现一次通用受限 IPC 与 owner 适配，供 C143 复用，不开放任意 IPC、文件或云访问能力。
- 创建后的查看、修改、开启/关闭和删除归 [U142 Bot 详情管理](../ui/2026-12-05-U142-bot-detail-shell-windows.md)，本片不承担管理验收；这些管理操作不得转成隐藏聊天消息。
- 不含执行记录、推送或事件触发；执行记录仍归 [A142](../auxiliary/2026-12-05-A142-routine-run-history-windows.md)。不用 setTimeout、桌面后台进程或系统任务冒充云常驻，不把创建成功称为执行成功。

## 现状交叉核验

- [普通退出与恢复](../../features/2026-11-29-startup-recovery.md#L11-L16)不取消云任务、恢复零云写；这不是已有云周期资源的证据。
- [桌面架构](../../features/2026-11-30-multi-platform-architecture.md#L74-L88)要求固定 IPC 与窗口生命周期，受信任业务层不是新增常驻调度批准。
- [会话规则](../../features/2026-11-29-session-lifecycle.md#L20-L28)保留旧会话，不允许替代创建绕过守卫。
- [IPC 表](../../../desktop/src/ipc.mjs#L4-L12)无周期创建；[窗口与来源校验](../../../desktop/src/ipc.mjs#L196-L229)限制 owner，窗口中断不等于云回滚。
- [共享 UI](../../../web/src/App.jsx#L356-L380)与 [Composer](../../../web/src/components/Composer.jsx#L7-L21)目前只承载既有管理和即时聊天，没有 Agent 对话创建周期例程能力；[核心操作](../../../server/runtime.mjs#L176-L214)也没有云调度操作。

## 前置依赖与冲突

- [Managed Deployment 能力记录](../../features/2026-12-05-managed-deployment-capability.md)已完成真实云取证：Managed 对话能力来自 Custom Tool，客户端执行 Deployment API，客户端退出后周期任务仍由云执行；该记录是能力证据，不是本端额外实施前置。
- 核心实施前置仅为 [C018 共享实现（已完成归档）](../../features/2026-12-05-routine-lifecycle-core.md)：Agent 通过 Custom Tool 发起结构化创建调用，Windows 受信任业务层执行 QCA Managed Deployment API；C018 统一实现调用接收、本地在途防重与关联、未知结果只读核对及身份隔离，自然语言理解与追问由 Managed Agent 承担，桌面 renderer/owner 不复制这些规则。
- QCA Managed Deployment 创建不接收 `operationId` 或 `Idempotency-Key`；客户端操作 ID 只用于本地在途防重和回执关联，Custom Tool 事件 ID 可存 metadata 作关联，二者都不构成云端幂等。结果未知可只读查询，但不能保证 exactly-once，不得盲重试。
- C018 已落实并合入 master（见归档记录），本端实施不再受其阻塞；Forward 来源或本地计时器不能放行，不顺带新增保活、系统调度或后台权限。
- 同时复用 C141 已实现的共用 renderer 对话交互；本片只新增桌面通用受限 IPC 与 owner 适配，供 C143 复用。获批后通过固定 IPC 消费共享创建语义与独立 Windows fixture；[HTTP 唯一契约](../../api-contract.md#L1-L11)仅作共享语义参考，不把 IPC 伪装为 BFF 或复制字段表。
- 本片不授权开发、安装、真实创建或执行费用；真实云、Windows 设备、任务和周期另批，[项目指引](../../../AGENTS.md)继续适用。

## 独立验证

- 成功：独立 Windows IPC fixture 下，在当前 Bot 对话明确发送“每天 09:00（Asia/Shanghai）生成摘要”；Agent 不弹确认卡、不打开表单，直接通过 Custom Tool 发起调用，桌面业务层只提交一次 Deployment 创建，操作 ID 仅用于在途防重与回执关联，权威回执确认后显示已创建而非已执行。
- 信息不足：输入缺周期或时区的指令；Agent 只在对话追问，补齐前创建调用为零，补齐后直接创建，不追加确认步骤。
- 明确拒绝：注入权限拒绝、周期无效或上游不支持；保留原对话与输入上下文并脱敏提示，不改为本地计时、不自动重试或显示成功。
- 未知不重发：IPC 创建后断回执或关闭窗口；重新打开后操作 ID 只关联本地原提交，按 C018 与能力记录的已证方式只读核对。查询不能保证 exactly-once；未确认保持未知，不盲目重发或按同名/缓存重建。
- 边界：空任务、缺周期、缺失时区、获批周期限制、时区跨日/夏令变化、同一提交的双击/重复键盘事件；语义未明确零写，不猜默认时区，同一在途提交不得因重复事件并发创建，未知结果不得靠重试保证只创建一个。
- 跨 PAT 隔离：合成 A/Bot A 提交后切 B/Bot B，释放 A 创建回执；不能登记为 B 例程、向 B 重放或改执行身份。
- 共用边界：确认复用 C141 的 renderer 对话交互，桌面通用 IPC fixture 验证同一适配可供 C143 复用，非主窗口/非法来源被拒绝，不出现第二份 renderer、桌面 owner 或业务字段副本。
- Windows 原生：批准后实际验证焦点、键盘、未发送输入、关闭窗口再开及完整退出后只读恢复，检查无确认卡/独立表单/详情“新建”入口，并检查控制台与 IPC 记录，无 HTTP BFF 或常驻计时依赖。
- Managed 能力记录已验证客户端退出后的云执行；独立 IPC fixture 仅证明 Windows 对话交互与传输，Web/macOS、合成或真实云能力证据不能替代 Windows 原生验收，本片新增真实云任务、设备和费用仍需另批。
- 本次仅文档，测试、原生预览、安装、真实云创建/触发及用户数据操作未执行。

## 完成判定

C018 与 C141 共用 renderer 均落实，桌面通用受限 IPC/owner 只实现一次，且 Windows 独立 IPC fixture 和实际客户端验收通过，才判定本片完成；macOS 仍由 C143 独立验收。
本片不验收 U142 的详情管理或 A142 的执行记录，也不把“本片不含管理”解释为详情页不得管理。
客户端退出后云执行已由 Managed 能力记录证明，但 Windows 原生验收不可省略；创建成功不等于该例程某次执行成功，不能凭创建回执或本地计时宣称具体任务已执行。
