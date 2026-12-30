// 跨端共享几何头像的移动端重导出：矢量数据与受控 SVG 生成器的唯一实现位于
// web/src/bot-avatars.js（Issue #138，零 import、零平台依赖）。
// Metro watchFolders 已包含 ../web/src，Jest/babel 直接转换；mobile/ 不复制任何造型路径或配色表。
// TypeScript 严格类型声明见同目录 bot-avatars.d.ts。
export * from '../../../web/src/bot-avatars.js';
