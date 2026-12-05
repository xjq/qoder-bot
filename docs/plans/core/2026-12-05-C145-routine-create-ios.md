# C145 iOS 当前 Bot 对话创建单个周期例程

日期：2026-12-05
编号：C145
类别：core
目标端：ios
状态：候选未批准开发
类型：新增
基线：4ea085f67df86cd69a25f45a05eb805b052e6160

## 单一目标

仅让 iOS 用户在当前 Bot 的对话中用明确指令创建一个周期例程。
任务内容、周期和时区齐全后由 Agent 直接创建；信息不足时可在对话中追问，追问不是确认卡。不设置独立创建表单、确认卡或详情页“新建”入口，也不实现 App 常驻或系统调度。

## 本次范围与不做

- 只包含当前 Bot 对话中的明确创建指令、缺失信息追问、一次创建提交及创建结果反馈；创建前必须明确任务内容、周期和时区。
- 复用当前 Bot 与既有聊天/Session 生命周期，不为创建另建 Bot 或 Session，不附带即时执行任务。
- 创建生成客户端操作 ID，仅用于本地在途防重和回执关联；QCA Managed Deployment 创建没有 `operationId` 或 `Idempotency-Key`，不能保证云端幂等。回执丢失时可只读查询，但不能保证 exactly-once，不盲目重试，不仅凭任务同名或缓存判断结果。
- 复用 C144 已实现的移动共用 React Native 对话交互与 App 内 owner 适配；本片只补 iOS 平台差异和独立验收，不另写一套共享界面或业务规则。
- 创建后的查看、修改、开启/关闭和删除归 [U145 Bot 详情管理](../ui/2026-12-05-U145-bot-detail-shell-ios.md)，本片不承担管理验收；这些管理操作不得转成隐藏聊天消息。
- 不含执行记录、推送或事件触发；执行记录仍归 [A145](../auxiliary/2026-12-05-A145-routine-run-history-ios.md)。不用 setTimeout、后台常驻或系统任务冒充退出后云执行，不排队或盲目重发未知创建，不把创建成功称为执行成功。

## 现状交叉核验

- [iOS 现状](../../features/2026-11-30-multi-platform-architecture.md#L24-L30)尚无独立链路验收；[生命周期要求](../../features/2026-11-30-multi-platform-architecture.md#L110-L123)不承诺后台常驻，挂起不等于云任务停止。
- [恢复规则](../../features/2026-11-29-startup-recovery.md#L11-L16)只读恢复、不自动写云；[会话规则](../../features/2026-11-29-session-lifecycle.md#L20-L28)保护既有会话与守卫。
- [共用 Home](../../../mobile/src/screens/HomeScreen.tsx#L281-L315)为 Bot 入口；[ChatScreen](../../../mobile/src/screens/ChatScreen.tsx#L222-L226)只承载即时消息和输入，现状没有 Agent 对话创建周期例程能力，共用源码不是 iOS 已实现。
- [owner 方法](../../../mobile/src/business/owner.ts#L95-L131)无调度操作；[配置代次](../../../mobile/src/business/owner.ts#L47-L85)是后续隔离必须保留的边界。
- [共享核心入口](../../../server/runtime.mjs#L176-L214)没有周期创建，不能用普通消息发送或本地计时拼成云调度。

## 前置依赖与冲突

- [Managed Deployment 能力记录](../../features/2026-12-05-managed-deployment-capability.md)已完成真实云取证：Managed 对话能力来自 Custom Tool，客户端执行 Deployment API，客户端退出后周期任务仍由云执行；该记录是能力证据，不是本端额外实施前置。
- 核心实施前置仅为 [C018 共享实现（已完成归档）](../../features/2026-12-05-routine-lifecycle-core.md)：Agent 通过 Custom Tool 发起结构化创建调用，iOS App 内业务层执行 QCA Managed Deployment API；C018 统一实现调用接收、本地在途防重与关联、未知结果只读核对及身份隔离，自然语言理解与追问由 Managed Agent 承担，移动 RN UI/owner 不复制这些规则。
- QCA Managed Deployment 创建不接收 `operationId` 或 `Idempotency-Key`；客户端操作 ID 只用于本地在途防重和回执关联，Custom Tool 事件 ID 可存 metadata 作关联，二者都不构成云端幂等。结果未知可只读查询，但不能保证 exactly-once，不得盲重试。
- C018 已落实并合入 master（见归档记录），本端实施不再受其阻塞；同时按既有复用关系使用 [C144 Android 创建](2026-12-05-C144-routine-create-android.md)交付的移动共用 RN UI 与 App 内 owner 适配，本片复用而不重复实现。只有 Forward 或本地计时能力时不能放行，不变更身份、不新增后台权限。
- 获批后经 App 内 owner/业务层直连已证云能力并消费共享语义，使用独立 iOS fixture；不经过 Web BFF 或电脑中转，[唯一 HTTP 契约](../../api-contract.md#L1-L11)不作为 App 内传输协议或字段副本。
- 本候选不授权开发、macOS/Xcode、签名安装或真实任务费用；真实云、iOS 设备、任务、周期和时区另批，[项目指引](../../../AGENTS.md)不变。

## 独立验证

- 成功：独立 iOS App 内 fixture 下，在当前 Bot 对话明确发送“每天 09:00（Asia/Shanghai）生成摘要”；Agent 不弹确认卡、不打开表单，直接复用 C144 链路通过 Custom Tool 发起调用，App 内业务层只提交一次 Deployment 创建，操作 ID 仅用于在途防重与回执关联，权威回执确认后显示已创建而非已执行。
- 信息不足：输入缺周期或时区的指令；Agent 只在对话追问，补齐前创建调用为零，补齐后直接创建，不追加确认步骤。
- 明确拒绝：注入无权限、无效周期或上游不支持；保留原对话与输入上下文并脱敏提示，不改为本地计时、不自动重试或显示成功。
- 未知不重发：提交后回执丢失或系统挂起；回前台后操作 ID 只关联本地原提交，按 C018 与能力记录的已证方式只读核对。查询不能保证 exactly-once；无依据保持待确认，不排队、盲目重发或按同名/缓存重建。
- 边界：空任务、缺周期、缺失时区、获批周期边界、跨日/夏令变化、同一提交的连续触控/重复键盘事件；语义不明确零写，不猜默认时区，同一在途提交不得因重复事件并发创建，未知结果不得靠重试保证只创建一个。
- 跨 PAT 隔离：合成 A/Bot A 提交后切 B，释放 A 创建回执；旧例程不得归入 B，不沿 B 凭据重放或改执行身份。
- 共用边界：确认 C145 复用 C144 的 RN UI 与 App 内 owner，没有 iOS 专属业务副本；挂起或离开后的迟到回执按身份与代次隔离，共享规则仍只来自 C018。
- iOS 原生：批准后实际检查安全区、键盘、动态字体、VoiceOver、未发送输入、后台挂起及进程重启后只读恢复，检查无确认卡/独立表单/详情“新建”入口，并检查脱敏业务网络记录和运行错误，确认直连 App 内业务层而非 BFF。
- Managed 能力记录已验证客户端退出后的云执行；独立 fixture 仅证明 iOS 对话交互与传输，Android/Web、构建、本地定时演示、合成或真实云能力证据不能替代 iOS 原生验收，本片新增真实云任务、设备和费用仍需另批。
- 本次仅文档，测试、原生启动、签名安装、真实云创建/触发及用户数据操作未执行。

## 完成判定

C018 与 C144 共用部分均落实，且 iOS 独立 fixture 和实际设备验收通过，才判定本片完成；不以其它桌面端通过为条件。
本片只补 iOS 差异并复用移动共享部分，不验收 U145 的详情管理或 A145 的执行记录，也不把“本片不含管理”解释为详情页不得管理。
客户端退出后云执行已由 Managed 能力记录证明，但 iOS 原生验收不可省略；创建成功不等于该例程某次执行成功，共用源码、合成回执和本地计时不代表具体任务已执行。
