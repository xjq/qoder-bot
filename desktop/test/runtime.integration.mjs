import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

test('Windows Electron实际主进程支持SQLite与系统凭据保护', { timeout: 30000 }, async t => {
  if (process.platform !== 'win32') { t.skip('此项仅验收Windows'); return; }
  const { ensureElectronRuntime } = await import('../scripts/electron-runtime.mjs');
  const electron = await ensureElectronRuntime();
  const directory = await mkdtemp(join(tmpdir(), 'qoderbot-electron-runtime-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const entry = join(directory, 'probe.cjs');
  await writeFile(entry, `const {app,safeStorage}=require('electron');
const {DatabaseSync}=require('node:sqlite');
app.setPath('userData',${JSON.stringify(directory)});
app.whenReady().then(()=>{
 const database=new DatabaseSync(':memory:');
 database.exec('CREATE TABLE probe(value TEXT)');
 database.prepare('INSERT INTO probe VALUES (?)').run('ok');
 const sqlite=database.prepare('SELECT value FROM probe').get().value==='ok';
 database.close();
 const available=safeStorage.isEncryptionAvailable();
 const plaintext='synthetic-runtime-probe';
 const encrypted=available?safeStorage.encryptString(plaintext):null;
 const encryptedAtRest=!!encrypted&&!encrypted.includes(Buffer.from(plaintext));
 const roundTrip=!!encrypted&&safeStorage.decryptString(encrypted)===plaintext;
 console.log(JSON.stringify({electron:process.versions.electron,node:process.versions.node,sqlite,available,encryptedAtRest,roundTrip}));
 app.quit();
}).catch(()=>{console.error('Runtime capability probe failed');app.exit(1);});`);
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.CHROME_CRASHPAD_PIPE_NAME;
  const result = await new Promise((resolve, reject) => {
    const child = spawn(electron, [entry], { env, cwd: directory, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', chunk => { output = (output + chunk).slice(-4096); });
    child.stderr.resume();
    const timer = setTimeout(() => { child.kill(); reject(new Error('Electron runtime probe timed out')); }, 25000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', (code, signal) => { clearTimeout(timer); resolve({ code, signal, output }); });
  });
  assert.equal(result.code, 0, `Electron exited before capability confirmation: ${result.code}/${result.signal}`);
  const confirmation = JSON.parse(result.output.trim().split(/\r?\n/).at(-1));
  assert.match(confirmation.electron, /^45\./);
  assert.match(confirmation.node, /^24\./);
  for (const key of ['sqlite', 'available', 'encryptedAtRest', 'roundTrip']) assert.equal(confirmation[key], true, key);
  const artifacts = fileURLToPath(new URL('../build/', import.meta.url));
  await mkdir(artifacts, { recursive: true });
  await writeFile(join(artifacts, 'windows-runtime-check.json'), JSON.stringify({
    checkedAt: new Date().toISOString(), executable: electron, ...confirmation,
  }, null, 2) + '\n');
});
