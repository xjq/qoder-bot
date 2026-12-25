#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FORMAL_TAG_RE = /^v\d+\.\d+\.\d+$/;
const ANY_RELEASE_TAG_RE = /^v\d+\.\d+\.\d+(-rc\.\d+|-beta\.\d+)?$/;
const MERGE_PR_SUBJECT_RE = /^Merge pull request #(\d+) from [^/]+\/(\S+)/;

function isArchiveBranch(headRef) {
  return headRef.startsWith('docs/archive-') || headRef.startsWith('chore/archive-');
}

export function findLatestReleaseTag(tags, { includePrerelease = false } = {}) {
  const re = includePrerelease ? ANY_RELEASE_TAG_RE : FORMAL_TAG_RE;
  for (const raw of tags || []) {
    const tag = String(raw || '').trim();
    if (tag && re.test(tag)) return tag;
  }
  return '';
}

export function parseMergedPrCommits(records, { excludeArchive = true } = {}) {
  const seen = new Set();
  const prs = [];
  const excludedPrs = [];

  for (const record of records || []) {
    const subject = String(record.subject || '').trim();
    const match = MERGE_PR_SUBJECT_RE.exec(subject);
    if (!match) continue;

    const number = Number(match[1]);
    if (!Number.isInteger(number) || seen.has(number)) continue;
    seen.add(number);

    const headRef = match[2];
    const bodyLines = String(record.body || '')
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    const item = {
      number,
      headRef,
      title: bodyLines[0] || '',
      sha: String(record.sha || '').trim(),
    };

    if (excludeArchive && isArchiveBranch(headRef)) {
      excludedPrs.push(item);
    } else {
      prs.push(item);
    }
  }

  return { prs, excludedPrs };
}

function readGitTags(rootDir, ref) {
  const out = execFileSync('git', ['tag', '--merged', ref, '--list', 'v*', '--sort=-v:refname'], {
    cwd: rootDir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  return out ? out.split(/\r?\n/).filter(Boolean) : [];
}

function readGitMergeCommits(rootDir, range) {
  const out = execFileSync('git', ['log', range, '--merges', '--format=%H%x1f%s%x1f%b%x1e'], {
    cwd: rootDir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (!out.trim()) return [];
  return out
    .split('\x1e')
    .map((entry) => entry.replace(/^\r?\n+/, ''))
    .filter(Boolean)
    .map((entry) => {
      const [sha = '', subject = '', body = ''] = entry.split('\x1f');
      return { sha: sha.trim(), subject: subject.trim(), body };
    });
}

export function checkReleasePrCount({
  rootDir = process.cwd(),
  min = 3,
  ref = 'HEAD',
  fromTag = '',
  includePrerelease = false,
  excludeArchive = true,
  tags = null,
  mergeCommits = null,
} = {}) {
  if (!Number.isInteger(min) || min <= 0) {
    throw new Error(`Invalid min PR count: ${min} (expected a positive integer)`);
  }

  const root = path.resolve(rootDir);
  const resolvedTags = tags !== null ? tags : readGitTags(root, ref);
  const prevTag = fromTag ? String(fromTag).trim() : findLatestReleaseTag(resolvedTags, { includePrerelease });
  const range = prevTag ? `${prevTag}..${ref}` : ref;
  const records = mergeCommits !== null ? mergeCommits : readGitMergeCommits(root, range);
  const { prs, excludedPrs } = parseMergedPrCommits(records, { excludeArchive });

  const count = prs.length;
  const remaining = Math.max(0, min - count);

  return {
    ok: count >= min,
    min,
    count,
    remaining,
    prevTag,
    ref,
    range,
    excludeArchive,
    prs,
    excludedPrs,
  };
}

function parseCliArgs(argv) {
  const opts = {
    rootDir: process.cwd(),
    min: 3,
    ref: 'HEAD',
    fromTag: '',
    includePrerelease: false,
    excludeArchive: true,
    json: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--min') {
      const raw = argv[++i];
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new Error(`Invalid --min value: ${raw}`);
      }
      opts.min = parsed;
    } else if (arg === '--ref') {
      opts.ref = argv[++i] || '';
      if (!opts.ref) throw new Error('Missing value for --ref');
    } else if (arg === '--from-tag') {
      opts.fromTag = argv[++i] || '';
      if (!opts.fromTag) throw new Error('Missing value for --from-tag');
    } else if (arg === '--root') {
      opts.rootDir = argv[++i] || '';
      if (!opts.rootDir) throw new Error('Missing value for --root');
    } else if (arg === '--include-archive') {
      opts.excludeArchive = false;
    } else if (arg === '--include-prerelease') {
      opts.includePrerelease = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return opts;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const opts = parseCliArgs(process.argv.slice(2));
    const result = checkReleasePrCount(opts);
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } else {
      const status = result.ok ? 'PASSED' : 'SKIP';
      const prList = result.prs.map((pr) => `#${pr.number}`).join(', ') || 'none';
      const baseline = result.prevTag || '<none>';
      console.log(
        `Release PR count gate ${status}: ${result.count}/${result.min} merged PR(s) in ${baseline}..${result.ref} (prs: ${prList}, excludedArchive=${result.excludedPrs.length})`
      );
    }
    process.exit(result.ok ? 0 : 1);
  } catch (err) {
    console.error(`Release PR count gate ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(2);
  }
}
