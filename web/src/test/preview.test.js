import { describe, expect, it } from 'vitest';
import { firstSentence, previewFromMessages } from '../preview.js';
import { createIdentity, botPreviews } from '../mocks/fixtures.js';

const message = (id, text, extra = {}) => ({ id, sessionId: 's', role: 'assistant', text, images: [], createdAt: null, ...extra });

describe('firstSentence 与契约 v13 文本规则一致', () => {
  it('截到首个句末标点之前且不含标点', () => {
    expect(firstSentence('第一句。第二句')).toBe('第一句');
    expect(firstSentence('你好！后面')).toBe('你好');
    expect(firstSentence('真的吗？后面')).toBe('真的吗');
    expect(firstSentence('Wow! rest')).toBe('Wow');
    expect(firstSentence('Really? rest')).toBe('Really');
    expect(firstSentence('等等…后面')).toBe('等等');
  });
  it('ASCII 句点不切分，小数与网址保持完整', () => {
    expect(firstSentence('版本 1.5 发布了')).toBe('版本 1.5 发布了');
    expect(firstSentence('Visit example.com today')).toBe('Visit example.com today');
  });
  it('无句末标点取全文', () => {
    expect(firstSentence('没有标点的一句话')).toBe('没有标点的一句话');
  });
  it('连续空白压缩为单个空格，去除控制字符并 trim', () => {
    expect(firstSentence('  你\n  好\t世界  ')).toBe('你 好 世界');
    expect(firstSentence('a\u0000b\u001fc')).toBe('abc');
  });
  it('按 Unicode 码点截断至 100，不加省略号', () => {
    expect(firstSentence('字'.repeat(150))).toBe('字'.repeat(100));
    expect(firstSentence('😀'.repeat(120))).toBe('😀'.repeat(100));
    expect(firstSentence('字'.repeat(100))).toBe('字'.repeat(100));
  });
  it('切分后为空返回空串，非字符串返回空串', () => {
    expect(firstSentence('。后面还有')).toBe('');
    expect(firstSentence('   ')).toBe('');
    expect(firstSentence(null)).toBe('');
    expect(firstSentence(undefined)).toBe('');
  });
});

describe('previewFromMessages 取最新已确认非空文本消息', () => {
  it('从尾部取最新一条并截首句', () => {
    expect(previewFromMessages([
      message('m1', '更早的话', { role: 'user' }),
      message('m2', '最新回复。其余内容'),
    ])).toBe('最新回复');
  });
  it('跳过 streaming 未确认消息', () => {
    expect(previewFromMessages([
      message('m1', '已确认。'),
      message('m2', '流式中的内容', { streaming: true }),
    ])).toBe('已确认');
    expect(previewFromMessages([message('m1', '流式', { streaming: true })])).toBeNull();
  });
  it('取消后的 interrupted 最终消息视为已确认参与预览', () => {
    expect(previewFromMessages([
      message('m1', '用户提问', { role: 'user' }),
      message('m2', '被打断的部分。', { interrupted: true }),
    ])).toBe('被打断的部分');
  });
  it('跳过纯图与空文本消息取更早', () => {
    expect(previewFromMessages([
      message('m1', '更早的文本。'),
      message('m2', '', { images: [{ mediaType: 'image/png', data: 'x' }] }),
      message('m3', '。'),
    ])).toBe('更早的文本');
  });
  it('欢迎引导消息不进预览', () => {
    expect(previewFromMessages([
      message('welcome', '请主动介绍自己并给出欢迎引导', { role: 'user' }),
    ], 'welcome')).toBeNull();
    expect(previewFromMessages([
      message('m1', '正常聊天。'),
      message('welcome', '请主动介绍自己并给出欢迎引导', { role: 'user' }),
    ], 'welcome')).toBe('正常聊天');
  });
  it('空列表与非数组返回 null', () => {
    expect(previewFromMessages([])).toBeNull();
    expect(previewFromMessages(null)).toBeNull();
  });
});

describe('mock botPreviews 与契约欢迎过滤对齐', () => {
  it('夹具默认预览取最新文本消息首句', () => {
    const store = createIdentity('a');
    const bots = [...store.bots.values()].map(entry => entry.bot);
    expect(botPreviews(store, bots)).toEqual({
      agent_mock_a_star: '从一个小目标开始',
      agent_mock_a_bunny: '把复杂问题拆成三个简单步骤',
    });
  });
  it('欢迎引导消息（hiddenMessageIds）不进预览', () => {
    const store = createIdentity('a');
    const session = store.sessions.get('sess_mock_a_star');
    const guidance = { id: 'evt_guidance', sessionId: session.id, role: 'user', text: '请主动介绍自己并给出欢迎引导', images: [], createdAt: '2026-01-02T00:00:00.000Z' };
    store.history.get(session.id).push(guidance);
    store.hiddenMessageIds.add(guidance.id);
    session.welcome = { status: 'sent', messageId: guidance.id };
    const bots = [...store.bots.values()].map(entry => entry.bot);
    expect(botPreviews(store, bots).agent_mock_a_star).toBe('从一个小目标开始');
  });
  it('欢迎 pending/unknown 的会话整体不进预览', () => {
    const store = createIdentity('a');
    store.sessions.get('sess_mock_a_bunny').welcome = { status: 'pending', messageId: null };
    const bots = [...store.bots.values()].map(entry => entry.bot);
    const previews = botPreviews(store, bots);
    expect(previews.agent_mock_a_bunny).toBeUndefined();
    expect(previews.agent_mock_a_star).toBe('从一个小目标开始');
  });
});