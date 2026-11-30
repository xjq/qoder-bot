// 用法: QODER_PROBE_PAT=<pat> node scripts/probe-file-upload.mjs
// 一次性取证脚本：文件类型矩阵、大小上限、base64 识图、挂载读取、downloadable 行为。
// 绝不打印 PAT/Authorization；创建的云资源 ID 输出供清理授权，不自动删除。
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
const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
function upload(name, buffer, type) {
  const form = new FormData();
  form.append('file', new Blob([buffer], { type }), name);
  form.append('name', name);
  return call('POST', '/files', form, true);
}
const samples = [
  ['note.md', Buffer.from('# hello\n'), 'text/markdown'],
  ['data.csv', Buffer.from('a,b\n1,2\n'), 'text/csv'],
  ['code.py', Buffer.from('print(1)\n'), 'text/x-python'],
  ['config.json', Buffer.from('{"a":1}'), 'application/json'],
  ['dockerfile', Buffer.from('FROM scratch\n'), 'application/octet-stream'],
  ['pixel.png', PNG_1PX, 'image/png'],
  ['pixel.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]), 'image/jpeg'],
  ['doc.pdf', Buffer.from('%PDF-1.4\n%%EOF\n'), 'application/pdf'],
  ['sheet.xlsx', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ['archive.zip', Buffer.from([0x50, 0x4b, 0x03, 0x04]), 'application/zip'],
  ['audio.mp3', Buffer.from([0x49, 0x44, 0x33, 0x03]), 'audio/mpeg'],
  ['video.mp4', Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]), 'video/mp4'],
];
const uploaded = {};
for (const [name, buffer, type] of samples) {
  const r = await upload(name, buffer, type);
  log('TYPE', name, r.status, r.status === 200 ? r.data.id : (r.data?.error?.type + ': ' + r.data?.error?.message));
  if (r.status === 200) uploaded[name] = r.data;
}
for (const mb of [4, 5, 6]) {
  const r = await upload(`big-${mb}mb.txt`, Buffer.alloc(mb * 1024 * 1024, 0x61), 'text/plain');
  log('SIZE', mb + 'MB', r.status, r.data?.error?.message ?? r.data?.size_bytes);
  if (r.status === 200) uploaded[`big-${mb}mb.txt`] = r.data;
}
const envs = await call('GET', '/environments?limit=100');
const env = envs.data?.data?.find(e => e.name === 'qoder-bot-env');
if (!env) { log('NOENV', 'qoder-bot-env 不存在，先运行主应用创建'); process.exit(2); }
const agent = await call('POST', '/agents', { name: `qoderbot_probe_${Date.now()}`, model: 'auto', tools: [] });
log('AGENT', agent.status, agent.data?.id ?? JSON.stringify(agent.data?.error));
const session = await call('POST', '/sessions', { agent: agent.data.id, environment_id: env.id });
log('SESSION', session.status, session.data?.id ?? JSON.stringify(session.data?.error));
const sid = session.data.id;
const imgSend = await call('POST', `/sessions/${sid}/events`, { events: [{ type: 'user.message', content: [
  { type: 'text', text: '这张图片是什么颜色？只回答颜色。' },
  { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG_1PX.toString('base64') } }] }] });
log('IMGSEND', imgSend.status, imgSend.data?.error?.message ?? 'accepted');
async function waitReply(marker) {
  for (let i = 0; i < 60; i++) {
    await new Promise(r => setTimeout(r, 3000));
    const events = await call('GET', `/sessions/${sid}/events?limit=100&order=desc`);
    const reply = events.data?.data?.find(e => e.type === 'agent.message');
    const text = reply?.content?.filter(b => b.type === 'text').map(b => b.text).join('') ?? '';
    if (text && (!marker || text.includes(marker))) return text;
    const status = await call('GET', `/sessions/${sid}`);
    if (status.data?.status === 'idle' && reply) return text;
  }
  return '(timeout)';
}
log('IMGREPLY', await waitReply());
const note = uploaded['note.md'];
if (note) {
  const mount = await call('POST', `/sessions/${sid}/resources`, { type: 'file', file_id: note.id });
  log('MOUNT', mount.status, mount.data?.mount_path ?? mount.data?.error?.message);
  const dup = await call('POST', `/sessions/${sid}/resources`, { type: 'file', file_id: note.id });
  log('MOUNTDUP', dup.status, dup.data?.error?.message ?? 'accepted');
  await call('POST', `/sessions/${sid}/events`, { events: [{ type: 'user.message', content: [{ type: 'text', text: `读取 ${mount.data.mount_path} 文件，原样输出其中内容。` }] }] });
  log('FILEREPLY', await waitReply('hello'));
  const meta = await call('GET', `/files/${note.id}`);
  log('FILEMETA', meta.status, JSON.stringify({ downloadable: meta.data?.downloadable, scope: meta.data?.scope }));
  const content = await call('GET', `/files/${note.id}/content`);
  log('FILECONTENT', content.status, content.data?.url ? 'presigned-url-present' : content.data?.error?.message);
}
log('CLEANUP_IDS', JSON.stringify({ agent: agent.data?.id, session: sid, files: Object.values(uploaded).map(f => f.id) }));