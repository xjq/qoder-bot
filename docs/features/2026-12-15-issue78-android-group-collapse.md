# 2026-12-15 Issue #78 Android Bot 分组折叠与展开（折叠状态按 PAT 本地持久化）

- 原规划编号：无对应 plan 文件（需求由 Issue #78 正文承载，设计评论明确「无对应 plan 编号，按规范用 Issue 编号」，分支 `ui/issue78-android-group-collapse`）
- Issue：https://github.com/xjq/qoder-bot/issues/78 （已随 PR 合并自动关闭，原生状态 `Done`，分类标签 `ui`）
- PR：https://github.com/xjq/qoder-bot/pull/80 （merge commit `301d845`，2026-12-15 合入 master；head `b76c10c`，base `8610d2f`）
- 类型：新增（Android 移动表现层交互 + 移动专属本地 UI 偏好持久化）
- 适用范围：Android（Expo/RN 表现层 + App 内业务层）；iOS 共享 HomeScreen 代码随动，独立验收另立候选（参照 U174/U175 模式，归档时该候选尚未创建）；Web/桌面/服务器/共享核心零改动，零 HTTP/SSE 与契约版本变化，零新增依赖

## 实际交付范围

仅 mobile 7 文件（+380/−6）：

- `mobile/src/screens/HomeScreen.tsx`：分组标题（含「未分组」）改 `Pressable`，文本箭头 `▸`（折叠）/`▾`（展开）+ 成员数（如「大师荟萃 · 6」），`accessibilityRole="button"`、`accessibilityLabel="展开或收起分组 {title}"`、`accessibilityState.expanded`；各组独立折叠/展开，折叠组 `data=[]` 仅影响展示、标题保留，展开即恢复不重新拉取；挂载与 `revision` 变化时读取恢复，切换即写入；`revision` 重置清空内存折叠态防跨 PAT 串扰。
- `mobile/src/business/ui-prefs.ts`（新增）：独立偏好库 `qoderbot-ui-prefs.sqlite`（WAL），表 `ui_prefs(scope TEXT PRIMARY KEY, value_json TEXT NOT NULL)`，`scope = sha256Hex(pat)`，值为折叠 key 数组（已分组用 `group.id` UUID，「未分组」用哨兵 `__ungrouped__`）；未配置 PAT 读空写 no-op；credentials 读取/开库/JSON 损坏全链路静默降级为默认全部展开。独立于每 PAT 业务缓存库（`qoderbot-pat-*`），缓存重建不丢折叠态；零云调用，不新增分组业务权威表。
- `mobile/src/business/owner.ts` / `mobile-owner.ts`：`BusinessOwner` 可选注入 `UiPrefs`（既有单参构造兼容），暴露 `loadCollapsedGroups` / `saveCollapsedGroups`（缺省读空写 no-op）；`mobile-owner.ts` 装配 `createUiPrefs({ credentials })`；HomeScreen 不接触 PAT 明文。
- 测试：新增 `ui-prefs.test.ts` 7 例、`home-screen.test.tsx` 折叠 describe 11 例（合计 18 新增）；`group-chat-ui.test.tsx` 等两处 fake owner 补桩。

## 行为与边界

- 折叠仅影响展示，不改分页语义：折叠使列表变短可能触发既有 `onEndReached` 继续加载下一页，属既有行为，未新增抑制逻辑。
- 不影响 Bot 选择/切换、长按管理菜单、重命名、移动分组、归档、pending 只读核对、群聊徽标与最近消息预览；折叠组内 Bot 行与管理入口暂不可达，展开即恢复（与 Web 折叠行为一致）。
- 残留 key 清理仅在列表完整加载（`nextPage=null`）时执行，避免分页未加载分组的折叠 key 被误清（对设计非阻塞默认项 4 的安全收窄，PR 正文已披露定案）。
- 其余非阻塞默认项按设计推荐定案：独立 expo-sqlite 偏好库、文本箭头符号、标题附成员数、哨兵 `__ungrouped__`。
- 不做：全部折叠/展开全部、分组排序/嵌套/重命名/删除、拖拽、云端描述写入、任何新增云调用。
- UI 偏好非业务权威：读写失败静默降级默认展开，不弹错、不阻断列表，无 pending 核对机制；云端仍是业务数据权威。

## 实现定位

- [HomeScreen.tsx](../../mobile/src/screens/HomeScreen.tsx)：`UNGROUPED_KEY`（:24）、`collapsedKeys` 状态（:36）、revision 重置（:102-108）、挂载/revision 读取恢复（:110-116）、sections 折叠投影（:131-142）、`toggleGroup` 与收窄清理（:144-154）、分组标题 Pressable 与箭头（:365-369）。
- [ui-prefs.ts](../../mobile/src/business/ui-prefs.ts)：偏好库开库/降级（:10-28）、JSON 解析防御（:29-34）、按 PAT scope 读写（:35-53）。
- [owner.ts](../../mobile/src/business/owner.ts)：可选 UiPrefs 注入与缺省 no-op（:35-45）；[mobile-owner.ts](../../mobile/src/business/mobile-owner.ts)：装配（:7）。
- 测试：[ui-prefs.test.ts](../../mobile/src/test/ui-prefs.test.ts)、[home-screen.test.tsx](../../mobile/src/test/home-screen.test.tsx)。

## 测试与验收

- 合成测试：coding 阶段目标套件 45/45、全量 `npm --prefix mobile test -- --runInBand` 27 套件 516/516（含 18 新增）、`npm --prefix mobile run typecheck` 通过；CI run 49482578392 `CI gate` 与 `Mobile tests & typecheck` 全绿（head `b76c10c`），test 阶段按规范引用不重复跑。覆盖：折叠/展开独立性、箭头与 a11y 翻转、持久化写入/remount 恢复、PAT scope 隔离、读写失败降级、revision 重置重载、残留 key 清理与分页保留、展开态选择/管理菜单回归。
- Android 真机验收：2026-12-15 test 阶段 PASS（报告见 Issue #78 与 PR #80 评论，2026-12-15T11:52Z）。无影云手机 `acp-9tbprwrbfxy73qzdz`（Android 12 / SDK 31 / arm64-v8a），PR 分支本机 `assembleRelease` APK（SHA-256 `ca13c600…3022308`）V2 签名一致覆盖安装保留数据；设备既有授权测试 PAT 与真实分组（6/2/5 Bot）。验收项 A01–A09 全部通过：冷启动无崩溃、点击折叠（成员隐藏/箭头 ▸/计数保留）、再点展开原序恢复无 spinner、多组独立含未分组、`am force-stop` 杀进程重开折叠态恢复、Bot 选择/切换与应用内返回回归、长按管理菜单回归、a11y content-desc 与箭头翻转（`accessibilityState.expanded` 由合成覆盖）、偏好库独立落盘取证（`ui_prefs` 行 scope/value_json 与操作一致，全部展开写回 `[]`）；S01 合成覆盖引用 CI。
- 证据与截图本地留存 `/home/xjq/.qoderwake-cn/data/public-projects/proj_c1d6c2a9/qa-outputs/qoder-bot/20261215-145216-pr80/evidence/`（不入库、不上传评论/图床）；验收 APK 与云手机实例保留供人工核验，设备端 QA 临时副本已清理、应用与登录态保留。

## 未验证面与残留风险

- iOS 独立验收不在本项（共享表现层随动，另立候选，归档时该候选 Issue 尚未创建，待人工评审发布）。
- 真机 PAT 切换隔离与存储故障注入：仅一枚授权测试 PAT、无法注入故障，引用 CI 合成覆盖（ui-prefs.test.ts 7 例）。
- 真实多页分页下的折叠交互：账号 Bot 规模单页即完结（`nextPage=null`），分页保留逻辑引用 CI 合成覆盖。
- 深色主题/字体放大下的折叠标题视觉：本轮仅浅色默认字体；布局为纯文本符号 + 既有 `type.caption`，风险低。
- 云手机为 Android 12，与 Android 16 真机 ROM 差异属残留风险，不以云手机结果外推全真机矩阵。
- 观察项 O1（非本 PR 缺陷）：聊天页硬件返回键会结束 Activity 落到系统上一任务，属既有全 App 行为（`mobile/src` 无 BackHandler 拦截，PR #80 对 `App.tsx`/`ChatScreen.tsx` 零改动），不在 Issue #78 范围；test 报告建议另立候选跟踪，待人工裁定。

## 完成判定

Issue #78 设计评论完成判定（设计范围内代码合入 master、jest/typecheck 通过、Android 真机验收记录随测试报告归档至 `docs/features/`）**满足**，整片完结归档；无对应 plan 文件需删除。iOS 剩余验收面单独跟踪，不冒充本 Issue 完成。