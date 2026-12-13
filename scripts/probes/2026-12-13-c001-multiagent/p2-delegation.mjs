// P2：委派与事件流取证（@点名 / 自动择员 / 成员互相@），主 SSE 与 Threads 双路径互证。
import { api, openSse, waitIdle, sendUserMessage, snapshot, loadState, saveState, record, sleep, listAll } from './lib.mjs';

const state = loadState();
record({ kind: 'phase_start', phase: 'P2' });

// 首轮取证发现：auto 模型 + 泛化提示词时 coordinator 只输出 @文本不调用委派工具（见 evidence 首轮记录）。
// 此处显式指示使用 send_to_agent 工具后重新取证；旧 Session 记入 retiredSessions 待 P4 清理。
const COORD_SYSTEM_V2 = '你是群聊的协调者（coordinator）。你可以用 list_agents 查看成员，用 send_to_agent 工具把任务委派给成员。规则：'
  + '1) 用户消息用@点名某成员时，必须调用 send_to_agent 把用户原文发给该成员，等待其回答；'
  + '2) 没有@时，自行选择最合适的一名成员并用 send_to_agent 委派；'
  + '3) 成员回复中@了其他成员时，继续用 send_to_agent 把该回复转发给被@成员回答；'
  + '4) 严禁只在回复文本里写@而不实际调用 send_to_agent；'
  + '5) 成员回答后你只用一句话确认收到，不要改写或复述成员的回答。不要使用其他工具。';
const cur = await api('p2:get-coordinator', 'GET', `/agents/${state.coordinatorId}`);
const tuned = await api('p2:tune-coordinator-prompt', 'POST', `/agents/${state.coordinatorId}`, {
  body: { version: cur.body.version, system: COORD_SYSTEM_V2 },
});
if (tuned.status !== 200) throw new Error('prompt tuning failed: ' + JSON.stringify(tuned.body));
record({ kind: 'finding', label: 'p2:prompt-tuning', oldVersion: cur.body.version, newVersion: tuned.body.version, note: 'auto 模型需显式指示 send_to_agent 才委派；泛化提示词首轮未委派（原 session 已退休）' });
saveState({ coordinatorVersion: tuned.body.version, retiredSessions: [...(state.retiredSessions || []), ...(state.session1Id ? [state.session1Id] : [])] });

// 复用既有默认环境（不新建、不归档用户环境）
const envs = await listAll('p2:list-environments', '/environments');
const env = envs.data.find(e => e.name === 'qoder-bot-env' && !e.archived_at);
if (!env) throw new Error('qoder-bot-env not found');
record({ kind: 'finding', label: 'p2:environment', envId: env.id, note: '复用既有 qoder-bot-env，未创建临时环境' });

// 创建群聊 Session（agent 对象形式，带当前 version）
const sess = await api('p2:create-session', 'POST', '/sessions', {
  body: { agent: { type: 'agent', id: state.coordinatorId, version: tuned.body.version }, environment_id: env.id, title: 'C001 probe group session' },
});
if (sess.status !== 200) throw new Error('session creation failed: ' + JSON.stringify(sess.body));
const sessionId = sess.body.id;
saveState({ session1Id: sessionId, envId: env.id });

const sse = await openSse('p2:main-sse', `/sessions/${sessionId}/events/stream`);
await sleep(2000);

const turns = [
  ['p2:turn1-at-alice', '@alice 请用一句话介绍你自己，并在结尾写上你的名字。'],
  ['p2:turn2-auto-select', '谁能用一句法语向大家问好？请一位合适的成员回答。'],
  ['p2:turn3-relay', '@alice 请回答“今天适合做什么？”，并在回复末尾 @bob 请他补充一句。'],
];

const snapshots = {};
for (const [label, text] of turns) {
  const t0 = Date.now();
  const sent = await sendUserMessage(label + ':send', sessionId, text);
  if (sent.status !== 200) throw new Error(label + ' send failed');
  await waitIdle(label, sessionId, sse);
  record({ kind: 'timing', label, elapsedMs: Date.now() - t0 });
  snapshots[label] = await snapshot(label, sessionId);
  // 发言归属映射：thread.agent.id -> 成员
  const mapping = snapshots[label].threads.map(th => ({ threadId: th.id, agentId: th.agent?.id, version: th.agent?.version, parent: th.parent_thread_id, status: th.status }));
  record({ kind: 'finding', label: label + ':thread-mapping', mapping });
}

// 子 Thread SSE 取证：对 alice 的子线程开流（历史事件应可回放/或仅增量，记录实际行为）
const aliceThread = snapshots['p2:turn3-relay'].threads.find(th => th.agent?.id === state.aliceId);
if (aliceThread) {
  const thSse = await openSse('p2:thread-sse-alice', `/sessions/${sessionId}/threads/${aliceThread.id}/stream`);
  await sleep(5000);
  record({ kind: 'finding', label: 'p2:thread-sse', threadId: aliceThread.id, framesIn5s: thSse.events.length, types: thSse.events.map(e => e.data?.type) });
  thSse.close();
} else {
  record({ kind: 'finding', label: 'p2:thread-sse', note: '未找到 alice 子线程，跳过 thread SSE 探针' });
}

// 主流是否包含子线程 agent.message（带 session_thread_id）——核心判定
const mainEvents = snapshots['p2:turn3-relay'].mainEvents;
const childAgentIds = new Set([state.aliceId, state.bobId]);
const mainTypes = {};
for (const ev of mainEvents) mainTypes[ev.type] = (mainTypes[ev.type] || 0) + 1;
record({ kind: 'finding', label: 'p2:main-event-types', mainTypes });
const mainChildMessages = mainEvents.filter(ev => ev.type === 'agent.message' && ev.session_thread_id
  && snapshots['p2:turn3-relay'].threads.some(th => th.id === ev.session_thread_id && childAgentIds.has(th.agent?.id)));
record({ kind: 'finding', label: 'p2:child-messages-in-main-stream', count: mainChildMessages.length, sample: mainChildMessages.slice(0, 3) });

sse.close();
saveState({ p2Done: true });
console.log('P2 done. session:', sessionId);