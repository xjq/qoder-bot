import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const defaultPackageDir = fileURLToPath(new URL('../node_modules/electron/', import.meta.url));
const hashPattern = /^[a-f0-9]{64}$/;

function runtimeError(code, message) {
  return Object.assign(new Error(message), { code });
}

function abortError(signal) {
  return signal?.reason?.name === 'AbortError' ? signal.reason : new DOMException('Electron runtime preparation was interrupted.', 'AbortError');
}

function checkAborted(signal) {
  if (signal?.aborted) throw abortError(signal);
}

function preserveAbort(error, signal) {
  checkAborted(signal);
  if (error?.name === 'AbortError') throw error;
}

async function officialDownload(details) {
  const { downloadArtifact } = await import('@electron/get');
  checkAborted(details.downloadOptions?.signal);
  return downloadArtifact(details);
}

async function waitForDownload(promise, signal) {
  if (!signal) return promise;
  let onAbort;
  try {
    return await new Promise((resolve, reject) => {
      onAbort = () => reject(abortError(signal));
      // Forwarding the signal cancels the downloader; observing late rejection does not.
      Promise.resolve(promise).then(resolve, reject);
      signal.addEventListener('abort', onAbort, { once: true });
      if (signal.aborted) onAbort();
    });
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

export async function extractElectronArchive(archivePath, targetDirectory, { spawnImpl = spawn, signal } = {}) {
  checkAborted(signal);
  const error = () => runtimeError('ELECTRON_RUNTIME_EXTRACT', 'Unable to extract the verified Electron runtime archive.');
  return new Promise((resolve, reject) => {
    let child;
    let aborted = false;
    const finish = failure => {
      signal?.removeEventListener('abort', onAbort);
      child.removeListener('error', onError);
      child.removeListener('close', onClose);
      if (failure) reject(failure);
      else resolve();
    };
    const onAbort = () => {
      if (aborted) return;
      aborted = true;
      // Wait for this child's close before removing files it may still be writing.
      try { child.kill('SIGTERM'); } catch { /* Still wait for close. */ }
    };
    const onError = () => {
      if (!aborted && !signal?.aborted) finish(error());
    };
    const onClose = (code, childSignal) => finish(aborted || signal?.aborted
      ? abortError(signal) : code === 0 && !childSignal ? null : error());
    try {
      child = spawnImpl('powershell.exe', [
        '-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
        "$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory($env:QODERBOT_RUNTIME_ARCHIVE, $env:QODERBOT_RUNTIME_TARGET)",
      ], {
        windowsHide: true,
        stdio: 'ignore',
        env: { ...process.env, QODERBOT_RUNTIME_ARCHIVE: archivePath, QODERBOT_RUNTIME_TARGET: targetDirectory },
      });
    } catch (failure) {
      reject(signal?.aborted ? abortError(signal) : error());
      return;
    }
    child.on('error', onError);
    child.once('close', onClose);
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) onAbort();
  });
}

async function fileSHA(path, signal) {
  checkAborted(signal);
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path, { signal })) {
    checkAborted(signal);
    hash.update(bytes);
  }
  checkAborted(signal);
  return hash.digest('hex');
}

async function regularFile(path, signal) {
  const entry = await lstat(path);
  checkAborted(signal);
  if (!entry.isFile()) throw new Error('Not a regular runtime file.');
}

function invalidCache(directory) {
  return runtimeError('ELECTRON_RUNTIME_INVALID', `Electron runtime cache is incomplete or invalid: ${directory}. It was not replaced; inspect this directory before retrying.`);
}

async function validatePayload(directory, version, signal) {
  checkAborted(signal);
  try {
    const executable = join(directory, 'electron.exe');
    await regularFile(join(directory, 'version'), signal);
    await regularFile(executable, signal);
    const actualVersion = await readFile(join(directory, 'version'), { encoding: 'utf8', signal });
    checkAborted(signal);
    if (actualVersion.trim() !== version) throw new Error('Version mismatch.');
    const entry = await lstat(executable);
    checkAborted(signal);
    if (entry.size === 0) throw new Error('Empty executable.');
    return await fileSHA(executable, signal);
  } catch (error) {
    preserveAbort(error, signal);
    throw invalidCache(directory);
  }
}

async function validCache(directory, expected, signal) {
  checkAborted(signal);
  let entry;
  try {
    entry = await lstat(directory);
    checkAborted(signal);
  } catch (error) {
    preserveAbort(error, signal);
    if (error.code === 'ENOENT') return false;
    throw invalidCache(directory);
  }
  try {
    if (!entry.isDirectory()) throw new Error('Not a runtime directory.');
    await regularFile(join(directory, 'manifest.json'), signal);
    const contents = await readFile(join(directory, 'manifest.json'), { encoding: 'utf8', signal });
    checkAborted(signal);
    const manifest = JSON.parse(contents);
    if (manifest.schemaVersion !== 1 || manifest.version !== expected.version ||
        manifest.platform !== expected.platform || manifest.arch !== expected.arch ||
        manifest.archiveSHA !== expected.archiveSHA || !hashPattern.test(manifest.exeSHA)) {
      throw new Error('Manifest mismatch.');
    }
    const exeSHA = await validatePayload(directory, expected.version, signal);
    checkAborted(signal);
    if (exeSHA !== manifest.exeSHA) throw new Error('Executable checksum mismatch.');
    return true;
  } catch (error) {
    preserveAbort(error, signal);
    throw invalidCache(directory);
  }
}

export async function ensureElectronRuntime({
  platform = process.platform,
  arch = process.arch,
  localAppData = process.env.LOCALAPPDATA,
  electronPackageDir = defaultPackageDir,
  downloadArtifact = officialDownload,
  extractArchive = extractElectronArchive,
  signal,
} = {}) {
  checkAborted(signal);
  if (platform !== 'win32') return resolve(require(resolve(electronPackageDir)));
  if (typeof localAppData !== 'string' || !isAbsolute(localAppData)) {
    throw runtimeError('ELECTRON_RUNTIME_LOCATION', 'Windows Electron requires an absolute LOCALAPPDATA application cache directory.');
  }
  let version;
  let checksums;
  try {
    const packageContents = await readFile(join(electronPackageDir, 'package.json'), { encoding: 'utf8', signal });
    checkAborted(signal);
    ({ version } = JSON.parse(packageContents));
    const checksumContents = await readFile(join(electronPackageDir, 'checksums.json'), { encoding: 'utf8', signal });
    checkAborted(signal);
    checksums = JSON.parse(checksumContents);
  } catch (error) {
    preserveAbort(error, signal);
    throw runtimeError('ELECTRON_RUNTIME_PACKAGE', 'Unable to read the installed Electron version and release checksums.');
  }
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version) ||
      !['x64', 'arm64', 'ia32'].includes(arch)) {
    throw runtimeError('ELECTRON_RUNTIME_PACKAGE', 'The installed Electron version or Windows architecture is invalid.');
  }
  const artifact = `electron-v${version}-win32-${arch}.zip`;
  const archiveSHA = checksums?.[artifact];
  if (typeof archiveSHA !== 'string' || !hashPattern.test(archiveSHA)) {
    throw runtimeError('ELECTRON_RUNTIME_CHECKSUM', 'The installed Electron package has no exact SHA256 for this Windows artifact.');
  }
  const expected = { version, platform: 'win32', arch, archiveSHA };
  const cacheParent = resolve(localAppData, 'QoderBot', 'runtime');
  const directory = join(cacheParent, `electron-${version}-win32-${arch}`);
  const executable = join(directory, 'electron.exe');
  const cached = await validCache(directory, expected, signal);
  checkAborted(signal);
  if (cached) return executable;
  await mkdir(cacheParent, { recursive: true });
  checkAborted(signal);
  const staging = await mkdtemp(join(cacheParent, `.electron-${version}-win32-${arch}-`));
  try {
    checkAborted(signal);
    let archive;
    try {
      const details = { version, artifactName: 'electron', platform: 'win32', arch, checksums };
      if (signal) details.downloadOptions = { signal };
      archive = await waitForDownload(downloadArtifact(details), signal);
      checkAborted(signal);
    } catch (error) {
      preserveAbort(error, signal);
      throw runtimeError('ELECTRON_RUNTIME_DOWNLOAD', 'Unable to obtain the official Electron runtime archive.');
    }
    const downloadedSHA = await fileSHA(archive, signal);
    checkAborted(signal);
    if (downloadedSHA !== archiveSHA) {
      throw runtimeError('ELECTRON_RUNTIME_CHECKSUM', 'Electron runtime archive SHA256 does not match the installed release checksum.');
    }
    try {
      // Wait for extraction to stop before removing staging.
      await extractArchive(archive, staging, { signal });
      checkAborted(signal);
    } catch (error) {
      preserveAbort(error, signal);
      throw runtimeError('ELECTRON_RUNTIME_EXTRACT', 'Unable to extract the verified Electron runtime archive.');
    }
    const exeSHA = await validatePayload(staging, version, signal);
    checkAborted(signal);
    await writeFile(join(staging, 'manifest.json'), JSON.stringify({ schemaVersion: 1, ...expected, exeSHA }, null, 2) + '\n', { flag: 'wx', signal });
    checkAborted(signal);
    // Another preparation may have finished while we were downloading/extracting.
    const winner = await validCache(directory, expected, signal);
    checkAborted(signal);
    if (winner) return executable;
    try {
      // On Windows rename cannot replace an existing directory; the winner is complete.
      await rename(staging, directory);
      checkAborted(signal);
    } catch (error) {
      preserveAbort(error, signal);
      const winner = await validCache(directory, expected, signal);
      checkAborted(signal);
      if (winner) return executable;
      throw runtimeError('ELECTRON_RUNTIME_PUBLISH', 'Unable to atomically publish the verified Electron runtime cache.');
    }
    return executable;
  } finally {
    // Never repair/remove a fixed cache, a download cache, or another caller's staging.
    await rm(staging, { recursive: true, force: true });
  }
}
