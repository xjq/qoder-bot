# C144 Android 当前 Bot 对话创建单个周期例程

日期：2026-12-05
编号：C144
类别：core
目标端：android
状态：候选未批准开发
类型：新增
基线：4ea085f67df86cd69a25f45a05eb805b052e6160

## 单一目标

仅让 Android 用户在当前 Bot 的对话中用明确指令创建一个周期例程。
任务内容、周期和时区齐全后由 Agent 直接创建；信息不足时可在对话中追问，追问不是确认卡。不设置独立创建表单、确认卡或详情页“新建”入口，也不在 App 内实现常驻调度。

## 本次范围与不做

- 只包含当前 Bot 对话中的明确创建指令、缺失信息追问、一次创建提交及创建结果反馈；创建前必须明确任务内容、周期和时区。
- 复用当前 Bot 与既有聊天/Session 生命周期，不为创建另建 Bot 或 Session，不附带即时执行任务。
- 创建生成客户端操作 ID，仅用于本地在途防重和回执关联；QCA Managed Deployment 创建没有 `operationId` 或 `Idempotency-Key`，不能保证云端幂等。回执丢失时可只读查询，但不能保证 exactly-once，不盲目重试，不仅凭任务同名或缓存判断结果。
- 作为移动首端，本片只实现一次共用 React Native 对话交互与 App 内 owner 适配，供 C145 复用；共享业务仍由 C018 提供，不复制五份 owner 规则。
- 创建后的查看、修改、开启/关闭和删除归 [U144 Bot 详情管理](../ui/2026-12-05-U144-bot-detail-shell-android.md)，本片不承担管理验收；这些管理操作不得转成隐藏聊天消息。
- 不含执行记录、推送或事件触发；执行记录仍归 [A144](../auxiliary/2026-12-05-A144-routine-run-history-android.md)。不用 setTimeout、前台保活或后台服务冒充退出后云执行，不排队或盲目重发未知创建，不把创建成功称为执行成功。

## 现状交叉核验

- [移动生命周期](../../features/2026-11-30-multi-platform-architecture.md#L110-L123)不承诺后台常驻；挂起/杀进程不等于云任务停止，也不证明存在云调度。
- [只读恢复](../../features/2026-11-29-startup-recovery.md#L11-L16)不创建或发送；[会话规则](../../features/2026-11-29-session-lifecycle.md#L20-L28)不允许替代创建绕过守卫。
- [Home 入口](../../../mobile/src/screens/HomeScreen.tsx#L281-L315)为既有 Bot 创建/选择/管理；[ChatScreen](../../../mobile/src/screens/ChatScreen.tsx#L222-L226)只承载即时消息和输入，现状没有 Agent 对话创建周期例程能力，也不据此引入独立表单。
- [App 内 owner](../../../mobile/src/business/owner.ts#L95-L131)没有调度操作；[配置采纳](../../../mobile/src/business/owner.ts#L47-L85)提供现有代次边界，不能推定新回执隔离已完成。
- [共享核心](../../../server/runtime.mjs#L176-L214)未接入周期创建；Android 构建或启动历史不能证明本能力存在。

## 前置依赖与冲突

- [Managed Deployment 能力记录](../../features/2026-12-05-managed-deployment-capability.md)已完成真实云取证：Managed 对话能力来自 Custom Tool，客户端执行 Deployment API，客户端退出后周期任务仍由云执行；该记录是能力证据，不是本端额外实施前置。
- 核心实施前置仅为 [C018 共享实现（已完成归档）](../../features/2026-12-05-routine-lifecycle-core.md)：Agent 通过 Custom Tool 发起结构化创建调用，Android App 内业务层执行 QCA Managed Deployment API；C018 统一实现调用接收、本地在途防重与关联、未知结果只读核对及身份隔离，自然语言理解与追问由 Managed Agent 承担，移动 RN UI/owner 不复制这些规则。
- QCA Managed Deployment 创建不接收 `operationId` 或 `Idempotency-Key`；客户端操作 ID 只用于本地在途防重和回执关联，Custom Tool 事件 ID 可存 metadata 作关联，二者都不构成云端幂等。结果未知可只读查询，但不能保证 exactly-once，不得盲重试。
- C018 已落实并合入 master（见归档记录），本端实施不再受其阻塞；Forward 或本地定时来源不能放行，不新增保活服务、后台权限或调度替代物。
- 获批后经 App 内 owner/业务层直连已证云能力并消费共享语义，使用独立 Android fixture；移动共用 RN UI/owner 只在本片实现一次，C145 复用。不经过 Web BFF 或电脑中转，[HTTP 唯一契约](../../api-contract.md#L1-L11)不作为 App 内传输协议或字段副本。
- 本候选不授权开发、安装或真实任务费用；真实云、Android 设备、任务、周期及时区另批，[项目指引](../../../AGENTS.md)继续适用。

## 独立验证

- 成功：独立 Android App 内 fixture 下，在当前 Bot 对话明确发送“每天 09:00（Asia/Shanghai）生成摘要”；Agent 不弹确认卡、不打开表单，直接通过 Custom Tool 发起调用，App 内业务层只提交一次 Deployment 创建，操作 ID 仅用于在途防重与回执关联，权威回执确认后显示已创建而非已执行。
- 信息不足：输入缺周期或时区的指令；Agent 只在对话追问，补齐前创建调用为零，补齐后直接创建，不追加确认步骤。
- 明确拒绝：注入无权限、周期无效或上游不支持；保留原对话与输入上下文并脱敏提示，不启动本地定时器、不自动重试或显示成功。
- 未知不重发：创建后断网、回执丢失或进后台；返回后操作 ID 只关联本地原提交，按 C018 与能力记录的已证方式只读核对。查询不能保证 exactly-once；无依据保持未知，不排队、盲目重发或按同名/缓存重建。
- 边界：空任务、缺周期、缺失时区、获批周期限制、时区跨日/夏令变化、同一提交的双点/重复键盘事件；语义不明零写，不猜默认时区，同一在途提交不得因重复事件并发创建，未知结果不得靠重试保证只创建一个。
- 跨 PAT 隔离：合成 A/Bot A 在途时切 B/Bot B，释放 A 回执；不能将 A 资源登记到 B、沿 B 身份重发或修改执行归属。
- 共用边界：移动 RN UI 与 App 内 owner fixture 验证同一实现可供 C145 复用，业务规则仍来自 C018，不出现第二份移动 owner 或云字段副本。
- Android 原生：批准后实际检查触控、键盘避让、系统返回时未发送输入、旋转、字体缩放、前后台与杀进程后只读恢复，检查无确认卡/独立表单/详情“新建”入口，并检查脱敏网络记录和运行错误，确认直连 App 内业务层而非 BFF。
- Managed 能力记录已验证客户端退出后的云执行；独立 App 内 fixture 仅证明 Android 对话交互与传输，保活演示、Web/iOS、APK 构建、合成或真实云能力证据不替代 Android 原生验收，本片新增真实云任务、设备和费用仍需另批。
- 本次仅文档，测试、原生预览、安装、真实云创建/触发及用户数据操作未执行。

## 完成判定

C018 落实，移动共用 RN UI/App 内 owner 只实现一次，且 Android 独立 fixture 和实际设备验收通过，才判定本片完成；iOS 仍由 C145 独立验收。
本片不验收 U144 的详情管理或 A144 的执行记录，也不把“本片不含管理”解释为详情页不得管理。
客户端退出后云执行已由 Managed 能力记录证明，但 Android 原生验收不可省略；创建成功不等于该例程某次执行成功，不能凭创建回执或本地计时宣称具体任务已执行。
