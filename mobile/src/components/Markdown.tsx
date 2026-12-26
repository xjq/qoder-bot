import React, { useMemo } from 'react';
import { PixelRatio, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { parseMarkdown } from '../../../server/markdown.mjs';
import { radius, type, useTheme, type Palette } from '../ui/tokens';

// AST shapes mirror the shared parser whitelist (server/markdown.mjs); anything outside the
// whitelist arrives as literal text nodes, never as loadable or executable content.
type Inline = { type: 'text'; text: string } | { type: 'code'; text: string } | { type: 'strong' | 'em' | 'del'; children: Inline[] };
type Block =
  | { type: 'paragraph'; children: Inline[] }
  | { type: 'heading'; level: number; children: Inline[] }
  | { type: 'list'; ordered: boolean; start: number; items: { type: 'item'; children: Block[] }[] }
  | { type: 'blockquote'; children: Block[] }
  | { type: 'hr' }
  | { type: 'code'; lang: string; text: string };

const MONO = Platform.select({ android: 'monospace', ios: 'Menlo', default: 'monospace' });
const HEADING_SCALE = [1.5, 1.35, 1.2, 1.1, 1.05, 1];

// Assistant-only safe Markdown rendering with native components (no WebView). Parse failure
// or budget overrun degrades to exactly the previous plain-text presentation.
export function Markdown({ text }: { text: string }) {
  const { p } = useTheme();
  const parsed = useMemo(() => parseMarkdown(text), [text]);
  if (!parsed.ok) return <Text selectable style={[type.bubble, { color: p.ink }]}>{text}</Text>;
  return <View testID="markdown-body">{parsed.blocks.map((block, index) => <BlockView key={index} block={block} />)}</View>;
}

function inlineNodes(nodes: Inline[], p: Palette): React.ReactNode[] {
  return nodes.map((node, index) => {
    switch (node.type) {
      case 'text': return node.text;
      case 'code': return <Text key={index} style={{ fontFamily: MONO, backgroundColor: p.codeBg, color: p.codeInk }}>{node.text}</Text>;
      case 'strong': return <Text key={index} style={{ fontWeight: '600' }}>{inlineNodes(node.children, p)}</Text>;
      case 'em': return <Text key={index} style={{ fontStyle: 'italic' }}>{inlineNodes(node.children, p)}</Text>;
      case 'del': return <Text key={index} style={{ textDecorationLine: 'line-through' }}>{inlineNodes(node.children, p)}</Text>;
    }
  });
}

function BlockView({ block }: { block: Block }) {
  const { p } = useTheme();
  switch (block.type) {
    case 'paragraph':
      return <Text selectable style={[type.bubble, styles.block, { color: p.ink }]}>{inlineNodes(block.children, p)}</Text>;
    case 'heading': {
      const scale = HEADING_SCALE[block.level - 1] ?? 1;
      return <Text selectable style={[type.bubble, styles.block, {
        color: p.ink, fontWeight: '600',
        fontSize: type.bubble.fontSize * scale, lineHeight: type.bubble.lineHeight * scale,
      }]}>{inlineNodes(block.children, p)}</Text>;
    }
    case 'list':
      return <View style={styles.block}>
        {block.items.map((item, index) => <View key={index} style={styles.item}>
          <Text style={[type.bubble, { color: p.ink2 }]}>{block.ordered ? `${block.start + index}.` : '•'}</Text>
          <View style={styles.itemBody}>{item.children.map((child, childIndex) => <BlockView key={childIndex} block={child} />)}</View>
        </View>)}
      </View>;
    case 'blockquote':
      return <View style={[styles.block, styles.quote]}>
        <View style={[styles.quoteBar, { backgroundColor: p.lineStrong }]} />
        <View style={styles.quoteBody}>{block.children.map((child, index) => <BlockView key={index} block={child} />)}</View>
      </View>;
    case 'hr':
      return <View testID="md-hr" style={[styles.hr, { backgroundColor: p.line }]} />;
    case 'code':
      return <CodeBlock lang={block.lang} text={block.text} />;
  }
}

const CODE_LINE_HEIGHT = 20;

// Explicit deterministic height: long Text inside a horizontal ScrollView measures unstably on Android Fabric and inflates ancestor heights (Issue #46 D1).
// Native content-size feedback is deliberately not used: with an explicit height the content
// is cross-axis constrained, so early callbacks report truncated heights and collapse the card.
function CodeBlock({ lang, text }: { lang: string; text: string }) {
  const { p } = useTheme();
  const height = text.split('\n').length * CODE_LINE_HEIGHT * PixelRatio.getFontScale();
  return <View testID="md-code-card" style={[styles.block, styles.codeCard, { backgroundColor: p.codeBg }]}>
    {lang ? <Text style={[type.caption, { color: p.ink3 }]}>{lang}</Text> : null}
    <ScrollView horizontal showsHorizontalScrollIndicator={false} testID="md-code-scroll"
      style={[styles.codeScroll, { height }]}>
      <Text selectable style={[styles.codeText, { color: p.codeInk }]}>{text}</Text>
    </ScrollView>
  </View>;
}

const styles = StyleSheet.create({
  block: { marginVertical: 2 },
  item: { flexDirection: 'row', alignItems: 'flex-start' },
  itemBody: { flex: 1, paddingLeft: 6 },
  quote: { flexDirection: 'row' },
  quoteBar: { width: 3, borderRadius: 2 },
  quoteBody: { flex: 1, paddingLeft: 8 },
  hr: { height: StyleSheet.hairlineWidth, marginVertical: 8 },
  codeCard: { borderRadius: radius.compact, paddingHorizontal: 10, paddingVertical: 8 },
  codeScroll: { flexGrow: 0, flexShrink: 0 },
  codeText: { fontFamily: MONO, fontSize: 14, lineHeight: CODE_LINE_HEIGHT },
});