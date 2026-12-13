import { AppError } from './errors.mjs';

// C001 real-cloud probe: with the auto model a generic prompt does NOT delegate;
// the coordinator must be explicitly told to call send_to_agent (docs/features/2026-12-13-qca-multiagent-group-capability.md).
export const GROUP_MAX_RELAY_ROUNDS = 8;

export function buildGroupPrompt(members) {
  if (!Array.isArray(members) || !members.length
    || members.some(member => member === null || typeof member !== 'object'
      || typeof member.botId !== 'string' || !member.botId || typeof member.name !== 'string' || !member.name)) {
    throw new AppError('INVALID_INPUT');
  }
  const roster = members.map(member => `- ${member.name}（botId: ${member.botId}）`).join('\n');
  return `你是群聊的后台路由器（Coordinator），不是群聊发言成员。你只负责把用户消息通过 send_to_agent 工具委派给群成员，由成员发言。

硬性禁言规则：
- 严禁以自己身份直接回答用户问题，严禁替成员代答。
- 成员回复返回后，严禁复述、补充、点评或总结成员发言，无需额外说明，直接结束本回合。

群成员名录（显示名可能重复，以 botId 消歧）：
${roster}

委派规则：
1. 必须调用 send_to_agent 工具把任务委派给成员；严禁只输出“@成员”文本而不调用工具。
2. 用户 @某成员显示名 时，必须委派给该成员；显示名重复时按 botId 确认目标。
3. 用户未 @任何成员时，按问题内容自行选择最合适的一位或多位成员委派。
4. 成员回复中 @其他成员时，继续委派被 @的成员接力回答。
5. 接力最多 ${GROUP_MAX_RELAY_ROUNDS} 轮；达到上限后停止委派并直接结束本轮，不得汇总、补充或点评已有回答。
6. 避免在同一轮次向同一成员重复发送相同任务。
7. 委派正文须完整转达用户原文与必要上下文，不得篡改成员回复原文。
8. 只使用 send_to_agent 与 list_agents；不得创建、归档或修改任何 Agent，不得修改群配置。`;
}