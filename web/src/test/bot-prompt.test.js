import { describe, expect, it } from 'vitest';
import { buildSystemPrompt } from '../bot-prompt.js';

describe('固定提示词边界', () => {
  it('明确缺少模板时仍拒绝创建', () => {
    expect(() => buildSystemPrompt('助手', null)).toThrow('固定提示词尚未配置');
  });
  it('使用用户提供的生产正文，只插入名字', () => {
    expect(buildSystemPrompt('星星')).toBe('你是星星，可以完成各种各样的任务。');
  });
  it('测试可以显式注入合成模板，但不替代生产正文', () => {
    expect(buildSystemPrompt('abc', 'TEST ONLY: name={{name}}')).toBe('TEST ONLY: name=abc');
  });
  it.each(['$&', '$$', '$`', "$'"])('名字 %s 按字面数据插入，不执行替换表达式', name => {
    expect(buildSystemPrompt(name, '你是{{name}}，可以完成各种各样的任务。')).toBe(`你是${name}，可以完成各种各样的任务。`);
  });
});
