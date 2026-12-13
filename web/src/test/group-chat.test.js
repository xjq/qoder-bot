import { describe, expect, it } from 'vitest';
import {
  GROUP_MEMBERS_MAX, insertMention, matchMembers, memberCandidates, memberLabel,
  mentionQuery, mentionsForDraft, sameIdSet, toggleMember, validGroupName,
} from '../group-chat.js';

const star = { botId: 'agent_star', name: '星星助手 A', avatar: { shape: 'star', color: 'blue' }, archived: false };
const bunny = { botId: 'agent_bunny', name: '灵感兔 A', avatar: { shape: 'bunny', color: 'orange' }, archived: false };
const retired = { botId: 'agent_retired', name: '退休猫 A', avatar: null, archived: true };
const unreadable = { botId: 'agent_gone', name: null, avatar: null, archived: false };

describe('C161 群聊输入辅助纯逻辑', () => {
  it('@ 仅在开头或空白后触发，token 到空白或下一个 @ 结束', () => {
    expect(mentionQuery('@', 1)).toEqual({ query: '', start: 0, end: 1 });
    expect(mentionQuery('你好 @星', 5)).toEqual({ query: '星', start: 3, end: 5 });
    expect(mentionQuery('你好\n@', 4)).toEqual({ query: '', start: 3, end: 4 });
    expect(mentionQuery('a@b', 3)).toBeNull();
    expect(mentionQuery('你好@星', 5)).toBeNull();
    expect(mentionQuery('@星 ', 4)).toBeNull();
    expect(mentionQuery('@星\n', 4)).toBeNull();
    expect(mentionQuery('@@', 2)).toBeNull();
    expect(mentionQuery('@a@b', 4)).toBeNull();
  });

  it('光标不在 @ token 内或越界时不触发', () => {
    expect(mentionQuery('', 0)).toBeNull();
    expect(mentionQuery('@星', 0)).toBeNull();
    expect(mentionQuery('@星', 9)).toBeNull();
    expect(mentionQuery('@星', 1.5)).toBeNull();
    expect(mentionQuery(null, 1)).toBeNull();
    expect(mentionQuery('@星', 1)).toEqual({ query: '', start: 0, end: 1 });
    expect(mentionQuery(`@${'星'.repeat(101)}`, 102)).toBeNull();
  });

  it('插入成员写入 @显示名 与尾随空格，并保留前后文本与光标位置', () => {
    const range = mentionQuery('前面 @星 后面', 5);
    expect(range).toEqual({ query: '星', start: 3, end: 5 });
    const next = insertMention('前面 @星 后面', range, '星星助手 A');
    expect(next.draft).toBe('前面 @星星助手 A  后面');
    expect(next.caret).toBe('前面 @星星助手 A '.length);
    expect(insertMention('@', { query: '', start: 0, end: 1 }, '灵感兔 A'))
      .toEqual({ draft: '@灵感兔 A ', caret: '@灵感兔 A '.length });
  });

  it('成员匹配按显示名子串大小写不敏感，归档成员可选、无名成员不可点名', () => {
    const roster = [star, bunny, retired, unreadable];
    expect(matchMembers(roster, '')).toEqual([star, bunny, retired]);
    expect(matchMembers(roster, '星星')).toEqual([star]);
    expect(matchMembers(roster, 'A')).toEqual([star, bunny, retired]);
    expect(matchMembers(roster, '退休')).toEqual([retired]);
    expect(matchMembers(roster, '不存在')).toEqual([]);
    expect(matchMembers(null, '')).toEqual([]);
    expect(memberLabel(unreadable)).toBe('agent_gone');
    expect(memberLabel(star)).toBe('星星助手 A');
  });

  it('mentions 只保留草稿中仍存在的已选成员，去重且不超过 10 个', () => {
    const picked = [{ botId: star.botId, name: star.name }, { botId: bunny.botId, name: bunny.name }];
    expect(mentionsForDraft(picked, `@${star.name} 你好`)).toEqual([star.botId]);
    expect(mentionsForDraft(picked, `@${star.name} @${bunny.name} 一起`)).toEqual([star.botId, bunny.botId]);
    expect(mentionsForDraft(picked, '不带点名的普通消息')).toEqual([]);
    expect(mentionsForDraft(picked, `@${star.name} @${star.name}`)).toEqual([star.botId]);
    expect(mentionsForDraft([...picked, ...picked], `@${star.name} @${bunny.name}`)).toEqual([star.botId, bunny.botId]);
    expect(mentionsForDraft(null, `@${star.name}`)).toEqual([]);
    expect(mentionsForDraft(picked, null)).toEqual([]);
    expect(mentionsForDraft([{ botId: '', name: 'x' }, { botId: 'a', name: '' }, null], '@x @')).toEqual([]);
    const many = Array.from({ length: 14 }, (_, index) => ({ botId: `agent_${index}`, name: `成员${index}` }));
    const text = many.map(member => `@${member.name}`).join(' ');
    expect(mentionsForDraft(many, text)).toHaveLength(GROUP_MEMBERS_MAX);
    expect(mentionsForDraft(many, text)).toEqual(many.slice(0, GROUP_MEMBERS_MAX).map(member => member.botId));
  });

  it('成员集合比较与勾选切换按 ID 判定，与顺序无关且按集合去重', () => {
    expect(sameIdSet(['a', 'b'], ['b', 'a'])).toBe(true);
    expect(sameIdSet(['a'], ['a', 'b'])).toBe(false);
    expect(sameIdSet(['a', 'a'], ['a'])).toBe(true);
    expect(sameIdSet([], [])).toBe(true);
    expect(sameIdSet(null, [])).toBe(true);
    expect(toggleMember(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleMember(['a', 'b'], 'a')).toEqual(['b']);
    expect(toggleMember(null, 'a')).toEqual(['a']);
  });

  it('群名与成员候选按契约校验：1–100 码点、无控制字符、排除群聊', () => {
    expect(validGroupName('研发群')).toBe(true);
    expect(validGroupName('  研发群  ')).toBe(true);
    expect(validGroupName('😀'.repeat(100))).toBe(true);
    expect(validGroupName('😀'.repeat(101))).toBe(false);
    expect(validGroupName('   ')).toBe(false);
    expect(validGroupName('')).toBe(false);
    expect(validGroupName('a\u0000b')).toBe(false);
    expect(validGroupName('a\nb')).toBe(false);
    expect(validGroupName('\ud800')).toBe(false);
    expect(validGroupName(null)).toBe(false);
    const bots = [{ id: 'a', kind: 'chat' }, { id: 'g', kind: 'group' }, { id: 'b' }, null];
    expect(memberCandidates(bots).map(bot => bot.id)).toEqual(['a', 'b']);
    expect(memberCandidates(null)).toEqual([]);
  });
});