# QoderBot 统一美术资产（权威源）

本目录是项目跨端公用品牌与视觉资产的**唯一权威源（Single Source of Truth）**，覆盖 Web（服务器版）以及 Windows、macOS、Android、iOS 四个独立客户端。

由于各端打包工具与构建上下文相互隔离（`web/Dockerfile` 仅限 `./web` 上下文、Electron 打包读取 `desktop/assets/`、Expo prebuild 读取 `mobile/assets/`），各端不直接跨目录引用本目录，而是由 [scripts/sync-assets.mjs](../scripts/sync-assets.mjs) 统一同步并由 CI 门禁校验一致性。

## 目录结构与同步映射

| 权威源文件 | 说明 | 同步目标（请勿手工修改） |
|---|---|---|
| `brand/icon.svg` | 品牌应用图标矢量源（1024×1024，含白色圆角底板） | `web/src/assets/favicon.svg` |
| `brand/icon.png` | 品牌应用图标栅格源（1024×1024 PNG） | `web/src/assets/icon.png`<br>`desktop/assets/icon.png`<br>`mobile/assets/icon.png` |
| `brand/icon.icns` | macOS 应用图标包（由 `icon.png` 派生） | `desktop/assets/icon.icns` |
| `brand/mascot-blink.svg` | 工作区空态眨眼形象矢量源（去底板角色本体，参考 [docs/design-system.md](../docs/design-system.md)） | `web/src/assets/mascot-blink.svg`（Windows/macOS 复用同一 Web 产物；Android/iOS 待接入） |

## Bot 几何头像

[新版头像素材](bot-avatars/)包含 20 款造型、12 组配色及推荐款的圆形裁剪版。[设计预览与选色页](../docs/design/bot-avatars/)可用于核对造型和颜色。素材独立存放，不随应用图标同步。Web 接入进度见 [#138](https://github.com/xjq/qoder-bot/issues/138)。

## 更新与校验

修改 `assets/brand/` 中的任意源文件后，在仓库根目录执行：

```sh
# 将权威源同步至各端目录
node scripts/sync-assets.mjs

# 校验各端目标与权威源逐字节一致（CI 自动执行）
node scripts/sync-assets.mjs --check
```

## 不纳入本目录的资产

- **原 DS-Bot 头像与色板**（`web/src/dsbot-ui/characters.js`、`inks.js` 及 `mobile/src/visual/` 对应文件）：属于 DS-Bot 冻结移植源，绑定 `web/scripts/reference.test.mjs` 与第三方开源许可声明，不随品牌资产混放。
- **UI 线性小图标**：Web（DOM `<svg>`）与 Mobile（`react-native-svg`）渲染引擎不同，待跨平台设计系统（[docs/design-system.md](../docs/design-system.md)）接入时再按共享纯数据层统一规划。
- **设计参考稿**（`docs/design/console.png`）：仅作布局视觉参考，不参与客户端打包。
