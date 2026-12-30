import test from 'node:test';
import assert from 'node:assert/strict';
import { api, withApp, mockCloud, deferred } from './helpers.mjs';
import { createSkillService } from '../skill-service.mjs';
import { AppError } from '../errors.mjs';
import { LIST_PEER_BOTS_TOOL, SEND_BOT_MESSAGE_TOOL } from '../bot-format.mjs';

const connect = async origin => (await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } })).data.revision;
const agentId = 'agent_demo';
const validInput = { name: 'my-skill', description: '当用户要求保存可复用技能时使用', content: '# 步骤\n做某事并验证。' };
const toolCall = (id, input = validInput) => ({ id, type: 'agent.custom_tool_use', name: 'create_skill', input });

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

function seedSkill(cloud, id, metadata = {}) {
  const skill = { id, type: 'skill', display_title: id.replace('skill_', ''), source: 'custom',
    latest_version: '1700000000000000', metadata, created_at: '2026-12-13T00:00:00Z', updated_at: '2026-12-13T00:00:00Z' };
  cloud.skills.push(skill);
  return skill;
}

function fakeService(overrides = {}) {
  const context = {
    cache: { id: 'cache-one', generation: 0 }, revision: 'rev-one', signal: undefined,
    isCurrent: () => true, assertCurrent() {}, markStale() {}, cacheWarning() {},
    client: overrides.client,
  };
  const botService = { assertLive: overrides.assertLive ?? (async () => ({ id: agentId })), archivedLocally: () => false,
    bindBotSkill: overrides.bindBotSkill ?? (async () => ({})) };
  const service = createSkillService({ botService });
  return { service, context };
}

test('golden path creates one skill via bare-file multipart, appends the binding and answers the agent', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  cloud.emit('sess_demo', { id: 'anchor', type: 'fixture.anchor' });
  seedSkill(cloud, 'skill_seed');
  cloud.agents[0].skills = [{ type: 'custom', skill_id: 'skill_seed' }];
  await withApp(cloud, async origin => {
    const revision = await connect(origin), controller = new AbortController();
    try {
      const next = await openStream(origin, revision, controller, 'anchor');
      cloud.emit('sess_demo', toolCall('evt_skill'));
      const frame = await next();
      assert.equal(frame.event.type, 'skill.result');
      assert.equal(frame.frameId, 'evt_skill');
      assert.equal(frame.event.eventId, 'evt_skill');
      assert.equal(frame.event.status, 'created');
      assert.equal(frame.event.error, null);
      assert.deepEqual(frame.event.skill, { id: 'skill_1', name: 'my-skill' });
      const creates = cloud.calls.filter(call => call.method === 'POST' && call.path === '/skills');
      assert.equal(creates.length, 1);
      assert.equal(creates[0].headers.get('idempotency-key'), null);
      const files = creates[0].form.getAll('files');
      assert.equal(files.length, 1);
      assert.equal(files[0].name, 'my-skill/SKILL.md');
      const markdown = await files[0].text();
      assert.match(markdown, /^---\nname: my-skill\ndescription: "当用户要求保存可复用技能时使用"\n---\n\n/);
      assert.ok(markdown.endsWith(validInput.content + '\n'));
      assert.deepEqual(JSON.parse(creates[0].form.get('metadata')), { qoderbot_skill_op: 'evt_skill' });
      const binds = cloud.calls.filter(call => call.method === 'POST' && call.path === '/agents/agent_demo');
      assert.equal(binds.length, 1);
      assert.deepEqual(binds[0].body, { skills: [{ type: 'custom', skill_id: 'skill_seed' }, { type: 'custom', skill_id: 'skill_1' }], version: 1 });
      const agent = cloud.agents[0];
      assert.equal(agent.version, 2);
      assert.equal(agent.name, 'qoderbot_demo');
      assert.equal(agent.system, 'TEST ONLY');
      assert.equal(agent.description, '{"shape":"star","color":"blue"}');
      assert.deepEqual(agent.tools, [{ type: 'agent_toolset_20260401' }, LIST_PEER_BOTS_TOOL, SEND_BOT_MESSAGE_TOOL]);
      const result = cloud.calls.find(call => call.method === 'POST' && call.path === '/sessions/sess_demo/events');
      assert.equal(result.body.events[0].type, 'user.custom_tool_result');
      assert.equal(result.body.events[0].custom_tool_use_id, 'evt_skill');
      assert.match(result.body.events[0].content[0].text, /skill_1/);
      assert.match(result.body.events[0].content[0].text, /当前会话不会自动变更/);
    } finally { controller.abort(); }
  });
});

test('bind 409 conflict exposes created_unbound with the skill id and never re-creates or retries', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  cloud.emit('sess_demo', { id: 'anchor', type: 'fixture.anchor' });
  cloud.hooks.set('POST /agents/agent_demo', () => cloud.error(409));
  await withApp(cloud, async origin => {
    const revision = await connect(origin), controller = new AbortController();
    try {
      const next = await openStream(origin, revision, controller, 'anchor');
      cloud.emit('sess_demo', toolCall('evt_half'));
      const frame = await next();
      assert.equal(frame.event.type, 'skill.result');
      assert.equal(frame.event.status, 'created_unbound');
      assert.deepEqual(frame.event.skill, { id: 'skill_1', name: 'my-skill' });
      assert.equal(frame.event.error.code, 'BOT_UPDATE_CONFLICT');
      assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/skills').length, 1);
      assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/agents/agent_demo').length, 1);
      const result = cloud.calls.find(call => call.method === 'POST' && call.path === '/sessions/sess_demo/events');
      assert.match(result.body.events[0].content[0].text, /skill_1/);
      assert.match(result.body.events[0].content[0].text, /不要自动重试创建/);
    } finally { controller.abort(); }
  });
});

test('bind 5xx with unconfirmed readback stays unknown but keeps the created skill id', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  cloud.emit('sess_demo', { id: 'anchor', type: 'fixture.anchor' });
  cloud.hooks.set('POST /agents/agent_demo', () => cloud.error(502));
  await withApp(cloud, async origin => {
    const revision = await connect(origin), controller = new AbortController();
    try {
      const next = await openStream(origin, revision, controller, 'anchor');
      cloud.emit('sess_demo', toolCall('evt_bind_unknown'));
      const frame = await next();
      assert.equal(frame.event.status, 'unknown');
      assert.deepEqual(frame.event.skill, { id: 'skill_1', name: 'my-skill' });
      assert.equal(frame.event.error.code, 'UPDATE_OUTCOME_UNKNOWN');
      assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/skills').length, 1);
      assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/agents/agent_demo').length, 1);
      assert.ok(cloud.calls.some(call => call.method === 'GET' && call.path === '/agents/agent_demo'));
    } finally { controller.abort(); }
  });
});

test('invalid tool input fails with zero cloud writes and still answers the agent', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  cloud.emit('sess_demo', { id: 'anchor', type: 'fixture.anchor' });
  await withApp(cloud, async origin => {
    const revision = await connect(origin), controller = new AbortController();
    try {
      const next = await openStream(origin, revision, controller, 'anchor');
      const badInputs = [
        { ...validInput, name: '' }, { ...validInput, name: '../evil' }, { ...validInput, name: 'UPPER' },
        { ...validInput, name: 'a'.repeat(65) }, { ...validInput, name: 'bad name' }, { ...validInput, name: 'bad\u0000name' },
        { ...validInput, name: '-lead' }, { ...validInput, content: '   ' }, { ...validInput, content: 'x\0y' },
        { ...validInput, description: 'line\nbreak' }, { ...validInput, description: 'x'.repeat(1025) },
        { name: 'my-skill', content: 'body' }, { ...validInput, extra: 'field' },
      ];
      for (const [index, input] of badInputs.entries()) {
        cloud.emit('sess_demo', toolCall(`evt_bad_${index}`, input));
        let frame;
        do { frame = await next(); } while (frame.event.type === 'cursor');
        assert.equal(frame.event.type, 'skill.result');
        assert.equal(frame.event.status, 'failed');
        assert.equal(frame.event.error.code, 'INVALID_INPUT');
        assert.equal(frame.event.skill, null);
      }
      assert.equal(cloud.calls.some(call => call.method === 'POST' && call.path === '/skills'), false);
      assert.equal(cloud.calls.some(call => call.method === 'POST' && call.path === '/agents/agent_demo'), false);
      const result = cloud.calls.find(call => call.method === 'POST' && call.path === '/sessions/sess_demo/events');
      assert.equal(result.body.events[0].type, 'user.custom_tool_result');
    } finally { controller.abort(); }
  });
});

test('explicit upstream rejections are sanitized failures, never fake success', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  cloud.emit('sess_demo', { id: 'anchor', type: 'fixture.anchor' });
  await withApp(cloud, async origin => {
    const revision = await connect(origin), controller = new AbortController();
    try {
      const next = await openStream(origin, revision, controller, 'anchor');
      for (const [status, code] of [[400, 'INVALID_INPUT'], [403, 'CLOUD_FORBIDDEN'], [429, 'CLOUD_RATE_LIMIT'], [413, 'INVALID_INPUT']]) {
        cloud.hooks.set('POST /skills', () => cloud.error(status));
        cloud.emit('sess_demo', toolCall(`evt_reject_${status}`));
        let frame;
        do { frame = await next(); } while (frame.event.type === 'cursor');
        assert.equal(frame.event.status, 'failed');
        assert.equal(frame.event.error.code, code);
        assert.equal(frame.event.skill, null);
        assert.equal(JSON.stringify(frame.event).includes('TEST ONLY upstream secret'), false);
      }
      assert.equal(cloud.skills.length, 0);
      assert.equal(cloud.calls.some(call => call.method === 'POST' && call.path === '/agents/agent_demo'), false);
    } finally { controller.abort(); }
  });
});

test('lost create receipt reads back by metadata once and continues without replay', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  cloud.emit('sess_demo', { id: 'anchor', type: 'fixture.anchor' });
  cloud.hooks.set('POST /skills', (call, state) => {
    seedSkill(state, 'skill_lost');
    state.skills.at(-1).metadata = { qoderbot_skill_op: 'evt_lost' };
    state.skills.at(-1).display_title = 'my-skill';
    return cloud.error(502);
  });
  await withApp(cloud, async origin => {
    const revision = await connect(origin), controller = new AbortController();
    try {
      const next = await openStream(origin, revision, controller, 'anchor');
      cloud.emit('sess_demo', toolCall('evt_lost'));
      const frame = await next();
      assert.equal(frame.event.status, 'created');
      assert.deepEqual(frame.event.skill, { id: 'skill_lost', name: 'my-skill' });
      assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/skills').length, 1);
      assert.ok(cloud.calls.some(call => call.method === 'GET' && call.path === '/skills'));
      const binds = cloud.calls.filter(call => call.method === 'POST' && call.path === '/agents/agent_demo');
      assert.equal(binds.length, 1);
      assert.deepEqual(binds[0].body.skills, [{ type: 'custom', skill_id: 'skill_lost' }]);
    } finally { controller.abort(); }
  });
});

test('unknown create without a unique readback match stays unknown and is never replayed', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  cloud.emit('sess_demo', { id: 'anchor', type: 'fixture.anchor' });
  cloud.hooks.set('POST /skills', () => cloud.error(502));
  await withApp(cloud, async origin => {
    const revision = await connect(origin), controller = new AbortController();
    try {
      const next = await openStream(origin, revision, controller, 'anchor');
      cloud.emit('sess_demo', toolCall('evt_unknown'));
      const frame = await next();
      assert.equal(frame.event.status, 'unknown');
      assert.equal(frame.event.error.code, 'SKILL_CREATE_OUTCOME_UNKNOWN');
      assert.equal(frame.event.skill, null);
      assert.equal(cloud.calls.filter(call => call.method === 'POST' && call.path === '/skills').length, 1);
      assert.ok(cloud.calls.some(call => call.method === 'GET' && call.path === '/skills'));
      assert.equal(cloud.calls.some(call => call.method === 'POST' && call.path === '/agents/agent_demo'), false);
    } finally { controller.abort(); }
  });
});

test('unregistered custom tool names still degrade to cursor frames', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  cloud.emit('sess_demo', { id: 'anchor', type: 'fixture.anchor' });
  await withApp(cloud, async origin => {
    const revision = await connect(origin), controller = new AbortController();
    try {
      const next = await openStream(origin, revision, controller, 'anchor');
      cloud.emit('sess_demo', { id: 'evt_other_tool', type: 'agent.custom_tool_use', name: 'not_registered', input: {} });
      const frame = await next();
      assert.equal(frame.event.type, 'cursor');
      assert.equal(frame.frameId, 'evt_other_tool');
      assert.equal(cloud.calls.some(call => call.method === 'POST' && call.path === '/skills'), false);
    } finally { controller.abort(); }
  });
});

test('read-only check-create confirms binding, exposes created_unbound and keeps unknown without writes', { timeout: 10000 }, async () => {
  const cloud = mockCloud();
  seedSkill(cloud, 'skill_bound', { qoderbot_skill_op: 'evt_bound' });
  seedSkill(cloud, 'skill_unbound', { qoderbot_skill_op: 'evt_unbound' });
  seedSkill(cloud, 'skill_dup_a', { qoderbot_skill_op: 'evt_dup' });
  seedSkill(cloud, 'skill_dup_b', { qoderbot_skill_op: 'evt_dup' });
  cloud.agents[0].skills = [{ type: 'custom', skill_id: 'skill_bound' }];
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const confirmed = await api(origin, '/api/bots/agent_demo/skills/check-create', {
      method: 'POST', revision, body: { operationId: 'evt_bound' },
    });
    assert.equal(confirmed.status, 200);
    assert.deepEqual(confirmed.data, { status: 'confirmed', skill: { id: 'skill_bound', name: 'bound' } });
    const unbound = await api(origin, '/api/bots/agent_demo/skills/check-create', {
      method: 'POST', revision, body: { operationId: 'evt_unbound' },
    });
    assert.deepEqual(unbound.data, { status: 'created_unbound', skill: { id: 'skill_unbound', name: 'unbound' } });
    const unknown = await api(origin, '/api/bots/agent_demo/skills/check-create', {
      method: 'POST', revision, body: { operationId: 'evt_missing' },
    });
    assert.deepEqual(unknown.data, { status: 'unknown', skill: null });
    const duplicated = await api(origin, '/api/bots/agent_demo/skills/check-create', {
      method: 'POST', revision, body: { operationId: 'evt_dup' },
    });
    assert.deepEqual(duplicated.data, { status: 'unknown', skill: null });
    const nameMismatch = await api(origin, '/api/bots/agent_demo/skills/check-create', {
      method: 'POST', revision, body: { operationId: 'evt_bound', name: 'other-name' },
    });
    assert.deepEqual(nameMismatch.data, { status: 'unknown', skill: null });
    const badName = await api(origin, '/api/bots/agent_demo/skills/check-create', {
      method: 'POST', revision, body: { operationId: 'evt_bound', name: '../evil' },
    });
    assert.equal(badName.status, 400);
    assert.equal(cloud.calls.some(call => call.method === 'POST' && (call.path === '/skills' || call.path.startsWith('/agents/'))), false);
  });
});

test('same event id is merged in flight with exactly one create and one bind', async () => {
  const entered = deferred(), release = deferred();
  let creates = 0, binds = 0;
  const client = {
    createSkill: async () => {
      creates++;
      entered.resolve();
      await release.promise;
      return { id: 'skill_one', type: 'skill', display_title: 'my-skill', metadata: { qoderbot_skill_op: 'evt_same' } };
    },
    listSkills: async () => ({ data: [], has_more: false }),
  };
  const { service, context } = fakeService({ client, bindBotSkill: async (ctx, botId, skillId) => {
    assert.equal(botId, agentId); assert.equal(skillId, 'skill_one'); binds++;
  } });
  const call = { id: 'evt_same', name: 'create_skill', input: validInput };
  const first = service.createFromToolCall(context, agentId, call);
  const second = service.createFromToolCall(context, agentId, call);
  await entered.promise;
  release.resolve();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(creates, 1);
  assert.equal(binds, 1);
  assert.deepEqual(a, b);
  assert.equal(a.status, 'created');
});

test('non-unique metadata readback is not evidence and stays unknown', async () => {
  const client = {
    createSkill: async () => { throw new AppError('SKILL_CREATE_OUTCOME_UNKNOWN'); },
    listSkills: async () => ({ data: [
      { id: 'skill_a', type: 'skill', display_title: 'my-skill', metadata: { qoderbot_skill_op: 'evt_dup' } },
      { id: 'skill_b', type: 'skill', display_title: 'my-skill', metadata: { qoderbot_skill_op: 'evt_dup' } },
    ], has_more: false }),
  };
  const { service, context } = fakeService({ client, bindBotSkill: async () => { throw new Error('must not bind'); } });
  await assert.rejects(service.createFromToolCall(context, agentId, { id: 'evt_dup', name: 'create_skill', input: validInput }),
    { code: 'SKILL_CREATE_OUTCOME_UNKNOWN' });
});

test('a pre-existing same-name skill without association metadata is never treated as this create', async () => {
  const client = {
    createSkill: async () => { throw new AppError('SKILL_CREATE_OUTCOME_UNKNOWN'); },
    listSkills: async () => ({ data: [
      { id: 'skill_old', type: 'skill', display_title: 'my-skill', metadata: {} },
    ], has_more: false }),
  };
  const { service, context } = fakeService({ client });
  await assert.rejects(service.createFromToolCall(context, agentId, { id: 'evt_new', name: 'create_skill', input: validInput }),
    { code: 'SKILL_CREATE_OUTCOME_UNKNOWN' });
});

test('in-flight config change aborts before binding and discards the late create receipt', async () => {
  let current = true;
  const entered = deferred(), release = deferred();
  let binds = 0, reads = 0;
  const client = {
    createSkill: async () => {
      entered.resolve();
      await release.promise;
      return { id: 'skill_late', type: 'skill', display_title: 'my-skill', metadata: {} };
    },
    listSkills: async () => { reads++; return { data: [], has_more: false }; },
  };
  const { service, context } = fakeService({ client, bindBotSkill: async () => { binds++; } });
  context.isCurrent = () => current;
  context.assertCurrent = () => { if (!current) throw new AppError('CONFIG_CHANGED'); };
  const pending = service.createFromToolCall(context, agentId, { id: 'evt_switch', name: 'create_skill', input: validInput });
  await entered.promise;
  current = false;
  release.resolve();
  await assert.rejects(pending, { code: 'CONFIG_CHANGED' });
  assert.equal(binds, 0);
  assert.equal(reads, 0);
});

test('archived bot rejects the tool call before any cloud write', async () => {
  let creates = 0;
  const client = { createSkill: async () => { creates++; return {}; }, listSkills: async () => ({ data: [], has_more: false }) };
  const { service, context } = fakeService({ client, assertLive: async () => { throw new AppError('BOT_ARCHIVED'); } });
  await assert.rejects(service.createFromToolCall(context, agentId, { id: 'evt_archived', name: 'create_skill', input: validInput }),
    { code: 'BOT_ARCHIVED' });
  assert.equal(creates, 0);
});

test('already-bound skill is an idempotent no-write success', async () => {
  const cloud = mockCloud();
  cloud.emit('sess_demo', { id: 'anchor', type: 'fixture.anchor' });
  cloud.hooks.set('POST /skills', (call, state) => {
    seedSkill(state, 'skill_again');
    state.skills.at(-1).display_title = 'my-skill';
    return cloud.json(state.skills.at(-1));
  });
  cloud.agents[0].skills = [{ type: 'custom', skill_id: 'skill_again' }];
  await withApp(cloud, async origin => {
    const revision = await connect(origin), controller = new AbortController();
    try {
      const next = await openStream(origin, revision, controller, 'anchor');
      cloud.emit('sess_demo', toolCall('evt_idempotent'));
      const frame = await next();
      assert.equal(frame.event.status, 'created');
      assert.deepEqual(frame.event.skill, { id: 'skill_again', name: 'my-skill' });
      assert.equal(cloud.calls.some(call => call.method === 'POST' && call.path === '/agents/agent_demo'), false);
    } finally { controller.abort(); }
  });
});