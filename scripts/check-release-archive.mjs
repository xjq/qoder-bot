#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isArchiveBranch, parsePrSubject } from './check-release-pr-count.mjs';

const PLAN_ID_RE = /\b([ACDU]\d{3})\b/;
const MERGED_STATUS_RE = /(已合入|部分合入|已实施合入|实施已合入|里程碑[^\n]{0,12}已[^\n]{0,6}合入)/;
const CLOSED_NON_MERGE_STATUS_RE = /(已关闭|Not planned|NOT_PLANNED|Duplicate|DUPLICATE|已废弃)/i;

function walkMarkdownFiles(dir) {
  if (!existsSync(dir)) return [];
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkMarkdownFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      results.push(full);
    }
  }
  return results;
}

function stripFencedCodeBlocks(markdown) {
  const lines = markdown.split(/\r?\n/);
  const kept = [];
  let inFence = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      kept.push('');
      continue;
    }
    kept.push(inFence ? '' : line);
  }
  return kept.join('\n');
}

function extractMarkdownLinks(markdown) {
  const cleaned = stripFencedCodeBlocks(markdown);
  const links = [];
  const re = /(?<!!)\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  let match;
  while ((match = re.exec(cleaned)) !== null) {
    links.push(match[1]);
  }
  return links;
}

function extractPlanIdFromFilename(filename) {
  const m = path.basename(filename).match(/^\d{4}-\d{2}-\d{2}-([ACDU]\d{3})-/);
  return m ? m[1] : null;
}

function extractPlanMeta(filePath, content) {
  const headLines = content.split(/\r?\n/).slice(0, 20);
  const statusLine = headLines.find((line) => /^\s*(?:-\s*)?状态[：:]/.test(line)) || '';
  const issueNumbers = [];
  for (const line of headLines) {
    if (!/Issue[：:]/i.test(line)) continue;
    for (const m of line.matchAll(/(?:\/issues\/|#)(\d+)/g)) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && !issueNumbers.includes(n)) issueNumbers.push(n);
    }
  }
  return {
    filePath,
    planId: extractPlanIdFromFilename(filePath),
    statusLine: statusLine.trim(),
    issueNumbers,
  };
}

function fetchClosedIssuesViaGh(rootDir, repo) {
  const args = ['issue', 'list', '--state', 'closed', '--limit', '200', '--json', 'number,title,state,stateReason'];
  if (repo) args.push('--repo', repo);
  const out = execFileSync('gh', args, { cwd: rootDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return JSON.parse(out);
}

/**
 * 从主干第一父链的提交标题中收集非归档 PR 的编号。
 * 合并提交带分支名，可直接排除归档 PR；单提交合入的 PR 不带分支名，
 * 一律先收集，归档判断留到通过 gh 读到 headRefName 之后。
 */
export function collectMergedPrNumbers(subjects) {
  const prNumbers = [];
  for (const line of subjects || []) {
    const parsed = parsePrSubject(line);
    if (!parsed || !Number.isInteger(parsed.number)) continue;
    if (parsed.headRef && isArchiveBranch(parsed.headRef)) continue;
    if (!prNumbers.includes(parsed.number)) prNumbers.push(parsed.number);
  }
  return prNumbers;
}

function fetchMergedPrsSincePrevTagViaGh(rootDir, repo) {
  let prevTag = '';
  try {
    const tagsOut = execFileSync('git', ['tag', '--list', 'v*', '--sort=-v:refname'], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
    const headSha = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
    const tags = tagsOut ? tagsOut.split(/\r?\n/).filter(Boolean) : [];
    for (const tag of tags) {
      const tagSha = execFileSync('git', ['rev-list', '-n', '1', tag], {
        cwd: rootDir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
      if (tagSha !== headSha) {
        prevTag = tag;
        break;
      }
    }
  } catch {
    return [];
  }
  if (!prevTag) return [];

  let logOut = '';
  try {
    // 只取主干第一父链：同时覆盖合并提交的 PR 与单提交合入（标题以 "(#N)" 结尾）的 PR。
    logOut = execFileSync('git', ['log', `${prevTag}..HEAD`, '--first-parent', '--format=%s'], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch {
    return [];
  }
  if (!logOut) return [];

  const prNumbers = collectMergedPrNumbers(logOut.split(/\r?\n/));
  if (prNumbers.length === 0) return [];

  const mergedPrs = [];
  for (const prNumber of prNumbers) {
    const args = ['pr', 'view', String(prNumber), '--json', 'number,title,headRefName,closingIssuesReferences'];
    if (repo) args.push('--repo', repo);
    const out = execFileSync('gh', args, { cwd: rootDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const data = JSON.parse(out);
    mergedPrs.push({
      number: data.number,
      title: data.title,
      headRefName: data.headRefName || '',
      closingIssues: (data.closingIssuesReferences || []).map((x) => x.number).filter(Boolean),
    });
  }
  return mergedPrs;
}

export function checkReleaseArchive({
  rootDir,
  issues = null,
  mergedPrs = null,
  skipGithub = false,
  repo = '',
} = {}) {
  const root = path.resolve(rootDir || process.cwd());
  const errors = [];
  const warnings = [];

  const agentsPath = path.join(root, 'AGENTS.md');
  const featuresIndexPath = path.join(root, 'docs', 'features.md');
  const featuresDir = path.join(root, 'docs', 'features');
  const plansDir = path.join(root, 'docs', 'plans');

  const agentsContent = existsSync(agentsPath) ? readFileSync(agentsPath, 'utf8') : '';
  const featuresIndexContent = existsSync(featuresIndexPath) ? readFileSync(featuresIndexPath, 'utf8') : '';
  const featureFiles = walkMarkdownFiles(featuresDir);
  const planFiles = walkMarkdownFiles(plansDir);

  // 1. 校验 AGENTS.md、docs/features.md 与 docs/features/*.md 中的站内文档相对链接（防止删 plan 后残留死链）
  const docsToCheckLinks = [
    ...(existsSync(agentsPath) ? [agentsPath] : []),
    ...(existsSync(featuresIndexPath) ? [featuresIndexPath] : []),
    ...featureFiles,
  ];
  for (const filePath of docsToCheckLinks) {
    const content =
      filePath === agentsPath
        ? agentsContent
        : filePath === featuresIndexPath
          ? featuresIndexContent
          : readFileSync(filePath, 'utf8');
    const relFile = path.relative(root, filePath).replaceAll('\\', '/');
    for (const rawTarget of extractMarkdownLinks(content)) {
      if (/^(https?:|mailto:|#)/i.test(rawTarget)) continue;
      const targetWithoutAnchor = decodeURIComponent(rawTarget.split('#')[0]);
      if (!targetWithoutAnchor) continue;
      // 仅校验 markdown 文档链接（排除 dist-pack/*.exe 或 build/*.json 等忽略的构建产物）
      if (!targetWithoutAnchor.endsWith('.md')) continue;
      const resolved = path.resolve(path.dirname(filePath), targetWithoutAnchor);
      if (!existsSync(resolved)) {
        errors.push(`[broken-doc-link] ${relFile} -> ${rawTarget}（目标文档不存在）`);
      }
    }
  }

  // 2. 校验已完全归档（docs/features/ 存在且 docs/plans/ 已移除）的编号在功能点索引（docs/features.md / 兼容旧版 AGENTS.md）中不得残留「待 <ID> / <ID> 仍为候选」
  const activePlanIds = new Set();
  const planMetas = [];
  for (const planFile of planFiles) {
    const content = readFileSync(planFile, 'utf8');
    const meta = extractPlanMeta(planFile, content);
    planMetas.push(meta);
    if (meta.planId) activePlanIds.add(meta.planId);
  }

  const fullyArchivedPlanIds = new Set();
  const allFeaturesText = [];
  for (const featureFile of featureFiles) {
    const content = readFileSync(featureFile, 'utf8');
    allFeaturesText.push(content);
    const id = extractPlanIdFromFilename(featureFile);
    if (id && !activePlanIds.has(id)) {
      fullyArchivedPlanIds.add(id);
    }
  }
  const combinedFeaturesText = allFeaturesText.join('\n');

  const indexSources = [];
  if (existsSync(featuresIndexPath)) {
    indexSources.push({ label: 'docs/features.md', content: featuresIndexContent });
  }
  const agentsFeatureIndexStart = agentsContent.indexOf('## 功能点文档');
  if (agentsFeatureIndexStart >= 0) {
    indexSources.push({ label: 'AGENTS.md', content: agentsContent.slice(agentsFeatureIndexStart) });
  } else if (indexSources.length === 0 && agentsContent) {
    indexSources.push({ label: 'AGENTS.md', content: agentsContent });
  }

  for (const { label, content } of indexSources) {
    for (const id of fullyArchivedPlanIds) {
      const stalePendingRe = new RegExp(`待\\s*${id}\\b`);
      const staleCandidateRe = new RegExp(`\\b${id}\\b[^|\\n。；;]{0,16}仍为候选`);
      if (stalePendingRe.test(content) || staleCandidateRe.test(content)) {
        errors.push(`[stale-feature-index] ${label} 功能点文档表仍将已归档编号 ${id} 标为「待 ${id}」或「仍为候选」`);
      }
    }
  }

  // 3. 校验 docs/plans/ 中关联了已关闭 GitHub Issue 的 plan 状态是否已同步
  let closedIssues = issues;
  if (closedIssues === null && !skipGithub) {
    try {
      closedIssues = fetchClosedIssuesViaGh(root, repo);
    } catch (err) {
      warnings.push(`[github-unavailable] 无法通过 gh 读取已关闭 Issue，跳过 Issue↔plan 状态交叉校验：${err.message}`);
      closedIssues = [];
    }
  }

  const closedByNumber = new Map((closedIssues || []).map((item) => [Number(item.number), item]));
  for (const meta of planMetas) {
    const relPlan = path.relative(root, meta.filePath).replaceAll('\\', '/');
    for (const issueNum of meta.issueNumbers) {
      const closed = closedByNumber.get(issueNum);
      if (!closed) continue;
      const reason = String(closed.stateReason || 'COMPLETED').toUpperCase();
      if (reason === 'NOT_PLANNED' || reason === 'DUPLICATE') {
        if (!CLOSED_NON_MERGE_STATUS_RE.test(meta.statusLine)) {
          errors.push(
            `[stale-plan-status] ${relPlan} 关联的 Issue #${issueNum} 已以 ${reason} 关闭，但 plan 状态未同步（当前：${meta.statusLine || '<空>'}）`
          );
        }
      } else {
        if (!MERGED_STATUS_RE.test(meta.statusLine)) {
          errors.push(
            `[stale-plan-status] ${relPlan} 关联的 Issue #${issueNum} 已关闭（${reason}），但 plan 状态未标注已合入/部分合入（当前：${meta.statusLine || '<空>'}）`
          );
        }
      }
    }
  }

  // 4. 校验上个 v* tag 以来合入 master 的非归档 PR 关联 Issue 是否已有归档或切片状态记录
  let prsToCheck = mergedPrs;
  if (prsToCheck === null && !skipGithub) {
    try {
      prsToCheck = fetchMergedPrsSincePrevTagViaGh(root, repo);
    } catch (err) {
      warnings.push(`[github-unavailable] 无法通过 gh 读取上个 tag 以来合入的 PR，跳过合并覆盖校验：${err.message}`);
      prsToCheck = [];
    }
  }

  for (const pr of prsToCheck || []) {
    if (pr.headRefName && (pr.headRefName.startsWith('docs/archive-') || pr.headRefName.startsWith('chore/archive-'))) {
      continue;
    }
    for (const issueNum of pr.closingIssues || []) {
      const issuePattern = new RegExp(`(?:#${issueNum}\\b|/issues/${issueNum}\\b)`);
      const inFeatures = issuePattern.test(combinedFeaturesText);
      const inUpdatedPlan = planMetas.some(
        (meta) => meta.issueNumbers.includes(issueNum) && MERGED_STATUS_RE.test(meta.statusLine)
      );
      if (!inFeatures && !inUpdatedPlan) {
        errors.push(
          `[unarchived-merged-pr] PR #${pr.number}（${pr.title || pr.headRefName}）关闭了 Issue #${issueNum}，但 docs/features/ 无归档记录且 docs/plans/ 无已合入状态更新；请先完成功能归档并更新 docs/features.md`
        );
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    stats: {
      featureFiles: featureFiles.length,
      planFiles: planFiles.length,
      fullyArchivedPlanIds: [...fullyArchivedPlanIds].sort(),
    },
  };
}

function parseCliArgs(argv) {
  const opts = { rootDir: process.cwd(), skipGithub: false, repo: process.env.GITHUB_REPOSITORY || '' };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root' && argv[i + 1]) {
      opts.rootDir = argv[++i];
    } else if (arg === '--skip-github') {
      opts.skipGithub = true;
    } else if (arg === '--repo' && argv[i + 1]) {
      opts.repo = argv[++i];
    }
  }
  return opts;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const opts = parseCliArgs(process.argv.slice(2));
  const result = checkReleaseArchive(opts);
  for (const warn of result.warnings) {
    console.warn(`WARN: ${warn}`);
  }
  if (!result.ok) {
    console.error('Release archive gate FAILED:');
    for (const err of result.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
  console.log(
    `Release archive gate PASSED (features=${result.stats.featureFiles}, plans=${result.stats.planFiles}, archivedIds=${result.stats.fullyArchivedPlanIds.join(',') || 'none'})`
  );
}
