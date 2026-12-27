import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { checkReleaseArchive, collectMergedPrNumbers } from '../../scripts/check-release-archive.mjs';

test('collectMergedPrNumbers: 同时收集合并提交与单提交合入的 PR，排除归档分支并去重', () => {
  const numbers = collectMergedPrNumbers([
    'feat(web): 新增顶部 Bot 属性入口 (#124)',
    'Merge pull request #110 from xjq/ui/issue108-refactor-clients-ui',
    'docs(archive): 单提交合入的归档 PR 无法从标题判断，先收集 (#126)',
    'Merge pull request #103 from xjq/docs/archive-c001',
    'Merge pull request #104 from xjq/chore/archive-v015',
    'feat(web): 重复出现的 PR (#124)',
    "Merge branch 'master' of github.com:xjq/qoder-bot",
    'chore: 直接提交到 master',
    'feat: 变基合入保留原提交标题',
  ]);
  assert.deepEqual(numbers, [124, 110, 126]);
});

async function withTempRepo(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'qoderbot-archive-gate-'));
  try {
    await mkdir(path.join(dir, 'docs', 'features'), { recursive: true });
    await mkdir(path.join(dir, 'docs', 'plans', 'deployment'), { recursive: true });
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('release archive gate: 干净仓库通过（无死链、无滞后状态、合入 PR 均已覆盖）', async () => {
  await withTempRepo(async (rootDir) => {
    await writeFile(
      path.join(rootDir, 'AGENTS.md'),
      '# 项目\n\n功能点索引见 [功能点索引](docs/features.md)。\n',
      'utf8'
    );
    await writeFile(
      path.join(rootDir, 'docs', 'features.md'),
      '# 功能点文档索引\n\n## 功能点文档\n\n| 功能 | 范围 | 文档 |\n|---|---|---|\n| Android 资产 | D002 已交付归档 | [D002](./features/2026-12-12-D002-release-android-assets.md) |\n',
      'utf8'
    );
    await writeFile(
      path.join(rootDir, 'docs', 'features', '2026-12-12-D002-release-android-assets.md'),
      '# D002\n\nIssue: https://github.com/xjq/qoder-bot/issues/28\n',
      'utf8'
    );
    await writeFile(
      path.join(rootDir, 'docs', 'plans', 'deployment', '2026-12-07-D406-android-release-signing.md'),
      '# D406\n\n状态：部分合入（PR #31），仅待里程碑 B 真机验收\nIssue：https://github.com/xjq/qoder-bot/issues/26\n',
      'utf8'
    );

    const result = checkReleaseArchive({
      rootDir,
      issues: [
        { number: 28, state: 'CLOSED', stateReason: 'COMPLETED' },
        { number: 26, state: 'CLOSED', stateReason: 'COMPLETED' },
      ],
      mergedPrs: [
        { number: 32, title: 'D002', headRefName: 'deployment/d002-release-android-assets', closingIssues: [28] },
        { number: 31, title: 'D406', headRefName: 'deployment/d406-android-release-signing', closingIssues: [26] },
        { number: 99, title: 'archive', headRefName: 'docs/archive-d002', closingIssues: [999] },
      ],
    });
    assert.equal(result.ok, true, `expected pass, got: ${result.errors.join('; ')}`);
  });
});

test('release archive gate: 检出文档死链、功能点索引残留待归档、已关闭 Issue 的滞后 plan 与未归档合入 PR', async () => {
  await withTempRepo(async (rootDir) => {
    await writeFile(
      path.join(rootDir, 'AGENTS.md'),
      '# 项目\n\n功能点索引见 [功能点索引](docs/features.md)。\n',
      'utf8'
    );
    await writeFile(
      path.join(rootDir, 'docs', 'features.md'),
      '# 功能点文档索引\n\n## 功能点文档\n\n| 功能 | 范围 | 文档 |\n|---|---|---|\n| 发布 | Android 资产段待 D002 | [missing](./features/does-not-exist.md) |\n',
      'utf8'
    );
    await writeFile(
      path.join(rootDir, 'docs', 'features', '2026-12-12-D002-release-android-assets.md'),
      '# D002\n\n参见 [已删 plan](../plans/deployment/2026-12-07-D002-release-android-assets.md)\n',
      'utf8'
    );
    await writeFile(
      path.join(rootDir, 'docs', 'plans', 'deployment', '2026-12-07-D406-android-release-signing.md'),
      '# D406\n\n状态：已发布（2026-12-07 用户批准创建）\nIssue：https://github.com/xjq/qoder-bot/issues/26\n',
      'utf8'
    );
    await writeFile(
      path.join(rootDir, 'docs', 'plans', 'deployment', '2026-12-05-U161-mint-theme-web.md'),
      '# U161\n\n状态：候选未批准开发\nIssue：[#13](https://github.com/xjq/qoder-bot/issues/13)\n',
      'utf8'
    );

    const result = checkReleaseArchive({
      rootDir,
      issues: [
        { number: 26, state: 'CLOSED', stateReason: 'COMPLETED' },
        { number: 13, state: 'CLOSED', stateReason: 'NOT_PLANNED' },
      ],
      mergedPrs: [
        { number: 50, title: 'feat: new feature', headRefName: 'core/c099-demo', closingIssues: [500] },
      ],
    });

    assert.equal(result.ok, false);
    assert.ok(result.errors.some((e) => e.includes('[broken-doc-link]') && e.includes('does-not-exist.md')));
    assert.ok(result.errors.some((e) => e.includes('[broken-doc-link]') && e.includes('2026-12-07-D002')));
    assert.ok(result.errors.some((e) => e.includes('[stale-feature-index]') && e.includes('D002')));
    assert.ok(result.errors.some((e) => e.includes('[stale-plan-status]') && e.includes('#26')));
    assert.ok(result.errors.some((e) => e.includes('[stale-plan-status]') && e.includes('#13')));
    assert.ok(result.errors.some((e) => e.includes('[unarchived-merged-pr]') && e.includes('#500')));
  });
});

test('release archive gate: 当前真实仓库静态校验通过', () => {
  const repoRoot = path.resolve(new URL('../..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
  const result = checkReleaseArchive({ rootDir: repoRoot, skipGithub: true });
  assert.equal(result.ok, true, `real repo archive check failed:\n${result.errors.join('\n')}`);
});
