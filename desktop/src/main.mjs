import { app, BrowserWindow, dialog } from 'electron';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startBackend } from './backend.mjs';
import { createFrontendServer } from './http.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const workspace = dirname(dirname(here));
const resources = app.isPackaged ? process.resourcesPath : join(dirname(here), 'build');
if (process.env.QODERBOT_DATA_DIR) app.setPath('userData', resolve(process.env.QODERBOT_DATA_DIR));
const startup = new AbortController();
let backend;
let frontend;
let window;
let quitting = false;

async function createWindow() {
  window = new BrowserWindow({
    title: 'QoderBot', width: 1080, height: 760, minWidth: 508, minHeight: 480,
    backgroundColor: '#fcfcfc', show: false,
    webPreferences: { preload: join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, partition: 'qoderbot-ui', spellcheck: false },
  });
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, target) => { if (new URL(target).origin !== frontend.url) event.preventDefault(); });
  window.webContents.on('did-finish-load', () => { void window?.webContents.insertCSS(readFileSync(join(here, 'window.css'), 'utf8')); });
  window.once('ready-to-show', () => window?.show());
  window.once('closed', () => { window = null; });
  await window.loadURL(frontend.url);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.show(); window.focus(); } });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('activate', () => { if (!window && frontend && !quitting) void createWindow(); });
  app.on('before-quit', event => {
    if (quitting) return;
    event.preventDefault(); quitting = true; startup.abort();
    void (async () => { await frontend?.close(); await backend?.close(); app.quit(); })();
  });
  app.whenReady().then(async () => {
    const manifest = JSON.parse(readFileSync(join(resources, 'runtime', 'manifest.json'), 'utf8'));
    if (manifest.platform !== process.platform || manifest.arch !== process.arch || !manifest.version.startsWith('v24.')) throw new Error('Desktop runtime does not match this platform');
    const runtime = join(resources, 'runtime', process.platform === 'win32' ? 'node.exe' : 'node');
    const entry = app.isPackaged ? join(resources, 'server', 'server.mjs') : join(workspace, 'server', 'server.mjs');
    backend = await startBackend({ runtime, entry, signal: startup.signal, environment: { PORT: '4000', QODERBOT_CACHE_DIR: join(app.getPath('userData'), 'cache', 'pats') } });
    backend.process.once('exit', () => { if (!quitting) app.quit(); });
    if (quitting) { await backend.close(); return; }
    frontend = await createFrontendServer({ root: join(resources, 'frontend'), backendUrl: backend.url, port: 8080 });
    if (quitting) { await frontend.close(); return; }
    await createWindow();
  }).catch(async () => {
    if (!quitting) dialog.showErrorBox('QoderBot 启动失败', '请检查应用文件及本地 4000/8080 端口。不会连接到其他已运行的后端。');
    await frontend?.close(); await backend?.close(); app.quit();
  });
}
