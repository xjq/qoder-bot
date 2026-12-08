import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, chmod, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import test from 'node:test';

// D002（Issue #28）门禁合成夹具矩阵：从 release.yml 提取真实 bash 门禁片段，
// 用 mock gh + 合成夹具执行，验证 happy / 拒绝 / 边界路径（设计 §8.1，同 D001 PR #23 验证法）。
// 不触网、不读真实 secret、不改生产代码；mock gh 仅按夹具回放 Release/Actions API 响应。

const yaml = await readFile(new URL('../../.github/workflows/release.yml', import.meta.url), 'utf8');

// 按步骤名提取 run: | 块（内容缩进 10 空格），还原为可执行 bash。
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

const MOCK_GH = `#!/usr/bin/env bash
set -uo pipefail
cmd="\${1:-}"; shift || true
case "$cmd" in
  release)
    sub="\${1:-}"; shift || true
    case "$sub" in
      list)
        if [ -n "\${GH_FAIL_LIST:-}" ]; then echo "mock gh: simulated API failure" >&2; exit 1; fi
        cat "$GH_FIXTURE_DIR/releases.json" ;;
      view)
        tag="\${1:-}"
        f="$GH_FIXTURE_DIR/release-\${tag}.json"
        if [ ! -f "$f" ]; then exit 1; fi
        cat "$f" ;;
      upload) printf '%s\\n' "$@" >> "$GH_FIXTURE_DIR/uploads.log"; exit 0 ;;
      create) exit 0 ;;
      *) exit 2 ;;
    esac ;;
  api)
    endpoint="\${1:-}"
    case "$endpoint" in
      */releases/tags/*) tag="\${endpoint##*/}"; cat "$GH_FIXTURE_DIR/release-\${tag}.json" ;;
      */releases/assets/*) id="\${endpoint##*/}"; f="$GH_FIXTURE_DIR/asset-\${id}"; if [ ! -f "$f" ]; then exit 1; fi; cat "$f" ;;
      *) exit 2 ;;
    esac ;;
  *) exit 2 ;;
esac
`;

const APK_BYTES = Buffer.from('synthetic-apk-content-for-d002-gate-fixture');
const APK_SHA = createHash('sha256').update(APK_BYTES).digest('hex');
const APK_NAME = 'QoderBot-Android-0.1.1.apk';
const assetUrl = id => `https://api.github.com/repos/xjq/qoder-bot/releases/assets/${id}`;

async function setupWorkspace(t) {
  const dir = await mkdtemp(join(tmpdir(), 'd002-gate-'));
  const bin = join(dir, 'bin');
  const fixtures = join(dir, 'fixtures');
  const work = join(dir, 'release-android');
  await mkdir(bin, { recursive: true });
  await mkdir(fixtures, { recursive: true });
  await mkdir(work, { recursive: true });
  await writeFile(join(bin, 'gh'), MOCK_GH);
  await chmod(join(bin, 'gh'), 0o755);
  t.after(() => rm(dir, { recursive: true, force: true }));
  return { dir, bin, fixtures, work };
}

function runGate(ws, stepName, extraEnv = {}) {
  return spawnSync('bash', ['-c', extractRunBlock(stepName)], {
    cwd: ws.dir,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${ws.bin}:${process.env.PATH}`,
      GH_FIXTURE_DIR: ws.fixtures,
      GH_TOKEN: 'test-token',
      GITHUB_REPOSITORY: 'xjq/qoder-bot',
      TAG: 'v0.1.1',
      ...extraEnv,
    },
  });
}

async function writeApkAndMeta(ws, metaOverrides = {}) {
  await writeFile(join(ws.work, APK_NAME), APK_BYTES);
  const meta = { versionCode: 2, versionName: '0.1.1', sha256: APK_SHA, package: 'com.qoderbot.mobile', ...metaOverrides };
  await writeFile(join(ws.work, 'android-meta.json'), JSON.stringify(meta));
}

const writeReleaseAssets = (ws, tag, assets) =>
  writeFile(join(ws.fixtures, `release-${tag}.json`), JSON.stringify({ assets }));
const writeAsset = (ws, id, content) =>
  writeFile(join(ws.fixtures, `asset-${id}`), content);
const writeReleasesList = (ws, tags) =>
  writeFile(join(ws.fixtures, 'releases.json'), JSON.stringify(tags.map(tagName => ({ tagName }))));

// 当前 tag 的已发布资产：APK(id 1001) + 清单(id 1002)，清单 url 逐字指向 APK 资产。
async function seedPublishedRelease(ws, { manifestOverrides = {}, apkUrl = assetUrl(1001), includeApk = true, includeManifest = true } = {}) {
  const assets = [];
  if (includeApk) assets.push({ name: APK_NAME, url: apkUrl, id: 1001, size: APK_BYTES.length });
  if (includeManifest) assets.push({ name: 'android-update.json', url: assetUrl(1002), id: 1002 });
  assets.push({ name: 'QoderBot-Setup-0.1.1.exe', url: assetUrl(1003), id: 1003 });
  await writeReleaseAssets(ws, 'v0.1.1', assets);
  await writeAsset(ws, 1001, APK_BYTES);
  const manifest = { versionCode: 2, url: assetUrl(1001), sha256: APK_SHA, ...manifestOverrides };
  await writeAsset(ws, 1002, JSON.stringify(manifest));
}

// ── 门禁 1：上传前 sha256 绑定 + meta/tag 一致性 ──────────────────────────────
const REVERIFY = 'Re-verify Android assets before upload';

test('sha256 绑定门禁：meta 与 APK 实算哈希一致且 versionName/package 对齐 tag → 通过', async t => {
  const ws = await setupWorkspace(t);
  await writeApkAndMeta(ws);
  const res = runGate(ws, REVERIFY);
  assert.equal(res.status, 0, res.stderr || res.stdout);
});

test('sha256 绑定门禁：meta.sha256 与 APK 实算哈希不符 → 拒发', async t => {
  const ws = await setupWorkspace(t);
  await writeApkAndMeta(ws, { sha256: 'f'.repeat(64) });
  const res = runGate(ws, REVERIFY);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /android sha256 mismatch, refusing to publish/);
});

test('sha256 绑定门禁：meta.versionName 与 tag 版本不符 → 拒发', async t => {
  const ws = await setupWorkspace(t);
  await writeApkAndMeta(ws, { versionName: '9.9.9' });
  const res = runGate(ws, REVERIFY);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /android meta versionName mismatch/);
});

test('sha256 绑定门禁：meta.package 非 com.qoderbot.mobile → 拒发', async t => {
  const ws = await setupWorkspace(t);
  await writeApkAndMeta(ws, { package: 'com.evil.app' });
  const res = runGate(ws, REVERIFY);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /android meta package mismatch/);
});

test('sha256 绑定门禁：APK 文件缺失 → 拒发', async t => {
  const ws = await setupWorkspace(t);
  await writeFile(join(ws.work, 'android-meta.json'), JSON.stringify({ versionCode: 2, versionName: '0.1.1', sha256: APK_SHA, package: 'com.qoderbot.mobile' }));
  const res = runGate(ws, REVERIFY);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /android apk .* missing/);
});

// ── 门禁 2：versionCode 递增（现读上一 full release 清单，决策 2）──────────────
const INCREMENT = 'Android versionCode increment gate';

test('递增门禁：无更早 full release → 基线通过（首个 Android release）', async t => {
  const ws = await setupWorkspace(t);
  await writeApkAndMeta(ws);
  await writeReleasesList(ws, ['v0.1.1']);
  const res = runGate(ws, INCREMENT);
  assert.equal(res.status, 0, res.stderr || res.stdout);
  assert.match(res.stdout, /no earlier full release, baseline pass/);
});

test('递增门禁：上一 full release 无 android-update.json → 无 Android 基线通过', async t => {
  const ws = await setupWorkspace(t);
  await writeApkAndMeta(ws);
  await writeReleasesList(ws, ['v0.1.1', 'v0.1.0']);
  await writeReleaseAssets(ws, 'v0.1.0', [{ name: 'QoderBot-Setup-0.1.0.exe', url: assetUrl(900) }]);
  const res = runGate(ws, INCREMENT);
  assert.equal(res.status, 0, res.stderr || res.stdout);
  assert.match(res.stdout, /has no android-update\.json, no Android baseline, pass/);
});

test('递增门禁：当前 versionCode 严格大于上一 full 清单 → 通过', async t => {
  const ws = await setupWorkspace(t);
  await writeApkAndMeta(ws, { versionCode: 2 });
  await writeReleasesList(ws, ['v0.1.1', 'v0.1.0']);
  await writeReleaseAssets(ws, 'v0.1.0', [{ name: 'android-update.json', url: assetUrl(900) }]);
  await writeAsset(ws, 900, JSON.stringify({ versionCode: 1, url: assetUrl(800), sha256: 'a'.repeat(64) }));
  const res = runGate(ws, INCREMENT);
  assert.equal(res.status, 0, res.stderr || res.stdout);
  assert.match(res.stdout, /versionCode 2 > previous 1/);
});

test('递增门禁：当前 versionCode 等于上一 full 清单 → 拒发', async t => {
  const ws = await setupWorkspace(t);
  await writeApkAndMeta(ws, { versionCode: 2 });
  await writeReleasesList(ws, ['v0.1.1', 'v0.1.0']);
  await writeReleaseAssets(ws, 'v0.1.0', [{ name: 'android-update.json', url: assetUrl(900) }]);
  await writeAsset(ws, 900, JSON.stringify({ versionCode: 2, url: assetUrl(800), sha256: 'a'.repeat(64) }));
  const res = runGate(ws, INCREMENT);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /must be strictly greater than previous full release/);
});

test('递增门禁：当前 versionCode 小于上一 full 清单 → 拒发', async t => {
  const ws = await setupWorkspace(t);
  await writeApkAndMeta(ws, { versionCode: 2 });
  await writeReleasesList(ws, ['v0.1.1', 'v0.1.0']);
  await writeReleaseAssets(ws, 'v0.1.0', [{ name: 'android-update.json', url: assetUrl(900) }]);
  await writeAsset(ws, 900, JSON.stringify({ versionCode: 3, url: assetUrl(800), sha256: 'a'.repeat(64) }));
  const res = runGate(ws, INCREMENT);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /must be strictly greater than previous full release/);
});

test('递增门禁：Release API 读取失败 → fail-closed 拒发，不静默跳过', async t => {
  const ws = await setupWorkspace(t);
  await writeApkAndMeta(ws);
  await writeReleasesList(ws, ['v0.1.1', 'v0.1.0']);
  const res = runGate(ws, INCREMENT, { GH_FAIL_LIST: '1' });
  assert.equal(res.status, 1);
  assert.ok(!/baseline pass/.test(res.stdout), 'API failure must not be treated as baseline pass');
});

test('递增门禁：同 tag 补发排除当前 TAG，不被自身清单误拦', async t => {
  const ws = await setupWorkspace(t);
  await writeApkAndMeta(ws, { versionCode: 2 });
  // 列表含当前 tag（补发场景）与更早 full；排除当前 tag 后比对更早 full。
  await writeReleasesList(ws, ['v0.1.1', 'v0.1.0']);
  await writeReleaseAssets(ws, 'v0.1.1', [{ name: 'android-update.json', url: assetUrl(1002) }]);
  await writeAsset(ws, 1002, JSON.stringify({ versionCode: 99, url: assetUrl(1001), sha256: APK_SHA }));
  await writeReleaseAssets(ws, 'v0.1.0', [{ name: 'android-update.json', url: assetUrl(900) }]);
  await writeAsset(ws, 900, JSON.stringify({ versionCode: 1, url: assetUrl(800), sha256: 'a'.repeat(64) }));
  const res = runGate(ws, INCREMENT);
  assert.equal(res.status, 0, res.stderr || res.stdout);
  assert.match(res.stdout, /versionCode 2 > previous 1 \(v0\.1\.0\)/);
});

// ── 门禁 3：APK 上传后读回 pinned url 并渲染三字段清单 ─────────────────────────
const RENDER = 'Upload Android APK and render update manifest';

test('清单渲染门禁：APK 资产 url 为 pinned API 形态 → 渲染三字段清单，url 逐字取自资产', async t => {
  const ws = await setupWorkspace(t);
  await writeApkAndMeta(ws);
  await seedPublishedRelease(ws);
  const res = runGate(ws, RENDER);
  assert.equal(res.status, 0, res.stderr || res.stdout);
  const manifest = JSON.parse(await readFile(join(ws.work, 'android-update.json'), 'utf8'));
  assert.deepEqual(Object.keys(manifest).sort(), ['sha256', 'url', 'versionCode']);
  assert.equal(manifest.versionCode, 2);
  assert.equal(manifest.url, assetUrl(1001));
  assert.equal(manifest.sha256, APK_SHA);
});

test('清单渲染门禁：APK 资产 url 为 browser_download_url（非 pinned）→ 拒绝', async t => {
  const ws = await setupWorkspace(t);
  await writeApkAndMeta(ws);
  await seedPublishedRelease(ws, { apkUrl: 'https://github.com/xjq/qoder-bot/releases/download/v0.1.1/QoderBot-Android-0.1.1.apk' });
  const res = runGate(ws, RENDER);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /not a pinned api\.github\.com asset URL/);
});

// ── 门禁 4：三方一致读回（本地 == 清单 == 已发布资产）──────────────────────────
const READBACK = 'Read back Android assets and verify manifest';

test('三方一致读回：versionCode/url/sha256 本地==清单==已发布资产 → 通过', async t => {
  const ws = await setupWorkspace(t);
  await writeApkAndMeta(ws);
  await seedPublishedRelease(ws);
  const res = runGate(ws, READBACK);
  assert.equal(res.status, 0, res.stderr || res.stdout);
  assert.match(res.stdout, /Android release assets verified/);
});

test('三方一致读回：清单 url 与 APK 资产 url 不一致（resolveSize 会落空）→ 拒绝', async t => {
  const ws = await setupWorkspace(t);
  await writeApkAndMeta(ws);
  await seedPublishedRelease(ws, { manifestOverrides: { url: assetUrl(9999) } });
  const res = runGate(ws, READBACK);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /resolveSize would miss/);
});

test('三方一致读回：清单 sha256 与已发布 APK 资产实算哈希不符 → 拒绝', async t => {
  const ws = await setupWorkspace(t);
  await writeApkAndMeta(ws);
  await seedPublishedRelease(ws, { manifestOverrides: { sha256: 'b'.repeat(64) } });
  const res = runGate(ws, READBACK);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /published manifest sha256 != published APK asset hash/);
});

test('三方一致读回：清单 versionCode 与 meta 读回值不符 → 拒绝', async t => {
  const ws = await setupWorkspace(t);
  await writeApkAndMeta(ws);
  await seedPublishedRelease(ws, { manifestOverrides: { versionCode: 99 } });
  const res = runGate(ws, READBACK);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /published manifest versionCode mismatch/);
});

test('三方一致读回：Release 缺 APK 资产 → 拒绝', async t => {
  const ws = await setupWorkspace(t);
  await writeApkAndMeta(ws);
  await seedPublishedRelease(ws, { includeApk: false });
  const res = runGate(ws, READBACK);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /APK asset .* missing from release/);
});

test('三方一致读回：Release 缺 android-update.json 资产 → 拒绝', async t => {
  const ws = await setupWorkspace(t);
  await writeApkAndMeta(ws);
  await seedPublishedRelease(ws, { includeManifest: false });
  const res = runGate(ws, READBACK);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /android-update\.json missing from release/);
});
