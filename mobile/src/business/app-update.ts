// Android-only in-app update orchestration core (D405 milestone C, pure logic).
// Native adapters (download / binary sha256 / cert fingerprint / install intent) are
// injected as ports and implemented in a follow-up slice; this module imports nothing
// native and is independently verifiable with jest synthetic fixtures.
// See Issue #11 design comment §3 / §6.3 ("C 的代码与合成夹具验证可先行").

export type UpdatePhase =
  | 'idle' | 'checking' | 'available' | 'downloading'
  | 'verifying' | 'ready' | 'installing' | 'failed';

export interface UpdateManifest {
  versionCode: number;
  url: string;
  sha256: string;
}

export interface UpdateCandidate {
  versionName: string;
  versionCode: number;
  sizeBytes: number | null;
  manifest: UpdateManifest;
}

export interface UpdateError {
  code: string;
  message: string;
}

export interface UpdateState {
  phase: UpdatePhase;
  candidate: UpdateCandidate | null;
  error: UpdateError | null;
  upToDate: boolean;
}

export interface UpdateRequestOptions {
  headers?: Record<string, string>;
}

// Adapter contract for the follow-up native slice. First-hop URLs emitted by the controller
// are pre-validated against the pinned-repo asset path; ports must additionally enforce the
// redirect host whitelist on each redirect hop they follow.
export interface AppUpdatePorts {
  // GET + JSON parse. Must only follow whitelisted redirects.
  fetchJson(url: string, options?: UpdateRequestOptions): Promise<unknown>;
  // Stream url into destPath. The first hop carries Accept: application/octet-stream via
  // options (GitHub API asset URLs return 200 JSON metadata without it). Must call
  // guard(hopUrl) before following each redirect and abort with an error carrying code
  // UPDATE_URL_FORBIDDEN when guard returns false.
  download(url: string, destPath: string, guard: (url: string) => boolean, options?: UpdateRequestOptions): Promise<void>;
  // Streaming SHA-256 of file content, lowercase hex (no whole-file base64 read).
  hashFile(path: string): Promise<string>;
  // SHA-256 fingerprint of the APK signing certificate (PackageManager GET_SIGNING_CERTIFICATES), lowercase hex.
  apkCertSha256(path: string): Promise<string>;
  // Hand off to the system installer via FileProvider intent. Resolves on handoff, not on install result.
  installApk(path: string): Promise<void>;
  // Delete a partial/downloaded file. Must not throw when the file is missing.
  deleteFile(path: string): Promise<void>;
}

export interface AppUpdateConfig {
  localVersionCode: number;
  // Milestone A public release certificate SHA-256 fingerprint (pin anchor, public info).
  // null = identity not yet established -> fail-closed, test-signed packages never enter the flow.
  releaseCertSha256Pin: string | null;
  cacheDirectory: string;
}

const RELEASE_FEED_URL = 'https://api.github.com/repos/xjq/qoder-bot/releases/latest';
const MANIFEST_ASSET_NAME = 'android-update.json';

// R1 decision 2: redirect-hop host whitelist. GitHub Release assets are delivered via
// release-assets.githubusercontent.com (current, measured 2026-12-06) or
// objects.githubusercontent.com (historical, kept for compatibility); api.github.com covers
// API-to-API redirects. CDN URLs are opaque signed URLs (path cannot be pinned), so the
// host whitelist + sha256 + cert pin is the trust boundary for redirect hops.
const REDIRECT_HOSTS = new Set([
  'release-assets.githubusercontent.com',
  'objects.githubusercontent.com',
  'api.github.com',
]);

// R1 decision 1/2: first-hop asset URLs (manifest.url and the android-update.json asset url)
// are pinned to this repo's Release asset API path with a numeric asset id and no
// query/fragment. github.com browser_download_url is intentionally NOT accepted.
const PINNED_ASSET_PATH = /^\/repos\/xjq\/qoder-bot\/releases\/assets\/[0-9]+$/;

const UPDATE_ERRORS: Record<string, string> = {
  UPDATE_CHECK_FAILED: '检查更新失败，请稍后重试',
  UPDATE_MANIFEST_INVALID: '更新清单无效，已忽略本次更新',
  UPDATE_URL_FORBIDDEN: '更新来源不受信任，已取消',
  UPDATE_DOWNLOAD_FAILED: '下载更新失败，请稍后重试',
  UPDATE_HASH_MISMATCH: '更新包校验失败，已删除',
  UPDATE_CERT_PIN_UNAVAILABLE: '正式签名身份未就绪，暂不能安装更新',
  UPDATE_CERT_MISMATCH: '更新包签名不受信任，已删除',
  UPDATE_INSTALL_FAILED: '无法启动系统安装器，请稍后重试',
};

class UpdateFailure extends Error {
  readonly code: string;
  constructor(code: string) {
    super(UPDATE_ERRORS[code] ?? UPDATE_ERRORS.UPDATE_CHECK_FAILED);
    this.name = 'UpdateFailure';
    this.code = code;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isStrictHex64(value: string): boolean {
  return /^[0-9a-fA-F]{64}$/.test(value);
}

// Cert fingerprints may carry colons/uppercase (apksigner output); normalize for comparison.
export function normalizeFingerprint(value: string): string {
  return value.replace(/[^0-9a-fA-F]/g, '').toLowerCase();
}

// Shared transport constraints (R1 decision 2 / QA O-1): https only, no explicit non-default
// port, no userinfo (anonymous, never borrow a PAT), no malformed URL.
function parseHttpsUrl(url: string): URL | null {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return null; }
  if (parsed.protocol !== 'https:' || parsed.port !== '') return null;
  if (parsed.username !== '' || parsed.password !== '') return null;
  return parsed;
}

// First-hop validation: pinned-repo Release asset API URL (manifest.url / manifestAsset.url).
export function isPinnedAssetUrl(url: string): boolean {
  const parsed = parseHttpsUrl(url);
  return parsed !== null
    && parsed.hostname === 'api.github.com'
    && PINNED_ASSET_PATH.test(parsed.pathname)
    && parsed.search === '' && parsed.hash === '';
}

// Redirect-hop validation: host-level whitelist for CDN/API redirect targets.
export function isAllowedRedirectUrl(url: string): boolean {
  const parsed = parseHttpsUrl(url);
  return parsed !== null && REDIRECT_HOSTS.has(parsed.hostname);
}

export function isNewerVersion(localVersionCode: number, remoteVersionCode: number): boolean {
  return remoteVersionCode > localVersionCode;
}

// Manifest schema frozen by D001: {versionCode, url, sha256}. Untrusted JSON -> strict validation.
export function parseUpdateManifest(raw: unknown): UpdateManifest {
  if (!isRecord(raw)) throw new UpdateFailure('UPDATE_MANIFEST_INVALID');
  const { versionCode, url, sha256 } = raw;
  if (typeof versionCode !== 'number' || !Number.isSafeInteger(versionCode) || versionCode <= 0)
    throw new UpdateFailure('UPDATE_MANIFEST_INVALID');
  if (typeof url !== 'string') throw new UpdateFailure('UPDATE_MANIFEST_INVALID');
  if (!isPinnedAssetUrl(url)) throw new UpdateFailure('UPDATE_URL_FORBIDDEN');
  if (typeof sha256 !== 'string' || !isStrictHex64(sha256)) throw new UpdateFailure('UPDATE_MANIFEST_INVALID');
  return { versionCode, url, sha256: sha256.toLowerCase() };
}

export class AppUpdateController {
  private readonly config: AppUpdateConfig;
  private readonly ports: AppUpdatePorts;
  private state: UpdateState = { phase: 'idle', candidate: null, error: null, upToDate: false };
  private readonly listeners = new Set<(state: UpdateState) => void>();

  constructor(config: AppUpdateConfig, ports: AppUpdatePorts) {
    if (!Number.isSafeInteger(config.localVersionCode) || config.localVersionCode <= 0)
      throw new Error('localVersionCode must be a positive safe integer');
    this.config = config;
    this.ports = ports;
  }

  getState(): UpdateState { return this.state; }

  onState(listener: (state: UpdateState) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private set(patch: Partial<UpdateState>): UpdateState {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener(this.state);
    return this.state;
  }

  private fail(error: unknown, fallbackCode: string): UpdateState {
    const code = (error as { code?: unknown } | null)?.code;
    const safeCode = typeof code === 'string' && Object.hasOwn(UPDATE_ERRORS, code) ? code : fallbackCode;
    return this.set({ phase: 'failed', error: { code: safeCode, message: UPDATE_ERRORS[safeCode] }, upToDate: false });
  }

  private destPath(versionCode: number): string {
    return `${this.config.cacheDirectory.replace(/\/+$/, '')}/android-update-${versionCode}.apk`;
  }

  private async cleanup(destPath: string): Promise<void> {
    try { await this.ports.deleteFile(destPath); } catch { /* best-effort; never mask the original failure */ }
  }

  // Startup (async, non-blocking) + manual settings check. No polling, no auto-retry.
  async check(): Promise<UpdateState> {
    if (this.state.phase !== 'idle' && this.state.phase !== 'failed') return this.state;
    this.set({ phase: 'checking', candidate: null, error: null, upToDate: false });
    try {
      const release = await this.ports.fetchJson(RELEASE_FEED_URL, { headers: { Accept: 'application/vnd.github+json' } });
      const candidate = await this.resolveCandidate(release);
      if (!candidate) return this.set({ phase: 'idle', candidate: null, error: null, upToDate: true });
      return this.set({ phase: 'available', candidate, error: null, upToDate: false });
    } catch (error) {
      return this.fail(error, 'UPDATE_CHECK_FAILED');
    }
  }

  private async resolveCandidate(release: unknown): Promise<UpdateCandidate | null> {
    if (!isRecord(release)) throw new UpdateFailure('UPDATE_CHECK_FAILED');
    // /releases/latest already excludes draft/prerelease; defend defensively.
    if (release.draft === true || release.prerelease === true) return null;
    const tagName = release.tag_name;
    if (typeof tagName !== 'string' || tagName.trim() === '') throw new UpdateFailure('UPDATE_CHECK_FAILED');
    const assets = release.assets;
    if (!Array.isArray(assets)) throw new UpdateFailure('UPDATE_CHECK_FAILED');
    const manifestAsset = assets.find(asset => isRecord(asset) && asset.name === MANIFEST_ASSET_NAME);
    // A release without an Android asset (e.g. Windows-only) is a graceful no-update.
    if (!manifestAsset) return null;
    const assetUrl = (manifestAsset as Record<string, unknown>).url;
    if (typeof assetUrl !== 'string' || !isPinnedAssetUrl(assetUrl)) throw new UpdateFailure('UPDATE_URL_FORBIDDEN');
    const manifest = parseUpdateManifest(
      await this.ports.fetchJson(assetUrl, { headers: { Accept: 'application/octet-stream' } }),
    );
    if (!isNewerVersion(this.config.localVersionCode, manifest.versionCode)) return null;
    return {
      versionName: tagName.replace(/^v/, ''),
      versionCode: manifest.versionCode,
      sizeBytes: this.resolveSize(assets, manifest.url),
      manifest,
    };
  }

  private resolveSize(assets: unknown[], manifestUrl: string): number | null {
    const apkAsset = assets.find(asset => isRecord(asset) && asset.url === manifestUrl);
    const size = apkAsset ? (apkAsset as Record<string, unknown>).size : undefined;
    return typeof size === 'number' && Number.isFinite(size) && size >= 0 ? size : null;
  }

  // Confirmation gate #1: download only after explicit user confirmation from `available`.
  async confirmDownload(): Promise<UpdateState> {
    if (this.state.phase !== 'available' || !this.state.candidate) return this.state;
    const { manifest } = this.state.candidate;
    const destPath = this.destPath(manifest.versionCode);
    this.set({ phase: 'downloading', error: null });
    try {
      await this.ports.download(manifest.url, destPath, isAllowedRedirectUrl, { headers: { Accept: 'application/octet-stream' } });
    } catch (error) {
      await this.cleanup(destPath);
      return this.fail(error, 'UPDATE_DOWNLOAD_FAILED');
    }
    this.set({ phase: 'verifying' });
    try {
      await this.verify(destPath, manifest.sha256);
    } catch (error) {
      await this.cleanup(destPath);
      return this.fail(error, 'UPDATE_DOWNLOAD_FAILED');
    }
    return this.set({ phase: 'ready', error: null });
  }

  // sha256 first, then signing-cert fingerprint against the pinned milestone A identity.
  private async verify(destPath: string, expectedSha256: string): Promise<void> {
    const actualSha256 = normalizeFingerprint(await this.ports.hashFile(destPath));
    if (actualSha256 !== expectedSha256) throw new UpdateFailure('UPDATE_HASH_MISMATCH');
    const pin = this.config.releaseCertSha256Pin;
    const normalizedPin = pin === null ? '' : normalizeFingerprint(pin);
    if (!isStrictHex64(normalizedPin)) throw new UpdateFailure('UPDATE_CERT_PIN_UNAVAILABLE');
    const actualCert = normalizeFingerprint(await this.ports.apkCertSha256(destPath));
    if (actualCert !== normalizedPin) throw new UpdateFailure('UPDATE_CERT_MISMATCH');
  }

  // Confirmation gate #2: system installer handoff only after explicit confirmation from `ready`.
  // `installing` is a terminal handoff; the system installer owns the outcome. No auto-retry,
  // no uninstall, no data wipe. The verified APK is kept for the installer.
  async confirmInstall(): Promise<UpdateState> {
    if (this.state.phase !== 'ready' || !this.state.candidate) return this.state;
    const destPath = this.destPath(this.state.candidate.manifest.versionCode);
    this.set({ phase: 'installing', error: null });
    try {
      await this.ports.installApk(destPath);
      return this.state;
    } catch (error) {
      await this.cleanup(destPath);
      return this.fail(error, 'UPDATE_INSTALL_FAILED');
    }
  }
}