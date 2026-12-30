// 源码守卫用例专用的 Node 内建模块最小类型声明（与 node-crypto.d.ts 同模式）；
// 移动端生产代码不依赖任何 Node 内建模块。
declare module 'node:fs' {
  export function readFileSync(path: string, encoding: string): string;
  export function readdirSync(path: string): string[];
  export function statSync(path: string): { isDirectory(): boolean };
}

declare module 'node:path' {
  export function join(...parts: string[]): string;
  export function resolve(...parts: string[]): string;
}

declare const __dirname: string;
