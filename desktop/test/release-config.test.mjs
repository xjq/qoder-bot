import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const readPackage = async () => JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const readWorkflow = () => readFile(new URL('../../.github/workflows/release.yml', import.meta.url), 'utf8');

test('桌面 publish 指向 xjq/qoder-bot GitHub Release，pack/dist 保持 --publish never', async () => {
  const pkg = await readPackage();
  assert.deepEqual(pkg.build.publish, { provider: 'github', owner: 'xjq', repo: 'qoder-bot' });
  assert.match(pkg.scripts.pack, /--publish never/);
  assert.match(pkg.scripts.dist, /--publish never/);
  assert.equal(pkg.build.win.target, 'nsis');
  assert.ok(pkg.build.win.artifactName && !/\s/.test(pkg.build.win.artifactName), 'installer artifactName must be URL-safe so latest.yml path matches the release asset name');
});

test('release 工作流两段式：build 不接触 Release API，publish 无审批门禁且权限最小化', async () => {
  const yaml = await readWorkflow();
  const buildStart = yaml.indexOf('\n  build:');
  const publishStart = yaml.indexOf('\n  publish:');
  assert.ok(buildStart > 0 && publishStart > buildStart, 'build/publish job sections not found');
  const buildSection = yaml.slice(buildStart, publishStart);
  const publishSection = yaml.slice(publishStart);
  assert.ok(!buildSection.includes('gh release'), 'build job must not touch Release API');
  assert.ok(!buildSection.includes('contents: write'), 'build job must stay read-only');
  assert.match(buildSection, /actions\/upload-artifact@v4/);
  assert.match(publishSection, /needs: build/);
  assert.ok(!publishSection.includes('environment:'), 'publish job must not gate on an approval environment');
  assert.match(publishSection, /permissions:\s*\n\s*contents: write/);
  assert.match(yaml, /permissions:\n  contents: read/);
  assert.match(yaml, /cancel-in-progress: false/);
  assert.match(yaml, /on:\n  push:\n    tags: \['v\*'\]/);
  assert.ok(!yaml.includes('workflow_dispatch'), 'release must trigger on tag push only');
  assert.ok(!yaml.includes('inputs.tag'), 'tag must come from github.ref_name, not a manual input');
  assert.match(yaml, /github\.ref_name/);
});

test('release 工作流强制版本核对与 sha512 自检，发布用 --verify-tag 与 --clobber 并读回资产', async () => {
  const yaml = await readWorkflow();
  assert.match(yaml, /does not match desktop\/package\.json version/);
  assert.match(yaml, /latest\.yml sha512 does not match installer hash/);
  assert.match(yaml, /sha512 mismatch, refusing to publish/);
  assert.match(yaml, /gh release upload "\$TAG" --repo "\$GITHUB_REPOSITORY" --clobber/);
  assert.match(yaml, /--verify-tag/);
  assert.match(yaml, /--json assets/);
  assert.match(yaml, /tag must match vX\.Y\.Z/);
});

test('release 工作流 prerelease 由 tag 后缀推导（-rc.N/-beta.N），无手动 input', async () => {
  const yaml = await readWorkflow();
  assert.ok(!yaml.includes('inputs.prerelease'), 'prerelease must not come from a manual input');
  assert.match(yaml, /-cnotmatch '\^v/, 'tag format gate must stay case-sensitive, consistent with bash derivation');
  assert.ok(yaml.includes('(-rc\\.\\d+|-beta\\.\\d+)?'), 'tag format gate must accept -rc.N/-beta.N suffixes');
  assert.match(yaml, /prerelease=false/);
  assert.match(yaml, /case "\$TAG" in \*-rc\.\*\|\*-beta\.\*\) prerelease=true ;; esac/);
  assert.match(yaml, /args\+=\(--prerelease\)/);
});