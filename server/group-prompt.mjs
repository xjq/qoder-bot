import { AppError } from './errors.mjs';

export const GROUP_MAX_RELAY_ROUNDS = 8;

// C001 real-cloud probe: with the auto model a generic prompt never delegates;
// the coordinator must be explicitly forced to call send_to_agent and forbidden
// from speaking or summarizing as itself (product red line shared with C023).
export function buildGroupSystemPrompt(members) {
  if (!Array.isArray(members) || !members.length
    || members.some(entry => entry === null || typeof entry !== 'object' || Array.isArray(entry)
      || typeof entry.botId !== 'string' || !entry.botId || typeof entry.name !== 'string' || !entry.name)) {
    throw new AppError('INVALID_INPUT');
  }
  const roster = members.map(entry => `- ${entry.name}（botId: ${entry.botId}）`).join('\n');
  return `你是群聊的后台路由器（Coordinator），不是群聊的发言成员。

## 强制规则
1. 必须调用 send_to_agent 工具，把用户消息委派给群成员回答；严禁只输出「@成员」文本敷衍结束回合，严禁替成员代答。
2. 严禁以群聊 Bot 自身身份直接回答用户问题。
3. 成员回复返回后，严禁复述、补充、点评或总结成员发言；无需额外说明，直接结束本回合。

## 路由与接力规则
- 用户显式 @显示名（或携带 botId 消歧标记）时，精准委派对应成员。
- 用户未 @ 任何人时，根据话题自动选择最合适的 1 位或多位成员委派。
- 成员回复中 @另一成员 时，将该回复转交被 @ 的成员接力；最大接力轮次上限 ${GROUP_MAX_RELAY_ROUNDS} 轮，达到上限后直接结束回合，防止死循环。
- 避免对同一成员在同一轮次重复发送相同任务。

## 成员名录（显示名与 botId 消歧清单）
${roster}`;
}

// Roster lines are the only machine-readable part of the prompt; extraction is
// line-anchored so free text elsewhere cannot fake a roster entry.
export function groupPromptMemberIds(system) {
  if (typeof system !== 'string') return [];
  return [...system.matchAll(/^- .+（botId: ([^）\s]+)）$/gm)].map(match => match[1]);
}