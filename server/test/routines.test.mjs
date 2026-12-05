import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { api, withApp, mockCloud, cloudDeployment, deferred } from './helpers.mjs';
import { createRoutineService } from '../routine-service.mjs';

const connect = async origin => (await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } })).data.revision;
const agentId = 'agent_demo';

async function frameReader(reader) {
  const decoder = new TextDecoder();
  let buffer = '';
  const next = async () => {
    for (;;) {
      const separator = buffer.indexOf('\n\n');
      if (separator >= 0) {
        const text = buffer.slice(0, separator); buffer = buffer.slice(separator + 2);
        if (!text.includes('data:')) continue;
        const data = text.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
        return { event: JSON.parse(data), frameId: text.match(/^id: (.+)$/m)?.[1] ?? null };
      }
      const result = await reader.read();
      if (result.done) throw new Error('SSE ended before expected frame');
      buffer += decoder.decode(result.value, { stream: true });
    }
  };
  return next;
}

async function openStream(origin, revision, controller, cursor = null) {
  const response = await fetch(`${origin}/api/sessions/sess_demo/stream`, {
    headers: { 'X-QoderBot-Revision': revision, ...(cursor ? { 'Last-Event-ID': cursor } : {}) },
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
  });
  assert.equal(response.status, 200);
  const next = await frameReader(response.body.getReader());
  assert.equal((await next()).event.type, 'ready');
  return next;
}

function fakeService(overrides = {}) {
  const context = {
    cache: { id: 'cache-one', generation: 0 }, revision: 'rev-one', signal: undefined,
    isCurrent: () => true, assertCurrent() {}, markStale() {}, cacheWarning() {},
    client: overrides.client,
  };
  const botService = { assertLive: async () => ({ id: agentId }), archivedLocally: () => false };
  const service = createRoutineService({ botService, ensureDefaultEnvironment: async () => ({ id: 'env_default' }) });
  return { service, context };
}

test('synthetic custom tool call creates one deployment, streams routine.result and returns tool result', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  cloud.emit('sess_demo', { id: 'anchor', type: 'fixture.anchor' });
  await withApp(cloud, async origin => {
    const revision = await connect(origin), controller = new AbortController();
    try {
      const next = await openStream(origin, revision, controller, 'anchor');
      cloud.sessions[0].status = 'running';
      cloud.emit('sess_demo', {
        id: 'evt_tool', type: 'agent.custom_tool_use', name: 'create_deployment',
        input: { name: '每日报告', content: '生成状态报告', cron: '0 9 * * *', timezone: 'Asia/Shanghai' },
      });
      const frame = await next();
      assert.equal(frame.event.type, 'routine.result');
      assert.equal(frame.frameId, 'evt_tool');
      assert.equal(frame.event.status, 'created');
      assert.equal(frame.event.eventId, 'evt_tool');
      assert.equal(frame.event.error, null);
      assert.equal(frame.event.routine.name, '每日报告');
      assert.equal(frame.event.routine.content, '生成状态报告');
      assert.equal(frame.event.routine.cron, '0 9 * * *');
      assert.equal(frame.event.routine.timezone, 'Asia/Shanghai');
      assert.equal(frame.event.routine.enabled, true);
      const create = cloud.calls.find(call => call.method === 'POST' && call.path === '/deployments');
      assert.equal(create.body.agent, agentId);
      assert.equal(create.body.environment_id, 'env_default');
      assert.deepEqual(create.body.schedule, { type: 'cron', expression: '0 9 * * *', timezone: 'Asia/Shanghai' });
      assert.equal(create.body.metadata.qoderbot_routine_op, 'evt_tool');
      const result = cloud.calls.find(call => call.method === 'POST' && call.path === '/sessions/sess_demo/events');
      assert.equal(result.body.events[0].type, 'user.custom_tool_result');
      assert.equal(result.body.events[0].custom_tool_use_id, 'evt_tool');
      assert.match(result.body.events[0].content[0].text, new RegExp(frame.event.routine.id));
      const list = await api(origin, '/api/bots/agent_demo/routines', { revision });
      assert.equal(list.status, 200);
      assert.equal(list.data.items.length, 1);
      assert.equal(list.data.items[0].id, frame.event.routine.id);
      const detail = await api(origin, `/api/bots/agent_demo/routines/${frame.event.routine.id}`, { revision });
      assert.deepEqual(detail.data.routine, frame.event.routine);
      assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/deployments').length, 1);
    } finally { controller.abort(); }
  });
});

test('invalid custom tool input fails without cloud write and still answers the agent', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  cloud.emit('sess_demo', { id: 'anchor', type: 'fixture.anchor' });
  await withApp(cloud, async origin => {
    const revision = await connect(origin), controller = new AbortController();
    try {
      const next = await openStream(origin, revision, controller, 'anchor');
      cloud.emit('sess_demo', {
        id: 'evt_bad_tool', type: 'agent.custom_tool_use', name: 'create_deployment',
        input: { name: 'x', content: 'y', cron: 'not a cron', timezone: 'UTC' },
      });
      const frame = await next();
      assert.equal(frame.event.type, 'routine.result');
      assert.equal(frame.event.status, 'failed');
      assert.equal(frame.event.error.code, 'INVALID_INPUT');
      assert.equal(frame.event.routine, null);
      assert.equal(cloud.calls.some(call => call.method === 'POST' && call.path === '/deployments'), false);
      const result = cloud.calls.find(call => call.method === 'POST' && call.path === '/sessions/sess_demo/events');
      assert.equal(result.body.events[0].type, 'user.custom_tool_result');
    } finally { controller.abort(); }
  });
});

test('unknown create reads back without replay and reports unknown when nothing is unique', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  cloud.emit('sess_demo', { id: 'anchor', type: 'fixture.anchor' });
  cloud.hooks.set('POST /deployments', () => cloud.error(502));
  await withApp(cloud, async origin => {
    const revision = await connect(origin), controller = new AbortController();
    try {
      const next = await openStream(origin, revision, controller, 'anchor');
      cloud.emit('sess_demo', {
        id: 'evt_unknown_tool', type: 'agent.custom_tool_use', name: 'create_deployment',
        input: { name: '任务', content: '内容', cron: '* * * * *', timezone: 'UTC' },
      });
      const frame = await next();
      assert.equal(frame.event.type, 'routine.result');
      assert.equal(frame.event.status, 'unknown');
      assert.equal(frame.event.error.code, 'CREATE_OUTCOME_UNKNOWN');
      assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/deployments').length, 1);
      assert.ok(cloud.calls.some(call => call.method === 'GET' && call.path === '/deployments'));
    } finally { controller.abort(); }
  });
});

test('same client operation id is merged in flight and explicitly local-only', async () => {
  const entered = deferred(), release = deferred();
  let creates = 0;
  const client = {
    createDeployment: async () => {
      creates++;
      entered.resolve();
      await release.promise;
      return cloudDeployment('dep_one', agentId, {
        name: '任务', text: '内容',
        schedule: { type: 'cron', expression: '* * * * *', timezone: 'UTC', upcoming_runs_at: ['2030-01-01T00:00:00Z'] },
        metadata: { qoderbot_routine_op: 'evt_same' },
      });
    },
    listDeployments: async () => ({ data: [], has_more: false }),
  };
  const { service, context } = fakeService({ client });
  const call = { id: 'evt_same', name: 'create_deployment',
    input: { name: '任务', content: '内容', cron: '* * * * *', timezone: 'UTC' } };
  // Local in-flight dedupe only: QCA has no create idempotency and may still duplicate across restarts.
  const first = service.createFromToolCall(context, agentId, call);
  const second = service.createFromToolCall(context, agentId, call);
  await entered.promise;
  release.resolve();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(creates, 1);
  assert.equal(a.id, b.id);
  assert.equal(a.id, 'dep_one');
});

test('create readback never treats a pre-existing same-name deployment as a confirmed create', async () => {
  const client = {
    createDeployment: async () => { throw new Error('network lost after submit'); },
    listDeployments: async () => ({ data: [
      cloudDeployment('dep_old', agentId, { name: '任务', metadata: {} }),
      cloudDeployment('dep_meta', agentId, { metadata: { qoderbot_routine_op: 'other-op' } }),
    ], has_more: false }),
  };
  const { service, context } = fakeService({ client });
  for (const createDeployment of [client.createDeployment, async () => { const { AppError } = await import('../errors.mjs'); throw new AppError('CREATE_OUTCOME_UNKNOWN'); }]) {
    client.createDeployment = createDeployment;
    await assert.rejects(service.createFromToolCall(context, agentId, { id: 'evt_new', name: 'create_deployment',
      input: { name: '任务', content: '内容', cron: '* * * * *', timezone: 'UTC' } }), { code: 'CREATE_OUTCOME_UNKNOWN' });
  }
});

test('list, update, pause and resume use cloud readback and never back-fill paused runs', async () => {
  const cloud = mockCloud();
  cloud.deployments.push(cloudDeployment('dep_seed', agentId));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const list = await api(origin, '/api/bots/agent_demo/routines', { revision });
    assert.equal(list.data.items[0].id, 'dep_seed');
    const updated = await api(origin, '/api/bots/agent_demo/routines/dep_seed', {
      method: 'POST', revision, body: { content: '新内容', cron: '*/5 * * * *', timezone: 'Asia/Shanghai' },
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.data.routine.content, '新内容');
    assert.equal(updated.data.routine.cron, '*/5 * * * *');
    assert.equal(updated.data.routine.timezone, 'Asia/Shanghai');
    assert.notEqual(updated.data.routine.updatedAt, '2026-01-01T00:00:00Z');
    const updateCall = cloud.calls.find(call => call.method === 'POST' && call.path === '/deployments/dep_seed');
    assert.deepEqual(updateCall.body.schedule, { type: 'cron', expression: '*/5 * * * *', timezone: 'Asia/Shanghai' });
    assert.deepEqual(updateCall.body.initial_events, [{ type: 'user.message', content: [{ type: 'text', text: '新内容' }] }]);
    const paused = await api(origin, '/api/bots/agent_demo/routines/dep_seed/pause', { method: 'POST', revision, body: {} });
    assert.equal(paused.data.routine.enabled, false);
    const resumed = await api(origin, '/api/bots/agent_demo/routines/dep_seed/resume', { method: 'POST', revision, body: {} });
    assert.equal(resumed.data.routine.enabled, true);
    assert.deepEqual(resumed.data.routine.upcomingRunsAt, ['2032-01-01T00:00:00Z']);
    assert.equal(cloud.calls.filter(call => call.path === '/deployments/dep_seed/pause').length, 1);
    assert.equal(cloud.calls.filter(call => call.path === '/deployments/dep_seed/unpause').length, 1);
  });
});

test('invalid cron and timezone are rejected before any cloud write', async () => {
  const cloud = mockCloud();
  cloud.deployments.push(cloudDeployment('dep_seed', agentId));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    for (const body of [{ cron: '* * *' }, { cron: '* * * * * *' }, { cron: 'a b c d e' }, { timezone: 'Not/AZone' }]) {
      const result = await api(origin, '/api/bots/agent_demo/routines/dep_seed', { method: 'POST', revision, body });
      assert.equal(result.status, 400);
      assert.equal(result.data.error.code, 'INVALID_INPUT');
    }
    assert.equal(cloud.calls.some(call => call.method === 'POST' && call.path === '/deployments/dep_seed'), false);
  });
});

test('archive requires archived_at, hidden default list and empty upcoming runs', async () => {
  const cloud = mockCloud();
  cloud.deployments.push(cloudDeployment('dep_seed', agentId));
  cloud.deployments.push(cloudDeployment('dep_other', agentId, { name: '其它任务' }));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const archived = await api(origin, '/api/bots/agent_demo/routines/dep_seed', { method: 'DELETE', revision, body: {} });
    assert.equal(archived.status, 200);
    assert.deepEqual(archived.data, { routineId: 'dep_seed', archived: true });
    const list = await api(origin, '/api/bots/agent_demo/routines', { revision });
    assert.deepEqual(list.data.items.map(item => item.id), ['dep_other']);
    const detail = await api(origin, '/api/bots/agent_demo/routines/dep_seed', { revision });
    assert.equal(detail.status, 404);
    assert.equal(detail.data.error.code, 'ROUTINE_NOT_FOUND');
    const again = await api(origin, '/api/bots/agent_demo/routines/dep_seed', { method: 'DELETE', revision, body: {} });
    assert.equal(again.status, 200);
    assert.deepEqual(again.data, { routineId: 'dep_seed', archived: true });
    assert.equal(cloud.calls.filter(call => call.path === '/deployments/dep_seed/archive').length, 1);
  });
});

test('lost update receipt with applied cloud change is confirmed by fresh readback without replay', async () => {
  const cloud = mockCloud();
  cloud.deployments.push(cloudDeployment('dep_seed', agentId));
  cloud.hooks.set('POST /deployments/dep_seed', (call, state) => {
    const deployment = state.deployments.find(item => item.id === 'dep_seed');
    deployment.initial_events = [{ type: 'user.message', content: [{ type: 'text', text: '已应用' }] }];
    deployment.updated_at = '2026-04-01T00:00:00Z';
    return state.error(502);
  });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await api(origin, '/api/bots/agent_demo/routines/dep_seed', { method: 'POST', revision, body: { content: '已应用' } });
    assert.equal(result.status, 200);
    assert.equal(result.data.routine.content, '已应用');
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/deployments/dep_seed').length, 1);
  });
});

test('lost update receipt without cloud change stays UPDATE_OUTCOME_UNKNOWN and is not replayed', async () => {
  const cloud = mockCloud();
  cloud.deployments.push(cloudDeployment('dep_seed', agentId));
  cloud.hooks.set('POST /deployments/dep_seed', (call, state) => state.error(502));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await api(origin, '/api/bots/agent_demo/routines/dep_seed', { method: 'POST', revision, body: { content: '未应用' } });
    assert.equal(result.status, 502);
    assert.equal(result.data.error.code, 'UPDATE_OUTCOME_UNKNOWN');
    assert.equal(result.data.error.retryable, false);
    assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/deployments/dep_seed').length, 1);
  });
});

test('bot ownership, archived bot and not-found are enforced without writes', async () => {
  const cloud = mockCloud();
  cloud.deployments.push(cloudDeployment('dep_foreign', 'agent_other'));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const foreign = await api(origin, '/api/bots/agent_demo/routines/dep_foreign', { revision });
    assert.equal(foreign.status, 404);
    assert.equal(foreign.data.error.code, 'ROUTINE_NOT_FOUND');
    const missing = await api(origin, '/api/bots/agent_demo/routines/dep_missing', { revision });
    assert.equal(missing.status, 404);
    await api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision });
    const archived = await api(origin, '/api/bots/agent_demo/routines', { revision });
    assert.equal(archived.status, 410);
    assert.equal(archived.data.error.code, 'BOT_ARCHIVED');
    const paused = await api(origin, '/api/bots/agent_demo/routines/dep_foreign/pause', { method: 'POST', revision, body: {} });
    assert.equal(paused.status, 410);
    assert.equal(paused.data.error.code, 'BOT_ARCHIVED');
    const removed = await api(origin, '/api/bots/agent_demo/routines/dep_foreign', { method: 'DELETE', revision, body: {} });
    assert.equal(removed.status, 410);
    assert.equal(removed.data.error.code, 'BOT_ARCHIVED');
    assert.equal(cloud.calls.some(call => call.method === 'POST' && call.path.startsWith('/deployments')), false);
  });
});

test('read-only check endpoints confirm only uniquely matched cloud state', async () => {
  const cloud = mockCloud();
  cloud.deployments.push(cloudDeployment('dep_seed', agentId, {
    metadata: { qoderbot_routine_op: 'evt_known' }, updated_at: '2026-05-01T00:00:00Z',
  }));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const created = await api(origin, '/api/bots/agent_demo/routines/check-create', {
      method: 'POST', revision, body: { operationId: 'evt_known' },
    });
    assert.equal(created.data.status, 'confirmed');
    assert.equal(created.data.routine.id, 'dep_seed');
    const unknown = await api(origin, '/api/bots/agent_demo/routines/check-create', {
      method: 'POST', revision, body: { operationId: 'evt_missing' },
    });
    assert.deepEqual(unknown.data, { status: 'unknown', routine: null });
    const updated = await api(origin, '/api/bots/agent_demo/routines/dep_seed/check', {
      method: 'POST', revision,
      body: { operation: 'update', content: 'TEST ONLY routine content', baselineUpdatedAt: '2026-01-01T00:00:00Z' },
    });
    assert.equal(updated.data.status, 'confirmed');
    const stale = await api(origin, '/api/bots/agent_demo/routines/dep_seed/check', {
      method: 'POST', revision,
      body: { operation: 'update', content: 'TEST ONLY routine content', baselineUpdatedAt: '2026-05-01T00:00:00Z' },
    });
    assert.equal(stale.data.status, 'unknown');
    assert.equal(cloud.calls.some(call => call.method === 'POST' && call.path.startsWith('/deployments')), false);
  });
});

test('transient list failure can return a same-identity stale page, but a confirmed write blocks resurrection', async () => {
  const cloud = mockCloud();
  cloud.deployments.push(cloudDeployment('dep_seed', agentId));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const fresh = await api(origin, '/api/bots/agent_demo/routines', { revision });
    assert.equal(fresh.data.cache.source, 'cloud');
    assert.equal(fresh.data.cache.stale, false);
    cloud.hooks.set('GET /deployments', () => cloud.error(500));
    const stale = await api(origin, '/api/bots/agent_demo/routines', { revision });
    assert.equal(stale.status, 200);
    assert.equal(stale.data.cache.source, 'cache');
    assert.equal(stale.data.cache.stale, true);
    assert.equal(stale.data.items[0].id, 'dep_seed');
    cloud.hooks.delete('GET /deployments');
    const updated = await api(origin, '/api/bots/agent_demo/routines/dep_seed', { method: 'POST', revision, body: { content: '写后内容' } });
    assert.equal(updated.status, 200);
    cloud.hooks.set('GET /deployments', () => cloud.error(500));
    const blocked = await api(origin, '/api/bots/agent_demo/routines', { revision });
    assert.equal(blocked.status, 502);
    assert.equal(blocked.data.error.code, 'CLOUD_ERROR');
  });
});

test('path identifiers win over conflicting body fields', async () => {
  const cloud = mockCloud();
  cloud.deployments.push(cloudDeployment('dep_seed', agentId, { text: '原内容' }));
  cloud.deployments.push(cloudDeployment('dep_other', agentId, { name: '其它', text: '其它内容' }));
  cloud.deployments.push(cloudDeployment('dep_meta', 'agent_other', {
    name: '他人任务', metadata: { qoderbot_routine_op: 'evt_other' },
  }));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const updated = await api(origin, '/api/bots/agent_demo/routines/dep_seed', {
      method: 'POST', revision, body: { routineId: 'dep_other', content: '路径目标' },
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.data.routine.id, 'dep_seed');
    assert.equal(updated.data.routine.content, '路径目标');
    assert.equal(cloud.deployments.find(item => item.id === 'dep_other').initial_events[0].content[0].text, '其它内容');
    const created = await api(origin, '/api/bots/agent_demo/routines/check-create', {
      method: 'POST', revision, body: { operationId: 'evt_other', botId: 'agent_other' },
    });
    assert.deepEqual(created.data, { status: 'unknown', routine: null });
  });
});