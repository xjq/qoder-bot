// 用法: QODER_PROBE_PAT=<pat> node scripts/probe-memory-store.mjs
// C024 一次性取证脚本（Issue #66 人工授权，pat-test）：
// ① POST /agents/{id} 更新 metadata 的能力、OCC version 与合并/覆盖语义；
// ② POST /memory_stores 请求/响应 schema、GET 列表/详情；
// ③ POST /sessions 携 resources:[{type:'memory_store',memory_store_id}] 的接受性与回显。
// 绝不打印 PAT/Authorization；创建的云资源 ID 输出供清理核对，探针末尾尝试归档清理。
const BASE = 'https://api.qoder.com/api/v1/cloud';
const PAT = process.env.QODER_PROBE_PAT;
if (!PAT) { console.error('missing QODER_PROBE_PAT'); process.exit(1); }
const headers = { authorization: `Bearer ${PAT}` };
const log = (...args) => console.log(...args);
async function call(method, path, body) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(body); }
  const res = await fetch(BASE + path, init);
  let data = null; try { data = await res.json(); } catch {}
  return { status: res.status, data };
}
const brief = value => JSON.stringify(value)?.slice(0, 600);

// 0) 默认环境（主应用已创建 qoder-bot-env）
const envs = await call('GET', '/environments?limit=100');
const env = envs.data?.data?.find(e => e.name === 'qoder-bot-env');
if (!env) { log('NOENV', 'qoder-bot-env 不存在，先运行主应用创建'); process.exit(2); }
log('ENV', env.id);

// 1) 专用探针 Agent（不动真实 Bot），带既有 metadata 键
const stamp = Date.now();
const agentRes = await call('POST', '/agents', {
  name: `qoderbot_probe_mem_${stamp}`, model: 'auto', tools: [],
  metadata: { qoderbot_welcome_v1: 'enabled', probe_keep: 'keep-me' },
});
log('AGENT_CREATE', agentRes.status, agentRes.data?.id ?? brief(agentRes.data?.error));
if (agentRes.status !== 200) process.exit(3);
const agentId = agentRes.data.id;
let version = agentRes.data.version;
log('AGENT_VERSION', version, 'metadata=', brief(agentRes.data.metadata));

// 2) metadata 更新语义：只提交指针键 + version，观察其余键是否保留（合并 vs 覆盖）
const pointer = JSON.stringify({ id: 'memstore_probe_placeholder' });
const upd1 = await call('POST', `/agents/${agentId}`, { metadata: { qoderbot_memory_store_v1: pointer }, version });
log('META_UPDATE_PARTIAL', upd1.status, 'version=', upd1.data?.version, 'metadata=', brief(upd1.data?.metadata ?? upd1.data?.error));
if (upd1.status === 200) {
  version = upd1.data.version;
  const kept = upd1.data.metadata?.probe_keep === 'keep-me' && upd1.data.metadata?.qoderbot_welcome_v1 === 'enabled';
  log('META_SEMANTICS', kept ? 'MERGE(按键合并，旧键保留)' : 'REPLACE(整表覆盖，旧键丢失)');
}

// 3) OCC：用过期 version 再写，期望 409
const stale = await call('POST', `/agents/${agentId}`, { metadata: { probe_stale: 'x' }, version: version - 1 });
log('META_STALE_VERSION', stale.status, brief(stale.data?.error ?? stale.data?.metadata));

// 4) 全量合并写范式验证：新鲜读 → 保留全部键 → 替换指针键 → 携当前 version
const fresh = await call('GET', `/agents/${agentId}`);
const merged = { ...fresh.data.metadata, qoderbot_memory_store_v1: pointer };
const upd2 = await call('POST', `/agents/${agentId}`, { metadata: merged, version: fresh.data.version });
log('META_UPDATE_MERGED', upd2.status, 'version=', upd2.data?.version, 'metadata=', brief(upd2.data?.metadata ?? upd2.data?.error));
if (upd2.status === 200) version = upd2.data.version;

// 5) Memory Store 创建 / 列表 / 详情
const storeName = `qoderbot-memory-${agentId}`;
const storeRes = await call('POST', '/memory_stores', { name: storeName, metadata: { qoderbot_agent_id: agentId } });
log('STORE_CREATE', storeRes.status, brief(storeRes.data));
const storeId = storeRes.data?.id;
if (storeId) {
  const list = await call('GET', '/memory_stores?limit=100');
  const hit = list.data?.data?.filter(s => s.metadata?.qoderbot_agent_id === agentId);
  log('STORE_LIST', list.status, 'total=', list.data?.data?.length, 'match=', brief(hit));
  const detail = await call('GET', `/memory_stores/${storeId}`);
  log('STORE_GET', detail.status, brief(detail.data));
  // 6) Session 携 resources 挂载
  const sess = await call('POST', '/sessions', {
    agent: agentId, environment_id: env.id,
    metadata: { qoderbot_welcome_v1: JSON.stringify({ status: 'pending', messageId: null }) },
    resources: [{ type: 'memory_store', memory_store_id: storeId }],
  });
  log('SESSION_WITH_RESOURCES', sess.status, 'id=', sess.data?.id, 'resources=', brief(sess.data?.resources ?? sess.data?.error));
  if (sess.status === 200) {
    const got = await call('GET', `/sessions/${sess.data.id}`);
    log('SESSION_GET_RESOURCES', got.status, brief(got.data?.resources));
    const arch = await call('POST', `/sessions/${sess.data.id}/archive`);
    log('SESSION_ARCHIVE', arch.status, brief(arch.data?.archived_at ?? arch.data?.error));
  }
  // 7) Store 归档能力探测（本片客户端不实现，仅取证清理手段）
  const storeArch = await call('POST', `/memory_stores/${storeId}/archive`);
  log('STORE_ARCHIVE', storeArch.status, brief(storeArch.data));
}
// 8) 清理探针 Agent
const agentArch = await call('POST', `/agents/${agentId}/archive`);
log('AGENT_ARCHIVE', agentArch.status, brief(agentArch.data?.archived_at ?? agentArch.data?.error));
log('CLEANUP_IDS', brief({ agentId, storeId, stamp }));