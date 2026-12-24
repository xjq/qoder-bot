// Android-only native adapters for the update controller (D407, Issue #27; source chain
// reworked by Issue #56 to github.com Releases downloads, bypassing api.github.com
// anonymous REST rate limits). This file implements the injected ports plus assembly.
// Android-only native calls stay inside port invocations, which the UI layer only reaches
// on Platform.OS === 'android' (iOS shared layer: zero behavior change).
import { fetch as expoFetch } from 'expo/fetch';
import { File, Paths } from 'expo-file-system';
import * as Application from 'expo-application';
import * as IntentLauncher from 'expo-intent-launcher';
import {
  AppUpdateController,
  isAllowedRedirectUrl,
  isPinnedLatestUrl,
  type AppUpdateConfig,
  type AppUpdatePorts,
  type UpdateRequestOptions,
} from './app-update';

// D406 (#26) milestone A public release signing certificate SHA-256 fingerprint.
// Public info, not a secret; anchored in .github/actions/build-android/action.yml (used by package-android.yml & release.yml).
// No dev pin override or test-signing bypass exists by design (fail-closed).
export const RELEASE_CERT_SHA256_PIN = '37c177ca522a5629944636723d12795e017691699fa321602f1ae78f52db01d2';

// Max 5 request hops total (first request + up to 4 followed redirects).
const MAX_HOPS = 5;
// fetchJson body cap: the manifest/feed JSON is tiny; the cap guards against memory abuse.
const MAX_JSON_BYTES = 10 * 1024 * 1024;

function urlForbidden(): Error {
  return Object.assign(new Error('update url forbidden'), { code: 'UPDATE_URL_FORBIDDEN' });
}

interface HopResponse {
  status: number;
  headers: { get(name: string): string | null };
  body: ReadableStream<Uint8Array> | null;
}

function resolveLocation(response: HopResponse, currentUrl: string): string | null {
  const location = response.headers.get('Location');
  if (location === null || location.trim() === '') return null;
  try {
    return new URL(location, currentUrl).href;
  } catch {
    return null;
  }
}

// expo/fetch redirect:'manual' loop. Every request URL (first hop and each redirect
// target) is guarded BEFORE the request; a rejected URL throws UPDATE_URL_FORBIDDEN
// with zero further requests. Relative Location values resolve against the current hop.
async function guardedRequest(
  url: string,
  headers: Record<string, string>,
  guard: (url: string) => boolean,
): Promise<HopResponse> {
  let current = url;
  for (let hop = 0; hop < MAX_HOPS; hop += 1) {
    if (!guard(current)) throw urlForbidden();
    const response = await expoFetch(current, { redirect: 'manual', headers });
    if (response.status >= 300 && response.status < 400) {
      const location = resolveLocation(response, current);
      if (location === null) throw new Error('redirect response without a valid Location header');
      current = location;
      continue;
    }
    return response;
  }
  throw new Error('update request exceeded the redirect hop limit');
}

async function readCapped(response: HopResponse, limit: number): Promise<Uint8Array> {
  const body = response.body;
  if (body === null) throw new Error('update response has no body');
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value === undefined) continue;
      total += value.byteLength;
      if (total > limit) throw new Error('update response exceeds the size limit');
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

function statusError(message: string, status: number): Error {
  return Object.assign(new Error(message), { status });
}

// Issue #56 hop 1: single manual-redirect request to the pinned releases/latest URL.
// Reads the Location without following it (the controller validates the pinned tag
// regex). 404 (no release) and 200 (no tag redirect) resolve to null; other statuses
// throw with `status` for diagnostics. First hop is guarded before any request.
async function resolveLatestTag(url: string): Promise<string | null> {
  if (!isPinnedLatestUrl(url)) throw urlForbidden();
  const response = await expoFetch(url, { redirect: 'manual' });
  if (response.status === 404 || response.status === 200) return null;
  if (response.status >= 300 && response.status < 400) {
    const location = resolveLocation(response, url);
    if (location === null) throw new Error('redirect response without a valid Location header');
    return location;
  }
  throw statusError(`update request failed with status ${response.status}`, response.status);
}

async function fetchJson(url: string, options?: UpdateRequestOptions): Promise<unknown> {
  const response = await guardedRequest(url, { ...options?.headers }, isAllowedRedirectUrl);
  if (response.status !== 200) throw statusError(`update request failed with status ${response.status}`, response.status);
  const bytes = await readCapped(response, MAX_JSON_BYTES);
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function download(
  url: string,
  destPath: string,
  guard: (url: string) => boolean,
  options?: UpdateRequestOptions,
): Promise<void> {
  // The controller passes Accept: application/octet-stream on the first hop; headers
  // are kept verbatim on every hop (harmless on github.com download URLs, required for
  // legacy api.github.com asset URLs to return binary, not JSON).
  const response = await guardedRequest(url, { ...options?.headers }, guard);
  if (response.status !== 200) throw statusError(`update download failed with status ${response.status}`, response.status);
  const body = response.body;
  if (body === null) throw new Error('update download response has no body');
  // Partial-file cleanup on failure is the controller's job (cleanup port).
  await body.pipeTo(new File(destPath).writableStream());
}

async function hashFile(path: string): Promise<string> {
  // Native 64KB streaming SHA-256, lowercase hex; no whole-file base64 read.
  return new File(path).digest('SHA-256');
}

async function apkCertSha256(path: string): Promise<string> {
  // Lazy require: the local module is Android-only; loading it on iOS must not throw.
  const nativeModule = require('../../modules/qoderbot-apk-cert').default as {
    apkCertSha256(path: string): Promise<string>;
  };
  return nativeModule.apkCertSha256(path);
}

async function installApk(path: string): Promise<void> {
  // expo-file-system's own FileProvider covers cache-path; no custom provider.
  const contentUri = new File(path).contentUri;
  // Resolve = handoff to the system installer, not the install result. No pre-emptive
  // canRequestPackageInstalls check: the system installer guides unknown-sources consent.
  await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
    data: contentUri,
    type: 'application/vnd.android.package-archive',
    flags: 1 /* FLAG_GRANT_READ_URI_PERMISSION */ | 0x10000000 /* FLAG_ACTIVITY_NEW_TASK */,
  });
}

async function deleteFile(path: string): Promise<void> {
  try {
    const file = new File(path);
    if (file.exists) file.delete();
  } catch {
    // Missing or undeletable file must never throw (frozen port contract).
  }
}

export function createAppUpdatePorts(): AppUpdatePorts {
  return { resolveLatestTag, fetchJson, download, hashFile, apkCertSha256, installApk, deleteFile };
}

export function createAppUpdateConfig(): AppUpdateConfig {
  return {
    // Positive-safe-integer validation is the frozen controller constructor's job.
    localVersionCode: Number(Application.nativeBuildVersion),
    releaseCertSha256Pin: RELEASE_CERT_SHA256_PIN,
    cacheDirectory: Paths.cache.uri,
  };
}

export function createAppUpdateController(): AppUpdateController {
  return new AppUpdateController(createAppUpdateConfig(), createAppUpdatePorts());
}