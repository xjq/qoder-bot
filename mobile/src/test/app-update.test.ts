import {
  AppUpdateController,
  isPinnedAssetUrl,
  isAllowedRedirectUrl,
  isNewerVersion,
  normalizeFingerprint,
  parseUpdateManifest,
  type AppUpdateConfig,
  type AppUpdatePorts,
  type UpdateRequestOptions,
} from '../business/app-update';

const FEED_URL = 'https://api.github.com/repos/xjq/qoder-bot/releases/latest';
const MANIFEST_ASSET_API = 'https://api.github.com/repos/xjq/qoder-bot/releases/assets/999';
const APK_ASSET_API = 'https://api.github.com/repos/xjq/qoder-bot/releases/assets/12345';
const APK_REDIRECT = 'https://release-assets.githubusercontent.com/github-production-release-asset/12345/app-release.apk?sig=abc';
// R1 §2/§4.3: release-assets is the measured current delivery domain (primary real traffic);
// objects.githubusercontent.com is the historical domain, kept as a compatibility fixture.
const APK_REDIRECT_OBJECTS = 'https://objects.githubusercontent.com/github-production-release-asset/12345/app-release.apk?sig=abc';
const EVIL_URL = 'https://evil.example.com/app-release.apk';
const PIN = 'ab'.repeat(32);
const APK_SHA256 = 'cd'.repeat(32);
const CACHE_DIR = '/data/user/0/com.qoderbot.mobile/cache';
const DEST = `${CACHE_DIR}/android-update-3.apk`;

interface Scenario {
  localVersionCode?: number;
  pin?: string | null;
  remoteVersionCode?: number;
  tagName?: string;
  draft?: boolean;
  prerelease?: boolean;
  includeManifestAsset?: boolean;
  manifestAssetUrl?: string;
  manifest?: unknown;
  manifestUrl?: string;
  apkSha256?: string;
  apkSize?: number | null;
  downloadHops?: string[];
  downloadError?: Error;
  hashResult?: string;
  hashError?: Error;
  certResult?: string;
  certError?: Error;
  installError?: Error;
  feedError?: Error;
  release?: unknown;
}

function harness(scenario: Scenario = {}) {
  const localVersionCode = scenario.localVersionCode ?? 2;
  const pin = scenario.pin === undefined ? PIN : scenario.pin;
  const remoteVersionCode = scenario.remoteVersionCode ?? 3;
  const manifestUrl = scenario.manifestUrl ?? APK_ASSET_API;
  const apkSha256 = scenario.apkSha256 ?? APK_SHA256;
  const manifestAssetUrl = scenario.manifestAssetUrl ?? MANIFEST_ASSET_API;
  const manifestRaw = scenario.manifest === undefined ? { versionCode: remoteVersionCode, url: manifestUrl, sha256: apkSha256 } : scenario.manifest;
  const release = scenario.release === undefined ? {
    tag_name: scenario.tagName ?? 'v0.2.0',
    draft: scenario.draft ?? false,
    prerelease: scenario.prerelease ?? false,
    assets: [
      ...(scenario.includeManifestAsset === false ? [] : [{ name: 'android-update.json', url: manifestAssetUrl, size: 200 }]),
      { name: 'app-release.apk', url: manifestUrl, size: scenario.apkSize === undefined ? 80_000_000 : scenario.apkSize },
    ],
  } : scenario.release;
  const files = new Map<string, string>();
  const calls = {
    fetchJson: [] as string[],
    download: [] as { url: string; dest: string; headers?: Record<string, string> }[],
    guardHops: [] as { url: string; allowed: boolean }[],
    hashFile: [] as string[],
    apkCertSha256: [] as string[],
    installApk: [] as string[],
    deleteFile: [] as string[],
  };
  const ports: AppUpdatePorts = {
    fetchJson: jest.fn(async (url: string) => {
      calls.fetchJson.push(url);
      if (url === FEED_URL) {
        if (scenario.feedError) throw scenario.feedError;
        return release;
      }
      if (url === manifestAssetUrl) return manifestRaw;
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

  test.each([
    [APK_ASSET_API, true],
    [MANIFEST_ASSET_API, true],
    [FEED_URL, false],
    [APK_REDIRECT, false],
    [APK_REDIRECT_OBJECTS, false],
    [EVIL_URL, false],
    ['http://api.github.com/repos/xjq/qoder-bot/releases/assets/12345', false],
    ['https://github.com/xjq/qoder-bot/releases/download/v1/app.apk', false],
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

  test.each([
    [APK_REDIRECT, true],
    [APK_REDIRECT_OBJECTS, true],
    [FEED_URL, true],
    [APK_ASSET_API, true],
    [EVIL_URL, false],
    ['http://release-assets.githubusercontent.com/x', false],
    ['https://github.com/xjq/qoder-bot/releases/download/v1/app.apk', false],
    ['https://release-assets.githubusercontent.com.evil.com/x', false],
    ['https://evil.com/release-assets.githubusercontent.com', false],
    ['https://user@release-assets.githubusercontent.com/x', false],
    ['https://release-assets.githubusercontent.com:8443/x', false],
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

  test('parseUpdateManifest accepts a valid manifest and lowercases sha256', () => {
    const manifest = parseUpdateManifest({ versionCode: 3, url: APK_ASSET_API, sha256: APK_SHA256.toUpperCase() });
    expect(manifest).toEqual({ versionCode: 3, url: APK_ASSET_API, sha256: APK_SHA256 });
  });
});

describe('AC-1 happy path', () => {
  test('traverses phases and hands off the verified APK, keeping it for the installer', async () => {
    const { controller, calls, files } = harness();
    const phases: string[] = [];
    controller.onState(state => phases.push(state.phase));
    expect(controller.getState().phase).toBe('idle');
    await controller.check();
    expect(controller.getState().candidate).toMatchObject({ versionName: '0.2.0', versionCode: 3, sizeBytes: 80_000_000 });
    await controller.confirmDownload();
    expect(controller.getState().phase).toBe('ready');
    await controller.confirmInstall();
    expect(controller.getState().phase).toBe('installing');
    expect(phases).toEqual(['checking', 'available', 'downloading', 'verifying', 'ready', 'installing']);
    expect(calls.installApk).toEqual([DEST]);
    expect(files.has(DEST)).toBe(true);
    expect(calls.deleteFile).toEqual([]);
    expect(calls.guardHops).toEqual([{ url: APK_ASSET_API, allowed: true }, { url: APK_REDIRECT, allowed: true }]);
  });

  test('versionName keeps a tag without v prefix; sizeBytes null when asset size missing', async () => {
    const { controller } = harness({ tagName: '0.3.0', apkSize: null });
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

describe('AC-2 version comparison offers no downgrade', () => {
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

describe('AC-3 manifest validation fails closed without downloading', () => {
  test.each([
    ['missing versionCode', { url: APK_ASSET_API, sha256: APK_SHA256 }],
    ['zero versionCode', { versionCode: 0, url: APK_ASSET_API, sha256: APK_SHA256 }],
    ['negative versionCode', { versionCode: -1, url: APK_ASSET_API, sha256: APK_SHA256 }],
    ['non-integer versionCode', { versionCode: 3.5, url: APK_ASSET_API, sha256: APK_SHA256 }],
    ['string versionCode', { versionCode: '3', url: APK_ASSET_API, sha256: APK_SHA256 }],
    ['missing sha256', { versionCode: 3, url: APK_ASSET_API }],
    ['short sha256', { versionCode: 3, url: APK_ASSET_API, sha256: 'abc' }],
    ['non-hex sha256', { versionCode: 3, url: APK_ASSET_API, sha256: 'zz'.repeat(32) }],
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
    ['http scheme', 'http://api.github.com/repos/xjq/qoder-bot/releases/assets/12345'],
    ['foreign host', EVIL_URL],
    ['userinfo trick', 'https://api.github.com@evil.example.com/apk'],
    ['userinfo on whitelisted host', 'https://evil.example.com@api.github.com/repos/xjq/qoder-bot/releases/assets/12345'],
    ['non-default port', 'https://api.github.com:8443/apk'],
    ['api.github.com non-asset path', FEED_URL],
    ['github.com browser_download_url', 'https://github.com/xjq/qoder-bot/releases/download/v1/app.apk'],
    ['wrong repo', 'https://api.github.com/repos/other/repo/releases/assets/12345'],
    ['non-numeric asset id', 'https://api.github.com/repos/xjq/qoder-bot/releases/assets/abc'],
    ['query on asset url', 'https://api.github.com/repos/xjq/qoder-bot/releases/assets/12345?x=1'],
  ])('manifest url %s -> UPDATE_URL_FORBIDDEN', async (_label, url) => {
    const { controller, calls } = harness({ manifest: { versionCode: 3, url, sha256: APK_SHA256 } });
    const state = await controller.check();
    expect(state.phase).toBe('failed');
    expect(state.error?.code).toBe('UPDATE_URL_FORBIDDEN');
    expect(calls.download).toEqual([]);
  });

  test('manifest asset url on api.github.com but not the pinned asset path is rejected before fetching', async () => {
    const { controller, calls } = harness({ manifestAssetUrl: FEED_URL });
    const state = await controller.check();
    expect(state.error?.code).toBe('UPDATE_URL_FORBIDDEN');
    expect(calls.fetchJson).toEqual([FEED_URL]);
  });

  test('manifest asset url outside whitelist is rejected before fetching it', async () => {
    const { controller, calls } = harness({ manifestAssetUrl: EVIL_URL });
    const state = await controller.check();
    expect(state.error?.code).toBe('UPDATE_URL_FORBIDDEN');
    expect(calls.fetchJson).toEqual([FEED_URL]);
  });
});

describe('AC-4 redirect whitelist enforcement during download', () => {
  test('out-of-whitelist hop fails, deletes partial, preserves data, never installs', async () => {
    const { controller, calls, files } = harness({ downloadHops: [APK_ASSET_API, EVIL_URL] });
    await controller.check();
    const state = await controller.confirmDownload();
    expect(state.phase).toBe('failed');
    expect(state.error?.code).toBe('UPDATE_URL_FORBIDDEN');
    expect(calls.guardHops).toContainEqual({ url: EVIL_URL, allowed: false });
    expect(calls.deleteFile).toEqual([DEST]);
    expect(files.has(DEST)).toBe(false);
    expect(calls.installApk).toEqual([]);
  });

  test('historical objects.githubusercontent.com redirect hop is still allowed (compat)', async () => {
    const { controller, calls } = harness({ downloadHops: [APK_ASSET_API, APK_REDIRECT_OBJECTS] });
    await controller.check();
    const state = await controller.confirmDownload();
    expect(state.phase).toBe('ready');
    expect(calls.guardHops).toContainEqual({ url: APK_REDIRECT_OBJECTS, allowed: true });
  });

  test('out-of-whitelist hop aborts the chain: later hops never followed, error code preserved', async () => {
    const { controller, calls, files } = harness({ downloadHops: [APK_ASSET_API, EVIL_URL, APK_REDIRECT] });
    await controller.check();
    const state = await controller.confirmDownload();
    expect(state.phase).toBe('failed');
    expect(state.error?.code).toBe('UPDATE_URL_FORBIDDEN');
    expect(calls.guardHops).toEqual([{ url: APK_ASSET_API, allowed: true }, { url: EVIL_URL, allowed: false }]);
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

describe('AC-5 verification failures delete partial and never install', () => {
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

describe('AC-6 confirmation gates and failure preservation', () => {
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
    const { controller, calls } = harness({ feedError: new Error('network down') });
    const first = await controller.check();
    expect(first.error?.code).toBe('UPDATE_CHECK_FAILED');
    expect(calls.fetchJson).toHaveLength(1);
    await controller.check();
    expect(calls.fetchJson).toHaveLength(2);
  });

  test('cleanup only ever targets the controller\'s own dest file', async () => {
    const { controller, calls } = harness({ hashResult: 'ef'.repeat(32) });
    await controller.check();
    await controller.confirmDownload();
    expect(calls.deleteFile.length).toBeGreaterThan(0);
    expect(calls.deleteFile.every(path => path === DEST)).toBe(true);
  });

  test('check during checking is serialized (no duplicate feed fetch)', async () => {
    const { controller, calls } = harness();
    await Promise.all([controller.check(), controller.check()]);
    expect(calls.fetchJson.filter(url => url === FEED_URL)).toHaveLength(1);
  });
});

describe('release payload defenses', () => {
  test.each([['draft', { draft: true }], ['prerelease', { prerelease: true }]])('%s release offers no update', async (_label, extra) => {
    const { controller, calls } = harness(extra);
    const state = await controller.check();
    expect(state.phase).toBe('idle');
    expect(state.upToDate).toBe(true);
    expect(calls.download).toEqual([]);
  });

  test('release without an android-update.json asset is a graceful no-update', async () => {
    const { controller } = harness({ includeManifestAsset: false });
    const state = await controller.check();
    expect(state.phase).toBe('idle');
    expect(state.upToDate).toBe(true);
  });

  test.each([
    ['null release', null],
    ['missing tag_name', { assets: [] }],
    ['blank tag_name', { tag_name: '   ', assets: [] }],
    ['non-array assets', { tag_name: 'v1', assets: 'x' }],
  ])('%s -> UPDATE_CHECK_FAILED', async (_label, release) => {
    const { controller } = harness({ release });
    const state = await controller.check();
    expect(state.phase).toBe('failed');
    expect(state.error?.code).toBe('UPDATE_CHECK_FAILED');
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