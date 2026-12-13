// P1：multiagent 创建/更新/校验错误/OCC 取证（Issue #58 C001）。
import { api, saveState, PAT_FINGERPRINT, record } from './lib.mjs';

const TOOLSET = { type: 'agent_toolset_20260401' };
const memberBody = name => ({
  name, model: 'auto',
  system: `你是群聊成员${name}。收到任务后直接用一两句中文回答，不要使用任何工具。如果任务要求你邀请其他成员补充，在回复末尾用@加上对方名字。`,
  tools: [TOOLSET],
});

const COORD_SYSTEM = '你是群聊的协调者（coordinator）。规则：'
  + '1) 用户消息用@点名某成员时，必须把用户原文委派给该成员回答；'
  + '2) 没有@时，自行选择最合适的一名成员委派回答；'
  + '3) 成员回复中@了其他成员时，把该回复委派给被@成员继续回答；'
  + '4) 成员回答后你只用一句话确认收到，不要改写或复述成员的回答。'
  + '所有委派与回复尽量简短，不要使用任何工具。';

const coordBody = (agents, extra = {}) => ({
  name: 'qoderbot_c001probe_group', model: 'auto', system: COORD_SYSTEM,
  tools: [TOOLSET],
  multiagent: { type: 'coordinator', agents },
  ...extra,
});

record({ kind: 'phase_start', phase: 'P1', patFingerprint: PAT_FINGERPRINT });

// 1. 两个普通成员 Agent
const alice = await api('p1:create-alice', 'POST', '/agents', { body: memberBody('qoderbot_c001probe_alice') });
const bob = await api('p1:create-bob', 'POST', '/agents', { body: memberBody('qoderbot_c001probe_bob') });
if (alice.status !== 200 || bob.status !== 200) throw new Error('member creation failed');

// 2. 校验错误探针（预期 400）
const negatives = [
  ['p1:neg-type', coordBody([alice.body.id], { name: 'qoderbot_c001probe_neg_type', multiagent: { type: 'swarm', agents: [alice.body.id] } })],
  ['p1:neg-empty', coordBody([], { name: 'qoderbot_c001probe_neg_empty' })],
  ['p1:neg-no-toolset', { name: 'qoderbot_c001probe_neg_notool', model: 'auto', multiagent: { type: 'coordinator', agents: [alice.body.id] } }],
  ['p1:neg-missing-ref', coordBody(['agent_00000000000000000000000000'], { name: 'qoderbot_c001probe_neg_ref' })],
];
for (const [label, body] of negatives) {
  const r = await api(label, 'POST', '/agents', { body });
  record({ kind: 'assert', label, expect: 400, actual: r.status, pass: r.status === 400 });
}

// 3. 创建 coordinator（不带 x-qoder-beta 头）
const coord = await api('p1:create-coordinator-no-beta', 'POST', '/agents', {
  body: coordBody([{ type: 'agent', id: alice.body.id }, { type: 'agent', id: bob.body.id }]),
});
if (coord.status !== 200) throw new Error('coordinator creation failed: ' + JSON.stringify(coord.body));
record({ kind: 'finding', label: 'p1:beta-header', note: '创建 multiagent coordinator 未携带 x-qoder-beta，结果见上条 HTTP 记录' });
record({ kind: 'finding', label: 'p1:version-pinning', multiagent: coord.body.multiagent });

// 4. GET 回读
await api('p1:get-coordinator', 'GET', `/agents/${coord.body.id}`);

// 5. OCC：错误 version 预期 409
const stale = await api('p1:occ-stale-version', 'POST', `/agents/${coord.body.id}`, {
  body: { version: 99, description: 'stale update probe' },
});
record({ kind: 'assert', label: 'p1:occ-stale', expect: 409, actual: stale.status, pass: stale.status === 409 });

// 6. OCC：正确 version 更新 multiagent（整体替换，roster 不变）
const upd = await api('p1:occ-valid-update', 'POST', `/agents/${coord.body.id}`, {
  body: { version: coord.body.version, multiagent: { type: 'coordinator', agents: [{ type: 'agent', id: alice.body.id }, { type: 'agent', id: bob.body.id }] } },
});
if (upd.status !== 200) throw new Error('valid OCC update failed');
record({ kind: 'finding', label: 'p1:occ-version-bump', before: coord.body.version, after: upd.body.version });

saveState({
  aliceId: alice.body.id, bobId: bob.body.id,
  coordinatorId: coord.body.id, coordinatorVersion: upd.body.version,
});
console.log('P1 done. state:', JSON.stringify({ aliceId: alice.body.id, bobId: bob.body.id, coordinatorId: coord.body.id, coordinatorVersion: upd.body.version }));