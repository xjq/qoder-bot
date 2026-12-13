import test from 'node:test';
import assert from 'node:assert/strict';
import { api, withApp, mockCloud, cloudAgent, deferred , textBody } from './helpers.mjs';

const avatar = { shape: 'moon', color: 'cyan' };
const group = { id: '11111111-1111-4111-8111-111111111111', name: '工作' };
const connect = async (origin, pat = 'test-only-rename-pat') => {
  const result = await api(origin, '/api/config', { method: 'POST', body: { pat } });
  assert.equal(result.status, 200);
  return result.data.revision;
};
const rename = (origin, revision, name = '新名字', id = 'agent_demo') =>
  api(origin, `/api/bots/${id}/name`, { method: 'POST', body: { name }, revision });
const check = (origin, revision, name = '新名字') =>
  api(origin, '/api/bots/agent_demo/name/check', { method: 'POST', body: { name }, revision });
const writes = cloud => cloud.calls.filter(call => call.path === '/agents/agent_demo' && call.method === 'POST');
const expectError = (result, status, code) => {
  assert.equal(result.status, status);
  assert.equal(result.data.error.code, code);
  assert.equal(result.data.error.retryable, false);
};

test('rename publishes prefixed name and updates only an exact default system prompt', async () => {
  const cloud = mockCloud();
  cloud.agents[0].system = '你是demo，可以完成各种各样的任务。';
  cloud.agents[0].description = JSON.stringify({ ...avatar, group, extra: { keep: true } });
  const before = structuredClone(cloud.agents[0]);
  const session = structuredClone(cloud.sessions[0]);
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const result = await rename(origin, revision, '  中文 $& $$  ');
    assert.equal(result.status, 200);
    assert.deepEqual(result.data, { bot: { id: 'agent_demo', name: '中文 $& $$', avatar, group, kind: 'chat' } });
    assert.deepEqual(writes(cloud)[0].body, {
      name: 'qoderbot_中文 $& $$', system: '你是中文 $& $$，可以完成各种各样的任务。', version: 1,
    });
    assert.deepEqual(cloud.agents[0], { ...before, ...writes(cloud)[0].body, version: 2 });
    assert.deepEqual(cloud.sessions[0], session);
    assert.deepEqual(app.locals.configStore.snapshot().cache.readBot('agent_demo'), result.data.bot);
    assert.equal(cloud.calls.some(call => call.method === 'POST' && call.path.startsWith('/sessions')), false);
  });
});

test('custom system prompts and descriptions are preserved verbatim through rename', async () => {
  const cloud = mockCloud();
  cloud.agents[0].system = 'Customized demo prompt stays untouched';
  cloud.agents[0].description = 'legacy non-JSON description';
  const before = structuredClone(cloud.agents[0]);
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    assert.equal((await rename(origin, revision)).status, 200);
    assert.deepEqual(writes(cloud)[0].body, { name: 'qoderbot_新名字', version: 1 });
    assert.deepEqual(cloud.agents[0], { ...before, name: 'qoderbot_新名字', version: 2 });
  });
});

test('same name is confirmed from the cloud without writing and checks need a matching observation', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    assert.equal((await check(origin, revision, 'demo')).data.confirmed, false);
    assert.equal((await rename(origin, revision, ' demo ')).status, 200);
    assert.equal((await check(origin, revision, 'demo')).data.confirmed, true);
    assert.equal((await check(origin, revision, 'other')).data.confirmed, false);
    assert.equal(writes(cloud).length, 0);
  });
});

test('rename validates an exact name-only body and Unicode boundaries before cloud access', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const bodies = [undefined, null, [], {}, { name: 1 }, { name: 'ok', system: 'override' },
      { name: 'ok', version: 1 }, { name: 'ok', description: '{}' },
      ...['', ' ', '𠮷'.repeat(101), 'a\nb', '\ta', 'a\u0000', 'a\u007f', 'a\u0085', '\ud800'].map(name => ({ name }))];
    const before = cloud.calls.length;
    for (const body of bodies) {
      for (const suffix of ['name', 'name/check']) {
        expectError(await api(origin, `/api/bots/agent_demo/${suffix}`, { method: 'POST', body, revision }), 400, 'INVALID_INPUT');
      }
    }
    assert.equal(cloud.calls.length, before);
    assert.equal((await rename(origin, revision, `  ${'𠮷'.repeat(100)}  `)).status, 200);
    assert.equal([...writes(cloud)[0].body.name].length, 109);
  });
});

test('archived Bots cannot be renamed even when a later cloud read reports unarchived', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    cloud.agents[0].archived_at = '2026-01-01T00:00:00Z';
    expectError(await rename(origin, revision), 410, 'BOT_ARCHIVED');
    const state = await check(origin, revision);
    assert.equal(state.data.archived, true);
    assert.equal(state.data.confirmed, false);
    cloud.agents[0].archived_at = null;
    expectError(await rename(origin, revision), 410, 'BOT_ARCHIVED');
    assert.equal(writes(cloud).length, 0);
  });
});

test('invalid versions and a cloud OCC conflict never write a cached renamed Bot or retry', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const cache = app.locals.configStore.snapshot().cache;
    const before = cache.readBot('agent_demo');
    for (const version of [undefined, null, '1', 0, -1, 1.2, Number.MAX_SAFE_INTEGER + 1]) {
      cloud.agents[0].version = version;
      expectError(await rename(origin, revision), 502, 'CLOUD_ERROR');
    }
    assert.equal(writes(cloud).length, 0);
    cloud.agents[0].version = 1;
    cloud.hooks.set('POST /agents/agent_demo', () => { cloud.agents[0].version++; });
    expectError(await rename(origin, revision), 409, 'BOT_UPDATE_CONFLICT');
    assert.deepEqual(cache.readBot('agent_demo'), before);
    assert.equal(writes(cloud).length, 1);
  });
});

for (const lost of ['network', 'body', '5xx', 'wrong-id', 'old-version', 'wrong-name', 'wrong-system']) {
  test(`unknown rename ${lost} confirms exact name and system through a fresh newer cloud read`, async () => {
    const cloud = mockCloud();
    cloud.agents[0].system = '你是demo，可以完成各种各样的任务。';
    cloud.hooks.set('POST /agents/agent_demo', call => {
      Object.assign(cloud.agents[0], call.body, { version: call.body.version + 1 });
      if (lost === 'network') throw new TypeError('TEST ONLY lost response');
      if (lost === 'body') return new Response('{bad', { headers: { 'Content-Type': 'application/json' } });
      if (lost === '5xx') return cloud.error(503);
      return cloud.json({ ...cloud.agents[0], ...(lost === 'wrong-id' ? { id: 'other' }
        : lost === 'old-version' ? { version: 1 } : lost === 'wrong-name' ? { name: 'qoderbot_wrong' } : { system: 'wrong' }) });
    });
    await withApp(cloud, async (origin, app) => {
      const revision = await connect(origin);
      const result = await rename(origin, revision);
      assert.equal(result.status, 200);
      assert.equal(result.data.bot.name, '新名字');
      assert.equal(app.locals.configStore.snapshot().cache.readBot('agent_demo').name, '新名字');
      assert.equal(writes(cloud).length, 1);
      const reads = cloud.calls.filter(call => call.path === '/agents/agent_demo' && call.method === 'GET');
      assert.equal(reads.length, 2);
      assert.notEqual(reads[0].signal, reads[1].signal);
    });
  });
}

for (const evidence of ['old-version', 'wrong-name', 'wrong-system', 'archived', 'unavailable']) {
  test(`unknown rename with ${evidence} evidence stays unconfirmed until a precise read succeeds`, async () => {
    const cloud = mockCloud();
    cloud.agents[0].system = '你是demo，可以完成各种各样的任务。';
    cloud.hooks.set('POST /agents/agent_demo', () => { throw new TypeError('TEST ONLY unknown'); });
    await withApp(cloud, async (origin, app) => {
      const revision = await connect(origin);
      const cache = app.locals.configStore.snapshot().cache;
      const generation = cache.generation;
      expectError(await rename(origin, revision), 502, 'UPDATE_OUTCOME_UNKNOWN');
      cloud.hooks.set('GET /agents/agent_demo', () => evidence === 'unavailable' ? cloud.error(503) : cloud.json({
        ...cloud.agents[0], version: evidence === 'old-version' ? 1 : 2,
        name: evidence === 'wrong-name' ? 'qoderbot_wrong' : 'qoderbot_新名字',
        system: evidence === 'wrong-system' ? 'wrong' : '你是新名字，可以完成各种各样的任务。',
        archived_at: evidence === 'archived' ? '2026-01-01T00:00:00Z' : null,
      }));
      const result = await check(origin, revision);
      if (evidence === 'unavailable') assert.equal(result.status, 502);
      else { assert.equal(result.status, 200); assert.equal(result.data.confirmed, false); }
      if (evidence !== 'archived') assert.equal(cache.generation, generation);
      assert.equal(writes(cloud).length, 1);
      if (evidence !== 'archived') {
        cloud.hooks.delete('GET /agents/agent_demo');
        cloud.agents[0].name = 'qoderbot_新名字'; cloud.agents[0].system = '你是新名字，可以完成各种各样的任务。'; cloud.agents[0].version = 2;
        const confirmed = await check(origin, revision);
        assert.equal(confirmed.data.confirmed, true);
        assert.equal(cache.readBot('agent_demo').name, '新名字');
        assert.equal(writes(cloud).length, 1);
      }
    });
  });
}

test('rename shares the metadata lock with group updates and archive but does not block other Bots or chat', async () => {
  const cloud = mockCloud(), entered = deferred(), release = deferred();
  cloud.agents.push(cloudAgent('agent_other'));
  cloud.hooks.set('POST /agents/agent_demo', async () => { entered.resolve(); await release.promise; });
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const pending = rename(origin, revision);
    try {
      await entered.promise;
      expectError(await rename(origin, revision, 'another'), 409, 'BOT_UPDATE_CONFLICT');
      expectError(await api(origin, '/api/bots/agent_demo/group', { method: 'POST', body: { group }, revision }), 409, 'BOT_UPDATE_CONFLICT');
      expectError(await api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision }), 409, 'BOT_BUSY');
      assert.equal((await rename(origin, revision, 'other name', 'agent_other')).status, 200);
      assert.equal((await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('same session'), revision })).status, 202);
      assert.equal(cloud.sessions[0].status, 'running');
      assert.equal(cloud.sessions.length, 1);
      assert.equal(cloud.calls.some(call => call.path.endsWith('/cancel') || call.path.endsWith('/archive')), false);
    } finally { release.resolve(); assert.equal((await pending).status, 200); }
  });
});

test('a group update or archive preflight blocks overlapping rename writes', async () => {
  for (const action of ['group', 'archive']) {
    const cloud = mockCloud(), entered = deferred(), release = deferred();
    await withApp(cloud, async origin => {
      const revision = await connect(origin);
      cloud.hooks.set('GET /agents/agent_demo', async () => { entered.resolve(); await release.promise; });
      const pending = action === 'group'
        ? api(origin, '/api/bots/agent_demo/group', { method: 'POST', body: { group }, revision })
        : api(origin, '/api/bots/agent_demo', { method: 'DELETE', body: {}, revision });
      try {
        await entered.promise;
        expectError(await rename(origin, revision), 409, 'BOT_UPDATE_CONFLICT');
        assert.equal(writes(cloud).length, 0);
      } finally { release.resolve(); assert.equal((await pending).status, 200); }
    });
  }
});

test('rename leaves a running SSE subscription open and continues the same conversation', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const controller = new AbortController();
    const stream = await fetch(`${origin}/api/sessions/sess_demo/stream`, {
      headers: { 'X-QoderBot-Revision': revision }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
    });
    assert.equal(stream.status, 200);
    const reader = stream.body.getReader();
    try {
      cloud.sessions[0].status = 'running';
      assert.equal((await rename(origin, revision)).status, 200);
      cloud.emit('sess_demo', { id: 'evt_renamed_reply', type: 'agent.message', content: [{ type: 'text', text: 'same stream after rename' }] });
      let received = '';
      while (!received.includes('same stream after rename')) {
        const { value, done } = await reader.read();
        assert.equal(done, false);
        received += new TextDecoder().decode(value);
      }
      cloud.sessions[0].status = 'idle';
      assert.equal((await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('continue'), revision })).status, 202);
      assert.equal(cloud.sessions.length, 1);
      assert.equal(cloud.calls.some(call => call.path.endsWith('/cancel') || call.path === '/sessions' && call.method === 'POST'), false);
    } finally { controller.abort(); await reader.cancel().catch(() => {}); }
  });
});

test('a delayed old Bot list cannot overwrite renamed cache, sessions or message history', async () => {
  const cloud = mockCloud(), entered = deferred(), release = deferred();
  cloud.events.set('sess_demo', [{ id: 'evt_keep', type: 'user.message', content: [{ type: 'text', text: 'keep' }] }]);
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    await api(origin, '/api/bots', { revision });
    await api(origin, '/api/sessions/sess_demo/messages', { revision });
    const cache = app.locals.configStore.snapshot().cache;
    const session = cache.readSession('sess_demo'), history = cache.listMessages('sess_demo');
    const old = structuredClone(cloud.agents);
    cloud.hooks.set('GET /agents', async () => { entered.resolve(); await release.promise; return cloud.json({ data: old, has_more: false, next_page: null }); });
    const pending = api(origin, '/api/bots', { revision });
    try {
      await entered.promise;
      assert.equal((await rename(origin, revision)).status, 200);
      release.resolve(); await pending;
      assert.equal(cache.readBot('agent_demo').name, '新名字');
      assert.equal(cache.readPage(JSON.stringify(['bots', null])), null);
      assert.deepEqual(cache.readSession('sess_demo'), session);
      assert.deepEqual(cache.listMessages('sess_demo'), history);
      cloud.hooks.set('GET /agents', () => cloud.error(503));
      const unavailable = await api(origin, '/api/bots', { revision });
      assert.equal(unavailable.status, 502);
      assert.equal(unavailable.data.error.code, 'CLOUD_ERROR');
    } finally { release.resolve(); await pending; }
  });
});

test('in-flight message confirmation preserves the renamed Bot rather than replaying its old projection', async () => {
  const cloud = mockCloud(), entered = deferred(), release = deferred();
  cloud.hooks.set('POST /sessions/sess_demo/events', async () => { entered.resolve(); await release.promise; });
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const pending = api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', ...textBody('keep message'), revision });
    try {
      await entered.promise;
      assert.equal((await rename(origin, revision)).status, 200);
      release.resolve();
      const result = await pending;
      assert.equal(result.status, 202);
      const cache = app.locals.configStore.snapshot().cache;
      assert.equal(cache.readBot('agent_demo').name, '新名字');
      assert.deepEqual(cache.listMessages('sess_demo'), [result.data.userMessage]);
      assert.equal(cloud.sessions.length, 1);
    } finally { release.resolve(); await pending; }
  });
});

test('configuration change during rename preflight prevents any cloud write', async () => {
  const cloud = mockCloud(), entered = deferred(), release = deferred();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    cloud.hooks.set('GET /agents/agent_demo', async () => { entered.resolve(); await release.promise; });
    const pending = rename(origin, revision);
    try {
      await entered.promise;
      await connect(origin, 'test-only-rename-other-pat');
      release.resolve();
      expectError(await pending, 409, 'CONFIG_CHANGED');
      assert.equal(writes(cloud).length, 0);
    } finally { release.resolve(); await pending; }
  });
});

test('a late rename response cannot write into or invalidate the newly activated PAT cache', async () => {
  const cloud = mockCloud(), entered = deferred(), release = deferred(), done = deferred();
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    cloud.hooks.set('POST /agents/agent_demo', async call => {
      entered.resolve(); await release.promise;
      done.resolve();
      return cloud.json({ ...cloud.agents[0], name: call.body.name, version: 2 });
    });
    const pending = rename(origin, revision);
    try {
      await entered.promise;
      cloud.agents[0].name = 'qoderbot_new identity';
      const next = await connect(origin, 'test-only-rename-other-pat');
      const cache = app.locals.configStore.snapshot().cache, generation = cache.generation;
      release.resolve();
      expectError(await pending, 409, 'CONFIG_CHANGED');
      await done.promise;
      assert.equal(cache.generation, generation);
      assert.equal(cache.readBot('agent_demo').name, 'new identity');
      assert.equal((await api(origin, '/api/config')).data.revision, next);
    } finally { release.resolve(); await pending; }
  });
});

test('an overlapping read-only rename confirmation cannot roll back a newer cloud synchronization', async () => {
  const cloud = mockCloud(), entered = deferred(), release = deferred();
  cloud.hooks.set('POST /agents/agent_demo', () => { throw new TypeError('TEST ONLY unknown'); });
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    expectError(await rename(origin, revision), 502, 'UPDATE_OUTCOME_UNKNOWN');
    cloud.hooks.set('GET /agents/agent_demo', async () => {
      entered.resolve(); await release.promise;
      return cloud.json({ ...cloud.agents[0], name: 'qoderbot_新名字', version: 2 });
    });
    const pending = check(origin, revision);
    try {
      await entered.promise;
      cloud.agents[0].name = 'qoderbot_newer'; cloud.agents[0].version = 3;
      await api(origin, '/api/bots', { revision });
      release.resolve();
      assert.equal((await pending).data.confirmed, false);
      assert.equal(app.locals.configStore.snapshot().cache.readBot('agent_demo').name, 'newer');
    } finally { release.resolve(); await pending; }
  });
});

for (const path of ['success', 'unknown-read', 'no-write']) {
  test(`late ${path} rename projection cannot overwrite a newer synchronized cloud name or group`, async () => {
    const cloud = mockCloud(), entered = deferred(), release = deferred();
    await withApp(cloud, async (origin, app) => {
      const revision = await connect(origin);
      let reads = 0;
      const old = { ...cloud.agents[0], name: path === 'no-write' ? 'qoderbot_demo' : 'qoderbot_新名字', version: path === 'no-write' ? 1 : 2 };
      if (path === 'success') cloud.hooks.set('POST /agents/agent_demo', async () => {
        Object.assign(cloud.agents[0], old); entered.resolve(); await release.promise; return cloud.json(old);
      });
      else if (path === 'unknown-read') cloud.hooks.set('POST /agents/agent_demo', () => {
        Object.assign(cloud.agents[0], old); throw new TypeError('TEST ONLY lost response');
      });
      cloud.hooks.set('GET /agents/agent_demo', async () => {
        if (++reads === (path === 'unknown-read' ? 2 : path === 'no-write' ? 1 : -1)) {
          entered.resolve(); await release.promise; return cloud.json(old);
        }
      });
      const pending = rename(origin, revision, path === 'no-write' ? 'demo' : '新名字');
      try {
        await entered.promise;
        cloud.agents[0].name = 'qoderbot_newer'; cloud.agents[0].version = 3;
        cloud.agents[0].description = JSON.stringify({ ...avatar, group });
        await api(origin, '/api/bots', { revision });
        const cache = app.locals.configStore.snapshot().cache;
        release.resolve();
        expectError(await pending, 502, 'UPDATE_OUTCOME_UNKNOWN');
        assert.equal(cache.readBot('agent_demo').name, 'newer');
        assert.deepEqual(cache.readBot('agent_demo').group, group);
        assert.equal(writes(cloud).length, path === 'no-write' ? 0 : 1);
      } finally { release.resolve(); await pending; }
    });
  });
}

for (const missing of ['description', 'metadata', 'archived_at']) {
  test(`a success body missing ${missing} must be precisely reread without losing retained Bot fields`, async () => {
    const cloud = mockCloud();
    cloud.agents[0].description = JSON.stringify({ ...avatar, group });
    cloud.agents[0].metadata = { qoderbot_welcome_v1: 'enabled' };
    cloud.hooks.set('POST /agents/agent_demo', call => {
      Object.assign(cloud.agents[0], call.body, { version: call.body.version + 1 });
      const partial = { ...cloud.agents[0] }; delete partial[missing];
      return cloud.json(partial);
    });
    await withApp(cloud, async (origin, app) => {
      const revision = await connect(origin);
      const result = await rename(origin, revision);
      assert.equal(result.status, 200);
      assert.deepEqual(result.data.bot, { id: 'agent_demo', name: '新名字', avatar, group, kind: 'chat', welcomeEnabled: true });
      assert.deepEqual(app.locals.configStore.snapshot().cache.readBot('agent_demo'), result.data.bot);
      assert.equal(cloud.calls.filter(call => call.path === '/agents/agent_demo' && call.method === 'GET').length, 2);
      assert.equal(writes(cloud).length, 1);
    });
  });
}

for (const bad of [123, null, {}, [], true]) {
  test(`invalid metadata value ${JSON.stringify(bad)} requires a fresh read instead of dropping welcome state`, async () => {
    const cloud = mockCloud();
    cloud.agents[0].metadata = { qoderbot_welcome_v1: 'enabled' };
    cloud.hooks.set('POST /agents/agent_demo', call => {
      Object.assign(cloud.agents[0], call.body, { version: call.body.version + 1 });
      return cloud.json({ ...cloud.agents[0], metadata: { qoderbot_welcome_v1: bad } });
    });
    await withApp(cloud, async (origin, app) => {
      const revision = await connect(origin);
      const result = await rename(origin, revision);
      assert.equal(result.status, 200);
      assert.equal(result.data.bot.welcomeEnabled, true);
      assert.equal(app.locals.configStore.snapshot().cache.readBot('agent_demo').welcomeEnabled, true);
      assert.equal(cloud.calls.filter(call => call.path === '/agents/agent_demo' && call.method === 'GET').length, 2);
      assert.equal(writes(cloud).length, 1);
    });
  });
}

test('a cloud-confirmed rename returns success with a cache warning if SQLite fails afterwards', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    cloud.hooks.set('POST /agents/agent_demo', () => { app.locals.configStore.snapshot().cache.close(); });
    const result = await rename(origin, revision);
    assert.equal(result.status, 200);
    assert.equal(result.data.bot.name, '新名字');
    assert.equal(result.headers.get('x-qoderbot-cache-status'), 'error');
    assert.equal(writes(cloud).length, 1);
  });
});
