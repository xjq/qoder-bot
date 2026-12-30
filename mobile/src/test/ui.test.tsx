import React, { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { ClipPath, Ellipse, Mask, Path, SvgXml } from 'react-native-svg';
import { Composer } from '../components/Composer';
import { MessageList } from '../components/MessageList';
import { AvatarPicker } from '../components/AvatarPicker';
import { BotList } from '../components/BotList';
import { ConfigScreen } from '../screens/ConfigScreen';
import { CreateBotScreen } from '../screens/CreateBotScreen';
import { Mark } from '../ui/marks';
import { ThemeContext, themeOf } from '../ui/tokens';
import type { Avatar, Bot, Message } from '../types';

const avatar: Avatar = { shape: 'star', color: 'blue' };
const shapes = ['whale', 'star', 'moon', 'wave', 'squircle', 'zed', 'hex', 'gumdrop', 'peanut', 'saucer', 'bunny', 'kitty', 'beacon', 'plus', 'magnet', 'acorn', 'pebbles', 'cushion', 'ring', 'gem'];
const colors = ['black', 'brown', 'red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'violet', 'magenta', 'gray', 'aurora'];
const bot: Bot = { id: 'opaque/bot:α', name: '小星', avatar, group: null };
const insets = { top: 24, right: 0, bottom: 34, left: 0 };
const boundary = (node: React.ReactNode, bottom = 34) => <SafeAreaInsetsContext.Provider value={{ ...insets, bottom }}>{node}</SafeAreaInsetsContext.Provider>;
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

describe('可信头像的真实原生 SVG 渲染', () => {
  // Issue #147: the mark is the geometric avatar shared with the Web and desktop clients. The
  // thorough 20×20 comparison against the shared source lives in bot-avatar.test.tsx.
  const primary: Record<string, string> = { black: '#32323F', brown: '#B86436', red: '#F92948', orange: '#FF761B', yellow: '#FFC508', green: '#2ADB5C', cyan: '#00BADE', blue: '#2456FF', violet: '#7536F5', magenta: '#FF308F', gray: '#8592A6' };
  test.each(shapes)('%s 绘制几何造型与品牌双眼', shape => {
    const view = render(<Mark look={{ shape, color: 'blue' }} dark={false} />);
    const xml = view.UNSAFE_getByType(SvgXml).props.xml as string;
    expect(xml.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">')).toBe(true);
    expect(view.UNSAFE_getAllByType(Path).some(path => path.props.d.length > 50)).toBe(true);
    // The brand face is four ellipses tilted 10°; no mask cuts the eyes any more.
    expect(view.UNSAFE_getAllByType(Ellipse).map(eye => eye.props.fill)).toEqual(['white', 'black', 'white', 'black']);
    expect(view.UNSAFE_getAllByType(Ellipse).every(eye => eye.props.transform.startsWith('rotate(10 '))).toBe(true);
    expect(xml).not.toContain('<mask');
    expect(view.UNSAFE_queryAllByType(Mask)).toHaveLength(0);
  });
  test('二十种头像使用不同的几何主体，而非同一个 fallback', () => {
    const view = render(<>{shapes.map(shape => <Mark key={shape} look={{ shape, color: 'blue' }} dark={false} />)}</>);
    const bodies = view.UNSAFE_getAllByType(SvgXml).map(svg => (svg.props.xml as string).match(/<path d="(M[^"]+)" fill="#2456FF"\/>/)![1]);
    expect(bodies).toHaveLength(20);
    expect(new Set(bodies).size).toBe(20);
  });
  test.each(colors)('颜色 %s 回传合法选择并实际绘制', color => {
    const changed = jest.fn();
    const view = render(<AvatarPicker value={avatar} onChange={changed} />);
    fireEvent.press(screen.getByRole('button', { name: `颜色 ${color}` }));
    expect(changed).toHaveBeenCalledWith({ shape: 'star', color });
    view.unmount();
    const mark = render(<Mark look={{ shape: 'star', color }} dark={false} />);
    const xml = mark.UNSAFE_getByType(SvgXml).props.xml;
    if (color === 'aurora') {
      // The primary slot of the aurora palette is its three-stop gradient.
      expect(xml).toContain('fill="url(#');
      expect(xml).toContain('<stop offset="0%" stop-color="#85FB72"/><stop offset="47%" stop-color="#00E1BC"/><stop offset="100%" stop-color="#2188FF"/>');
    } else expect(xml).toContain(`fill="${primary[color]}"`);
    expect(xml).not.toContain('var(--bt-ink-');
  });
  test('多个实例的 clipPath 与渐变 ID 不冲突', () => {
    const view = render(<><Mark look={{ shape: 'star', color: 'aurora' }} dark={false} /><Mark look={{ shape: 'star', color: 'aurora' }} dark /></>);
    const clips = view.UNSAFE_getAllByType(ClipPath).map(clip => clip.props.id);
    expect(new Set(clips).size).toBe(2);
    const xml = view.UNSAFE_getAllByType(SvgXml).map(svg => svg.props.xml);
    expect(xml[0]).not.toContain(`url(#${clips[1]})`);
    expect(xml[1]).not.toContain(`url(#${clips[0]})`);
    expect(xml.every(value => value.includes('linearGradient'))).toBe(true);
  });
  test.each([
    null, { shape: '__proto__', color: 'constructor' },
    { shape: 'star"/><image href="https://evil', color: 'url(https://evil)' },
    { shape: 'star', color: '#123456', image: 'data:image/svg+xml,<svg onload=evil />' },
    { shape: 'star', color: 'blue', image: 'https://evil' },
  ])('非法描述不进入 XML %p', look => {
    const view = render(<Mark look={look} dark={false} />);
    const xml = view.UNSAFE_getByType(SvgXml).props.xml;
    expect(xml).not.toMatch(/<image|href=|onload|https:\/\/evil|#123456|__proto__|constructor/);
    expect(xml).toContain('#2456FF');
    // The default star/blue: one clipPath and no mask.
    expect(view.UNSAFE_queryAllByType(ClipPath)).toHaveLength(1);
    expect(view.UNSAFE_queryAllByType(Mask)).toHaveLength(0);
  });
  test('色板选择受控回传完整描述', () => {
    function Consumer() {
      const [value, setValue] = useState(avatar);
      return <><AvatarPicker value={value} onChange={setValue} /><Text>{value.shape}:{value.color}</Text></>;
    }
    render(<Consumer />);
    expect(screen.getAllByRole('button', { name: /^头像 / })).toHaveLength(20);
    expect(screen.getAllByRole('button', { name: /^颜色 / })).toHaveLength(12);
    fireEvent.press(screen.getByRole('button', { name: '头像 bunny' }));
    fireEvent.press(screen.getByRole('button', { name: '颜色 aurora' }));
    expect(screen.getByText('bunny:aurora')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: '颜色 aurora' })).toBeSelected();
  });
  test.each([false, true])('助手回复无底通透排在画布上，字体取 v0.2.0 语义色 dark=%s', dark => {
    render(<ThemeContext.Provider value={themeOf(dark)}><MessageList messages={[{ id: 'm', sessionId: 's', role: 'assistant', text: '主题文字', createdAt: '2026-11-28T00:00:00Z' }]} nextPage={null} onLoadOlder={() => {}} /></ThemeContext.Provider>);
    expect(screen.getByText('主题文字')).toHaveStyle({ color: dark ? '#EEEEEB' : '#141414', fontSize: 16, lineHeight: 24 });
    expect(screen.getByTestId('bubble-m')).toHaveStyle({ backgroundColor: 'transparent', borderRadius: 0, paddingHorizontal: 0, paddingVertical: 4, maxWidth: '100%' });
  });
  test.each([false, true])('用户消息为淡鼠尾草绿/暖炭灰气泡 dark=%s', dark => {
    render(<ThemeContext.Provider value={themeOf(dark)}><MessageList messages={[{ id: 'u', sessionId: 's', role: 'user', text: '用户消息', createdAt: '2026-11-28T00:00:00Z' }]} nextPage={null} onLoadOlder={() => {}} /></ThemeContext.Provider>);
    expect(screen.getByText('用户消息')).toHaveStyle({ color: dark ? '#EEEEEB' : '#141414' });
    expect(screen.getByTestId('bubble-u')).toHaveStyle({ backgroundColor: dark ? '#22221F' : '#EFF3F2', borderRadius: 12, paddingHorizontal: 14, paddingVertical: 9, maxWidth: '88%', alignSelf: 'flex-end' });
  });
});


describe('Composer 由消费者决定发送结果', () => {
  const base = { draft: '保留\n草稿', onDraft: jest.fn(), onSend: jest.fn(), onCancel: jest.fn(), ready: true, busy: false, canceling: false };
  test('多行输入不预先清草稿，快速触控只发送一次', () => {
    const onSend = jest.fn(); const onDraft = jest.fn();
    render(boundary(<Composer {...base} onSend={onSend} onDraft={onDraft} />));
    expect(screen.getByLabelText('消息')).toHaveProp('multiline', true);
    expect(screen.getByLabelText('消息')).toHaveStyle({ fontSize: 16, lineHeight: 22 });
    fireEvent.press(screen.getByRole('button', { name: '发送' }));
    fireEvent.press(screen.getByRole('button', { name: '发送' }));
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend).toHaveBeenCalledWith('保留\n草稿');
    expect(onDraft).not.toHaveBeenCalled();
    expect(screen.getByLabelText('消息')).toHaveProp('value', '保留\n草稿');
  });
  test.each([{ ready: false }, { draft: '  \n ' }, { canceling: true }])('不可发送状态 %p', override => {
    const onSend = jest.fn(); const onCancel = jest.fn();
    render(boundary(<Composer {...base} {...override} onSend={onSend} onCancel={onCancel} />));
    const action = screen.getByRole('button', { name: override.canceling ? '取消生成' : '发送' });
    expect(action).toBeDisabled();
    fireEvent.press(action);
    expect(onSend).not.toHaveBeenCalled(); expect(onCancel).not.toHaveBeenCalled();
  });
  test('busy 只允许取消，canceling 禁止重复取消', () => {
    const onSend = jest.fn(); const onCancel = jest.fn();
    const view = render(boundary(<Composer {...base} busy onSend={onSend} onCancel={onCancel} />));
    expect(screen.queryByRole('button', { name: '发送' })).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: '取消生成' }));
    fireEvent.press(screen.getByRole('button', { name: '取消生成' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    view.rerender(boundary(<Composer {...base} busy canceling onSend={onSend} onCancel={onCancel} />));
    expect(screen.getByRole('button', { name: '取消生成' })).toBeDisabled();
    expect(onSend).not.toHaveBeenCalled();
  });
  test('canceling 即便 busy=false 也只显示禁用的停止与正在打断', () => {
    const onSend = jest.fn(); const onCancel = jest.fn();
    render(boundary(<Composer {...base} canceling onSend={onSend} onCancel={onCancel} />));
    expect(screen.queryByRole('button', { name: '发送' })).toBeNull();
    expect(screen.getByRole('button', { name: '取消生成' })).toBeDisabled();
    expect(screen.getByText('正在打断')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: '取消生成' }));
    expect(onSend).not.toHaveBeenCalled(); expect(onCancel).not.toHaveBeenCalled();
  });
  test('ready=false 禁止取消，ready 恢复后同步触控只通知一次', () => {
    const onCancel = jest.fn(); const onSend = jest.fn();
    const view = render(boundary(<Composer {...base} busy ready={false} onSend={onSend} onCancel={onCancel} />));
    expect(screen.getByRole('button', { name: '取消生成' })).toBeDisabled();
    fireEvent.press(screen.getByRole('button', { name: '取消生成' }));
    expect(onCancel).not.toHaveBeenCalled();
    view.rerender(boundary(<Composer {...base} busy onSend={onSend} onCancel={onCancel} />));
    const stop = screen.getByRole('button', { name: '取消生成' });
    act(() => { fireEvent.press(stop); fireEvent.press(stop); });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: '取消生成' })).toBeDisabled();
    expect(onSend).not.toHaveBeenCalled();
  });
  test.each(['promise', 'throw'] as const)('打断 %s 失败显示待确认而非发送失败，编辑与重按不自动重试', async kind => {
    const pending = deferred<void>();
    const onCancel = jest.fn(() => { if (kind === 'throw') throw new Error('private-cancel'); return pending.promise; });
    const onSend = jest.fn(); const onDraft = jest.fn();
    const view = render(boundary(<Composer {...base} busy onSend={onSend} onCancel={onCancel} onDraft={onDraft} />));
    fireEvent.press(screen.getByRole('button', { name: '取消生成' }));
    if (kind === 'promise') await act(async () => pending.reject(new Error('private-cancel')));
    expect(screen.getByText('打断结果待确认，请核对记录')).toBeOnTheScreen();
    expect(screen.queryByText('发送结果未知，请核对记录后重试')).toBeNull();
    expect(screen.queryByText('private-cancel')).toBeNull();
    fireEvent.changeText(screen.getByLabelText('消息'), '新草稿');
    expect(onDraft).toHaveBeenCalledWith('新草稿');
    expect(screen.getByText('打断结果待确认，请核对记录')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: '取消生成' }));
    view.rerender(boundary(<Composer {...base} canceling onSend={onSend} onCancel={onCancel} />));
    expect(screen.queryByRole('button', { name: '发送' })).toBeNull();
    expect(screen.getByRole('button', { name: '取消生成' })).toBeDisabled();
    expect(onCancel).toHaveBeenCalledTimes(1); expect(onSend).not.toHaveBeenCalled();
  });
  test.each(['resolve', 'reject'] as const)('旧打断 %s 不污染 owner 新 busy 周期或解除新取消锁', async outcome => {
    const old = deferred<void>(); const next = deferred<void>();
    const onCancel = jest.fn().mockImplementationOnce(() => old.promise).mockImplementationOnce(() => next.promise);
    const view = render(boundary(<Composer {...base} busy onCancel={onCancel} />));
    fireEvent.press(screen.getByRole('button', { name: '取消生成' }));
    view.rerender(boundary(<Composer {...base} onCancel={onCancel} />));
    view.rerender(boundary(<Composer {...base} busy onCancel={onCancel} />));
    fireEvent.press(screen.getByRole('button', { name: '取消生成' }));
    expect(onCancel).toHaveBeenCalledTimes(2);
    await act(async () => { if (outcome === 'reject') old.reject(new Error('old-cancel')); else old.resolve(); });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: '取消生成' })).toBeDisabled();
    fireEvent.press(screen.getByRole('button', { name: '取消生成' }));
    expect(onCancel).toHaveBeenCalledTimes(2);
    await act(async () => next.reject(new Error('current-cancel')));
    expect(screen.getByText('打断结果待确认，请核对记录')).toBeOnTheScreen();
  });
  test('编辑通过 onDraft 回传，受控新草稿可发送', () => {
    function Consumer() {
      const [draft, onDraft] = useState('第一条');
      return <Composer {...base} draft={draft} onDraft={onDraft} onSend={onSend} />;
    }
    const onSend = jest.fn();
    render(boundary(<Consumer />));
    fireEvent.press(screen.getByRole('button', { name: '发送' }));
    fireEvent.changeText(screen.getByLabelText('消息'), '第二条\n正文');
    fireEvent.press(screen.getByRole('button', { name: '发送' }));
    expect(onSend.mock.calls).toEqual([['第一条'], ['第二条\n正文']]);
  });
  test.each(['resolve', 'reject'] as const)('发送 Promise %s 前编辑不能解锁，settle 后仅放行新草稿', async outcome => {
    const pending = deferred<void>(); const next = deferred<void>();
    const onSend = jest.fn().mockImplementationOnce(() => pending.promise).mockImplementationOnce(() => next.promise);
    function Consumer() {
      const [draft, onDraft] = useState('第一条');
      return <Composer {...base} draft={draft} onDraft={onDraft} onSend={onSend} />;
    }
    render(boundary(<Consumer />));
    fireEvent.press(screen.getByRole('button', { name: '发送' }));
    fireEvent.changeText(screen.getByLabelText('消息'), '第二条');
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled();
    fireEvent.press(screen.getByRole('button', { name: '发送' }));
    expect(onSend.mock.calls).toEqual([['第一条']]);
    await act(async () => { if (outcome === 'reject') pending.reject(new Error('old-send')); else pending.resolve(); });
    expect(screen.queryByText('发送结果未知，请核对记录后重试')).toBeNull();
    expect(screen.getByLabelText('消息')).toHaveProp('value', '第二条');
    expect(screen.getByRole('button', { name: '发送' })).not.toBeDisabled();
    fireEvent.press(screen.getByRole('button', { name: '发送' }));
    expect(onSend.mock.calls).toEqual([['第一条'], ['第二条']]);
    fireEvent.changeText(screen.getByLabelText('消息'), '第三条');
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled();
    await act(async () => next.resolve());
    expect(screen.getByRole('button', { name: '发送' })).not.toBeDisabled();
  });
  test('发送 Promise settle 不代替消费者 draft/busy 确认', async () => {
    const pending = deferred<void>(); const onSend = jest.fn(() => pending.promise);
    const view = render(boundary(<Composer {...base} onSend={onSend} />));
    fireEvent.press(screen.getByRole('button', { name: '发送' }));
    await act(async () => pending.resolve());
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled();
    expect(screen.getByLabelText('消息')).toHaveProp('value', base.draft);
    view.rerender(boundary(<Composer {...base} busy onSend={onSend} />));
    view.rerender(boundary(<Composer {...base} onSend={onSend} />));
    expect(screen.getByRole('button', { name: '发送' })).not.toBeDisabled();
    expect(onSend).toHaveBeenCalledTimes(1);
  });
  test.each(['resolve', 'reject'] as const)('旧发送 %s 在卸载后不污染新窗口的 pending 操作', async outcome => {
    const old = deferred<void>(); const next = deferred<void>(); const onSend = jest.fn(() => next.promise);
    const view = render(boundary(<Composer {...base} onSend={() => old.promise} />));
    fireEvent.press(screen.getByRole('button', { name: '发送' }));
    view.unmount();
    render(boundary(<Composer {...base} draft="新窗口" onSend={onSend} />));
    fireEvent.press(screen.getByRole('button', { name: '发送' }));
    await act(async () => { if (outcome === 'reject') old.reject(new Error('old-window')); else old.resolve(); });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled();
    expect(screen.getByLabelText('消息')).toHaveProp('value', '新窗口');
    expect(onSend).toHaveBeenCalledTimes(1);
    await act(async () => next.reject(new Error('current-window')));
    expect(screen.getByText('发送结果未知，请核对记录后重试')).toBeOnTheScreen();
  });
  test.each([0, 34])('安全区与触控布局 bottom=%s', bottom => {
    render(boundary(<Composer {...base} />, bottom));
    expect(screen.getByTestId('composer-safe-area')).toHaveStyle({ marginBottom: bottom || 10 });
    expect(screen.getByTestId('composer-card')).toHaveStyle({ borderRadius: 16, marginHorizontal: 16, paddingHorizontal: 7.5, paddingVertical: 7.5, borderWidth: 1, borderColor: '#CDEFD9' });
    expect(screen.getByRole('button', { name: '发送' })).toHaveStyle({ width: 36, height: 36, borderRadius: 18, backgroundColor: '#080807' });
    expect(screen.getByRole('button', { name: '发送' })).toHaveProp('hitSlop', 6);
  });
  test('输入卡片聚焦时薄荷绿边框加深，失焦恢复', () => {
    render(boundary(<Composer {...base} />));
    const card = () => screen.getByTestId('composer-card');
    expect(card()).toHaveStyle({ borderColor: '#CDEFD9' });
    fireEvent(screen.getByLabelText('消息'), 'focus');
    expect(card()).toHaveStyle({ borderColor: '#B3E6C7' });
    fireEvent(screen.getByLabelText('消息'), 'blur');
    expect(card()).toHaveStyle({ borderColor: '#CDEFD9' });
  });
  test('禁用发送使用语义禁用态而非透明度', () => {
    render(boundary(<Composer {...base} draft="  " />));
    const send = screen.getByRole('button', { name: '发送' });
    expect(send).toBeDisabled();
    expect(send).toHaveStyle({ backgroundColor: '#EBEBEB' });
    expect(send).not.toHaveStyle({ opacity: 0.35 });
  });
  test('ready 短暂变化不是发送确认，不能重复发送相同草稿', () => {
    const onSend = jest.fn();
    const view = render(boundary(<Composer {...base} onSend={onSend} />));
    fireEvent.press(screen.getByRole('button', { name: '发送' }));
    view.rerender(boundary(<Composer {...base} ready={false} onSend={onSend} />));
    view.rerender(boundary(<Composer {...base} ready onSend={onSend} />));
    fireEvent.press(screen.getByRole('button', { name: '发送' }));
    expect(onSend).toHaveBeenCalledTimes(1);
  });
  test('消息 trim 后超过 20000 禁发送并提示，受控草稿不截断不丢失', () => {
    const onSend = jest.fn(); const onDraft = jest.fn(); const oversized = `  ${'文'.repeat(20001)}  `;
    const view = render(boundary(<Composer {...base} draft={oversized} onSend={onSend} onDraft={onDraft} />));
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled();
    expect(screen.getByText('消息须为 1–20000 个字符')).toBeOnTheScreen();
    expect(screen.getByLabelText('消息')).toHaveProp('value', oversized);
    fireEvent.press(screen.getByRole('button', { name: '发送' }));
    expect(onSend).not.toHaveBeenCalled(); expect(onDraft).not.toHaveBeenCalled();
    const edited = `${oversized}保留末尾`;
    fireEvent.changeText(screen.getByLabelText('消息'), edited);
    expect(onDraft).toHaveBeenCalledWith(edited);
    view.rerender(boundary(<Composer {...base} draft={`  ${'文'.repeat(20000)}  `} onSend={onSend} onDraft={onDraft} />));
    expect(screen.queryByText('消息须为 1–20000 个字符')).toBeNull();
    expect(screen.getByRole('button', { name: '发送' })).not.toBeDisabled();
    fireEvent.press(screen.getByRole('button', { name: '发送' }));
    expect(onSend).toHaveBeenCalledWith('文'.repeat(20000));
    expect(onDraft).toHaveBeenCalledTimes(1);
  });
  test('消息 trim 后一个字符可发送', () => {
    const onSend = jest.fn();
    render(boundary(<Composer {...base} draft=" 文 " onSend={onSend} />));
    fireEvent.press(screen.getByRole('button', { name: '发送' }));
    expect(onSend).toHaveBeenCalledWith('文');
  });
  test('单行输入保留原生 22 圆角', () => {
    render(boundary(<Composer {...base} draft="正文" />));
    expect(screen.getByTestId('composer-card')).toHaveStyle({ borderRadius: 22 });
  });
  test('未知发送拒绝不清草稿、不泄露异常内容', async () => {
    render(boundary(<Composer {...base} onSend={async () => { throw new Error('secret-pat'); }} />));
    fireEvent.press(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(screen.getByText('发送结果未知，请核对记录后重试')).toBeOnTheScreen());
    expect(screen.getByLabelText('消息')).toHaveProp('value', base.draft);
    expect(screen.queryByText('secret-pat')).toBeNull();
  });
});

describe('纯文本消息与只读 Bot 核对', () => {
  test('恶意 HTML 与 Markdown 原样文本，分页只回传不请求网络', () => {
    const text = '<img src=x onerror=evil()> **正文** [执行](javascript:evil())';
    const messages: Message[] = [{ id: 'opaque:m', sessionId: 'opaque:s', role: 'user', text, createdAt: '2026-11-28T00:00:00Z' }];
    const older = jest.fn();
    render(<MessageList messages={messages} nextPage="opaque:cursor" onLoadOlder={older} />);
    expect(screen.getByText(text)).toHaveProp('selectable', true);
    expect(screen.getByTestId('bubble-opaque:m')).toHaveStyle({ alignSelf: 'flex-end', paddingHorizontal: 14, paddingVertical: 9 });
    fireEvent.press(screen.getByRole('button', { name: '加载更早消息' }));
    expect(older).toHaveBeenCalledWith('opaque:cursor');
  });
  test('没有下一页不提供加载入口，流式文本可更新', () => {
    const message: Message = { id: 'm', sessionId: 's', role: 'assistant', text: '半句', createdAt: '2026-11-28T00:00:00Z', streaming: true };
    const view = render(<MessageList messages={[message]} nextPage={null} onLoadOlder={() => {}} />);
    expect(screen.queryByRole('button', { name: '加载更早消息' })).toBeNull();
    expect(screen.getByText('生成中')).toBeOnTheScreen();
    view.rerender(<MessageList messages={[{ ...message, text: '完整正文', streaming: false }]} nextPage={null} onLoadOlder={() => {}} />);
    expect(screen.getByText('完整正文')).toBeOnTheScreen();
    expect(screen.queryByText('生成中')).toBeNull();
  });
  test('blocked Bot 保留只读核对入口，不给开始操作', () => {
    const select = jest.fn(); const create = jest.fn(); const remove = jest.fn();
    render(<BotList bots={[bot]} selectedId={bot.id} onSelect={select} onCreate={create} onDelete={remove} blockedIds={[bot.id]} />);
    fireEvent.press(screen.getByRole('button', { name: '核对 小星（只读）' }));
    expect(select).toHaveBeenCalledWith(bot.id);
    expect(screen.getByText('仅可核对，不能开始')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^开始/ })).toBeNull();
    expect(screen.getByRole('button', { name: '删除 小星' })).toBeDisabled();
    fireEvent.press(screen.getByRole('button', { name: '创建 Bot' }));
    expect(create).toHaveBeenCalledTimes(1);
  });
  test('普通 Bot 选择与删除仅通知拥有者', () => {
    const select = jest.fn(); const remove = jest.fn();
    render(<BotList bots={[bot]} selectedId={null} onSelect={select} onCreate={() => {}} onDelete={remove} blockedIds={[]} />);
    expect(screen.getByText('小星')).toHaveStyle({ fontSize: 16, lineHeight: 22 });
    fireEvent.press(screen.getByRole('button', { name: '选择 小星' }));
    fireEvent.press(screen.getByRole('button', { name: '删除 小星' }));
    expect(select).toHaveBeenCalledWith(bot.id); expect(remove).toHaveBeenCalledWith(bot.id);
  });
});

describe('ConfigScreen 的瞬态 PAT 候选', () => {
  const base = { configured: false, busy: false, error: null, onDisconnect: jest.fn() };
  test('密码不回填，成功清空明文，pending 防重复验证', async () => {
    const pending = deferred<boolean>(); const connect = jest.fn(() => pending.promise);
    render(boundary(<ConfigScreen {...base} onConnect={connect} />));
    const input = screen.getByLabelText('PAT');
    expect(input).toHaveProp('value', ''); expect(input).toHaveProp('secureTextEntry', true);
    expect(input).toHaveProp('autoCorrect', false);
    fireEvent.changeText(input, 'candidate-token');
    fireEvent.press(screen.getByRole('button', { name: '验证并连接' }));
    fireEvent.press(screen.getByRole('button', { name: '验证并连接' }));
    expect(connect).toHaveBeenCalledTimes(1); expect(connect).toHaveBeenCalledWith('candidate-token');
    await act(async () => pending.resolve(true));
    expect(screen.getByLabelText('PAT')).toHaveProp('value', '');
    expect(screen.queryByText('已连接')).toBeNull();
  });
  test('401 候选失败可修改重试，不破坏原配置', async () => {
    const connect = jest.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    render(boundary(<ConfigScreen {...base} error="401：PAT 无效" onConnect={connect} />));
    fireEvent.changeText(screen.getByLabelText('PAT'), 'bad');
    fireEvent.press(screen.getByRole('button', { name: '验证并连接' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '验证并连接' })).not.toBeDisabled());
    expect(screen.getByLabelText('PAT')).toHaveProp('value', 'bad');
    expect(screen.getByText('401：PAT 无效')).toBeOnTheScreen();
    fireEvent.changeText(screen.getByLabelText('PAT'), 'new');
    fireEvent.press(screen.getByRole('button', { name: '验证并连接' }));
    await waitFor(() => expect(screen.getByLabelText('PAT')).toHaveProp('value', ''));
    expect(connect.mock.calls).toEqual([['bad'], ['new']]);
  });
  test('非 boolean 结果不当作成功并清明文', async () => {
    render(boundary(<ConfigScreen {...base} onConnect={async () => undefined as unknown as boolean} />));
    fireEvent.changeText(screen.getByLabelText('PAT'), 'candidate');
    fireEvent.press(screen.getByRole('button', { name: '验证并连接' }));
    await waitFor(() => expect(screen.getByText('连接结果未知，请核对后重试')).toBeOnTheScreen());
    expect(screen.getByLabelText('PAT')).toHaveProp('value', '');
  });
  test('configured 默认折叠 PAT 输入，展开后可验证新 PAT，拒绝保留候选且旧连接仍由 owner 保持', async () => {
    const pending = deferred<boolean>(); const connect = jest.fn(() => pending.promise); const disconnect = jest.fn();
    render(boundary(<ConfigScreen {...base} configured onConnect={connect} onDisconnect={disconnect} />));
    expect(screen.queryByLabelText('PAT')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: '更新 PAT' }));
    expect(screen.getByLabelText('PAT')).toHaveProp('value', '');
    expect(screen.getByLabelText('PAT')).toHaveProp('secureTextEntry', true);
    fireEvent.changeText(screen.getByLabelText('PAT'), 'new-candidate');
    const update = screen.getByRole('button', { name: '更新连接' });
    act(() => { fireEvent.press(update); fireEvent.press(update); });
    expect(connect.mock.calls).toEqual([['new-candidate']]);
    expect(screen.getByLabelText('PAT')).toHaveProp('editable', false);
    expect(screen.getByRole('button', { name: '断开连接' })).toBeDisabled();
    await act(async () => pending.resolve(false));
    expect(screen.getByLabelText('PAT')).toHaveProp('value', 'new-candidate');
    expect(screen.getByText('验证失败，请修改 PAT 后重试')).toBeOnTheScreen();
    expect(screen.getByText('已配置')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: '更新连接' })).not.toBeDisabled();
    expect(disconnect).not.toHaveBeenCalled();
  });
  test.each(['verified', 'unknown', 'rejected'] as const)('configured 更新 %s 清明文，不擅自断开旧连接', async outcome => {
    const pending = deferred<boolean>(); const connect = jest.fn(() => pending.promise); const disconnect = jest.fn();
    render(boundary(<ConfigScreen {...base} configured onConnect={connect} onDisconnect={disconnect} />));
    fireEvent.press(screen.getByRole('button', { name: '更新 PAT' }));
    fireEvent.changeText(screen.getByLabelText('PAT'), 'new-candidate');
    fireEvent.press(screen.getByRole('button', { name: '更新连接' }));
    await act(async () => {
      if (outcome === 'rejected') pending.reject(new Error('private-candidate'));
      else pending.resolve(outcome === 'verified' ? true : undefined as unknown as boolean);
    });
    expect(connect).toHaveBeenCalledWith('new-candidate');
    expect(screen.getByLabelText('PAT')).toHaveProp('value', '');
    expect(screen.getByText('已配置')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: '更新连接' })).toBeDisabled();
    expect(disconnect).not.toHaveBeenCalled();
    expect(screen.queryByText('private-candidate')).toBeNull();
    if (outcome !== 'verified') expect(screen.getByText('连接结果未知，请核对后重试')).toBeOnTheScreen();
  });
  test('configured 外部确认后再次打开不回填候选密码', () => {
    const connect = jest.fn();
    const view = render(boundary(<ConfigScreen {...base} onConnect={connect} />));
    fireEvent.changeText(screen.getByLabelText('PAT'), 'candidate');
    view.rerender(boundary(<ConfigScreen {...base} configured onConnect={connect} />));
    view.rerender(boundary(<ConfigScreen {...base} configured={false} onConnect={connect} />));
    expect(screen.getByLabelText('PAT')).toHaveProp('value', '');
    expect(connect).not.toHaveBeenCalled();
  });
  test('未知异常清明文，不展示原始异常', async () => {
    render(boundary(<ConfigScreen {...base} onConnect={async () => { throw new Error('candidate-token'); }} />));
    fireEvent.changeText(screen.getByLabelText('PAT'), 'candidate-token');
    fireEvent.press(screen.getByRole('button', { name: '验证并连接' }));
    await waitFor(() => expect(screen.getByLabelText('PAT')).toHaveProp('value', ''));
    expect(screen.getByText('连接结果未知，请核对后重试')).toBeOnTheScreen();
    expect(screen.queryByText('candidate-token')).toBeNull();
  });
  test('空密码/busy 禁止提交；configured 不暴露旧密码', async () => {
    const connect = jest.fn(); const disconnect = jest.fn();
    const view = render(boundary(<ConfigScreen {...base} onConnect={connect} onDisconnect={disconnect} />));
    expect(screen.getByRole('button', { name: '验证并连接' })).toBeDisabled();
    view.rerender(boundary(<ConfigScreen {...base} busy onConnect={connect} />));
    expect(screen.getByLabelText('PAT')).toHaveProp('editable', false);
    view.rerender(boundary(<ConfigScreen {...base} configured onConnect={connect} onDisconnect={disconnect} />));
    fireEvent.press(screen.getByRole('button', { name: '更新 PAT' }));
    expect(screen.getByLabelText('PAT')).toHaveProp('value', '');
    expect(screen.getByLabelText('PAT')).toHaveProp('secureTextEntry', true);
    expect(screen.getByRole('button', { name: '更新连接' })).toBeDisabled();
    await act(async () => { fireEvent.press(screen.getByRole('button', { name: '断开连接' })); });
    expect(disconnect).toHaveBeenCalledTimes(1); expect(connect).not.toHaveBeenCalled();
  });
});

// Issue #122: the name and avatar are still the only free-form inputs. A screen given a model
// catalog additionally offers the model picker (covered in create-bot-models.test.tsx).
describe('创建只允许名字与头像', () => {
  const base = { onClose: jest.fn(), busy: false, error: null };
  test('缺固定提示词时禁用创建；未提供模型目录时不出现模型与 system 输入', () => {
    const create = jest.fn();
    render(boundary(<CreateBotScreen {...base} canCreate={false} onCreate={create} />));
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), '助手');
    expect(screen.getByText('固定提示词尚未配置')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: '创建' })).toBeDisabled();
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    expect(create).not.toHaveBeenCalled();
    expect(screen.queryByLabelText(/模型|system|提示词正文/)).toBeNull();
  });
  test('提供模型目录时只增加模型选择，不提供 system 或上下文窗口输入', async () => {
    const create = jest.fn();
    render(boundary(<CreateBotScreen {...base} canCreate onCreate={create} loadModels={async () => ({
      items: [{ id: 'mode-a', displayName: 'Mode A', contextWindow: 1000000 }], defaultModelId: 'mode-a',
    })} />));
    await screen.findByText('Mode A');
    // The context tier is resolved by the shared core and is never an input on the screen.
    expect(screen.getByRole('button', { name: '模型' })).not.toBeDisabled();
    expect(screen.queryByLabelText(/system|提示词正文|上下文/)).toBeNull();
    expect(screen.queryByText(/上下文|1000000/)).toBeNull();
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), '助手');
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    expect(create).toHaveBeenCalledTimes(1);
    expect(Object.keys(create.mock.calls[0][0]).sort()).toEqual(['avatar', 'modelId', 'name', 'operationId']);
  });
  test('名字 trim 后超过 100 禁提交并提示，不截断用户输入', () => {
    const create = jest.fn();
    render(boundary(<CreateBotScreen {...base} canCreate onCreate={create} />));
    const oversized = `  ${'名'.repeat(101)}  `;
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), oversized);
    expect(screen.getByRole('button', { name: '创建' })).toBeDisabled();
    expect(screen.getByText('Bot 名字须为 1–100 个字符')).toBeOnTheScreen();
    expect(screen.getByLabelText('Bot 名字')).toHaveProp('value', oversized);
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    expect(create).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), `  ${'名'.repeat(100)}  `);
    expect(screen.queryByText('Bot 名字须为 1–100 个字符')).toBeNull();
    expect(screen.getByRole('button', { name: '创建' })).not.toBeDisabled();
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    expect(create).toHaveBeenCalledWith({ name: '名'.repeat(100), avatar });
  });
  test.each(['  \n ', ' 名 '])('名字下界按 trim 校验 %p', name => {
    const create = jest.fn();
    render(boundary(<CreateBotScreen {...base} canCreate onCreate={create} />));
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), name);
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    if (name === ' 名 ') expect(create).toHaveBeenCalledWith({ name: '名', avatar });
    else { expect(screen.getByRole('button', { name: '创建' })).toBeDisabled(); expect(create).not.toHaveBeenCalled(); }
  });
  test('创建返回明确名字与默认 star/blue，不隐式关闭', () => {
    const create = jest.fn(); const close = jest.fn();
    render(boundary(<CreateBotScreen {...base} canCreate onCreate={create} onClose={close} />));
    expect(screen.getByRole('button', { name: '创建' })).toBeDisabled();
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), '  助手  ');
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({ name: '助手', avatar: { shape: 'star', color: 'blue' } });
    expect(close).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole('button', { name: '关闭' }));
    expect(close).toHaveBeenCalledTimes(1);
  });
  test('未知创建拒绝不关闭、不清名字、不泄露原始异常', async () => {
    const close = jest.fn();
    render(boundary(<CreateBotScreen {...base} canCreate onClose={close} onCreate={async () => { throw new Error('private-detail'); }} />));
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), '候选助手');
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    await waitFor(() => expect(screen.getByText('创建结果未知，请核对记录后重试')).toBeOnTheScreen());
    expect(screen.getByLabelText('Bot 名字')).toHaveProp('value', '候选助手');
    expect(screen.queryByText('private-detail')).toBeNull();
    expect(close).not.toHaveBeenCalled();
  });
  test.each(['name', 'avatar'] as const)('创建 Promise pending 时编辑 %s 不能解锁，旧拒绝不污染新操作', async field => {
    const pending = deferred<void>(); const next = deferred<void>();
    const create = jest.fn().mockImplementationOnce(() => pending.promise).mockImplementationOnce(() => next.promise);
    render(boundary(<CreateBotScreen {...base} canCreate onCreate={create} />));
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), '第一位');
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    if (field === 'name') fireEvent.changeText(screen.getByLabelText('Bot 名字'), '第二位');
    else fireEvent.press(screen.getByRole('button', { name: '头像 bunny' }));
    expect(screen.getByRole('button', { name: '创建' })).toBeDisabled();
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    expect(create.mock.calls).toEqual([[{ name: '第一位', avatar }]]);
    await act(async () => pending.reject(new Error('old-create')));
    expect(screen.queryByText('创建结果未知，请核对记录后重试')).toBeNull();
    expect(screen.getByRole('button', { name: '创建' })).not.toBeDisabled();
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    expect(create.mock.calls[1]).toEqual([{ name: field === 'name' ? '第二位' : '第一位', avatar: field === 'name' ? avatar : { shape: 'bunny', color: 'blue' } }]);
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), '第三位');
    expect(screen.getByRole('button', { name: '创建' })).toBeDisabled();
    await act(async () => next.resolve());
    expect(screen.getByRole('button', { name: '创建' })).not.toBeDisabled();
  });
  test('创建 pending 不被 owner error/busy cycle 解锁，完成不清名字或关闭', async () => {
    const pending = deferred<void>(); const create = jest.fn(() => pending.promise); const close = jest.fn();
    const view = render(boundary(<CreateBotScreen {...base} canCreate onCreate={create} onClose={close} />));
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), '候选');
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    view.rerender(boundary(<CreateBotScreen {...base} canCreate error="owner 提示" onCreate={create} onClose={close} />));
    expect(screen.getByRole('button', { name: '创建' })).toBeDisabled();
    view.rerender(boundary(<CreateBotScreen {...base} canCreate busy onCreate={create} onClose={close} />));
    view.rerender(boundary(<CreateBotScreen {...base} canCreate onCreate={create} onClose={close} />));
    expect(screen.getByRole('button', { name: '创建' })).toBeDisabled();
    await act(async () => pending.resolve());
    expect(screen.getByRole('button', { name: '创建' })).not.toBeDisabled();
    expect(screen.getByLabelText('Bot 名字')).toHaveProp('value', '候选');
    expect(create).toHaveBeenCalledTimes(1); expect(close).not.toHaveBeenCalled();
  });
  test.each(['resolve', 'reject'] as const)('旧创建 %s 在关闭卸载后不影响新窗口', async outcome => {
    const old = deferred<void>(); const next = deferred<void>(); const create = jest.fn(() => next.promise);
    function Window() {
      const [open, setOpen] = useState(true);
      return open ? <CreateBotScreen {...base} canCreate onCreate={() => old.promise} onClose={() => setOpen(false)} /> : null;
    }
    const view = render(boundary(<Window />));
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), '旧窗口');
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    fireEvent.press(screen.getByRole('button', { name: '关闭' }));
    expect(screen.queryByLabelText('Bot 名字')).toBeNull();
    view.unmount();
    render(boundary(<CreateBotScreen {...base} canCreate onCreate={create} />));
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), '新窗口');
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    await act(async () => { if (outcome === 'reject') old.reject(new Error('old-window')); else old.resolve(); });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: '创建' })).toBeDisabled();
    expect(screen.getByLabelText('Bot 名字')).toHaveProp('value', '新窗口');
    expect(create).toHaveBeenCalledTimes(1);
    await act(async () => next.reject(new Error('current-window')));
    expect(screen.getByText('创建结果未知，请核对记录后重试')).toBeOnTheScreen();
  });
  test('busy 禁用创建，外部错误如实显示', () => {
    render(boundary(<CreateBotScreen {...base} busy canCreate error="创建失败" onCreate={() => {}} />));
    expect(screen.getByRole('button', { name: '创建' })).toBeDisabled();
    expect(screen.getByText('创建失败')).toBeOnTheScreen();
    expect(screen.getByLabelText('Bot 名字')).toHaveProp('editable', false);
    const style = StyleSheet.flatten(screen.getByTestId('create-safe-area').props.style);
    expect(style.paddingBottom).toBe(34);
  });
});
