import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppError } from '../../server/errors.mjs';

// Trust anchor (reviewed 2026-12-05): pinned GitHub repo + HTTPS + latest.yml/latest-mac.yml sha512.
// github.com navigation redirects (releases/latest → releases/tag) and the release-assets
// delivery host belong to the pinned-repo flow; anything else fails closed.
const REQUEST_HOSTS = new Set(['github.com', 'api.github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']);
const REDIRECT_HOSTS = new Set(['github.com', 'api.github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']);
const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);
const UPDATE_METHODS = new Set(['getUpdateState', 'checkForUpdates', 'installUpdate']);

function hostOf(value) {
  // URL.hostname keeps IPv6 brackets ([::1]); strip them so loopback matching is uniform.
  try { return new URL(value).hostname.replace(/^\[|\]$/g, ''); } catch { return ''; }
}

// Only a sanitized code leaves the main process; raw messages may carry signed URLs or paths.
function errorCodeFor(error, phase) {
  if (error?.code === 'ERR_CHECKSUM_MISMATCH') return 'UPDATE_CHECKSUM_MISMATCH';
  if (error?.code === 'ERR_UPDATER_INVALID_RELEASE_FEED' || error?.code === 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND') return 'UPDATE_FEED_INVALID';
  // A missing on-disk update config is a feed availability failure, not a download failure.
  if (error?.code === 'ENOENT') return 'UPDATE_FEED_INVALID';
  // Feed errors embed the full release notes XML (which may mention sha512); classify on the first line only.
  const firstLine = String(error?.message ?? error ?? '').split('\n')[0];
  if (/sha512|checksum/i.test(firstLine)) return 'UPDATE_CHECKSUM_MISMATCH';
  if (/latest\.yml|yaml|update info|parse/i.test(firstLine)) return 'UPDATE_FEED_INVALID';
  if (phase === 'downloading' || phase === 'available') return 'UPDATE_DOWNLOAD_FAILED';
  return 'UPDATE_CHECK_FAILED';
}

export function createUpdateManager({ updater = null, session = null, showDialog, env = {}, isPackaged = false,
  platform = process.platform, currentVersion, log = () => {} }) {
  let state = { state: 'idle', currentVersion, version: null, progress: null, errorCode: null };
  let blocked = false;
  let disposed = false;
  let asking = false;
  let feedInvalid = false;
  let devConfigDir = null;
  const bound = [];
  // Per-instance runtime copies: a valid dev loopback feed exempts only its own host here,
  // never the shared constants and never in packaged builds.
  const requestHosts = new Set(REQUEST_HOSTS);
  const redirectHosts = new Set(REDIRECT_HOSTS);

  function setState(patch) {
    state = { ...state, ...patch };
    log({ state: state.state, version: state.version, errorCode: state.errorCode });
  }
  function fail(errorCode) {
    setState({ state: 'error', errorCode, progress: null });
  }
  function listen(event, listener) {
    updater.on(event, listener);
    bound.push([event, listener]);
  }

  if (updater) {
    updater.autoDownload = true;
    updater.autoInstallOnAppQuit = false;
    updater.allowDowngrade = false;
    // Local generic feed is a dev/test-only override; packaged builds keep app-update.yml (D001).
    if (!isPackaged && typeof env.QODERBOT_UPDATE_FEED === 'string' && env.QODERBOT_UPDATE_FEED) {
      let url = null;
      try { url = new URL(env.QODERBOT_UPDATE_FEED); } catch { /* handled below */ }
      const feedHost = url ? hostOf(url.href) : '';
      // Loopback-only (R3): a remote dev feed would widen the trust anchor, so reject it up front.
      if (url && ['http:', 'https:'].includes(url.protocol) && LOOPBACK_HOSTS.has(feedHost)) {
        try {
          // D7: the download phase reads configOnDisk from disk (AppUpdater.js:545→482), which
          // setFeedURL never populates; provide a dev-only fixture outside the source tree.
          devConfigDir = mkdtempSync(join(tmpdir(), 'qoderbot-update-dev-'));
          const configPath = join(devConfigDir, 'dev-app-update.yml');
          writeFileSync(configPath, `provider: generic\nurl: ${JSON.stringify(url.href)}\nupdaterCacheDirName: qoderbot-dev-updater\n`, 'utf8');
          // The public setter resets clientPromise, so it must run before setFeedURL.
          updater.updateConfigPath = configPath;
          // Unpackaged checks are skipped unless forced (isUpdaterActive = isPackaged || forceDevUpdateConfig).
          updater.forceDevUpdateConfig = true;
          updater.setFeedURL({ provider: 'generic', url: url.href });
          requestHosts.add(feedHost);
          redirectHosts.add(feedHost);
        } catch {
          // Fail closed: an unusable dev config must never fall back to an unapproved source.
          feedInvalid = true;
        }
      }
      else feedInvalid = true;
    }
    listen('checking-for-update', () => { if (!disposed) setState({ state: 'checking', version: null, progress: null, errorCode: null }); });
    listen('update-available', info => { if (!disposed) setState({ state: 'available', version: typeof info?.version === 'string' ? info.version : null }); });
    listen('download-progress', progress => {
      if (disposed) return;
      const percent = Number.isFinite(progress?.percent) ? Math.min(100, Math.max(0, progress.percent)) : null;
      setState({ state: 'downloading', progress: percent });
    });
    listen('update-not-available', () => { if (!disposed) setState({ state: 'up-to-date', version: null, progress: null, errorCode: null }); });
    listen('update-downloaded', info => {
      if (disposed) return;
      setState({ state: 'downloaded', version: typeof info?.version === 'string' ? info.version : state.version, progress: 100, errorCode: null });
      void ask();
    });
    listen('error', error => {
      if (disposed) return;
      if (state.errorCode === 'UPDATE_REDIRECT_BLOCKED') return;
      fail(errorCodeFor(error, state.state));
    });
  }
  if (session?.webRequest) {
    session.webRequest.onBeforeRequest((details, callback) => {
      callback({ cancel: blocked || !requestHosts.has(hostOf(details?.url)) });
    });
    session.webRequest.onBeforeRedirect(details => {
      if (disposed || redirectHosts.has(hostOf(details?.redirectURL))) return;
      blocked = true;
      fail('UPDATE_REDIRECT_BLOCKED');
    });
  }

  function install() {
    if (disposed) throw new AppError('CONFIG_CHANGED');
    if (state.state !== 'downloaded' || !updater) throw new AppError('INVALID_INPUT');
    setState({ state: 'installing' });
    // Never silent: the NSIS installer UI stays visible (reviewed decision).
    // MacUpdater.quitAndInstall() takes no arguments (Squirrel.Mac relaunches natively);
    // installing an unsigned mac build is rejected by Squirrel and surfaces as an error state.
    if (platform === 'darwin') updater.quitAndInstall();
    else updater.quitAndInstall(false, true);
    return getState();
  }
  async function ask() {
    if (asking || disposed || typeof showDialog !== 'function') return;
    asking = true;
    try {
      const choice = await showDialog({
        type: 'info', title: '更新已就绪',
        message: `新版本 ${state.version ?? ''} 已下载并通过 sha512 校验，是否立即重启安装？`,
        detail: platform === 'darwin'
          ? '安装包未签名，macOS Gatekeeper 可能弹出警告，且 Squirrel 安装要求应用已签名，安装可能失败，属预期现象。选择“稍后”会保留当前版本，可稍后在设置中重启安装。'
          : '安装包未签名，Windows SmartScreen 可能弹出警告，属预期现象。选择“稍后”会保留当前版本，可稍后在设置中重启安装。',
        buttons: ['立即重启安装', '稍后'], defaultId: 1, cancelId: 1, noLink: true,
      });
      if (!disposed && choice === 0 && state.state === 'downloaded') install();
    } catch { /* Dialog failure keeps the downloaded state; install stays available in settings. */ }
    finally { asking = false; }
  }
  async function check() {
    if (disposed) throw new AppError('CONFIG_CHANGED');
    if (platform !== 'win32' && platform !== 'darwin') { fail('UPDATE_PLATFORM_UNSUPPORTED'); return getState(); }
    if (!updater) { fail('UPDATE_UNAVAILABLE'); return getState(); }
    if (feedInvalid) { fail('UPDATE_FEED_INVALID'); return getState(); }
    if (['checking', 'downloading', 'installing'].includes(state.state)) return getState();
    blocked = false;
    setState({ state: 'checking', version: null, progress: null, errorCode: null });
    try {
      // An inactive updater resolves null without emitting events; surface it instead of hanging in checking.
      const result = await updater.checkForUpdates();
      if (result == null && state.state === 'checking') fail('UPDATE_UNAVAILABLE');
    } catch (error) {
      // Same sticky rule as the error listener: a guard block must never be relabeled by the rejection.
      if (blocked || state.errorCode === 'UPDATE_REDIRECT_BLOCKED') fail('UPDATE_REDIRECT_BLOCKED');
      else fail(errorCodeFor(error, 'checking'));
    }
    return getState();
  }
  function getState() {
    return { state: state.state, currentVersion: state.currentVersion, version: state.version, progress: state.progress, errorCode: state.errorCode };
  }
  return {
    getState, check, install,
    execute(method) {
      if (!UPDATE_METHODS.has(method)) throw new AppError('INVALID_INPUT');
      if (method === 'getUpdateState') return getState();
      if (method === 'checkForUpdates') return check();
      return install();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const [event, listener] of bound) updater.removeListener(event, listener);
      bound.length = 0;
      session?.webRequest?.onBeforeRequest(null);
      session?.webRequest?.onBeforeRedirect(null);
      if (devConfigDir) {
        try { rmSync(devConfigDir, { recursive: true, force: true }); } catch { /* best-effort temp cleanup */ }
        devConfigDir = null;
      }
    },
  };
}