import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, chmod, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import test from 'node:test';

// D002（Issue #28）+ preflight / draft 原子公开门禁合成夹具矩阵：
// 从 release.yml 提取真实 bash 门禁片段，用 mock gh + 合成夹具执行，验证 happy / 拒绝 / 边界路径。
// 不触网、不读真实 secret、不改生产代码；mock gh 仅按夹具回放 Release/Actions API 响应。

const yaml = (await readFile(new URL('../../.github/workflows/release.yml', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');

const BASH_BIN = process.platform === 'win32' && existsSync('C:\\Program Files\\Git\\bin\\bash.exe')
  ? 'C:\\Program Files\\Git\\bin\\bash.exe'
  : 'bash';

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
      create)
        tag="\${1:-}"; shift || true
        draft=false; prerelease=false; notes_file=""
        while [ $# -gt 0 ]; do
          case "$1" in
            --draft) draft=true; shift ;;
            --prerelease) prerelease=true; shift ;;
            --notes-file) notes_file="$2"; shift 2 ;;
            --repo|--title) shift 2 ;;
            --verify-tag) shift ;;
            *) shift ;;
          esac
        done
        printf '%s draft=%s prerelease=%s notes=%s\\n' "$tag" "$draft" "$prerelease" "$notes_file" >> "$GH_FIXTURE_DIR/creates.log"
        node -e "
          const fs = require('node:fs');
          const path = require('node:path');
          const dir = process.env.GH_FIXTURE_DIR;
          const listFile = path.join(dir, 'releases-api.json');
          const list = fs.existsSync(listFile) ? JSON.parse(fs.readFileSync(listFile, 'utf8')) : [];
          const id = Number(process.env.MOCK_CREATED_RELEASE_ID || 5001);
          const body = process.argv[4] ? fs.readFileSync(process.argv[4], 'utf8') : '';
          const rec = { id, tag_name: process.argv[1], draft: process.argv[2] === 'true', prerelease: process.argv[3] === 'true', body, assets: [] };
          list.unshift(rec);
          fs.writeFileSync(listFile, JSON.stringify(list));
          fs.writeFileSync(path.join(dir, 'release-id-' + id + '.json'), JSON.stringify(rec));
          if (!rec.draft) fs.writeFileSync(path.join(dir, 'release-' + rec.tag_name + '.json'), JSON.stringify(rec));
        " "$tag" "$draft" "$prerelease" "$notes_file"
        exit 0 ;;
      *) exit 2 ;;
    esac ;;
  api)
    method="GET"
    fields=()
    args=()
    while [ $# -gt 0 ]; do
      case "$1" in
        -X|--method) method="$2"; shift 2 ;;
        -F|-f) fields+=("$2"); shift 2 ;;
        -H) shift 2 ;;
        *) args+=("$1"); shift ;;
      esac
    done
    endpoint="\${args[0]:-}"
    case "$endpoint" in
      */releases\\?*|*/releases)
        f="$GH_FIXTURE_DIR/releases-api.json"
        if [ -f "$f" ]; then cat "$f"; else echo '[]'; fi ;;
      */releases/tags/*)
        tag="\${endpoint##*/}"
        f="$GH_FIXTURE_DIR/release-\${tag}.json"
        if [ ! -f "$f" ]; then echo '{"message":"Not Found"}' >&2; exit 1; fi
        # GitHub REST /releases/tags/{tag} returns 404 for draft releases.
        is_draft=$(node -e "const r=require(process.argv[1]);process.stdout.write(String(r.draft===true))" "$f")
        if [ "$is_draft" = "true" ]; then echo '{"message":"Not Found"}' >&2; exit 1; fi
        cat "$f" ;;
      */releases/assets/*)
        id="\${endpoint##*/}"
        f="$GH_FIXTURE_DIR/asset-\${id}"
        if [ ! -f "$f" ]; then exit 1; fi
        cat "$f" ;;
      */releases/*)
        id="\${endpoint##*/}"
        f="$GH_FIXTURE_DIR/release-id-\${id}.json"
        if [ "$method" = "DELETE" ]; then
          printf '%s\\n' "$id" >> "$GH_FIXTURE_DIR/deletes.log"
          rm -f "$f"
          node -e "
            const fs = require('node:fs');
            const path = require('node:path');
            const listFile = path.join(process.env.GH_FIXTURE_DIR, 'releases-api.json');
            if (fs.existsSync(listFile)) {
              const list = JSON.parse(fs.readFileSync(listFile, 'utf8')).filter(x => String(x.id) !== process.argv[1]);
              fs.writeFileSync(listFile, JSON.stringify(list));
            }
          " "$id"
          exit 0
        elif [ "$method" = "PATCH" ]; then
          if [ ! -f "$f" ]; then echo '{"message":"Not Found"}' >&2; exit 1; fi
          node -e "
            const fs = require('node:fs');
            const path = require('node:path');
            const f = process.argv[1];
            const rel = JSON.parse(fs.readFileSync(f, 'utf8'));
            for (const kv of process.argv.slice(2)) {
              const [k, v] = kv.split('=');
              if (k === 'draft') rel.draft = (v === 'true');
            }
            fs.writeFileSync(f, JSON.stringify(rel));
            if (rel.draft === false && rel.tag_name) {
              fs.writeFileSync(path.join(process.env.GH_FIXTURE_DIR, 'release-' + rel.tag_name + '.json'), JSON.stringify(rel));
            }
            process.stdout.write(JSON.stringify(rel));
          " "$f" "\${fields[@]}"
          exit 0
        else
          if [ ! -f "$f" ]; then echo '{"message":"Not Found"}' >&2; exit 1; fi
          cat "$f"
        fi ;;
      *) exit 2 ;;
    esac ;;
  *) exit 2 ;;
esac
`;

const APK_BYTES = Buffer.from('synthetic-apk-content-for-d002-gate-fixture');
const APK_SHA = createHash('sha256').update(APK_BYTES).digest('hex');
const APK_NAME = 'QoderBot-Android-0.1.1.apk';
const DEFAULT_RELEASE_ID = '5001';
const assetUrl = id => `https://api.github.com/repos/xjq/qoder-bot/releases/assets/${id}`;
// Issue #56：清单 url 为构造的 pinned github.com Releases 下载直链（不读回 assets[].url）。
const downloadUrl = (tag, apk, repo = 'xjq/qoder-bot') => `https://github.com/${repo}/releases/download/${tag}/${apk}`;
const MANIFEST_DOWNLOAD_URL = downloadUrl('v0.1.1', APK_NAME);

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
  return spawnSync(BASH_BIN, ['-c', extractRunBlock(stepName)], {
    cwd: ws.dir,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${ws.bin}${delimiter}${process.env.PATH}`,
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

async function writeMobileAppJson(ws, overrides = {}) {
  const mobileDir = join(ws.dir, 'mobile');
  await mkdir(mobileDir, { recursive: true });
  const appJson = {
    expo: {
      version: overrides.version ?? '0.1.1',
      android: {
        package: overrides.package ?? 'com.qoderbot.mobile',
        versionCode: overrides.versionCode ?? 2,
      },
    },
  };
  await writeFile(join(mobileDir, 'app.json'), JSON.stringify(appJson));
}

const writeReleaseAssets = (ws, tag, assets, extra = {}) =>
  writeFile(join(ws.fixtures, `release-${tag}.json`), JSON.stringify({ id: 4001, tag_name: tag, draft: false, prerelease: false, assets, ...extra }));
const writeReleaseById = (ws, id, payload) =>
  writeFile(join(ws.fixtures, `release-id-${id}.json`), JSON.stringify(payload));
const writeAsset = (ws, id, content) =>
  writeFile(join(ws.fixtures, `asset-${id}`), content);
const writeReleasesList = (ws, tags) =>
  writeFile(join(ws.fixtures, 'releases.json'), JSON.stringify(tags.map(tagName => ({ tagName }))));
const writeReleasesApiList = (ws, releases) =>
  writeFile(join(ws.fixtures, 'releases-api.json'), JSON.stringify(releases));

// 当前 tag 的 draft 资产：APK(id 1001) + 清单(id 1002)。Issue #56：清单 url 指向构造的
// github.com 下载直链；资产的 api url 仍保留在夹具中，供存在性断言与三方哈希复下载使用。
async function seedDraftRelease(ws, {
  id = Number(DEFAULT_RELEASE_ID),
  tag = 'v0.1.1',
  draft = true,
  prerelease = false,
  body = '正式变更说明。',
  manifestOverrides = {},
  apkUrl = assetUrl(1001),
  includeApk = true,
  includeManifest = true,
  extraAssets = [],
} = {}) {
  const assets = [];
  if (includeApk) assets.push({ name: APK_NAME, url: apkUrl, id: 1001, size: APK_BYTES.length });
  if (includeManifest) assets.push({ name: 'android-update.json', url: assetUrl(1002), id: 1002 });
  assets.push({ name: 'QoderBot-Setup-0.1.1.exe', url: assetUrl(1003), id: 1003 });
  assets.push(...extraAssets);
  await writeReleaseById(ws, id, { id, tag_name: tag, draft, prerelease, body, assets });
  await writeAsset(ws, 1001, APK_BYTES);
  const manifest = { versionCode: 2, url: downloadUrl(tag, APK_NAME), sha256: APK_SHA, ...manifestOverrides };
  await writeAsset(ws, 1002, JSON.stringify(manifest));
}

// ── 门禁 0：Preflight 前置 versionCode 递增门禁（读 mobile/app.json）────────────
const PREFLIGHT_INCREMENT = 'Preflight Android versionCode increment gate';

test('preflight 递增门禁：当前 mobile/app.json versionCode 严格大于上一 full 清单 → 通过', async t => {
  const ws = await setupWorkspace(t);
  await writeMobileAppJson(ws, { versionCode: 3 });
  await writeReleasesList(ws, ['v0.1.0']);
  await writeReleaseAssets(ws, 'v0.1.0', [{ name: 'android-update.json', url: assetUrl(900) }]);
  await writeAsset(ws, 900, JSON.stringify({ versionCode: 2, url: assetUrl(800), sha256: 'a'.repeat(64) }));
  const res = runGate(ws, PREFLIGHT_INCREMENT);
  assert.equal(res.status, 0, res.stderr || res.stdout);
  assert.match(res.stdout, /Preflight Android increment gate: versionCode 3 > previous 2/);
});

test('preflight 递增门禁：当前 mobile/app.json versionCode 等于或小于上一 full 清单 → 拒绝构建', async t => {
  const ws = await setupWorkspace(t);
  await writeMobileAppJson(ws, { versionCode: 2 });
  await writeReleasesList(ws, ['v0.1.0']);
  await writeReleaseAssets(ws, 'v0.1.0', [{ name: 'android-update.json', url: assetUrl(900) }]);
  await writeAsset(ws, 900, JSON.stringify({ versionCode: 2, url: assetUrl(800), sha256: 'a'.repeat(64) }));
  const eqRes = runGate(ws, PREFLIGHT_INCREMENT);
  assert.equal(eqRes.status, 1);
  assert.match(eqRes.stdout, /must be strictly greater than previous full release/);

  await writeMobileAppJson(ws, { versionCode: 1 });
  const ltRes = runGate(ws, PREFLIGHT_INCREMENT);
  assert.equal(ltRes.status, 1);
  assert.match(ltRes.stdout, /refusing to build/);
});

test('preflight 递增门禁：Release API 读取失败 → fail-closed 拒绝构建', async t => {
  const ws = await setupWorkspace(t);
  await writeMobileAppJson(ws, { versionCode: 5 });
  await writeReleasesList(ws, ['v0.1.0']);
  const res = runGate(ws, PREFLIGHT_INCREMENT, { GH_FAIL_LIST: '1' });
  assert.equal(res.status, 1);
  assert.ok(!/baseline pass/.test(res.stdout));
});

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

// ── 门禁 2：publish 二次 versionCode 递增（现读上一 full release 清单，决策 2）──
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
  await writeReleasesList(ws, ['v0.1.1', 'v0.1.0']);
  await writeReleaseAssets(ws, 'v0.1.1', [{ name: 'android-update.json', url: assetUrl(1002) }]);
  await writeAsset(ws, 1002, JSON.stringify({ versionCode: 99, url: assetUrl(1001), sha256: APK_SHA }));
  await writeReleaseAssets(ws, 'v0.1.0', [{ name: 'android-update.json', url: assetUrl(900) }]);
  await writeAsset(ws, 900, JSON.stringify({ versionCode: 1, url: assetUrl(800), sha256: 'a'.repeat(64) }));
  const res = runGate(ws, INCREMENT);
  assert.equal(res.status, 0, res.stderr || res.stdout);
  assert.match(res.stdout, /versionCode 2 > previous 1 \(v0\.1\.0\)/);
});

// ── 门禁 3：Draft 态 APK 上传后构造 pinned github.com 下载直链并渲染三字段清单（Issue #56）──
const RENDER = 'Upload Android APK and render update manifest';

// 提取 RENDER 步骤内真实的 pinned url 校验 node 片段，直接以对抗输入驱动拒绝矩阵。
// 清单 url 由 $GITHUB_REPOSITORY/$TAG/$apk 构造，跨仓库/query 等形态无法经工作流自然产生，
// 故对门禁代码本身做单元级负对照，避免只测「构造必然自洽」的空断言。
function extractUrlGate() {
  const block = extractRunBlock(RENDER);
  const m = /node -e "\n([\s\S]*?)\n" "\$download_url"/.exec(block);
  assert.ok(m, 'pinned url gate node block not found in RENDER step');
  return m[1];
}

function runUrlGate([url, repo, tag, apk]) {
  return spawnSync(process.execPath, ['-e', extractUrlGate(), url, repo, tag, apk], { encoding: 'utf8' });
}

test('清单渲染门禁：draft 态读回确认 APK 资产存在 → 渲染构造的 github.com 下载直链三字段清单', async t => {
  const ws = await setupWorkspace(t);
  await writeApkAndMeta(ws);
  await seedDraftRelease(ws);
  const res = runGate(ws, RENDER, { RELEASE_ID: DEFAULT_RELEASE_ID });
  assert.equal(res.status, 0, res.stderr || res.stdout);
  const manifest = JSON.parse(await readFile(join(ws.work, 'android-update.json'), 'utf8'));
  assert.deepEqual(Object.keys(manifest).sort(), ['sha256', 'url', 'versionCode']);
  assert.equal(manifest.versionCode, 2);
  assert.equal(manifest.url, MANIFEST_DOWNLOAD_URL);
  assert.equal(manifest.sha256, APK_SHA);
  // 清单 url 不再是 api 资产 URL（匿名 REST 限流面已消除）。
  assert.ok(!manifest.url.includes('api.github.com'));
});

test('清单渲染门禁：非硬编码仓库（GITHUB_REPOSITORY）随构造 url 传播', async t => {
  const ws = await setupWorkspace(t);
  await writeApkAndMeta(ws);
  await seedDraftRelease(ws);
  const res = runGate(ws, RENDER, { RELEASE_ID: DEFAULT_RELEASE_ID, GITHUB_REPOSITORY: 'fork.org/qoder-bot' });
  assert.equal(res.status, 0, res.stderr || res.stdout);
  const manifest = JSON.parse(await readFile(join(ws.work, 'android-update.json'), 'utf8'));
  assert.equal(manifest.url, downloadUrl('v0.1.1', APK_NAME, 'fork.org/qoder-bot'));
});

test('清单渲染门禁：Release 缺 APK 资产（读回存在性断言）→ 拒绝渲染', async t => {
  const ws = await setupWorkspace(t);
  await writeApkAndMeta(ws);
  await seedDraftRelease(ws, { includeApk: false });
  const res = runGate(ws, RENDER, { RELEASE_ID: DEFAULT_RELEASE_ID });
  assert.equal(res.status, 1);
  assert.match(res.stdout, /APK asset url not found after upload/);
});

test('清单渲染门禁：prerelease tag（-rc.N/-beta.N）仍可构造并渲染，不被 pinned 校验误拦', async t => {
  for (const tag of ['v0.1.1-rc.1', 'v0.1.1-beta.2']) {
    const ws = await setupWorkspace(t);
    const apk = `QoderBot-Android-${tag.slice(1)}.apk`;
    await writeFile(join(ws.work, apk), APK_BYTES);
    await writeFile(join(ws.work, 'android-meta.json'), JSON.stringify({ versionCode: 2, versionName: tag.slice(1), sha256: APK_SHA, package: 'com.qoderbot.mobile' }));
    await seedDraftRelease(ws, { tag, extraAssets: [{ name: apk, url: assetUrl(1001), id: 1001, size: APK_BYTES.length }] });
    const res = runGate(ws, RENDER, { RELEASE_ID: DEFAULT_RELEASE_ID, TAG: tag });
    assert.equal(res.status, 0, res.stderr || res.stdout);
    const manifest = JSON.parse(await readFile(join(ws.work, 'android-update.json'), 'utf8'));
    assert.equal(manifest.url, downloadUrl(tag, apk));
  }
});

const URL_GATE_MATRIX = [
  ['合法构造直链', [MANIFEST_DOWNLOAD_URL, 'xjq/qoder-bot', 'v0.1.1', APK_NAME], true],
  ['非硬编码仓库', [downloadUrl('v0.1.1', APK_NAME, 'fork.org/qoder-bot'), 'fork.org/qoder-bot', 'v0.1.1', APK_NAME], true],
  ['prerelease tag', [downloadUrl('v0.1.1-rc.1', 'QoderBot-Android-0.1.1-rc.1.apk'), 'xjq/qoder-bot', 'v0.1.1-rc.1', 'QoderBot-Android-0.1.1-rc.1.apk'], true],
  ['旧 api 资产 URL', [assetUrl(1001), 'xjq/qoder-bot', 'v0.1.1', APK_NAME], false],
  ['跨仓库', [downloadUrl('v0.1.1', APK_NAME, 'other/qoder-bot'), 'xjq/qoder-bot', 'v0.1.1', APK_NAME], false],
  ['错误 tag 段', [downloadUrl('v0.9.9', APK_NAME), 'xjq/qoder-bot', 'v0.1.1', APK_NAME], false],
  ['错误文件名', ['https://github.com/xjq/qoder-bot/releases/download/v0.1.1/app.apk', 'xjq/qoder-bot', 'v0.1.1', APK_NAME], false],
  ['文件名版本与 tag 不一致', [downloadUrl('v0.1.1', 'QoderBot-Android-0.9.9.apk'), 'xjq/qoder-bot', 'v0.1.1', 'QoderBot-Android-0.9.9.apk'], false],
  ['query', [`${MANIFEST_DOWNLOAD_URL}?x=1`, 'xjq/qoder-bot', 'v0.1.1', APK_NAME], false],
  ['fragment', [`${MANIFEST_DOWNLOAD_URL}#frag`, 'xjq/qoder-bot', 'v0.1.1', APK_NAME], false],
  ['http 降级', [MANIFEST_DOWNLOAD_URL.replace('https://', 'http://'), 'xjq/qoder-bot', 'v0.1.1', APK_NAME], false],
  ['userinfo', [MANIFEST_DOWNLOAD_URL.replace('https://', 'https://user@'), 'xjq/qoder-bot', 'v0.1.1', APK_NAME], false],
  ['非默认端口', [MANIFEST_DOWNLOAD_URL.replace('https://github.com', 'https://github.com:8443'), 'xjq/qoder-bot', 'v0.1.1', APK_NAME], false],
  ['子域伪装', [MANIFEST_DOWNLOAD_URL.replace('https://github.com', 'https://github.com.evil.com'), 'xjq/qoder-bot', 'v0.1.1', APK_NAME], false],
  ['两段版本 tag', [downloadUrl('v0.1', 'QoderBot-Android-0.1.apk'), 'xjq/qoder-bot', 'v0.1', 'QoderBot-Android-0.1.apk'], false],
  ['无 v 前缀 tag', [downloadUrl('0.1.1', 'QoderBot-Android-0.1.1.apk'), 'xjq/qoder-bot', '0.1.1', 'QoderBot-Android-0.1.1.apk'], false],
  ['非法 prerelease 后缀', [downloadUrl('v0.1.1-evil.1', 'QoderBot-Android-0.1.1-evil.1.apk'), 'xjq/qoder-bot', 'v0.1.1-evil.1', 'QoderBot-Android-0.1.1-evil.1.apk'], false],
  ['非 releases 路径', ['https://github.com/xjq/qoder-bot/raw/v0.1.1/QoderBot-Android-0.1.1.apk', 'xjq/qoder-bot', 'v0.1.1', APK_NAME], false],
];

for (const [label, args, expected] of URL_GATE_MATRIX) {
  test(`pinned url 门禁：${label} → ${expected ? '通过' : '拒绝'}`, () => {
    const res = runUrlGate(args);
    assert.equal(res.status, expected ? 0 : 1, res.stderr || res.stdout);
    if (!expected) assert.match(res.stdout, /manifest url/);
  });
}

// ── 门禁 4：Draft 态三方一致读回（本地 == 清单 == 资产）───────────────────────
const READBACK = 'Read back Android assets and verify manifest';

test('三方一致读回：versionCode/url/sha256 本地==清单==draft 资产 → 通过', async t => {
  const ws = await setupWorkspace(t);
  await writeApkAndMeta(ws);
  await seedDraftRelease(ws);
  const res = runGate(ws, READBACK, { RELEASE_ID: DEFAULT_RELEASE_ID });
  assert.equal(res.status, 0, res.stderr || res.stdout);
  assert.match(res.stdout, /Android release assets verified/);
});

test('三方一致读回：清单 url 不等于构造的 github.com 下载直链 → 拒绝', async t => {
  const ws = await setupWorkspace(t);
  await writeApkAndMeta(ws);
  await seedDraftRelease(ws, { manifestOverrides: { url: assetUrl(9999) } });
  const res = runGate(ws, READBACK, { RELEASE_ID: DEFAULT_RELEASE_ID });
  assert.equal(res.status, 1);
  assert.match(res.stdout, /published manifest url != pinned github\.com download URL/);
});

test('三方一致读回：清单 url 指向其他 tag 的下载直链（跨 Release 拼接）→ 拒绝', async t => {
  const ws = await setupWorkspace(t);
  await writeApkAndMeta(ws);
  await seedDraftRelease(ws, { manifestOverrides: { url: downloadUrl('v0.9.9', APK_NAME) } });
  const res = runGate(ws, READBACK, { RELEASE_ID: DEFAULT_RELEASE_ID });
  assert.equal(res.status, 1);
  assert.match(res.stdout, /published manifest url != pinned github\.com download URL/);
});

test('三方一致读回：清单 sha256 与资产实算哈希不符 → 拒绝', async t => {
  const ws = await setupWorkspace(t);
  await writeApkAndMeta(ws);
  await seedDraftRelease(ws, { manifestOverrides: { sha256: 'b'.repeat(64) } });
  const res = runGate(ws, READBACK, { RELEASE_ID: DEFAULT_RELEASE_ID });
  assert.equal(res.status, 1);
  assert.match(res.stdout, /published manifest sha256 != published APK asset hash/);
});

test('三方一致读回：清单 versionCode 与 meta 读回值不符 → 拒绝', async t => {
  const ws = await setupWorkspace(t);
  await writeApkAndMeta(ws);
  await seedDraftRelease(ws, { manifestOverrides: { versionCode: 99 } });
  const res = runGate(ws, READBACK, { RELEASE_ID: DEFAULT_RELEASE_ID });
  assert.equal(res.status, 1);
  assert.match(res.stdout, /published manifest versionCode mismatch/);
});

test('三方一致读回：Release 缺 APK 资产 → 拒绝', async t => {
  const ws = await setupWorkspace(t);
  await writeApkAndMeta(ws);
  await seedDraftRelease(ws, { includeApk: false });
  const res = runGate(ws, READBACK, { RELEASE_ID: DEFAULT_RELEASE_ID });
  assert.equal(res.status, 1);
  assert.match(res.stdout, /APK asset .* missing from release/);
});

test('三方一致读回：Release 缺 android-update.json 资产 → 拒绝', async t => {
  const ws = await setupWorkspace(t);
  await writeApkAndMeta(ws);
  await seedDraftRelease(ws, { includeManifest: false });
  const res = runGate(ws, READBACK, { RELEASE_ID: DEFAULT_RELEASE_ID });
  assert.equal(res.status, 1);
  assert.match(res.stdout, /android-update\.json missing from release/);
});

// ── 门禁 5：Draft 创建冲突保护、正文回读与原子公开 ───────────────────────────
const CREATE_DRAFT = 'Create draft release and upload Windows assets';
const READ_NOTES = 'Read back release notes and verify';
const ATOMIC_PUBLISH = 'Publish draft release atomically';
const CLEANUP_DRAFT = 'Clean up unpublished draft release on failure';

async function seedWinAndNotes(ws, notesText = '本次发布正文。\n') {
  const winDir = join(ws.dir, 'release-assets');
  const notesDir = join(ws.dir, 'release-notes');
  await mkdir(winDir, { recursive: true });
  await mkdir(notesDir, { recursive: true });
  await writeFile(join(winDir, 'QoderBot-Setup-0.1.1.exe'), 'win-exe');
  await writeFile(join(winDir, 'QoderBot-Setup-0.1.1.exe.blockmap'), 'win-bm');
  await writeFile(join(winDir, 'latest.yml'), 'version: 0.1.1\npath: QoderBot-Setup-0.1.1.exe\n');
  await writeFile(join(notesDir, 'release-notes.md'), notesText, 'utf8');
}

test('draft 创建：清理残余同 tag draft，以 --draft --notes-file 创建并写入 RELEASE_ID', async t => {
  const ws = await setupWorkspace(t);
  await seedWinAndNotes(ws);
  await writeReleasesApiList(ws, [{ id: 4999, tag_name: 'v0.1.1', draft: true, prerelease: false, assets: [] }]);
  const ghEnvFile = join(ws.dir, 'gh.env');
  await writeFile(ghEnvFile, '');
  const res = runGate(ws, CREATE_DRAFT, { GITHUB_ENV: ghEnvFile, MOCK_CREATED_RELEASE_ID: '5002' });
  assert.equal(res.status, 0, res.stderr || res.stdout);
  assert.match(await readFile(join(ws.fixtures, 'deletes.log'), 'utf8'), /^4999/m);
  assert.match(await readFile(join(ws.fixtures, 'creates.log'), 'utf8'), /v0\.1\.1 draft=true prerelease=false/);
  assert.match(await readFile(ghEnvFile, 'utf8'), /RELEASE_ID=5002/);
});

test('draft 创建：已存在同 tag 公开 Release 时拒绝覆盖', async t => {
  const ws = await setupWorkspace(t);
  await seedWinAndNotes(ws);
  await writeReleasesApiList(ws, [{ id: 4888, tag_name: 'v0.1.1', draft: false, prerelease: false, assets: [] }]);
  const res = runGate(ws, CREATE_DRAFT);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /Published release v0\.1\.1 already exists/);
});

test('正文回读核对：CRLF 归一化一致通过，正文不一致或非 draft 状态拒发', async t => {
  const ws = await setupWorkspace(t);
  await seedWinAndNotes(ws, '第一行\n第二行\n');
  await seedDraftRelease(ws, { body: '第一行\r\n第二行\r\n', draft: true, prerelease: false });
  const ok = runGate(ws, READ_NOTES, { RELEASE_ID: DEFAULT_RELEASE_ID });
  assert.equal(ok.status, 0, ok.stderr || ok.stdout);

  await seedDraftRelease(ws, { body: '被篡改的正文', draft: true, prerelease: false });
  const badBody = runGate(ws, READ_NOTES, { RELEASE_ID: DEFAULT_RELEASE_ID });
  assert.equal(badBody.status, 1);
  assert.match(badBody.stderr, /release body does not match/);

  await seedDraftRelease(ws, { body: '第一行\n第二行', draft: false, prerelease: false });
  const notDraft = runGate(ws, READ_NOTES, { RELEASE_ID: DEFAULT_RELEASE_ID });
  assert.equal(notDraft.status, 1);
  assert.match(notDraft.stderr, /expected release to remain draft/);
});

test('原子公开：7 资产齐全时将 draft 切为 false 并通过 /releases/tags/$TAG 探活；资产不足拒绝', async t => {
  const ws = await setupWorkspace(t);
  await seedDraftRelease(ws, {
    extraAssets: [
      { name: 'QoderBot-Setup-0.1.1.exe.blockmap', url: assetUrl(1004), id: 1004 },
      { name: 'latest.yml', url: assetUrl(1005), id: 1005 },
      { name: 'QoderBot-0.1.1-mac.zip', url: assetUrl(1006), id: 1006 },
      { name: 'latest-mac.yml', url: assetUrl(1007), id: 1007 },
    ],
  });
  const ok = runGate(ws, ATOMIC_PUBLISH, { RELEASE_ID: DEFAULT_RELEASE_ID });
  assert.equal(ok.status, 0, ok.stderr || ok.stdout);
  assert.match(ok.stdout, /published atomically \(id=5001\)/);

  // 缺资产（仅 3 个）→ 公开后探活失败。
  const ws2 = await setupWorkspace(t);
  await seedDraftRelease(ws2);
  const bad = runGate(ws2, ATOMIC_PUBLISH, { RELEASE_ID: DEFAULT_RELEASE_ID });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /missing expected assets/);
});

test('失败兜底清理：删除未公开 draft，绝不删除已公开 Release', async t => {
  const ws = await setupWorkspace(t);
  await seedDraftRelease(ws, { draft: true });
  const delRes = runGate(ws, CLEANUP_DRAFT, { RELEASE_ID: DEFAULT_RELEASE_ID });
  assert.equal(delRes.status, 0, delRes.stderr || delRes.stdout);
  assert.match(await readFile(join(ws.fixtures, 'deletes.log'), 'utf8'), /^5001/m);

  const wsPub = await setupWorkspace(t);
  await seedDraftRelease(wsPub, { draft: false });
  const keepRes = runGate(wsPub, CLEANUP_DRAFT, { RELEASE_ID: DEFAULT_RELEASE_ID });
  assert.equal(keepRes.status, 0, keepRes.stderr || keepRes.stdout);
  assert.equal(existsSync(join(wsPub.fixtures, 'deletes.log')), false);
});
