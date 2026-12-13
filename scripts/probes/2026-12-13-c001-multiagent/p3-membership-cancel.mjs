// P3：成员变更（快照 vs 热生效）、委派中 cancel、成员归档容错取证。
import { api, openSse, waitIdle, sendUserMessage, snapshot, loadState, saveState, record, sleep, getSession } from './lib.mjs';

const state = loadState();
record({ kind: 'phase_start', phase: 'P3' });
const TOOLSET = { type: 'agent_toolset_20260401' };

// 1. 新成员 carol；更新 coordinator roster：移除 bob、加入 carol（保留 alice）
const carol = await api('p3:create-carol', 'POST', '/agents', {
  body: { name: 'qoderbot_c001probe_carol', model: 'auto', system: '你是群聊成员carol。收到任务后直接用一两句中文回答，不要使用任何工具。', tools: [TOOLSET] },
});
if (carol.status !== 200) throw new Error('carol creation failed');
const upd = await api('p3:update-roster', 'POST', `/agents/${state.coordinatorId}`, {
  body: { version: state.coordinatorVersion, multiagent: { type: 'coordinator', agents: [{ type: 'agent', id: state.aliceId }, { type: 'agent', id: carol.body.id }] } },
});
if (upd.status !== 200) throw new Error('roster update failed: ' + JSON.stringify(upd.body));
saveState({ carolId: carol.body.id, coordinatorVersion: upd.body.version });
record({ kind: 'finding', label: 'p3:roster-update', oldVersion: state.coordinatorVersion, newVersion: upd.body.version, removed: state.bobId, added: carol.body.id });

// 2. 既有 Session S1（创建时 roster=alice+bob）：@bob 与 @carol 各一轮
const s1 = state.session1Id;
const sse1 = await openSse('p3:s1-sse', `/sessions/${s1}/events/stream`);
await sleep(1500);
for (const [label, text] of [
  ['p3:s1-at-bob-removed', '@bob 你还在群里吗？请回答一句话。'],
  ['p3:s1-at-carol-added', '@carol 请自我介绍一句话。'],
]) {
  await sendUserMessage(label + ':send', s1, text);
  await waitIdle(label, s1, sse1);
  const snap = await snapshot(label, s1);
  record({ kind: 'finding', label: label + ':threads', threads: snap.threads.map(th => ({ id: th.id, agentId: th.agent?.id, status: th.status })) });
}
sse1.close();

// 3. 新 Session S2（更新后 roster=alice+carol）：@carol 应可委派
const sess2 = await api('p3:create-session2', 'POST', '/sessions', {
  body: { agent: { type: 'agent', id: state.coordinatorId, version: upd.body.version }, environment_id: state.envId, title: 'C001 probe session after roster update' },
});
if (sess2.status !== 200) throw new Error('session2 creation failed');
const s2 = sess2.body.id;
saveState({ session2Id: s2 });
const sse2 = await openSse('p3:s2-sse', `/sessions/${s2}/events/stream`);
await sleep(1500);
await sendUserMessage('p3:s2-at-carol:send', s2, '@carol 请用一句话自我介绍。');
await waitIdle('p3:s2-at-carol', s2, sse2);
const snap2 = await snapshot('p3:s2-at-carol', s2);
record({ kind: 'finding', label: 'p3:s2-carol-thread', threads: snap2.threads.map(th => ({ id: th.id, agentId: th.agent?.id, version: th.agent?.version, status: th.status })) });

// 4. 委派进行中 cancel：发长任务，等子线程 running 后 POST cancel
await sendUserMessage('p3:cancel-task:send', s2, '@alice 请分三段详细描述春天的景色，每段不少于100字，认真慢慢写。');
let runningThread = null;
const t0 = Date.now();
while (Date.now() - t0 < 120000) {
  const { body } = await api('p3:poll-threads', 'GET', `/sessions/${s2}/threads`);
  runningThread = (body.data || []).find(th => th.status === 'running' && th.parent_thread_id);
  if (runningThread) break;
  await sleep(1500);
}
record({ kind: 'finding', label: 'p3:cancel-precondition', runningThread: runningThread ? { id: runningThread.id, agentId: runningThread.agent?.id } : null, waitedMs: Date.now() - t0 });
const cancel = await api('p3:cancel-session', 'POST', `/sessions/${s2}/cancel`);
record({ kind: 'finding', label: 'p3:cancel-response', status: cancel.status, body: cancel.body });
await sleep(8000);
const after = await snapshot('p3:after-cancel', s2);
record({ kind: 'finding', label: 'p3:after-cancel-threads', threads: after.threads.map(th => ({ id: th.id, agentId: th.agent?.id, status: th.status, archived_at: th.archived_at })) });
const sessionAfter = await getSession(s2);
record({ kind: 'finding', label: 'p3:after-cancel-session-status', status: sessionAfter.status });
const cancelIdles = sse2.events.filter(e => e.data?.type === 'session.status_idle' || e.data?.type === 'session.thread_status_idle' || e.data?.type === 'session.thread_status_terminated');
record({ kind: 'finding', label: 'p3:cancel-stop-reasons', events: cancelIdles.slice(-8).map(e => ({ type: e.data.type, thread: e.data.session_thread_id, stop_reason: e.data.stop_reason })) });

// 5. 归档成员 carol 后的读取与委派表现
const arch = await api('p3:archive-carol', 'POST', `/agents/${carol.body.id}/archive`);
record({ kind: 'finding', label: 'p3:archive-carol', status: arch.status });
await api('p3:get-coordinator-after-archive', 'GET', `/agents/${state.coordinatorId}`);
await waitIdle('p3:post-cancel-settle', s2, sse2);
await sendUserMessage('p3:s2-at-archived-carol:send', s2, '@carol 请再回答一句话。');
await waitIdle('p3:s2-at-archived-carol', s2, sse2);
const snapArch = await snapshot('p3:s2-at-archived-carol', s2);
record({ kind: 'finding', label: 'p3:archived-carol-threads', threads: snapArch.threads.map(th => ({ id: th.id, agentId: th.agent?.id, status: th.status })) });
sse2.close();

// 6. 新 Session 引用含已归档成员的 coordinator：创建与委派表现
const sess3 = await api('p3:create-session3', 'POST', '/sessions', {
  body: { agent: { type: 'agent', id: state.coordinatorId, version: upd.body.version }, environment_id: state.envId, title: 'C001 probe session with archived member' },
});
saveState({ session3Id: sess3.status === 200 ? sess3.body.id : null, session3CreateStatus: sess3.status });
if (sess3.status === 200) {
  const s3 = sess3.body.id;
  const sse3 = await openSse('p3:s3-sse', `/sessions/${s3}/events/stream`);
  await sleep(1500);
  await sendUserMessage('p3:s3-at-archived-carol:send', s3, '@carol 请自我介绍。');
  await waitIdle('p3:s3-at-archived-carol', s3, sse3);
  await snapshot('p3:s3-at-archived-carol', s3);
  sse3.close();
}

// 7. 创建新 coordinator 引用已归档 Agent：预期 400
const negArch = await api('p3:neg-coordinator-archived-ref', 'POST', '/agents', {
  body: { name: 'qoderbot_c001probe_neg_archref', model: 'auto', tools: [TOOLSET], multiagent: { type: 'coordinator', agents: [{ type: 'agent', id: carol.body.id }] } },
});
record({ kind: 'assert', label: 'p3:neg-archived-ref', expect: 400, actual: negArch.status, pass: negArch.status === 400 });

saveState({ p3Done: true });
console.log('P3 done.');