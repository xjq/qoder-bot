import { useEffect, useRef } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import type { Id, Message } from '../types';
import { Mark } from '../ui/marks';
import { formatBytes } from '../business/attachment-picker';
import { ImageIcon } from '../ui/icons';
import { layout, radius, type, useTheme } from '../ui/tokens';
import { Markdown } from './Markdown';

const BOTTOM_STICK_THRESHOLD = 80;
// F4: on device the initial history can finish measuring after the last
// contentSize/layout event, so event-driven sticks alone settle short with no
// later correction. One post-settle terminal stick closes that gap.
const INITIAL_ANCHOR_DELAY_MS = 400;

export interface MessageListProps {
  messages: readonly Message[];
  nextPage: Id | null;
  onLoadOlder: (nextPage: Id) => void;
  groupBotId?: Id;
}
export function MessageList({ messages, nextPage, onLoadOlder, groupBotId }: MessageListProps) {
  const { dark, p, colors } = useTheme();
  const listRef = useRef<FlatList<Message>>(null);
  const atBottomRef = useRef(true);
  // Only user drag/momentum may release the stick (F3): a programmatic scrollToEnd can
  // settle short while tall bubbles measure late, and its onScroll must not self-lock.
  const userScrollRef = useRef(false);
  const stickToBottom = () => {
    if (atBottomRef.current) listRef.current?.scrollToEnd({ animated: false });
  };
  // Coordinator output must never reach the screen; the core already filters it,
  // the UI keeps the same red line defensively (C023).
  const visible = groupBotId === undefined ? messages
    : messages.filter(message => !(message.role === 'assistant' && message.speaker && message.speaker.botId === groupBotId));
  const hasVisible = visible.length > 0;
  useEffect(() => {
    if (!hasVisible) return;
    // One-shot per data arrival (boolean dep); user drag still wins via atBottomRef (T06).
    const timer = setTimeout(() => {
      if (atBottomRef.current) listRef.current?.scrollToEnd({ animated: false });
    }, INITIAL_ANCHOR_DELAY_MS);
    return () => { clearTimeout(timer); };
  }, [hasVisible]);
  return <FlatList ref={listRef} data={visible} keyExtractor={message => message.id}
    scrollEventThrottle={16}
    keyboardShouldPersistTaps="handled"
    onScrollBeginDrag={() => { userScrollRef.current = true; }}
    onMomentumScrollBegin={() => { userScrollRef.current = true; }}
    onScroll={event => {
      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
      const nearBottom = contentOffset.y + layoutMeasurement.height >= contentSize.height - BOTTOM_STICK_THRESHOLD;
      if (nearBottom) {
        atBottomRef.current = true;
        userScrollRef.current = false;
      } else if (userScrollRef.current) {
        atBottomRef.current = false;
      }
    }}
    onContentSizeChange={stickToBottom}
    // Keyboard padding shrinks the viewport without changing content size (F2);
    // VirtualizedList updates visibleLength before onLayout, so the bottom offset is exact.
    onLayout={stickToBottom}
    style={{ flex: 1, backgroundColor: p.main }} contentContainerStyle={{ paddingHorizontal: layout.chatHorizontalPadding, paddingVertical: 8 }}
    ListEmptyComponent={<Text style={[type.small, { color: p.ink3, textAlign: 'center' }]}>暂无消息</Text>}
    ListHeaderComponent={nextPage !== null ? <Pressable accessibilityRole="button" accessibilityLabel="加载更早消息" onPress={() => onLoadOlder(nextPage)} style={styles.older}>
      <Text style={[type.small, { color: p.accent }]}>加载更早消息</Text></Pressable> : undefined}
    renderItem={({ item }) => <View style={styles.item}>
      {item.role === 'assistant' && item.speaker ? (
        <View testID={`speaker-${item.id}`} style={styles.speaker}>
          <Mark look={item.speaker.avatar} dark={dark} size={18} />
          <Text numberOfLines={1} style={[type.caption, { color: p.ink2, flexShrink: 1 }]}>{item.speaker.name}</Text>
          {item.speaker.archived ? (
            <Text style={[type.caption, { color: colors['text.disabled'], backgroundColor: p.hover, paddingHorizontal: 6, paddingVertical: 1, borderRadius: radius.pill, overflow: 'hidden' }]}>已归档</Text>
          ) : null}
        </View>
      ) : null}
      {/* v0.2.0：助手回复无底通透直接排在画布上；用户消息为淡鼠尾草绿/暖炭灰气泡。
          Token chat.assistant.background 自 Issue #140 起为非透明气泡色，移动端气泡 UI 留待后续独立 Issue 启用，
          这里不把 p.bubble 注入助手行，避免出现零内边距的着色矩形。 */}
      <View testID={`bubble-${item.id}`} style={[styles.bubble, item.role === 'user' ? styles.user : styles.assistant, item.role === 'user' ? { backgroundColor: p.user } : null]}>
        {/* Image metadata only: the inline image bytes are stripped by the core and never rendered here. */}
        {item.role === 'user' && item.images && item.images.length > 0 ? (
          <View testID={`msg-images-${item.id}`} style={[styles.images, item.text.length > 0 ? { marginBottom: 6 } : null]}>
            {item.images.map((image, index) => (
              <View key={index} testID={`msg-image-${item.id}-${index}`} style={[styles.image, { borderColor: p.line2, backgroundColor: p.card }]}>
                <ImageIcon size={16} color={p.ink2} />
                <Text style={[type.caption, { color: p.ink2 }]}>{imageMeta(image)}</Text>
              </View>
            ))}
          </View>
        ) : null}
        {item.role === 'assistant' ? <Markdown text={item.text} />
          : item.text.length > 0 || !item.images?.length
            ? <Text selectable style={[type.bubble, { color: p.userInk }]}>{item.text}</Text> : null}
        {item.streaming ? <Text style={[type.caption, { color: item.role === 'user' ? p.userInk : p.ink2 }]}>生成中</Text> : null}
      </View>
    </View>} />;
}
function imageMeta(image: NonNullable<Message['images']>[number]): string {
  const parts = ['图片'];
  if (image.mediaType) parts.push(image.mediaType.replace(/^image\//, '').toUpperCase());
  if (typeof image.sizeBytes === 'number' && Number.isFinite(image.sizeBytes)) parts.push(formatBytes(image.sizeBytes));
  return parts.join(' · ');
}
const styles = StyleSheet.create({
  item: { marginVertical: 2 },
  images: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  image: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 5 },
  speaker: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingBottom: 2, maxWidth: '100%' },
  bubble: { borderRadius: radius.bubble, paddingHorizontal: 14, paddingVertical: 9, maxWidth: '88%' },
  user: { alignSelf: 'flex-end' },
  assistant: { alignSelf: 'flex-start', backgroundColor: 'transparent', borderRadius: 0, paddingHorizontal: 0, paddingVertical: 4, maxWidth: '100%' },
  older: { minHeight: layout.touchTarget, alignItems: 'center', justifyContent: 'center' },
});