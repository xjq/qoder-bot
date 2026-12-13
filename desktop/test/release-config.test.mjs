import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const readPackage = async () => JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const readWorkflow = async () => (await readFile(new URL('../../.github/workflows/release.yml', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const readAction = async name => (await readFile(new URL(`../../.github/actions/${name}/action.yml`, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');

test('桌面 publish 指向 xjq/qoder-bot GitHub Release，pack/dist 保持 --publish never', async () => {
  const pkg = await readPackage();
  assert.deepEqual(pkg.build.publish, { provider: 'github', owner: 'xjq', repo: 'qoder-bot' });
  assert.match(pkg.scripts.pack, /--publish never/);
  assert.match(pkg.scripts.dist, /--publish never/);
  assert.equal(pkg.build.win.target, 'nsis');
  assert.ok(pkg.build.win.artifactName && !/\s/.test(pkg.build.win.artifactName), 'installer artifactName must be URL-safe so latest.yml path matches the release asset name');
  // Issue #25：universal 单 zip 覆盖双架构自动更新 feed；artifactName URL-safe 与 latest-mac.yml path 一致。
  assert.deepEqual(pkg.build.mac.target, [{ target: 'zip', arch: ['universal'] }]);
  assert.ok(pkg.build.mac.artifactName && !/\s/.test(pkg.build.mac.artifactName), 'mac artifactName must be URL-safe so latest-mac.yml path matches the release asset name');
});

test('release 工作流两段式：build 不接触 Release API，publish 无审批门禁且权限最小化', async () => {
  const yaml = await readWorkflow();
  const buildStart = yaml.indexOf('\n  build:');
  const androidStart = yaml.indexOf('\n  android-assets:');
  const macStart = yaml.indexOf('\n  mac-assets:');
  const publishStart = yaml.indexOf('\n  publish:');
  assert.ok(buildStart > 0 && androidStart > buildStart && macStart > androidStart && publishStart > macStart, 'build/android-assets/mac-assets/publish job sections not found in order');
  const buildSection = yaml.slice(buildStart, androidStart);
  const publishSection = yaml.slice(publishStart);
  assert.ok(!buildSection.includes('gh release'), 'build job must not touch Release API');
  assert.ok(!buildSection.includes('contents: write'), 'build job must stay read-only');
  assert.match(buildSection, /actions\/upload-artifact@v4/);
  assert.match(publishSection, /needs: \[preflight, build, android-assets, mac-assets\]/);
  assert.ok(!publishSection.includes('environment:'), 'publish job must not gate on an approval environment');
  assert.match(publishSection, /permissions:\s*\n\s*contents: write/);
  assert.match(yaml, /permissions:\n  contents: read/);
  assert.match(yaml, /cancel-in-progress: false/);
  assert.match(yaml, /on:\n  push:\n    tags: \['v\*'\]/);
  assert.ok(!yaml.includes('workflow_dispatch'), 'release must trigger on tag push only');
  assert.ok(!yaml.includes('inputs.tag'), 'tag must come from github.ref_name, not a manual input');
  assert.match(yaml, /github\.ref_name/);
});

test('release 工作流 android-assets 段只读签名/验签/读回，不接触 Release API，非正式签名 APK 被自包含负对照拒绝', async () => {
  const yaml = await readWorkflow();
  const androidAction = await readAction('android-release-build');
  const androidStart = yaml.indexOf('\n  android-assets:');
  const macStart = yaml.indexOf('\n  mac-assets:');
  const publishStart = yaml.indexOf('\n  publish:');
  assert.ok(androidStart > 0 && macStart > androidStart && publishStart > macStart, 'android-assets job section not found');
  const androidSection = yaml.slice(androidStart, macStart);
  // android-assets 与 build 同为只读构建段：不接触 Release API、不提权 write、不依赖跨工作流 artifact。
  assert.ok(!androidSection.includes('gh release'), 'android-assets job must not touch Release API');
  assert.ok(!androidSection.includes('contents: write'), 'android-assets job must stay read-only');
  assert.ok(!androidSection.includes('actions: read'), 'android-assets job must not require actions: read');
  assert.ok(!androidSection.includes('gh run '), 'android-assets job must not depend on cross-workflow run artifacts');
  assert.ok(!androidSection.includes('ANDROID_TEST_KEYSTORE_BASE64'), 'android-assets job must not reference test keystore secret');
  assert.match(androidSection, /permissions:\s*\n\s*contents: read/);
  assert.match(androidSection, /uses: \.\/\.github\/actions\/android-release-build/);
  assert.match(androidSection, /expected-tag: \$\{\{ github\.ref_name \}\}/);
  assert.match(androidSection, /stage-dir: release-android/);
  assert.match(androidSection, /actions\/upload-artifact@v4/);
  assert.match(androidSection, /name: release-android-\$\{\{ github\.ref_name \}\}/);
  // 签名 secret 仅出现在 android-assets 段，publish 段不接触。
  assert.match(androidSection, /ANDROID_RELEASE_KEYSTORE_BASE64/);
  const publishSection = yaml.slice(publishStart);
  assert.ok(!publishSection.includes('ANDROID_RELEASE_KEYSTORE_BASE64'), 'publish job must not touch signing secrets');
  assert.ok(!publishSection.includes('ANDROID_RELEASE_STORE_PASSWORD'), 'publish job must not touch signing secrets');
  // 复用 action 内完整保留 #26 D406 签名序列（含 D1 修复）、aapt2 读回与双负对照，且不接触 Release/Actions API。
  assert.ok(!androidAction.includes('gh release'), 'android-release-build action must not touch Release API');
  assert.ok(!androidAction.includes('gh run '), 'android-release-build action must not depend on cross-workflow run artifacts');
  assert.ok(!androidAction.includes('ANDROID_TEST_KEYSTORE_BASE64'), 'android-release-build action must not reference test keystore secret');
  assert.match(androidAction, /apksigner" sign/);
  assert.match(androidAction, /--v1-signing-enabled true/);
  assert.match(androidAction, /--v2-signing-enabled true/);
  assert.match(androidAction, /--v3-signing-enabled true/);
  assert.match(androidAction, /--min-sdk-version 23/);
  assert.match(androidAction, /Verified using v1 scheme \(JAR signing\): true/);
  assert.match(androidAction, /37c177ca522a5629944636723d12795e017691699fa321602f1ae78f52db01d2/);
  assert.match(androidAction, /aapt2" dump badging/);
  assert.match(androidAction, /APK versionName \$actual_name != \$NAME_SOURCE/);
  assert.match(androidAction, /APK versionCode \$actual_code != app\.json/);
  assert.match(androidAction, /Tampered APK unexpectedly passed signature verification/);
  assert.match(androidAction, /keytool -genkeypair/);
  assert.match(androidAction, /Wrong-cert APK unexpectedly matched the release pin/);
  assert.match(androidAction, /rm -f mobile\/android\/app\/qoderbot-release\.keystore/);
});

test('release 工作流 publish 段：draft 原子公开、CHANGELOG 写入核对、Android 递增复核与三方一致读回', async () => {
  const yaml = await readWorkflow();
  const publishStart = yaml.indexOf('\n  publish:');
  const publishSection = yaml.slice(publishStart);
  // 递增门禁在创建 draft Release 之前执行，且 draft 公开必须在全部读回与正文校验之后。
  const gateIdx = publishSection.indexOf('Android versionCode increment gate');
  const createIdx = publishSection.indexOf('Create draft release and upload Windows assets');
  const readWinIdx = publishSection.indexOf('Read back release assets and verify');
  const readMacIdx = publishSection.indexOf('Read back macOS assets and verify');
  const readAndroidIdx = publishSection.indexOf('Read back Android assets and verify manifest');
  const readNotesIdx = publishSection.indexOf('Read back release notes and verify');
  const atomicPublishIdx = publishSection.indexOf('Publish draft release atomically');
  const cleanupIdx = publishSection.indexOf('Clean up unpublished draft release on failure');
  assert.ok(gateIdx > 0 && createIdx > gateIdx, 'increment gate must run before draft release create');
  assert.ok(
    readWinIdx > createIdx && readMacIdx > readWinIdx && readAndroidIdx > readMacIdx
      && readNotesIdx > readAndroidIdx && atomicPublishIdx > readNotesIdx && cleanupIdx > atomicPublishIdx,
    'all asset & notes readback checks must complete before atomic draft publish',
  );
  // Draft 创建携带 --draft、--verify-tag 与 --notes-file，并拒绝覆盖已公开 Release。
  assert.match(publishSection, /Published release \$TAG already exists/);
  assert.match(publishSection, /--draft --verify-tag --title "\$TAG" --notes-file \.\.\/release-notes\/release-notes\.md/);
  assert.match(publishSection, /gh api -X PATCH "repos\/\$GITHUB_REPOSITORY\/releases\/\$RELEASE_ID" -F draft=false/);
  assert.match(publishSection, /if: failure\(\) && env\.RELEASE_ID != ''/);
  assert.match(publishSection, /gh release list --repo "\$GITHUB_REPOSITORY" --exclude-drafts --exclude-pre-releases/);
  assert.match(publishSection, /must be strictly greater than previous full release/);
  assert.match(publishSection, /no earlier full release, baseline pass/);
  assert.match(publishSection, /has no android-update\.json, no Android baseline, pass/);
  // Issue #56（R1 决策 1 修订）：清单 url 为构造的 pinned github.com Releases 下载直链，
  // 按当前 $GITHUB_REPOSITORY/$TAG/$apk 构造（不硬编码仓库名），不再读回 Release API assets[].url，
  // 以消除 Android 客户端检查/下载更新时的 api.github.com 匿名 REST 限流面（60 次/小时/IP）。
  assert.match(publishSection, /download_url="https:\/\/github\.com\/\$\{GITHUB_REPOSITORY\}\/releases\/download\/\$\{TAG\}\/\$\{apk\}"/);
  assert.match(publishSection, /"\$download_url" "\$GITHUB_REPOSITORY" "\$TAG" "\$apk"/);
  assert.match(publishSection, /writeFileSync\('android-update\.json', JSON\.stringify\(\{versionCode: Number\(process\.argv\[1\]\), url: process\.argv\[2\], sha256: process\.argv\[3\]\}\)\)" "\$meta_code" "\$download_url" "\$meta_sha"/);
  assert.ok(!publishSection.includes('repos/xjq/qoder-bot/'), 'publish job must not hardcode xjq/qoder-bot');
  assert.ok(!publishSection.includes('browser_download_url'), 'manifest url must be constructed, not read back from browser_download_url');
  assert.ok(!publishSection.includes('"$apk_url" "$GITHUB_REPOSITORY"'), 'manifest url must not be the api.github.com asset URL');
  assert.ok(!publishSection.includes('resolveSize'), 'resolveSize is gone with the REST assets[].size source');
  // 读回断言改为「清单 url == 构造的 github.com 下载直链」；APK 资产读回仅用于存在性与三方哈希。
  assert.match(publishSection, /\[ "\$pub_url" = "\$download_url" \]/);
  assert.match(publishSection, /published manifest url != pinned github\.com download URL/);
  assert.match(publishSection, /APK asset url not found after upload/);
  // 递增门禁仍走 CI 认证 gh api 读上一版清单 versionCode，对旧形态清单天然兼容，不弱化。
  assert.match(publishSection, /gh api "repos\/\$GITHUB_REPOSITORY\/releases\/assets\/\$prev_id" -H 'Accept: application\/octet-stream' > prev-android-update\.json/);
  // Draft 阶段必须按 RELEASE_ID 读取资产（/releases/tags/$TAG 对 draft 返回 404）；上一正式版走 releases/tags/$prev_tag。
  assert.match(publishSection, /gh api "repos\/\$GITHUB_REPOSITORY\/releases\/\$RELEASE_ID" > assets\.json/);
  assert.match(publishSection, /gh api "repos\/\$GITHUB_REPOSITORY\/releases\/tags\/\$prev_tag" > prev-assets\.json/);
  // 公开后才通过 /releases/tags/$TAG 做最终探活。
  assert.match(publishSection, /gh api "repos\/\$GITHUB_REPOSITORY\/releases\/tags\/\$TAG" > live-release\.json/);
  // 三字段冻结清单渲染与三方一致读回（本地 == 清单 == 资产）。
  assert.match(publishSection, /writeFileSync\('android-update\.json'/);
  assert.match(publishSection, /published manifest sha256 != published APK asset hash/);
  assert.match(publishSection, /local APK sha256 != published APK asset hash/);
  assert.match(publishSection, /published manifest versionCode mismatch/);
  assert.match(publishSection, /android sha256 mismatch, refusing to publish/);
  assert.match(publishSection, /release body does not match CHANGELOG release-notes\.md/);
  // Windows 段既有读回循环不弱化。
  assert.match(publishSection, /latest\.yml url asset missing/);
});

test('release 工作流 mac-assets 段只读构建与 latest-mac.yml 自检，publish 复核/上传/读回 mac 资产', async () => {
  const yaml = await readWorkflow();
  const desktopAction = await readAction('build-desktop-dist');
  const macStart = yaml.indexOf('\n  mac-assets:');
  const publishStart = yaml.indexOf('\n  publish:');
  assert.ok(macStart > 0 && publishStart > macStart, 'mac-assets job section not found');
  const macSection = yaml.slice(macStart, publishStart);
  // mac-assets 与 build/android-assets 同为只读构建段：不接触 Release API、不提权 write。
  assert.ok(!macSection.includes('gh release'), 'mac-assets job must not touch Release API');
  assert.ok(!macSection.includes('contents: write'), 'mac-assets job must stay read-only');
  assert.match(macSection, /runs-on: macos-latest/);
  assert.match(macSection, /uses: \.\/\.github\/actions\/build-desktop-dist/);
  assert.match(desktopAction, /npm --prefix desktop run dist/);
  assert.match(macSection, /node scripts\/ci\/verify-desktop-feed\.mjs --dir desktop\/dist-pack --feed latest-mac\.yml --ext \.zip --tag "\$TAG"/);
  assert.match(macSection, /name: release-mac-\$\{\{ github\.ref_name \}\}/);
  assert.match(macSection, /actions\/upload-artifact@v4/);
  const publishSection = yaml.slice(publishStart);
  assert.match(publishSection, /name: release-mac-\$\{\{ github\.ref_name \}\}/);
  assert.match(publishSection, /latest-mac\.yml version mismatch/);
  assert.match(publishSection, /mac sha512 mismatch, refusing to publish/);
  assert.match(publishSection, /\.\/\*\.zip \.\/latest-mac\.yml/);
  assert.match(publishSection, /mac asset \$name missing from release/);
  assert.match(publishSection, /latest-mac\.yml url asset missing/);
  // mac 段不引入签名 secret（无证书降级路径，Issue 正文口径）。
  assert.ok(!macSection.includes('secrets.'), 'mac-assets must not reference signing secrets in the unsigned downgrade path');
});

test('windows-package 与 mac-package 手动工作流仅 workflow_dispatch、只读权限、复用桌面构建并做 feed 自检', async () => {
  const winYaml = (await readFile(new URL('../../.github/workflows/windows-package.yml', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const macYaml = (await readFile(new URL('../../.github/workflows/mac-package.yml', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const desktopAction = await readAction('build-desktop-dist');
  assert.match(desktopAction, /npm --prefix desktop run dist/);

  assert.match(winYaml, /workflow_dispatch/);
  assert.ok(!winYaml.includes('tags:'), 'manual windows packaging must not trigger on tag push');
  assert.match(winYaml, /permissions:\n  contents: read/);
  assert.match(winYaml, /runs-on: windows-latest/);
  assert.match(winYaml, /uses: \.\/\.github\/actions\/build-desktop-dist/);
  assert.match(winYaml, /node scripts\/ci\/verify-desktop-feed\.mjs --dir desktop\/dist-pack --feed latest\.yml --ext \.exe/);
  assert.match(winYaml, /desktop\/dist-pack\/\*\.exe/);
  assert.match(winYaml, /desktop\/dist-pack\/\*\.exe\.blockmap/);
  assert.match(winYaml, /desktop\/dist-pack\/latest\.yml/);
  assert.ok(!winYaml.includes('gh release'), 'manual windows packaging must not touch Release API');

  assert.match(macYaml, /workflow_dispatch/);
  assert.ok(!macYaml.includes('tags:'), 'manual mac packaging must not trigger on tag push (release.yml owns that)');
  assert.match(macYaml, /permissions:\n  contents: read/);
  assert.match(macYaml, /runs-on: macos-latest/);
  assert.match(macYaml, /uses: \.\/\.github\/actions\/build-desktop-dist/);
  assert.match(macYaml, /node scripts\/ci\/verify-desktop-feed\.mjs --dir desktop\/dist-pack --feed latest-mac\.yml --ext \.zip/);
  assert.match(macYaml, /desktop\/dist-pack\/\*\.zip/);
  assert.match(macYaml, /desktop\/dist-pack\/latest-mac\.yml/);
  assert.ok(!macYaml.includes('gh release'), 'manual packaging must not touch Release API');
});

test('android-release-package 手动工作流仅 workflow_dispatch、最小只读权限并复用自包含负对照 action', async () => {
  const yaml = (await readFile(new URL('../../.github/workflows/android-release-package.yml', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const androidAction = await readAction('android-release-build');
  assert.match(yaml, /workflow_dispatch/);
  assert.ok(!yaml.includes('tags:'), 'manual android release packaging must not trigger on tag push');
  assert.match(yaml, /permissions:\n  contents: read/);
  assert.ok(!yaml.includes('actions: read'), 'android-release-package must not require actions: read');
  assert.ok(!yaml.includes('gh run '), 'android-release-package must not depend on cross-workflow run artifacts');
  assert.ok(!yaml.includes('gh release'), 'android-release-package must not touch Release API');
  assert.ok(!yaml.includes('ANDROID_TEST_KEYSTORE_BASE64'), 'android-release-package must not reference test keystore secret');
  assert.match(yaml, /uses: \.\/\.github\/actions\/android-release-build/);
  assert.match(androidAction, /keytool -genkeypair/);
  assert.match(androidAction, /Wrong-cert APK unexpectedly matched the release pin/);
});

test('release 工作流强制版本核对与 sha512 自检，发布用 --draft/--verify-tag 与 --clobber 并读回资产', async () => {
  const yaml = await readWorkflow();
  assert.match(yaml, /does not match desktop\/package\.json version/);
  assert.match(yaml, /node scripts\/ci\/verify-desktop-feed\.mjs --dir desktop\/dist-pack --feed latest\.yml --ext \.exe --tag "\$TAG"/);
  assert.match(yaml, /sha512 mismatch, refusing to publish/);
  assert.match(yaml, /gh release upload "\$TAG" --repo "\$GITHUB_REPOSITORY" --clobber/);
  assert.match(yaml, /--draft --verify-tag/);
  assert.match(yaml, /releases\/\$RELEASE_ID/);
  assert.match(yaml, /tag must match vX\.Y\.Z/);
});

test('release 工作流 prerelease 由 tag 后缀推导（-rc.N/-beta.N），无手动 input', async () => {
  const yaml = await readWorkflow();
  assert.ok(!yaml.includes('inputs.prerelease'), 'prerelease must not come from a manual input');
  assert.match(yaml, /grep -Eq '\^v\[0-9\]\+\\\.\[0-9\]\+\\\.\[0-9\]\+\(-rc\\\.\[0-9\]\+\|-beta\\\.\[0-9\]\+\)\?\$'/, 'tag format gate must stay case-sensitive and accept -rc.N/-beta.N suffixes');
  assert.match(yaml, /prerelease=false/);
  assert.match(yaml, /case "\$TAG" in \*-rc\.\*\|\*-beta\.\*\) prerelease=true ;; esac/);
  assert.match(yaml, /args\+=\(--prerelease\)/);
});

test('release 工作流前置 preflight、archive-gate 与 verify 只读门禁，三端构建均依赖其通过', async () => {
  const yaml = await readWorkflow();
  const preflightStart = yaml.indexOf('\n  preflight:');
  const gateStart = yaml.indexOf('\n  archive-gate:');
  const verifyStart = yaml.indexOf('\n  verify:');
  const buildStart = yaml.indexOf('\n  build:');
  const androidStart = yaml.indexOf('\n  android-assets:');
  const macStart = yaml.indexOf('\n  mac-assets:');
  const publishStart = yaml.indexOf('\n  publish:');
  assert.ok(preflightStart > 0 && gateStart > preflightStart && verifyStart > gateStart && buildStart > verifyStart, 'preflight, archive-gate and verify must precede build');
  const preflightSection = yaml.slice(preflightStart, gateStart);
  assert.ok(!preflightSection.includes('contents: write'), 'preflight must stay read-only');
  assert.ok(!preflightSection.includes('gh release create'), 'preflight must not create releases');
  assert.ok(!preflightSection.includes('gh release upload'), 'preflight must not upload releases');
  assert.ok(!preflightSection.includes('ANDROID_RELEASE_'), 'preflight must not reference signing secrets');
  assert.match(preflightSection, /does not match desktop\/package\.json version/);
  assert.match(preflightSection, /does not match mobile\/app\.json expo\.version/);
  assert.match(preflightSection, /Preflight Android versionCode increment gate/);
  assert.match(preflightSection, /node scripts\/extract-changelog\.mjs/);
  assert.match(preflightSection, /name: release-notes-\$\{\{ github\.ref_name \}\}/);
  const gateSection = yaml.slice(gateStart, verifyStart);
  assert.ok(!gateSection.includes('contents: write'), 'archive-gate must stay read-only');
  assert.ok(!gateSection.includes('gh release'), 'archive-gate must not touch Release API');
  assert.match(gateSection, /node scripts\/check-release-archive\.mjs/);
  const verifySection = yaml.slice(verifyStart, buildStart);
  assert.ok(!verifySection.includes('contents: write'), 'verify must stay read-only');
  assert.ok(!verifySection.includes('gh release'), 'verify must not touch Release API');
  assert.match(verifySection, /npm --prefix server test/);
  assert.match(verifySection, /npm --prefix web test -- --run/);
  assert.match(verifySection, /npm --prefix web run build/);
  assert.match(verifySection, /npm --prefix web run test:dev/);
  assert.match(verifySection, /npm --prefix desktop test/);
  assert.match(verifySection, /npm --prefix desktop run build/);
  assert.match(verifySection, /npm --prefix mobile test -- --runInBand/);
  assert.match(verifySection, /npm --prefix mobile run typecheck/);
  assert.match(yaml.slice(buildStart, androidStart), /needs: \[preflight, archive-gate, verify\]/);
  assert.match(yaml.slice(androidStart, macStart), /needs: \[preflight, archive-gate, verify\]/);
  assert.match(yaml.slice(macStart, publishStart), /needs: \[preflight, archive-gate, verify\]/);
});

test('product-qoderwake-xcoding 归档工作流与防循环守卫配置正确', async () => {
  const productYaml = await readFile(new URL('../../.github/workflows/product-qoderwake-xcoding.yml', import.meta.url), 'utf8');
  const deployYaml = await readFile(new URL('../../.github/workflows/deploy-qoderwake-xcoding.yml', import.meta.url), 'utf8');
  const testYaml = await readFile(new URL('../../.github/workflows/test-qoderwake-xcoding.yml', import.meta.url), 'utf8');

  assert.match(productYaml, /name: product-qoderwake-xcoding/);
  assert.match(productYaml, /https:\/\/api\.qoder\.com\.cn\/v1\/qoderwake\/automation\/invoke\/atk_IJYZBCLO4D6CWGKC4JY6XSW7HGYO6SPY/);
  assert.match(productYaml, /group: product-qoderwake-xcoding-master/);
  assert.match(productYaml, /cancel-in-progress: false/);
  assert.ok(!productYaml.includes('contents: write'), 'product-qoderwake-xcoding must stay read-only');
  assert.match(productYaml, /!startsWith\(github\.event\.pull_request\.head\.ref, 'docs\/archive-'\)/);
  assert.match(productYaml, /!startsWith\(github\.event\.pull_request\.head\.ref, 'chore\/archive-'\)/);
  assert.match(productYaml, /state_reason == 'not_planned'/);

  // deploy 与 test 工作流均跳过纯文档归档分支，防止死循环；test 工作流以 CI 绿灯为前置门禁
  assert.match(deployYaml, /!startsWith\(github\.event\.pull_request\.head\.ref, 'docs\/archive-'\)/);
  assert.match(deployYaml, /!startsWith\(github\.event\.pull_request\.head\.ref, 'chore\/archive-'\)/);
  assert.match(testYaml, /workflows: \["CI"\]/);
  assert.match(testYaml, /github\.event\.workflow_run\.conclusion == 'success'/);
  assert.match(testYaml, /checks: read/);
  assert.match(testYaml, /select\(\.name == "CI gate"\)/);
  assert.match(testYaml, /!startsWith\(github\.event\.workflow_run\.head_branch, 'docs\/archive-'\)/);
  assert.match(testYaml, /!startsWith\(github\.event\.workflow_run\.head_branch, 'chore\/archive-'\)/);
});