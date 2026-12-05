import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import type { Bot, Id } from '../types';
import { BotMark } from '../ui/marks';
import { PlusIcon, CloseIcon } from '../ui/icons';
import { radius, type, useTheme } from '../ui/tokens';

export interface BotListProps {
  bots: readonly Bot[];
  selectedId: Id | null;
  onSelect: (id: Id) => void;
  onCreate: () => void;
  onDelete: (id: Id) => void;
  blockedIds: readonly Id[];
}
export function BotList({ bots, selectedId, onSelect, onCreate, onDelete, blockedIds }: BotListProps) {
  const { dark, p } = useTheme();
  const blocked = new Set(blockedIds);
  return <FlatList data={bots} keyExtractor={bot => bot.id} style={{ backgroundColor: p.sidebar }}
    ListHeaderComponent={<Pressable accessibilityRole="button" accessibilityLabel="创建 Bot" onPress={onCreate} style={styles.create}>
      <PlusIcon color={p.accentText} /><Text style={[type.rowName, { color: p.accentText }]}>创建 Bot</Text></Pressable>}
    ListEmptyComponent={<Text style={[type.small, { padding: 16, color: p.ink3 }]}>暂无 Bot</Text>}
    renderItem={({ item }) => {
      const readOnly = blocked.has(item.id);
      return <View style={[styles.row, { backgroundColor: selectedId === item.id ? p.active : 'transparent' }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={readOnly ? `核对 ${item.name}（只读）` : `选择 ${item.name}`}
          accessibilityState={{ selected: selectedId === item.id }} accessibilityHint={readOnly ? '仅可核对，不能开始' : '查看消息'}
          onPress={() => onSelect(item.id)} style={styles.select}>
          <BotMark bot={item} dark={dark} size={44} />
          <View style={{ flex: 1 }}><Text numberOfLines={1} style={[type.rowName, { color: p.ink }]}>{item.name}</Text>
            {readOnly ? <Text style={[type.caption, { color: p.ink2 }]}>仅可核对，不能开始</Text> : null}</View>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={`删除 ${item.name}`} disabled={readOnly} accessibilityState={{ disabled: readOnly }}
          onPress={() => { if (!readOnly) onDelete(item.id); }} style={[styles.delete, { opacity: readOnly ? 0.35 : 1 }]}>
          <CloseIcon color={p.danger} /></Pressable>
      </View>;
    }} />;
}
const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', borderRadius: radius.row, marginHorizontal: 8, marginVertical: 2 },
  select: { flex: 1, minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 8, paddingVertical: 8 },
  delete: { width: 44, height: 44, justifyContent: 'center', alignItems: 'center' },
  create: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16 },
});
