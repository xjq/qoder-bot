import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const readWf = async name =>
  (await readFile(new URL(`../../.github/workflows/${name}`, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');

const PHASES = [
  { file: 'arch-qoderwake-xcoding.yml', phase: 'arch', secret: 'QODERWAKE_ARCH_API' },
  { file: 'coding-qoderwake-xcoding.yml', phase: 'coding', secret: 'QODERWAKE_CODING_API' },
  { file: 'test-qoderwake-xcoding.yml', phase: 'test', secret: 'QODERWAKE_TEST_API' },
  { file: 'deploy-qoderwake-xcoding.yml', phase: 'deploy', secret: 'QODERWAKE_DEPLOY_API' },
  { file: 'product-qoderwake-xcoding.yml', phase: 'product', secret: 'QODERWAKE_PRODUCT_API' },
];

test('_qoderwake-invoke 复用工作流零 checkout、最小权限、支持单/数组 payload 与 Secret 回落', async () => {
  const yaml = await readWf('_qoderwake-invoke.yml');
  assert.match(yaml, /on:\n  workflow_call:/);
  assert.match(yaml, /permissions:\n  contents: read/);
  assert.ok(!yaml.includes('contents: write'), '_qoderwake-invoke must stay read-only');
  assert.ok(!yaml.includes('actions/checkout'), '_qoderwake-invoke must not require checkout');
  assert.match(yaml, /bearer="\$\{PHASE_API:-\$\{QODERWAKE_API:-\}\}"/);
  assert.match(yaml, /if type == "array" then \.\[\] else \. end/);
  assert.match(yaml, /--retry 3 --retry-delay 5/);
  const nonCommentLines = yaml.split('\n').filter(l => !l.trim().startsWith('#')).join('\n');
  assert.ok(!nonCommentLines.includes('--retry-all-errors'), 'must not retry 401/403 configuration errors');
  assert.match(yaml, /GITHUB_STEP_SUMMARY/);
});

test('全部 5 个 QoderWake 工作流统一使用 _qoderwake-invoke、独立 Secret 回落、job 级 concurrency 与只读权限', async () => {
  for (const { file, phase, secret } of PHASES) {
    const yaml = await readWf(file);
    assert.ok(!yaml.includes('contents: write'), `${file} must stay read-only`);
    assert.ok(!yaml.includes('curl '), `${file} should delegate HTTP POST to _qoderwake-invoke.yml`);
    assert.match(yaml, /uses: \.\/\.github\/workflows\/_qoderwake-invoke\.yml/, `${file} must call _qoderwake-invoke.yml`);
    assert.match(yaml, new RegExp(`phase: ${phase}`), `${file} must pass phase=${phase}`);
    assert.match(yaml, new RegExp(`PHASE_API: \\$\\{\\{ secrets\\.${secret} \\}\\}`), `${file} must wire ${secret}`);
    assert.match(yaml, /QODERWAKE_API: \$\{\{ secrets\.QODERWAKE_API \}\}/, `${file} must wire fallback QODERWAKE_API`);
    assert.match(yaml, /cancel-in-progress: false/, `${file} must keep cancel-in-progress: false`);
    assert.ok(!/^concurrency:/m.test(yaml), `${file} must scope concurrency to jobs, not workflow top level`);
    assert.match(yaml, /GITHUB_STEP_SUMMARY/, `${file} must write GITHUB_STEP_SUMMARY`);
    assert.match(yaml, /workflow_dispatch:\n    inputs:/, `${file} must expose workflow_dispatch inputs`);
  }
});

test('deploy-qoderwake-xcoding 手动触发在过滤归档分支后判空，避免全 null payload', async () => {
  const yaml = await readWf('deploy-qoderwake-xcoding.yml');
  assert.match(yaml, /filtered=\$\(jq '\[\.\[\] \| select\(/);
  assert.match(yaml, /jq 'length' <<< "\$filtered"/);
  assert.match(yaml, /No non-archive merged PR found for base master/);
});

test('已彻底移除 blocked/blockedBy 依赖队列与 unblock-dependents 工作流', async () => {
  assert.equal(
    existsSync(new URL('../../.github/workflows/unblock-dependents.yml', import.meta.url)),
    false,
    'unblock-dependents.yml must be removed under the zero-dependency workflow'
  );
  for (const file of ['arch-qoderwake-xcoding.yml', 'coding-qoderwake-xcoding.yml']) {
    const yaml = await readWf(file);
    assert.ok(!yaml.includes('blockedBy'), `${file} must not query blockedBy`);
    assert.ok(!yaml.includes('has_blocked'), `${file} must not track blocked label`);
    assert.ok(!yaml.includes('open_blockers'), `${file} must not track open_blockers`);
  }
});
