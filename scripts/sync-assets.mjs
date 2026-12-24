#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 四端共享品牌资产的权威源（assets/）到各端打包目标的映射。
 * 修改资产时请仅编辑 assets/ 下的权威源，再运行 `node scripts/sync-assets.mjs`。
 */
export const ASSET_SYNC_MAP = Object.freeze([
  Object.freeze({
    source: 'assets/brand/icon.svg',
    targets: Object.freeze(['web/src/assets/favicon.svg']),
  }),
  Object.freeze({
    source: 'assets/brand/icon.png',
    targets: Object.freeze([
      'web/src/assets/icon.png',
      'desktop/assets/icon.png',
      'mobile/assets/icon.png',
    ]),
  }),
  Object.freeze({
    source: 'assets/brand/icon.icns',
    targets: Object.freeze(['desktop/assets/icon.icns']),
  }),
]);

/**
 * 暂未同步到各端运行时、但属于统一权威源且必须完整存在的品牌资产。
 */
export const STANDALONE_BRAND_ASSETS = Object.freeze([
  'assets/brand/mascot-blink.svg',
]);

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function normalizeForCompare(relPath, buffer) {
  if (relPath.toLowerCase().endsWith('.svg')) {
    return Buffer.from(buffer.toString('utf8').replace(/\r\n/g, '\n'), 'utf8');
  }
  return buffer;
}

export function syncAssets({
  rootDir = process.cwd(),
  check = false,
  entries = ASSET_SYNC_MAP,
  standalone = STANDALONE_BRAND_ASSETS,
} = {}) {
  const root = path.resolve(rootDir);
  const errors = [];
  const updated = [];
  const upToDate = [];
  const checkedSources = [];

  for (const relSource of standalone) {
    const absSource = path.join(root, relSource);
    if (!existsSync(absSource)) {
      errors.push(`[missing-source] ${relSource} 不存在`);
      continue;
    }
    const buf = readFileSync(absSource);
    if (buf.length === 0) {
      errors.push(`[empty-source] ${relSource} 为空文件`);
      continue;
    }
    checkedSources.push({ path: relSource, sha256: sha256(buf), bytes: buf.length });
  }

  for (const entry of entries) {
    const absSource = path.join(root, entry.source);
    if (!existsSync(absSource)) {
      errors.push(`[missing-source] ${entry.source} 不存在`);
      continue;
    }
    const sourceBuf = readFileSync(absSource);
    if (sourceBuf.length === 0) {
      errors.push(`[empty-source] ${entry.source} 为空文件`);
      continue;
    }
    const sourceCmp = normalizeForCompare(entry.source, sourceBuf);
    const sourceHash = sha256(sourceCmp);
    checkedSources.push({ path: entry.source, sha256: sourceHash, bytes: sourceBuf.length });

    for (const relTarget of entry.targets) {
      const absTarget = path.join(root, relTarget);
      if (existsSync(absTarget)) {
        const targetBuf = readFileSync(absTarget);
        const targetCmp = normalizeForCompare(relTarget, targetBuf);
        if (Buffer.compare(sourceCmp, targetCmp) === 0) {
          upToDate.push(relTarget);
          continue;
        }
        if (check) {
          errors.push(
            `[drifted-target] ${relTarget} 与权威源 ${entry.source} 不一致（source=${sourceHash.slice(0, 12)} target=${sha256(targetCmp).slice(0, 12)}）；请运行 node scripts/sync-assets.mjs`
          );
          continue;
        }
      } else if (check) {
        errors.push(
          `[missing-target] ${relTarget} 缺失（应由 ${entry.source} 同步）；请运行 node scripts/sync-assets.mjs`
        );
        continue;
      }

      mkdirSync(path.dirname(absTarget), { recursive: true });
      writeFileSync(absTarget, sourceBuf);
      updated.push(relTarget);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    updated,
    upToDate,
    checkedSources,
  };
}

function parseCliArgs(argv) {
  const opts = { rootDir: process.cwd(), check: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check') {
      opts.check = true;
    } else if (arg === '--root' && argv[i + 1]) {
      opts.rootDir = argv[++i];
    }
  }
  return opts;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const opts = parseCliArgs(process.argv.slice(2));
  const result = syncAssets(opts);
  if (!result.ok) {
    console.error(`Asset ${opts.check ? 'check' : 'sync'} FAILED:`);
    for (const err of result.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
  if (opts.check) {
    console.log(
      `Asset check PASSED (sources=${result.checkedSources.length}, targets=${result.upToDate.length})`
    );
  } else {
    console.log(
      `Asset sync DONE (sources=${result.checkedSources.length}, updated=${result.updated.length}, upToDate=${result.upToDate.length})`
    );
    for (const target of result.updated) {
      console.log(`  updated: ${target}`);
    }
  }
}
