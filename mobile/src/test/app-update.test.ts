import {
  AppUpdateController,
  isPinnedAssetUrl,
  isPinnedDownloadUrl,
  isPinnedLatestUrl,
  isAllowedRedirectUrl,
  pinnedDownloadTag,
  isNewerVersion,
  normalizeFingerprint,
  parseUpdateManifest,
  type AppUpdateConfig,
  type AppUpdatePorts,
  type UpdateRequestOptions,
} from '../business/app-update';

// Issue #56: the check chain is two github.com hops (releases/latest 302 -> pinned tag ->
// releases/download/<tag>/android-update.json). No api.github.com REST quota is consumed
// while checking. manifest.url keeps dual forms: the new pinned github.com download link
// and the legacy pinned api asset URL (still live on v0.1.3 and earlier).
const LATEST_URL = 'https://github.com/xjq/qoder-bot/releases/latest';
const TAG = 'v0.2.0';
const tagLocation = (tag: string) => `https://github.com/xjq/qoder-bot/releases/tag/${tag}`;
const manifestFetchUrl = (tag: string) => `https://github.com/xjq/qoder-bot/releases/download/${tag}/android-update.json`;
const downloadUrlFor = (tag: string) => `https://github.com/xjq/qoder-bot/releases/download/${tag}/QoderBot-Android-${tag.replace(/^v/, '')}.apk`;
const APK_DOWNLOAD = downloadUrlFor(TAG);
const MANIFEST_FETCH = manifestFetchUrl(TAG);
const APK_ASSET_API = 'https://api.github.com/repos/xjq/qoder-bot/releases/assets/12345';
const LEGACY_FEED_URL = 'https://api.github.com/repos/xjq/qoder-bot/releases/latest';
const APK_REDIRECT = 'https://release-assets.githubusercontent.com/github-production-release-asset/12345/app-release.apk?sig=abc';
// R1 §2/§4.3: release-assets is the measured current delivery domain (primary real traffic);
// objects.githubusercontent.com is the historical domain, kept as a compatibility fixture.
const APK_REDIRECT_OBJECTS = 'https://objects.githubusercontent.com/github-production-release-asset/12345/app-release.apk?sig=abc';
const EVIL_URL = 'https://evil.example.com/app-release.apk';
const PIN = 'ab'.repeat(32);
const APK_SHA256 = 'cd'.repeat(32);
const CACHE_DIR = '/data/user/0/com.qoderbot.mobile/cache';
const DEST = `${CACHE_DIR}/android-update-3.apk`;

const statusError = (status: number) => Object.assign(new Error(`update request failed with status ${status}`), { status });

interface Scenario {
  localVersionCode?: number;
  pin?: string | null;
  remoteVersionCode?: number;
  tagName?: string;
  latestLocation?: string | null;
  latestError?: Error;
  manifestError?: Error;
  manifest?: unknown;
  manifestUrl?: string;
  apkSha256?: string;
  downloadHops?: string[];
  downloadError?: Error;
  hashResult?: string;
  hashError?: Error;
  certResult?: string;
  certError?: Error;
  installError?: Error;
}

function harness(scenario: Scenario = {}) {
  const localVersionCode = scenario.localVersionCode ?? 2;
  const pin = scenario.pin === undefined ? PIN : scenario.pin;
  const remoteVersionCode = scenario.remoteVersionCode ?? 3;
  const tagName = scenario.tagName ?? TAG;
  const manifestUrl = scenario.manifestUrl ?? downloadUrlFor(tagName);
  const apkSha256 = scenario.apkSha256 ?? APK_SHA256;
  const latestLocation = scenario.latestLocation === undefined ? tagLocation(tagName) : scenario.latestLocation;
  const expectedManifestFetch = manifestFetchUrl(tagName);
  const manifestRaw = scenario.manifest === undefined ? { versionCode: remoteVersionCode, url: manifestUrl, sha256: apkSha256 } : scenario.manifest;
  const files = new Map<string, string>();
  const calls = {
    resolveLatestTag: [] as string[],
    fetchJson: [] as string[],
    fetchJsonHeaders: [] as (Record<string, string> | undefined)[],
    download: [] as { url: string; dest: string; headers?: Record<string, string> }[],
    guardHops: [] as { url: string; allowed: boolean }[],
    hashFile: [] as string[],
    apkCertSha256: [] as string[],
    installApk: [] as string[],
    deleteFile: [] as string[],
  };
  const ports: AppUpdatePorts = {
    resolveLatestTag: jest.fn(async (url: string) => {
      calls.resolveLatestTag.push(url);
      if (scenario.latestError) throw scenario.latestError;
      return latestLocation;
    }),
    fetchJson: jest.fn(async (url: string, options?: UpdateRequestOptions) => {
      calls.fetchJson.push(url);
      calls.fetchJsonHeaders.push(options?.headers);
      if (url === expectedManifestFetch) {
        if (scenario.manifestError) throw scenario.manifestError;
        return manifestRaw;
      }
      throw new Error(`unexpected fetch ${url}`);
    }),
    download: jest.fn(async (url: string, dest: string, guard: (u: string) => boolean, options?: UpdateRequestOptions) => {
      calls.download.push({ url, dest, headers: options?.headers });
      for (const hop of scenario.downloadHops ?? [url, APK_REDIRECT]) {
        const allowed = guard(hop);
        calls.guardHops.push({ url: hop, allowed });
        if (!allowed) throw Object.assign(new Error('forbidden redirect'), { code: 'UPDATE_URL_FORBIDDEN' });
      }
      if (scenario.downloadError) throw scenario.downloadError;
      files.set(dest, 'apk-bytes');
    }),
    hashFile: jest.fn(async (path: string) => {
      calls.hashFile.push(path);
      if (scenario.hashError) throw scenario.hashError;
      return scenario.hashResult ?? apkSha256;
    }),
    apkCertSha256: jest.fn(async (path: string) => {
      calls.apkCertSha256.push(path);
      if (scenario.certError) throw scenario.certError;
      return scenario.certResult ?? PIN;
    }),
    installApk: jest.fn(async (path: string) => {
      calls.installApk.push(path);
      if (scenario.installError) throw scenario.installError;
    }),
    deleteFile: jest.fn(async (path: string) => {
      calls.deleteFile.push(path);
      files.delete(path);
    }),
  };
  const config: AppUpdateConfig = { localVersionCode, releaseCertSha256Pin: pin, cacheDirectory: CACHE_DIR };
  return { controller: new AppUpdateController(config, ports), ports, files, calls, config };
}

function codeOf(fn: () => unknown): string {
  try { fn(); } catch (error) { return (error as { code?: string }).code ?? ''; }
  return '';
}

describe('pure helpers', () => {
  test('isNewerVersion is strict greater-than (no downgrade)', () => {
    expect(isNewerVersion(2, 3)).toBe(true);
    expect(isNewerVersion(2, 2)).toBe(false);
    expect(isNewerVersion(2, 1)).toBe(false);
  });

  test('normalizeFingerprint strips colons and lowercases', () => {
    expect(normalizeFingerprint('AB:CD:EF')).toBe('abcdef');
    expect(normalizeFingerprint(PIN)).toBe(PIN);
  });

  // Legacy form kept for backward compatibility while latest is an old-form release.
  test.each([
    [APK_ASSET_API, true],
    ['https://api.github.com/repos/xjq/qoder-bot/releases/assets/999', true],
    [LEGACY_FEED_URL, false],
    [APK_DOWNLOAD, false],
    [APK_REDIRECT, false],
    [APK_REDIRECT_OBJECTS, false],
    [EVIL_URL, false],
    ['http://api.github.com/repos/xjq/qoder-bot/releases/assets/12345', false],
    ['https://api.github.com.evil.com/repos/xjq/qoder-bot/releases/assets/12345', false],
    ['https://evil.com/api.github.com', false],
    ['https://api.github.com@evil.example.com/apk', false],
    ['https://evil.example.com@api.github.com/repos/xjq/qoder-bot/releases/assets/12345', false],
    ['https://user:pass@api.github.com/repos/xjq/qoder-bot/releases/assets/12345', false],
    ['https://api.github.com:8443/repos/xjq/qoder-bot/releases/assets/12345', false],
    ['https://api.github.com/repos/xjq/qoder-bot/releases/assets/abc', false],
    ['https://api.github.com/repos/xjq/qoder-bot/releases/assets/123?x=1', false],
    ['https://api.github.com/repos/xjq/qoder-bot/releases/assets/123#frag', false],
    ['https://api.github.com/repos/other/repo/releases/assets/123', false],
    ['https://api.github.com/repos/xjq/qoder-bot/releases/assets/123/extra', false],
    ['https://api.github.com/repos/xjq/qoder-bot/releases/assets/', false],
    ['not a url', false],
    ['', false],
  ])('isPinnedAssetUrl(%s) -> %s', (url, expected) => {
    expect(isPinnedAssetUrl(url)).toBe(expected);
  });

  // New form: pinned github.com download direct link; the filename version must equal the tag version.
  test.each([
    [APK_DOWNLOAD, true],
    [downloadUrlFor('v1.0.0'), true],
    [downloadUrlFor('v10.20.30'), true],
    [MANIFEST_FETCH, false],
    [APK_ASSET_API, false],
    [LATEST_URL, false],
    [tagLocation(TAG), false],
    [APK_REDIRECT, false],
    [EVIL_URL, false],
    ['https://github.com/xjq/qoder-bot/releases/download/v0.2.0/app.apk', false],
    ['https://github.com/xjq/qoder-bot/releases/download/v0.2.0/QoderBot-Android-0.3.0.apk', false],
    ['https://github.com/xjq/qoder-bot/releases/download/0.2.0/QoderBot-Android-0.2.0.apk', false],
    ['https://github.com/xjq/qoder-bot/releases/download/v0.2/QoderBot-Android-0.2.apk', false],
    ['https://github.com/xjq/qoder-bot/releases/download/v0.2.0-rc.1/QoderBot-Android-0.2.0-rc.1.apk', false],
    ['https://github.com/other/repo/releases/download/v0.2.0/QoderBot-Android-0.2.0.apk', false],
    ['https://github.com/xjq/other/releases/download/v0.2.0/QoderBot-Android-0.2.0.apk', false],
    ['http://github.com/xjq/qoder-bot/releases/download/v0.2.0/QoderBot-Android-0.2.0.apk', false],
    ['https://github.com.evil.com/xjq/qoder-bot/releases/download/v0.2.0/QoderBot-Android-0.2.0.apk', false],
    ['https://evil.com/github.com', false],
    ['https://github.com@evil.example.com/xjq/qoder-bot/releases/download/v0.2.0/QoderBot-Android-0.2.0.apk', false],
    ['https://user:pass@github.com/xjq/qoder-bot/releases/download/v0.2.0/QoderBot-Android-0.2.0.apk', false],
    ['https://github.com:8443/xjq/qoder-bot/releases/download/v0.2.0/QoderBot-Android-0.2.0.apk', false],
    [`${APK_DOWNLOAD}?x=1`, false],
    [`${APK_DOWNLOAD}#frag`, false],
    ['https://github.com/xjq/qoder-bot/releases/download/v0.2.0/QoderBot-Android-0.2.0.apk/extra', false],
    ['https://github.com/xjq/qoder-bot/releases/download/v0.2.0/../../QoderBot-Android-0.2.0.apk', false],
    ['not a url', false],
    ['', false],
  ])('isPinnedDownloadUrl(%s) -> %s', (url, expected) => {
    expect(isPinnedDownloadUrl(url)).toBe(expected);
  });

  test.each([
    [APK_DOWNLOAD, TAG],
    [downloadUrlFor('v10.20.30'), 'v10.20.30'],
    [APK_ASSET_API, null],
    [MANIFEST_FETCH, null],
    [EVIL_URL, null],
    ['https://github.com/xjq/qoder-bot/releases/download/v0.2.0/QoderBot-Android-0.3.0.apk', null],
    ['', null],
  ])('pinnedDownloadTag(%s) -> %s', (url, expected) => {
    expect(pinnedDownloadTag(url)).toBe(expected);
  });

  test.each([
    [LATEST_URL, true],
    [tagLocation(TAG), false],
    [MANIFEST_FETCH, false],
    [APK_DOWNLOAD, false],
    [LEGACY_FEED_URL, false],
    [EVIL_URL, false],
    [`${LATEST_URL}?x=1`, false],
    [`${LATEST_URL}#frag`, false],
    ['http://github.com/xjq/qoder-bot/releases/latest', false],
    ['https://github.com:8443/xjq/qoder-bot/releases/latest', false],
    ['https://user@github.com/xjq/qoder-bot/releases/latest', false],
    ['https://github.com/other/repo/releases/latest', false],
    ['https://github.com.evil.com/xjq/qoder-bot/releases/latest', false],
    ['not a url', false],
    ['', false],
  ])('isPinnedLatestUrl(%s) -> %s', (url, expected) => {
    expect(isPinnedLatestUrl(url)).toBe(expected);
  });

  test.each([
    [APK_REDIRECT, true],
    [APK_REDIRECT_OBJECTS, true],
    [APK_ASSET_API, true],
    [LEGACY_FEED_URL, true],
    [APK_DOWNLOAD, true],
    [MANIFEST_FETCH, true],
    [tagLocation(TAG), true],
    [EVIL_URL, false],
    // github.com hops are stricter than a pure host whitelist: pinned-repo releases path only.
    [LATEST_URL, false],
    ['https://github.com/xjq/qoder-bot', false],
    ['https://github.com/other/repo/releases/download/v0.2.0/QoderBot-Android-0.2.0.apk', false],
    ['https://github.com/xjq/other/releases/download/v0.2.0/QoderBot-Android-0.2.0.apk', false],
    ['https://github.com/xjq/qoder-bot/releases/latest/download/android-update.json', false],
    ['http://release-assets.githubusercontent.com/x', false],
    ['http://github.com/xjq/qoder-bot/releases/download/v0.2.0/QoderBot-Android-0.2.0.apk', false],
    ['https://release-assets.githubusercontent.com.evil.com/x', false],
    ['https://github.com.evil.com/xjq/qoder-bot/releases/download/v0.2.0/x.apk', false],
    ['https://evil.com/release-assets.githubusercontent.com', false],
    ['https://user@release-assets.githubusercontent.com/x', false],
    ['https://user@github.com/xjq/qoder-bot/releases/download/v0.2.0/x.apk', false],
    ['https://release-assets.githubusercontent.com:8443/x', false],
    ['https://github.com:8443/xjq/qoder-bot/releases/download/v0.2.0/x.apk', false],
    ['https://objects.githubusercontent.com.evil.com/x', false],
    ['not a url', false],
    ['', false],
  ])('isAllowedRedirectUrl(%s) -> %s', (url, expected) => {
    expect(isAllowedRedirectUrl(url)).toBe(expected);
  });

  test.each([
    [null], ['x'], [42], [[]],
    [{ url: APK_ASSET_API, sha256: APK_SHA256 }],
    [{ versionCode: 0, url: APK_ASSET_API, sha256: APK_SHA256 }],
    [{ versionCode: 3.5, url: APK_ASSET_API, sha256: APK_SHA256 }],
    [{ versionCode: 3, url: APK_ASSET_API, sha256: 'abc' }],
    [{ versionCode: 3, url: APK_ASSET_API, sha256: 'zz'.repeat(32) }],
  ])('parseUpdateManifest rejects invalid %p', (raw) => {
    expect(codeOf(() => parseUpdateManifest(raw))).toBe('UPDATE_MANIFEST_INVALID');
  });

  test('parseUpdateManifest rejects non-whitelist url with UPDATE_URL_FORBIDDEN', () => {
    expect(codeOf(() => parseUpdateManifest({ versionCode: 3, url: EVIL_URL, sha256: APK_SHA256 }))).toBe('UPDATE_URL_FORBIDDEN');
  });

  test('parseUpdateManifest accepts a valid legacy manifest and lowercases sha256', () => {
    const manifest = parseUpdateManifest({ versionCode: 3, url: APK_ASSET_API, sha256: APK_SHA256.toUpperCase() });
    expect(manifest).toEqual({ versionCode: 3, url: APK_ASSET_API, sha256: APK_SHA256 });
  });

  test('parseUpdateManifest accepts the new pinned github.com download form', () => {
    const manifest = parseUpdateManifest({ versionCode: 3, url: APK_DOWNLOAD, sha256: APK_SHA256.toUpperCase() });
    expect(manifest).toEqual({ versionCode: 3, url: APK_DOWNLOAD, sha256: APK_SHA256 });
  });
});

describe('AC-1 happy path (new github.com download form)', () => {
  test('traverses phases and hands off the verified APK, keeping it for the installer', async () => {
    const { controller, calls, files } = harness();
    const phases: string[] = [];
    controller.onState(state => phases.push(state.phase));
    expect(controller.getState().phase).toBe('idle');
    await controller.check();
    expect(controller.getState().candidate).toMatchObject({ versionName: '0.2.0', versionCode: 3, sizeBytes: null });
    await controller.confirmDownload();
    expect(controller.getState().phase).toBe('ready');
    await controller.confirmInstall();
    expect(controller.getState().phase).toBe('installing');
    expect(phases).toEqual(['checking', 'available', 'downloading', 'verifying', 'ready', 'installing']);
    expect(calls.installApk).toEqual([DEST]);
    expect(files.has(DEST)).toBe(true);
    expect(calls.deleteFile).toEqual([]);
    expect(calls.guardHops).toEqual([{ url: APK_DOWNLOAD, allowed: true }, { url: APK_REDIRECT, allowed: true }]);
  });

  test('check chain is two github.com hops and consumes zero api.github.com REST quota', async () => {
    const { controller, calls } = harness();
    await controller.check();
    expect(calls.resolveLatestTag).toEqual([LATEST_URL]);
    expect(calls.fetchJson).toEqual([MANIFEST_FETCH]);
    for (const url of [...calls.resolveLatestTag, ...calls.fetchJson]) {
      expect(new URL(url).hostname).toBe('github.com');
    }
  });

  test('manifest hop carries Accept: application/octet-stream and no GitHub REST JSON header', async () => {
    const { controller, calls } = harness();
    await controller.check();
    expect(calls.fetchJsonHeaders).toEqual([{ Accept: 'application/octet-stream' }]);
    expect(JSON.stringify(calls.fetchJsonHeaders)).not.toContain('vnd.github');
  });

  test('versionName strips the v prefix; sizeBytes is always null (no REST assets[].size)', async () => {
    const { controller } = harness({ tagName: 'v0.3.0' });
    const state = await controller.check();
    expect(state.candidate?.versionName).toBe('0.3.0');
    expect(state.candidate?.sizeBytes).toBeNull();
  });

  test('pin and cert carrying colons/uppercase normalize to a match', async () => {
    const colon = PIN.toUpperCase().match(/.{2}/g)!.join(':');
    const { controller } = harness({ pin: colon, certResult: colon });
    await controller.check();
    expect((await controller.confirmDownload()).phase).toBe('ready');
  });
});

describe('AC-2 legacy manifest backward compatibility (latest still an old-form release)', () => {
  test('legacy api asset manifest.url still checks and downloads without regression', async () => {
    const { controller, calls, files } = harness({ manifestUrl: APK_ASSET_API });
    const state = await controller.check();
    expect(state.phase).toBe('available');
    expect(state.candidate).toMatchObject({ versionName: '0.2.0', versionCode: 3, sizeBytes: null });
    // The check itself stays on github.com even when the manifest points at a legacy api asset.
    expect(calls.resolveLatestTag).toEqual([LATEST_URL]);
    expect(calls.fetchJson).toEqual([MANIFEST_FETCH]);
    expect((await controller.confirmDownload()).phase).toBe('ready');
    expect(calls.download[0].url).toBe(APK_ASSET_API);
    expect(calls.guardHops).toEqual([{ url: APK_ASSET_API, allowed: true }, { url: APK_REDIRECT, allowed: true }]);
    expect(files.has(DEST)).toBe(true);
  });

  test('legacy manifest.url is exempt from the latest-tag cross-check (it carries no tag segment)', async () => {
    const { controller } = harness({ tagName: 'v0.9.0', manifestUrl: APK_ASSET_API });
    expect((await controller.check()).phase).toBe('available');
  });
});

describe('AC-3 version comparison offers no downgrade', () => {
  test.each([['same', 2], ['older', 1]])('%s versionCode -> idle/upToDate, no download', async (_label, remote) => {
    const { controller, calls } = harness({ localVersionCode: 2, remoteVersionCode: remote });
    const state = await controller.check();
    expect(state.phase).toBe('idle');
    expect(state.upToDate).toBe(true);
    expect(state.candidate).toBeNull();
    expect(calls.download).toEqual([]);
    await controller.confirmDownload();
    expect(controller.getState().phase).toBe('idle');
    expect(calls.download).toEqual([]);
  });
});

describe('AC-4 manifest validation fails closed without downloading', () => {
  test.each([
    ['missing versionCode', { url: APK_DOWNLOAD, sha256: APK_SHA256 }],
    ['zero versionCode', { versionCode: 0, url: APK_DOWNLOAD, sha256: APK_SHA256 }],
    ['negative versionCode', { versionCode: -1, url: APK_DOWNLOAD, sha256: APK_SHA256 }],
    ['non-integer versionCode', { versionCode: 3.5, url: APK_DOWNLOAD, sha256: APK_SHA256 }],
    ['string versionCode', { versionCode: '3', url: APK_DOWNLOAD, sha256: APK_SHA256 }],
    ['missing sha256', { versionCode: 3, url: APK_DOWNLOAD }],
    ['short sha256', { versionCode: 3, url: APK_DOWNLOAD, sha256: 'abc' }],
    ['non-hex sha256', { versionCode: 3, url: APK_DOWNLOAD, sha256: 'zz'.repeat(32) }],
    ['missing url', { versionCode: 3, sha256: APK_SHA256 }],
    ['non-string url', { versionCode: 3, url: 123, sha256: APK_SHA256 }],
  ])('%s -> UPDATE_MANIFEST_INVALID', async (_label, manifest) => {
    const { controller, calls } = harness({ manifest });
    const state = await controller.check();
    expect(state.phase).toBe('failed');
    expect(state.error?.code).toBe('UPDATE_MANIFEST_INVALID');
    expect(calls.download).toEqual([]);
    expect(calls.deleteFile).toEqual([]);
  });

  test.each([
    ['http scheme', 'http://github.com/xjq/qoder-bot/releases/download/v0.2.0/QoderBot-Android-0.2.0.apk'],
    ['foreign host', EVIL_URL],
    ['userinfo trick', 'https://github.com@evil.example.com/apk'],
    ['userinfo on pinned host', 'https://evil.example.com@github.com/xjq/qoder-bot/releases/download/v0.2.0/QoderBot-Android-0.2.0.apk'],
    ['non-default port', 'https://github.com:8443/xjq/qoder-bot/releases/download/v0.2.0/QoderBot-Android-0.2.0.apk'],
    ['subdomain spoof', 'https://github.com.evil.com/xjq/qoder-bot/releases/download/v0.2.0/QoderBot-Android-0.2.0.apk'],
    ['wrong repo', 'https://github.com/other/repo/releases/download/v0.2.0/QoderBot-Android-0.2.0.apk'],
    ['wrong apk filename', 'https://github.com/xjq/qoder-bot/releases/download/v0.2.0/app.apk'],
    ['filename version != tag version', 'https://github.com/xjq/qoder-bot/releases/download/v0.2.0/QoderBot-Android-0.3.0.apk'],
    ['manifest json as download url', MANIFEST_FETCH],
    ['query on download url', `${APK_DOWNLOAD}?x=1`],
    ['fragment on download url', `${APK_DOWNLOAD}#frag`],
    ['legacy api non-asset path', LEGACY_FEED_URL],
    ['legacy wrong repo', 'https://api.github.com/repos/other/repo/releases/assets/12345'],
    ['legacy non-numeric asset id', 'https://api.github.com/repos/xjq/qoder-bot/releases/assets/abc'],
    ['legacy query', 'https://api.github.com/repos/xjq/qoder-bot/releases/assets/12345?x=1'],
  ])('manifest url %s -> UPDATE_URL_FORBIDDEN', async (_label, url) => {
    const { controller, calls } = harness({ manifest: { versionCode: 3, url, sha256: APK_SHA256 } });
    const state = await controller.check();
    expect(state.phase).toBe('failed');
    expect(state.error?.code).toBe('UPDATE_URL_FORBIDDEN');
    expect(calls.download).toEqual([]);
  });

  test('new-form manifest.url pointing at a different tag than latest is rejected (no cross-release stitching)', async () => {
    const { controller, calls } = harness({ tagName: 'v0.2.0', manifestUrl: downloadUrlFor('v0.3.0') });
    const state = await controller.check();
    expect(state.phase).toBe('failed');
    expect(state.error?.code).toBe('UPDATE_URL_FORBIDDEN');
    expect(calls.download).toEqual([]);
  });
});

describe('AC-5 latest-tag resolution and graceful no-update paths', () => {
  test('releases/latest 404 (no release at all) is a graceful no-update, zero manifest fetch', async () => {
    const { controller, calls } = harness({ latestLocation: null });
    const state = await controller.check();
    expect(state.phase).toBe('idle');
    expect(state.upToDate).toBe(true);
    expect(state.candidate).toBeNull();
    expect(calls.fetchJson).toEqual([]);
    expect(calls.download).toEqual([]);
  });

  test('manifest 404 (desktop-only release without android-update.json) is a graceful no-update', async () => {
    const { controller, calls } = harness({ manifestError: statusError(404) });
    const state = await controller.check();
    expect(state.phase).toBe('idle');
    expect(state.upToDate).toBe(true);
    expect(calls.fetchJson).toEqual([MANIFEST_FETCH]);
    expect(calls.download).toEqual([]);
  });

  test.each([
    ['foreign repo tag', 'https://github.com/other/repo/releases/tag/v0.2.0'],
    ['prerelease tag', 'https://github.com/xjq/qoder-bot/releases/tag/v0.2.0-rc.1'],
    ['tag without v prefix', 'https://github.com/xjq/qoder-bot/releases/tag/0.2.0'],
    ['two-segment version', 'https://github.com/xjq/qoder-bot/releases/tag/v0.2'],
    ['query on tag location', `${tagLocation(TAG)}?x=1`],
    ['fragment on tag location', `${tagLocation(TAG)}#frag`],
    ['http tag location', 'http://github.com/xjq/qoder-bot/releases/tag/v0.2.0'],
    ['non-default port', 'https://github.com:8443/xjq/qoder-bot/releases/tag/v0.2.0'],
    ['userinfo', 'https://user@github.com/xjq/qoder-bot/releases/tag/v0.2.0'],
    ['subdomain spoof', 'https://github.com.evil.com/xjq/qoder-bot/releases/tag/v0.2.0'],
    ['foreign host', 'https://evil.example.com/xjq/qoder-bot/releases/tag/v0.2.0'],
    ['download path instead of tag', APK_DOWNLOAD],
    ['empty location', ''],
    ['not a url', 'not a url'],
  ])('latest Location %s -> UPDATE_URL_FORBIDDEN, zero manifest fetch', async (_label, location) => {
    const { controller, calls } = harness({ latestLocation: location });
    const state = await controller.check();
    expect(state.phase).toBe('failed');
    expect(state.error?.code).toBe('UPDATE_URL_FORBIDDEN');
    expect(calls.fetchJson).toEqual([]);
    expect(calls.download).toEqual([]);
  });

  test('the manifest URL is constructed from the validated tag, never taken from the network payload', async () => {
    const { controller, calls } = harness({ tagName: 'v1.2.3' });
    await controller.check();
    expect(calls.fetchJson).toEqual(['https://github.com/xjq/qoder-bot/releases/download/v1.2.3/android-update.json']);
  });
});

describe('AC-6 rate-limit and network failures keep the sanitized wording', () => {
  test('403 rate limit on the latest hop folds to UPDATE_CHECK_FAILED without leaking detail', async () => {
    const { controller, calls } = harness({ latestError: statusError(403) });
    const state = await controller.check();
    expect(state.phase).toBe('failed');
    expect(state.error?.code).toBe('UPDATE_CHECK_FAILED');
    expect(state.error?.message).toBe('检查更新失败，请稍后重试');
    expect(state.error?.message).not.toContain('403');
    expect(calls.fetchJson).toEqual([]);
  });

  test('403 rate limit on the manifest hop is NOT treated as a graceful no-update', async () => {
    const { controller } = harness({ manifestError: statusError(403) });
    const state = await controller.check();
    expect(state.phase).toBe('failed');
    expect(state.error?.code).toBe('UPDATE_CHECK_FAILED');
    expect(state.upToDate).toBe(false);
  });

  test.each([[500], [429], [401]])('status %i on the manifest hop folds to UPDATE_CHECK_FAILED', async (status) => {
    const { controller } = harness({ manifestError: statusError(status) });
    const state = await controller.check();
    expect(state.phase).toBe('failed');
    expect(state.error?.code).toBe('UPDATE_CHECK_FAILED');
    expect(state.upToDate).toBe(false);
  });

  test('a plain network error (no status) still folds to UPDATE_CHECK_FAILED', async () => {
    const { controller } = harness({ latestError: new Error('network down') });
    const state = await controller.check();
    expect(state.error?.code).toBe('UPDATE_CHECK_FAILED');
    expect(state.error?.message).not.toContain('network down');
  });

  test('a non-404 status property must not be mistaken for a graceful no-update', async () => {
    const { controller } = harness({ manifestError: Object.assign(new Error('boom'), { status: '404' }) });
    expect((await controller.check()).error?.code).toBe('UPDATE_CHECK_FAILED');
  });
});

describe('AC-7 redirect whitelist enforcement during download', () => {
  test('out-of-whitelist hop fails, deletes partial, preserves data, never installs', async () => {
    const { controller, calls, files } = harness({ downloadHops: [APK_DOWNLOAD, EVIL_URL] });
    await controller.check();
    const state = await controller.confirmDownload();
    expect(state.phase).toBe('failed');
    expect(state.error?.code).toBe('UPDATE_URL_FORBIDDEN');
    expect(calls.guardHops).toContainEqual({ url: EVIL_URL, allowed: false });
    expect(calls.deleteFile).toEqual([DEST]);
    expect(files.has(DEST)).toBe(false);
    expect(calls.installApk).toEqual([]);
  });

  test('github.com same-host navigation hop inside the pinned-repo releases path is allowed', async () => {
    const navHop = downloadUrlFor('v0.3.0');
    const { controller, calls } = harness({ downloadHops: [APK_DOWNLOAD, navHop, APK_REDIRECT] });
    await controller.check();
    expect((await controller.confirmDownload()).phase).toBe('ready');
    expect(calls.guardHops).toContainEqual({ url: navHop, allowed: true });
  });

  test('github.com hop outside the pinned-repo releases path is rejected', async () => {
    const { controller, calls } = harness({ downloadHops: [APK_DOWNLOAD, 'https://github.com/other/repo/releases/download/v0.2.0/x.apk'] });
    await controller.check();
    const state = await controller.confirmDownload();
    expect(state.error?.code).toBe('UPDATE_URL_FORBIDDEN');
    expect(calls.guardHops).toEqual([
      { url: APK_DOWNLOAD, allowed: true },
      { url: 'https://github.com/other/repo/releases/download/v0.2.0/x.apk', allowed: false },
    ]);
    expect(calls.deleteFile).toEqual([DEST]);
  });

  test('historical objects.githubusercontent.com redirect hop is still allowed (compat)', async () => {
    const { controller, calls } = harness({ downloadHops: [APK_DOWNLOAD, APK_REDIRECT_OBJECTS] });
    await controller.check();
    const state = await controller.confirmDownload();
    expect(state.phase).toBe('ready');
    expect(calls.guardHops).toContainEqual({ url: APK_REDIRECT_OBJECTS, allowed: true });
  });

  test('out-of-whitelist hop aborts the chain: later hops never followed, error code preserved', async () => {
    const { controller, calls, files } = harness({ downloadHops: [APK_DOWNLOAD, EVIL_URL, APK_REDIRECT] });
    await controller.check();
    const state = await controller.confirmDownload();
    expect(state.phase).toBe('failed');
    expect(state.error?.code).toBe('UPDATE_URL_FORBIDDEN');
    expect(calls.guardHops).toEqual([{ url: APK_DOWNLOAD, allowed: true }, { url: EVIL_URL, allowed: false }]);
    expect(calls.guardHops.some(h => h.url === APK_REDIRECT)).toBe(false);
    expect(calls.deleteFile).toEqual([DEST]);
    expect(files.has(DEST)).toBe(false);
    expect(calls.installApk).toEqual([]);
  });

  test('download first hop carries Accept: application/octet-stream (R1 §4.2)', async () => {
    const { controller, calls } = harness();
    await controller.check();
    await controller.confirmDownload();
    expect(calls.download).toHaveLength(1);
    expect(calls.download[0].headers).toMatchObject({ Accept: 'application/octet-stream' });
  });
});

describe('AC-8 verification failures delete partial and never install', () => {
  test('sha256 mismatch short-circuits before reading the cert', async () => {
    const { controller, calls, files } = harness({ hashResult: 'ef'.repeat(32) });
    await controller.check();
    const state = await controller.confirmDownload();
    expect(state.error?.code).toBe('UPDATE_HASH_MISMATCH');
    expect(calls.apkCertSha256).toEqual([]);
    expect(calls.deleteFile).toEqual([DEST]);
    expect(files.has(DEST)).toBe(false);
    expect(calls.installApk).toEqual([]);
  });

  test('cert fingerprint mismatch (e.g. test-signed package) is rejected', async () => {
    const { controller, calls } = harness({ certResult: '11'.repeat(32) });
    await controller.check();
    const state = await controller.confirmDownload();
    expect(state.error?.code).toBe('UPDATE_CERT_MISMATCH');
    expect(calls.deleteFile).toEqual([DEST]);
    expect(calls.installApk).toEqual([]);
  });

  test('pin unavailable (null) fails closed before reading the cert', async () => {
    const { controller, calls } = harness({ pin: null });
    await controller.check();
    const state = await controller.confirmDownload();
    expect(state.error?.code).toBe('UPDATE_CERT_PIN_UNAVAILABLE');
    expect(calls.apkCertSha256).toEqual([]);
    expect(calls.deleteFile).toEqual([DEST]);
    expect(calls.installApk).toEqual([]);
  });

  test('malformed pin fails closed', async () => {
    const { controller } = harness({ pin: 'not-a-fingerprint' });
    await controller.check();
    expect((await controller.confirmDownload()).error?.code).toBe('UPDATE_CERT_PIN_UNAVAILABLE');
  });

  test('hashFile native error propagates as a sanitized download-stage failure and cleans up', async () => {
    const { controller, calls } = harness({ hashError: new Error('io detail') });
    await controller.check();
    const state = await controller.confirmDownload();
    expect(state.phase).toBe('failed');
    expect(state.error?.code).toBe('UPDATE_DOWNLOAD_FAILED');
    expect(state.error?.message).not.toContain('io detail');
    expect(calls.deleteFile).toEqual([DEST]);
  });
});

describe('AC-9 confirmation gates and failure preservation', () => {
  test('download starts only after confirmDownload from available', async () => {
    const { controller, calls } = harness();
    await controller.check();
    expect(calls.download).toEqual([]);
    await controller.confirmDownload();
    expect(calls.download).toHaveLength(1);
  });

  test('install hands off only after confirmInstall from ready', async () => {
    const { controller, calls } = harness();
    await controller.check();
    await controller.confirmDownload();
    expect(calls.installApk).toEqual([]);
    await controller.confirmInstall();
    expect(calls.installApk).toHaveLength(1);
  });

  test('confirmInstall from available (not ready) is a no-op', async () => {
    const { controller, calls } = harness();
    await controller.check();
    const state = await controller.confirmInstall();
    expect(state.phase).toBe('available');
    expect(calls.installApk).toEqual([]);
    expect(calls.download).toEqual([]);
  });

  test('confirmDownload from idle is a no-op', async () => {
    const { controller, calls } = harness();
    expect((await controller.confirmDownload()).phase).toBe('idle');
    expect(calls.download).toEqual([]);
  });

  test('interrupted download deletes partial, fails, no install, no auto-retry', async () => {
    const { controller, calls, files } = harness({ downloadError: new Error('socket hang up') });
    await controller.check();
    const state = await controller.confirmDownload();
    expect(state.error?.code).toBe('UPDATE_DOWNLOAD_FAILED');
    expect(state.error?.message).not.toContain('socket');
    expect(calls.deleteFile).toEqual([DEST]);
    expect(files.has(DEST)).toBe(false);
    expect(calls.installApk).toEqual([]);
    expect(calls.download).toHaveLength(1);
  });

  test('install handoff failure deletes the APK, fails, no auto-retry', async () => {
    const { controller, calls, files } = harness({ installError: new Error('no installer') });
    await controller.check();
    await controller.confirmDownload();
    const state = await controller.confirmInstall();
    expect(state.error?.code).toBe('UPDATE_INSTALL_FAILED');
    expect(calls.deleteFile).toEqual([DEST]);
    expect(files.has(DEST)).toBe(false);
    expect(calls.installApk).toHaveLength(1);
  });

  test('failed check allows manual re-check but never auto-retries', async () => {
    const { controller, calls } = harness({ latestError: new Error('network down') });
    const first = await controller.check();
    expect(first.error?.code).toBe('UPDATE_CHECK_FAILED');
    expect(calls.resolveLatestTag).toHaveLength(1);
    await controller.check();
    expect(calls.resolveLatestTag).toHaveLength(2);
  });

  test('cleanup only ever targets the controller\'s own dest file', async () => {
    const { controller, calls } = harness({ hashResult: 'ef'.repeat(32) });
    await controller.check();
    await controller.confirmDownload();
    expect(calls.deleteFile.length).toBeGreaterThan(0);
    expect(calls.deleteFile.every(path => path === DEST)).toBe(true);
  });

  test('check during checking is serialized (no duplicate latest hop)', async () => {
    const { controller, calls } = harness();
    await Promise.all([controller.check(), controller.check()]);
    expect(calls.resolveLatestTag).toHaveLength(1);
    expect(calls.fetchJson).toHaveLength(1);
  });
});

describe('state observability', () => {
  test('onState listener can unsubscribe', async () => {
    const { controller } = harness();
    const seen: string[] = [];
    const off = controller.onState(state => seen.push(state.phase));
    await controller.check();
    off();
    await controller.confirmDownload();
    expect(seen).toEqual(['checking', 'available']);
  });

  test('constructor rejects an invalid localVersionCode', () => {
    const { ports, config } = harness();
    expect(() => new AppUpdateController({ ...config, localVersionCode: 0 }, ports)).toThrow();
    expect(() => new AppUpdateController({ ...config, localVersionCode: 1.5 }, ports)).toThrow();
  });
});