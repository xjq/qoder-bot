// 用法: QODER_PROBE_PAT=<pat> node scripts/probe-file-tools.mjs
// 补探针：带 Read 工具的 Agent 能否读取挂载文件；同名文件挂载路径行为。
const BASE = 'https://api.qoder.com/api/v1/cloud';
const PAT = process.env.QODER_PROBE_PAT;
if (!PAT) { console.error('missing QODER_PROBE_PAT'); process.exit(1); }
const headers = { authorization: `Bearer ${PAT}` };
const log = (...args) => console.log(...args);
async function call(method, path, body, isForm = false) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) { if (isForm) init.body = body; else { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(body); } }
  const res = await fetch(BASE + path, init);
  let data = null; try { data = await res.json(); } catch {}
  return { status: res.status, data };
}
function upload(name, buffer, type) {
  const form = new FormData();
  form.append('file', new Blob([buffer], { type }), name);
  form.append('name', name);
  return call('POST', '/files', form, true);
}
const envs = await call('GET', '/environments?limit=100');
const env = envs.data?.data?.find(e => e.name === 'qoder-bot-env');
if (!env) { log('NOENV'); process.exit(2); }
const agent = await call('POST', '/agents', { name: `qoderbot_probe_tools_${Date.now()}`, model: 'auto',
  tools: [{ type: 'agent_toolset_20260401', enabled_tools: ['Read', 'Glob', 'Grep'] }] });
log('AGENT', agent.status, agent.data?.id ?? JSON.stringify(agent.data?.error));
const session = await call('POST', '/sessions', { agent: agent.data.id, environment_id: env.id });
log('SESSION', session.status, session.data?.id ?? JSON.stringify(session.data?.error));
const sid = session.data.id;
const marker = `MARKER-${Date.now()}`;
const file = await upload('probe-read.md', Buffer.from(`# probe\n${marker}\n`), 'text/markdown');
log('UPLOAD', file.status, file.data?.id);
const mount = await call('POST', `/sessions/${sid}/resources`, { type: 'file', file_id: file.data.id });
log('MOUNT', mount.status, mount.data?.mount_path);
await call('POST', `/sessions/${sid}/events`, { events: [{ type: 'user.message', content: [{ type: 'text', text: `用 Read 工具读取 ${mount.data.mount_path}，原样输出文件内容。` }] }] });
let reply = '(timeout)';
for (let i = 0; i < 60; i++) {
  await new Promise(r => setTimeout(r, 3000));
  const events = await call('GET', `/sessions/${sid}/events?limit=100&order=desc`);
  const message = events.data?.data?.find(e => e.type === 'agent.message');
  const text = message?.content?.filter(b => b.type === 'text').map(b => b.text).join('') ?? '';
  const status = await call('GET', `/sessions/${sid}`);
  if (text.includes(marker)) { reply = text; break; }
  if (status.data?.status === 'idle' && text) { reply = text; break; }
  if (status.data?.status === 'idle' && !text) {
    const toolUse = events.data?.data?.find(e => e.type === 'agent.tool_use');
    if (toolUse) log('TOOLUSE', JSON.stringify({ name: toolUse.name, input: toolUse.input }));
  }
}
log('REPLY', reply);
log('READ_OK', reply.includes(marker));
// 同名文件挂载路径
const a = await upload('same-name.md', Buffer.from('AAA\n'), 'text/markdown');
const b = await upload('same-name.md', Buffer.from('BBB\n'), 'text/markdown');
const ma = await call('POST', `/sessions/${sid}/resources`, { type: 'file', file_id: a.data.id });
const mb = await call('POST', `/sessions/${sid}/resources`, { type: 'file', file_id: b.data.id });
log('SAMENAME', ma.status, ma.data?.mount_path, '|', mb.status, mb.data?.mount_path ?? mb.data?.error?.message);
log('CLEANUP_IDS', JSON.stringify({ agent: agent.data?.id, session: sid, files: [file.data?.id, a.data?.id, b.data?.id] }));