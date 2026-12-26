import React from 'react';
import { Image, PixelRatio, ScrollView } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { MessageList } from '../components/MessageList';
import { Markdown } from '../components/Markdown';
import { ThemeContext, palette, themeOf, type } from '../ui/tokens';
import type { Message } from '../types';

const message = (role: Message['role'], text: string, extra: Partial<Message> = {}): Message =>
  ({ id: 'm1', sessionId: 's1', role, text, createdAt: null, ...extra });
const list = (messages: Message[]) => <MessageList messages={messages} nextPage={null} onLoadOlder={() => {}} />;
const golden = '# 标题一\n\n正文 **加粗** *斜体* ~~删除~~ `行内码`\n\n- 项目一\n- 项目二\n\n1. 第一\n2. 第二\n\n> 引用内容\n\n---\n\n```js\nconst a = 1;\n```';

describe('assistant 安全基础 Markdown 原生渲染', () => {
  test('黄金路径：标题/强调/列表/引用/分割线/代码块按受控组件树呈现', () => {
    const view = render(list([message('assistant', golden)]));
    expect(screen.getByText('标题一')).toHaveStyle({ fontSize: type.bubble.fontSize * 1.5, fontWeight: '600' });
    expect(screen.getByText('加粗')).toHaveStyle({ fontWeight: '600' });
    expect(screen.getByText('斜体')).toHaveStyle({ fontStyle: 'italic' });
    expect(screen.getByText('删除')).toHaveStyle({ textDecorationLine: 'line-through' });
    expect(screen.getByText('行内码')).toHaveStyle({ fontFamily: expect.stringMatching(/^(monospace|Menlo)$/) });
    expect(screen.getAllByText('•')).toHaveLength(2);
    expect(screen.getByText('1.')).toBeOnTheScreen();
    expect(screen.getByText('引用内容')).toBeOnTheScreen();
    expect(screen.getByTestId('md-hr')).toBeOnTheScreen();
    expect(screen.getByTestId('md-code-scroll')).toBeOnTheScreen();
    expect(screen.getByText('const a = 1;')).toHaveStyle({ fontFamily: expect.stringMatching(/^(monospace|Menlo)$/) });
    expect(view.UNSAFE_getAllByType(ScrollView).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByTestId('bubble-m1')).toHaveStyle({ alignSelf: 'flex-start', maxWidth: '100%', backgroundColor: 'transparent', borderRadius: 0 });
  });

  test('纯段落 assistant 消息保持与旧纯文本一致的可选中文本', () => {
    render(list([message('assistant', '完整正文')]));
    expect(screen.getByText('完整正文')).toHaveProp('selectable', true);
    expect(screen.getByText('完整正文')).toHaveStyle({ fontSize: type.bubble.fontSize, lineHeight: type.bubble.lineHeight });
  });

  test('user 消息含同类语法仍按整段纯文本渲染，不产生 Markdown 组件', () => {
    render(list([message('user', golden)]));
    expect(screen.getByText(golden)).toHaveProp('selectable', true);
    expect(screen.queryByTestId('markdown-body')).toBeNull();
    expect(screen.queryByTestId('md-code-scroll')).toBeNull();
  });

  test('HTML/危险协议/外图/链接按字面文本呈现，无图片加载与 WebView', () => {
    const text = '<img src=x onerror=evil()> [执行](javascript:evil()) ![图](https://example.com/a.png)';
    const view = render(list([message('assistant', text)]));
    expect(screen.getByText(text)).toBeOnTheScreen();
    expect(view.UNSAFE_queryAllByType(Image)).toHaveLength(0);
    expect(screen.queryByTestId('markdown-body')).toBeOnTheScreen();
  });

  test('超预算与深嵌套整条降级为与现状一致的纯文本', () => {
    const deep = '> '.repeat(12) + 'x';
    const view = render(list([message('assistant', deep)]));
    expect(screen.getByText(deep)).toHaveProp('selectable', true);
    expect(screen.queryByTestId('markdown-body')).toBeNull();
    view.rerender(list([message('assistant', '文'.repeat(100001))]));
    expect(screen.getByText('文'.repeat(100001))).toHaveProp('selectable', true);
    expect(screen.queryByTestId('markdown-body')).toBeNull();
  });

  test('流式未闭合围栏不崩溃，最终消息覆盖后重解析', () => {
    const streaming = message('assistant', '```js\nconst a', { streaming: true });
    const view = render(list([streaming]));
    expect(screen.getByText('生成中')).toBeOnTheScreen();
    expect(screen.getByText('const a')).toBeOnTheScreen();
    view.rerender(list([message('assistant', '```js\nconst a = 1;\n```')]));
    expect(screen.queryByText('生成中')).toBeNull();
    expect(screen.getByText('const a = 1;')).toBeOnTheScreen();
    expect(screen.getByTestId('md-code-scroll')).toBeOnTheScreen();
  });

  test('深色主题代码块/行内代码使用 v0.2.0 语义色，不新增颜色来源', () => {
    const dark = palette(true);
    render(<ThemeContext.Provider value={themeOf(true)}>
      <Markdown text={'正文 `行内码`\n\n```js\nconst a = 1;\n```'} />
    </ThemeContext.Provider>);
    expect(screen.getByText('正文', { exact: false })).toHaveStyle({ color: dark.ink });
    expect(screen.getByText('const a = 1;')).toHaveStyle({ color: dark.codeInk });
    expect(screen.getByTestId('md-code-card')).toHaveStyle({ backgroundColor: dark.codeBg });
    expect(screen.getByText('行内码')).toHaveStyle({ backgroundColor: dark.codeBg, color: dark.codeInk });
    expect(dark.codeBg).toBe('#22221F');
  });
});

describe('围栏代码块高度确定性（Issue #46 D1 回归）', () => {
  afterEach(() => { jest.restoreAllMocks(); });

  test('单行代码：横向 ScrollView 显式高度 = 行数 × 20dp，且不参与 flex 拉伸', () => {
    jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(1);
    render(<Markdown text={'```js\nconst a = 1;\n```'} />);
    expect(screen.getByTestId('md-code-scroll')).toHaveStyle({ height: 20, flexGrow: 0, flexShrink: 0 });
  });

  test('多行代码：高度随行数线性增长，长行不改变高度', () => {
    jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(1);
    const longLine = 'x'.repeat(300);
    render(<Markdown text={`\`\`\`js\nconst a = 1;\n${longLine}\nconst b = 2;\n\`\`\``} />);
    expect(screen.getByTestId('md-code-scroll')).toHaveStyle({ height: 60 });
  });

  test('系统字体缩放 1.3：估计高度随 fontScale 缩放', () => {
    jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(1.3);
    render(<Markdown text={'```js\nconst a = 1;\nconst b = 2;\n```'} />);
    expect(screen.getByTestId('md-code-scroll')).toHaveStyle({ height: 52 });
  });

  test('无语言标签代码块同样获得确定高度，不注册原生内容尺寸反馈', () => {
    jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(1);
    render(<Markdown text={'```\nconst a = 1;\n```'} />);
    const scroll = screen.getByTestId('md-code-scroll');
    expect(scroll).toHaveStyle({ height: 20 });
    expect(scroll.props.onContentSizeChange).toBeUndefined();
  });

  test('流式增量到最终覆盖：高度随内容行数更新', () => {
    jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(1);
    const view = render(<Markdown text={'```js\nconst a'} />);
    expect(screen.getByTestId('md-code-scroll')).toHaveStyle({ height: 20 });
    view.rerender(<Markdown text={'```js\nconst a = 1;\nconst b = 2;\n```'} />);
    expect(screen.getByTestId('md-code-scroll')).toHaveStyle({ height: 40 });
  });
});