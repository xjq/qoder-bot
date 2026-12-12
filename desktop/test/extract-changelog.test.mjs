import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { extractChangelogEntry, isValidIsoDate, normalizeReleaseNotes } from '../../scripts/extract-changelog.mjs';

const REPO_CHANGELOG_URL = new URL('../../CHANGELOG.md', import.meta.url);
const SCRIPT_PATH = new URL('../../scripts/extract-changelog.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:\/)/, '$1');

const SAMPLE_CHANGELOG = `# Changelog

说明文字。

## [0.2.0] - 2026-12-12

本次版本带来预检与原子发布。

**✨ 新功能**

- preflight 校验
- draft 原子公开

## [0.1.1] - 2026-12-08

上一个版本内容。

[0.2.0]: https://github.com/xjq/qoder-bot/releases/tag/v0.2.0
[0.1.1]: https://github.com/xjq/qoder-bot/releases/tag/v0.1.1
`;

test('extractChangelogEntry 提取最新版本正文且不混入下一版本或引用链接', () => {
  const res = extractChangelogEntry(SAMPLE_CHANGELOG, 'v0.2.0');
  assert.equal(res.version, '0.2.0');
  assert.equal(res.prerelease, false);
  assert.equal(res.date, '2026-12-12');
  assert.equal(res.fromChangelog, true);
  assert.match(res.body, /preflight 校验/);
  assert.ok(!res.body.includes('上一个版本内容'));
  assert.ok(!res.body.includes('[0.2.0]:'));
});

test('extractChangelogEntry 提取末尾历史版本时剥离尾部引用链接定义', () => {
  const res = extractChangelogEntry(SAMPLE_CHANGELOG, 'v0.1.1');
  assert.equal(res.version, '0.1.1');
  assert.equal(res.date, '2026-12-08');
  assert.equal(res.body, '上一个版本内容。');
  assert.ok(!res.body.includes('[0.1.1]:'));
});

test('extractChangelogEntry 能正确提取仓库真实 CHANGELOG.md 的 0.1.1 与 0.1.0 条目', async () => {
  const real = await readFile(REPO_CHANGELOG_URL, 'utf8');
  const v011 = extractChangelogEntry(real, 'v0.1.1');
  assert.equal(v011.date, '2026-12-08');
  assert.match(v011.body, /多会话历史合并显示/);
  assert.ok(!v011.body.includes('首个正式版本'));
  assert.ok(!v011.body.includes('[0.1.1]:'));

  const v010 = extractChangelogEntry(real, 'v0.1.0');
  assert.equal(v010.date, '2026-12-06');
  assert.match(v010.body, /首个正式版本/);
  assert.ok(!v010.body.includes('[0.1.0]:'));
});

test('正式版缺少条目、正文为空、重复条目、非法日期或错误引用链接均拒绝', () => {
  assert.throws(() => extractChangelogEntry(SAMPLE_CHANGELOG, 'v0.3.0'), /CHANGELOG\.md entry missing/);
  assert.throws(
    () => extractChangelogEntry('## [0.3.0] - 2026-12-12\n\n## [0.2.0] - 2026-12-10\nok\n', 'v0.3.0'),
    /is empty/,
  );
  assert.throws(
    () => extractChangelogEntry('## [0.3.0] - 2026-12-12\na\n## [0.3.0] - 2026-12-13\nb\n', 'v0.3.0'),
    /Duplicate CHANGELOG\.md entry/,
  );
  assert.throws(
    () => extractChangelogEntry('## [0.3.0] - 2026-02-31\na\n', 'v0.3.0'),
    /Invalid date/,
  );
  assert.throws(
    () => extractChangelogEntry('## [0.3.0] - 2026-12-12\na\n\n[0.3.0]: https://github.com/xjq/qoder-bot/releases/tag/v0.2.0\n', 'v0.3.0'),
    /reference link/,
  );
  assert.throws(() => extractChangelogEntry(SAMPLE_CHANGELOG, 'v0.3.0-alpha.1'), /Invalid tag format/);
});

test('预发布 tag：存在专属条目时严格提取，缺失时降级为预发布说明模板', () => {
  const fallback = extractChangelogEntry(SAMPLE_CHANGELOG, 'v0.3.0-rc.1');
  assert.equal(fallback.version, '0.3.0-rc.1');
  assert.equal(fallback.prerelease, true);
  assert.equal(fallback.fromChangelog, false);
  assert.match(fallback.body, /v0\.3\.0-rc\.1/);

  const withEntry = extractChangelogEntry(
    '## [0.3.0-beta.2] - 2026-12-12\n\nBeta 测试变更。\n',
    'v0.3.0-beta.2',
  );
  assert.equal(withEntry.prerelease, true);
  assert.equal(withEntry.fromChangelog, true);
  assert.equal(withEntry.body, 'Beta 测试变更。');
});

test('isValidIsoDate 与 normalizeReleaseNotes 边界行为正确', () => {
  assert.equal(isValidIsoDate('2024-02-29'), true);
  assert.equal(isValidIsoDate('2026-02-29'), false);
  assert.equal(isValidIsoDate('2026-13-01'), false);
  assert.equal(normalizeReleaseNotes('  a\r\nb\r\n  '), 'a\nb');
});

test('CLI 模式输出文件与失败退出码符合预期', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'qoderbot-changelog-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const changelogPath = join(dir, 'CHANGELOG.md');
  const outPath = join(dir, 'release-notes.md');
  await writeFile(changelogPath, SAMPLE_CHANGELOG.replace(/\n/g, '\r\n'), 'utf8');

  const ok = spawnSync(process.execPath, [SCRIPT_PATH, '--tag', 'v0.2.0', '--changelog', changelogPath, '--out', outPath], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /CHANGELOG extracted: version=0\.2\.0 prerelease=false fromChangelog=true sha256=[0-9a-f]{64}/);
  const written = await readFile(outPath, 'utf8');
  assert.equal(normalizeReleaseNotes(written), extractChangelogEntry(SAMPLE_CHANGELOG, 'v0.2.0').body);

  const missing = spawnSync(process.execPath, [SCRIPT_PATH, '--tag', 'v9.9.9', '--changelog', changelogPath, '--out', outPath], { encoding: 'utf8' });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /::error::CHANGELOG\.md entry missing/);
});
