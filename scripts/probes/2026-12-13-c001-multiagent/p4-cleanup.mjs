// P4：清理全部临时资源并回读验证（Issue #58 C001）。
import { api, loadState, record, listAll } from './lib.mjs';

const state = loadState();
record({ kind: 'phase_start', phase: 'P4' });

const sessions = [state.session1Id, state.session2Id, state.session3Id, ...(state.retiredSessions || [])].filter(Boolean);
const agents = [state.aliceId, state.bobId, state.carolId, state.coordinatorId].filter(Boolean);

const cleanup = { sessions: [], agents: [] };
for (const id of sessions) {
  const r = await api('p4:archive-session', 'POST', `/sessions/${id}/archive`);
  cleanup.sessions.push({ id, status: r.status, archived_at: r.body?.archived_at ?? null });
}
for (const id of agents) {
  const r = await api('p4:archive-agent', 'POST', `/agents/${id}/archive`);
  cleanup.agents.push({ id, status: r.status, archived_at: r.body?.archived_at ?? null });
}

// 回读：include_archived 列表中所有 c001probe 前缀 Agent 必须已归档
const all = await listAll('p4:list-agents-verify', '/agents?include_archived=true');
const probeAgents = all.data.filter(a => typeof a.name === 'string' && a.name.startsWith('qoderbot_c001probe_'));
const residual = probeAgents.filter(a => !a.archived_at);
record({ kind: 'cleanup_verify', probeAgents: probeAgents.map(a => ({ id: a.id, name: a.name, archived_at: a.archived_at })), residual: residual.map(a => a.id) });

// 回读：各探针 Session 均已归档
const sessionVerify = [];
for (const id of sessions) {
  const r = await api('p4:get-session-verify', 'GET', `/sessions/${id}`);
  sessionVerify.push({ id, status: r.status, archived_at: r.body?.archived_at ?? null });
}
record({ kind: 'cleanup_summary', cleanup, sessionVerify, residualAgents: residual.length, note: '复用既有 qoder-bot-env，未创建临时环境，无需环境清理' });
if (residual.length) throw new Error('residual unarchived probe agents: ' + residual.map(a => a.id).join(','));
console.log('P4 done. cleanup:', JSON.stringify({ cleanup, sessionVerify }, null, 2));