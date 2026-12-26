import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, safeStorage } from 'electron';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFrontendServer } from './http.mjs';
import { createDesktopRuntime } from './runtime.mjs';
import { installBusinessIpc } from './ipc.mjs';
import { createUpdateManager } from './updates.mjs';
import { macMenuTemplate } from './menu.mjs';
import { resolveWindowBackgroundColor, watchNativeTheme } from './window-theme.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const workspace = dirname(dirname(here));
const resources = app.isPackaged ? process.resourcesPath : join(dirname(here), 'build');
if (process.env.QODERBOT_DATA_DIR) app.setPath('userData', resolve(process.env.QODERBOT_DATA_DIR));
let business;
let frontend;
let ipc;
let updates;
let window;
let quitting = false;
let closing;
let unwatchNativeTheme;

async function createWindow() {
  window = new BrowserWindow({
    title: 'QoderBot', width: 1080, height: 760, minWidth: 508, minHeight: 480,
    // v0.2.0 画布色随系统深浅：深色冷启动不再白闪；渲染进程 startTheme() 首帧前写入 --qb-* 变量。
    backgroundColor: resolveWindowBackgroundColor(nativeTheme.shouldUseDarkColors),
    show: false, autoHideMenuBar: true, icon: join(here, '../assets/icon.png'),
    // persist: 前缀让渲染层 Session 落盘（userData/Partitions/persist:qoderbot-ui），外观偏好 localStorage
    // 退出重启后保留（验收标准 3）。该分区仍独立于 defaultSession 与更新器 netSession；渲染层只写主题偏好，
    // PAT/凭据与业务缓存均在主进程 safeStorage/SQLite，不进入渲染层存储。CSP/权限/导航/IPC 白名单不变。
    webPreferences: { preload: join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, partition: 'persist:qoderbot-ui', spellcheck: false },
  });
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, target) => { if (new URL(target).origin !== frontend.url) event.preventDefault(); });
  window.webContents.on('did-finish-load', () => { void window?.webContents.insertCSS(readFileSync(join(here, 'window.css'), 'utf8')); });
  window.once('ready-to-show', () => window?.show());
  window.once('closed', () => { window = null; });
  await window.loadURL(frontend.url);
}

function closeResources() {
  closing ??= (async () => {
    unwatchNativeTheme?.();
    updates?.dispose();
    await ipc?.close();
    await business?.shutdown();
    await frontend?.close();
  })();
  return closing;
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.show(); window.focus(); } });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('activate', () => { if (!window && frontend && !quitting) void createWindow(); });
  app.on('before-quit', event => {
    if (quitting) return;
    event.preventDefault(); quitting = true;
    void closeResources().finally(() => app.quit());
  });
  app.whenReady().then(async () => {
    const manifest = JSON.parse(readFileSync(join(resources, 'manifest.json'), 'utf8'));
    if (manifest.platform !== process.platform || manifest.arch !== process.arch || manifest.transport !== 'ipc'
      || manifest.electron !== process.versions.electron) throw new Error('Desktop runtime does not match this package');
    business = await createDesktopRuntime({ businessRoot: workspace,
      dataDirectory: app.getPath('userData'), safeStorage });
    if (quitting) { await business.shutdown(); return; }
    frontend = await createFrontendServer({ root: join(resources, 'frontend'), port: 8080 });
    if (quitting) { await business.shutdown(); await frontend.close(); return; }
    // Windows/macOS updater (D204, Issue #25); a missing module degrades to an explicit error state, never a startup failure.
    let autoUpdater = null;
    if (process.platform === 'win32' || process.platform === 'darwin') {
      // autoUpdater is a getter export that ESM named imports miss; fall back to the CJS default namespace.
      try { const ns = await import('electron-updater'); autoUpdater = ns.autoUpdater ?? ns.default?.autoUpdater ?? null; } catch { autoUpdater = null; }
    }
    updates = createUpdateManager({
      // The guard must sit on the executor's own partition session, not defaultSession or the window partition.
      updater: autoUpdater, session: autoUpdater?.netSession ?? null,
      showDialog: options => (window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options)).then(result => result.response),
      env: process.env, isPackaged: app.isPackaged, platform: process.platform, currentVersion: app.getVersion(),
    });
    ipc = installBusinessIpc({ ipcMain, runtime: business, updates, getWindow: () => window, origin: frontend.url });
    // The Windows hidden-menu-bar scheme (#17) must not carry over: mac gets a native application menu.
    if (process.platform === 'darwin') Menu.setApplicationMenu(Menu.buildFromTemplate(macMenuTemplate({ isPackaged: app.isPackaged })));
    // 系统深浅切换时同步窗口底色（只影响壳层，不新增 IPC、不触碰业务与凭据存储）。
    unwatchNativeTheme = watchNativeTheme(nativeTheme, () => window);
    await createWindow();
    // One startup check, async and non-blocking; failures land in the update state only.
    void updates.check().catch(() => {});
  }).catch(async error => {
    if (!quitting) dialog.showErrorBox('QoderBot 启动失败', error?.code === 'CACHE_ERROR'
      ? 'Windows 凭据保护或本地缓存不可用。不会降级为明文保存。'
      : '请检查应用文件和本地 8080 静态资源端口。桌面业务不依赖独立后端。');
    await closeResources();
    app.quit();
  });
}
