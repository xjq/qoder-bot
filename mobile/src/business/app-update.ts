// Android-only in-app update orchestration core (D405 milestone C, pure logic).
// Native adapters (download / binary sha256 / cert fingerprint / install intent) are
// injected as ports; this module imports nothing native and is independently verifiable
// with jest synthetic fixtures. See Issue #11 design comment §3 / §6.3.
// Issue #56: check/download source switched from api.github.com REST (anonymous
// 60 req/h rate limit) to the github.com Releases download chain; the D405/D407
// "controller frozen" declaration is explicitly lifted by Issue #56.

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

// Adapter contract for the native slice. First-hop URLs emitted by the controller
// are pre-validated against pinned-repo paths; ports must additionally enforce the
// redirect host whitelist on each redirect hop they follow.
export interface AppUpdatePorts {
  // Single manual-redirect request to the pinned releases/latest URL: returns the
  // resolved absolute Location of the 302 (never followed), null on 404 (no release)
  // or 200 (no tag redirect); other statuses throw an Error carrying `status`.
  resolveLatestTag(url: string): Promise<string | null>;
  // GET + JSON parse. Must only follow whitelisted redirects. Non-200 terminal
  // responses throw an Error carrying `status` (404 is mapped by the controller).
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

// Issue #56: two-hop check chain, all github.com, zero api.github.com REST quota.
// Hop 1: releases/latest 302 Location pins the latest tag; hop 2: the tag's
// android-update.json via the public releases/download chain (302 -> CDN -> 200).
const RELEASE_LATEST_URL = 'https://github.com/xjq/qoder-bot/releases/latest';
const MANIFEST_ASSET_NAME = 'android-update.json';
const RELEASE_TAG_LOCATION = /^https:\/\/github\.com\/xjq\/qoder-bot\/releases\/tag\/(v\d+\.\d+\.\d+)$/;

// R1 decision 2 (as amended by Issue #56): redirect-hop host whitelist. GitHub Release
// assets are delivered via release-assets.githubusercontent.com (current) or
// objects.githubusercontent.com (historical, kept for compatibility); api.github.com is
// kept ONLY for legacy-manifest (v0.1.3 and earlier) asset download hops. CDN URLs are opaque signed
// URLs (path cannot be pinned), so host whitelist + sha256 + cert pin is the trust boundary.
const REDIRECT_HOSTS = new Set([
  'release-assets.githubusercontent.com',
  'objects.githubusercontent.com',
  'api.github.com',
]);

// github.com redirect hops additionally require this pinned-repo path prefix
// (stricter than a pure host whitelist; covers download and tag navigation hops).
const GITHUB_REDIRECT_PATH = /^\/xjq\/qoder-bot\/releases\/(download|tag)\//;

// Legacy manifest.url form (v0.1.3 and earlier): pinned-repo Release asset API path
// with a numeric asset id and no query/fragment. Kept for backward compatibility so
// new clients still work while latest is an old-form release (Issue #56 §3.2).
const PINNED_ASSET_PATH = /^\/repos\/xjq\/qoder-bot\/releases\/assets\/[0-9]+$/;

// New manifest.url form (next formal release onward): pinned github.com download direct
// link; the backreference ties the APK filename version to the tag version. No query/fragment.
const PINNED_DOWNLOAD_PATH = /^\/xjq\/qoder-bot\/releases\/download\/v(\d+\.\d+\.\d+)\/QoderBot-Android-\1\.apk$/;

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

// Legacy first-hop validation: pinned-repo Release asset API URL (old-form manifest.url).
export function isPinnedAssetUrl(url: string): boolean {
  const parsed = parseHttpsUrl(url);
  return parsed !== null
    && parsed.hostname === 'api.github.com'
    && PINNED_ASSET_PATH.test(parsed.pathname)
    && parsed.search === '' && parsed.hash === '';
}

// New first-hop validation: pinned github.com Releases download direct link (manifest.url).
export function isPinnedDownloadUrl(url: string): boolean {
  const parsed = parseHttpsUrl(url);
  return parsed !== null
    && parsed.hostname === 'github.com'
    && PINNED_DOWNLOAD_PATH.test(parsed.pathname)
    && parsed.search === '' && parsed.hash === '';
}

// Tag segment of a new-form manifest.url (null for legacy/invalid forms). The controller
// cross-checks it against the latest tag resolved from releases/latest (Issue #56 §3.2).
export function pinnedDownloadTag(url: string): string | null {
  if (!isPinnedDownloadUrl(url)) return null;
  const match = /^\/xjq\/qoder-bot\/releases\/download\/(v\d+\.\d+\.\d+)\//.exec(new URL(url).pathname);
  return match ? match[1] : null;
}

// First-hop guard for resolveLatestTag: only the pinned releases/latest navigation URL.
export function isPinnedLatestUrl(url: string): boolean {
  const parsed = parseHttpsUrl(url);
  return parsed !== null
    && parsed.hostname === 'github.com'
    && parsed.pathname === '/xjq/qoder-bot/releases/latest'
    && parsed.search === '' && parsed.hash === '';
}

// Redirect-hop validation: host-level whitelist for CDN/API targets; github.com hops
// additionally require the pinned-repo releases path prefix.
export function isAllowedRedirectUrl(url: string): boolean {
  const parsed = parseHttpsUrl(url);
  if (parsed === null) return false;
  if (parsed.hostname === 'github.com') return GITHUB_REDIRECT_PATH.test(parsed.pathname);
  return REDIRECT_HOSTS.has(parsed.hostname);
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
  // Dual-form compatibility (Issue #56): new pinned github.com download link or legacy
  // pinned api asset URL. Tag consistency of the new form is checked by the controller.
  if (!isPinnedDownloadUrl(url) && !isPinnedAssetUrl(url)) throw new UpdateFailure('UPDATE_URL_FORBIDDEN');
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
  // Issue #56 two-hop chain: releases/latest 302 -> pinned tag -> tag manifest download.
  async check(): Promise<UpdateState> {
    if (this.state.phase !== 'idle' && this.state.phase !== 'failed') return this.state;
    this.set({ phase: 'checking', candidate: null, error: null, upToDate: false });
    try {
      const location = await this.ports.resolveLatestTag(RELEASE_LATEST_URL);
      // 404 (repository has no release at all) is a graceful no-update.
      if (location === null) return this.set({ phase: 'idle', candidate: null, error: null, upToDate: true });
      const tagMatch = RELEASE_TAG_LOCATION.exec(location);
      if (!tagMatch) throw new UpdateFailure('UPDATE_URL_FORBIDDEN');
      const tagName = tagMatch[1];
      const manifestUrl = `https://github.com/xjq/qoder-bot/releases/download/${tagName}/${MANIFEST_ASSET_NAME}`;
      let raw: unknown;
      try {
        raw = await this.ports.fetchJson(manifestUrl, { headers: { Accept: 'application/octet-stream' } });
      } catch (error) {
        // 404: latest is a desktop-only release without android-update.json -> graceful no-update.
        if ((error as { status?: unknown } | null)?.status === 404)
          return this.set({ phase: 'idle', candidate: null, error: null, upToDate: true });
        throw error;
      }
      const manifest = parseUpdateManifest(raw);
      // New-form manifest.url must point at the resolved latest tag (no cross-release stitching).
      const downloadTag = pinnedDownloadTag(manifest.url);
      if (downloadTag !== null && downloadTag !== tagName) throw new UpdateFailure('UPDATE_URL_FORBIDDEN');
      if (!isNewerVersion(this.config.localVersionCode, manifest.versionCode))
        return this.set({ phase: 'idle', candidate: null, error: null, upToDate: true });
      const candidate: UpdateCandidate = {
        versionName: tagName.replace(/^v/, ''),
        versionCode: manifest.versionCode,
        // No REST assets[].size anymore; the UI already hides the size row on null.
        sizeBytes: null,
        manifest,
      };
      return this.set({ phase: 'available', candidate, error: null, upToDate: false });
    } catch (error) {
      return this.fail(error, 'UPDATE_CHECK_FAILED');
    }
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