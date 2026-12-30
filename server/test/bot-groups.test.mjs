import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { api, withApp, mockCloud, cloudAgent, deferred , textBody } from './helpers.mjs';

const group = { id: 'b936c5a0-5345-4a55-9d65-775466af1171', name: '工作' };
const otherGroup = { id: '9fbe879b-8c54-4947-868d-a7bbf348d542', name: '生活' };
const avatar = { shape: 'star', color: 'blue' };
const connect = async (origin, pat = 'test-only-group-pat') => {
  const result = await api(origin, '/api/config', { method: 'POST', body: { pat } });
  assert.equal(result.status, 200);
  return result.data.revision;
};
const move = (origin, revision, value = group, botId = 'agent_demo') =>
  api(origin, `/api/bots/${botId}/group`, { method: 'POST', body: { group: value }, revision });
const updates = cloud => cloud.calls.filter(call => call.method === 'POST' && call.path === '/agents/agent_demo');
const expectError = (result, status, code) => {
  assert.equal(result.status, status);
  assert.equal(result.data.error.code, code);
  assert.equal(result.data.error.retryable, false);
};

test('creation defaults to null group and rejects publishing a group through creation', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const body = { name: 'new', system: 'TEST ONLY', operationId: randomUUID() };
    const created = await api(origin, '/api/bots', { method: 'POST', body, revision });
    assert.equal(created.status, 201);
    assert.deepEqual(created.data.bot, { id: 'agent_2', name: 'new', avatar, group: null, kind: 'chat', welcomeEnabled: true });
    assert.equal(created.data.session.botId, 'agent_2');
    assert.equal(cloud.calls.find(call => call.method === 'POST' && call.path === '/agents').body.description,
      '{"shape":"star","color":"blue","group":null}');
    expectError(await api(origin, '/api/bots', { method: 'POST', body: { ...body, group }, revision }), 400, 'INVALID_INPUT');
    assert.equal(cloud.agents.length, 2);
  });
});

test('list and detail read legacy or invalid groups as null without cloud repairs', async () => {
  const cloud = mockCloud();
  const descriptions = [
    '{"shape":"moon","color":"cyan"}',
    JSON.stringify({ shape: 'moon', color: 'cyan', group }),
    ...[{}, [], 'bad', { ...group, id: 'bad' }, { ...group, name: ' 未分组 ' },
      { ...group, name: ' ' }, { ...group, name: 'x\n' }, { ...group, extra: true }]
      .map(group => JSON.stringify({ shape: 'moon', color: 'cyan', group })),
  ];
  cloud.agents.splice(0, cloud.agents.length, ...descriptions.map((description, i) =>
    cloudAgent(`agent_${i}`, { description })));
  cloud.sessions.splice(0);
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const listed = await api(origin, '/api/bots', { revision });
    for (let i = 0; i < descriptions.length; i++) {
      const bot = { id: `agent_${i}`, name: 'demo', avatar: { shape: 'moon', color: 'cyan' }, group: i === 1 ? group : null, kind: 'chat' };
      assert.deepEqual(listed.data.items[i], bot);
      assert.deepEqual((await api(origin, `/api/bots/agent_${i}`, { revision })).data, { bot, archived: false });
    }
    assert.equal(cloud.calls.some(call => call.method === 'POST' && call.path.startsWith('/agents')), false);
    assert.deepEqual(cloud.agents.map(agent => agent.description), descriptions);
  });
});

test('group update preserves all description fields including invalid avatars and never edits runtime configuration', async () => {
  const cloud = mockCloud();
  const description = { shape: '<svg>', color: 'url(x)', extra: { html: '<script>bad</script>' },
    __proto__: null, constructor: 'literal', group: { broken: true } };
  // JSON __proto__ must remain inert own data, not mutate an object prototype.
  const rawDescription = '{"__proto__":{"polluted":true},' + JSON.stringify(description).slice(1);
  cloud.agents[0].description = rawDescription;
  const before = structuredClone(cloud.agents[0]);
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const result = await move(origin, revision);
    assert.equal(result.status, 200);
    assert.deepEqual(result.data, { bot: { id: 'agent_demo', name: 'demo', avatar, group, kind: 'chat' } });
    const call = updates(cloud)[0];
    assert.deepEqual(Object.keys(call.body).sort(), ['description', 'version']);
    assert.equal(call.body.version, 1);
    assert.deepEqual(JSON.parse(call.body.description), { ...JSON.parse(rawDescription), group });
    assert.equal({}.polluted, undefined);
    assert.deepEqual(cloud.agents[0], { ...before, description: call.body.description, version: 2 });
    assert.deepEqual(app.locals.configStore.snapshot().cache.readBot('agent_demo'), result.data.bot);
    assert.equal(cloud.calls.some(call => call.method === 'POST' && call.path.startsWith('/sessions')), false);
  });
});

test('empty descriptions can initialize defaults but nonempty non-object JSON is never overwritten', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    for (const description of [undefined, null, '', '   ']) {
      cloud.agents[0].description = description;
      const result = await move(origin, revision);
      assert.equal(result.status, 200);
      assert.deepEqual(JSON.parse(updates(cloud).at(-1).body.description), { ...avatar, group });
    }
    for (const description of ['legacy description', '[]', 'null', '42', 'true', '"text"', '{bad', { shape: 'star' }]) {
      cloud.agents[0].description = description;
      const count = updates(cloud).length;
      expectError(await move(origin, revision), 409, 'BOT_DESCRIPTION_INVALID');
      assert.equal(updates(cloud).length, count);
      assert.deepEqual(cloud.agents[0].description, description);
    }
  });
});

test('group request must contain exactly group and rejects unsafe names before any upstream request', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const bodies = [undefined, null, [], {}, { group, extra: true }, { group, version: 1 },
      ...[false, [], 'group', {}, { ...group, extra: true }, { name: 'ok' },
        { ...group, id: 'bad' }, { ...group, id: '00000000-0000-0000-0000-000000000000' },
        ...['', '  ', ' 未分组 ', '𠮷'.repeat(51), 'a\nb', '\ta', 'a\u0000', 'a\u007f', 'a\u0085', '\ud800']
          .map(name => ({ ...group, name }))].map(group => ({ group }))];
    const before = cloud.calls.length;
    for (const body of bodies) {
      expectError(await api(origin, '/api/bots/agent_demo/group', { method: 'POST', body, revision }), 400, 'INVALID_INPUT');
    }
    assert.equal(cloud.calls.length, before);
    const result = await move(origin, revision, { ...group, name: `  ${'𠮷'.repeat(50)}  ` });
    assert.equal(result.status, 200);
    assert.deepEqual(result.data.bot.group, { ...group, name: '𠮷'.repeat(50) });
  });
});

test('merged description respects 2048 Unicode character limit and never truncates unknown fields', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const length = [...JSON.stringify({ extra: '', group })].length;
    cloud.agents[0].description = JSON.stringify({ extra: '𠮷'.repeat(2048 - length) });
    assert.equal((await move(origin, revision)).status, 200);
    assert.equal([...updates(cloud)[0].body.description].length, 2048);
    cloud.agents[0].description = JSON.stringify({ extra: '𠮷'.repeat(2049 - length) });
    expectError(await move(origin, revision), 400, 'INVALID_INPUT');
    assert.equal(updates(cloud).length, 1);
  });
});

test('same normalized group is cloud-confirmed without writing; remove group only updates description', async () => {
  const cloud = mockCloud();
  cloud.agents[0].description = JSON.stringify({ ...avatar, group });
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const same = await move(origin, revision, { ...group, name: ' 工作 ' });
    assert.equal(same.status, 200);
    assert.deepEqual(same.data.bot.group, group);
    assert.equal(updates(cloud).length, 0);
    assert.equal(cloud.calls.filter(call => call.path === '/agents/agent_demo' && call.method === 'GET').length, 1);
    const removed = await move(origin, revision, null);
    assert.equal(removed.status, 200);
    assert.equal(removed.data.bot.group, null);
    assert.deepEqual(JSON.parse(updates(cloud)[0].body.description), { ...avatar, group: null });
    assert.equal((await move(origin, revision, null)).status, 200);
    assert.equal(updates(cloud).length, 1);
    assert.equal(app.locals.configStore.snapshot().cache.readBot('agent_demo').group, null);
  });
});

test('archived agents reject group writes, including stale cloud reads of locally archived bots', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    cloud.agents[0].archived_at = '2026-02-01T00:00:00Z';
    expectError(await move(origin, revision), 410, 'BOT_ARCHIVED');
    cloud.agents[0].archived_at = null;
    expectError(await move(origin, revision), 410, 'BOT_ARCHIVED');
    assert.equal(updates(cloud).length, 0);
  });
});

test('missing or invalid Agent version cannot start a metadata update', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    for (const version of [undefined, null, '1', 0, -1, 1.2, Number.MAX_SAFE_INTEGER + 1]) {
      cloud.agents[0].version = version;
      expectError(await move(origin, revision), 502, 'CLOUD_ERROR');
    }
    assert.equal(updates(cloud).length, 0);
  });
});

test('metadata update does not block sending or open SSE and never rebuilds or cancels a running session', async () => {
  const cloud = mockCloud(), entered = deferred(), release = deferred();
  cloud.hooks.set('POST /agents/agent_demo', async () => { entered.resolve(); await release.promise; });
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const streamAbort = new AbortController();
    const stream = await fetch(`${origin}/api/sessions/sess_demo/stream`, {
      headers: { 'X-QoderBot-Revision': revision }, signal: AbortSignal.any([streamAbort.signal, AbortSignal.timeout(5000)]),
    });
    assert.equal(stream.status, 200);
    const reader = stream.body.getReader();
    const sessionBefore = structuredClone(cloud.sessions[0]);
    const pending = move(origin, revision);
    try {
      await entered.promise;
      assert.equal((await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('during metadata'), revision })).status, 202);
      assert.equal(cloud.sessions[0].status, 'running');
      release.resolve();
      assert.equal((await pending).status, 200);
      cloud.emit('sess_demo', { id: 'evt_group_chat', type: 'agent.message', content: [{ type: 'text', text: 'still streaming' }] });
      let received = '';
      while (!received.includes('still streaming')) {
        const { value, done } = await reader.read();
        assert.equal(done, false);
        received += new TextDecoder().decode(value);
      }
      assert.deepEqual(cloud.sessions[0].agent, sessionBefore.agent);
      assert.equal(cloud.sessions.length, 1);
      assert.equal(cloud.calls.some(call => call.path.endsWith('/cancel') || call.path.endsWith('/archive') || call.path === '/sessions' && call.method === 'POST'), false);
      cloud.sessions[0].status = 'idle';
      assert.equal((await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('same session continues'), revision })).status, 202);
      assert.equal(app.locals.configStore.snapshot().cache.readSession('sess_demo').environmentId, 'env_old');
    } finally { release.resolve(); await pending; streamAbort.abort(); await reader.cancel().catch(() => {}); }
  });
});

test('a pending chat preflight does not block group metadata updates', async () => {
  const cloud = mockCloud(), entered = deferred(), release = deferred();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    cloud.hooks.set('GET /sessions/sess_demo', async () => { entered.resolve(); await release.promise; });
    const send = api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('pending preflight'), revision });
    try {
      await entered.promise;
      assert.equal((await move(origin, revision)).status, 200);
    } finally { release.resolve(); assert.equal((await send).status, 202); }
  });
});

test('metadata writes serialize per Bot and block archive overlap, without locking other Bots', async () => {
  const cloud = mockCloud(), entered = deferred(), release = deferred();
  cloud.agents.push(cloudAgent('agent_other'));
  cloud.hooks.set('POST /agents/agent_demo', async () => { entered.resolve(); await release.promise; });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const pending = move(origin, revision);
    try {
      await entered.promise;
      expectError(await move(origin, revision, otherGroup), 409, 'BOT_UPDATE_CONFLICT');
      expectError(await api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision }), 409, 'BOT_BUSY');
      assert.equal((await move(origin, revision, otherGroup, 'agent_other')).status, 200);
      assert.equal(cloud.calls.some(call => call.path.endsWith('/archive')), false);
      assert.equal(updates(cloud).length, 1);
    } finally { release.resolve(); assert.equal((await pending).status, 200); }
  });
});

test('archive preflight locks out metadata writes before the archive POST is sent', async () => {
  const cloud = mockCloud(), entered = deferred(), release = deferred();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    cloud.hooks.set('GET /agents/agent_demo', async () => { entered.resolve(); await release.promise; });
    const archive = api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision });
    try {
      await entered.promise;
      expectError(await move(origin, revision), 409, 'BOT_UPDATE_CONFLICT');
      assert.equal(updates(cloud).length, 0);
    } finally { release.resolve(); assert.equal((await archive).status, 200); }
  });
});

test('cloud version conflict is explicit and never retried or written into the original cache', async () => {
  const cloud = mockCloud();
  cloud.hooks.set('POST /agents/agent_demo', () => { cloud.agents[0].version++; });
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const cache = app.locals.configStore.snapshot().cache;
    const before = cache.readBot('agent_demo');
    expectError(await move(origin, revision), 409, 'BOT_UPDATE_CONFLICT');
    assert.equal(updates(cloud).length, 1);
    assert.deepEqual(cache.readBot('agent_demo'), before);
    assert.equal(cloud.calls.filter(call => call.path === '/agents/agent_demo' && call.method === 'GET').length, 1);
    assert.equal((await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('conflict does not block chat'), revision })).status, 202);
  });
});

for (const failure of ['network', 'body', '5xx', 'wrong-id', 'old-version', 'wrong-group']) {
  test(`unknown update ${failure} reconciles only through a fresh exact Agent read with newer matching group`, async () => {
    const cloud = mockCloud();
    cloud.hooks.set('POST /agents/agent_demo', call => {
      cloud.agents[0].description = call.body.description;
      cloud.agents[0].version++;
      if (failure === 'network') throw new TypeError('TEST ONLY response lost');
      if (failure === 'body') return new Response('{bad', { headers: { 'content-type': 'application/json' } });
      if (failure === '5xx') return cloud.error(503);
      if (failure === 'wrong-id') return cloud.json({ ...cloud.agents[0], id: 'agent_other' });
      if (failure === 'old-version') return cloud.json({ ...cloud.agents[0], version: 1 });
      return cloud.json({ ...cloud.agents[0], description: JSON.stringify({ ...avatar, group: otherGroup }) });
    });
    await withApp(cloud, async (origin, app) => {
      const revision = await connect(origin);
      const result = await move(origin, revision);
      assert.equal(result.status, 200);
      assert.deepEqual(result.data.bot.group, group);
      assert.deepEqual(app.locals.configStore.snapshot().cache.readBot('agent_demo'), result.data.bot);
      assert.equal(updates(cloud).length, 1);
      const reads = cloud.calls.filter(call => call.path === '/agents/agent_demo' && call.method === 'GET');
      assert.equal(reads.length, 2);
      assert.notEqual(reads[0].signal, reads[1].signal);
    });
  });
}

for (const confirmation of ['unchanged-version', 'wrong-group', 'unavailable', 'archived', 'wrong-id']) {
  test(`unverifiable update (${confirmation}) remains unknown despite cache contents and does not block chat`, async () => {
    const cloud = mockCloud();
    let submitted = false;
    cloud.hooks.set('POST /agents/agent_demo', () => { submitted = true; throw new TypeError('TEST ONLY uncertain update'); });
    cloud.hooks.set('GET /agents/agent_demo', () => {
      if (!submitted) return;
      if (confirmation === 'unavailable') return cloud.error(503);
      return cloud.json({ ...cloud.agents[0], id: confirmation === 'wrong-id' ? 'other' : 'agent_demo',
        version: confirmation === 'unchanged-version' ? 1 : 2,
        archived_at: confirmation === 'archived' ? '2026-01-01T00:00:00Z' : null,
        description: JSON.stringify({ ...avatar, group: confirmation === 'wrong-group' ? otherGroup : group }) });
    });
    await withApp(cloud, async (origin, app) => {
      const revision = await connect(origin);
      const cache = app.locals.configStore.snapshot().cache;
      cache.upsertBot({ id: 'agent_demo', name: 'demo', avatar, group });
      const generation = cache.generation;
      expectError(await move(origin, revision), 502, 'UPDATE_OUTCOME_UNKNOWN');
      assert.equal(updates(cloud).length, 1);
      assert.equal(cache.generation, generation);
      assert.deepEqual(cache.readBot('agent_demo'), { id: 'agent_demo', name: 'demo', avatar, group, kind: 'chat' });
      cloud.hooks.delete('GET /agents/agent_demo');
      assert.equal((await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('unknown metadata is not a chat blocker'), revision })).status, 202);
    });
  });
}

test('cloud-confirmed group updates return success with cache warning if SQLite fails afterwards', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    cloud.hooks.set('POST /agents/agent_demo', () => { app.locals.configStore.snapshot().cache.close(); });
    const result = await move(origin, revision);
    assert.equal(result.status, 200);
    assert.deepEqual(result.data, { bot: { id: 'agent_demo', name: 'demo', avatar, group, kind: 'chat' } });
    assert.equal(result.headers.get('x-qoderbot-cache-status'), 'error');
    assert.equal(result.headers.get('x-qoderbot-revision'), revision);
    assert.equal(updates(cloud).length, 1);
  });
});

test('group cache survives stale list fallback; confirmed moves invalidate pages, not sessions or history', async () => {
  const cloud = mockCloud();
  cloud.agents[0].description = JSON.stringify({ ...avatar, group });
  cloud.events.set('sess_demo', [{ id: 'evt_keep', type: 'user.message', content: [{ type: 'text', text: 'keep' }] }]);
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    await api(origin, '/api/bots', { revision });
    await api(origin, '/api/sessions/sess_demo/messages', { revision });
    cloud.hooks.set('GET /agents', () => cloud.error(503));
    const stale = await api(origin, '/api/bots', { revision });
    assert.equal(stale.status, 200);
    assert.equal(stale.data.cache.stale, true);
    assert.deepEqual(stale.data.items[0].group, group);
    const cache = app.locals.configStore.snapshot().cache;
    const session = cache.readSession('sess_demo'), history = cache.listMessages('sess_demo');
    const generation = cache.generation;
    assert.equal((await move(origin, revision, otherGroup)).status, 200);
    assert.ok(cache.generation > generation);
    assert.equal(cache.readPage(JSON.stringify(['bots', null])), null);
    assert.deepEqual(cache.readSession('sess_demo'), session);
    assert.deepEqual(cache.listMessages('sess_demo'), history);
    cloud.hooks.delete('GET /agents');
    assert.deepEqual((await api(origin, '/api/bots', { revision })).data.items[0].group, otherGroup);
  });
});

test('a delayed old Bot list cannot overwrite the cache or pages after a confirmed group update', async () => {
  const cloud = mockCloud(), entered = deferred(), release = deferred();
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const old = structuredClone(cloud.agents);
    cloud.hooks.set('GET /agents', async () => { entered.resolve(); await release.promise; return cloud.json({ data: old, has_more: false, next_page: null }); });
    const pending = api(origin, '/api/bots', { revision });
    try {
      await entered.promise;
      assert.equal((await move(origin, revision)).status, 200);
      release.resolve();
      await pending;
      const cache = app.locals.configStore.snapshot().cache;
      assert.deepEqual(cache.readBot('agent_demo').group, group);
      assert.equal(cache.readPage(JSON.stringify(['bots', null])), null);
    } finally { release.resolve(); await pending; }
  });
});

for (const lateResult of ['success', '401']) {
  test(`late PAT-A ${lateResult} cannot write or disconnect PAT-B with identical Agent IDs`, async () => {
    const cloud = mockCloud(), entered = deferred(), release = deferred(), upstreamDone = deferred();
    const accounts = new Map([
      ['Bearer group-scope-a', cloudAgent()],
      ['Bearer group-scope-b', cloudAgent('agent_demo', { description: JSON.stringify({ ...avatar, group: otherGroup }) })],
    ]);
    cloud.hooks.set('GET /agents', call => cloud.json({ data: [accounts.get(call.headers.get('authorization'))], has_more: false, next_page: null }));
    cloud.hooks.set('GET /agents/agent_demo', call => cloud.json(accounts.get(call.headers.get('authorization'))));
    cloud.hooks.set('POST /agents/agent_demo', async call => {
      const agent = accounts.get(call.headers.get('authorization'));
      if (call.headers.get('authorization') === 'Bearer group-scope-a') {
        entered.resolve(); await release.promise;
        upstreamDone.resolve();
        if (lateResult === '401') return cloud.error(401);
      }
      agent.description = call.body.description; agent.version++;
      return cloud.json(agent);
    });
    await withApp(cloud, async (origin, app) => {
      const revisionA = await connect(origin, 'group-scope-a');
      const pending = move(origin, revisionA);
      try {
        await entered.promise;
        const revisionB = await connect(origin, 'group-scope-b');
        const cache = app.locals.configStore.snapshot().cache;
        // PAT-B has an independent metadata lock, even though Agent IDs match.
        const updatedB = { ...otherGroup, name: '生活2' };
        assert.equal((await move(origin, revisionB, updatedB)).status, 200);
        const generation = cache.generation;
        release.resolve();
        expectError(await pending, 409, 'CONFIG_CHANGED');
        await upstreamDone.promise;
        assert.deepEqual(cache.readBot('agent_demo').group, updatedB);
        assert.equal(cache.generation, generation);
        const config = await api(origin, '/api/config');
        assert.equal(config.data.configured, true);
        assert.equal(config.data.revision, revisionB);
        assert.equal((await api(origin, '/api/bots/agent_demo', { revision: revisionB })).status, 200);
      } finally { release.resolve(); await pending; }
    });
  });
}

test('configuration change during update preflight prevents any cloud write', async () => {
  const cloud = mockCloud(), entered = deferred(), release = deferred();
  await withApp(cloud, async origin => {
    const first = await connect(origin);
    cloud.hooks.set('GET /agents/agent_demo', async () => { entered.resolve(); await release.promise; });
    const pending = move(origin, first);
    try {
      await entered.promise;
      await connect(origin, 'another-test-group-pat');
      release.resolve();
      expectError(await pending, 409, 'CONFIG_CHANGED');
      assert.equal(updates(cloud).length, 0);
    } finally { release.resolve(); await pending; }
  });
});

// A confirmed Session/message write must not replay a Bot projection read before a group move.
test('in-flight message confirmation preserves a newer group and caches the confirmed session and user message', async () => {
  const cloud = mockCloud(), entered = deferred(), release = deferred();
  cloud.hooks.set('POST /sessions/sess_demo/events', async () => { entered.resolve(); await release.promise; });
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const cache = app.locals.configStore.snapshot().cache;
    assert.equal(cache.readBot('agent_demo').group, null);
    const pending = api(origin, '/api/sessions/sess_demo/messages', {
      method: 'POST', ...textBody('message spanning group move'), revision,
    });
    try {
      await entered.promise;
      assert.equal((await move(origin, revision)).status, 200);
      assert.deepEqual(cache.readBot('agent_demo').group, group);
      release.resolve();
      const result = await pending;
      assert.equal(result.status, 202);
      assert.deepEqual(result.data, { sessionId: 'sess_demo', userMessage: {
        id: 'evt_user_1', sessionId: 'sess_demo', role: 'user', text: 'message spanning group move',
        images: [], createdAt: '2026-01-03T00:00:00Z', speaker: null, sender: null,
      } });
      assert.deepEqual(cache.readSession('sess_demo'), {
        id: 'sess_demo', botId: 'agent_demo', environmentId: 'env_old', status: 'idle', archived: false,
        createdAt: '2026-01-02T00:00:00Z',
      });
      assert.deepEqual(cache.listMessages('sess_demo'), [result.data.userMessage]);
      assert.deepEqual(JSON.parse(cloud.agents[0].description).group, group);
      assert.deepEqual(cache.readBot('agent_demo').group, group);
      assert.equal(cloud.sessions.length, 1);
      assert.equal(cloud.calls.some(call => call.path.endsWith('/cancel') || call.path.endsWith('/archive')
        || call.path === '/sessions' && call.method === 'POST'), false);
    } finally { release.resolve(); await pending; }
  });
});

test('in-flight session creation preserves a newer group while caching the confirmed new session', async () => {
  const cloud = mockCloud(), entered = deferred(), release = deferred();
  cloud.sessions.splice(0);
  cloud.events.clear();
  cloud.hooks.set('POST /sessions', async () => { entered.resolve(); await release.promise; });
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const cache = app.locals.configStore.snapshot().cache;
    assert.equal(cache.readBot('agent_demo').group, null);
    assert.equal(cache.readSession('sess_1'), null);
    const pending = api(origin, '/api/bots/agent_demo/session', { method: 'POST', body: {}, revision });
    try {
      await entered.promise;
      assert.equal((await move(origin, revision)).status, 200);
      assert.deepEqual(cache.readBot('agent_demo').group, group);
      release.resolve();
      const result = await pending;
      assert.equal(result.status, 200);
      assert.deepEqual(result.data, { session: {
        id: 'sess_1', botId: 'agent_demo', environmentId: 'env_default', status: 'running', archived: false,
        createdAt: '2026-01-02T00:00:00Z',
        welcome: { status: 'sent', messageId: 'evt_user_1' },
      } });
      assert.deepEqual(cache.readSession('sess_1'), result.data.session);
      assert.deepEqual(JSON.parse(cloud.agents[0].description).group, group);
      assert.deepEqual(cache.readBot('agent_demo').group, group);
      assert.equal(cloud.sessions.length, 1);
      assert.equal(cloud.calls.filter(call => call.path === '/sessions' && call.method === 'POST').length, 1);
      assert.equal(cloud.calls.some(call => call.path.endsWith('/cancel') || call.path.endsWith('/archive')), false);
    } finally { release.resolve(); await pending; }
  });
});
