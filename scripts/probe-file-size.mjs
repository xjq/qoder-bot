// 用法: QODER_PROBE_PAT=<pat> node scripts/probe-file-size.mjs
const BASE = 'https://api.qoder.com/api/v1/cloud';
const PAT = process.env.QODER_PROBE_PAT;
if (!PAT) { console.error('missing QODER_PROBE_PAT'); process.exit(1); }
const ids = [];
for (const mb of [10, 20, 50, 100]) {
  const form = new FormData();
  form.append('file', new Blob([Buffer.alloc(mb * 1024 * 1024, 0x61)], { type: 'text/plain' }), `size-${mb}mb.txt`);
  form.append('name', `size-${mb}mb.txt`);
  const res = await fetch(BASE + '/files', { method: 'POST', headers: { authorization: `Bearer ${PAT}` }, body: form });
  let data = null; try { data = await res.json(); } catch {}
  console.log('SIZE', mb + 'MB', res.status, data?.error?.message ?? data?.size_bytes);
  if (res.status === 200) ids.push(data.id);
}
console.log('CLEANUP_IDS', JSON.stringify(ids));