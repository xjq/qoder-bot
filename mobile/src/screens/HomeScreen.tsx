import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Pressable, RefreshControl, ScrollView, SectionList, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { BusinessOwner } from '../business/owner';
import { toUiError, unknownOutcome } from '../business/errors';
import { buildSystemPrompt } from '../business/prompt';
import type { Bot, BotGroup, CacheInfo, ErrorPayload } from '../business/types';
import { BotMark } from '../ui/marks';
import { ArchiveIcon, CheckIcon, ChevronDownIcon, CloseIcon, EditIcon, FolderIcon, GearIcon, PeopleIcon, PlusIcon } from '../ui/icons';
import { layout, radius, type, useTheme } from '../ui/tokens';
import { CreateBotScreen, type CreateBotInput } from './CreateBotScreen';
import { CreateGroupScreen, type CreateGroupInput } from './CreateGroupScreen';
import { GroupMembersScreen } from './GroupMembersScreen';
import { BottomSheet } from '../components/BottomSheet';
import { Dialog } from '../components/Dialog';
import { PromptDialog } from '../components/PromptDialog';
import { WorkspaceMascot } from '../components/WorkspaceMascot';

export interface HomeScreenProps {
  owner: BusinessOwner;
  revision: string;
  onOpenChat: (bot: Bot) => void;
  onOpenConfig: () => void;
}

interface Pending { kind: 'rename' | 'group' | 'archive'; name?: string; group?: BotGroup | null }

const UNGROUPED_KEY = '__ungrouped__';

const mergeBots = (before: Bot[], after: Bot[]) =>
  [...new Map([...before, ...after].map(bot => [bot.id, bot])).values()];

const validName = (name: string) => [...name].length >= 1 && [...name].length <= 100
  && !/[\u0000-\u001f\u007f-\u009f]/.test(name);

export function HomeScreen({ owner, revision, onOpenChat, onOpenConfig }: HomeScreenProps) {
  const { dark, p, status } = useTheme();
  const insets = useSafeAreaInsets();
  const [bots, setBots] = useState<Bot[]>([]);
  const [collapsedKeys, setCollapsedKeys] = useState<ReadonlySet<string>>(new Set());
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [nextPage, setNextPage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState<ErrorPayload | null>(null);
  const [cache, setCache] = useState<CacheInfo | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState<Record<string, Pending>>({});
  const [refreshToken, refresh] = useReducer((value: number) => value + 1, 0);
  const [menuBot, setMenuBot] = useState<Bot | null>(null);
  const [renameTarget, setRenameTarget] = useState<Bot | null>(null);
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [moveTarget, setMoveTarget] = useState<Bot | null>(null);
  const [moveBusy, setMoveBusy] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [groupPrompt, setGroupPrompt] = useState(false);
  const [membersTarget, setMembersTarget] = useState<Bot | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<Bot | null>(null);
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  // Code paired with createError: drives the model-retry and outcome-unknown states of the screen.
  const [createErrorCode, setCreateErrorCode] = useState<string | null>(null);
  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [createGroupBusy, setCreateGroupBusy] = useState(false);
  const [createGroupError, setCreateGroupError] = useState<string | null>(null);
  const epoch = useRef(0);
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  // Issue #129: the create page's inline model dropdown closes before the page itself (same contract as
  // Composer.dismissPopoverRef); CreateBotScreen registers no BackHandler of its own.
  const dismissCreatePickerRef = useRef<(() => boolean) | null>(null);

  // Issue #129: Android back / edge swipe leaves the open creation page and returns to the Bot list,
  // same as its header button. On the list itself nothing is intercepted, so the system default
  // (leaving the app) applies. Dialogs on this screen are native modals and take back themselves.
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (showCreate) {
        if (!dismissCreatePickerRef.current?.()) setShowCreate(false);
        return true;
      }
      if (showCreateGroup) { setShowCreateGroup(false); return true; }
      return false;
    });
    return () => subscription.remove();
  }, [showCreate, showCreateGroup]);

  const load = useCallback(async (page?: string, append = false) => {
    const generation = ++epoch.current;
    setLoading(true);
    setListError(null);
    try {
      const result = await owner.listBots(page);
      if (generation !== epoch.current) return;
      const data = result.data;
      setBots(before => append ? mergeBots(before, data.items) : data.items);
      setPreviews(before => append ? { ...before, ...(data.previews ?? {}) } : (data.previews ?? {}));
      setNextPage(data.nextPage);
      setCache(data.cache ?? null);
      if (data.cache?.stale) setNotice('当前显示离线缓存，请恢复网络后刷新');
      if (result.cacheWarning) setNotice('本地缓存写入失败，请刷新同步');
    } catch (error) {
      if (generation === epoch.current) setListError(toUiError(error));
    } finally {
      if (generation === epoch.current) setLoading(false);
    }
  }, [owner]);

  useEffect(() => {
    void load();
    return () => { epoch.current++; };
  }, [load, revision, refreshToken]);

  useEffect(() => {
    let alive = true;
    owner.ensureEnvironment().catch((error) => {
      if (alive) setNotice(toUiError(error).message);
    });
    return () => { alive = false; };
  }, [owner, revision]);

  useEffect(() => {
    setPending({});
    setCollapsedKeys(new Set());
    setMenuBot(null); setRenameTarget(null); setMoveTarget(null); setMembersTarget(null); setArchiveTarget(null);
    setShowCreate(false); setCreateError(null); setCreateErrorCode(null); setNotice(null);
    setShowCreateGroup(false); setCreateGroupError(null);
  }, [revision]);

  useEffect(() => {
    let alive = true;
    owner.loadCollapsedGroups()
      .then(keys => { if (alive) setCollapsedKeys(new Set(keys)); })
      .catch(() => { /* UI prefs degrade silently to default expanded. */ });
    return () => { alive = false; };
  }, [owner, revision]);

  const updateBot = (bot: Bot) => setBots(before => before.map(item => item.id === bot.id ? bot : item));
  const removeBot = (botId: string) => {
    setBots(before => before.filter(item => item.id !== botId));
    setPending(before => { const next = { ...before }; delete next[botId]; return next; });
    setMenuBot(null); setArchiveTarget(null);
  };
  const clearPending = (botId: string) =>
    setPending(before => { const next = { ...before }; delete next[botId]; return next; });

  const groups = useMemo(() => [...new Map(
    bots.filter(bot => bot.group).map(bot => [bot.group!.id, bot.group!]),
  ).values()], [bots]);

  const sections = useMemo(() => {
    const grouped = groups
      .map(group => ({ title: group.name, group, key: group.id, data: bots.filter(bot => bot.group?.id === group.id) }))
      .sort((left, right) => left.title.localeCompare(right.title));
    const ungrouped = bots.filter(bot => !bot.group);
    const all = ungrouped.length ? [...grouped, { title: '未分组', group: null, key: UNGROUPED_KEY, data: ungrouped }] : grouped;
    return all.map(section => ({
      ...section,
      count: section.data.length,
      data: collapsedKeys.has(section.key) ? [] : section.data,
    }));
  }, [bots, groups, collapsedKeys]);

  const toggleGroup = (key: string) => {
    const next = new Set(collapsedKeys);
    if (next.has(key)) next.delete(key); else next.add(key);
    let keys = [...next];
    if (!nextPage) {
      const valid = new Set(sections.map(section => section.key));
      keys = keys.filter(item => valid.has(item));
    }
    setCollapsedKeys(new Set(keys));
    void owner.saveCollapsedGroups(keys).catch(() => { /* UI prefs degrade silently to default expanded. */ });
  };

  const openBot = (bot: Bot) => {
    // Issue #141: the row is the only entry to management, so a Bot with an unconfirmed outcome opens the
    // read-only check panel instead of a notice; it never enters the chat until the outcome is confirmed.
    if (pendingRef.current[bot.id]) {
      setMenuBot(bot);
      return;
    }
    onOpenChat(bot);
  };

  // Issue #122: the catalog is read live for the creation screen and never cached by this screen.
  const loadModels = useCallback((signal: AbortSignal) => owner.listModels({ signal }).then(result => result.data), [owner]);
  const newOperationId = useCallback(() => owner.newOperationId(), [owner]);

  const create = async (input: CreateBotInput) => {
    if (createBusy) return;
    setCreateBusy(true);
    setCreateError(null); setCreateErrorCode(null);
    try {
      // The screen owns the operation id of the draft it submits; an older caller without one gets a fresh id.
      const result = await owner.createBot(input.name, input.avatar, buildSystemPrompt(input.name), input.operationId ?? owner.newOperationId(), input.modelId);
      setShowCreate(false);
      setBots(before => [result.data.bot, ...before.filter(bot => bot.id !== result.data.bot.id)]);
      if (result.cacheWarning) setNotice('Bot 已创建，本地缓存写入失败，请刷新同步');
      if (result.data.initializationError) setNotice(`Bot 已创建，欢迎初始化未完成：${result.data.initializationError.message}`);
      onOpenChat(result.data.bot);
    } catch (error) {
      const ui = toUiError(error);
      setCreateError(ui.message); setCreateErrorCode(ui.code);
    } finally {
      setCreateBusy(false);
    }
  };

  // Read-only: refreshes the list so the user can see whether the Bot exists. It never reports success
  // from a name match and never resends the creation.
  const checkCreatedBots = async () => {
    if (createBusy) return;
    setCreateBusy(true);
    try {
      const result = await owner.listBots();
      const data = result.data;
      epoch.current++;
      setBots(data.items); setPreviews(data.previews ?? {}); setNextPage(data.nextPage); setCache(data.cache ?? null);
      setLoading(false); setListError(null);
      setCreateError('已核对 Bot 列表，创建结果仍待确认；不会按同名判断成功或自动重发');
    } catch (error) {
      setCreateError(`无法核对 Bot 列表：${toUiError(error).message}；创建结果仍待确认`);
    } finally {
      // The outcome stays unknown whichever way the read-only check went.
      setCreateErrorCode('CREATE_OUTCOME_UNKNOWN');
      setCreateBusy(false);
    }
  };

  const createGroup = async (input: CreateGroupInput) => {
    if (createGroupBusy) return;
    setCreateGroupBusy(true);
    setCreateGroupError(null);
    try {
      const result = await owner.createGroupBot(input.name, input.members, owner.newOperationId());
      setShowCreateGroup(false);
      setBots(before => [result.data.bot, ...before.filter(bot => bot.id !== result.data.bot.id)]);
      if (result.cacheWarning) setNotice('群聊已创建，本地缓存写入失败，请刷新同步');
      onOpenChat(result.data.bot);
    } catch (error) {
      setCreateGroupError(toUiError(error).message);
    } finally {
      setCreateGroupBusy(false);
    }
  };

  const saveRename = async (name: string) => {
    const bot = renameTarget;
    if (!bot) return;
    if (!validName(name)) { setRenameError('名字须为 1–100 个字符，且不能包含控制字符'); return; }
    if (name === bot.name) { setRenameTarget(null); return; }
    if (renameBusy) return;
    setRenameBusy(true);
    setRenameError(null);
    try {
      const result = await owner.renameBot(bot.id, name);
      updateBot(result.data.bot);
      clearPending(bot.id);
      setRenameTarget(null);
      if (result.cacheWarning) setNotice('Bot 信息已更新，本地缓存写入失败，请刷新同步');
    } catch (error) {
      const ui = toUiError(error);
      setRenameError(ui.message);
      if (unknownOutcome(ui.code)) setPending(before => ({ ...before, [bot.id]: { kind: 'rename', name } }));
    } finally {
      setRenameBusy(false);
    }
  };

  const checkRename = async (bot: Bot) => {
    const entry = pendingRef.current[bot.id];
    if (entry?.kind !== 'rename' || !entry.name) return;
    try {
      const result = await owner.checkBotName(bot.id, entry.name);
      const data = result.data;
      if (data.archived) { removeBot(bot.id); setNotice('Bot 已归档'); return; }
      if (data.confirmed && data.bot.name === entry.name) {
        updateBot(data.bot); clearPending(bot.id); setNotice('重命名已确认');
      } else {
        setNotice('尚未确认目标名字，请稍后再次核对；不会自动重发重命名');
      }
    } catch (error) {
      setNotice(`无法核对重命名：${toUiError(error).message}`);
    }
  };

  const move = async (bot: Bot, group: BotGroup | null) => {
    if (moveBusy) return;
    if ((bot.group?.id ?? null) === (group?.id ?? null)) { setMoveTarget(null); return; }
    setMoveBusy(true);
    setMoveError(null);
    try {
      const result = await owner.moveBot(bot.id, group);
      updateBot(result.data.bot);
      clearPending(bot.id);
      setMoveTarget(null);
      if (result.cacheWarning) setNotice('Bot 信息已更新，本地缓存写入失败，请刷新同步');
    } catch (error) {
      const ui = toUiError(error);
      setMoveError(ui.message);
      if (unknownOutcome(ui.code)) setPending(before => ({ ...before, [bot.id]: { kind: 'group', group } }));
    } finally {
      setMoveBusy(false);
    }
  };

  const checkGroup = async (bot: Bot) => {
    const entry = pendingRef.current[bot.id];
    if (entry?.kind !== 'group') return;
    try {
      const result = await owner.checkBotGroup(bot.id, entry.group ?? null);
      const data = result.data;
      if (data.archived) { removeBot(bot.id); setNotice('Bot 已归档'); return; }
      if (data.confirmed) {
        updateBot(data.bot); clearPending(bot.id); setNotice('分组更新已确认');
      } else {
        setNotice('尚未确认目标分组，请稍后再次核对；不会自动重发移动');
      }
    } catch (error) {
      setNotice(`无法核对分组：${toUiError(error).message}`);
    }
  };

  const archive = async (bot: Bot) => {
    if (archiveBusy) return;
    setArchiveBusy(true);
    setArchiveError(null);
    try {
      const result = await owner.archiveBot(bot.id);
      if (result.data.archived === true && result.data.botId === bot.id) {
        removeBot(bot.id);
        setNotice('Bot 已归档');
      } else {
        setPending(before => ({ ...before, [bot.id]: { kind: 'archive' } }));
        setArchiveError('归档结果待确认，请核对云端状态');
      }
    } catch (error) {
      const ui = toUiError(error);
      setArchiveError(ui.message);
      if (unknownOutcome(ui.code)) setPending(before => ({ ...before, [bot.id]: { kind: 'archive' } }));
    } finally {
      setArchiveBusy(false);
    }
  };

  const checkArchive = async (bot: Bot) => {
    try {
      const result = await owner.getBot(bot.id);
      if (result.data.archived) { removeBot(bot.id); setNotice('Bot 已归档'); }
      else setNotice('尚未确认归档，请稍后再次核对；不会自动重发删除');
    } catch (error) {
      setArchiveError(`无法核对归档状态：${toUiError(error).message}`);
    }
  };

  const entry = menuBot ? pending[menuBot.id] : undefined;
  const menuBlocked = Boolean(entry);

  // Borderless console top bar: Settings on the top-left next to brand, create actions on the top-right.
  const header = (
    <View style={{ paddingTop: Math.max(insets.top, 8), paddingHorizontal: 8, paddingBottom: 4, gap: 8 }}>
      <View style={styles.headerRow}>
        <View style={styles.headerLeft}>
          <Pressable accessibilityRole="button" accessibilityLabel="设置" onPress={onOpenConfig} style={styles.headerButton}>
            <GearIcon size={20} color={p.ink2} />
          </Pressable>
          <Text style={[type.pageTitle, { color: p.ink }]}>QoderBot</Text>
        </View>
        <View style={styles.headerActions}>
          <Pressable accessibilityRole="button" accessibilityLabel="新建群聊"
            onPress={() => { setCreateGroupError(null); setShowCreateGroup(true); }} style={styles.headerButton}>
            <PeopleIcon size={20} color={p.ink2} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="创建 Bot"
            onPress={() => { setCreateError(null); setShowCreate(true); }} style={styles.headerButton}>
            <PlusIcon size={20} color={p.ink2} />
          </Pressable>
        </View>
      </View>
      {cache?.stale ? (
        <View style={styles.bannerWrap}>
          <Text style={[type.caption, styles.banner, { color: status.warning.text, backgroundColor: status.warning.background, borderColor: status.warning.border }]}>离线缓存 · 只读</Text>
        </View>
      ) : null}
      {notice ? (
        <View style={styles.bannerWrap}>
          <Pressable accessibilityRole="alert" accessibilityLabel="关闭提示" onPress={() => setNotice(null)}
            style={[styles.banner, { backgroundColor: status.warning.background, borderColor: status.warning.border }]}>
            <Text style={[type.small, { color: status.warning.text }]}>{notice}（点按关闭）</Text>
          </Pressable>
        </View>
      ) : null}
      {listError ? (
        <View style={styles.bannerWrap}>
          <Pressable accessibilityRole="alert" accessibilityLabel="重新加载 Bot 列表" onPress={() => refresh()}
            style={[styles.banner, { backgroundColor: status.danger.background, borderColor: status.danger.border }]}>
            <Text style={[type.small, { color: status.danger.text }]}>{listError.message}（点按重试）</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: p.sidebar }}>
      {showCreate ? (
        <CreateBotScreen canCreate busy={createBusy} error={createError} errorCode={createErrorCode} revision={revision}
          onClose={() => setShowCreate(false)} onCreate={create} loadModels={loadModels} newOperationId={newOperationId}
          onClearError={() => { setCreateError(null); setCreateErrorCode(null); }} onCheckBots={checkCreatedBots}
          dismissPickerRef={dismissCreatePickerRef} />
      ) : showCreateGroup ? (
        <CreateGroupScreen busy={createGroupBusy} error={createGroupError} onClose={() => setShowCreateGroup(false)} onCreate={createGroup}
          candidates={bots.filter(bot => bot.kind !== 'group')} hasMore={nextPage !== null} loadingMore={loading}
          onLoadMore={() => { if (nextPage) void load(nextPage, true); }} />
      ) : membersTarget ? (
        <GroupMembersScreen owner={owner} bot={membersTarget} revision={revision}
          onClose={() => setMembersTarget(null)} onUpdated={updated => { updateBot(updated); setMembersTarget(updated); }} />
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={item => item.id}
          stickySectionHeadersEnabled={false}
          ListHeaderComponent={header}
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 20) }}
          refreshControl={<RefreshControl refreshing={loading && bots.length === 0} onRefresh={() => refresh()} tintColor={p.ink2} />}
          ListEmptyComponent={loading ? <ActivityIndicator style={{ marginTop: 32 }} color={p.ink2} />
            : (
              <View style={styles.empty}>
                <WorkspaceMascot />
                <Text style={[type.caption, { color: p.ink3, textAlign: 'center' }]}>暂无 Bot</Text>
              </View>
            )}
          renderSectionHeader={({ section }) => {
            const expanded = !collapsedKeys.has(section.key);
            return (
              <Pressable accessibilityRole="button" accessibilityLabel={`展开或收起分组 ${section.title}`}
                accessibilityState={{ expanded }} onPress={() => toggleGroup(section.key)} style={styles.sectionHeader}>
                <View style={{ transform: [{ rotate: expanded ? '0deg' : '-90deg' }] }}>
                  <ChevronDownIcon size={14} color={p.ink2} />
                </View>
                <Text numberOfLines={1} style={[type.group, { color: p.ink2, flex: 1 }]}>{section.title}</Text>
                <Text style={[type.caption, styles.groupCount, { color: p.ink3 }]}>{section.count}</Text>
              </Pressable>
            );
          }}
          renderItem={({ item }) => {
            const blocked = Boolean(pending[item.id]);
            return (
              <Pressable accessibilityRole="button" accessibilityLabel={blocked ? `核对 ${item.name}（只读）` : `选择 ${item.name}`}
                accessibilityHint={blocked ? '点按或长按核对云端状态' : '长按管理此 Bot'}
                accessibilityActions={[{ name: 'longpress', label: blocked ? '核对云端状态' : '管理' }]}
                onAccessibilityAction={({ nativeEvent }) => { if (nativeEvent.actionName === 'longpress') setMenuBot(item); }}
                onPress={() => openBot(item)} onLongPress={() => setMenuBot(item)}
                style={({ pressed }) => [styles.row, { backgroundColor: pressed ? p.hover : p.sidebar }]}>
                <BotMark bot={item} bots={bots} dark={dark} size={layout.rowAvatar} />
                <View style={{ flex: 1, gap: layout.rowTextGap }}>
                  <View style={styles.nameRow}>
                    <Text numberOfLines={1} style={[type.rowName, { color: p.ink, flexShrink: 1 }]}>{item.name}</Text>
                    {item.kind === 'group' ? (
                      <Text style={[type.caption, { color: p.accent, backgroundColor: p.accentSoft, paddingHorizontal: 6, paddingVertical: 1, borderRadius: radius.pill, overflow: 'hidden' }]}>
                        群聊{item.members ? ` · ${item.members.length} 成员` : ''}
                      </Text>
                    ) : null}
                  </View>
                  {blocked ? <Text style={[type.caption, { color: p.ink2 }]}>结果待确认，点按或长按核对</Text>
                    : <Text numberOfLines={1} style={[type.rowPreview, { color: p.ink2 }]}>{previews[item.id] || '云端对话'}</Text>}
                </View>
              </Pressable>
            );
          }}
          onEndReachedThreshold={0.4}
          onEndReached={() => { if (!loading && nextPage) void load(nextPage, true); }}
          ListFooterComponent={loading && bots.length > 0 ? <ActivityIndicator style={{ margin: 16 }} color={p.ink2} /> : undefined}
        />
      )}

      {/* Bottom ActionSheet for Bot row actions */}
      <BottomSheet visible={Boolean(menuBot)} onClose={() => setMenuBot(null)} closeLabel="取消" testID="bot-action-sheet">
        {menuBot ? (
          <View style={styles.sheetBody}>
            <View style={styles.sheetHead}>
              <View style={styles.sheetTitleRow}>
                <BotMark bot={menuBot} bots={bots} dark={dark} size={28} />
                <Text numberOfLines={1} style={[type.title, { color: p.ink, flexShrink: 1 }]}>{menuBot.name}</Text>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel="关闭操作菜单" onPress={() => setMenuBot(null)} style={styles.sheetClose}>
                <CloseIcon size={18} color={p.ink2} />
              </Pressable>
            </View>
            {menuBlocked ? (
              <View style={styles.sheetSection}>
                <Text style={[type.small, { color: p.ink2, paddingHorizontal: 2 }]}>该 Bot 有结果待确认，请先核对云端状态</Text>
                <Pressable accessibilityRole="button" accessibilityLabel="核对云端状态"
                  onPress={() => {
                    const bot = menuBot;
                    const kind = entry?.kind;
                    setMenuBot(null);
                    if (kind === 'rename') void checkRename(bot);
                    else if (kind === 'group') void checkGroup(bot);
                    else void checkArchive(bot);
                  }}
                  style={[styles.primaryBtn, { backgroundColor: p.primaryBg }]}>
                  <Text style={[type.button, { color: p.primaryInk }]}>核对云端状态</Text>
                </Pressable>
              </View>
            ) : (
              <>
                <View style={[styles.sheetCard, { backgroundColor: p.card, borderColor: p.line }]}>
                  <Pressable accessibilityRole="button" accessibilityLabel="重命名"
                    onPress={() => { setRenameError(null); setRenameTarget(menuBot); setMenuBot(null); }}
                    style={styles.sheetRow}>
                    <EditIcon size={18} color={p.ink2} />
                    <Text style={[type.rowName, { color: p.ink }]}>重命名</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel="移动分组"
                    onPress={() => { setMoveError(null); setMoveTarget(menuBot); setMenuBot(null); }}
                    style={[styles.sheetRow, styles.sheetDivider, { borderColor: p.line }]}>
                    <FolderIcon size={18} color={p.ink2} />
                    <Text style={[type.rowName, { color: p.ink }]}>移动分组</Text>
                  </Pressable>
                  {menuBot.kind === 'group' ? (
                    <Pressable accessibilityRole="button" accessibilityLabel="群成员"
                      onPress={() => { setMembersTarget(menuBot); setMenuBot(null); }}
                      style={[styles.sheetRow, styles.sheetDivider, { borderColor: p.line }]}>
                      <PeopleIcon size={18} color={p.ink2} />
                      <Text style={[type.rowName, { color: p.ink }]}>群成员…</Text>
                    </Pressable>
                  ) : null}
                </View>
                <View style={[styles.sheetCard, { backgroundColor: p.card, borderColor: p.line }]}>
                  <Pressable accessibilityRole="button" accessibilityLabel="归档"
                    onPress={() => { setArchiveError(null); setArchiveTarget(menuBot); setMenuBot(null); }}
                    style={styles.sheetRow}>
                    <ArchiveIcon size={18} color={p.danger} />
                    <Text style={[type.rowName, { color: p.danger }]}>归档</Text>
                  </Pressable>
                </View>
              </>
            )}
          </View>
        ) : null}
      </BottomSheet>

      <PromptDialog visible={Boolean(renameTarget)} title={`重命名 ${renameTarget?.name ?? ''}`} placeholder="新的 Bot 名字"
        initialValue={renameTarget?.name ?? ''} confirmLabel="保存" busy={renameBusy} error={renameError}
        onCancel={() => { if (!renameBusy) setRenameTarget(null); }} onConfirm={value => void saveRename(value)} />

      {/* Bottom Sheet for Move Group */}
      <BottomSheet visible={Boolean(moveTarget)} onClose={() => { if (!moveBusy) { setMoveTarget(null); setGroupPrompt(false); } }}
        closeLabel="关闭移动分组" testID="move-group-sheet">
        {moveTarget ? (
          <View style={styles.sheetBody}>
            <View style={styles.sheetHead}>
              <Text numberOfLines={1} style={[type.title, { color: p.ink, flex: 1 }]}>移动 {moveTarget.name} 分组</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="关闭" disabled={moveBusy}
                onPress={() => { if (!moveBusy) { setMoveTarget(null); setGroupPrompt(false); } }} style={styles.sheetClose}>
                <CloseIcon size={18} color={p.ink2} />
              </Pressable>
            </View>
            {moveError ? <Text accessibilityRole="alert" style={[type.small, { color: p.danger, paddingHorizontal: 2 }]}>{moveError}</Text> : null}
            <ScrollView style={styles.sheetScroll} keyboardShouldPersistTaps="handled">
              <View style={styles.sheetSection}>
                <View style={[styles.sheetCard, { backgroundColor: p.card, borderColor: p.line }]}>
                  <Pressable accessibilityRole="button" accessibilityLabel="移至未分组" disabled={moveBusy || !moveTarget.group}
                    onPress={() => void move(moveTarget, null)}
                    style={[styles.sheetRow, styles.choiceRow, { opacity: moveBusy ? 0.5 : 1 }]}>
                    <Text style={[type.rowName, { color: !moveTarget.group ? p.accent : p.ink, flex: 1 }]}>未分组</Text>
                    {!moveTarget.group ? <CheckIcon /> : null}
                  </Pressable>
                  {groups.map(group => {
                    const isCurrent = moveTarget.group?.id === group.id;
                    return (
                      <Pressable key={group.id} accessibilityRole="button" accessibilityLabel={`移至 ${group.name}`}
                        disabled={moveBusy || isCurrent}
                        onPress={() => void move(moveTarget, group)}
                        style={[styles.sheetRow, styles.choiceRow, styles.sheetDivider, { borderColor: p.line, opacity: moveBusy ? 0.5 : 1 }]}>
                        <Text numberOfLines={1} style={[type.rowName, { color: isCurrent ? p.accent : p.ink, flex: 1 }]}>{group.name}</Text>
                        {isCurrent ? <CheckIcon /> : null}
                      </Pressable>
                    );
                  })}
                </View>
                <View style={[styles.sheetCard, { backgroundColor: p.card, borderColor: p.line }]}>
                  <Pressable accessibilityRole="button" accessibilityLabel="创建新分组" disabled={moveBusy} onPress={() => setGroupPrompt(true)}
                    style={[styles.sheetRow, { opacity: moveBusy ? 0.5 : 1 }]}>
                    <PlusIcon size={18} color={p.accent} />
                    <Text style={[type.rowName, { color: p.accent }]}>创建新分组…</Text>
                  </Pressable>
                  {nextPage ? (
                    <Pressable accessibilityRole="button" accessibilityLabel="加载更多分组" disabled={moveBusy || loading}
                      onPress={() => { if (nextPage) void load(nextPage, true); }}
                      style={[styles.sheetRow, styles.sheetDivider, { borderColor: p.line, opacity: moveBusy || loading ? 0.45 : 1 }]}>
                      <Text style={[type.small, { color: p.ink2 }]}>{loading ? '正在加载…' : '加载更多分组…'}</Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            </ScrollView>
          </View>
        ) : null}
      </BottomSheet>

      <PromptDialog visible={groupPrompt} title="新分组名称" placeholder="例如：工作" confirmLabel="创建并移动" busy={moveBusy} error={moveError}
        onCancel={() => { if (!moveBusy) setGroupPrompt(false); }}
        onConfirm={value => {
          if (!moveTarget || moveBusy) return;
          const name = value.trim();
          if (!validName(name)) { setMoveError('分组名称须为 1–100 个字符，且不能包含控制字符'); return; }
          const existing = groups.find(group => group.name === name);
          setGroupPrompt(false);
          void move(moveTarget, existing ?? { id: owner.newOperationId(), name });
        }} />

      <Dialog visible={Boolean(archiveTarget)} title={`归档 ${archiveTarget?.name ?? ''}`} error={archiveError}
        message="归档后该 Bot 将不再出现在列表中，历史与云资源保留；全部活动检查通过才会执行。"
        onClose={() => { if (!archiveBusy) setArchiveTarget(null); }}
        actions={[
          ...(archiveTarget && pending[archiveTarget.id]?.kind === 'archive'
            ? [{ label: '核对归档状态', onPress: () => { if (archiveTarget) void checkArchive(archiveTarget); } }] : []),
          { label: '取消', onPress: () => setArchiveTarget(null), disabled: archiveBusy },
          { label: archiveBusy ? '归档中…' : '确认归档', danger: true, disabled: archiveBusy, onPress: () => { if (archiveTarget) void archive(archiveTarget); } },
        ]} />
    </View>
  );
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: layout.headerMinHeight },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  headerButton: { minHeight: layout.touchTarget, minWidth: layout.touchTarget, alignItems: 'center', justifyContent: 'center', borderRadius: radius.control },
  bannerWrap: { paddingHorizontal: 8 },
  banner: { borderWidth: 1, borderRadius: radius.card, paddingHorizontal: 12, paddingVertical: 8 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sectionHeader: {
    minHeight: layout.groupHeaderMinHeight, flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 18, paddingTop: layout.groupGap, paddingBottom: 4,
  },
  groupCount: { fontVariant: ['tabular-nums'] },
  // Issue #141: one full-width press target per row; no trailing menu button, placeholder or hidden hit area.
  row: {
    minHeight: layout.rowMinHeight, flexDirection: 'row', alignItems: 'center', gap: layout.avatarTextGap,
    paddingHorizontal: layout.rowHorizontalPadding, paddingVertical: layout.rowVerticalPadding,
    borderRadius: radius.card, marginHorizontal: 8, marginVertical: 2,
  },
  empty: { alignItems: 'center', gap: 12, marginTop: 64 },
  sheetBody: { paddingHorizontal: 16, paddingTop: 4, gap: 12 },
  sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 4 },
  sheetTitleRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  sheetClose: { minWidth: layout.touchTarget, minHeight: layout.touchTarget, alignItems: 'center', justifyContent: 'center' },
  sheetScroll: { maxHeight: 380 },
  sheetSection: { gap: 12 },
  sheetCard: { borderWidth: 1, borderRadius: radius.card, overflow: 'hidden' },
  sheetRow: { minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14 },
  choiceRow: { justifyContent: 'space-between' },
  sheetDivider: { borderTopWidth: 1 },
  primaryBtn: { minHeight: layout.touchTarget, borderRadius: radius.card, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
});