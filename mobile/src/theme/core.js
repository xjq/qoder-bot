// 跨端共享主题纯核心的移动端重导出：算法唯一实现位于 web/src/theme/core.js
// （零 JSON 导入属性、零平台依赖）。Metro watchFolders 已包含 ../web/src，Jest/babel 直接转换。
// TypeScript 严格类型声明见同目录 core.d.ts。
export * from '../../../web/src/theme/core.js';