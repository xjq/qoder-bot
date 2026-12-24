import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { ASSET_SYNC_MAP, STANDALONE_BRAND_ASSETS, syncAssets } from '../../scripts/sync-assets.mjs';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SCRIPT_PATH = fileURLToPath(new URL('../../scripts/sync-assets.mjs', import.meta.url));

test('仓库真实品牌资产与四端目标逐字节一致且无漂移', () => {
  const res = syncAssets({ rootDir: REPO_ROOT, check: true });
  assert.equal(res.ok, true, `品牌资产漂移：\n${res.errors.join('\n')}`);
  const expectedTargetCount = ASSET_SYNC_MAP.reduce((sum, entry) => sum + entry.targets.length, 0);
  assert.equal(res.upToDate.length, expectedTargetCount);
  assert.equal(res.checkedSources.length, ASSET_SYNC_MAP.length + STANDALONE_BRAND_ASSETS.length);
});

test('syncAssets 能检测缺失和漂移目标，并在同步模式下自动修复', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'qoderbot-assets-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const entries = [
    { source: 'assets/brand/icon.png', targets: ['web/src/assets/icon.png', 'desktop/assets/icon.png', 'mobile/assets/icon.png'] },
  ];
  const standalone = ['assets/brand/mascot-blink.svg'];
  const srcBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

  await mkdir(join(dir, 'assets/brand'), { recursive: true });
  await writeFile(join(dir, 'assets/brand/icon.png'), srcBytes);
  await writeFile(join(dir, 'assets/brand/mascot-blink.svg'), '<svg/>', 'utf8');

  // 目标全部缺失时，check 模式应失败
  const missingRes = syncAssets({ rootDir: dir, check: true, entries, standalone });
  assert.equal(missingRes.ok, false);
  assert.equal(missingRes.errors.length, 3);
  assert.ok(missingRes.errors.every(e => e.includes('[missing-target]')));

  // 执行同步后，所有目标写入成功
  const syncRes = syncAssets({ rootDir: dir, check: false, entries, standalone });
  assert.equal(syncRes.ok, true, syncRes.errors.join('\n'));
  assert.equal(syncRes.updated.length, 3);

  // 校验应通过
  const okRes = syncAssets({ rootDir: dir, check: true, entries, standalone });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.upToDate.length, 3);

  // 篡改某一端目标后，check 模式应报 drifted-target
  await writeFile(join(dir, 'mobile/assets/icon.png'), Buffer.from([0, 0, 0, 0]));
  const driftedRes = syncAssets({ rootDir: dir, check: true, entries, standalone });
  assert.equal(driftedRes.ok, false);
  assert.equal(driftedRes.errors.length, 1);
  assert.match(driftedRes.errors[0], /\[drifted-target\] mobile\/assets\/icon\.png/);

  // 再次同步仅更新漂移文件，其余保持 upToDate
  const repairRes = syncAssets({ rootDir: dir, check: false, entries, standalone });
  assert.equal(repairRes.ok, true);
  assert.deepEqual(repairRes.updated, ['mobile/assets/icon.png']);
  assert.equal(repairRes.upToDate.length, 2);
  const repaired = await readFile(join(dir, 'mobile/assets/icon.png'));
  assert.equal(Buffer.compare(repaired, srcBytes), 0);
});

test('SVG 文本资产跨平台忽略 CRLF/LF 换行差异，实际内容变动仍被拦截', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'qoderbot-assets-svg-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const entries = [{ source: 'assets/brand/icon.svg', targets: ['web/src/assets/favicon.svg'] }];
  await mkdir(join(dir, 'assets/brand'), { recursive: true });
  await mkdir(join(dir, 'web/src/assets'), { recursive: true });
  await writeFile(join(dir, 'assets/brand/icon.svg'), '<svg>\n  <rect/>\n</svg>\n', 'utf8');
  await writeFile(join(dir, 'web/src/assets/favicon.svg'), '<svg>\r\n  <rect/>\r\n</svg>\r\n', 'utf8');

  const sameRes = syncAssets({ rootDir: dir, check: true, entries, standalone: [] });
  assert.equal(sameRes.ok, true, sameRes.errors.join('\n'));

  await writeFile(join(dir, 'web/src/assets/favicon.svg'), '<svg>\r\n  <circle/>\r\n</svg>\r\n', 'utf8');
  const diffRes = syncAssets({ rootDir: dir, check: true, entries, standalone: [] });
  assert.equal(diffRes.ok, false);
  assert.match(diffRes.errors[0], /\[drifted-target\]/);
});

test('权威源缺失或为空时，syncAssets 拒绝继续并返回明确错误', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'qoderbot-assets-empty-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  await mkdir(join(dir, 'assets/brand'), { recursive: true });
  await writeFile(join(dir, 'assets/brand/icon.png'), Buffer.alloc(0));

  const res = syncAssets({
    rootDir: dir,
    check: true,
    entries: [{ source: 'assets/brand/icon.png', targets: ['web/src/assets/icon.png'] }],
    standalone: ['assets/brand/mascot-blink.svg'],
  });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some(e => e.includes('[empty-source] assets/brand/icon.png')));
  assert.ok(res.errors.some(e => e.includes('[missing-source] assets/brand/mascot-blink.svg')));
});

test('CLI --check 对仓库根通过，对漂移副本返回非零退出码', async t => {
  const pass = spawnSync(process.execPath, [SCRIPT_PATH, '--check', '--root', REPO_ROOT], { encoding: 'utf8' });
  assert.equal(pass.status, 0, pass.stderr);
  assert.match(pass.stdout, /Asset check PASSED/);

  const dir = await mkdtemp(join(tmpdir(), 'qoderbot-assets-cli-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const rel of [
    ...STANDALONE_BRAND_ASSETS,
    ...ASSET_SYNC_MAP.map(e => e.source),
  ]) {
    const dest = join(dir, rel);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, await readFile(join(REPO_ROOT, rel)));
  }

  const fail = spawnSync(process.execPath, [SCRIPT_PATH, '--check', '--root', dir], { encoding: 'utf8' });
  assert.equal(fail.status, 1);
  assert.match(fail.stderr, /Asset check FAILED/);

  const sync = spawnSync(process.execPath, [SCRIPT_PATH, '--root', dir], { encoding: 'utf8' });
  assert.equal(sync.status, 0, sync.stderr);
  assert.match(sync.stdout, /Asset sync DONE/);

  const passAfter = spawnSync(process.execPath, [SCRIPT_PATH, '--check', '--root', dir], { encoding: 'utf8' });
  assert.equal(passAfter.status, 0, passAfter.stderr);
});
