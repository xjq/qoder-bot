import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { BusinessOwner } from '../business/owner';
import { createAndroidAttachmentPicker } from '../business/attachment-picker';
import { toUiError } from '../business/errors';
import type { Bot, CacheInfo, ErrorPayload, GroupMember, Session, Welcome } from '../business/types';
import { useChatSession } from '../chat/useChatSession';
import { Composer, type MentionCandidate } from '../components/Composer';
import { MessageList } from '../components/MessageList';
import { ChevronLeftIcon } from '../ui/icons';
import { BotMark } from '../ui/marks';
import { layout, radius, type, useTheme } from '../ui/tokens';
import { GroupMembersScreen } from './GroupMembersScreen';

export interface ChatScreenProps {
  owner: BusinessOwner;
  bot: Bot;
  revision: string;
  blocked: boolean;
  onBack: () => void;
  onArchived: (botId: string) => void;
}

export function ChatScreen({ owner, bot, revision, blocked, onBack, onArchived }: ChatScreenProps) {
  const { dark, p, status } = useTheme();
  const insets = useSafeAreaInsets();
  const [currentBot, setCurrentBot] = useState(bot);
  const [showMembers, setShowMembers] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [sessionError, setSessionError] = useState<ErrorPayload | null>(null);
  const [welcomeError, setWelcomeError] = useState<ErrorPayload | null>(null);
  const [cache, setCache] = useState<CacheInfo | null>(null);
  const epoch = useRef(0);

  useEffect(() => { setCurrentBot(bot); setShowMembers(false); }, [bot]);
  useEffect(() => { setShowMembers(false); }, [revision]);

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
      <View style={[styles.header, { paddingTop: insets.top, minHeight: layout.headerMinHeight + insets.top, borderColor: p.line }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="返回 Bot 列表" onPress={onBack} style={styles.back}>
          <ChevronLeftIcon size={20} color={p.ink2} />
          <Text style={[type.button, { color: p.ink2 }]}>返回</Text>
        </Pressable>
        <View style={styles.title}>
          <BotMark bot={currentBot} dark={dark} size={28} />
          <Text numberOfLines={1} style={[type.headerTitle, { color: p.ink }]}>{currentBot.name}</Text>
        </View>
        {currentBot.kind === 'group' ? (
          <Pressable accessibilityRole="button" accessibilityLabel="群成员管理" onPress={() => { Keyboard.dismiss(); setShowMembers(true); }} style={styles.back}>
            <Text style={[type.button, { color: p.accent }]}>成员</Text>
          </Pressable>
        ) : <View style={styles.back} />}
      </View>

      {session ? (
        <ChatView owner={owner} bot={currentBot} session={session} revision={revision} blocked={blocked || cache?.stale === true}
          cache={cache} welcomeError={welcomeError} recovering={starting}
          onWelcome={welcome => applySession(session, welcome)}
          onRotated={() => void load()}
          onRecover={recover} onArchived={onArchived} />
      ) : (
        <View style={styles.start}>
          {loading ? <ActivityIndicator color={p.ink2} /> : (
            <>
              <BotMark bot={currentBot} dark={dark} size={72} />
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

      {showMembers && currentBot.kind === 'group' ? (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: p.main }]}>
          <GroupMembersScreen owner={owner} bot={currentBot} revision={revision}
            onClose={() => setShowMembers(false)} onUpdated={updated => setCurrentBot(updated)} />
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}

function ChatView({ owner, bot, session, revision, blocked, cache, welcomeError, recovering, onWelcome, onRotated, onRecover, onArchived }: {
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
}) {
  const { p, status } = useTheme();
  // Attachment sending ships on Android only; iOS keeps the text composer and its permission surface.
  const picker = useMemo(() => Platform.OS === 'android' ? createAndroidAttachmentPicker() : null, []);
  useEffect(() => {
    if (picker) void picker.cleanupOrphans();
  }, [picker]);
  const chat = useChatSession(owner, session, revision, blocked, onWelcome, onRotated, picker);
  const state = chat.state;
  const isGroup = bot.kind === 'group';
  const [roster, setRoster] = useState<GroupMember[] | null>(null);
  const refreshRoster = useCallback(() => {
    if (!isGroup) return;
    void owner.getGroupMembers(bot.id).then(result => setRoster(result.data.members)).catch(() => undefined);
  }, [owner, bot.id, isGroup]);
  useEffect(() => { setRoster(null); refreshRoster(); }, [refreshRoster, revision, bot.members]);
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

  return (
    <View style={{ flex: 1 }}>
      <View style={[styles.status, { borderColor: p.line }]}>
        <Text style={[type.caption, { color: p.ink2 }]}>
          {connection}{isGroup && busy ? ' · 成员回复中…' : ''}{state.readOnly || cache?.stale ? ' · 离线缓存只读' : ''}
        </Text>
        {state.error && state.connection !== 'ready' ? (
          <Pressable accessibilityRole="button" accessibilityLabel="同步历史与状态" onPress={chat.resync}>
            <Text style={[type.caption, { color: p.accent }]}>同步历史与状态</Text>
          </Pressable>
        ) : null}
      </View>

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
        onRemoveAttachment={picker ? chat.removeAttachment : undefined} />
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingBottom: 8, borderBottomWidth: 1 },
  back: { minWidth: layout.touchTarget, minHeight: layout.touchTarget, flexDirection: 'row', gap: 2, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 6 },
  title: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  start: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, paddingHorizontal: 28 },
  primary: { minHeight: 48, minWidth: 160, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18 },
  status: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 6, borderBottomWidth: 1 },
  recovery: { marginHorizontal: 12, marginBottom: 6, padding: 12, gap: 10, borderRadius: radius.card, borderWidth: 1 },
  smallButton: { minHeight: layout.touchTarget, paddingHorizontal: 12, borderRadius: radius.control, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
});