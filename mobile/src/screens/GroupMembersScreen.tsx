import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { BusinessOwner } from '../business/owner';
import { toUiError, unknownOutcome } from '../business/errors';
import type { Bot, GroupMember } from '../business/types';
import { CheckIcon, ChevronLeftIcon } from '../ui/icons';
import { Mark } from '../ui/marks';
import { layout, radius, type, useTheme } from '../ui/tokens';

// C022 定案上限；服务端校验仍是权威。
const GROUP_MEMBERS_MAX = 10;
const SNAPSHOT_NOTICE = '成员变更仅对之后新建的会话生效，既有会话沿用旧名录。';

export interface GroupMembersScreenProps {
  owner: BusinessOwner;
  bot: Bot;
  revision: string;
  onClose: () => void;
  onUpdated: (bot: Bot) => void;
  /** Reports the save-in-progress state so a host that intercepts Android back can keep the overlay open. */
  onBusyChange?: (busy: boolean) => void;
}

const sameIdSet = (left: string[], right: string[]) =>
  left.length === right.length && left.every(id => right.includes(id));

export function GroupMembersScreen({ owner, bot, revision, onClose, onUpdated, onBusyChange }: GroupMembersScreenProps) {
  const { dark, p } = useTheme();
  const insets = useSafeAreaInsets();
  const [roster, setRoster] = useState<GroupMember[]>([]);
  const [target, setTarget] = useState<string[]>([]);
  const [candidates, setCandidates] = useState<Bot[]>([]);
  const [nextPage, setNextPage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [unknownTarget, setUnknownTarget] = useState<string[] | null>(null);
  const epoch = useRef(0);

  const load = useCallback(async (page?: string, append = false) => {
    const generation = ++epoch.current;
    setLoading(true);
    try {
      const [members, list] = await Promise.all([
        append ? null : owner.getGroupMembers(bot.id),
        owner.listBots(page),
      ]);
      if (generation !== epoch.current) return;
      if (members) {
        setRoster(members.data.members);
        setTarget(members.data.members.map(member => member.botId));
      }
      const items = list.data.items.filter(item => item.kind !== 'group');
      setCandidates(before => append ? [...new Map([...before, ...items].map(item => [item.id, item])).values()] : items);
      setNextPage(list.data.nextPage);
    } catch (caught) {
      if (generation === epoch.current) setError(toUiError(caught).message);
    } finally {
      if (generation === epoch.current) setLoading(false);
    }
  }, [owner, bot.id]);

  useEffect(() => {
    void load();
    return () => { epoch.current++; };
  }, [load, revision]);

  // The busy guard is advisory: the overlay's own BackHandler owner reads it, so it must never stay stale.
  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);

  const rosterIds = roster.map(member => member.botId);
  const archivedIds = roster.filter(member => member.archived).map(member => member.botId);
  const changed = !sameIdSet(target, rosterIds);
  const tooMany = target.length > GROUP_MEMBERS_MAX;
  const canSave = !busy && !checking && !unknownTarget && !loading && changed && target.length >= 1 && !tooMany;

  const toggle = (botId: string, archived: boolean) => {
    if (busy || checking || unknownTarget) return;
    setError(null);
    if (target.includes(botId)) { setTarget(target.filter(id => id !== botId)); return; }
    if (archived) { setError('已归档成员不能重新加入，请先移除'); return; }
    setTarget([...target, botId]);
  };

  const save = async () => {
    if (!canSave) return;
    if (target.some(id => archivedIds.includes(id))) { setError('已归档成员须先移除后再保存'); return; }
    setBusy(true); setError(null); setNotice(null);
    try {
      const result = await owner.updateGroupMembers(bot.id, target);
      onUpdated(result.data.bot);
      setRoster((result.data.bot.members ?? []).map(member => ({
        botId: member.botId, name: member.name, avatar: member.avatar, archived: member.state === 'archived',
      })));
      setNotice(result.cacheWarning ? '成员已更新，本地缓存写入失败，请刷新同步' : '成员已更新');
    } catch (caught) {
      const ui = toUiError(caught);
      setError(ui.message);
      if (unknownOutcome(ui.code)) setUnknownTarget(target);
    } finally {
      setBusy(false);
    }
  };

  const check = async () => {
    if (!unknownTarget || checking) return;
    setChecking(true); setError(null);
    try {
      const result = await owner.checkGroupMembers(bot.id, unknownTarget);
      const data = result.data;
      if (data.archived) { setNotice('群聊已归档'); onClose(); return; }
      if (data.confirmed) {
        onUpdated(data.bot);
        setRoster((data.bot.members ?? []).map(member => ({
          botId: member.botId, name: member.name, avatar: member.avatar, archived: member.state === 'archived',
        })));
        setTarget(data.bot.members?.map(member => member.botId) ?? []);
        setUnknownTarget(null);
        setNotice('成员更新已确认');
      } else {
        setNotice('尚未确认目标成员，请稍后再次核对；不会自动重发更新');
      }
    } catch (caught) {
      setError(`无法核对成员：${toUiError(caught).message}`);
    } finally {
      setChecking(false);
    }
  };

  const addable = candidates.filter(candidate => !rosterIds.includes(candidate.id));
  const rowDisabled = busy || checking || Boolean(unknownTarget);
  const memberRow = (botId: string, name: string | null, avatar: Bot['avatar'] | null, archived: boolean, kind: 'current' | 'add', index: number) => {
    const selected = target.includes(botId);
    const label = kind === 'current' ? `${selected ? '移除成员' : '保留成员'} ${name ?? botId}` : `${selected ? '取消添加' : '添加成员'} ${name ?? botId}`;
    return (
      <Pressable key={`${kind}-${botId}`} accessibilityRole="button" accessibilityLabel={label}
        accessibilityState={{ selected, disabled: rowDisabled }}
        disabled={rowDisabled} onPress={() => toggle(botId, archived)}
        style={[styles.member, index > 0 ? [styles.divider, { borderColor: p.line }] : null, { opacity: rowDisabled ? 0.5 : 1 }]}>
        <Mark look={avatar} dark={dark} size={30} />
        <Text numberOfLines={1} style={[type.rowName, { color: archived ? p.ink3 : p.ink, flex: 1 }]}>{name ?? botId}</Text>
        {archived ? (
          <View style={[styles.badge, { backgroundColor: p.hover }]}>
            <Text style={[type.caption, { color: p.ink3 }]}>已归档</Text>
          </View>
        ) : null}
        <View style={[styles.checkCircle, {
          borderColor: selected ? p.accent : p.line2,
          backgroundColor: selected ? p.accent : 'transparent',
        }]}>
          {selected ? <CheckIcon size={14} color={p.primaryInk} /> : null}
        </View>
      </Pressable>
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: p.sidebar }}>
      <View style={[styles.header, { paddingTop: insets.top, minHeight: layout.headerMinHeight + insets.top }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="关闭成员管理" disabled={busy} onPress={onClose} style={styles.back}>
          <ChevronLeftIcon size={20} color={p.ink2} />
        </Pressable>
        <View style={styles.titleBox}>
          <Text numberOfLines={1} style={[type.headerTitle, { color: p.ink }]}>群成员 · {bot.name}</Text>
          <Text style={[type.caption, { color: p.ink3 }]}>已选 {target.length}/{GROUP_MEMBERS_MAX}</Text>
        </View>
        <View style={styles.back} />
      </View>

      <ScrollView keyboardShouldPersistTaps="handled" style={{ flex: 1 }} contentContainerStyle={styles.screen}>
        <View style={[styles.card, styles.noticeCard, { backgroundColor: p.card, borderColor: p.line }]}>
          <Text style={[type.caption, { color: p.ink2 }]}>{SNAPSHOT_NOTICE}</Text>
        </View>

        <View style={styles.section}>
          <Text style={[type.group, styles.sectionLabel, { color: p.ink2 }]}>当前成员</Text>
          <View style={[styles.card, { backgroundColor: p.card, borderColor: p.line }]}>
            {loading && roster.length === 0 ? (
              <Text style={[type.small, styles.emptyCard, { color: p.ink3 }]}>正在读取成员…</Text>
            ) : roster.length === 0 ? (
              <Text style={[type.small, styles.emptyCard, { color: p.ink3 }]}>暂无成员</Text>
            ) : roster.map((member, index) => memberRow(member.botId, member.name, member.avatar, member.archived, 'current', index))}
          </View>
        </View>

        <View style={styles.section}>
          <Text style={[type.group, styles.sectionLabel, { color: p.ink2 }]}>添加成员</Text>
          <View style={[styles.card, { backgroundColor: p.card, borderColor: p.line }]}>
            {addable.length === 0 ? (
              <Text style={[type.small, styles.emptyCard, { color: p.ink3 }]}>暂无已加载的可添加普通 Bot</Text>
            ) : addable.map((candidate, index) => memberRow(candidate.id, candidate.name, candidate.avatar, false, 'add', index))}
            {nextPage ? (
              <Pressable accessibilityRole="button" accessibilityLabel="加载更多候选成员" disabled={busy || loading}
                onPress={() => { if (nextPage) void load(nextPage, true); }}
                style={[styles.member, styles.divider, { borderColor: p.line, opacity: busy || loading ? 0.45 : 1 }]}>
                <Text style={[type.small, { color: p.accent }]}>{loading ? '正在加载…' : '加载更多候选成员…'}</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </ScrollView>

      <View style={[styles.footer, { borderColor: p.line, backgroundColor: p.sidebar, paddingBottom: Math.max(insets.bottom, 12) }]}>
        {tooMany ? <Text accessibilityRole="alert" style={[type.small, { color: p.danger }]}>群成员最多 {GROUP_MEMBERS_MAX} 个</Text> : null}
        {error ? <Text accessibilityRole="alert" style={[type.small, { color: p.danger }]}>{error}</Text> : null}
        {notice ? <Text style={[type.small, { color: p.accent }]}>{notice}</Text> : null}
        {unknownTarget ? (
          <Pressable accessibilityRole="button" accessibilityLabel="核对成员" disabled={checking} onPress={() => void check()}
            style={[styles.save, { backgroundColor: p.card, borderWidth: 1, borderColor: p.line2, opacity: checking ? 0.45 : 1 }]}>
            <Text style={[type.rowName, { color: p.accent }]}>{checking ? '核对中…' : '核对成员（只读）'}</Text>
          </Pressable>
        ) : null}
        <Pressable accessibilityRole="button" accessibilityLabel="保存成员" disabled={!canSave} accessibilityState={{ disabled: !canSave }} onPress={() => void save()}
          style={[styles.save, { backgroundColor: canSave ? p.primaryBg : p.primaryDisabledBg }]}>
          <Text style={[type.button, { color: canSave ? p.primaryInk : p.primaryDisabledInk }]}>{busy ? '保存中…' : '保存成员'}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 8, paddingBottom: 4 },
  back: { minWidth: layout.touchTarget, minHeight: layout.touchTarget, alignItems: 'center', justifyContent: 'center' },
  titleBox: { flex: 1, alignItems: 'center', gap: 1 },
  screen: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 20, gap: 16 },
  section: { gap: 8 },
  sectionLabel: { paddingHorizontal: 4 },
  card: { borderWidth: 1, borderRadius: radius.card, overflow: 'hidden' },
  noticeCard: { paddingHorizontal: 14, paddingVertical: 10 },
  emptyCard: { textAlign: 'center', paddingVertical: 18, paddingHorizontal: 14 },
  divider: { borderTopWidth: 1 },
  member: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52, paddingHorizontal: 14, paddingVertical: 8 },
  badge: { paddingHorizontal: 7, paddingVertical: 1, borderRadius: radius.pill, overflow: 'hidden' },
  checkCircle: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  footer: { borderTopWidth: 1, paddingHorizontal: 16, paddingTop: 12, gap: 8 },
  save: { minHeight: 48, borderRadius: radius.card, alignItems: 'center', justifyContent: 'center' },
});