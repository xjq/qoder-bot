import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { _electron } from '../../web/node_modules/playwright-core/index.mjs';

async function available(port) {
  const server = createServer();
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
    await new Promise(resolve => server.close(resolve));
    return true;
  } catch { return false; }
}

test('Windows目录包启动到安全配置门禁，不读取用户实际缓存', { timeout: 60000 }, async t => {
  if (process.platform !== 'win32') { t.skip('本项只验证Windows目录包'); return; }
  if (!await available(8080)) { t.skip('8080被其他静态服务占用，未启动或干扰该服务'); return; }
  const data = await mkdtemp(join(tmpdir(), 'qoderbot-desktop-smoke-'));
  const environment = { ...process.env, QODERBOT_DATA_DIR: data };
  delete environment.ELECTRON_RUN_AS_NODE;
  delete environment.CHROME_CRASHPAD_PIPE_NAME;
  const sourcePackage = process.env.QODERBOT_PACKAGE_DIR || fileURLToPath(new URL('../dist-pack/win-unpacked/', import.meta.url));
  const packageDir = join(data, 'package');
  let app;
  try {
    // ZIP extraction inherits destination labels instead of the workspace's Low label.
    const preparation = spawnSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
      '$ErrorActionPreference="Stop"; Add-Type -AssemblyName System.IO.Compression.FileSystem; $zip=Join-Path $env:QODERBOT_GUI_FIXTURE "client.zip"; [System.IO.Compression.ZipFile]::CreateFromDirectory($env:QODERBOT_GUI_SOURCE,$zip,[System.IO.Compression.CompressionLevel]::Fastest,$false); $target=Join-Path $env:QODERBOT_GUI_FIXTURE "package"; [System.IO.Compression.ZipFile]::ExtractToDirectory($zip,$target); $original=(Get-FileHash -LiteralPath (Join-Path $env:QODERBOT_GUI_SOURCE "QoderBot.exe") -Algorithm SHA256).Hash; $copied=(Get-FileHash -LiteralPath (Join-Path $target "QoderBot.exe") -Algorithm SHA256).Hash; if($original -ne $copied){throw "GUI package checksum mismatch"}'],
    { env: { ...process.env, QODERBOT_GUI_SOURCE: sourcePackage, QODERBOT_GUI_FIXTURE: data }, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.equal(preparation.status, 0, preparation.stderr || preparation.error?.message);
    app = await _electron.launch({ executablePath: join(packageDir, 'QoderBot.exe'), args: [], cwd: packageDir, env: environment, chromiumSandbox: true, timeout: 30000 });
    const page = await app.firstWindow();
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.getByLabel('Qoder PAT').waitFor({ timeout: 15000 });
    await app.evaluate(({ BrowserWindow }) => new Promise((resolve, reject) => {
      const window = BrowserWindow.getAllWindows()[0];
      if (window.isVisible()) { resolve(); return; }
      const timer = setTimeout(() => { window.removeListener('show', shown); reject(new Error('Native window show timeout')); }, 10000);
      function shown() { clearTimeout(timer); resolve(); }
      window.once('show', shown);
    }));
    assert.equal(await page.getByLabel('Qoder PAT').getAttribute('type'), 'password');
    const preferences = await app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0];
      const prefs = window.webContents.getLastWebPreferences();
      return { nodeIntegration: prefs.nodeIntegration, sandbox: prefs.sandbox, contextIsolation: prefs.contextIsolation, visible: window.isVisible(),
        menuBarAutoHide: window.isMenuBarAutoHideEnabled(), menuBarVisible: window.isMenuBarVisible() };
    });
    assert.equal(preferences.nodeIntegration, false);
    assert.equal(preferences.sandbox, true);
    assert.equal(preferences.contextIsolation, true);
    assert.equal(preferences.visible, true);
    assert.equal(preferences.menuBarAutoHide, true);
    assert.equal(preferences.menuBarVisible, false);
    const credentialInputEmpty = await page.getByLabel('Qoder PAT').inputValue() === '';
    const ipcAvailable = await page.evaluate(() => typeof window.qoderbot?.getConfig === 'function');
    assert.equal(credentialInputEmpty, true);
    assert.equal(ipcAvailable, true);
    assert.deepEqual(pageErrors, []);
    const artifacts = fileURLToPath(new URL('../build/', import.meta.url));
    await mkdir(artifacts, { recursive: true });
    await page.screenshot({ path: join(artifacts, 'windows-startup.png') });
    await writeFile(join(artifacts, 'windows-gui-check.json'), JSON.stringify({
      checkedAt: new Date().toISOString(), sourcePackage, packageBytesIdentical: true,
      ...preferences, credentialInputEmpty, ipcAvailable, pageErrors,
    }, null, 2) + '\n');
  } finally {
    await app?.close();
    await rm(data, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});
