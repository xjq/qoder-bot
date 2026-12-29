import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { ActivityIndicator, BackHandler, Keyboard, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { BusinessOwner } from '../business/owner';
import { createAndroidAttachmentPicker } from '../business/attachment-picker';
import { toUiError } from '../business/errors';
import type { Bot, CacheInfo, ErrorPayload, GroupMember, Session, Welcome } from '../business/types';
import { useChatSession } from '../chat/useChatSession';
import { Composer, type MentionCandidate } from '../components/Composer';
import { MessageList } from '../components/MessageList';
import { ChevronLeftIcon, ChevronRightIcon } from '../ui/icons';
import { BotMark } from '../ui/marks';
import { elevation, layout, radius, type, useTheme } from '../ui/tokens';
import { GroupMembersScreen } from './GroupMembersScreen';
import { BotPropertiesScreen } from './BotPropertiesScreen';
import type { ChatConnectionState } from './useBotProperties';

export interface ChatScreenProps {
  owner: BusinessOwner;
  bot: Bot;
  revision: string;
  blocked: boolean;
  onBack: () => void;
  onArchived: (botId: string) => void;
}

export function ChatScreen({ owner, bot, revision, blocked, onBack, onArchived }: ChatScreenProps) {
  const { dark, p } = useTheme();
  const insets = useSafeAreaInsets();
  const [currentBot, setCurrentBot] = useState(bot);
  const [showMembers, setShowMembers] = useState(false);
  // The top-bar Bot pill opens the 85%-height bottom properties sheet over the chat. Because the
  // sheet is an in-tree overlay, opening or closing it keeps ChatView mounted: no Session rebuild,
  // no stream reconnect, and the draft, attachments and scroll position stay intact.
  const [showProperties, setShowProperties] = useState(false);
  // True while the member manager is saving; Android back must not close it then.
  const [membersBusy, setMembersBusy] = useState(false);
  // The composer's inline popovers (attachment menu, @ picker) are dismissed through this ref.
  const dismissComposerPopoverRef = useRef<(() => boolean) | null>(null);
  const [routineVersion, setRoutineVersion] = useState(0);
  const [chatConnection, setChatConnection] = useState<ChatConnectionState | null>(null);
  const [activeBusy, setActiveBusy] = useState(false);
  const isGroup = currentBot.kind === 'group';
  // The authoritative group roster is shared by the @ picker and the properties sheet, so both
  // always show the same list. Read-only, generation guarded, refreshed after a member write.
  const [groupRoster, setGroupRoster] = useState<GroupMember[] | null>(null);
  const [groupRosterLoading, setGroupRosterLoading] = useState(false);
  const [rosterRefresh, setRosterRefresh] = useState(0);
  const rosterEpoch = useRef(0);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [sessionError, setSessionError] = useState<ErrorPayload | null>(null);
  const [welcomeError, setWelcomeError] = useState<ErrorPayload | null>(null);
  const [cache, setCache] = useState<CacheInfo | null>(null);
  const epoch = useRef(0);

  useEffect(() => { setCurrentBot(bot); setShowMembers(false); setShowProperties(false); }, [bot]);
  useEffect(() => { setShowMembers(false); setShowProperties(false); }, [revision]);
  useEffect(() => { setChatConnection(null); setActiveBusy(false); }, [currentBot.id, revision]);

  useEffect(() => {
    const generation = ++rosterEpoch.current;
    setGroupRoster(null);
    if (!isGroup) { setGroupRosterLoading(false); return undefined; }
    setGroupRosterLoading(true);
    owner.getGroupMembers(currentBot.id).then(result => {
      if (generation !== rosterEpoch.current) return;
      setGroupRoster(Array.isArray(result.data?.members) ? result.data.members : null);
    }).catch(() => undefined).finally(() => {
      if (generation === rosterEpoch.current) setGroupRosterLoading(false);
    });
    return () => { rosterEpoch.current++; };
  }, [owner, currentBot.id, isGroup, revision, currentBot.members, rosterRefresh]);

  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  // Issue #129: Android back / edge swipe leaves the topmost layer first, in order: member manager
  // (held while a save is in flight), properties panel, the composer's inline popovers, then the
  // chat itself, which returns to the Bot list instead of leaving the app. Every overlay above is
  // state of this screen, so one listener is enough and nothing else registers on this route.
  useEffect(() => {
    const handler = () => {
      if (showMembers && isGroup) {
        if (!membersBusy) { setMembersBusy(false); setShowMembers(false); }
        return true;
      }
      if (showProperties) { setShowProperties(false); return true; }
      if (dismissComposerPopoverRef.current?.()) return true;
      onBackRef.current();
      return true;
    };
    const subscription = BackHandler.addEventListener('hardwareBackPress', handler);
    return () => subscription.remove();
  }, [showMembers, showProperties, isGroup, membersBusy, dismissComposerPopoverRef]);

  const routineChanged = useCallback(() => { setRoutineVersion(value => value + 1); }, []);
  const connectionChanged = useCallback((value: ChatConnectionState) => { setChatConnection(value); }, []);
  const busyChanged = useCallback((value: boolean) => { setActiveBusy(value); }, []);
  const refreshRoster = useCallback(() => { setRosterRefresh(value => value + 1); }, []);
  const effectiveConnection: ChatConnectionState = session && chatConnection ? chatConnection
    : cache?.stale ? { tone: 'warning', text: '离线缓存', stale: true }
      : sessionError ? { tone: 'danger', text: '连接不可用', stale: false }
        : loading ? { tone: 'neutral', text: '正在检查会话', stale: false }
          : { tone: 'neutral', text: '尚未建立会话', stale: false };

  const applySession = useCallback((next: Session | null, confirmation?: Welcome) => {
    setSession(previous => next ? {
      ...next,
      welcome: previous?.id === next.id && previous.welcome?.status === 'sent' ? previous.welcome
        : confirmation ?? next.welcome,
    } : null);
  }, []);

  const load = useCallback(async () => {
    const generation = ++epoch.current;
    setLoading(true);
    setSessionError(null);
    try {
      const result = await owner.findSession(currentBot.id);
      if (generation !== epoch.current) return;
      const found = result.data.session;
      applySession(found);
      setCache(result.data.cache ?? null);
      if (found?.archived || found?.status === 'unavailable') {
        setSessionError({ code: 'SESSION_UNAVAILABLE', message: '该会话已不可用，历史仍保留', retryable: false });
      }
    } catch (error) {
      if (generation === epoch.current) setSessionError(toUiError(error));
    } finally {
      if (generation === epoch.current) setLoading(false);
    }
  }, [applySession, currentBot.id, owner]);

  useEffect(() => {
    setSession(null); setCache(null); setWelcomeError(null);
    void load();
    return () => { epoch.current++; };
  }, [load, revision]);

  const start = async () => {
    if (starting || cache?.stale) return;
    setStarting(true);
    setSessionError(null);
    try {
      const result = await owner.startSession(currentBot.id);
      applySession(result.data.session);
      setWelcomeError(result.data.initializationError ?? null);
    } catch (error) {
      setSessionError(toUiError(error));
    } finally {
      setStarting(false);
    }
  };

  const recover = async (retry: boolean) => {
    if (starting || cache?.stale) return false;
    setStarting(true);
    try {
      const result = retry ? await owner.startSession(currentBot.id) : await owner.findSession(currentBot.id);
      applySession(result.data.session, retry ? result.data.session?.welcome : undefined);
      setWelcomeError('initializationError' in result.data ? result.data.initializationError ?? null : null);
      return true;
    } catch (error) {
      setWelcomeError(toUiError(error));
      return false;
    } finally {
      setStarting(false);
    }
  };

  return (
    // Android edge-to-edge ignores adjustResize; keyboard-event padding lifts composer + @ picker (iOS unchanged).
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: p.main }}>
      {/* Borderless floating header: Back on the left, dead-center Bot pill, symmetric spacer on the right. */}
      <View style={[styles.header, { paddingTop: insets.top, minHeight: layout.headerMinHeight + insets.top }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="返回 Bot 列表" onPress={onBack} style={styles.back}>
          <ChevronLeftIcon size={20} color={p.ink2} />
        </Pressable>
        <View style={styles.pillSlot}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${currentBot.name} 属性`}
            accessibilityState={{ expanded: showProperties }}
            onPress={() => { Keyboard.dismiss(); setShowMembers(false); setShowProperties(true); }}
            style={styles.pillHit}
          >
            <View style={[styles.pill, {
              backgroundColor: p.card,
              borderColor: showProperties ? p.composerBorderFocus : p.line,
              ...elevation('raised', dark),
            }]}>
              <BotMark bot={currentBot} members={isGroup ? groupRoster ?? currentBot.members : undefined} dark={dark} size={24} />
              <Text numberOfLines={1} style={[type.rowName, { color: p.ink, flexShrink: 1 }]}>{currentBot.name}</Text>
              {isGroup ? (
                <View style={[styles.kindBadge, { backgroundColor: p.accentSoft }]}>
                  <Text style={[type.caption, { color: p.accent }]}>群聊</Text>
                </View>
              ) : null}
              <ChevronRightIcon size={14} color={p.ink3} />
            </View>
          </Pressable>
        </View>
        <View style={styles.back} />
      </View>

      {session ? (
        <ChatView owner={owner} bot={currentBot} session={session} revision={revision} blocked={blocked || cache?.stale === true}
          cache={cache} welcomeError={welcomeError} recovering={starting}
          onWelcome={welcome => applySession(session, welcome)}
          onRotated={() => void load()}
          onRecover={recover} onArchived={onArchived}
          roster={groupRoster} refreshRoster={refreshRoster} dismissComposerPopoverRef={dismissComposerPopoverRef}
          onRoutineChanged={routineChanged} onConnection={connectionChanged} onBusy={busyChanged} />
      ) : (
        <View style={styles.start}>
          {loading ? <ActivityIndicator color={p.ink2} /> : (
            <>
              <BotMark bot={currentBot} members={isGroup ? groupRoster ?? currentBot.members : undefined} dark={dark} size={72} />
              <Text style={[type.largeTitle, { color: p.ink }]}>{currentBot.name}</Text>
              <Text style={[type.small, { color: p.ink2, textAlign: 'center' }]}>
                {sessionError ? sessionError.message : cache?.stale ? '当前显示离线缓存，请恢复网络后重试' : '尚未建立会话'}
              </Text>
              {sessionError ? <Text accessibilityRole="alert" style={[type.small, { color: p.danger }]}>{sessionError.message}</Text> : null}
              <Pressable accessibilityRole="button" accessibilityLabel="开始会话" disabled={starting || cache?.stale === true}
                onPress={() => void start()}
                style={[styles.primary, { backgroundColor: starting || cache?.stale ? p.primaryDisabledBg : p.primaryBg }]}>
                <Text style={[type.button, { color: starting || cache?.stale ? p.primaryDisabledInk : p.primaryInk }]}>{starting ? '正在开始…' : '开始会话'}</Text>
              </Pressable>
              {cache?.stale ? <Pressable accessibilityRole="button" accessibilityLabel="重新读取" onPress={() => void load()}>
                <Text style={[type.small, { color: p.accent }]}>重新读取</Text>
              </Pressable> : null}
            </>
          )}
        </View>
      )}

      {/* Properties bottom sheet sits under the member manager so "管理成员" opens on top and closing
          returns to the sheet. Both render as overlays so ChatView stays mounted beneath. */}
      {showProperties ? (
        <BotPropertiesScreen owner={owner} bot={currentBot} revision={revision} routineVersion={routineVersion}
          connection={effectiveConnection} blocked={blocked || cache?.stale === true} chatStale={effectiveConnection.stale}
          activeBusy={activeBusy} members={groupRoster} membersLoading={groupRosterLoading}
          onOpenMembers={isGroup ? () => { Keyboard.dismiss(); setShowMembers(true); } : undefined}
          onArchived={onArchived} onClose={() => setShowProperties(false)} />
      ) : null}
      {showMembers && currentBot.kind === 'group' ? (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: p.sidebar }]}>
          <GroupMembersScreen owner={owner} bot={currentBot} revision={revision}
            onClose={() => setShowMembers(false)} onUpdated={updated => setCurrentBot(updated)}
            onBusyChange={setMembersBusy} />
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}

function ChatView({ owner, bot, session, revision, blocked, cache, welcomeError, recovering, onWelcome, onRotated, onRecover, onArchived,
  roster, refreshRoster, dismissComposerPopoverRef, onRoutineChanged, onConnection, onBusy }: {
  owner: BusinessOwner;
  bot: Bot;
  session: Session;
  revision: string;
  blocked: boolean;
  cache: CacheInfo | null;
  welcomeError: ErrorPayload | null;
  recovering: boolean;
  onWelcome: (welcome: Welcome) => void;
  onRotated: (newSessionId: string) => void;
  onRecover: (retry: boolean) => Promise<boolean>;
  onArchived: (botId: string) => void;
  /** Authoritative group roster owned by ChatScreen; null until it loads. */
  roster: GroupMember[] | null;
  refreshRoster: () => void;
  dismissComposerPopoverRef: MutableRefObject<(() => boolean) | null>;
  onRoutineChanged: () => void;
  onConnection: (state: ChatConnectionState) => void;
  onBusy: (busy: boolean) => void;
}) {
  const { p, status } = useTheme();
  // Attachment sending ships on Android only; iOS keeps the text composer and its permission surface.
  const picker = useMemo(() => Platform.OS === 'android' ? createAndroidAttachmentPicker() : null, []);
  useEffect(() => {
    if (picker) void picker.cleanupOrphans();
  }, [picker]);
  const chat = useChatSession(owner, session, revision, blocked, onWelcome, onRotated, picker, onRoutineChanged);
  const state = chat.state;
  const isGroup = bot.kind === 'group';
  const candidates: MentionCandidate[] = roster
    ? roster.map(member => ({ botId: member.botId, name: member.name ?? member.botId, avatar: member.avatar, archived: member.archived }))
    : (bot.members ?? []).filter(member => member.state !== 'unknown')
      .map(member => ({ botId: member.botId, name: member.name ?? member.botId, avatar: member.avatar, archived: member.state === 'archived' }));
  const welcome = state.welcome ?? session.welcome;
  const welcomeBlocked = welcome !== undefined && ['pending', 'unknown'].includes(welcome.status);
  const busy = state.submitting || state.turnPending || state.status === 'running';
  const ready = state.connection === 'ready' && !blocked && !welcomeBlocked
    && state.status !== 'unavailable' && !state.readOnly;
  const connection = {
    loading: '正在读取历史', syncing: '正在同步会话状态', ready: '云端已连接',
    reconnecting: '连接中断，正在重新同步', error: '连接不可用',
  }[state.connection];
  useEffect(() => {
    const stale = state.cache?.stale === true || cache?.stale === true;
    const tone: ChatConnectionState['tone'] = state.connection === 'error' ? 'danger'
      : stale || state.connection === 'reconnecting' ? 'warning' : state.connection === 'ready' ? 'success' : 'neutral';
    onConnection({ tone, text: stale ? '离线缓存' : connection, stale });
  }, [state.connection, connection, state.cache?.stale, cache?.stale, onConnection]);
  useEffect(() => { onBusy(busy || state.canceling); }, [busy, state.canceling, onBusy]);

  useEffect(() => {
    if (state.connection !== 'error' || !state.error) return;
    if (state.error.code === 'BOT_ARCHIVED' || state.error.code === 'SESSION_UNAVAILABLE') onArchived(bot.id);
  }, [state.connection, state.error, bot.id, onArchived]);

  const welcomeStatus = session.welcome?.status;
  const welcomeMessageId = session.welcome?.messageId;
  useEffect(() => {
    // Only a definitive sent state is pushed back; pending/unknown must not
    // regress the stream-derived welcome or unlock sending prematurely.
    if (session.welcome?.status === 'sent') chat.confirmWelcome(session.welcome);
  }, [welcomeStatus, welcomeMessageId]);

  // Aligned with Web/Desktop: never show a permanent "云端已连接" strip in normal connected state.
  // Surface a concise banner only when offline/reconnecting/loading/error or during group generation.
  const stale = state.readOnly || cache?.stale === true;
  const showBanner = state.connection !== 'ready' || stale || (isGroup && busy);
  const bannerLabel = stale && state.connection === 'ready'
    ? '离线缓存 · 只读'
    : state.connection === 'ready' && isGroup && busy
      ? '成员回复中…'
      : `${connection}${isGroup && busy ? ' · 成员回复中…' : ''}${stale ? ' · 离线缓存只读' : ''}`;

  return (
    <View style={{ flex: 1 }}>
      {showBanner ? (
        <View style={[styles.status, {
          backgroundColor: state.connection === 'error' ? status.danger.background
            : stale || state.connection === 'reconnecting' ? status.warning.background : p.hover,
          borderColor: state.connection === 'error' ? status.danger.border
            : stale || state.connection === 'reconnecting' ? status.warning.border : p.line,
        }]}>
          <Text style={[type.caption, {
            color: state.connection === 'error' ? status.danger.text
              : stale || state.connection === 'reconnecting' ? status.warning.text : p.ink2,
          }]}>
            {bannerLabel}
          </Text>
          {state.error && state.connection !== 'ready' ? (
            <Pressable accessibilityRole="button" accessibilityLabel="同步历史与状态" onPress={chat.resync}>
              <Text style={[type.caption, { color: p.accent }]}>同步历史与状态</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {state.error ? (
        <Text accessibilityRole="alert" style={[type.small, { color: p.danger, paddingHorizontal: 16, paddingBottom: 4 }]}>
          {state.error.message}
        </Text>
      ) : null}

      {welcomeBlocked ? (
        <View style={[styles.recovery, { backgroundColor: p.card, borderColor: welcomeError || welcome?.status === 'unknown' ? status.danger.border : status.warning.border }]}>
          <Text accessibilityRole="alert" style={[type.small, { color: p.danger }]}>
            {welcomeError?.message ?? (welcome?.status === 'unknown'
              ? '欢迎引导发送结果待确认；核对云端历史前不能发送消息，不会重复发送引导。'
              : '欢迎引导尚未完成，恢复初始化后才能发送消息。')}
          </Text>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Pressable accessibilityRole="button" accessibilityLabel="重试欢迎初始化" disabled={recovering || blocked || state.readOnly}
              onPress={() => void onRecover(true).then(ok => { if (ok) chat.resync(); })}
              style={[styles.smallButton, { borderColor: p.line2, opacity: recovering || blocked ? 0.35 : 1 }]}>
              <Text style={[type.small, { color: p.ink }]}>重试欢迎初始化</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="核对欢迎状态" disabled={recovering || blocked || state.readOnly}
              onPress={() => void onRecover(false).then(ok => { if (ok) chat.resync(); })}
              style={[styles.smallButton, { borderColor: p.line2, opacity: recovering || blocked ? 0.35 : 1 }]}>
              <Text style={[type.small, { color: p.ink }]}>核对欢迎状态</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      <MessageList messages={state.messages} nextPage={state.nextPage} groupBotId={isGroup ? bot.id : undefined}
        onLoadOlder={page => { if (page === state.nextPage) void chat.loadOlder(); }} />

      <Composer draft={state.draft} onDraft={chat.setDraft} onSend={(_text, mentions) => chat.send(mentions)} onCancel={chat.cancel}
        ready={ready} busy={busy} canceling={state.canceling}
        mentionCandidates={isGroup ? candidates : undefined} onMentionOpen={isGroup ? refreshRoster : undefined}
        attachments={picker ? chat.state.attachments : undefined} attachError={picker ? chat.state.attachError : undefined}
        picking={picker ? chat.state.picking : undefined}
        onPickImage={picker ? chat.pickImage : undefined} onPickFile={picker ? chat.pickFile : undefined}
        onRemoveAttachment={picker ? chat.removeAttachment : undefined}
        dismissPopoverRef={dismissComposerPopoverRef} />
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingBottom: 4 },
  back: { minWidth: layout.touchTarget, minHeight: layout.touchTarget, justifyContent: 'center', alignItems: 'center' },
  pillSlot: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  // Touch area keeps ≥48dp while the visible capsule stays compact (40dp) and dead-center.
  pillHit: { minHeight: layout.touchTarget, maxWidth: '100%', justifyContent: 'center', alignItems: 'center' },
  pill: {
    height: 40, maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingLeft: 8, paddingRight: 12, borderRadius: radius.pill, borderWidth: 1,
  },
  kindBadge: { paddingHorizontal: 6, paddingVertical: 1, borderRadius: radius.pill, overflow: 'hidden' },
  start: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, paddingHorizontal: 28 },
  primary: { minHeight: 48, minWidth: 160, borderRadius: radius.card, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18 },
  status: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginHorizontal: 16, marginBottom: 6, paddingHorizontal: 12, paddingVertical: 6,
    borderRadius: radius.control, borderWidth: 1,
  },
  recovery: { marginHorizontal: 12, marginBottom: 6, padding: 12, gap: 10, borderRadius: radius.card, borderWidth: 1 },
  smallButton: { minHeight: layout.touchTarget, paddingHorizontal: 12, borderRadius: radius.control, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
});