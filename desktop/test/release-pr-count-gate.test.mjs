import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  checkReleasePrCount,
  findLatestReleaseTag,
  parseMergedPrCommits,
} from '../../scripts/check-release-pr-count.mjs';

function git(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
  });
}

async function withTempGitRepo(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'qoderbot-pr-count-gate-'));
  try {
    git(dir, ['init', '-b', 'master']);
    await writeFile(path.join(dir, 'README.md'), 'init\n', 'utf8');
    git(dir, ['add', 'README.md']);
    git(dir, ['commit', '-m', 'chore: init']);
    git(dir, ['tag', 'v0.1.0']);

    const mergePr = async (branch, file, prNum, title) => {
      git(dir, ['checkout', '-b', branch]);
      await writeFile(path.join(dir, file), `${title}\n`, 'utf8');
      git(dir, ['add', file]);
      git(dir, ['commit', '-m', title]);
      git(dir, ['checkout', 'master']);
      git(dir, [
        'merge',
        '--no-ff',
        branch,
        '-m',
        `Merge pull request #${prNum} from xjq/${branch}\n\n${title}`,
      ]);
    };

    await mergePr('core/c001-a', 'a.txt', 101, 'feat: feature A');
    await mergePr('ui/u002-b', 'b.txt', 102, 'feat: feature B');
    await mergePr('docs/archive-c001', 'archive.txt', 103, 'docs(archive): c001');
    await mergePr('core/c003-c', 'c.txt', 104, 'feat: feature C');

    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('findLatestReleaseTag: 默认跳过 prerelease 仅取最新正式版 tag', () => {
  const tags = ['v0.2.0-rc.1', 'v0.1.6-beta.2', 'v0.1.5', 'v0.1.4'];
  assert.equal(findLatestReleaseTag(tags), 'v0.1.5');
  assert.equal(findLatestReleaseTag(tags, { includePrerelease: true }), 'v0.2.0-rc.1');
  assert.equal(findLatestReleaseTag(['v0.1.0-rc.1']), '');
});

test('parseMergedPrCommits: 提取合并 PR、排除纯归档分支并按 PR 编号去重', () => {
  const { prs, excludedPrs } = parseMergedPrCommits([
    {
      sha: 'aaa111',
      subject: 'Merge pull request #104 from xjq/ui/issue103-console-theme-web',
      body: 'feat(web): console theme\n\nCloses #103',
    },
    {
      sha: 'bbb222',
      subject: 'Merge pull request #105 from xjq/docs/archive-issue103',
      body: 'docs(archive): archive #103',
    },
    {
      sha: 'ccc333',
      subject: 'Merge pull request #106 from xjq/chore/archive-v015',
      body: 'chore(archive): v0.1.5',
    },
    {
      sha: 'ddd444',
      subject: "Merge branch 'master' of github.com:xjq/qoder-bot",
      body: '',
    },
    {
      sha: 'eee555',
      subject: 'Merge pull request #104 from xjq/ui/issue103-console-theme-web',
      body: 'duplicate pr number',
    },
  ]);

  assert.deepEqual(prs, [
    {
      number: 104,
      headRef: 'ui/issue103-console-theme-web',
      title: 'feat(web): console theme',
      sha: 'aaa111',
    },
  ]);
  assert.deepEqual(
    excludedPrs.map((p) => p.number),
    [105, 106]
  );
});

test('checkReleasePrCount: 达标与未达标判定正确，且支持包含纯归档 PR', () => {
  const sampleCommits = [
    { sha: '1', subject: 'Merge pull request #101 from xjq/core/c029-a', body: 'feat A' },
    { sha: '2', subject: 'Merge pull request #102 from xjq/ui/u180-b', body: 'feat B' },
    { sha: '3', subject: 'Merge pull request #103 from xjq/docs/archive-c029', body: 'archive' },
  ];

  const below = checkReleasePrCount({
    min: 3,
    tags: ['v0.1.5', 'v0.1.4'],
    mergeCommits: sampleCommits,
  });
  assert.equal(below.ok, false);
  assert.equal(below.count, 2);
  assert.equal(below.remaining, 1);
  assert.equal(below.prevTag, 'v0.1.5');
  assert.equal(below.excludedPrs.length, 1);

  const included = checkReleasePrCount({
    min: 3,
    excludeArchive: false,
    tags: ['v0.1.5'],
    mergeCommits: sampleCommits,
  });
  assert.equal(included.ok, true);
  assert.equal(included.count, 3);
  assert.equal(included.remaining, 0);
});

test('check-release-pr-count CLI: 真实 git 仓库中达标返回 0、未达标返回 1、参数错误返回 2', async () => {
  const repoRoot = path.resolve(new URL('../..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
  const scriptPath = path.join(repoRoot, 'scripts', 'check-release-pr-count.mjs');

  await withTempGitRepo(async (tempRepo) => {
    const okOut = execFileSync(
      process.execPath,
      [scriptPath, '--root', tempRepo, '--min', '3', '--json'],
      { cwd: tempRepo, encoding: 'utf8' }
    );
    const okJson = JSON.parse(okOut);
    assert.equal(okJson.ok, true);
    assert.equal(okJson.prevTag, 'v0.1.0');
    assert.equal(okJson.count, 3);
    assert.equal(okJson.excludedPrs.length, 1);
    assert.deepEqual(
      okJson.prs.map((p) => p.number).sort((a, b) => a - b),
      [101, 102, 104]
    );

    let belowExitCode = 0;
    let belowOut = '';
    try {
      execFileSync(
        process.execPath,
        [scriptPath, '--root', tempRepo, '--min', '4', '--json'],
        { cwd: tempRepo, encoding: 'utf8' }
      );
    } catch (err) {
      belowExitCode = err.status;
      belowOut = err.stdout;
    }
    assert.equal(belowExitCode, 1);
    const belowJson = JSON.parse(belowOut);
    assert.equal(belowJson.ok, false);
    assert.equal(belowJson.remaining, 1);

    let errExitCode = 0;
    try {
      execFileSync(
        process.execPath,
        [scriptPath, '--root', tempRepo, '--min', '0'],
        { cwd: tempRepo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
      );
    } catch (err) {
      errExitCode = err.status;
    }
    assert.equal(errExitCode, 2);
  });
});
