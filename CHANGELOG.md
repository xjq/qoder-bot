# Changelog

本文件记录 QoderBot 每个正式版本的用户向变更。每次发版（推送 `v*` tag 发布 GitHub Release）时同步更新本文件，条目与对应 Release 正文保持一致。

## [0.1.3] - 2026-12-13

本版本为 Web/桌面与 Android 带来 Bot 回复基础 Markdown 渲染和 Bot 列表最近消息预览，并修复 Android 长代码块导致的消息不可达问题。

**✨ 新功能**

- **Bot 回复基础 Markdown 渲染（Web/桌面、Android）**
Bot 回复现可显示标题、有序/无序列表、加粗/斜体/删除线、行内代码、引用块、分割线与代码块（长代码行横向滚动）；你发送的消息保持纯文本。表格、图片、外链、HTML 等不支持的语法一律按字面文本显示，不加载外部资源、不执行任何内容；超长或异常内容自动安全降级为纯文本，原文一字不丢（#45、#46）。
- **Bot 列表最近消息预览（Web/桌面、Android）**
Bot 列表名字下方的副标题由固定「云端对话」改为显示该 Bot 最近一条消息的首句（≤100 字符，单行自适应省略）；无预览数据时回退「云端对话」，不新增云端请求（#38、#39）。

**🐛 修复**

- **Android 长代码块布局缺陷**：修复 Bot 回复含代码块时卡片后出现大块空白、后续消息无法滚动到达的问题；代码块高度现随系统字体放大正确缩放，浅/深主题均验证（#46）。

**📦 发布与更新**

- 发布流水线升级：发版前自动执行归档一致性、全量测试与版本元数据三重门禁，Release 以草稿态完成全部资产与哈希校验后原子公开，失败不产生半成品发布。
- Android 安装包 versionCode 递增至 4，`android-update.json` 更新清单同步更新；已装 0.1.2 正式包的设备可经应用内更新检查升级。
- iOS 独立客户端工程链路配置已合入（#24），为后续 iOS 安装包做准备；本版本仍不提供 iOS 安装包。

**⚠️ 已知限制**

- Windows 安装包未代码签名，首次运行或更新安装可能触发 SmartScreen 安全提示；Windows 应用内更新的真实源升级验收尚未完成。
- macOS 包未签名未公证，首次打开需右键 → 打开；应用内覆盖升级需签名后才可用，当前升级请手动下载新 zip；macOS 真机 GUI 验收尚未完成。
- Android 应用内更新的真机全链路验收（覆盖安装、冷启动恢复等）尚未完成；此前安装测试签名包的设备与正式包签名不同，需卸载后重装（卸载会清除本地数据）。
- Markdown 渲染的 Windows/macOS 原生窗口验收尚未完成（代码已随同一 Web 产物生效）；iOS Markdown 呈现与验收在后续版本提供。
- Bot 列表最近消息预览的 Windows/macOS 真实桌面窗口验收尚未完成；iOS 展示在后续版本提供。
- 部分 Android 设备上软键盘开启时可能遮挡输入框（既有问题，独立跟踪中）。
- 桌面端图片消息仍以占位卡片展示，真图渲染在后续版本提供。
- Firefox 下侧栏滚动条静止时仍显示（Chromium-only 设计）。
- 多会话合并历史的 Windows/macOS/Android/iOS 真机验收尚未完成。

**资产清单**：Windows NSIS 安装包（`.exe`）、`.exe.blockmap`、`latest.yml`；Android 正式签名 APK（`QoderBot-Android-0.1.3.apk`）、`android-update.json`；macOS universal zip（`QoderBot-0.1.3-mac.zip`）、`latest-mac.yml`。

## [0.1.2] - 2026-12-12

本版本带来 Android 应用内更新入口、首个 macOS 安装包，以及欢迎页与侧栏的视觉更新。

**✨ 新功能**

- **Android 应用内更新**
Android 客户端设置页新增「应用更新」区：从官方 GitHub Releases 检查新版本，下载后经 sha256 与正式签名证书双重校验，双重确认后交接系统安装器；任一环节失败都会保留当前应用与用户数据，不会静默安装（#27）。
- **macOS 客户端安装包首次提供**
universal zip（Apple Silicon 与 Intel 通用），含原生应用菜单与 Cmd 快捷键、应用内更新通道；未签名未公证，首次打开需右键 → 打开绕过 Gatekeeper 提示（#25）。
- **欢迎页品牌图标与标语**
未选择 Bot 时，欢迎页标题上方展示产品图标，副标题改为「Just for fun」（#33）。
- **侧栏滚动条自动隐藏**
Bot 列表滚动条静止时隐藏、滚动时显示、停止后短暂余量淡出；零布局位移，隐藏态仍可直接拖拽滚动（#34）。
- **Bot 列表最近消息预览（数据层）**
共享核心现在为每个 Bot 计算最近一条消息的首句预览（≤100 字符，不新增云端请求）；各端列表的展示将在后续版本提供（#37）。

**📦 发布与更新**

- 发布流水线新增 Android 正式签名 APK 资产与 `android-update.json` 更新清单（#28）：v1/v2/v3 验签 + 正式证书指纹断言、versionCode 严格递增门禁，测试签名包永不进入发布链。
- 发布流水线新增 macOS 资产段：universal zip + `latest-mac.yml` 更新源（#25）。
- 本版本是首个同时提供 Windows、Android、macOS 三端资产的 Release。
- Windows 安装包与更新源（`latest.yml`）继续自动构建发布，产物经版本与 sha512 双重校验。

**⚠️ 已知限制**

- Windows 安装包未代码签名，首次运行或更新安装可能触发 SmartScreen 安全提示，属预期行为。
- macOS 包未签名未公证，Gatekeeper 提示属预期；应用内覆盖升级需签名后才可用，当前升级请手动下载新 zip。macOS 真机 GUI 验收尚未完成。
- Android 应用内更新的真机全链路验收（覆盖安装、冷启动恢复等）尚未完成，本版本 Release 是其首个正式更新源；此前安装测试签名包的设备与正式包签名不同，无法覆盖升级，需卸载后重装（卸载会清除本地数据）。
- Bot 列表最近消息预览的各端界面展示尚未接入（数据层已就绪）。
- Firefox 下侧栏滚动条静止时仍显示（本期为 Chromium-only 设计）。
- 桌面端图片消息仍以占位卡片展示，真图渲染在后续版本提供。
- 多会话合并历史的 Windows/macOS/Android/iOS 真机验收尚未完成。

**资产清单**：Windows NSIS 安装包（`.exe`）、`.exe.blockmap`、`latest.yml`；Android 正式签名 APK（`QoderBot-Android-0.1.2.apk`）、`android-update.json`；macOS universal zip（`QoderBot-0.1.2-mac.zip`）、`latest-mac.yml`。

## [0.1.1] - 2026-12-08

本版本带来多会话合并历史与 Windows 应用内更新。

**✨ 新功能**

- **多会话历史合并显示**
同一 Bot 存在多个云端会话时，聊天页现在把全部会话的消息按时间顺序无感合并为一条完整时间线，并自动连接最老的可用会话；发送、打断与实时更新仍只作用于当前会话，历史不再割裂（#30）。
- **Windows 应用内更新**
设置页新增「应用更新」区：检查更新、查看下载进度、确认后重启安装。更新包固定来自官方 GitHub Releases 源并经过 sha512 校验，任一环节失败都会保留当前安装与用户数据；安装前必须明确确认，不会静默更新（#16）。
注意：0.1.0 未内置更新组件，本次请手动下载安装 0.1.1；此后的版本即可在应用内更新。
- **Windows 菜单栏默认隐藏**
客户端窗口不再常驻显示默认菜单栏，界面更简洁；按 Alt 可临时呼出，常用快捷键不受影响（#18）。

**📦 发布与更新**

- Windows 安装包与更新源（`latest.yml`）继续由发布流水线自动构建并发布，产物经版本与 sha512 双重校验。
- Android 正式签名能力已在 CI 就绪（正式签名身份 + v1/v2/v3 验签，#31）；Android 安装包随后续版本提供，本版本 Release 资产仍为 Windows。
- Android 应用内更新的核心逻辑已就绪（#20），设置入口与原生安装能力在后续版本提供。

**⚠️ 已知限制**

- Windows 安装包未代码签名，首次运行或更新安装可能触发 SmartScreen 安全提示，属预期行为。
- 本版本 Release 资产仅 Windows；macOS/Linux/Android/iOS 安装包不随本版本提供。
- 多会话合并历史已完成 Web 真实浏览器验收；Windows/macOS/Android/iOS 真机验收尚未完成。
- 经真实更新源（GitHub Releases）的应用内升级全链路尚待本版本发布后真机复验（本地更新源矩阵已在 Windows 真机通过）。
- Android 应用内更新暂不可用（核心逻辑就绪，界面与原生安装在后续版本交付）。
- 桌面端图片消息仍以占位卡片展示，真图渲染在后续版本提供。

**资产清单**：Windows NSIS 安装包（`.exe`）、`.exe.blockmap`、`latest.yml`（更新源元数据）。

## [0.1.0] - 2026-12-06

首个正式版本。QoderBot 是基于 Qoder Cloud Agent 的 AI 聊天客户端，本版本交付单用户聊天闭环：配置 PAT 即可创建和管理自己的云端 Bot，随时流式对话、上传文件，并通过 Windows 安装包或服务器版（Web/Docker）使用。

**✨ 新功能**

- **Windows 桌面客户端**
独立安装包（NSIS），内置受信任业务层与本地缓存；支持附件按钮、拖拽、粘贴三种方式上传文件（#2）。
- **Bot 管理**
PAT 配置与启动自动恢复、Bot 创建/分组/归档、会话复用与消息历史分页；列表只显示 `qoderbot_` 前缀的专属云端 Agent，其它 Agent 不再混入（#4）。
- **流式聊天**
SSE 增量输出、断线自动补齐、随时打断当前轮并在同会话继续。
- **对话创建定时任务**
新建 Bot 支持在聊天中直接创建云端定时任务；任务的读取、修改、启停、归档核心能力已就绪，可视化管理界面将在后续版本提供（#8）。
- **多端共用核心**
服务器版（Web/Docker 部署）、Windows 桌面与 Android（Expo）共用同一业务核心；本版本 Release 资产为 Windows 安装包，Android 正式签名包随后续版本发布。

**🐛 修复**

- 修复公网 HTTP（非 HTTPS）入口点击「新建 Bot」「创建新分组」「添加附件」时整页白屏的问题：非安全上下文 UUID 回退 + 顶层错误边界，异常时降级为可刷新的提示页（#6）。

**📦 发布与更新**

- 建立自动发布流水线：推送版本 tag 后 CI 自动构建 Windows 安装包并挂载 GitHub Release，产物经版本与 sha512 双重校验（#12、#23）。
- Release 附带 `latest.yml` 更新源，为后续 Windows 应用内自动更新做准备。

**⚠️ 已知限制**

- Windows 安装包暂未代码签名，首次运行可能触发系统安全提示。
- 应用内自动更新尚未接入，升级请手动下载新安装包。
- 桌面端图片消息暂以占位卡片展示，真图渲染在后续版本提供。
- 定时任务的可视化管理界面、主题外观升级未包含在本版本。
- macOS/iOS 尚未完成独立验收；Android 正式签名与应用内更新在后续版本交付。

**资产清单**：Windows NSIS 安装包（`.exe`）、`.exe.blockmap`、`latest.yml`（更新源元数据）。

[0.1.3]: https://github.com/xjq/qoder-bot/releases/tag/v0.1.3
[0.1.2]: https://github.com/xjq/qoder-bot/releases/tag/v0.1.2
[0.1.1]: https://github.com/xjq/qoder-bot/releases/tag/v0.1.1
[0.1.0]: https://github.com/xjq/qoder-bot/releases/tag/v0.1.0