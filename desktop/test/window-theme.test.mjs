import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveWindowBackgroundColor, watchNativeTheme, WINDOW_BACKGROUND } from '../src/window-theme.mjs';

test('窗口底色映射 v0.2.0 画布色：深色 #171716 / 浅色 #FFFFFF', () => {
  assert.equal(resolveWindowBackgroundColor(true), '#171716');
  assert.equal(resolveWindowBackgroundColor(false), '#FFFFFF');
  assert.deepEqual(WINDOW_BACKGROUND, { light: '#FFFFFF', dark: '#171716' });
  const tokens = JSON.parse(readFileSync(new URL('../../docs/design-tokens.json', import.meta.url), 'utf8'));
  assert.equal(resolveWindowBackgroundColor(false), tokens.color.profiles.console.light.canvas);
  assert.equal(resolveWindowBackgroundColor(true), tokens.color.profiles.console.dark.canvas);
});

test('系统主题变化同步现存窗口底色；窗口缺失或已销毁时不调用', () => {
  const listeners = new Map();
  const nativeTheme = {
    shouldUseDarkColors: false,
    on: (event, listener) => listeners.set(event, listener),
    removeListener: (event, listener) => { if (listeners.get(event) === listener) listeners.delete(event); },
  };
  const calls = [];
  let window = { setBackgroundColor: color => calls.push(color), isDestroyed: () => false };
  const unwatch = watchNativeTheme(nativeTheme, () => window);
  assert.equal(listeners.has('updated'), true);

  nativeTheme.shouldUseDarkColors = true;
  listeners.get('updated')();
  assert.deepEqual(calls, ['#171716']);

  window = null;
  listeners.get('updated')();
  window = { setBackgroundColor: color => calls.push(color), isDestroyed: () => true };
  listeners.get('updated')();
  assert.deepEqual(calls, ['#171716']);

  window = { setBackgroundColor: color => calls.push(color), isDestroyed: () => false };
  nativeTheme.shouldUseDarkColors = false;
  listeners.get('updated')();
  assert.deepEqual(calls, ['#171716', '#FFFFFF']);

  unwatch();
  assert.equal(listeners.has('updated'), false);
});

test('main.mjs 创建窗口按 nativeTheme 取底色，订阅系统主题并在退出时解除', () => {
  const main = readFileSync(new URL('../src/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /import \{ app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, safeStorage \} from 'electron'/);
  assert.match(main, /backgroundColor: resolveWindowBackgroundColor\(nativeTheme\.shouldUseDarkColors\)/);
  assert.equal(main.includes('#fcfcfc'), false);
  assert.match(main, /unwatchNativeTheme = watchNativeTheme\(nativeTheme, \(\) => window\)/);
  assert.match(main, /unwatchNativeTheme\?\.\(\)/);
  // 安全边界与首帧显示策略不变：不新增 IPC，ready-to-show 后才显示窗口。
  assert.match(main, /window\.once\('ready-to-show', \(\) => window\?\.show\(\)\)/);
});

test('渲染层使用持久分区，外观偏好退出重启后保留（验收标准 3 回归守卫）', () => {
  const main = readFileSync(new URL('../src/main.mjs', import.meta.url), 'utf8');
  // 非持久 partition（无 persist: 前缀）的 Session 为内存态，localStorage 退出即丢弃，
  // 会导致「选深色→退出→重启回到浅色」。必须使用 persist: 前缀的独立分区。
  const match = main.match(/partition:\s*'([^']+)'/);
  assert.ok(match, 'BrowserWindow 必须显式声明 partition');
  assert.equal(match[1], 'persist:qoderbot-ui');
  assert.ok(match[1].startsWith('persist:'), 'partition 必须为持久会话，渲染层 localStorage 才能落盘');
  // 分区仍独立于 defaultSession/更新器会话；冻结的安全配置零改动。
  assert.match(main, /contextIsolation: true/);
  assert.match(main, /sandbox: true/);
  assert.match(main, /nodeIntegration: false/);
  assert.match(main, /preload: join\(here, 'preload\.cjs'\)/);
});

test('web/index.html 初始 theme-color 对齐 v0.2.0 浅色画布', () => {
  const html = readFileSync(new URL('../../web/index.html', import.meta.url), 'utf8');
  assert.match(html, /<meta name="theme-color" content="#FFFFFF" \/>/);
});

test('持久分区只落盘偏好：前端静态资源 no-store，应用更新不会命中陈旧缓存', () => {
  const http = readFileSync(new URL('../src/http.mjs', import.meta.url), 'utf8');
  // 持久 Session 会落盘 localStorage（主题偏好），但静态资源与 API 均 no-store，
  // 因此 web/dist 更新后不会从磁盘缓存读到旧 index.html/旧哈希资源。
  const noStore = http.match(/'Cache-Control':\s*'no-store'/g) ?? [];
  assert.ok(noStore.length >= 2, '静态资源与 JSON 响应都必须 no-store');
});