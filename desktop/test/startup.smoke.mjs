import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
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
  if (!await available(4000) || !await available(8080)) { t.skip('4000/8080被其他服务占用，未启动或干扰该服务'); return; }
  const data = await mkdtemp(join(tmpdir(), 'qoderbot-desktop-smoke-'));
  const environment = { ...process.env, QODERBOT_DATA_DIR: data };
  delete environment.ELECTRON_RUN_AS_NODE;
  delete environment.CHROME_CRASHPAD_PIPE_NAME;
  const packageDir = process.env.QODERBOT_PACKAGE_DIR || fileURLToPath(new URL('../dist-pack/win-unpacked/', import.meta.url));
  let app;
  try {
    app = await _electron.launch({ executablePath: join(packageDir, 'QoderBot.exe'), args: [], cwd: packageDir, env: environment, chromiumSandbox: true, timeout: 30000 });
    const page = await app.firstWindow();
    await page.getByLabel('Qoder PAT').waitFor({ timeout: 15000 });
    assert.equal(await page.getByLabel('Qoder PAT').getAttribute('type'), 'password');
    const preferences = await app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0];
      const prefs = window.webContents.getLastWebPreferences();
      return { nodeIntegration: prefs.nodeIntegration, sandbox: prefs.sandbox, contextIsolation: prefs.contextIsolation, visible: window.isVisible() };
    });
    assert.equal(preferences.nodeIntegration, false);
    assert.equal(preferences.sandbox, true);
    assert.equal(preferences.contextIsolation, true);
    assert.equal(preferences.visible, true);
  } finally {
    await app?.close();
    await rm(data, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});
