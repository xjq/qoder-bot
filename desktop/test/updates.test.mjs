import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createUpdateManager } from '../src/updates.mjs';

const pause = () => new Promise(resolve => setImmediate(resolve));
function updaterFixture() {
  const updater = new EventEmitter();
  updater.calls = [];
  updater.checkForUpdates = async () => { updater.calls.push('check'); return { updateInfo: { version: '0.2.0' } }; };
  updater.quitAndInstall = (...args) => { updater.calls.push(['install', ...args]); };
  updater.setFeedURL = feed => { updater.feed = feed; };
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

test('non-Windows platforms and missing updater report explicit errors without network activity', async t => {
  const mac = setup(t, { platform: 'darwin', updater: null });
  const state = await mac.manager.check();
  assert.equal(state.errorCode, 'UPDATE_PLATFORM_UNSUPPORTED');
  const broken = setup(t, { updater: null });
  assert.equal((await broken.manager.check()).errorCode, 'UPDATE_UNAVAILABLE');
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