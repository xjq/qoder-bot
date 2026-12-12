import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkdown } from '../markdown.mjs';

const blocksOf = (text, options) => {
  const result = parseMarkdown(text, options);
  assert.equal(result.ok, true);
  return result.blocks;
};
const inlineText = nodes => nodes.map(node => node.type === 'text' || node.type === 'code' ? node.text : inlineText(node.children)).join('');
const paragraphOf = (text, options) => {
  const blocks = blocksOf(text, options);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'paragraph');
  return blocks[0].children;
};

test('段落与 ATX 标题按白名单块级节点解析', () => {
  const blocks = blocksOf('第一段\n第二行\n\n# 标题一\n## 标题二 ##\n###### 标题六');
  assert.equal(blocks.length, 4);
  assert.equal(blocks[0].type, 'paragraph');
  assert.equal(inlineText(blocks[0].children), '第一段\n第二行');
  assert.deepEqual(blocks.slice(1).map(block => [block.type, block.level, inlineText(block.children)]), [
    ['heading', 1, '标题一'], ['heading', 2, '标题二'], ['heading', 6, '标题六'],
  ]);
});

test('行内加粗、斜体、删除线与行内代码解析为受控节点', () => {
  const children = paragraphOf('**加粗** *斜体* ~~删除~~ `代码`');
  assert.deepEqual(children.map(node => node.type), ['strong', 'text', 'em', 'text', 'del', 'text', 'code']);
  assert.equal(inlineText(children[0].children), '加粗');
  assert.equal(inlineText(children[2].children), '斜体');
  assert.equal(inlineText(children[4].children), '删除');
  assert.equal(children[6].text, '代码');
});

test('无序与有序列表含嵌套层级和起始序号', () => {
  const blocks = blocksOf('- a\n- b\n  - b1\n  - b2\n\n3. 三\n4. 四');
  assert.equal(blocks.length, 2);
  const [unordered, ordered] = blocks;
  assert.equal(unordered.type, 'list');
  assert.equal(unordered.ordered, false);
  assert.equal(unordered.items.length, 2);
  assert.equal(inlineText(unordered.items[0].children[0].children), 'a');
  const nested = unordered.items[1].children;
  assert.equal(nested.length, 2);
  assert.equal(nested[1].type, 'list');
  assert.deepEqual(nested[1].items.map(item => inlineText(item.children[0].children)), ['b1', 'b2']);
  assert.equal(ordered.ordered, true);
  assert.equal(ordered.start, 3);
  assert.deepEqual(ordered.items.map(item => inlineText(item.children[0].children)), ['三', '四']);
});

test('引用块、水平分割线与围栏代码块按白名单解析', () => {
  const blocks = blocksOf('> 引用第一行\n> 第二行\n\n---\n\n```js\nconst a = 1;\nconst b = 2;\n```');
  assert.deepEqual(blocks.map(block => block.type), ['blockquote', 'hr', 'code']);
  assert.equal(blocks[0].children[0].type, 'paragraph');
  assert.equal(inlineText(blocks[0].children[0].children), '引用第一行\n第二行');
  assert.equal(blocks[2].lang, 'js');
  assert.equal(blocks[2].text, 'const a = 1;\nconst b = 2;');
});

test('原始 HTML、危险协议链接与外图一律保持字面文本', () => {
  const text = '<img src=x onerror=evil()> <script>alert(1)</script> [执行](javascript:evil()) ![图](https://example.com/a.png) <https://example.com>';
  const children = paragraphOf(text);
  assert.ok(children.every(node => node.type === 'text'));
  assert.equal(inlineText(children), text);
});

test('GFM 表格与任务列表不在白名单内，按字面文本展示', () => {
  const table = blocksOf('| a | b |\n| --- | --- |\n| 1 | 2 |');
  assert.ok(table.every(block => block.type === 'paragraph'));
  assert.equal(table.map(block => inlineText(block.children)).join('\n'), '| a | b |\n| --- | --- |\n| 1 | 2 |');
  const task = blocksOf('- [ ] 待办\n- [x] 已完成');
  assert.equal(task[0].type, 'list');
  assert.deepEqual(task[0].items.map(item => inlineText(item.children[0].children)), ['[ ] 待办', '[x] 已完成']);
});

test('Mermaid/SVG 围栏只作为代码文本，不产生可执行节点', () => {
  const blocks = blocksOf('```mermaid\ngraph TD; A-->B;\n```\n\n```svg\n<svg onload="evil()"/>\n```');
  assert.deepEqual(blocks.map(block => block.type), ['code', 'code']);
  assert.equal(blocks[0].lang, 'mermaid');
  assert.equal(blocks[0].text, 'graph TD; A-->B;');
  assert.equal(blocks[1].text, '<svg onload="evil()"/>');
});

test('超过码点预算整条降级 ok:false，预算可配置', () => {
  assert.equal(parseMarkdown('文'.repeat(100001)).ok, false);
  assert.equal(parseMarkdown('文'.repeat(100000)).ok, true);
  assert.equal(parseMarkdown('文'.repeat(11), { maxChars: 10 }).ok, false);
  assert.equal(parseMarkdown('文'.repeat(10), { maxChars: 10 }).ok, true);
  assert.equal(parseMarkdown('👨‍👩‍👧'.repeat(20000)).ok, true);
});

test('嵌套超过深度预算整条降级 ok:false，深度可配置', () => {
  assert.equal(parseMarkdown('> '.repeat(12) + 'x').ok, false);
  assert.equal(parseMarkdown('> '.repeat(8) + 'x').ok, true);
  assert.equal(parseMarkdown('> > > x', { maxDepth: 2 }).ok, false);
  const deepList = Array.from({ length: 12 }, (_, level) => `${'  '.repeat(level)}- x`).join('\n');
  assert.equal(parseMarkdown(deepList).ok, false);
});

test('非字符串输入与异常输入安全返回 ok:false', () => {
  assert.equal(parseMarkdown(null).ok, false);
  assert.equal(parseMarkdown(undefined).ok, false);
  assert.equal(parseMarkdown(42).ok, false);
  assert.equal(parseMarkdown({}).ok, false);
});

test('流式未闭合围栏按代码块解析到文本末尾', () => {
  const blocks = blocksOf('```js\nconst a = 1;');
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'code');
  assert.equal(blocks[0].lang, 'js');
  assert.equal(blocks[0].text, 'const a = 1;');
});

test('流式未闭合强调按字面文本，不抛错', () => {
  assert.equal(inlineText(paragraphOf('**半句')), '**半句');
  assert.equal(inlineText(paragraphOf('*半句')), '*半句');
  assert.equal(inlineText(paragraphOf('~~半句')), '~~半句');
  assert.equal(inlineText(paragraphOf('`半句')), '`半句');
});

test('转义、双反引号代码与 snake_case 保持预期语义', () => {
  assert.equal(inlineText(paragraphOf('\\*不是斜体\\*')), '*不是斜体*');
  const children = paragraphOf('``a ` b``');
  assert.equal(children[0].type, 'code');
  assert.equal(children[0].text, 'a ` b');
  const snake = paragraphOf('snake_case_word 与 file_name_test');
  assert.ok(snake.every(node => node.type === 'text'));
  assert.equal(inlineText(snake), 'snake_case_word 与 file_name_test');
});

test('空文本、CRLF 与纯空白输入得到稳定的空或等价结果', () => {
  assert.deepEqual(blocksOf(''), []);
  assert.deepEqual(blocksOf(' \n\t\n'), []);
  const blocks = blocksOf('a\r\n\r\nb');
  assert.deepEqual(blocks.map(block => inlineText(block.children)), ['a', 'b']);
});

test('星号词内强调与三星号嵌套按受控节点解析', () => {
  const intraword = paragraphOf('2*3*4');
  assert.deepEqual(intraword.map(node => node.type), ['text', 'em', 'text']);
  const triple = paragraphOf('***粗斜***');
  assert.equal(triple[0].type, 'strong');
  assert.equal(triple[0].children[0].type, 'em');
  assert.equal(inlineText(triple), '粗斜');
});