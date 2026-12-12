// Safe basic Markdown parsing shared by all clients (U121–U125). Pure module: no network,
// no platform objects, no third-party dependencies. Only whitelisted block/inline nodes are
// produced; any other syntax (raw HTML, images, links, tables, protocols) stays literal text,
// so renderers never receive executable or loadable content. Budget overruns, excessive
// nesting and any internal failure degrade the whole message to plain text via { ok: false }.

const DEFAULT_MAX_CHARS = 100000;
const DEFAULT_MAX_DEPTH = 8;

/**
 * @typedef {{ type: 'text', text: string } | { type: 'code', text: string } | { type: 'strong' | 'em' | 'del', children: Inline[] }} Inline
 */
/**
 * @typedef {{ type: 'item', children: Block[] }} ListItem
 */
/**
 * @typedef {{ type: 'paragraph', children: Inline[] } | { type: 'heading', level: number, children: Inline[] } | { type: 'list', ordered: boolean, start: number, items: ListItem[] } | { type: 'blockquote', children: Block[] } | { type: 'hr' } | { type: 'code', lang: string, text: string }} Block
 */

const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const HR = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
const QUOTE = /^ {0,3}>/;
const ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])([ \t]+)(.*)$/;
const PUNCT = /[!"#$%&'()*+,\-./:;<=>?@[\]\\^_`{|}~-]/;

const indentOf = line => /^[ \t]*/.exec(line)[0].length;
const isOrderedMarker = marker => marker[0] >= '0' && marker[0] <= '9';
const isBlockStart = line => FENCE.test(line) || HR.test(line) || HEADING.test(line) || QUOTE.test(line) || ITEM.test(line);

/**
 * Parse assistant message text into a whitelisted block AST. Streaming friendly: an unclosed
 * fence becomes a code block running to the end of text, an unclosed emphasis stays literal.
 * @param {string} text
 * @param {{ maxChars?: number, maxDepth?: number }} [options]
 * @returns {{ ok: true, blocks: Block[] } | { ok: false }}
 */
export function parseMarkdown(text, options = {}) {
  try {
    if (typeof text !== 'string') return { ok: false };
    const maxChars = Number.isInteger(options.maxChars) && options.maxChars > 0 ? options.maxChars : DEFAULT_MAX_CHARS;
    const maxDepth = Number.isInteger(options.maxDepth) && options.maxDepth > 0 ? options.maxDepth : DEFAULT_MAX_DEPTH;
    if ([...text].length > maxChars) return { ok: false };
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    return { ok: true, blocks: parseBlocks(lines, 0, maxDepth) };
  } catch {
    return { ok: false };
  }
}

function parseBlocks(lines, depth, maxDepth) {
  if (depth > maxDepth) throw new Error('markdown depth budget exceeded');
  const blocks = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) { index++; continue; }

    const fence = FENCE.exec(line);
    if (fence && !(fence[1][0] === '`' && fence[2].includes('`'))) {
      const marker = fence[1];
      const lang = fence[2].trim().split(/\s+/)[0] ?? '';
      const closing = new RegExp(`^ {0,3}${marker[0] === '`' ? '`' : '~'}{${marker.length},}[ \\t]*$`);
      const body = [];
      index++;
      while (index < lines.length && !closing.test(lines[index])) { body.push(lines[index]); index++; }
      if (index < lines.length) index++;
      blocks.push({ type: 'code', lang, text: body.join('\n') });
      continue;
    }

    if (HR.test(line)) { blocks.push({ type: 'hr' }); index++; continue; }

    const heading = HEADING.exec(line);
    if (heading) {
      const content = (heading[2] ?? '').replace(/[ \t]+#+[ \t]*$/, '').trim();
      blocks.push({ type: 'heading', level: heading[1].length, children: parseInline(content, depth, maxDepth) });
      index++;
      continue;
    }

    if (QUOTE.test(line)) {
      const inner = [];
      while (index < lines.length && QUOTE.test(lines[index])) {
        inner.push(lines[index].replace(/^ {0,3}> ?/, ''));
        index++;
      }
      blocks.push({ type: 'blockquote', children: parseBlocks(inner, depth + 1, maxDepth) });
      continue;
    }

    const first = ITEM.exec(line);
    if (first) {
      const ordered = isOrderedMarker(first[2]);
      const start = ordered ? Number.parseInt(first[2], 10) : 1;
      const items = [];
      while (index < lines.length) {
        let next = index;
        while (next < lines.length && !lines[next].trim()) next++;
        const marker = next < lines.length ? ITEM.exec(lines[next]) : null;
        if (!marker || isOrderedMarker(marker[2]) !== ordered) break;
        index = next;
        const contentIndent = marker[1].length + marker[2].length + marker[3].length;
        const itemLines = [marker[4]];
        index++;
        while (index < lines.length) {
          const current = lines[index];
          if (!current.trim()) {
            let after = index;
            while (after < lines.length && !lines[after].trim()) after++;
            if (after < lines.length && indentOf(lines[after]) >= contentIndent) { itemLines.push(''); index++; continue; }
            break;
          }
          if (indentOf(current) >= contentIndent) { itemLines.push(current.slice(contentIndent)); index++; continue; }
          if (!isBlockStart(current) && itemLines[itemLines.length - 1].trim()) { itemLines.push(current.trim()); index++; continue; }
          break;
        }
        items.push({ type: 'item', children: parseBlocks(itemLines, depth + 1, maxDepth) });
      }
      blocks.push({ type: 'list', ordered, start, items });
      continue;
    }

    const paragraph = [];
    while (index < lines.length && lines[index].trim() && !isBlockStart(lines[index])) {
      paragraph.push(lines[index].trim());
      index++;
    }
    blocks.push({ type: 'paragraph', children: parseInline(paragraph.join('\n'), depth, maxDepth) });
  }
  return blocks;
}

function findCodeClose(src, from, length) {
  let index = from;
  while (index < src.length) {
    if (src[index] !== '`') { index++; continue; }
    let end = index;
    while (end < src.length && src[end] === '`') end++;
    if (end - index === length) return index;
    index = end;
  }
  return -1;
}

function parseInline(src, depth, maxDepth) {
  if (depth > maxDepth) throw new Error('markdown depth budget exceeded');
  const nodes = [];
  let buffer = '';
  let index = 0;
  const flush = () => { if (buffer) { nodes.push({ type: 'text', text: buffer }); buffer = ''; } };
  while (index < src.length) {
    const char = src[index];
    if (char === '\\' && index + 1 < src.length && PUNCT.test(src[index + 1])) {
      buffer += src[index + 1];
      index += 2;
      continue;
    }
    if (char === '`') {
      let end = index;
      while (end < src.length && src[end] === '`') end++;
      const length = end - index;
      const close = findCodeClose(src, end, length);
      if (close >= 0) {
        flush();
        let content = src.slice(end, close).replace(/\n/g, ' ');
        if (content.length >= 2 && content.startsWith(' ') && content.endsWith(' ') && content.trim()) content = content.slice(1, -1);
        nodes.push({ type: 'code', text: content });
        index = close + length;
        continue;
      }
      buffer += src.slice(index, end);
      index = end;
      continue;
    }
    if (char === '*' || char === '_' || char === '~') {
      let end = index;
      while (end < src.length && src[end] === char && end - index < 3) end++;
      const length = end - index;
      const delimiter = char.repeat(length);
      const previous = index > 0 ? src[index - 1] : '';
      const following = end < src.length ? src[end] : '';
      const canOpen = following !== '' && !/\s/.test(following)
        && (char !== '_' || previous === '' || /[\s]/.test(previous) || PUNCT.test(previous))
        && (char !== '~' || length >= 2);
      const close = canOpen ? src.indexOf(delimiter, end) : -1;
      if (close > end) {
        const closePrevious = src[close - 1];
        const closeFollowing = close + length < src.length ? src[close + length] : '';
        const canClose = !/\s/.test(closePrevious)
          && (char !== '_' || closeFollowing === '' || /\s/.test(closeFollowing) || PUNCT.test(closeFollowing));
        if (canClose) {
          flush();
          const children = parseInline(src.slice(end, close), depth + 1, maxDepth);
          if (length === 3) nodes.push({ type: 'strong', children: [{ type: 'em', children }] });
          else if (length === 2) nodes.push(char === '~' ? { type: 'del', children } : { type: 'strong', children });
          else nodes.push({ type: 'em', children });
          index = close + length;
          continue;
        }
      }
      buffer += delimiter;
      index = end;
      continue;
    }
    buffer += char;
    index++;
  }
  flush();
  return nodes;
}