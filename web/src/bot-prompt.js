export const BOT_SYSTEM_TEMPLATE = '你是{{name}}，可以完成各种各样的任务。';

export function buildSystemPrompt(name, template = BOT_SYSTEM_TEMPLATE) {
  if (typeof template !== 'string' || !template.trim()) throw new Error('固定提示词尚未配置');
  return template.replaceAll('{{name}}', () => name);
}
