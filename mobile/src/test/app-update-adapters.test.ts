// D407 (Issue #27) adapter matrix: mocks native/expo modules, no network, no install.
// The frozen controller (app-update.ts) is imported unmocked so guard semantics and the
// pin=null fail-closed integration run against the real frozen logic.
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

describe('fetchJson：manual 重定向循环与逐跳守卫', () => {
  test('200 直接解析 JSON，redirect manual 与 Accept 透传', async () => {
    scriptResponses({ [FEED]: jsonResponse({ tag_name: 'v0.2.0' }) });
    const ports = createAppUpdatePorts();
    const result = await ports.fetchJson(FEED, { headers: { Accept: 'application/vnd.github+json' } });
    expect(result).toEqual({ tag_name: 'v0.2.0' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: 'manual', headers: { Accept: 'application/vnd.github+json' } });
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

  test('非 200 终态抛错（控制器映射脱敏码）', async () => {
    scriptResponses({ [FEED]: jsonResponse({ message: 'not found' }, 404) });
    const ports = createAppUpdatePorts();
    await expect(ports.fetchJson(FEED)).rejects.toThrow(/404/);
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

  test('非 200 终态抛错', async () => {
    scriptResponses({ [ASSET]: binaryResponse([], 403) });
    const ports = createAppUpdatePorts();
    await expect(ports.download(ASSET, DEST, isAllowedRedirectUrl)).rejects.toThrow(/403/);
    expect(fsState.writes).toHaveLength(0);
  });

  test('写盘失败向上传播（半成品清理由冻结控制器承担）', async () => {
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

describe('装配与冻结控制器集成', () => {
  test('config 取自 nativeBuildVersion / Paths.cache，pin 为 D406 公开指纹常量', () => {
    expect(RELEASE_CERT_SHA256_PIN).toBe('37c177ca522a5629944636723d12795e017691699fa321602f1ae78f52db01d2');
    expect(createAppUpdateConfig()).toEqual({
      localVersionCode: 2,
      releaseCertSha256Pin: RELEASE_CERT_SHA256_PIN,
      cacheDirectory: CACHE_DIR,
    });
    expect(createAppUpdateController().getState().phase).toBe('idle');
  });

  test('nativeBuildVersion 缺失时由冻结构造器正整数校验拒绝', () => {
    (Application as { nativeBuildVersion: string | null }).nativeBuildVersion = null;
    expect(() => createAppUpdateController()).toThrow(/positive safe integer/);
  });

  function integrationScript(): void {
    scriptResponses({
      [FEED]: jsonResponse({
        tag_name: 'v0.2.0',
        draft: false,
        prerelease: false,
        assets: [
          { name: 'android-update.json', url: MANIFEST_ASSET, size: 200 },
          { name: 'app-release.apk', url: ASSET, size: 80_000_000 },
        ],
      }),
      [MANIFEST_ASSET]: jsonResponse({ versionCode: 3, url: ASSET, sha256: APK_SHA }),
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
});