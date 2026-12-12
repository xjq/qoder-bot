import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createUpdateManager } from '../src/updates.mjs';

const pause = () => new Promise(resolve => setImmediate(resolve));
function updaterFixture() {
  const updater = new EventEmitter();
  updater.calls = [];
  updater.checkForUpdates = async () => { updater.calls.push('check'); return { updateInfo: { version: '0.2.0' } }; };
  updater.quitAndInstall = (...args) => { updater.calls.push(['install', ...args]); };
  updater.setFeedURL = feed => { updater.feed = feed; };
  // Mirror AppUpdater.js:73-77: the public setter resets clientPromise (here: feed) and configOnDisk.
  let configPath = null;
  Object.defineProperty(updater, 'updateConfigPath', {
    configurable: true,
    get: () => configPath,
    set: value => { configPath = value; updater.feed = undefined; },
  });
  return updater;
}
function sessionFixture() {
  const listeners = {};
  return { listeners, webRequest: {
    onBeforeRequest: fn => { listeners.request = fn; },
    onBeforeRedirect: fn => { listeners.redirect = fn; },
  } };
}
function setup(t, overrides = {}) {
  const updater = updaterFixture();
  const session = sessionFixture();
  const dialogs = [];
  let answer = 1;
  const manager = createUpdateManager({
    updater, session, currentVersion: '0.1.0', platform: 'win32',
    showDialog: options => { dialogs.push(options); return Promise.resolve(answer); },
    ...overrides,
  });
  t.after(() => manager.dispose());
  return { updater, session, dialogs, manager, answerWith(value) { answer = value; } };
}
const requestThrough = (session, url) => new Promise(resolve => {
  session.listeners.request({ url }, decision => resolve(decision));
});

test('newer version flows checking→available→downloading→downloaded and ask installs only on explicit confirm', async t => {
  const f = setup(t);
  f.answerWith(0);
  const checking = f.manager.check();
  assert.equal(f.manager.getState().state, 'checking');
  f.updater.emit('checking-for-update');
  f.updater.emit('update-available', { version: '0.2.0' });
  assert.equal(f.manager.getState().state, 'available');
  f.updater.emit('download-progress', { percent: 42.5 });
  assert.deepEqual(f.manager.getState(), { state: 'downloading', currentVersion: '0.1.0', version: '0.2.0', progress: 42.5, errorCode: null });
  f.updater.emit('update-downloaded', { version: '0.2.0' });
  await checking; await pause();
  assert.equal(f.manager.getState().state, 'installing');
  assert.equal(f.dialogs.length, 1);
  assert.match(f.dialogs[0].detail, /SmartScreen/);
  assert.deepEqual(f.updater.calls, ['check', ['install', false, true]]);
  assert.equal(f.updater.autoDownload, true);
  assert.equal(f.updater.autoInstallOnAppQuit, false);
  assert.equal(f.updater.allowDowngrade, false);
});

test('declining the ask keeps downloaded state without installing; settings install still works', async t => {
  const f = setup(t);
  f.answerWith(1);
  await f.manager.check();
  f.updater.emit('update-downloaded', { version: '0.2.0' });
  await pause();
  assert.equal(f.manager.getState().state, 'downloaded');
  assert.deepEqual(f.updater.calls, ['check']);
  const result = f.manager.execute('installUpdate');
  assert.equal(result.state, 'installing');
  assert.deepEqual(f.updater.calls, ['check', ['install', false, true]]);
});

test('same or older version reports up-to-date without download or install', async t => {
  const f = setup(t);
  await f.manager.check();
  f.updater.emit('update-not-available', { version: '0.1.0' });
  assert.deepEqual(f.manager.getState(), { state: 'up-to-date', currentVersion: '0.1.0', version: null, progress: null, errorCode: null });
  assert.deepEqual(f.updater.calls, ['check']);
  assert.throws(() => f.manager.execute('installUpdate'), { code: 'INVALID_INPUT' });
});

test('corrupted sha512 fails closed with a sanitized code and refuses install', async t => {
  const f = setup(t);
  await f.manager.check();
  f.updater.emit('update-available', { version: '0.2.0' });
  f.updater.emit('error', new Error('sha512 checksum mismatch, expected SYNTHETIC_EXPECTED, got SYNTHETIC_ACTUAL https://signed.example/url?token=SYNTHETIC_TOKEN'));
  const state = f.manager.getState();
  assert.equal(state.state, 'error');
  assert.equal(state.errorCode, 'UPDATE_CHECKSUM_MISMATCH');
  assert.equal(JSON.stringify(state).includes('SYNTHETIC'), false);
  assert.throws(() => f.manager.execute('installUpdate'), { code: 'INVALID_INPUT' });
  assert.deepEqual(f.updater.calls, ['check']);
});

test('tampered latest.yml and interrupted downloads land in distinct sanitized error states', async t => {
  const f = setup(t);
  await f.manager.check();
  f.updater.emit('error', new Error('Cannot parse update info file latest.yml: SYNTHETIC_RAW_DETAIL'));
  assert.equal(f.manager.getState().errorCode, 'UPDATE_FEED_INVALID');
  assert.equal(JSON.stringify(f.manager.getState()).includes('SYNTHETIC'), false);
  await f.manager.check();
  f.updater.emit('update-available', { version: '0.2.0' });
  f.updater.emit('download-progress', { percent: 10 });
  f.updater.emit('error', new Error('aborted SYNTHETIC_SOCKET_DETAIL'));
  assert.equal(f.manager.getState().errorCode, 'UPDATE_DOWNLOAD_FAILED');
  assert.equal(JSON.stringify(f.manager.getState()).includes('SYNTHETIC'), false);
  assert.deepEqual(f.updater.calls, ['check', 'check']);
});

test('check failures never throw into startup and keep the previous install untouched', async t => {
  const f = setup(t);
  f.updater.checkForUpdates = async () => { throw new Error('getaddrinfo ENOTFOUND api.github.com SYNTHETIC_DETAIL'); };
  const state = await f.manager.check();
  assert.equal(state.state, 'error');
  assert.equal(state.errorCode, 'UPDATE_CHECK_FAILED');
  assert.equal(JSON.stringify(state).includes('SYNTHETIC'), false);
});

test('out-of-whitelist redirects fail closed and cancel follow-up requests; approved hosts pass', async t => {
  const f = setup(t);
  await f.manager.check();
  f.updater.emit('update-available', { version: '0.2.0' });
  f.session.listeners.redirect({ redirectURL: 'https://objects.githubusercontent.com/asset' });
  assert.equal(f.manager.getState().state, 'available');
  assert.deepEqual(await requestThrough(f.session, 'https://objects.githubusercontent.com/asset'), { cancel: false });
  assert.deepEqual(await requestThrough(f.session, 'https://github.com/xjq/qoder-bot/releases/download/v0.2.0/app.exe'), { cancel: false });
  f.session.listeners.redirect({ redirectURL: 'https://evil.example/asset' });
  assert.equal(f.manager.getState().state, 'error');
  assert.equal(f.manager.getState().errorCode, 'UPDATE_REDIRECT_BLOCKED');
  assert.deepEqual(await requestThrough(f.session, 'https://evil.example/asset'), { cancel: true });
  f.updater.emit('error', new Error('aborted'));
  assert.equal(f.manager.getState().errorCode, 'UPDATE_REDIRECT_BLOCKED');
  assert.deepEqual(await requestThrough(f.session, 'https://api.github.com/repos/xjq/qoder-bot/releases/latest'), { cancel: true });
  assert.throws(() => f.manager.execute('installUpdate'), { code: 'INVALID_INPUT' });
});

test('a fresh manual check resets the redirect block for the pinned feed only', async t => {
  const f = setup(t);
  await f.manager.check();
  f.session.listeners.redirect({ redirectURL: 'https://evil.example/asset' });
  await f.manager.check();
  assert.equal(f.manager.getState().state, 'checking');
  assert.deepEqual(await requestThrough(f.session, 'https://api.github.com/repos/xjq/qoder-bot/releases/latest'), { cancel: false });
  assert.deepEqual(await requestThrough(f.session, 'https://unrelated.example/'), { cancel: true });
});

test('generic feed override applies only in unpackaged processes with a valid http(s) URL', async t => {
  const dev = setup(t, { env: { QODERBOT_UPDATE_FEED: 'http://127.0.0.1:9000/feed' }, isPackaged: false });
  assert.deepEqual(dev.updater.feed, { provider: 'generic', url: 'http://127.0.0.1:9000/feed' });
  const packaged = setup(t, { env: { QODERBOT_UPDATE_FEED: 'http://127.0.0.1:9000/feed' }, isPackaged: true });
  assert.equal(packaged.updater.feed, undefined);
  const invalid = setup(t, { env: { QODERBOT_UPDATE_FEED: 'file:///etc/passwd' }, isPackaged: false });
  assert.equal(invalid.updater.feed, undefined);
  const state = await invalid.manager.check();
  assert.equal(state.errorCode, 'UPDATE_FEED_INVALID');
  assert.deepEqual(invalid.updater.calls, []);
});

test('dev feed override forces dev update config only in unpackaged processes', async t => {
  const dev = setup(t, { env: { QODERBOT_UPDATE_FEED: 'http://127.0.0.1:9000/feed' }, isPackaged: false });
  assert.equal(dev.updater.forceDevUpdateConfig, true);
  const packaged = setup(t, { env: { QODERBOT_UPDATE_FEED: 'http://127.0.0.1:9000/feed' }, isPackaged: true });
  assert.equal(packaged.updater.forceDevUpdateConfig, undefined);
  const plain = setup(t);
  assert.equal(plain.updater.forceDevUpdateConfig, undefined);
});

test('a null check result from an inactive updater lands in UPDATE_UNAVAILABLE instead of hanging', async t => {
  const f = setup(t);
  f.updater.checkForUpdates = async () => { f.updater.calls.push('check'); return null; };
  const state = await f.manager.check();
  assert.equal(state.state, 'error');
  assert.equal(state.errorCode, 'UPDATE_UNAVAILABLE');
  f.updater.checkForUpdates = async () => { f.updater.calls.push('check'); return { updateInfo: { version: '0.2.0' } }; };
  const again = await f.manager.check();
  assert.equal(again.state, 'checking');
  assert.deepEqual(f.updater.calls, ['check', 'check']);
});

test('request and redirect guards mount and clean up on the provided updater session', async t => {
  const f = setup(t);
  assert.equal(typeof f.session.listeners.request, 'function');
  assert.equal(typeof f.session.listeners.redirect, 'function');
  assert.deepEqual(await requestThrough(f.session, 'https://api.github.com/repos/xjq/qoder-bot/releases/latest'), { cancel: false });
  f.manager.dispose();
  assert.equal(f.session.listeners.request, null);
  assert.equal(f.session.listeners.redirect, null);
  const noSession = setup(t, { session: null, updater: null });
  assert.equal((await noSession.manager.check()).errorCode, 'UPDATE_UNAVAILABLE');
});

test('unsupported platforms and missing updater report explicit errors without network activity', async t => {
  const linux = setup(t, { platform: 'linux', updater: null });
  const state = await linux.manager.check();
  assert.equal(state.errorCode, 'UPDATE_PLATFORM_UNSUPPORTED');
  const mac = setup(t, { platform: 'darwin', updater: null });
  assert.equal((await mac.manager.check()).errorCode, 'UPDATE_UNAVAILABLE');
  const broken = setup(t, { updater: null });
  assert.equal((await broken.manager.check()).errorCode, 'UPDATE_UNAVAILABLE');
});

test('darwin flows through the same state machine and installs via argument-less Squirrel quitAndInstall', async t => {
  const f = setup(t, { platform: 'darwin' });
  f.answerWith(0);
  const checking = f.manager.check();
  assert.equal(f.manager.getState().state, 'checking');
  f.updater.emit('update-available', { version: '0.2.0' });
  f.updater.emit('download-progress', { percent: 42.5 });
  assert.deepEqual(f.manager.getState(), { state: 'downloading', currentVersion: '0.1.0', version: '0.2.0', progress: 42.5, errorCode: null });
  f.updater.emit('update-downloaded', { version: '0.2.0' });
  await checking; await pause();
  assert.equal(f.manager.getState().state, 'installing');
  assert.equal(f.dialogs.length, 1);
  assert.match(f.dialogs[0].detail, /Gatekeeper/);
  assert.match(f.dialogs[0].detail, /签名/);
  assert.equal(f.dialogs[0].detail.includes('SmartScreen'), false);
  // MacUpdater.quitAndInstall() takes no arguments; silent/force-run flags are Windows-only.
  assert.deepEqual(f.updater.calls, ['check', ['install']]);
});

test('darwin declining the ask keeps downloaded state and settings install stays argument-less', async t => {
  const f = setup(t, { platform: 'darwin' });
  f.answerWith(1);
  await f.manager.check();
  f.updater.emit('update-downloaded', { version: '0.2.0' });
  await pause();
  assert.equal(f.manager.getState().state, 'downloaded');
  assert.deepEqual(f.updater.calls, ['check']);
  assert.equal(f.manager.execute('installUpdate').state, 'installing');
  assert.deepEqual(f.updater.calls, ['check', ['install']]);
});

test('darwin keeps the sha512 fail-closed contract and the pinned-host redirect guard', async t => {
  const f = setup(t, { platform: 'darwin' });
  await f.manager.check();
  f.updater.emit('update-available', { version: '0.2.0' });
  f.updater.emit('error', new Error('sha512 checksum mismatch SYNTHETIC_DETAIL'));
  assert.equal(f.manager.getState().errorCode, 'UPDATE_CHECKSUM_MISMATCH');
  assert.equal(JSON.stringify(f.manager.getState()).includes('SYNTHETIC'), false);
  assert.throws(() => f.manager.execute('installUpdate'), { code: 'INVALID_INPUT' });
  await f.manager.check();
  f.session.listeners.redirect({ redirectURL: 'https://evil.example/asset' });
  assert.equal(f.manager.getState().errorCode, 'UPDATE_REDIRECT_BLOCKED');
  assert.deepEqual(await requestThrough(f.session, 'https://github.com/xjq/qoder-bot/releases/latest'), { cancel: true });
  assert.deepEqual(await requestThrough(f.session, 'https://objects.githubusercontent.com/asset'), { cancel: true });
});

test('duplicate checks while busy are ignored and dispose detaches every listener', async t => {
  const f = setup(t);
  let release;
  f.updater.checkForUpdates = () => { f.updater.calls.push('check'); return new Promise(resolve => { release = resolve; }); };
  const first = f.manager.check();
  await f.manager.check();
  assert.deepEqual(f.updater.calls, ['check']);
  release(); await first;
  const redirect = f.session.listeners.redirect;
  f.manager.dispose();
  const before = f.manager.getState();
  f.updater.emit('update-downloaded', { version: '9.9.9' });
  redirect({ redirectURL: 'https://evil.example/' });
  assert.deepEqual(f.manager.getState(), before);
  assert.equal(f.updater.listenerCount('update-downloaded'), 0);
  assert.equal(f.session.listeners.request, null);
  assert.equal(f.session.listeners.redirect, null);
});

test('execute only accepts the three fixed update methods', async t => {
  const f = setup(t);
  assert.throws(() => f.manager.execute('sendMessage'), { code: 'INVALID_INPUT' });
  assert.throws(() => f.manager.execute('quitAndInstall'), { code: 'INVALID_INPUT' });
  assert.equal(f.manager.execute('getUpdateState').state, 'idle');
});

test('github.com same-domain navigation redirects and the release-assets delivery host pass the guard', async t => {
  const f = setup(t);
  const checking = f.manager.check();
  // allowPrerelease=false: releases/latest 302s to the same-domain releases/tag page.
  f.session.listeners.redirect({ redirectURL: 'https://github.com/xjq/qoder-bot/releases/tag/v0.2.0' });
  assert.equal(f.manager.getState().state, 'checking');
  assert.deepEqual(await requestThrough(f.session, 'https://github.com/xjq/qoder-bot/releases/latest'), { cancel: false });
  // GitHub serves latest.yml/blockmap/exe through the release-assets delivery host.
  f.session.listeners.redirect({ redirectURL: 'https://release-assets.githubusercontent.com/asset/latest.yml' });
  assert.equal(f.manager.getState().state, 'checking');
  assert.deepEqual(await requestThrough(f.session, 'https://release-assets.githubusercontent.com/asset/latest.yml'), { cancel: false });
  assert.deepEqual(await requestThrough(f.session, 'https://github.com/xjq/qoder-bot/releases/download/v0.2.0/latest.yml'), { cancel: false });
  await checking;
});

test('lookalike and unknown hosts still fail closed after whitelist widening', async t => {
  const f = setup(t);
  await f.manager.check();
  for (const url of [
    'https://release-assets.githubusercontent.com.evil.example/asset',
    'https://evilgithub.com/xjq/qoder-bot/releases/latest',
    'https://objects.githubusercontent.com.evil.example/asset',
    'https://github.com.evil.example/xjq/qoder-bot/releases/tag/v0.2.0',
  ]) {
    assert.deepEqual(await requestThrough(f.session, url), { cancel: true }, url);
  }
  f.session.listeners.redirect({ redirectURL: 'https://github.com.evil.example/tag' });
  assert.equal(f.manager.getState().errorCode, 'UPDATE_REDIRECT_BLOCKED');
  assert.deepEqual(await requestThrough(f.session, 'https://github.com/xjq/qoder-bot/releases/latest'), { cancel: true });
});

test('feed parse errors embedding release notes XML with sha512 text are not misclassified as checksum mismatch', async t => {
  const f = setup(t);
  await f.manager.check();
  const xml = '<feed xmlns="http://www.w3.org/2005/Atom"><entry><content>发布说明：sha512 双重校验 SYNTHETIC_NOTES</content></entry></feed>';
  const error = new Error(`Cannot parse releases feed: Error: request blocked,\nXML:\n${xml}`);
  error.code = 'ERR_UPDATER_INVALID_RELEASE_FEED';
  f.updater.emit('error', error);
  assert.equal(f.manager.getState().errorCode, 'UPDATE_FEED_INVALID');
  assert.equal(JSON.stringify(f.manager.getState()).includes('SYNTHETIC'), false);
});

test('structured updater error codes take precedence over opaque message text', async t => {
  const f = setup(t);
  await f.manager.check();
  const checksum = new Error('SYNTHETIC_OPAQUE_DETAIL');
  checksum.code = 'ERR_CHECKSUM_MISMATCH';
  f.updater.emit('error', checksum);
  assert.equal(f.manager.getState().errorCode, 'UPDATE_CHECKSUM_MISMATCH');
  assert.equal(JSON.stringify(f.manager.getState()).includes('SYNTHETIC'), false);
  await f.manager.check();
  const noRelease = new Error('Unable to find latest version on GitHub (SYNTHETIC_URL), please ensure a production release exists');
  noRelease.code = 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND';
  f.updater.emit('error', noRelease);
  assert.equal(f.manager.getState().errorCode, 'UPDATE_FEED_INVALID');
});

test('text fallback matches only the first line and keeps phase rules for downloads', async t => {
  const f = setup(t);
  await f.manager.check();
  f.updater.emit('error', new Error('net::ERR_BLOCKED_BY_CLIENT\nXML:\n<content>sha512 双重校验</content>'));
  assert.equal(f.manager.getState().errorCode, 'UPDATE_CHECK_FAILED');
  await f.manager.check();
  f.updater.emit('error', new Error('Cannot parse update info file latest.yml: SYNTHETIC_DETAIL\nXML:\n<content>sha512</content>'));
  assert.equal(f.manager.getState().errorCode, 'UPDATE_FEED_INVALID');
  await f.manager.check();
  f.updater.emit('update-available', { version: '0.2.0' });
  f.updater.emit('download-progress', { percent: 10 });
  f.updater.emit('error', new Error('aborted SYNTHETIC_SOCKET_DETAIL'));
  assert.equal(f.manager.getState().errorCode, 'UPDATE_DOWNLOAD_FAILED');
});

test('check() catch preserves the redirect-blocked sticky signal instead of overwriting it', async t => {
  const f = setup(t);
  let rejectCheck;
  f.updater.checkForUpdates = () => { f.updater.calls.push('check'); return new Promise((_, reject) => { rejectCheck = reject; }); };
  const checking = f.manager.check();
  f.session.listeners.redirect({ redirectURL: 'https://evil.example/asset' });
  assert.equal(f.manager.getState().errorCode, 'UPDATE_REDIRECT_BLOCKED');
  rejectCheck(new Error('aborted SYNTHETIC_DETAIL'));
  const state = await checking;
  assert.equal(state.errorCode, 'UPDATE_REDIRECT_BLOCKED');
  assert.equal(JSON.stringify(state).includes('SYNTHETIC'), false);
  const again = f.manager.check();
  f.session.listeners.redirect({ redirectURL: 'https://evil.example/asset' });
  rejectCheck(new Error('sha512 checksum mismatch SYNTHETIC_DETAIL'));
  assert.equal((await again).errorCode, 'UPDATE_REDIRECT_BLOCKED');
});

test('dev loopback feed hosts are exempted at runtime for unpackaged builds only', async t => {
  for (const host of ['127.0.0.1:9000', 'localhost:9000', '[::1]:9000']) {
    const f = setup(t, { env: { QODERBOT_UPDATE_FEED: `http://${host}/feed` }, isPackaged: false });
    assert.deepEqual(f.updater.feed, { provider: 'generic', url: `http://${host}/feed` });
    assert.deepEqual(await requestThrough(f.session, `http://${host}/feed/latest.yml`), { cancel: false }, host);
    f.session.listeners.redirect({ redirectURL: `http://${host}/feed/app.exe` });
    assert.equal(f.manager.getState().errorCode, null);
    // Only the feed host is exempt: a 302 to an outside host still fails closed.
    f.session.listeners.redirect({ redirectURL: 'https://evil.example/asset' });
    assert.equal(f.manager.getState().errorCode, 'UPDATE_REDIRECT_BLOCKED');
    assert.deepEqual(await requestThrough(f.session, `http://${host}/feed/latest.yml`), { cancel: true }, host);
    f.manager.dispose();
  }
});

test('non-loopback dev feed overrides are rejected before any request and grant no exemption', async t => {
  for (const feed of ['http://192.168.1.5:9000/feed', 'https://updates.example.com/feed']) {
    const f = setup(t, { env: { QODERBOT_UPDATE_FEED: feed }, isPackaged: false });
    assert.equal(f.updater.feed, undefined, feed);
    assert.equal(f.updater.forceDevUpdateConfig, undefined, feed);
    const state = await f.manager.check();
    assert.equal(state.errorCode, 'UPDATE_FEED_INVALID', feed);
    assert.deepEqual(f.updater.calls, [], feed);
    assert.deepEqual(await requestThrough(f.session, `${feed}/latest.yml`), { cancel: true }, feed);
    f.manager.dispose();
  }
});

test('packaged builds never exempt loopback hosts even with a dev feed env', async t => {
  const f = setup(t, { env: { QODERBOT_UPDATE_FEED: 'http://127.0.0.1:9000/feed' }, isPackaged: true });
  assert.equal(f.updater.feed, undefined);
  assert.deepEqual(await requestThrough(f.session, 'http://127.0.0.1:9000/feed/latest.yml'), { cancel: true });
  assert.deepEqual(await requestThrough(f.session, 'https://github.com/xjq/qoder-bot/releases/latest'), { cancel: false });
});

test('dev feed override provides an on-disk config fixture for the download phase (D7)', async t => {
  const f = setup(t, { env: { QODERBOT_UPDATE_FEED: 'http://127.0.0.1:9000/feed' }, isPackaged: false });
  // The download phase (getOrCreateDownloadHelper) reads configOnDisk from disk, not clientPromise.
  assert.equal(typeof f.updater.updateConfigPath, 'string');
  assert.ok(existsSync(f.updater.updateConfigPath));
  const yaml = readFileSync(f.updater.updateConfigPath, 'utf8');
  assert.match(yaml, /^provider: generic$/m);
  assert.match(yaml, /^url: "http:\/\/127\.0\.0\.1:9000\/feed"$/m);
  assert.match(yaml, /^updaterCacheDirName: qoderbot-dev-updater$/m);
  // The fixture setter clears feed (clientPromise reset), so setFeedURL must run after the injection.
  assert.deepEqual(f.updater.feed, { provider: 'generic', url: 'http://127.0.0.1:9000/feed' });
  assert.equal(f.updater.forceDevUpdateConfig, true);
});

test('packaged and invalid dev overrides never write a config fixture or touch updateConfigPath', async t => {
  for (const overrides of [
    { env: { QODERBOT_UPDATE_FEED: 'http://127.0.0.1:9000/feed' }, isPackaged: true },
    { env: { QODERBOT_UPDATE_FEED: 'http://192.168.1.5:9000/feed' }, isPackaged: false },
    { env: { QODERBOT_UPDATE_FEED: 'file:///etc/passwd' }, isPackaged: false },
    {},
  ]) {
    const f = setup(t, overrides);
    assert.equal(f.updater.updateConfigPath, null, JSON.stringify(overrides));
    f.manager.dispose();
  }
});

test('a failing config fixture injection fails closed with UPDATE_FEED_INVALID and no requests', async t => {
  const updater = updaterFixture();
  Object.defineProperty(updater, 'updateConfigPath', {
    configurable: true,
    set() { throw new Error('EACCES SYNTHETIC_WRITE_FAILURE'); },
  });
  const session = sessionFixture();
  const manager = createUpdateManager({
    updater, session, currentVersion: '0.1.0', platform: 'win32',
    showDialog: async () => 1,
    env: { QODERBOT_UPDATE_FEED: 'http://127.0.0.1:9000/feed' }, isPackaged: false,
  });
  t.after(() => manager.dispose());
  const state = await manager.check();
  assert.equal(state.errorCode, 'UPDATE_FEED_INVALID');
  assert.equal(JSON.stringify(state).includes('SYNTHETIC'), false);
  assert.deepEqual(updater.calls, []);
  assert.equal(updater.feed, undefined);
  // No runtime exemption is granted on the failure path.
  assert.deepEqual(await requestThrough(session, 'http://127.0.0.1:9000/feed/latest.yml'), { cancel: true });
});

test('structured ENOENT errors map to UPDATE_FEED_INVALID instead of a download failure', async t => {
  const f = setup(t);
  await f.manager.check();
  f.updater.emit('update-available', { version: '0.2.0' });
  const missing = new Error("ENOENT: no such file or directory, open 'SYNTHETIC_PATH/dev-app-update.yml'");
  missing.code = 'ENOENT';
  f.updater.emit('error', missing);
  assert.equal(f.manager.getState().errorCode, 'UPDATE_FEED_INVALID');
  assert.equal(JSON.stringify(f.manager.getState()).includes('SYNTHETIC'), false);
});

test('dispose removes the temporary dev config fixture directory', async t => {
  const f = setup(t, { env: { QODERBOT_UPDATE_FEED: 'http://127.0.0.1:9000/feed' }, isPackaged: false });
  const configPath = f.updater.updateConfigPath;
  assert.ok(existsSync(configPath));
  f.manager.dispose();
  assert.equal(existsSync(configPath), false);
  assert.equal(existsSync(dirname(configPath)), false);
});