#!/usr/bin/env node
// 用法: QODER_PAT=<pat> node scripts/migrate-bot-model.mjs [--probe-models | --probe-update | --apply] [--skip-running]
//   (不带模式参数或 --dry-run：只读计划，零云写)
//
// Issue #114: Bot 默认模型切换的核实与迁移工具。直接复用共享核心（qca-client / bot-service），
// 不复制业务逻辑。凭据只从环境变量 QODER_PAT 读取：绝不读取应用 SQLite 凭据库，绝不打印
// PAT 或 Authorization 头；输出只含模型目录能力字段、错误码与脱敏汇总，不含上游错误正文。
//
// 模式：
//   --probe-models  只读 GET /models，打印目录能力摘要与默认模型校验结果。
//   --probe-update  创建一个临时探针 Agent（qoderbot_probe_model_<ts>），经共享核心改模并核对
//                   版本递增与字段保留、旧 version 的 409 行为；无论成败都在 finally 归档清理，
//                   不触碰任何真实 Bot。
//   --dry-run       （默认）列出所有未归档 qoderbot_ Bot 的改模计划，零云写。
//   --apply         执行改模；可重复执行（已达标 Bot 幂等跳过）。有失败项时以非零码退出。
//   --skip-running  （仅迁移模式）存在运行中或本地待建会话的 Bot 以 BOT_BUSY 跳过，不取消任何会话。
import { createQcaClient } from '../server/qca-client.mjs';
import { createBotService } from '../server/bot-service.mjs';
import { DEFAULT_AGENT_MODEL } from '../server/bot-defaults.mjs';
import { validateDefaultModel } from '../server/bot-format.mjs';

const MODES = ['--probe-models', '--probe-update', '--apply'];
const FLAGS = ['--dry-run', '--skip-running'];
const args = process.argv.slice(2);
const selected = MODES.filter(arg => args.includes(arg));
if (args.some(arg => ![...MODES, ...FLAGS].includes(arg)) || selected.length > 1
  || args.includes('--dry-run') && args.includes('--apply')) {
  console.error('usage: QODER_PAT=<pat> node scripts/migrate-bot-model.mjs [--probe-models | --probe-update | --apply] [--skip-running]');
  process.exit(2);
}
const mode = selected[0] ?? '--dry-run';
const skipRunning = args.includes('--skip-running');

const pat = process.env.QODER_PAT;
if (typeof pat !== 'string' || !pat.trim()) {
  console.error('missing QODER_PAT: set an authorized PAT in the QODER_PAT environment variable (never passed as an argument)');
  process.exit(1);
}

const emit = value => console.log(JSON.stringify(value, null, 2));
// Only the canonical error code leaves this script; messages and upstream bodies are never printed.
const codeOf = error => typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(error.code) ? error.code : 'UNEXPECTED';
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const PRESERVED_FIELDS = ['name', 'description', 'system', 'tools', 'skills', 'metadata', 'multiagent', 'archived_at'];

const controller = new AbortController();
const stop = () => controller.abort();
process.once('SIGINT', stop);
process.once('SIGTERM', stop);

const client = createQcaClient({ pat, signal: controller.signal });
// Stateless stand-in for the app context: no SQLite cache, nothing is treated as locally archived.
const context = { cache: { id: 'cli-migration', isBotArchived: () => false, readBot: () => null, upsertBot() {} },
  client, signal: controller.signal };
const service = createBotService();

async function probeModels() {
  const catalog = await client.listModels();
  const entries = Array.isArray(catalog?.data) ? catalog.data : [];
  // Catalog ids can be opaque; display_name is what lets an operator tell entries apart.
  const models = entries.filter(object).map(model => ({
    id: typeof model.id === 'string' ? model.id : null,
    display_name: typeof model.display_name === 'string' ? model.display_name : null,
    is_enabled: typeof model.is_enabled === 'boolean' ? model.is_enabled : 'unspecified',
    available_context_windows: Array.isArray(model.available_context_windows)
      ? model.available_context_windows.filter(window => Number.isSafeInteger(window) && window > 0) : null,
    default_context_window: Number.isSafeInteger(model.default_context_window) ? model.default_context_window : null,
  }));
  let validation;
  try {
    const resolved = validateDefaultModel(catalog, DEFAULT_AGENT_MODEL);
    validation = { ok: true, model: resolved,
      display_name: entries.find(model => object(model) && model.id === resolved.id)?.display_name ?? null };
  } catch (error) {
    validation = { ok: false, code: codeOf(error) };
  }
  emit({ ok: validation.ok, mode, defaultModel: DEFAULT_AGENT_MODEL, models, validation,
    note: 'The catalog listing proves the current PAT resolves the default to this catalog entry and tier; it does not by itself prove the update contract.' });
  return validation.ok;
}

async function probeUpdate() {
  const report = { ok: false, mode, defaultModel: DEFAULT_AGENT_MODEL, probeAgentId: null, steps: {} };
  let catalog, target;
  try {
    catalog = await client.listModels();
    target = validateDefaultModel(catalog, DEFAULT_AGENT_MODEL);
  } catch (error) {
    report.steps.catalog = { ok: false, code: codeOf(error) };
    return report;
  }
  report.steps.catalog = { ok: true };
  // The probe starts on a different catalog model so the update is a real change; the legacy
  // default is preferred because that is what existing Bots carry.
  const enabled = (Array.isArray(catalog?.data) ? catalog.data : []).filter(model => object(model)
    && model.is_enabled !== false && typeof model.id === 'string' && model.id !== target.id
    && Array.isArray(model.available_context_windows) && model.available_context_windows.length > 0);
  const source = enabled.find(model => model.id === 'auto') ?? enabled[0];
  if (!source) {
    report.steps.source = { ok: false, code: 'NO_OTHER_ENABLED_MODEL' };
    return report;
  }
  const from = { id: source.id,
    context_window: source.available_context_windows.includes(DEFAULT_AGENT_MODEL.context_window)
      ? DEFAULT_AGENT_MODEL.context_window : source.available_context_windows[0] };
  report.steps.source = { ok: true, model: from };
  let probeId = null;
  try {
    const created = await client.createAgent({
      name: `qoderbot_probe_model_${Date.now()}`, model: from, system: 'TEST ONLY model update probe',
      description: '{"shape":"star","color":"blue","group":null}', tools: [],
      metadata: { qoderbot_probe_v1: 'model-update', qoderbot_welcome_v1: 'enabled' },
    });
    if (typeof created?.id !== 'string' || !created.id) {
      report.steps.create = { ok: false, code: 'UNEXPECTED' };
      return report;
    }
    probeId = created.id;
    report.probeAgentId = probeId;
    report.steps.create = { ok: true, version: Number.isSafeInteger(created.version) ? created.version : null };
    const before = await client.getAgent(probeId);
    // The real core path: fresh read, model-only write, preservation check, read-back on unknown.
    const result = await service.updateBotModel(context, probeId, { model: target });
    report.steps.update = { ok: result.status === 'updated', status: result.status,
      previousVersion: result.previousVersion, version: result.version, confirmedViaRead: result.confirmedViaRead };
    const after = await client.getAgent(probeId);
    const changed = PRESERVED_FIELDS.filter(field => JSON.stringify(before?.[field]) !== JSON.stringify(after?.[field]));
    report.steps.fieldPreservation = { ok: changed.length === 0, changedFields: changed };
    report.steps.modelEcho = { ok: after?.model?.id === target.id && after.model?.context_window === target.context_window,
      model: object(after?.model) ? { id: after.model.id ?? null, context_window: after.model.context_window ?? null } : null };
    // OCC: the pre-update version must now be rejected.
    try {
      await client.updateAgentModel(probeId, target, result.previousVersion);
      report.steps.staleVersion = { ok: false, code: 'STALE_VERSION_ACCEPTED' };
    } catch (error) {
      report.steps.staleVersion = { ok: error.code === 'BOT_UPDATE_CONFLICT', code: codeOf(error) };
    }
    const rerun = await service.updateBotModel(context, probeId, { model: target });
    report.steps.idempotentRerun = { ok: rerun.status === 'skipped', status: rerun.status, reason: rerun.reason ?? null };
    report.ok = Object.values(report.steps).every(step => step.ok === true);
    return report;
  } catch (error) {
    report.steps.failed = { ok: false, code: codeOf(error) };
    return report;
  } finally {
    if (probeId) {
      try {
        const archived = await client.archiveAgent(probeId);
        report.cleanup = { archived: typeof archived?.archived_at === 'string' && Boolean(archived.archived_at) };
      } catch (error) {
        report.cleanup = { archived: false, code: codeOf(error) };
      }
      if (!report.cleanup.archived) {
        report.ok = false;
        report.cleanup.manualCleanupHint = 'Archive this probe Agent in the Qoder console before the next run.';
      }
    }
  }
}

async function migrate() {
  const summary = await service.migrateBotModels(context, { dryRun: mode !== '--apply', skipRunning });
  emit({ ok: mode !== '--apply' || summary.failed.length === 0, mode, skipRunning, summary });
  return mode !== '--apply' || summary.failed.length === 0;
}

try {
  if (mode === '--probe-update') {
    const report = await probeUpdate();
    emit(report);
    process.exit(report.ok ? 0 : 1);
  }
  const ok = mode === '--probe-models' ? await probeModels() : await migrate();
  process.exit(ok ? 0 : 1);
} catch (error) {
  emit({ ok: false, mode, code: codeOf(error), aborted: controller.signal.aborted });
  process.exit(1);
}
