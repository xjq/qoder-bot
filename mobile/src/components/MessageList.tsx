import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import type { Id, Message } from '../types';
import { radius, type, useTheme } from '../ui/tokens';
import { Markdown } from './Markdown';

export interface MessageListProps {
  messages: readonly Message[];
  nextPage: Id | null;
  onLoadOlder: (nextPage: Id) => void;
}
export function MessageList({ messages, nextPage, onLoadOlder }: MessageListProps) {
  const { p } = useTheme();
  return <FlatList data={messages} keyExtractor={message => message.id}
    style={{ flex: 1, backgroundColor: p.main }} contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 8 }}
    ListEmptyComponent={<Text style={[type.small, { color: p.ink3, textAlign: 'center' }]}>暂无消息</Text>}
    ListHeaderComponent={nextPage !== null ? <Pressable accessibilityRole="button" accessibilityLabel="加载更早消息" onPress={() => onLoadOlder(nextPage)} style={styles.older}>
      <Text style={[type.small, { color: p.accent }]}>加载更早消息</Text></Pressable> : undefined}
    renderItem={({ item }) => <View testID={`bubble-${item.id}`} style={[styles.bubble, item.role === 'user' ? styles.user : styles.assistant, { backgroundColor: item.role === 'user' ? p.user : p.bubble }]}>
      {item.role === 'assistant' ? <Markdown text={item.text} />
        : <Text selectable style={[type.bubble, { color: p.userInk }]}>{item.text}</Text>}
      {item.streaming ? <Text style={[type.caption, { color: item.role === 'user' ? p.userInk : p.ink2 }]}>生成中</Text> : null}
    </View>} />;
}
const styles = StyleSheet.create({
  bubble: { borderRadius: radius.bubble, paddingHorizontal: 14, paddingVertical: 9, marginVertical: 2, maxWidth: '92%' },
  user: { alignSelf: 'flex-end' },
  assistant: { alignSelf: 'flex-start' },
  older: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});
