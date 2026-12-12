import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import test from 'node:test';

// Issue #25 mac 门禁合成执行：从 release.yml 提取真实 bash 片段，用合成 zip/latest-mac.yml
// 夹具验证 happy / 拒绝 / 边界路径（同 D001/D002 验证法）。不触网、不读真实 secret。

const yaml = (await readFile(new URL('../../.github/workflows/release.yml', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');

const BASH_BIN = process.platform === 'win32' && existsSync('C:\\Program Files\\Git\\bin\\bash.exe')
  ? 'C:\\Program Files\\Git\\bin\\bash.exe'
  : 'bash';

function extractRunBlock(stepName) {
  const lines = yaml.split('\n');
  const nameIdx = lines.findIndex(l => l.trim() === `- name: ${stepName}`);
  assert.ok(nameIdx >= 0, `step not found: ${stepName}`);
  let runIdx = -1;
  for (let i = nameIdx + 1; i < lines.length; i++) {
    if (/^      - /.test(lines[i])) break;
    if (/^        run: \|$/.test(lines[i])) { runIdx = i; break; }
  }
  assert.ok(runIdx >= 0, `run block not found for step: ${stepName}`);
  const out = [];
  for (let i = runIdx + 1; i < lines.length; i++) {
    const l = lines[i];
    if (l.trim() === '') { out.push(''); continue; }
    if (l.startsWith('          ')) out.push(l.slice(10));
    else break;
  }
  return out.join('\n');
}

const sha512b64 = bytes => createHash('sha512').update(bytes).digest('base64');
const ZIP_BYTES = Buffer.from('SYNTHETIC_MAC_ZIP_CONTENT_0123456789');

async function fixture(t, { dir, version = '0.2.0', zipBytes = ZIP_BYTES, ymlSha512, ymlVersion, ymlPath, extraZip = false, omitYml = false }) {
  const root = await mkdtemp(join(tmpdir(), 'qoderbot-mac-gates-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dist = join(root, dir);
  await mkdir(dist, { recursive: true });
  const zipName = `QoderBot-${version}-mac.zip`;
  await writeFile(join(dist, zipName), zipBytes);
  if (extraZip) await writeFile(join(dist, 'QoderBot-extra-mac.zip'), ZIP_BYTES);
  if (!omitYml) {
    const yml = `version: ${ymlVersion ?? version}\npath: ${ymlPath ?? zipName}\nsha512: ${ymlSha512 ?? sha512b64(ZIP_BYTES)}\n`;
    await writeFile(join(dist, 'latest-mac.yml'), yml);
  }
  return root;
}

function runBlock(script, cwd, tag = 'v0.2.0') {
  return spawnSync(BASH_BIN, ['-c', script], { cwd, encoding: 'utf8', env: { ...process.env, TAG: tag } });
}

test('mac-assets latest-mac.yml 自检：版本/path/sha512 一致时通过', async t => {
  const script = extractRunBlock('Verify latest-mac.yml against zip hash');
  const root = await fixture(t, { dir: 'desktop/dist-pack' });
  const res = runBlock(script, root);
  assert.equal(res.status, 0, res.stderr + res.stdout);
  assert.match(res.stdout, /latest-mac\.yml verified: version=0\.2\.0 path=QoderBot-0\.2\.0-mac\.zip sha512 OK/);
});

test('mac-assets 自检拒绝 sha512 不符、版本不符、path 不符、缺 yml 与多 zip', async t => {
  const script = extractRunBlock('Verify latest-mac.yml against zip hash');
  const tampered = await fixture(t, { dir: 'desktop/dist-pack', zipBytes: Buffer.from('TAMPERED') });
  const badSha = runBlock(script, tampered);
  assert.equal(badSha.status, 1);
  assert.match(badSha.stderr + badSha.stdout, /latest-mac\.yml sha512 does not match zip hash/);
  const badVersion = await fixture(t, { dir: 'desktop/dist-pack', ymlVersion: '9.9.9' });
  assert.equal(runBlock(script, badVersion).status, 1);
  const badPath = await fixture(t, { dir: 'desktop/dist-pack', ymlPath: 'other.zip' });
  assert.equal(runBlock(script, badPath).status, 1);
  const noYml = await fixture(t, { dir: 'desktop/dist-pack', omitYml: true });
  const noYmlRes = runBlock(script, noYml);
  assert.equal(noYmlRes.status, 1);
  assert.match(noYmlRes.stderr + noYmlRes.stdout, /latest-mac\.yml missing/);
  const twoZips = await fixture(t, { dir: 'desktop/dist-pack', extraZip: true });
  const twoRes = runBlock(script, twoZips);
  assert.equal(twoRes.status, 1);
  assert.match(twoRes.stderr + twoRes.stdout, /expected exactly one mac zip/);
});

test('publish mac 复核：一致通过，sha512 不符与缺 zip 拒发', async t => {
  const script = extractRunBlock('Re-verify macOS assets before upload');
  const ok = await fixture(t, { dir: 'release-mac' });
  assert.equal(runBlock(script, ok).status, 0);
  const tampered = await fixture(t, { dir: 'release-mac', zipBytes: Buffer.from('TAMPERED') });
  const bad = runBlock(script, tampered);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr + bad.stdout, /mac sha512 mismatch, refusing to publish/);
  const missing = await fixture(t, { dir: 'release-mac', ymlPath: 'absent.zip' });
  const miss = runBlock(script, missing);
  assert.equal(miss.status, 1);
  assert.match(miss.stderr + miss.stdout, /mac zip absent\.zip missing/);
});