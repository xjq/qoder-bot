import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

// 桌面更新 feed 门禁合成执行：
//   1) 直接调用 scripts/ci/verify-desktop-feed.mjs 验证 Windows (latest.yml/.exe) 与 macOS (latest-mac.yml/.zip) 门禁；
//   2) 从 release.yml publish 段提取真实 bash 片段，验证上传前复核。

const yaml = (await readFile(new URL('../../.github/workflows/release.yml', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const VERIFY_SCRIPT = fileURLToPath(new URL('../../scripts/ci/verify-desktop-feed.mjs', import.meta.url));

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
const EXE_BYTES = Buffer.from('SYNTHETIC_WIN_EXE_CONTENT_0123456789');

async function fixture(t, {
  dir,
  feed = 'latest-mac.yml',
  ext = '.zip',
  version = '0.2.0',
  bytes = ext === '.exe' ? EXE_BYTES : ZIP_BYTES,
  ymlSha512,
  ymlVersion,
  ymlPath,
  extraArtifact = false,
  omitYml = false,
}) {
  const root = await mkdtemp(join(tmpdir(), 'qoderbot-desktop-feed-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dist = join(root, dir);
  await mkdir(dist, { recursive: true });
  const artifactName = ext === '.exe' ? `QoderBot-Setup-${version}.exe` : `QoderBot-${version}-mac.zip`;
  await writeFile(join(dist, artifactName), bytes);
  if (extraArtifact) await writeFile(join(dist, `QoderBot-extra${ext}`), bytes);
  if (!omitYml) {
    const yml = `version: ${ymlVersion ?? version}\npath: ${ymlPath ?? artifactName}\nsha512: ${ymlSha512 ?? sha512b64(ext === '.exe' ? EXE_BYTES : ZIP_BYTES)}\n`;
    await writeFile(join(dist, feed), yml);
  }
  return root;
}

function runVerifyScript(cwd, { dir = 'desktop/dist-pack', feed = 'latest-mac.yml', ext = '.zip', tag = 'v0.2.0' } = {}) {
  const args = [VERIFY_SCRIPT, '--dir', dir, '--feed', feed, '--ext', ext];
  if (tag) args.push('--tag', tag);
  return spawnSync(process.execPath, args, { cwd, encoding: 'utf8' });
}

function runBlock(script, cwd, tag = 'v0.2.0') {
  return spawnSync(BASH_BIN, ['-c', script], { cwd, encoding: 'utf8', env: { ...process.env, TAG: tag } });
}

test('verify-desktop-feed：macOS 与 Windows 一致时通过，手动无 tag 模式也通过', async t => {
  const macRoot = await fixture(t, { dir: 'desktop/dist-pack', feed: 'latest-mac.yml', ext: '.zip' });
  const macRes = runVerifyScript(macRoot);
  assert.equal(macRes.status, 0, macRes.stderr + macRes.stdout);
  assert.match(macRes.stdout, /latest-mac\.yml verified: version=0\.2\.0 path=QoderBot-0\.2\.0-mac\.zip sha512 OK/);

  const macManual = runVerifyScript(macRoot, { tag: '' });
  assert.equal(macManual.status, 0, macManual.stderr + macManual.stdout);

  const winRoot = await fixture(t, { dir: 'desktop/dist-pack', feed: 'latest.yml', ext: '.exe' });
  const winRes = runVerifyScript(winRoot, { feed: 'latest.yml', ext: '.exe' });
  assert.equal(winRes.status, 0, winRes.stderr + winRes.stdout);
  assert.match(winRes.stdout, /latest\.yml verified: version=0\.2\.0 path=QoderBot-Setup-0\.2\.0\.exe sha512 OK/);
});

test('verify-desktop-feed：拒绝 sha512 不符、版本不符、path 不符、缺 yml 与多产物', async t => {
  const tampered = await fixture(t, { dir: 'desktop/dist-pack', bytes: Buffer.from('TAMPERED') });
  const badSha = runVerifyScript(tampered);
  assert.equal(badSha.status, 1);
  assert.match(badSha.stderr + badSha.stdout, /latest-mac\.yml sha512 does not match artifact hash/);

  const badVersion = await fixture(t, { dir: 'desktop/dist-pack', ymlVersion: '9.9.9' });
  assert.equal(runVerifyScript(badVersion).status, 1);

  const badPath = await fixture(t, { dir: 'desktop/dist-pack', ymlPath: 'other.zip' });
  assert.equal(runVerifyScript(badPath).status, 1);

  const noYml = await fixture(t, { dir: 'desktop/dist-pack', omitYml: true });
  const noYmlRes = runVerifyScript(noYml);
  assert.equal(noYmlRes.status, 1);
  assert.match(noYmlRes.stderr + noYmlRes.stdout, /latest-mac\.yml missing/);

  const twoZips = await fixture(t, { dir: 'desktop/dist-pack', extraArtifact: true });
  const twoRes = runVerifyScript(twoZips);
  assert.equal(twoRes.status, 1);
  assert.match(twoRes.stderr + twoRes.stdout, /expected exactly one \.zip artifact/);
});

test('publish mac 复核：一致通过，sha512 不符与缺 zip 拒发', async t => {
  const script = extractRunBlock('Re-verify macOS assets before upload');
  const ok = await fixture(t, { dir: 'release-mac' });
  assert.equal(runBlock(script, ok).status, 0);
  const tampered = await fixture(t, { dir: 'release-mac', bytes: Buffer.from('TAMPERED') });
  const bad = runBlock(script, tampered);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr + bad.stdout, /mac sha512 mismatch, refusing to publish/);
  const missing = await fixture(t, { dir: 'release-mac', ymlPath: 'absent.zip' });
  const miss = runBlock(script, missing);
  assert.equal(miss.status, 1);
  assert.match(miss.stderr + miss.stdout, /mac zip absent\.zip missing/);
});
