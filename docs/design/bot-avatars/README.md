# QoderBot 几何头像

[头像文件](../../../assets/bot-avatars/) · [离线选色页](index.html) · [深色预览](dark.png) · [全部 240 种组合](matrix.png) · [分组矢量稿](QoderBot.svg)

![20 款推荐头像](overview.png)

## 选色和导出

从 GitHub 下载 `index.html` 后在浏览器中打开，点选造型，再点击色块即可将整组切换到同一配色。点「推荐配色」恢复每款的推荐色。预览区下方按 32、24、16 像素展示缩略效果。切换深浅背景只影响预览。

普通版适合项目列表。用于会自动裁成圆形的平台时，开启「适配圆形裁剪」再下载，画面四周会增加透明留白。两种模式均可导出透明 PNG（1024 × 1024）和可编辑 SVG。整组矢量稿以造型和颜色命名图层。

## 设计依据

- 从项目 `assets/brand/icon.svg` 和 `assets/brand/mascot-blink.svg` 保留四个眼部椭圆的参数。白眼和黑瞳均右倾 10°，瞳孔靠右，右眼略低。每款只对整组眼睛做等比缩放和位移。「小卷」「角糖」「折方」还保留了额前卷线。
- 参考 [QoderAI 的图标轮廓](https://github.com/QoderAI/Qoderian/blob/main/src/assets/qoder-icon.svg) 的圆弧和斜切线。主绿 `#2ADB5C` 取自本项目图标，与 [Lobe Icons 收录的彩色 Qoder 图标](https://github.com/lobehub/lobe-icons/blob/master/src/Qoder/components/Color.tsx) 一致。其他配色和几何组合为本次设计延展。
- 沿用项目 `web/src/avatar.js` 的 20 个造型标识和 12 个颜色标识。原默认组合 `star/blue` 对应电光蓝「折星」，`squircle/green` 对应 Qoder 绿「小卷」。本目录为独立设计稿，未改动应用的渲染逻辑、已有选择或品牌图标。
