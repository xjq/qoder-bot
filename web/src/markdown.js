// U121：受控基础 Markdown 解析。输出纯 JS AST，全程不产生 HTML 字符串。
// 白名单外语法一律按字面文本保留；超预算或异常返回 null，由渲染层降级为纯文本。

const MAX_INPUT_LENGTH = 100000;
const MAX_LIST_DEPTH = 6;
const MAX_QUOTE_DEPTH = 4;
const MAX_INLINE_DEPTH = 12;
const MAX_SCAN_STEPS = 2000000;
const MAX_LINK_LABEL = 4000;

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const THEMATIC_BREAK = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const ATX_HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/;
const BLOCKQUOTE = /^ {0,3}>[ \t]?(.*)$/;
const LIST_ITEM = /^( *)([-*+]|\d{1,9}[.)])(?:([ \t]+)(.*))?$/;
const WORD_CHAR = /[0-9A-Za-z_]/;

function tick(state, steps = 1) {
  state.scan += steps;
  if (state.scan > MAX_SCAN_STEPS) throw new Error('markdown-scan-budget');
}

export function parseMarkdown(text) {
  if (typeof text !== 'string' || text.length > MAX_INPUT_LENGTH) return null;
  if (!text.trim()) return { blocks: [] };
  try {
    // 云原文可能带 CRLF/CR；只在解析路径归一化，降级路径仍逐字保留原文。
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    return { blocks: parseBlocks(lines, { list: 0, quote: 0 }, { scan: 0 }) };
  } catch {
    return null;
  }
}

function interruptsParagraph(line) {
  if (FENCE_OPEN.test(line) || THEMATIC_BREAK.test(line) || ATX_HEADING.test(line) || BLOCKQUOTE.test(line)) return true;
  const item = LIST_ITEM.exec(line);
  if (!item) return false;
  return !/^\d/.test(item[2]) || Number.parseInt(item[2], 10) === 1;
}

function parseBlocks(lines, context, state) {
  const blocks = [];
  let index = 0;
  while (index < lines.length) {
    tick(state);
    const line = lines[index];
    if (!line.trim()) { index += 1; continue; }
    if (FENCE_OPEN.test(line)) {
      const fence = readFence(lines, index, state);
      blocks.push(fence.block);
      index = fence.next;
      continue;
    }
    if (THEMATIC_BREAK.test(line)) { blocks.push({ type: 'hr' }); index += 1; continue; }
    const heading = ATX_HEADING.exec(line);
    if (heading) {
      const text = (heading[2] ?? '').replace(/[ \t]+#+[ \t]*$/, '');
      blocks.push({ type: 'heading', level: heading[1].length, children: parseInline(text, state, 0) });
      index += 1;
      continue;
    }
    if (BLOCKQUOTE.test(line)) {
      const quote = readQuote(lines, index, context, state);
      blocks.push(quote.block);
      index = quote.next;
      continue;
    }
    if (LIST_ITEM.test(line)) {
      const list = readList(lines, index, context, state);
      blocks.push(list.block);
      index = list.next;
      continue;
    }
    const paragraph = readParagraph(lines, index, state);
    blocks.push(paragraph.block);
    index = paragraph.next;
  }
  return blocks;
}

function readParagraph(lines, start, state) {
  const collected = [];
  let index = start;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) break;
    if (collected.length && interruptsParagraph(line)) break;
    tick(state);
    collected.push(line.replace(/^ +/, ''));
    index += 1;
  }
  return { block: { type: 'paragraph', children: parseInline(collected.join('\n'), state, 0) }, next: index };
}

function readFence(lines, start, state) {
  const open = FENCE_OPEN.exec(lines[start]);
  const marker = open[1];
  const info = open[2].trim();
  const indent = lines[start].length - lines[start].trimStart().length;
  const body = [];
  let index = start + 1;
  while (index < lines.length) {
    tick(state);
    const line = lines[index];
    const close = FENCE_CLOSE.exec(line);
    if (close && close[1][0] === marker[0] && close[1].length >= marker.length) { index += 1; break; }
    const lead = line.length - line.trimStart().length;
    body.push(line.slice(Math.min(indent, lead)));
    index += 1;
  }
  // 未闭合围栏按延伸到消息末尾的开放代码块处理，兼容 SSE delta 阶段。
  return { block: { type: 'code', lang: info, text: body.join('\n') }, next: index };
}

function readQuote(lines, start, context, state) {
  if (context.quote >= MAX_QUOTE_DEPTH) throw new Error('markdown-quote-depth');
  const inner = [];
  let index = start;
  while (index < lines.length) {
    const match = BLOCKQUOTE.exec(lines[index]);
    if (!match) break;
    tick(state);
    inner.push(match[1]);
    index += 1;
  }
  return {
    block: { type: 'blockquote', children: parseBlocks(inner, { list: context.list, quote: context.quote + 1 }, state) },
    next: index,
  };
}

function readList(lines, start, context, state) {
  if (context.list >= MAX_LIST_DEPTH) throw new Error('markdown-list-depth');
  const first = LIST_ITEM.exec(lines[start]);
  const ordered = /^\d/.test(first[2]);
  const baseIndent = first[1].length;
  const items = [];
  let index = start;
  while (index < lines.length) {
    const item = LIST_ITEM.exec(lines[index]);
    if (!item || item[1].length !== baseIndent || /^\d/.test(item[2]) !== ordered) break;
    tick(state);
    const contentIndent = baseIndent + item[2].length + (item[3] ? item[3].length : 1);
    const itemLines = [item[4] ?? ''];
    index += 1;
    let blanks = 0;
    while (index < lines.length) {
      const line = lines[index];
      if (!line.trim()) { blanks += 1; index += 1; continue; }
      const next = LIST_ITEM.exec(line);
      if (next && next[1].length === baseIndent) break;
      const indent = line.length - line.trimStart().length;
      if (indent < contentIndent) break;
      for (let count = 0; count < blanks; count += 1) itemLines.push('');
      blanks = 0;
      itemLines.push(line.slice(contentIndent));
      index += 1;
    }
    items.push({ type: 'item', children: parseBlocks(itemLines, { list: context.list + 1, quote: context.quote }, state) });
  }
  return {
    block: { type: 'list', ordered, start: ordered ? Number.parseInt(first[2], 10) : 1, items },
    next: index,
  };
}

function runLength(text, index, char) {
  let end = index;
  while (end < text.length && text[end] === char) end += 1;
  return end - index;
}

function findRun(text, from, char, length, state) {
  let index = from;
  while (index < text.length) {
    tick(state);
    if (text[index] === char) {
      const run = runLength(text, index, char);
      if (run === length) return index;
      index += run;
      continue;
    }
    index += 1;
  }
  return -1;
}

function findDelimiter(text, from, marker, state) {
  for (let index = from; index <= text.length - marker.length; index += 1) {
    tick(state);
    if (text.startsWith(marker, index)) return index;
  }
  return -1;
}

// 只识别 `[label](url)` 形式；label 与 url 都按字面文本处理，绝不产出 URL 属性。
function matchLink(text, start, state) {
  let index = start;
  let depth = 0;
  while (index < text.length && index - start <= MAX_LINK_LABEL) {
    tick(state);
    const char = text[index];
    if (char === '\\') { index += 2; continue; }
    if (char === '[') depth += 1;
    else if (char === ']') { depth -= 1; if (depth === 0) break; }
    index += 1;
  }
  if (index >= text.length || text[index] !== ']' || text[index + 1] !== '(') return null;
  const label = text.slice(start + 1, index);
  let end = index + 2;
  let parens = 1;
  while (end < text.length) {
    tick(state);
    const char = text[end];
    if (char === '\\') { end += 2; continue; }
    if (char === '(') parens += 1;
    else if (char === ')') { parens -= 1; if (parens === 0) break; }
    else if (char === '\n' || char === ' ' || char === '\t') return null;
    end += 1;
  }
  if (end >= text.length || text[end] !== ')') return null;
  return { label, url: text.slice(index + 2, end), end: end + 1 };
}

function parseInline(text, state, depth) {
  if (depth > MAX_INLINE_DEPTH) throw new Error('markdown-inline-depth');
  const nodes = [];
  let buffer = '';
  const flush = () => { if (buffer) { nodes.push({ type: 'text', text: buffer }); buffer = ''; } };
  let index = 0;
  while (index < text.length) {
    tick(state);
    const char = text[index];
    if (char === '\n') { flush(); nodes.push({ type: 'br' }); index += 1; continue; }
    if (char === '`') {
      const run = runLength(text, index, '`');
      const close = findRun(text, index + run, '`', run, state);
      if (close >= 0) {
        flush();
        let code = text.slice(index + run, close).replace(/\n/g, ' ');
        if (code.length > 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim()) code = code.slice(1, -1);
        nodes.push({ type: 'code', text: code });
        index = close + run;
        continue;
      }
      buffer += text.slice(index, index + run);
      index += run;
      continue;
    }
    if (char === '!' && text[index + 1] === '[') {
      const image = matchLink(text, index + 1, state);
      if (image) {
        flush();
        // 图片按字面原文显示：不占位、不构造 src、不发起任何请求。
        nodes.push({ type: 'text', text: text.slice(index, image.end) });
        index = image.end;
        continue;
      }
      buffer += char;
      index += 1;
      continue;
    }
    if (char === '[') {
      const link = matchLink(text, index, state);
      if (link) {
        flush();
        nodes.push({ type: 'text', text: `${link.label} (${link.url})` });
        index = link.end;
        continue;
      }
      buffer += char;
      index += 1;
      continue;
    }
    if (char === '*' || char === '_' || char === '~') {
      const doubled = text[index + 1] === char && char !== '_';
      const marker = doubled ? char + char : char;
      if (char === '~' && !doubled) { buffer += char; index += 1; continue; }
      const close = findDelimiter(text, index + marker.length, marker, state);
      const inner = close >= 0 ? text.slice(index + marker.length, close) : '';
      const intraword = char === '_' && (WORD_CHAR.test(text[index - 1] ?? '') || WORD_CHAR.test(text[close + marker.length] ?? ''));
      if (close >= 0 && inner.trim() && !inner.startsWith(' ') && !inner.endsWith(' ') && !intraword) {
        flush();
        const type = doubled ? (char === '~' ? 'del' : 'strong') : 'em';
        nodes.push({ type, children: parseInline(inner, state, depth + 1) });
        index = close + marker.length;
        continue;
      }
      buffer += marker;
      index += marker.length;
      continue;
    }
    buffer += char;
    index += 1;
  }
  flush();
  return nodes;
}