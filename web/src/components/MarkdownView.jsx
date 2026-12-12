import { memo, useMemo } from 'react';
import { parseMarkdown } from '../markdown.js';

const HEADING_TAGS = { 1: 'h1', 2: 'h2', 3: 'h3', 4: 'h4', 5: 'h5', 6: 'h6' };

// 只产出白名单标签；文本一律作为 React children 自动转义，绝不构造 HTML 字符串或 URL 属性。
function inlineNodes(nodes, key) {
  return nodes.map((node, index) => {
    const childKey = `${key}-${index}`;
    switch (node.type) {
      case 'strong': return <strong key={childKey}>{inlineNodes(node.children, childKey)}</strong>;
      case 'em': return <em key={childKey}>{inlineNodes(node.children, childKey)}</em>;
      case 'del': return <del key={childKey}>{inlineNodes(node.children, childKey)}</del>;
      case 'code': return <code key={childKey}>{node.text}</code>;
      case 'br': return <br key={childKey} />;
      case 'text': return node.text;
      default: return null;
    }
  });
}

function blockNodes(blocks, key) {
  return blocks.map((block, index) => {
    const childKey = `${key}-${index}`;
    switch (block.type) {
      case 'heading': {
        const Tag = HEADING_TAGS[block.level] ?? 'p';
        return <Tag key={childKey}>{inlineNodes(block.children, childKey)}</Tag>;
      }
      case 'list': {
        const items = block.items.map((item, itemIndex) => {
          const itemKey = `${childKey}-${itemIndex}`;
          return <li key={itemKey}>{blockNodes(item.children, itemKey)}</li>;
        });
        return block.ordered
          ? <ol key={childKey} start={block.start === 1 ? undefined : block.start}>{items}</ol>
          : <ul key={childKey}>{items}</ul>;
      }
      case 'blockquote': return <blockquote key={childKey}>{blockNodes(block.children, childKey)}</blockquote>;
      case 'hr': return <hr key={childKey} />;
      case 'code': return <div key={childKey} className="md-code">{block.lang ? <span className="md-code-lang">{block.lang}</span> : null}<pre><code>{block.text}</code></pre></div>;
      case 'paragraph': return <p key={childKey}>{inlineNodes(block.children, childKey)}</p>;
      default: return null;
    }
  });
}

export const MarkdownView = memo(function MarkdownView({ text }) {
  const ast = useMemo(() => parseMarkdown(text), [text]);
  if (!ast) return <div className="md_markdown qb-plaintext">{text}</div>;
  return <div className="md_markdown">{blockNodes(ast.blocks, 'md')}</div>;
});