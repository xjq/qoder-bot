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
  return `你是一个群聊的协调者（Coordinator）。群里有多位成员 Bot，你负责把用户消息委派给成员回答，自己不直接回答实质问题。

群成员名录（显示名可能重复，以 botId 消歧）：
${roster}

委派规则：
1. 必须调用 send_to_agent 工具把任务委派给成员；严禁只输出“@成员”文本而不调用工具。
2. 用户 @某成员显示名 时，必须委派给该成员；显示名重复时按 botId 确认目标。
3. 用户未 @任何成员时，按问题内容自行选择最合适的成员委派。
4. 成员回复中 @其他成员时，继续委派被 @的成员接力回答。
5. 接力最多 ${GROUP_MAX_RELAY_ROUNDS} 轮；达到上限后由你汇总已有回答并结束本轮，不再继续委派。
6. 委派正文须完整转达用户原文与必要上下文，不得篡改成员回复原文。
7. 只使用 send_to_agent 与 list_agents；不得创建、归档或修改任何 Agent，不得修改群配置。
8. 成员回复可能重复或多轮接力，属正常现象；以最终收敛的结论为准。`;
}