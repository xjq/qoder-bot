import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

// Issue #122, full chain for the desktop model selection: the real preload.cjs loaded in a sandbox
// → the real business IPC → the real shared runtime → a simulated QCA. Nothing between the renderer
// bridge and the upstream write is stubbed, so this is where "the model chosen in the dialog is the
// model the Agent is created with" is asserted. The bridge-only rules live in ipc.test.mjs.

const origin = 'http://127.0.0.1:8088';
const ULTRA = 'mode-aaaa46c0ef8840b399161f798f5831b1';
const PRO = 'mode-8a8dd030c1ac46eab434e59b9b9a951a';
const DEEPSEEK = 'mode-4165877282674eb6bbd9e87cfb8d6653';
const RETIRED = 'mode-retired';
const PAT = 'synthetic-pat-1234567890';

async function chain(t, platform = 'win32') {
  const { createBusinessRuntime } = await import('../../server/runtime.mjs');
  const { openPatCache } = await import('../../server/cache-store.mjs');
  const { createQcaClient } = await import('../../server/qca-client.mjs');
  const { installBusinessIpc } = await import('../src/ipc.mjs');
  const { mockCloud, QWEN4_MAX_ID, realCatalogEntry } = await import('../../server/test/helpers.mjs');

  const cloud = mockCloud();
  cloud.state.models = [
    realCatalogEntry(QWEN4_MAX_ID, 'Qwen4-Max'),
    realCatalogEntry(ULTRA, '旗舰（Ultra）'),
    realCatalogEntry(PRO, '高级（Pro）', { available_context_windows: [200000, 400000, 800000, 1000000] }),
    // No 1M tier: the shared core must take the largest tier this entry offers.
    realCatalogEntry(DEEPSEEK, 'DeepSeek-V4-Pro', { available_context_windows: [200000, 204000] }),
    realCatalogEntry(RETIRED, 'Retired', { is_enabled: false }),
  ];
  const directory = await mkdtemp(join(tmpdir(), 'qoderbot-desktop-models-'));
  let storedPat = null;
  let cache = null;
  let installed = null;
  t.after(async () => {
    try { installed?.close(); } catch { /* Nothing to release. */ }
    try { cache?.close(); } catch { /* Nothing to release. */ }
    await rm(directory, { recursive: true, force: true });
  });
  const runtime = createBusinessRuntime({
    credentials: {
      read: async () => storedPat,
      save: async pat => { storedPat = pat; },
      remove: async () => { storedPat = null; },
    },
    openCache: pat => { cache = openPatCache({ cacheDir: join(directory, pat.slice(-6)), pat }); return cache; },
    clientFor: (pat, signal) => createQcaClient({ fetchImpl: cloud.fetch, baseUrl: 'https://api.qoder.com/api/v1/cloud', pat, signal, timeoutMs: 5000 }),
    randomUUID,
    hashPrompt: text => 'hash-' + String(text).length,
  });

  const handlers = new Map();
  const ipcMain = { handle: (channel, handler) => handlers.set(channel, handler), removeHandler: channel => handlers.delete(channel) };
  const window = new EventEmitter();
  window.isDestroyed = () => false;
  const wc = new EventEmitter();
  wc.isDestroyed = () => false;
  wc.mainFrame = { url: `${origin}/index.html` };
  wc.send = () => {};
  window.webContents = wc;
  installed = installBusinessIpc({ ipcMain, runtime, getWindow: () => window, origin });

  // The real preload, with only the Electron surface it touches replaced.
  const document = { documentElement: { dataset: {} } };
  const exposed = {};
  const electron = {
    contextBridge: { exposeInMainWorld: (name, value) => { exposed.name = name; exposed.value = value; } },
    ipcRenderer: {
      invoke: async (channel, payload) => {
        const handler = handlers.get(channel);
        if (!handler) throw new Error(`no channel ${channel}`);
        // contextBridge structured-clones renderer values, so the main process never sees the
        // renderer's objects: clone the payload the same way before it reaches the handler.
        return handler({ sender: wc, senderFrame: wc.mainFrame }, JSON.parse(JSON.stringify(payload)));
      },
      on: () => {}, removeListener: () => {},
    },
  };
  const sandbox = {
    require: id => { if (id === 'electron') return electron; throw new Error(`unexpected require ${id}`); },
    process: { platform }, console, document, window: new EventEmitter(),
    Object, Array, JSON, Promise, Error, TypeError, String, Number, Boolean, Symbol, Reflect, Math, Date, RegExp, Map, Set,
  };
  sandbox.window.addEventListener = sandbox.window.addListener.bind(sandbox.window);
  sandbox.globalThis = sandbox;
  runInNewContext(readFileSync(new URL('../src/preload.cjs', import.meta.url), 'utf8'), sandbox, { filename: 'preload.cjs' });
  // DOMContentLoaded is where the preload writes its platform markers.
  sandbox.window.emit('DOMContentLoaded');

  const bridge = exposed.value;
  const configured = async () => {
    const result = await bridge.configure({ pat: PAT }, { requestId: randomUUID() });
    assert.equal(result.ok, true, JSON.stringify(result));
    return result.revision;
  };
  const agentWrites = () => cloud.state.calls.filter(call => call.method === 'POST' && call.path === '/agents');
  const draft = () => ({ name: 'QA助手', system: 'TEST ONLY system', avatar: { shape: 'star', color: 'blue' }, operationId: randomUUID() });
  return { bridge, document, cloud, QWEN4_MAX_ID, configured, agentWrites, draft };
}

test('preload exposes a frozen named listModels on win32 and darwin and keeps both platform markers', async t => {
  for (const platform of ['win32', 'darwin']) {
    const { bridge, document } = await chain(t, platform);
    assert.ok(Object.isFrozen(bridge), `${platform}: the bridge stays frozen`);
    assert.equal(typeof bridge.listModels, 'function', `${platform}: listModels missing`);
    assert.equal(typeof bridge.createBot, 'function');
    assert.equal(document.documentElement.dataset.platform, platform);
    assert.equal('mac' in document.documentElement.dataset, platform === 'darwin', `${platform}: data-mac marker`);
  }
});

test('the renderer reads the whitelisted catalog projection and nothing upstream beside it', async t => {
  const { bridge, cloud, QWEN4_MAX_ID, configured } = await chain(t);
  const revision = await configured();
  const result = await bridge.listModels({}, { requestId: randomUUID(), revision });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(Object.keys(result.data).sort(), ['defaultModelId', 'items']);
  assert.deepEqual(Object.keys(result.data.items[0]).sort(), ['contextWindow', 'displayName', 'id', 'maxContextWindow']);
  assert.equal(result.data.defaultModelId, QWEN4_MAX_ID);
  assert.equal(result.data.items.some(model => model.id === RETIRED), false, 'a disabled model never reaches the renderer');
  for (const key of ['available_context_windows', 'default_context_window', 'default_effort', 'is_enabled', 'efforts', 'is_vl', 'display_name']) {
    assert.equal(JSON.stringify(result).includes(`"${key}"`), false, `upstream field leaked: ${key}`);
  }
  // The catalog is read live: one upstream GET per call, and it is never read from a cache.
  const reads = () => cloud.state.calls.filter(call => call.method === 'GET' && call.path === '/models').length;
  const before = reads();
  assert.equal((await bridge.listModels({}, { requestId: randomUUID(), revision })).ok, true);
  assert.equal(reads(), before + 1);
  for (const input of [{ page: 'x' }, { modelId: ULTRA }, { items: [] }]) {
    const rejected = await bridge.listModels(input, { requestId: randomUUID(), revision });
    assert.equal(rejected.ok, false);
    assert.equal(rejected.error.code, 'INVALID_INPUT');
  }
  const stale = await bridge.listModels({}, { requestId: randomUUID(), revision: 'stale-revision' });
  assert.equal(stale.error.code, 'CONFIG_CHANGED');
});

test('a non-default model chosen in the dialog reaches POST /agents as that exact id with the 1M tier', async t => {
  const { bridge, QWEN4_MAX_ID, configured, agentWrites, draft } = await chain(t, 'darwin');
  const revision = await configured();
  const before = agentWrites().length;
  const created = await bridge.createBot({ ...draft(), modelId: ULTRA }, { requestId: randomUUID(), revision });
  assert.equal(created.ok, true, JSON.stringify(created));
  const writes = agentWrites();
  assert.equal(writes.length, before + 1, 'exactly one Agent is written');
  assert.equal(writes.at(-1).body.model.id, ULTRA, 'the Agent gets the selected id, not another');
  assert.notEqual(writes.at(-1).body.model.id, QWEN4_MAX_ID, 'no silent fallback to the default model');
  assert.equal(writes.at(-1).body.model.context_window, 1000000);
});

test('a model without a 1M tier gets its largest offered tier, never a lowered or missing one', async t => {
  const { bridge, configured, agentWrites, draft } = await chain(t);
  const revision = await configured();
  const created = await bridge.createBot({ ...draft(), modelId: DEEPSEEK }, { requestId: randomUUID(), revision });
  assert.equal(created.ok, true, JSON.stringify(created));
  const { model } = agentWrites().at(-1).body;
  assert.equal(model.id, DEEPSEEK);
  assert.equal(model.context_window, 204000);
});

test('an omitted modelId keeps the default model', async t => {
  const { bridge, QWEN4_MAX_ID, configured, agentWrites, draft } = await chain(t, 'darwin');
  const revision = await configured();
  const created = await bridge.createBot(draft(), { requestId: randomUUID(), revision });
  assert.equal(created.ok, true, JSON.stringify(created));
  assert.deepEqual(agentWrites().at(-1).body.model, { id: QWEN4_MAX_ID, context_window: 1000000 });
});

test('an unknown, disabled or display-name id is MODEL_UNAVAILABLE with no Agent written', async t => {
  const { bridge, configured, agentWrites, draft } = await chain(t);
  const revision = await configured();
  assert.equal((await bridge.createBot({ ...draft(), modelId: PRO }, { requestId: randomUUID(), revision })).ok, true);
  const before = agentWrites().length;
  for (const modelId of ['Qwen4-Max', 'mode-missing', RETIRED]) {
    const rejected = await bridge.createBot({ ...draft(), modelId }, { requestId: randomUUID(), revision });
    assert.equal(rejected.ok, false, `accepted ${modelId}`);
    assert.equal(rejected.error.code, 'MODEL_UNAVAILABLE', modelId);
    assert.equal(rejected.error.message, '所选模型不可用');
    assert.equal(rejected.status, 409);
  }
  assert.equal(agentWrites().length, before, 'a rejected model writes no Agent');
});

test('an illegal modelId or raw upstream override is stopped at the bridge with no upstream traffic', async t => {
  const { bridge, configured, agentWrites, draft, cloud } = await chain(t);
  const revision = await configured();
  const before = cloud.state.calls.length;
  const illegal = ['', ' ', ' a', 'a ', 'a\nb', 'a\tb', 'a\u0000b', 'a\u007f', 'a\u0085b', 'x'.repeat(257), 123, true, null, {}, ['a'], '\ud800', 'a\ud800b'];
  for (const modelId of illegal) {
    const rejected = await bridge.createBot({ ...draft(), modelId }, { requestId: randomUUID(), revision });
    assert.equal(rejected.ok, false, `accepted illegal modelId ${JSON.stringify(modelId)}`);
    assert.equal(rejected.error.code, 'INVALID_INPUT', JSON.stringify(modelId));
  }
  for (const key of ['model', 'context_window', 'tools', 'description', 'mcp', 'multiagent', 'model_id']) {
    const rejected = await bridge.createBot({ ...draft(), [key]: 'override' }, { requestId: randomUUID(), revision });
    assert.equal(rejected.ok, false, `accepted raw upstream override ${key}`);
    assert.equal(rejected.error.code, 'INVALID_INPUT', key);
  }
  assert.equal(cloud.state.calls.length, before, 'a bridge rejection must not reach the cloud');
  assert.equal(agentWrites().length, 0);
  // The documented upper bound passes the bridge rule; the shared core then finds no such model.
  const edge = await bridge.createBot({ ...draft(), modelId: 'y'.repeat(256) }, { requestId: randomUUID(), revision });
  assert.equal(edge.error.code, 'MODEL_UNAVAILABLE');
  assert.equal(agentWrites().length, 0);
});

// Issue #127: the properties panel of an existing single-chat Bot, through the same real chain.
// The Agent read, the model-only Agent write with its optimistic-concurrency version and the hot
// patch of the active Session all belong to the shared core; the bridge only carries fixed inputs.
test('preload exposes getBotModel, updateBotModel and checkBotModel as frozen named methods on both platforms', async t => {
  for (const platform of ['win32', 'darwin']) {
    const { bridge } = await chain(t, platform);
    for (const name of ['getBotModel', 'updateBotModel', 'checkBotModel', 'listRoutines', 'pauseRoutine', 'resumeRoutine', 'checkRoutine']) {
      assert.equal(typeof bridge[name], 'function', `${platform}: ${name} missing`);
    }
    assert.ok(Object.isFrozen(bridge));
  }
});

test('a single-chat Bot switches its model through the bridge: Agent written once, Session hot-patched, result projected', async t => {
  const { bridge, cloud, configured } = await chain(t);
  const revision = await configured();
  const calls = () => cloud.state.calls.filter(call => call.method === 'POST');
  const agentWrites = () => calls().filter(call => call.path === '/agents/agent_demo');
  const sessionWrites = () => calls().filter(call => call.path === '/sessions/sess_demo');
  // The seeded Session belongs to this Bot, so the core has a usable Session to hot-patch.
  assert.equal(cloud.state.sessions[0].agent.id, 'agent_demo');

  const before = await bridge.getBotModel({ botId: 'agent_demo' }, { requestId: randomUUID(), revision });
  assert.equal(before.ok, true, JSON.stringify(before));
  assert.deepEqual(Object.keys(before.data), ['model']);
  assert.deepEqual(Object.keys(before.data.model).sort(), ['contextWindow', 'id']);

  const switched = await bridge.updateBotModel({ botId: 'agent_demo', modelId: ULTRA }, { requestId: randomUUID(), revision });
  assert.equal(switched.ok, true, JSON.stringify(switched));
  assert.equal(switched.data.model.id, ULTRA);
  assert.equal(switched.data.model.contextWindow, 1000000);
  assert.deepEqual(Object.keys(switched.data).sort(), ['model', 'sessionSync']);
  assert.deepEqual(switched.data.sessionSync, { status: 'updated', sessionId: 'sess_demo' });

  // Exactly one model-only Agent write carrying the Agent version it was read at …
  assert.equal(agentWrites().length, 1, 'the model switch writes the Agent once');
  const write = agentWrites()[0];
  assert.deepEqual(Object.keys(write.body).sort(), ['model', 'version'], 'a model switch never rewrites other Agent fields');
  assert.deepEqual(write.body.model, { id: ULTRA, context_window: 1000000 });
  assert.equal(write.body.version, 1);
  // … and one hot patch of the oldest usable Session on the beta header.
  assert.equal(sessionWrites().length, 1, 'the active Session is patched once');
  assert.equal(sessionWrites()[0].headers.get('x-qoder-beta'), 'session-agent-patch-2026-07-21');
  assert.deepEqual(sessionWrites()[0].body, { agent: { model: { id: ULTRA, context_window: 1000000 } } });

  const after = await bridge.getBotModel({ botId: 'agent_demo' }, { requestId: randomUUID(), revision });
  assert.deepEqual(after.data.model, { id: ULTRA, contextWindow: 1000000 });

  // The read-only confirmation observes the Agent this switch wrote and needs no further write.
  const writesBefore = calls().length;
  const checked = await bridge.checkBotModel({ botId: 'agent_demo', modelId: ULTRA }, { requestId: randomUUID(), revision });
  assert.equal(checked.ok, true, JSON.stringify(checked));
  assert.deepEqual(checked.data, { model: { id: ULTRA, contextWindow: 1000000 }, archived: false, confirmed: true });
  assert.equal(calls().length, writesBefore, 'a confirmation never writes');
  // Confirming a model that was never requested for this Bot reports it as not confirmed.
  const other = await bridge.checkBotModel({ botId: 'agent_demo', modelId: PRO }, { requestId: randomUUID(), revision });
  assert.equal(other.data.confirmed, false);
  assert.equal(calls().length, writesBefore);

  // Nothing upstream-private is part of any answer.
  for (const result of [before, switched, after, checked]) {
    for (const key of ['available_context_windows', 'system', 'description', 'tools', 'prompt', 'context_window', 'version']) {
      assert.equal(JSON.stringify(result).includes(`"${key}"`), false, `upstream field leaked: ${key}`);
    }
  }
});

test('an illegal modelId or a raw upstream override is stopped at the bridge with zero upstream traffic', async t => {
  const { bridge, cloud, configured } = await chain(t, 'darwin');
  const revision = await configured();
  const base = { botId: 'agent_demo' };
  const seen = () => cloud.state.calls;
  for (const method of ['updateBotModel', 'checkBotModel']) {
    const before = seen().length;
    for (const input of [{ ...base }, { ...base, modelId: undefined }, { ...base, modelId: null }, { ...base, modelId: '' }, { ...base, modelId: ' auto' },
      { ...base, modelId: 'x'.repeat(257) }, { ...base, modelId: 7 }, { ...base, modelId: 'mode\u0000x' }, { ...base, modelId: '\ud800' }]) {
      const rejected = await bridge[method](input, { requestId: randomUUID(), revision });
      assert.equal(rejected.ok, false, `${method} accepted ${JSON.stringify(input)}`);
      assert.equal(rejected.error.code, 'INVALID_INPUT');
      assert.equal(rejected.status, 400);
    }
    for (const key of ['model', 'context_window', 'version', 'system', 'tools', 'description', 'dryRun', 'sessionSync']) {
      const rejected = await bridge[method]({ ...base, modelId: ULTRA, [key]: 'override' }, { requestId: randomUUID(), revision });
      assert.equal(rejected.ok, false, `${method} accepted raw upstream override ${key}`);
      assert.equal(rejected.error.code, 'INVALID_INPUT');
    }
    assert.equal(seen().length, before, 'a bridge rejection must not reach the cloud');
  }
  for (const method of ['getBotModel']) {
    const rejected = await bridge[method]({ botId: 'agent_demo', page: 'p' }, { requestId: randomUUID(), revision });
    assert.equal(rejected.error.code, 'INVALID_INPUT');
  }
  // A stale configuration is refused the same way as every other business call.
  const stale = await bridge.getBotModel({ botId: 'agent_demo' }, { requestId: randomUUID(), revision: 'rev-stale' });
  assert.equal(stale.error.code, 'CONFIG_CHANGED');
});
