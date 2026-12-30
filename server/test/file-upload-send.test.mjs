import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { api, withApp, mockCloud, cloudSession, buildMultipart, textBody } from './helpers.mjs';
import { ROUTINE_TOOL, SKILL_TOOL, LIST_PEER_BOTS_TOOL, SEND_BOT_MESSAGE_TOOL } from '../bot-format.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const connect = async origin => (await api(origin, '/api/config', { method: 'POST', body: { pat: 'test-only-pat' } })).data.revision;
const send = (origin, revision, parts) => {
  const { body, contentType } = buildMultipart(parts);
  return api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', rawBody: body, revision, headers: { 'Content-Type': contentType } });
};

test('纯文本 multipart 发送 202', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await send(origin, revision, [{ field: 'text', value: '你好' }]);
    assert.equal(result.status, 202);
    assert.deepEqual(result.data.userMessage.images, []);
  });
});

test('图片发送：content 含 base64 块，响应带 data，缓存仅元数据', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const result = await send(origin, revision, [{ field: 'text', value: '看图' }, { field: 'image', filename: 'a.png', type: 'image/png', buffer: PNG }]);
    assert.equal(result.status, 202);
    assert.equal(result.data.userMessage.images[0].data, PNG.toString('base64'));
    const events = cloud.calls.filter(call => call.method === 'POST' && call.path.endsWith('/events'));
    assert.equal(events.length, 1);
    assert.equal(events[0].body.events[0].content[1].source.type, 'base64');
    const cached = app.locals.configStore.snapshot().cache.listMessages('sess_demo');
    assert.equal(cached[0].images[0].data, null);
    assert.equal(cached[0].images[0].mediaType, 'image/png');
  });
});

test('文件发送：先上传挂载后发送，附注入正文', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await send(origin, revision, [{ field: 'text', value: '读文件' }, { field: 'file', filename: 'n.md', type: 'text/markdown', buffer: Buffer.from('# hi') }]);
    assert.equal(result.status, 202);
    assert.ok(result.data.userMessage.text.includes('[附件] n.md 已挂载到 /mnt/session/uploads/'));
    const paths = cloud.calls.map(call => call.method + ' ' + call.path);
    assert.ok(paths.indexOf('POST /files') >= 0);
    assert.ok(paths.indexOf('POST /files') < paths.findIndex(p => p.endsWith('/events')));
    assert.ok(paths.some(p => p.endsWith('/resources')));
  });
});

test('纯文件无文本：附注成为正文', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await send(origin, revision, [{ field: 'text', value: '' }, { field: 'file', filename: 'n.md', type: 'text/markdown', buffer: Buffer.from('# hi') }]);
    assert.equal(result.status, 202);
    assert.ok(result.data.userMessage.text.startsWith('[附件] n.md'));
  });
});

test('伪装图片 415 且零云写调用', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await send(origin, revision, [{ field: 'text', value: 'x' }, { field: 'image', filename: 'evil.png', type: 'image/png', buffer: Buffer.from('MZ') }]);
    assert.equal(result.status, 415);
    assert.equal(result.data.error.code, 'FILE_TYPE_UNSUPPORTED');
    assert.equal(cloud.calls.filter(c => c.method === 'POST' && !c.path.endsWith('/config')).length, 0);
  });
});

test('上传失败为明确拒绝，不发送消息', async () => {
  const cloud = mockCloud();
  cloud.hooks.set('POST /files', () => cloud.error(503));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await send(origin, revision, [{ field: 'text', value: 'x' }, { field: 'file', filename: 'n.md', type: 'text/markdown', buffer: Buffer.from('hi') }]);
    assert.equal(result.status, 502);
    assert.equal(result.data.error.code, 'CLOUD_ERROR');
    assert.equal(cloud.calls.filter(c => c.path.endsWith('/events')).length, 0);
  });
});

test('发送未知不重发，缓存为空', async () => {
  const cloud = mockCloud();
  cloud.hooks.set('POST /sessions/sess_demo/events', () => { throw new Error('network'); });
  await withApp(cloud, async (origin, app) => {
    const revision = await connect(origin);
    const result = await send(origin, revision, [{ field: 'text', value: 'x' }, { field: 'image', filename: 'a.png', type: 'image/png', buffer: PNG }]);
    assert.equal(result.data.error.code, 'SEND_OUTCOME_UNKNOWN');
    assert.equal(app.locals.configStore.snapshot().cache.listMessages('sess_demo').length, 0);
  });
});

test('旧 Bot 无文件工具：发文件 409，发图片仍 202', async () => {
  const cloud = mockCloud();
  const legacy = cloudSession('sess_demo', 'agent_demo', { agent: { id: 'agent_demo', tools: [] } });
  cloud.hooks.set('GET /sessions/sess_demo', () => cloud.json(legacy));
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const fileResult = await send(origin, revision, [{ field: 'text', value: 'x' }, { field: 'file', filename: 'n.md', type: 'text/markdown', buffer: Buffer.from('hi') }]);
    assert.equal(fileResult.status, 409);
    assert.equal(fileResult.data.error.code, 'FILE_TOOLS_UNAVAILABLE');
    assert.equal(cloud.calls.filter(c => c.method === 'POST' && c.path === '/files').length, 0);
    const imageResult = await send(origin, revision, [{ field: 'text', value: 'x' }, { field: 'image', filename: 'a.png', type: 'image/png', buffer: PNG }]);
    assert.equal(imageResult.status, 202);
  });
});

test('空文本无附件 400；超量图片 400；JSON 发送 400', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    assert.equal((await send(origin, revision, [{ field: 'text', value: '  ' }])).status, 400);
    const image = { field: 'image', filename: 'a.png', type: 'image/png', buffer: PNG };
    assert.equal((await send(origin, revision, [{ field: 'text', value: 'x' }, ...Array(5).fill(image)])).status, 400);
    assert.equal((await api(origin, '/api/sessions/sess_demo/messages', { method: 'POST', body: { text: 'json' }, revision })).status, 400);
  });
});

test('新建 Bot 云 tools 为全内置工具集', async () => {
  const cloud = mockCloud();
  await withApp(cloud, async origin => {
    const revision = await connect(origin);
    const result = await api(origin, '/api/bots', { method: 'POST', revision, body: { name: 'tools-bot', system: 'TEST ONLY: name=tools-bot', avatar: { shape: 'star', color: 'blue' }, operationId: randomUUID() } });
    assert.equal(result.status, 201);
    const created = cloud.calls.find(call => call.method === 'POST' && call.path === '/agents');
    assert.deepEqual(created.body.tools, [{ type: 'agent_toolset_20260401' }, ROUTINE_TOOL, SKILL_TOOL, LIST_PEER_BOTS_TOOL, SEND_BOT_MESSAGE_TOOL]);
  });
});