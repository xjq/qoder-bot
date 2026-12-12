import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const TAG_RE = /^v(\d+\.\d+\.\d+(-rc\.\d+|-beta\.\d+)?)$/;
const PRERELEASE_RE = /-(rc|beta)\.\d+$/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const REF_LINK_RE = /^\[[^\]]+\]:\s+https?:\/\//;

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function isValidIsoDate(value) {
  const m = ISO_DATE_RE.exec(value);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() + 1 === month && dt.getUTCDate() === day;
}

export function normalizeReleaseNotes(text) {
  return String(text ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
}

export function extractChangelogEntry(changelogText, tag, { repo = 'xjq/qoder-bot' } = {}) {
  const tagMatch = TAG_RE.exec(tag);
  if (!tagMatch) {
    throw new Error(`Invalid tag format: ${tag} (expected vX.Y.Z, optionally -rc.N or -beta.N)`);
  }
  const version = tagMatch[1];
  const prerelease = PRERELEASE_RE.test(version);
  const lines = String(changelogText ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const headingRe = new RegExp(`^## \\[${escapeRegExp(version)}\\] - (\\S+)\\s*$`);

  const matches = [];
  for (let i = 0; i < lines.length; i++) {
    const m = headingRe.exec(lines[i]);
    if (m) matches.push({ index: i, date: m[1] });
  }

  if (matches.length > 1) {
    throw new Error(`Duplicate CHANGELOG.md entry found for version ${version}`);
  }

  if (matches.length === 0) {
    if (!prerelease) {
      throw new Error(`CHANGELOG.md entry missing for release version ${version} (expected heading "## [${version}] - YYYY-MM-DD")`);
    }
    return {
      version,
      prerelease: true,
      date: null,
      fromChangelog: false,
      body: `预发布测试版本 ${tag}，正式变更说明将在对应正式版本发布时同步至 CHANGELOG.md。`,
    };
  }

  const { index: headingIdx, date } = matches[0];
  if (!isValidIsoDate(date)) {
    throw new Error(`Invalid date "${date}" in CHANGELOG.md entry for version ${version} (expected YYYY-MM-DD)`);
  }

  const section = [];
  for (let i = headingIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^##\s/.test(line)) break;
    if (REF_LINK_RE.test(line)) break;
    section.push(line);
  }

  const body = section.join('\n').trim().replace(/(?:\n+---)+\s*$/, '').trim();
  if (!body) {
    throw new Error(`CHANGELOG.md entry for version ${version} is empty`);
  }

  const refRe = new RegExp(`^\\[${escapeRegExp(version)}\\]:\\s*(\\S+)\\s*$`);
  const expectedUrl = `https://github.com/${repo}/releases/tag/${tag}`;
  for (const line of lines) {
    const refMatch = refRe.exec(line);
    if (refMatch && refMatch[1] !== expectedUrl) {
      throw new Error(`CHANGELOG.md reference link for [${version}] is "${refMatch[1]}", expected "${expectedUrl}"`);
    }
  }

  return {
    version,
    prerelease,
    date,
    fromChangelog: true,
    body,
  };
}

function parseArgs(argv) {
  const opts = { changelog: 'CHANGELOG.md', repo: process.env.GITHUB_REPOSITORY || 'xjq/qoder-bot', tag: process.env.TAG || '', out: '' };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--tag') opts.tag = argv[++i] ?? '';
    else if (arg === '--changelog') opts.changelog = argv[++i] ?? '';
    else if (arg === '--out') opts.out = argv[++i] ?? '';
    else if (arg === '--repo') opts.repo = argv[++i] ?? '';
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (!opts.tag) throw new Error('Missing required --tag argument');
    const content = readFileSync(opts.changelog, 'utf8');
    const result = extractChangelogEntry(content, opts.tag, { repo: opts.repo });
    const output = `${result.body}\n`;
    if (opts.out) {
      writeFileSync(opts.out, output, 'utf8');
      const sha256 = createHash('sha256').update(output, 'utf8').digest('hex');
      console.log(`CHANGELOG extracted: version=${result.version} prerelease=${result.prerelease} fromChangelog=${result.fromChangelog} sha256=${sha256}`);
    } else {
      process.stdout.write(output);
    }
  } catch (err) {
    console.error(`::error::${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
