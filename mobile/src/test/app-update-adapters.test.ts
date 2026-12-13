// D407 (Issue #27) adapter matrix: mocks native/expo modules, no network, no install.
// The controller (app-update.ts) is imported unmocked so guard semantics and the
// pin=null fail-closed integration run against the real logic.
// Issue #56: the check chain moved to github.com Releases downloads (resolveLatestTag hop),
// so the integration fixtures below script the two-hop github.com chain plus the legacy
// api asset download form that older releases still carry.
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
jest.mock('expo-application', () => ({ nativeApplicationVersion: '0.1.0', nativeBuildVersion: '2' }));
jest.mock('expo-intent-launcher', () => ({ startActivityAsync: jest.fn(async () => ({ resultCode: 0 })) }));
jest.mock('../../modules/qoderbot-apk-cert', () => ({ __esModule: true, default: { apkCertSha256: jest.fn(async () => 'ab'.repeat(32)) } }));
jest.mock('expo-file-system', () => {
  const state = {
    fixtures: new Map<string, {
      exists?: boolean; digest?: string; digestError?: Error; deleteError?: Error;
      contentUri?: string; writeError?: Error;
    }>(),
    constructed: [] as string[],
    digests: [] as { path: string; algorithm: string }[],
    deletes: [] as string[],
    writes: [] as { path: string; chunks: Uint8Array[] }[],
  };
  class MockFile {
    path: string;
    constructor(path: string) { this.path = path; state.constructed.push(path); }
    get exists() { return state.fixtures.get(this.path)?.exists ?? true; }
    get contentUri() {
      return state.fixtures.get(this.path)?.contentUri ?? `content://expo-file-system.provider/${encodeURIComponent(this.path)}`;
    }
    delete() {
      state.deletes.push(this.path);
      const error = state.fixtures.get(this.path)?.deleteError;
      if (error) throw error;
      state.fixtures.delete(this.path);
    }
    async digest(algorithm: string) {
      state.digests.push({ path: this.path, algorithm });
      const fixture = state.fixtures.get(this.path);
      if (fixture?.digestError) throw fixture.digestError;
      return fixture?.digest ?? 'cd'.repeat(32);
    }
    writableStream() {
      const record = { path: this.path, chunks: [] as Uint8Array[] };
      state.writes.push(record);
      const writeError = state.fixtures.get(this.path)?.writeError;
      return new WritableStream<Uint8Array>({
        write(chunk) {
          if (writeError) throw writeError;
          record.chunks.push(chunk);
        },
      });
    }
  }
  return {
    File: MockFile,
    Paths: { cache: { uri: 'file:///data/user/0/com.qoderbot.mobile/cache' } },
    __state: state,
  };
});

import { fetch as expoFetch } from 'expo/fetch';
import * as Application from 'expo-application';
import * as IntentLauncher from 'expo-intent-launcher';
import {
  createAppUpdatePorts,
  createAppUpdateConfig,
  createAppUpdateController,
  RELEASE_CERT_SHA256_PIN,
} from '../business/app-update-adapters';
import { AppUpdateController, isAllowedRedirectUrl } from '../business/app-update';
import certModule from '../../modules/qoderbot-apk-cert';

const fetchMock = expoFetch as jest.Mock;
const fsMock = jest.requireMock('expo-file-system') as {
  __state: {
    fixtures: Map<string, { exists?: boolean; digest?: string; digestError?: Error; deleteError?: Error; contentUri?: string; writeError?: Error }>;
    constructed: string[];
    digests: { path: string; algorithm: string }[];
    deletes: string[];
    writes: { path: string; chunks: Uint8Array[] }[];
  };
};
const fsState = fsMock.__state;
const certMock = certModule.apkCertSha256 as jest.Mock;
const intentMock = IntentLauncher.startActivityAsync as jest.Mock;

const LATEST = 'https://github.com/xjq/qoder-bot/releases/latest';
const TAG_LOCATION = 'https://github.com/xjq/qoder-bot/releases/tag/v0.2.0';
const MANIFEST_DL = 'https://github.com/xjq/qoder-bot/releases/download/v0.2.0/android-update.json';
const APK_DL = 'https://github.com/xjq/qoder-bot/releases/download/v0.2.0/QoderBot-Android-0.2.0.apk';
const MANIFEST_CDN = 'https://release-assets.githubusercontent.com/github-production-release-asset/999/android-update.json?sig=abc';
// Legacy form (v0.1.3 and earlier): the manifest url is still a pinned api asset URL.
const FEED = 'https://api.github.com/repos/xjq/qoder-bot/releases/latest';
const ASSET = 'https://api.github.com/repos/xjq/qoder-bot/releases/assets/12345';
const MANIFEST_ASSET = 'https://api.github.com/repos/xjq/qoder-bot/releases/assets/999';
const CDN = 'https://release-assets.githubusercontent.com/github-production-release-asset/12345/app-release.apk?sig=abc';
const OBJECTS = 'https://objects.githubusercontent.com/github-production-release-asset/12345/app-release.apk?sig=abc';
const EVIL = 'https://evil.example.com/app-release.apk';
const CACHE_DIR = 'file:///data/user/0/com.qoderbot.mobile/cache';
const DEST = `${CACHE_DIR}/android-update-3.apk`;
const APK_SHA = 'cd'.repeat(32);
const PIN = 'ab'.repeat(32);

const encoder = new TextEncoder();

function streamOf(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

interface MockResponse {
  status: number;
  headers: { get(name: string): string | null };
  body: ReadableStream<Uint8Array> | null;
}

function jsonResponse(value: unknown, status = 200): MockResponse {
  return { status, headers: { get: () => null }, body: streamOf([encoder.encode(JSON.stringify(value))]) };
}

function binaryResponse(chunks: Uint8Array[], status = 200): MockResponse {
  return { status, headers: { get: () => null }, body: streamOf(chunks) };
}

function redirectResponse(location: string | null, status = 302): MockResponse {
  return {
    status,
    headers: { get: (name: string) => (name.toLowerCase() === 'location' ? location : null) },
    body: null,
  };
}

function scriptResponses(script: Record<string, MockResponse | (() => MockResponse)>): void {
  fetchMock.mockImplementation(async (url: string) => {
    const entry = script[url];
    if (entry === undefined) throw new Error(`unexpected fetch ${url}`);
    return typeof entry === 'function' ? entry() : entry;
  });
}

function requestedUrls(): string[] {
  return fetchMock.mock.calls.map(call => call[0] as string);
}

beforeEach(() => {
  fsState.fixtures.clear();
  fsState.constructed.length = 0;
  fsState.digests.length = 0;
  fsState.deletes.length = 0;
  fsState.writes.length = 0;
  (Application as { nativeBuildVersion: string | null }).nativeBuildVersion = '2';
});

describe('resolveLatestTag：单跳 manual 重定向，只读 Location 不跟随', () => {
  test('302 返回绝对 Location，且只发一次请求（不跟随重定向）', async () => {
    scriptResponses({ [LATEST]: redirectResponse(TAG_LOCATION), [TAG_LOCATION]: jsonResponse({ never: true }) });
    const ports = createAppUpdatePorts();
    await expect(ports.resolveLatestTag(LATEST)).resolves.toBe(TAG_LOCATION);
    expect(requestedUrls()).toEqual([LATEST]);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: 'manual' });
  });

  test('相对 Location 以 releases/latest 为基解析为绝对 URL', async () => {
    scriptResponses({ [LATEST]: redirectResponse('/xjq/qoder-bot/releases/tag/v0.2.0') });
    const ports = createAppUpdatePorts();
    await expect(ports.resolveLatestTag(LATEST)).resolves.toBe(TAG_LOCATION);
    expect(requestedUrls()).toEqual([LATEST]);
  });

  test('301/307/308 同样只读 Location 不跟随', async () => {
    for (const status of [301, 307, 308]) {
      fetchMock.mockClear();
      scriptResponses({ [LATEST]: redirectResponse(TAG_LOCATION, status) });
      const ports = createAppUpdatePorts();
      await expect(ports.resolveLatestTag(LATEST)).resolves.toBe(TAG_LOCATION);
      expect(requestedUrls()).toEqual([LATEST]);
    }
  });

  test('404（仓库无任何 Release）返回 null，不抛错', async () => {
    scriptResponses({ [LATEST]: jsonResponse({ message: 'Not Found' }, 404) });
    const ports = createAppUpdatePorts();
    await expect(ports.resolveLatestTag(LATEST)).resolves.toBeNull();
  });

  test('200（无 tag 重定向）返回 null，保守判无更新', async () => {
    scriptResponses({ [LATEST]: jsonResponse({ html: true }, 200) });
    const ports = createAppUpdatePorts();
    await expect(ports.resolveLatestTag(LATEST)).resolves.toBeNull();
  });

  test.each([[403], [429], [500]])('%i 抛错并携带 status 供控制器区分（403 限流不折叠为无更新）', async (status) => {
    scriptResponses({ [LATEST]: jsonResponse({ message: 'API rate limit exceeded' }, status) });
    const ports = createAppUpdatePorts();
    await expect(ports.resolveLatestTag(LATEST)).rejects.toMatchObject({ status });
  });

  test('缺失 Location 与畸形 Location 均抛错且不追加请求', async () => {
    scriptResponses({ [LATEST]: redirectResponse(null) });
    const ports = createAppUpdatePorts();
    await expect(ports.resolveLatestTag(LATEST)).rejects.toThrow(/Location/);
    expect(requestedUrls()).toEqual([LATEST]);
    fetchMock.mockClear();
    scriptResponses({ [LATEST]: redirectResponse('https://[invalid') });
    await expect(ports.resolveLatestTag(LATEST)).rejects.toThrow(/Location/);
    expect(requestedUrls()).toEqual([LATEST]);
  });

  test.each([
    ['越界主机', 'https://evil.example.com/xjq/qoder-bot/releases/latest'],
    ['跨仓库', 'https://github.com/other/repo/releases/latest'],
    ['子域伪装', 'https://github.com.evil.com/xjq/qoder-bot/releases/latest'],
    ['http 降级', 'http://github.com/xjq/qoder-bot/releases/latest'],
    ['显式端口', 'https://github.com:8443/xjq/qoder-bot/releases/latest'],
    ['userinfo', 'https://user@github.com/xjq/qoder-bot/releases/latest'],
    ['query', `${LATEST}?x=1`],
    ['fragment', `${LATEST}#frag`],
    ['tag 路径而非 latest', TAG_LOCATION],
    ['旧 api feed', FEED],
  ])('首跳 %s 未过 pinned 校验 → UPDATE_URL_FORBIDDEN 且零请求', async (_label, url) => {
    const ports = createAppUpdatePorts();
    await expect(ports.resolveLatestTag(url)).rejects.toMatchObject({ code: 'UPDATE_URL_FORBIDDEN' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('fetchJson：manual 重定向循环与逐跳守卫', () => {
  test('200 直接解析 JSON，redirect manual 与 Accept 透传', async () => {
    scriptResponses({ [MANIFEST_DL]: jsonResponse({ versionCode: 3 }) });
    const ports = createAppUpdatePorts();
    const result = await ports.fetchJson(MANIFEST_DL, { headers: { Accept: 'application/octet-stream' } });
    expect(result).toEqual({ versionCode: 3 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: 'manual', headers: { Accept: 'application/octet-stream' } });
  });

  test('release-assets 与 objects 白名单跳均放行且 Accept 每跳保留', async () => {
    scriptResponses({
      [FEED]: redirectResponse(CDN),
      [CDN]: redirectResponse(OBJECTS),
      [OBJECTS]: jsonResponse({ ok: true }),
    });
    const ports = createAppUpdatePorts();
    await expect(ports.fetchJson(FEED, { headers: { Accept: 'application/octet-stream' } })).resolves.toEqual({ ok: true });
    expect(requestedUrls()).toEqual([FEED, CDN, OBJECTS]);
    for (const call of fetchMock.mock.calls) {
      expect(call[1]).toMatchObject({ redirect: 'manual', headers: { Accept: 'application/octet-stream' } });
    }
  });

  test.each([
    ['越界主机', EVIL],
    ['http 降级', 'http://api.github.com/repos/xjq/qoder-bot/releases/latest'],
    ['userinfo', 'https://user:pass@api.github.com/x'],
    ['显式端口', 'https://api.github.com:8443/x'],
  ])('%s 重定向抛 UPDATE_URL_FORBIDDEN 且后续跳零请求', async (_label, location) => {
    scriptResponses({ [FEED]: redirectResponse(location) });
    const ports = createAppUpdatePorts();
    await expect(ports.fetchJson(FEED)).rejects.toMatchObject({ code: 'UPDATE_URL_FORBIDDEN' });
    expect(requestedUrls()).toEqual([FEED]);
  });

  test('畸形 Location 与缺失 Location 均抛错且不追加请求', async () => {
    scriptResponses({ [FEED]: redirectResponse('https://[invalid') });
    const ports = createAppUpdatePorts();
    await expect(ports.fetchJson(FEED)).rejects.toThrow(/Location/);
    expect(requestedUrls()).toEqual([FEED]);
    fetchMock.mockClear();
    scriptResponses({ [FEED]: redirectResponse(null) });
    await expect(ports.fetchJson(FEED)).rejects.toThrow(/Location/);
    expect(requestedUrls()).toEqual([FEED]);
  });

  test('相对 Location 以当前跳为基解析', async () => {
    scriptResponses({
      [FEED]: redirectResponse('/repos/xjq/qoder-bot/releases/assets/999'),
      [MANIFEST_ASSET]: jsonResponse({ versionCode: 3 }),
    });
    const ports = createAppUpdatePorts();
    await expect(ports.fetchJson(FEED)).resolves.toEqual({ versionCode: 3 });
    expect(requestedUrls()).toEqual([FEED, MANIFEST_ASSET]);
  });

  test('最大 5 跳：第 5 次请求后仍是重定向则抛错，第 6 次请求不发生', async () => {
    const hop = (n: number) => `https://api.github.com/hop/${n}`;
    const script: Record<string, MockResponse> = {};
    for (let n = 1; n <= 6; n += 1) script[hop(n)] = redirectResponse(hop(n + 1));
    scriptResponses(script);
    const ports = createAppUpdatePorts();
    await expect(ports.fetchJson(hop(1))).rejects.toThrow(/hop limit/);
    expect(requestedUrls()).toEqual([hop(1), hop(2), hop(3), hop(4), hop(5)]);
  });

  test('4 次重定向后第 5 跳 200 成功（限额内）', async () => {
    const hop = (n: number) => `https://api.github.com/hop/${n}`;
    const script: Record<string, MockResponse> = {};
    for (let n = 1; n <= 4; n += 1) script[hop(n)] = redirectResponse(hop(n + 1));
    script[hop(5)] = jsonResponse({ done: true });
    scriptResponses(script);
    const ports = createAppUpdatePorts();
    await expect(ports.fetchJson(hop(1))).resolves.toEqual({ done: true });
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  test('非 200 终态抛错并携带 status（控制器据此把 404 映射为优雅无更新）', async () => {
    scriptResponses({ [FEED]: jsonResponse({ message: 'not found' }, 404) });
    const ports = createAppUpdatePorts();
    await expect(ports.fetchJson(FEED)).rejects.toMatchObject({ status: 404 });
    fetchMock.mockClear();
    scriptResponses({ [FEED]: jsonResponse({ message: 'API rate limit exceeded' }, 403) });
    await expect(ports.fetchJson(FEED)).rejects.toMatchObject({ status: 403 });
  });

  test('github.com 清单首跳经 302 → CDN → 200，逐跳守卫放行 pinned-repo 路径', async () => {
    scriptResponses({
      [MANIFEST_DL]: redirectResponse(MANIFEST_CDN),
      [MANIFEST_CDN]: jsonResponse({ versionCode: 3, url: APK_DL, sha256: APK_SHA }),
    });
    const ports = createAppUpdatePorts();
    await expect(ports.fetchJson(MANIFEST_DL, { headers: { Accept: 'application/octet-stream' } }))
      .resolves.toEqual({ versionCode: 3, url: APK_DL, sha256: APK_SHA });
    expect(requestedUrls()).toEqual([MANIFEST_DL, MANIFEST_CDN]);
  });

  test.each([
    ['github.com 跨仓库路径', 'https://github.com/other/repo/releases/download/v0.2.0/android-update.json'],
    ['github.com 非 releases 路径', 'https://github.com/xjq/qoder-bot'],
    ['github.com releases/latest 导航路径', LATEST],
  ])('%s 重定向被拒且后续跳零请求', async (_label, location) => {
    scriptResponses({ [MANIFEST_DL]: redirectResponse(location) });
    const ports = createAppUpdatePorts();
    await expect(ports.fetchJson(MANIFEST_DL)).rejects.toMatchObject({ code: 'UPDATE_URL_FORBIDDEN' });
    expect(requestedUrls()).toEqual([MANIFEST_DL]);
  });

  test('清单首跳即越界时零请求', async () => {
    const ports = createAppUpdatePorts();
    await expect(ports.fetchJson(EVIL)).rejects.toMatchObject({ code: 'UPDATE_URL_FORBIDDEN' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('body 超过 10MB 上限抛错', async () => {
    const chunk = new Uint8Array(1024 * 1024);
    scriptResponses({ [FEED]: binaryResponse(Array.from({ length: 11 }, () => chunk)) });
    const ports = createAppUpdatePorts();
    await expect(ports.fetchJson(FEED)).rejects.toThrow(/size limit/);
  });
});

describe('download：逐跳守卫先于请求与流式写盘', () => {
  test('首跳 Accept 不丢弃，302 守卫放行后 200 流式写入目标文件', async () => {
    const bytes = [encoder.encode('apk-part-1'), encoder.encode('apk-part-2')];
    scriptResponses({ [ASSET]: redirectResponse(CDN), [CDN]: binaryResponse(bytes) });
    const guard = jest.fn(isAllowedRedirectUrl);
    const ports = createAppUpdatePorts();
    await ports.download(ASSET, DEST, guard, { headers: { Accept: 'application/octet-stream' } });
    expect(requestedUrls()).toEqual([ASSET, CDN]);
    expect(guard.mock.calls.map(call => call[0])).toEqual([ASSET, CDN]);
    for (const call of fetchMock.mock.calls) {
      expect(call[1]).toMatchObject({ redirect: 'manual', headers: { Accept: 'application/octet-stream' } });
    }
    expect(fsState.constructed).toContain(DEST);
    expect(fsState.writes).toHaveLength(1);
    expect(fsState.writes[0].path).toBe(DEST);
    const written = fsState.writes[0].chunks.flatMap(chunk => Array.from(chunk));
    expect(written).toEqual(Array.from(encoder.encode('apk-part-1apk-part-2')));
  });

  test('越界重定向抛 UPDATE_URL_FORBIDDEN 且后续跳零请求、零写盘', async () => {
    scriptResponses({ [ASSET]: redirectResponse(EVIL), [EVIL]: binaryResponse([encoder.encode('never')]) });
    const guard = jest.fn(isAllowedRedirectUrl);
    const ports = createAppUpdatePorts();
    await expect(ports.download(ASSET, DEST, guard)).rejects.toMatchObject({ code: 'UPDATE_URL_FORBIDDEN' });
    expect(requestedUrls()).toEqual([ASSET]);
    expect(guard).toHaveBeenCalledTimes(2);
    expect(guard).toHaveReturnedWith(false);
    expect(fsState.writes).toHaveLength(0);
  });

  test('相对 Location 先解析为绝对 URL 再交给守卫', async () => {
    scriptResponses({
      [ASSET]: redirectResponse('/github-production-release-asset/12345/app-release.apk'),
      ['https://api.github.com/github-production-release-asset/12345/app-release.apk']: redirectResponse(CDN),
      [CDN]: binaryResponse([encoder.encode('x')]),
    });
    const guard = jest.fn(isAllowedRedirectUrl);
    const ports = createAppUpdatePorts();
    await ports.download(ASSET, DEST, guard);
    expect(guard.mock.calls.map(call => call[0])).toEqual([
      ASSET,
      'https://api.github.com/github-production-release-asset/12345/app-release.apk',
      CDN,
    ]);
  });

  test('首跳即越界时零请求', async () => {
    const ports = createAppUpdatePorts();
    await expect(ports.download(EVIL, DEST, isAllowedRedirectUrl)).rejects.toMatchObject({ code: 'UPDATE_URL_FORBIDDEN' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('非 200 终态抛错并携带 status', async () => {
    scriptResponses({ [ASSET]: binaryResponse([], 403) });
    const ports = createAppUpdatePorts();
    await expect(ports.download(ASSET, DEST, isAllowedRedirectUrl)).rejects.toMatchObject({ status: 403 });
    expect(fsState.writes).toHaveLength(0);
  });

  test('新形态 github.com APK 直链经 302 → CDN → 200 流式写盘', async () => {
    const bytes = [encoder.encode('apk-part-1'), encoder.encode('apk-part-2')];
    scriptResponses({ [APK_DL]: redirectResponse(CDN), [CDN]: binaryResponse(bytes) });
    const guard = jest.fn(isAllowedRedirectUrl);
    const ports = createAppUpdatePorts();
    await ports.download(APK_DL, DEST, guard, { headers: { Accept: 'application/octet-stream' } });
    expect(requestedUrls()).toEqual([APK_DL, CDN]);
    expect(guard.mock.calls.map(call => call[0])).toEqual([APK_DL, CDN]);
    expect(fsState.writes).toHaveLength(1);
    const written = fsState.writes[0].chunks.flatMap(chunk => Array.from(chunk));
    expect(written).toEqual(Array.from(encoder.encode('apk-part-1apk-part-2')));
  });

  test('写盘失败向上传播（半成品清理由控制器承担）', async () => {
    fsState.fixtures.set(DEST, { writeError: new Error('disk full') });
    scriptResponses({ [ASSET]: binaryResponse([encoder.encode('bytes')]) });
    const ports = createAppUpdatePorts();
    await expect(ports.download(ASSET, DEST, isAllowedRedirectUrl)).rejects.toThrow('disk full');
  });

  test('最大 5 跳后仍重定向则抛错', async () => {
    const hop = (n: number) => `https://api.github.com/hop/${n}`;
    const script: Record<string, MockResponse> = {};
    for (let n = 1; n <= 6; n += 1) script[hop(n)] = redirectResponse(hop(n + 1));
    scriptResponses(script);
    const ports = createAppUpdatePorts();
    await expect(ports.download(hop(1), DEST, isAllowedRedirectUrl)).rejects.toThrow(/hop limit/);
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });
});

describe('hashFile / apkCertSha256 / installApk / deleteFile', () => {
  test('hashFile 使用原生 SHA-256 流式 digest', async () => {
    fsState.fixtures.set(DEST, { digest: 'ef'.repeat(32) });
    const ports = createAppUpdatePorts();
    await expect(ports.hashFile(DEST)).resolves.toBe('ef'.repeat(32));
    expect(fsState.digests).toEqual([{ path: DEST, algorithm: 'SHA-256' }]);
  });

  test('apkCertSha256 委托本地原生模块并透传失败', async () => {
    const ports = createAppUpdatePorts();
    await expect(ports.apkCertSha256(DEST)).resolves.toBe(PIN);
    expect(certMock).toHaveBeenCalledWith(DEST);
    certMock.mockRejectedValueOnce(new Error('multiple signers'));
    await expect(ports.apkCertSha256(DEST)).rejects.toThrow('multiple signers');
  });

  test('installApk 以 contentUri + VIEW + MIME + GRANT_READ|NEW_TASK 交接系统安装器', async () => {
    fsState.fixtures.set(DEST, { contentUri: 'content://expo-file-system.provider/cache/apk' });
    const ports = createAppUpdatePorts();
    await ports.installApk(DEST);
    expect(intentMock).toHaveBeenCalledWith('android.intent.action.VIEW', {
      data: 'content://expo-file-system.provider/cache/apk',
      type: 'application/vnd.android.package-archive',
      flags: 0x10000001,
    });
  });

  test('installApk 交接异常向上传播', async () => {
    intentMock.mockRejectedValueOnce(new Error('no installer'));
    const ports = createAppUpdatePorts();
    await expect(ports.installApk(DEST)).rejects.toThrow('no installer');
  });

  test('deleteFile 存在则删除', async () => {
    fsState.fixtures.set(DEST, { exists: true });
    const ports = createAppUpdatePorts();
    await ports.deleteFile(DEST);
    expect(fsState.deletes).toEqual([DEST]);
  });

  test('deleteFile 缺失不抛且不触发删除', async () => {
    fsState.fixtures.set(DEST, { exists: false });
    const ports = createAppUpdatePorts();
    await expect(ports.deleteFile(DEST)).resolves.toBeUndefined();
    expect(fsState.deletes).toEqual([]);
  });

  test('deleteFile 删除异常被吞掉', async () => {
    fsState.fixtures.set(DEST, { deleteError: new Error('EACCES') });
    const ports = createAppUpdatePorts();
    await expect(ports.deleteFile(DEST)).resolves.toBeUndefined();
  });
});

describe('装配与控制器集成', () => {
  test('config 取自 nativeBuildVersion / Paths.cache，pin 为 D406 公开指纹常量', () => {
    expect(RELEASE_CERT_SHA256_PIN).toBe('37c177ca522a5629944636723d12795e017691699fa321602f1ae78f52db01d2');
    expect(createAppUpdateConfig()).toEqual({
      localVersionCode: 2,
      releaseCertSha256Pin: RELEASE_CERT_SHA256_PIN,
      cacheDirectory: CACHE_DIR,
    });
    expect(createAppUpdateController().getState().phase).toBe('idle');
  });

  test('nativeBuildVersion 缺失时由构造器正整数校验拒绝', () => {
    (Application as { nativeBuildVersion: string | null }).nativeBuildVersion = null;
    expect(() => createAppUpdateController()).toThrow(/positive safe integer/);
  });

  // Issue #56 two-hop github.com check chain + APK download; manifestUrl selects the
  // new pinned download form (default) or the legacy api asset form still live on v0.1.3.
  function integrationScript(manifestUrl: string = APK_DL): void {
    scriptResponses({
      [LATEST]: redirectResponse(TAG_LOCATION),
      [MANIFEST_DL]: redirectResponse(MANIFEST_CDN),
      [MANIFEST_CDN]: jsonResponse({ versionCode: 3, url: manifestUrl, sha256: APK_SHA }),
      [APK_DL]: redirectResponse(CDN),
      [ASSET]: redirectResponse(CDN),
      [CDN]: binaryResponse([encoder.encode('apk-bytes')]),
    });
    fsState.fixtures.set(DEST, { digest: APK_SHA });
  }

  test('pin=null 集成：sha256 通过后 fail-closed，不进入安装且清理半成品', async () => {
    integrationScript();
    const controller = new AppUpdateController(
      { localVersionCode: 2, releaseCertSha256Pin: null, cacheDirectory: CACHE_DIR },
      createAppUpdatePorts(),
    );
    await controller.check();
    expect(controller.getState().phase).toBe('available');
    const state = await controller.confirmDownload();
    expect(state.phase).toBe('failed');
    expect(state.error?.code).toBe('UPDATE_CERT_PIN_UNAVAILABLE');
    expect(certMock).not.toHaveBeenCalled();
    expect(intentMock).not.toHaveBeenCalled();
    expect(fsState.deletes).toEqual([DEST]);
  });

  test('真实 pin 集成：下载→校验→ready→安装交接 installing 终态', async () => {
    integrationScript();
    certMock.mockResolvedValue(RELEASE_CERT_SHA256_PIN);
    const controller = new AppUpdateController(
      { localVersionCode: 2, releaseCertSha256Pin: RELEASE_CERT_SHA256_PIN, cacheDirectory: CACHE_DIR },
      createAppUpdatePorts(),
    );
    await controller.check();
    const downloaded = await controller.confirmDownload();
    expect(downloaded.phase).toBe('ready');
    const installed = await controller.confirmInstall();
    expect(installed.phase).toBe('installing');
    expect(intentMock).toHaveBeenCalledTimes(1);
    expect(fsState.deletes).toEqual([]);
  });

  test('新形态集成：检查两跳全为 github.com，零 api.github.com 请求', async () => {
    integrationScript();
    certMock.mockResolvedValue(RELEASE_CERT_SHA256_PIN);
    const controller = new AppUpdateController(
      { localVersionCode: 2, releaseCertSha256Pin: RELEASE_CERT_SHA256_PIN, cacheDirectory: CACHE_DIR },
      createAppUpdatePorts(),
    );
    await controller.check();
    expect(controller.getState().candidate).toMatchObject({ versionName: '0.2.0', versionCode: 3, sizeBytes: null });
    expect(requestedUrls()).toEqual([LATEST, MANIFEST_DL, MANIFEST_CDN]);
    expect(requestedUrls().some(url => new URL(url).hostname === 'api.github.com')).toBe(false);
    expect((await controller.confirmDownload()).phase).toBe('ready');
    expect(requestedUrls()).toEqual([LATEST, MANIFEST_DL, MANIFEST_CDN, APK_DL, CDN]);
  });

  test('旧形态清单集成（latest 仍为 v0.1.3 类旧 Release）：检查走 github.com，APK 下载走旧 api 资产 URL 不回归', async () => {
    integrationScript(ASSET);
    certMock.mockResolvedValue(RELEASE_CERT_SHA256_PIN);
    const controller = new AppUpdateController(
      { localVersionCode: 2, releaseCertSha256Pin: RELEASE_CERT_SHA256_PIN, cacheDirectory: CACHE_DIR },
      createAppUpdatePorts(),
    );
    await controller.check();
    expect(controller.getState().phase).toBe('available');
    expect(requestedUrls()).toEqual([LATEST, MANIFEST_DL, MANIFEST_CDN]);
    expect((await controller.confirmDownload()).phase).toBe('ready');
    expect(requestedUrls()).toEqual([LATEST, MANIFEST_DL, MANIFEST_CDN, ASSET, CDN]);
  });

  test('清单 404 集成：仅桌面 Release 无 android-update.json → 优雅判无更新，不下载', async () => {
    scriptResponses({
      [LATEST]: redirectResponse(TAG_LOCATION),
      [MANIFEST_DL]: redirectResponse(MANIFEST_CDN),
      [MANIFEST_CDN]: jsonResponse({ message: 'Not Found' }, 404),
    });
    const controller = new AppUpdateController(
      { localVersionCode: 2, releaseCertSha256Pin: RELEASE_CERT_SHA256_PIN, cacheDirectory: CACHE_DIR },
      createAppUpdatePorts(),
    );
    const state = await controller.check();
    expect(state.phase).toBe('idle');
    expect(state.upToDate).toBe(true);
    expect(fsState.writes).toHaveLength(0);
    expect(intentMock).not.toHaveBeenCalled();
  });

  test('releases/latest 404 集成：仓库无任何 Release → 优雅判无更新，零清单请求', async () => {
    scriptResponses({ [LATEST]: jsonResponse({ message: 'Not Found' }, 404) });
    const controller = new AppUpdateController(
      { localVersionCode: 2, releaseCertSha256Pin: RELEASE_CERT_SHA256_PIN, cacheDirectory: CACHE_DIR },
      createAppUpdatePorts(),
    );
    const state = await controller.check();
    expect(state.phase).toBe('idle');
    expect(state.upToDate).toBe(true);
    expect(requestedUrls()).toEqual([LATEST]);
  });

  test('releases/latest 403 限流集成：折叠为脱敏 UPDATE_CHECK_FAILED，不冒充无更新', async () => {
    scriptResponses({ [LATEST]: jsonResponse({ message: 'API rate limit exceeded' }, 403) });
    const controller = new AppUpdateController(
      { localVersionCode: 2, releaseCertSha256Pin: RELEASE_CERT_SHA256_PIN, cacheDirectory: CACHE_DIR },
      createAppUpdatePorts(),
    );
    const state = await controller.check();
    expect(state.phase).toBe('failed');
    expect(state.error?.code).toBe('UPDATE_CHECK_FAILED');
    expect(state.error?.message).toBe('检查更新失败，请稍后重试');
    expect(state.upToDate).toBe(false);
    expect(requestedUrls()).toEqual([LATEST]);
  });

  test('latest Location 越界集成：跨仓库 tag → UPDATE_URL_FORBIDDEN，零清单请求', async () => {
    scriptResponses({ [LATEST]: redirectResponse('https://github.com/other/repo/releases/tag/v0.2.0') });
    const controller = new AppUpdateController(
      { localVersionCode: 2, releaseCertSha256Pin: RELEASE_CERT_SHA256_PIN, cacheDirectory: CACHE_DIR },
      createAppUpdatePorts(),
    );
    const state = await controller.check();
    expect(state.error?.code).toBe('UPDATE_URL_FORBIDDEN');
    expect(requestedUrls()).toEqual([LATEST]);
  });
});