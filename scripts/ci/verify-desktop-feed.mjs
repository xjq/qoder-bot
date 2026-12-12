#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 校验 electron-builder 产出的更新 feed（latest.yml / latest-mac.yml）与目标安装/压缩包的一致性。
 * 跨平台使用 Node crypto 计算 sha512（base64），避免 macOS BSD base64 与 GNU base64 参数差异。
 */
export function verifyDesktopFeed({
  dir,
  feed,
  ext,
  expectedVersion = '',
  requireSingleArtifact = true,
}) {
  if (!dir) throw new Error('missing --dir');
  if (!feed) throw new Error('missing --feed');
  if (!ext) throw new Error('missing --ext');

  const absDir = resolve(dir);
  const normalizedExt = ext.startsWith('.') ? ext : `.${ext}`;

  let singleArtifact = null;
  if (requireSingleArtifact) {
    const entries = readdirSync(absDir, { withFileTypes: true })
      .filter(d => d.isFile() && d.name.endsWith(normalizedExt))
      .map(d => d.name);
    if (entries.length === 0) {
      throw new Error(`no ${normalizedExt} artifact found in ${dir}`);
    }
    if (entries.length !== 1) {
      throw new Error(`expected exactly one ${normalizedExt} artifact in ${dir}, found ${entries.length}`);
    }
    singleArtifact = entries[0];
  }

  const feedPath = join(absDir, feed);
  if (!existsSync(feedPath)) {
    throw new Error(`${feed} missing in ${dir}`);
  }

  const yml = readFileSync(feedPath, 'utf8').replace(/\r\n/g, '\n');
  const versionMatch = yml.match(/^version:\s*(\S+)\s*$/m);
  if (!versionMatch) {
    throw new Error(`${feed} has no version field`);
  }
  const ymlVersion = versionMatch[1];

  const pathMatch = yml.match(/^path:\s*(.+?)\s*$/m);
  if (!pathMatch) {
    throw new Error(`${feed} has no path field`);
  }
  const ymlPath = pathMatch[1].trim();

  const shaMatch = yml.match(/^sha512:\s*(\S+)\s*$/m);
  if (!shaMatch) {
    throw new Error(`${feed} has no sha512 field`);
  }
  const ymlSha512 = shaMatch[1];

  if (expectedVersion && ymlVersion !== expectedVersion) {
    throw new Error(`${feed} version ${ymlVersion} != expected version ${expectedVersion}`);
  }

  if (singleArtifact && ymlPath !== singleArtifact) {
    throw new Error(`${feed} path ${ymlPath} != artifact name ${singleArtifact}`);
  }

  const artifactPath = join(absDir, ymlPath);
  if (!existsSync(artifactPath)) {
    throw new Error(`artifact ${ymlPath} missing in ${dir}`);
  }

  const actualSha512 = createHash('sha512').update(readFileSync(artifactPath)).digest('base64');
  if (ymlSha512 !== actualSha512) {
    throw new Error(`${feed} sha512 does not match artifact hash`);
  }

  return {
    feed,
    version: ymlVersion,
    path: ymlPath,
    sha512: actualSha512,
  };
}

function parseArgs(argv) {
  const opts = {
    dir: '',
    feed: '',
    ext: '',
    expectedVersion: '',
    requireSingleArtifact: true,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dir') opts.dir = argv[++i] || '';
    else if (arg === '--feed') opts.feed = argv[++i] || '';
    else if (arg === '--ext') opts.ext = argv[++i] || '';
    else if (arg === '--expected-version') opts.expectedVersion = argv[++i] || '';
    else if (arg === '--tag') opts.expectedVersion = (argv[++i] || '').replace(/^v/, '');
    else if (arg === '--allow-multiple') opts.requireSingleArtifact = false;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return opts;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    const res = verifyDesktopFeed(opts);
    console.log(`${res.feed} verified: version=${res.version} path=${res.path} sha512 OK`);
  } catch (err) {
    console.error(`::error::${err.message}`);
    process.exit(1);
  }
}
