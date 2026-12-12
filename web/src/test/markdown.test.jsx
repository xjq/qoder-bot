import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseMarkdown } from '../markdown.js';
import { MarkdownView } from '../components/MarkdownView.jsx';
import { MessageList } from '../components/MessageList.jsx';
import markdownSource from '../markdown.js?raw';
import markdownViewSource from '../components/MarkdownView.jsx?raw';
import messageListSource from '../components/MessageList.jsx?raw';
import stylesSource from '../styles.css?raw';
import frameSource from '../dsbot-ui/frame.css?raw';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const assistant = text => render(<MessageList messages={[{ id: 'a', sessionId: 's', role: 'assistant', text, createdAt: null }]} />).container;
const bubble = container => container.querySelector('.bt-bubble > .md_markdown');

const SAMPLE = [
  '# 标题一',
  '',
  '普通段落含 **加粗**、*斜体*、~~删除线~~ 与 `行内代码`。',
  '',
  '- 项目一',
  '- 项目二',
  '  - 嵌套项',
  '',
  '1. 第一',
  '2. 第二',
  '',
  '> 引用内容',
  '',
  '---',
  '',
  '```js',
  'const answer = 42;',
  '```',
].join('\n');

describe('U121 解析器白名单与字面降级', () => {
  it('ATX 标题 H1–H6 逐级解析，7 个井号与无空格井号保持字面', () => {
    for (let level = 1; level <= 6; level += 1) {
      const ast = parseMarkdown(`${'#'.repeat(level)} 标题`);
      expect(ast.blocks[0]).toEqual({ type: 'heading', level, children: [{ type: 'text', text: '标题' }] });
    }
    expect(parseMarkdown('####### 七级').blocks[0].type).toBe('paragraph');
    expect(parseMarkdown('#标签').blocks[0].type).toBe('paragraph');
    expect(parseMarkdown('## 收尾 ##').blocks[0].children).toEqual([{ type: 'text', text: '收尾' }]);
  });

  it('空行分段，段内单换行按硬换行保留作者意图', () => {
    const ast = parseMarkdown('第一行\n第二行\n\n第二段');
    expect(ast.blocks).toHaveLength(2);
    expect(ast.blocks[0].children).toEqual([
      { type: 'text', text: '第一行' }, { type: 'br' }, { type: 'text', text: '第二行' },
    ]);
    expect(ast.blocks[1].children).toEqual([{ type: 'text', text: '第二段' }]);
  });

  it('无序与有序列表解析，有序起始序号保留，嵌套列表归属父项', () => {
    const unordered = parseMarkdown('- 甲\n- 乙');
    expect(unordered.blocks[0]).toMatchObject({ type: 'list', ordered: false, start: 1 });
    expect(unordered.blocks[0].items).toHaveLength(2);
    const ordered = parseMarkdown('3. 丙\n4. 丁');
    expect(ordered.blocks[0]).toMatchObject({ type: 'list', ordered: true, start: 3 });
    const nested = parseMarkdown('- 父\n  - 子');
    expect(nested.blocks[0].items[0].children.map(child => child.type)).toEqual(['paragraph', 'list']);
    expect(nested.blocks[0].items[0].children[1].items[0].children[0].children).toEqual([{ type: 'text', text: '子' }]);
  });

  it('引用块、水平分割线与围栏代码块按白名单解析，info string 仅作标签', () => {
    expect(parseMarkdown('> 引用').blocks[0]).toMatchObject({ type: 'blockquote' });
    for (const rule of ['---', '***', '___', '- - -']) expect(parseMarkdown(rule).blocks[0]).toEqual({ type: 'hr' });
    expect(parseMarkdown('```js\nconst a = 1;\n```').blocks[0]).toEqual({ type: 'code', lang: 'js', text: 'const a = 1;' });
    expect(parseMarkdown('~~~\n裸文本\n~~~').blocks[0]).toEqual({ type: 'code', lang: '', text: '裸文本' });
  });

  it('CRLF 与单独 CR 归一化后按同一语法解析，分割线与围栏不因回车失效', () => {
    const ast = parseMarkdown('# 标题\r\n\r\n---\r\n\r\n```js\r\nconst a = 1;\r\n```\r\n');
    expect(ast.blocks.map(block => block.type)).toEqual(['heading', 'hr', 'code']);
    expect(ast.blocks[0].children).toEqual([{ type: 'text', text: '标题' }]);
    expect(ast.blocks[2]).toEqual({ type: 'code', lang: 'js', text: 'const a = 1;' });
    expect(parseMarkdown('第一段\r第二段').blocks[0].children).toEqual([
      { type: 'text', text: '第一段' }, { type: 'br' }, { type: 'text', text: '第二段' },
    ]);
  });

  it('行内加粗、斜体、删除线与行内代码解析，行内代码内容不再二次解析', () => {
    const ast = parseMarkdown('**粗** *斜* _斜_ ~~删~~ `**不解析**`');
    expect(ast.blocks[0].children.map(node => node.type)).toEqual(['strong', 'text', 'em', 'text', 'em', 'text', 'del', 'text', 'code']);
    expect(ast.blocks[0].children.at(-1)).toEqual({ type: 'code', text: '**不解析**' });
    expect(ast.blocks[0].children[0].children).toEqual([{ type: 'text', text: '粗' }]);
  });

  it('链接只降级为字面 text (url)，图片保留字面原文，原始 HTML 整体字面', () => {
    expect(parseMarkdown('[文字](https://example.test/a)').blocks[0].children)
      .toEqual([{ type: 'text', text: '文字 (https://example.test/a)' }]);
    expect(parseMarkdown('![alt](https://bad.test/x.png)').blocks[0].children)
      .toEqual([{ type: 'text', text: '![alt](https://bad.test/x.png)' }]);
    expect(parseMarkdown('<script>alert(1)</script>').blocks[0].children)
      .toEqual([{ type: 'text', text: '<script>alert(1)</script>' }]);
    expect(parseMarkdown('<img src=x onerror=alert(1)>').blocks[0].children)
      .toEqual([{ type: 'text', text: '<img src=x onerror=alert(1)>' }]);
  });

  it('表格、任务列表、Mermaid 与 LaTeX 等未支持语法按字面文本保留', () => {
    const table = parseMarkdown('| 列一 | 列二 |\n| --- | --- |\n| 值 | 值 |');
    expect(table.blocks.every(block => block.type === 'paragraph' || block.type === 'hr')).toBe(true);
    expect(table.blocks.map(block => block.children?.map(node => node.text).join('')).join('\n')).toContain('| 列一 | 列二 |');
    expect(parseMarkdown('- [ ] 待办').blocks[0].type).toBe('list');
    expect(parseMarkdown('- [ ] 待办').blocks[0].items[0].children[0].children).toEqual([{ type: 'text', text: '[ ] 待办' }]);
    expect(parseMarkdown('```mermaid\ngraph TD; A-->B;\n```').blocks[0]).toEqual({ type: 'code', lang: 'mermaid', text: 'graph TD; A-->B;' });
    expect(parseMarkdown('$$x^2$$').blocks[0].children).toEqual([{ type: 'text', text: '$$x^2$$' }]);
  });

  it('下划线不拆开 snake_case，星号不吞掉算式两侧空格', () => {
    expect(parseMarkdown('snake_case_name').blocks[0].children).toEqual([{ type: 'text', text: 'snake_case_name' }]);
    expect(parseMarkdown('2 * 3 * 4').blocks[0].children).toEqual([{ type: 'text', text: '2 * 3 * 4' }]);
    expect(parseMarkdown('版本 2026. 发布说明').blocks[0].type).toBe('paragraph');
  });

  it('未闭合围栏按延伸到末尾的开放代码块处理，未闭合强调按字面字符', () => {
    expect(parseMarkdown('```js\nconst a =').blocks[0]).toEqual({ type: 'code', lang: 'js', text: 'const a =' });
    expect(parseMarkdown('前缀 **未闭合').blocks[0].children).toEqual([{ type: 'text', text: '前缀 **未闭合' }]);
    expect(parseMarkdown('前缀 `未闭合').blocks[0].children).toEqual([{ type: 'text', text: '前缀 `未闭合' }]);
    expect(parseMarkdown('前缀 ~~未闭合').blocks[0].children).toEqual([{ type: 'text', text: '前缀 ~~未闭合' }]);
  });

  it('空文本、纯空白与非字符串输入安全返回，不抛异常', () => {
    expect(parseMarkdown('')).toEqual({ blocks: [] });
    expect(parseMarkdown('  \n \t ')).toEqual({ blocks: [] });
    expect(parseMarkdown(null)).toBeNull();
    expect(parseMarkdown(undefined)).toBeNull();
    expect(parseMarkdown(42)).toBeNull();
  });

  it('超长度、超嵌套与超扫描预算一律返回 null 触发整条降级', () => {
    expect(parseMarkdown('x'.repeat(100001))).toBeNull();
    expect(parseMarkdown('x'.repeat(100000))).not.toBeNull();
    const nestedList = depth => Array.from({ length: depth }, (_, index) => `${'  '.repeat(index)}- 项`).join('\n');
    expect(parseMarkdown(nestedList(6))).not.toBeNull();
    expect(parseMarkdown(nestedList(7))).toBeNull();
    expect(parseMarkdown(`${'>'.repeat(4)} 引用`)).not.toBeNull();
    expect(parseMarkdown(`${'>'.repeat(5)} 引用`)).toBeNull();
    expect(parseMarkdown('['.repeat(50000))).toBeNull();
  });

  it('病态重复输入在预算内收敛：安全降级或线性完成，不灾难性回溯', () => {
    expect(parseMarkdown('* '.repeat(20000) + 'x')).toBeNull();
    expect(parseMarkdown('>'.repeat(50000))).toBeNull();
    expect(parseMarkdown('* '.repeat(20000)).blocks[0]).toEqual({ type: 'hr' });
    expect(parseMarkdown('_'.repeat(50000)).blocks[0]).toEqual({ type: 'hr' });
    expect(parseMarkdown('`'.repeat(50000)).blocks[0]).toMatchObject({ type: 'code', lang: '' });
    expect(parseMarkdown('# '.repeat(20000)).blocks[0].type).toBe('heading');
    expect(parseMarkdown('x'.repeat(100000)).blocks[0].type).toBe('paragraph');
  });
});

describe('U121 assistant 渲染与 user 纯文本边界', () => {
  it('assistant 基础语法逐项产出白名单 DOM，且容器去掉 qb-plaintext', () => {
    const container = assistant(SAMPLE);
    const root = bubble(container);
    expect(root).not.toBeNull();
    expect(root.classList.contains('qb-plaintext')).toBe(false);
    expect(root.querySelector('h1').textContent).toBe('标题一');
    expect(root.querySelector('p strong').textContent).toBe('加粗');
    expect(root.querySelector('p em').textContent).toBe('斜体');
    expect(root.querySelector('p del').textContent).toBe('删除线');
    expect(root.querySelector('p code').textContent).toBe('行内代码');
    expect(root.querySelectorAll(':scope > ul > li')).toHaveLength(2);
    expect(root.querySelector(':scope > ul > li:nth-child(2) > ul > li').textContent).toBe('嵌套项');
    expect(root.querySelectorAll(':scope > ol > li')).toHaveLength(2);
    expect(root.querySelector('blockquote').textContent).toBe('引用内容');
    expect(root.querySelector('hr')).not.toBeNull();
    expect(root.querySelector('.md-code-lang').textContent).toBe('js');
    expect(root.querySelector('.md-code pre code').textContent).toBe('const answer = 42;');
  });

  it('user 消息含同类 Markdown 语法仍逐字面显示并保留 pre-wrap 纯文本路径', () => {
    const { container } = render(<MessageList messages={[{ id: 'u', sessionId: 's', role: 'user', text: SAMPLE, createdAt: null }]} />);
    const root = container.querySelector('.bt-ububble > .md_markdown');
    expect(root.classList.contains('qb-plaintext')).toBe(true);
    expect(root.textContent).toBe(SAMPLE);
    expect(root.querySelector('h1,strong,em,del,ul,ol,blockquote,hr,pre')).toBeNull();
  });

  it('长代码行完整保留在 pre 内，由局部横向滚动而非折行承担', () => {
    const long = 'const veryLongLine = "' + 'x'.repeat(4000) + '";';
    const root = bubble(assistant('```js\n' + long + '\n```'));
    expect(root.querySelector('.md-code pre code').textContent).toBe(long);
    expect(stylesSource).toContain('.md_markdown pre { white-space: pre; overflow-wrap: normal; }');
    expect(frameSource).toContain('.md-code pre{margin:0;padding:10px 12px;border-radius:10px;background:color-mix(in srgb,var(--bt-ink) 5%,transparent);overflow-x:auto');
  });

  it('渲染成功不引入任何白名单外标签，文本选择与复制所需的真实文本节点保留', () => {
    const root = bubble(assistant(SAMPLE));
    expect(root.querySelectorAll('a,img,script,iframe,svg,style,object,embed,link,table,button,input')).toHaveLength(0);
    expect(root.querySelector('p').childNodes.length).toBeGreaterThan(0);
    expect(root.textContent).toContain('普通段落含');
  });
});

describe('U121 安全边界', () => {
  const ATTACKS = [
    ['<script>alert(1)</script>', '<script>alert(1)</script>'],
    ['<img src=x onerror=alert(1)>', '<img src=x onerror=alert(1)>'],
    ['<svg onload=alert(1)>', '<svg onload=alert(1)>'],
    ['<iframe src="https://bad.test"></iframe>', '<iframe src="https://bad.test"></iframe>'],
    ['[点我](javascript:alert(1))', '点我 (javascript:alert(1))'],
    ['[点我](data:text/html;base64,PHNjcmlwdD4=)', '点我 (data:text/html;base64,PHNjcmlwdD4=)'],
    ['[点我](vbscript:msgbox(1))', '点我 (vbscript:msgbox(1))'],
    ['![追踪像素](https://bad.test/pixel.png)', '![追踪像素](https://bad.test/pixel.png)'],
    ['<style>body{display:none}</style>', '<style>body{display:none}</style>'],
  ];

  it('危险输入不产生危险 DOM、不构造 URL 属性、不发起任何网络请求', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    for (const [text, visible] of ATTACKS) {
      const { container, unmount } = render(<MessageList messages={[{ id: 'x', sessionId: 's', role: 'assistant', text, createdAt: null }]} />);
      expect(container.querySelectorAll('script,img,a,iframe,svg,style,object,embed,link')).toHaveLength(0);
      expect(container.querySelector('[href],[src],[onerror],[onload]')).toBeNull();
      expect(container.textContent).toContain(visible);
      unmount();
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('Mermaid 围栏只作为字面代码文本，不执行也不生成 SVG', () => {
    const { container } = render(<MarkdownView text={'```mermaid\ngraph TD; A-->B;\n```'} />);
    expect(container.querySelector('svg')).toBeNull();
    expect(container.querySelector('.md-code pre code').textContent).toBe('graph TD; A-->B;');
  });

  it('消息渲染路径源码不含 dangerouslySetInnerHTML 或 HTML 字符串注入', () => {
    for (const text of [markdownSource, markdownViewSource, messageListSource]) {
      expect(text).not.toContain('dangerouslySetInnerHTML');
      expect(text).not.toContain('innerHTML');
    }
  });

  it('既有恶意文本契约继续成立：字面显示且不生成 img 元素', () => {
    const text = '<img src=x onerror=alert(1)>';
    const { container } = render(<MessageList messages={[{ id: 'm', role: 'assistant', text, createdAt: null }]} />);
    expect(container.textContent).toContain(text);
    expect(document.querySelector('img')).toBeNull();
  });
});

describe('U121 流式增量与降级', () => {
  it('delta 累计重解析到 message.complete 最终覆盖，未闭合围栏中途不崩溃', () => {
    const steps = ['```', '```js\nconst a', '```js\nconst a = 1;', '```js\nconst a = 1;\n```', '最终 **答案**'];
    const { rerender, container } = render(<MessageList messages={[{ id: 'm', sessionId: 's', role: 'assistant', text: steps[0], streaming: true, createdAt: null }]} />);
    expect(bubble(container).querySelector('.md-code pre code').textContent).toBe('');
    for (const text of steps.slice(1, 4)) {
      rerender(<MessageList messages={[{ id: 'm', sessionId: 's', role: 'assistant', text, streaming: true, createdAt: null }]} />);
      expect(bubble(container).querySelector('.md-code pre code')).not.toBeNull();
    }
    expect(bubble(container).querySelector('.md-code pre code').textContent).toBe('const a = 1;');
    rerender(<MessageList messages={[{ id: 'm', sessionId: 's', role: 'assistant', text: steps[4], streaming: false, createdAt: null }]} />);
    expect(bubble(container).querySelector('.md-code')).toBeNull();
    expect(bubble(container).querySelector('p strong').textContent).toBe('答案');
  });

  it('半段强调符在增量阶段按字面显示，闭合后收敛为强调元素', () => {
    const { rerender, container } = render(<MessageList messages={[{ id: 'm', sessionId: 's', role: 'assistant', text: '答案 **4', streaming: true, createdAt: null }]} />);
    expect(bubble(container).querySelector('strong')).toBeNull();
    expect(bubble(container).textContent).toBe('答案 **4');
    rerender(<MessageList messages={[{ id: 'm', sessionId: 's', role: 'assistant', text: '答案 **42**', streaming: false, createdAt: null }]} />);
    expect(bubble(container).querySelector('strong').textContent).toBe('42');
  });

  it('超预算与超嵌套整条降级为纯文本，内容一字不丢', () => {
    const long = 'x'.repeat(100001);
    const deep = Array.from({ length: 8 }, (_, index) => `${'  '.repeat(index)}- 项`).join('\n');
    for (const text of [long, deep]) {
      const { container, unmount } = render(<MessageList messages={[{ id: 'm', sessionId: 's', role: 'assistant', text, createdAt: null }]} />);
      const root = bubble(container);
      expect(root.classList.contains('qb-plaintext')).toBe(true);
      expect(root.textContent).toBe(text);
      expect(root.querySelector('ul,li,strong')).toBeNull();
      unmount();
    }
  });

  it('空文本流式占位、打断标记与空打断气泡行为不回归', () => {
    const { rerender, container } = render(<MessageList messages={[{ id: 'm', sessionId: 's', role: 'assistant', text: '', streaming: true, createdAt: null }]} />);
    expect(bubble(container).textContent).toBe('正在生成…');
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    rerender(<MessageList messages={[{ id: 'm', sessionId: 's', role: 'assistant', text: '**片段**', streaming: false, interrupted: true, createdAt: null }]} />);
    expect(bubble(container).querySelector('strong').textContent).toBe('片段');
    expect(container.querySelector('.qb-interrupted').textContent).toBe('已打断（未确认完整消息）');
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
    rerender(<MessageList messages={[{ id: 'empty', sessionId: 's', role: 'assistant', text: '', streaming: false, interrupted: true, createdAt: null }]} />);
    expect(container.querySelector('[data-message-id="empty"]')).toBeNull();
    expect(container.textContent).not.toContain('正在生成…');
  });

  it('多条消息各自独立解析，文本变化后 DOM 随之更新且互不串扰', () => {
    const { rerender, container } = render(<MessageList messages={[
      { id: 'm1', sessionId: 's', role: 'assistant', text: '# 甲', createdAt: null },
      { id: 'm2', sessionId: 's', role: 'assistant', text: '- 乙', createdAt: null },
    ]} />);
    expect(container.querySelector('[data-message-id="m1"] h1').textContent).toBe('甲');
    expect(container.querySelector('[data-message-id="m2"] ul > li').textContent).toBe('乙');
    rerender(<MessageList messages={[
      { id: 'm1', sessionId: 's', role: 'assistant', text: '改为 **粗体**', createdAt: null },
      { id: 'm2', sessionId: 's', role: 'assistant', text: '- 乙', createdAt: null },
    ]} />);
    expect(container.querySelector('[data-message-id="m1"] h1')).toBeNull();
    expect(container.querySelector('[data-message-id="m1"] strong').textContent).toBe('粗体');
    expect(container.querySelector('[data-message-id="m2"] ul > li').textContent).toBe('乙');
  });
});