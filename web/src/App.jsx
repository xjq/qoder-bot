import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { apiRequest } from './api.js';
import { useChatSession } from './useChatSession.js';
import { mergeWelcome } from './chat-state.js';
import { relativeSyncTime } from './sync-time.js';
import { SidebarIcon, ChevronRightIcon } from './dsbot-ui/icons.jsx';
import { EntityAvatar } from './components/GroupAvatar.jsx';
import { BotSidebar } from './components/BotSidebar.jsx';
import { BotPropertiesPanel } from './components/BotPropertiesPanel.jsx';
import { WorkspaceMascot } from './components/WorkspaceMascot.jsx';
import { ConfigDialog } from './components/ConfigDialog.jsx';
import { UpdateDialog } from './components/UpdateDialog.jsx';
import { CreateBotDialog } from './components/CreateBotDialog.jsx';
import { CreateGroupDialog } from './components/CreateGroupDialog.jsx';
import { GroupMembersDialog } from './components/GroupMembersDialog.jsx';
import { McpMarketplaceDialog } from './components/McpMarketplaceDialog.jsx';
import { useMcpMarketplace, MCP_SERVICE_ID } from './useMcpMarketplace.js';
import { DeleteBotDialog } from './components/DeleteBotDialog.jsx';
import { MoveBotDialog } from './components/MoveBotDialog.jsx';
import { useBotGroups } from './useBotGroups.js';
import { useBotRename } from './useBotRename.js';
import { useGroupMembers } from './useGroupMembers.js';
import { useBotProperties } from './useBotProperties.js';
import { SessionStart } from './components/SessionStart.jsx';
import { MessageList } from './components/MessageList.jsx';
import { Composer } from './components/Composer.jsx';
import { makeAttachment, releaseAttachment, attachmentsError } from './attachments.js';
import { previewFromMessages } from './preview.js';

const mergeBots = (before, after) => [...new Map([...before, ...after].map(bot => [bot.id, bot])).values()];
const backendError = error => error.status === 404 ? { ...error, message: '后端接口不可用，请检查服务及 /api 代理' } : error;

// 窄窗口（≤768 CSS px，与冻结 frame.css 的抽屉断点一致）下侧栏改为浮层抽屉。
const NARROW_QUERY = '(max-width: 768px)';
const COMPACT_PROPS_QUERY = '(max-width: 1024px)';
function createMediaStore(query) {
  let list = null;
  const read = () => (list ??= globalThis.matchMedia?.(query) ?? null)?.matches ?? false;
  return function useMedia() {
    const subscribe = useCallback(callback => {
      const target = (list ??= globalThis.matchMedia?.(query) ?? null);
      if (!target?.addEventListener) return undefined;
      target.addEventListener('change', callback);
      return () => target.removeEventListener('change', callback);
    }, []);
    return useSyncExternalStore(subscribe, read, () => false);
  };
}
const useNarrow = createMediaStore(NARROW_QUERY);
const useCompactProps = createMediaStore(COMPACT_PROPS_QUERY);

function WelcomeRecovery({ status, error, busy, blocked, onRecover }) {
  const canRetry = status !== 'unknown' && !error?.code?.endsWith('OUTCOME_UNKNOWN');
  return <div className="qb-chat-error"><p className="qb-note" role={error ? 'alert' : 'status'}>{error
    ? `Bot已创建，欢迎初始化未完成：${error.message}`
    : status === 'unknown' ? '欢迎引导发送结果待确认；核对云端历史前不能发送消息，不会重复发送引导。' : '欢迎引导尚未完成，恢复初始化后才能发送消息。'}</p>
    <button type="button" className="qb-secondary" disabled={busy || blocked} onClick={() => void onRecover(canRetry)}>{busy ? '正在恢复欢迎状态' : canRetry ? '重试欢迎初始化' : '核对欢迎状态'}</button>
  </div>;
}

function ChatView({ session, revision, bot, onError, onBusy, onPreview, onConnection, onRoutineChanged, onBotMessageResult, onViewBot, blocked, initializationError, recovering, onRecover, onWelcome, onRotated, restoreDraft, onRestoreDone, members, onOpenMcp = null }) {
  const chat = useChatSession(session, revision, blocked, {
    onRotated: newSessionId => onRotated?.(newSessionId, chat.draft), restoreDraft, onRestoreDone, onRoutineChanged, onBotMessageResult,
  });
  const busy = chat.submitting || chat.turnPending || chat.status === 'running';
  const welcome = chat.welcome || session.welcome;
  const welcomeBlocked = ['pending', 'unknown'].includes(welcome?.status);
  // Streaming bubbles are skipped, so SSE deltas never change the derived preview; it advances
  // only when a message is confirmed (history/timeline load, send.accepted, complete, cancel final).
  const preview = previewFromMessages(chat.messages, welcome?.status === 'sent' ? welcome.messageId : null);
  useEffect(() => { if (chat.welcome) onWelcome(bot.id, session.id, chat.welcome, revision); }, [bot.id, session.id, chat.welcome, revision, onWelcome]);
  useEffect(() => { onBusy(session.id, busy || chat.canceling); }, [session.id, busy, chat.canceling, onBusy]);
  useEffect(() => { onPreview(bot.id, preview); }, [bot.id, preview, onPreview]);
  useEffect(() => { if (chat.error) onError(chat.error, revision); }, [chat.error, revision, onError]);
  const connection = { loading: '正在读取历史', syncing: '正在同步会话状态', ready: '云端已连接', reconnecting: '连接中断，正在重新同步', error: '连接不可用' }[chat.connection];
  const stale = chat.cache?.stale === true;
  useEffect(() => {
    const tone = chat.connection === 'error' ? 'danger' : stale || chat.connection === 'reconnecting' ? 'warning' : chat.connection === 'ready' ? 'success' : 'neutral';
    onConnection?.({ tone, text: stale ? '离线缓存' : connection, stale });
  }, [chat.connection, connection, stale, onConnection]);
  return <>
    {stale && <p className="qb-note qb-chat-stale" role="status">当前为离线缓存 · {chat.cache.syncedAt ? <>上次同步：<time dateTime={chat.cache.syncedAt} title={chat.cache.syncedAt}>{relativeSyncTime(chat.cache.syncedAt)}</time></> : '尚未同步'}</p>}
    {bot.kind === 'group' && !members?.length && <p className="qb-note qb-group-note" role="status">群成员名录暂不可用，可直接发送由群聊自动择员。</p>}
    {chat.error?.code === 'GROUP_NO_MEMBER_REPLY'
      ? <p className="qb-note qb-group-notice" role="status">{chat.error.message}</p>
      : chat.error && <div className="qb-chat-error"><p role="alert" className="qb-error">{chat.error.message}</p><button type="button" className="qb-secondary" onClick={() => void chat.resync()}>同步历史与状态</button></div>}
    {welcomeBlocked && <WelcomeRecovery status={welcome.status} error={initializationError} busy={recovering} blocked={blocked || chat.cache?.stale || chat.status === 'unavailable'} onRecover={async retry => {
      const result = await onRecover(retry);
      if (!result) return;
      if (retry && result.initializationError && result.session?.welcome?.status === 'pending') chat.confirmWelcome(result.session.welcome);
      await chat.resync();
    }} />}
    <div className="dsb-chat qb-page"><MessageList messages={chat.messages} nextPage={chat.nextPage} onLoadOlder={chat.loadOlder} mcpActivities={chat.mcpActivities} onOpenMcp={onOpenMcp} relayResults={chat.relayResults} onViewBot={onViewBot} onCheckRelay={chat.checkRelay} /><Composer draft={chat.draft} onDraft={chat.setDraft} members={members || []} mentions={chat.mentions} onMentions={chat.setMentions} onSend={chat.send} onCancel={chat.cancel} ready={chat.connection === 'ready' && !blocked && !welcomeBlocked && !recovering && chat.status !== 'unavailable'} busy={busy} canceling={chat.canceling} attachments={chat.attachments} onAttach={files => chat.setAttachments([...chat.attachments, ...files.map(makeAttachment)])} onRemoveAttachment={id => { const target = chat.attachments.find(attachment => attachment.id === id); if (target) releaseAttachment(target); chat.setAttachments(chat.attachments.filter(attachment => attachment.id !== id)); }} attachError={attachmentsError(chat.attachments)} /></div>
  </>;
}

export default function App() {
  const [config, setConfig] = useState(null);
  const configRef = useRef(null);
  const configGeneration = useRef(0);
  const configController = useRef(null);
  const [configError, setConfigError] = useState(null);
  const [configBusy, setConfigBusy] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const [showUpdate, setShowUpdate] = useState(false);
  const [disconnectedNotice, setDisconnectedNotice] = useState(false);
  const [bots, setBots] = useState([]);
  const botsRef = useRef(bots);
  botsRef.current = bots;
  // Issue #148: Bots that just received a message relayed on the user's behalf from this view.
  // Local to this tab and revision; cleared when the Bot is opened.
  const [unreadBotIds, setUnreadBotIds] = useState(() => new Set());
  const [previews, setPreviews] = useState({});
  const [selectedPreview, setSelectedPreview] = useState(null);
  const [nextPage, setNextPage] = useState(null);
  const [listError, setListError] = useState(null);
  const [listLoading, setListLoading] = useState(false);
  const [listCache, setListCache] = useState(null);
  const listEpoch = useRef(0);
  const listController = useRef(null);
  const [listRefresh, setListRefresh] = useState(0);
  const [selected, setSelected] = useState(null);
  const selectedRef = useRef(null);
  const [session, setSession] = useState(null);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const [initializations, setInitializations] = useState({});
  const initializationsRef = useRef(initializations);
  initializationsRef.current = initializations;
  const [sessionLoading, setSessionLoading] = useState(false);
  const [sessionStarting, setSessionStarting] = useState(false);
  const [sessionError, setSessionError] = useState(null);
  const [sessionStale, setSessionStale] = useState(false);
  const [sessionCache, setSessionCache] = useState(null);
  const [sessionRefresh, setSessionRefresh] = useState(0);
  // C025: the draft survives the rotation remount; the ref is consumed once by the new ChatView.
  const rotatedDraftRef = useRef(null);
  const sessionRotated = useCallback((newSessionId, draft) => {
    rotatedDraftRef.current = draft ?? '';
    setSessionRefresh(value => value + 1);
  }, []);
  const restoreDone = useCallback(() => { rotatedDraftRef.current = null; }, []);
  const sessionEpoch = useRef(0);
  const sessionController = useRef(null);
  const sessionGuard = useRef(false);
  const [activeBusy, setActiveBusy] = useState(false);
  const [environmentError, setEnvironmentError] = useState(null);
  const [showCreate, setShowCreate] = useState(false);
  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [groupRoster, setGroupRoster] = useState(null);
  // #134: rosters already read, keyed by group id, feed the member collage of every group on
  // screen. Kept only for the current revision: a config change drops the whole map.
  const [groupRosters, setGroupRosters] = useState({});
  const [groupRosterLoading, setGroupRosterLoading] = useState(false);
  const [rosterRefresh, setRosterRefresh] = useState(0);
  const rosterEpoch = useRef(0);
  const rosterController = useRef(null);
  const [propsOpen, setPropsOpen] = useState(false);
  const propsOpener = useRef(null);
  const [routineVersion, setRoutineVersion] = useState(0);
  const [chatConnection, setChatConnection] = useState(null);
  // Issue #149: the MCP market exists only in the browser server edition (the desktop shell has
  // no bridge for it and must never fall back to the HTTP BFF).
  const mcpSupported = globalThis.qoderbot === undefined;
  const [showMcp, setShowMcp] = useState(false);
  const [mcpRefresh, setMcpRefresh] = useState(0);
  const [mcpPanelError, setMcpPanelError] = useState(null);
  const [mcpPanelNotice, setMcpPanelNotice] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [deleteError, setDeleteError] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deletePendingId, setDeletePendingId] = useState(null);
  const deleteGuard = useRef(false);
  const [blockedIds, setBlockedIds] = useState([]);
  const blockedIdsRef = useRef(blockedIds);
  blockedIdsRef.current = blockedIds;
  const metadataBlockedIdsRef = useRef([]);
  const renamePendingIdsRef = useRef([]);
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const sidebarOpener = useRef(null);
  const narrow = useNarrow();
  const compactProps = useCompactProps();
  const [bootRefresh, setBootRefresh] = useState(0);
  const alive = useRef(true);

  const select = useCallback(bot => {
    if (bot && selectedRef.current?.id === bot.id) return;
    sessionController.current?.abort(); sessionEpoch.current++;
    selectedRef.current = bot; sessionRef.current = null; sessionGuard.current = false; setSessionStarting(false); setSelected(bot); setSession(null); setSessionError(null); setActiveBusy(false); setSessionStale(false); setSessionCache(null); setSelectedPreview(null); setChatConnection(null);
    if (bot) setUnreadBotIds(before => before.has(bot.id) ? new Set([...before].filter(id => id !== bot.id)) : before);
    if (!bot) setPropsOpen(false);
  }, []);
  const activate = useCallback(value => {
    const previous = configRef.current;
    if (previous && previous.revision === value.revision && previous.configured === value.configured) {
      configRef.current = value; setConfig(value);
      return;
    }
    listController.current?.abort(); sessionController.current?.abort(); listEpoch.current++; sessionEpoch.current++;
    configRef.current = value; setConfig(value); setBots([]); botsRef.current = []; setPreviews({}); setNextPage(null); setUnreadBotIds(new Set()); select(null);
    setShowConfig(false); setShowUpdate(false); setDisconnectedNotice(false);
    setShowCreate(false); setShowCreateGroup(false); setShowMcp(false); setMcpPanelError(null); setDeleting(null); setDeletePendingId(null); setBlockedIds([]); setListError(null); setListCache(null);
    initializationsRef.current = {}; setInitializations({}); setGroupRosters({});
  }, [select]);
  const reconcileConfig = useCallback(async () => {
    const generation = ++configGeneration.current;
    try {
      const value = await apiRequest('/api/config');
      if (alive.current && generation === configGeneration.current) activate(value);
    } catch (error) {
      if (alive.current && generation === configGeneration.current) setConfigError(backendError(error));
    }
  }, [activate]);
  const businessError = useCallback((error, revision) => {
    if (revision !== configRef.current?.revision) return;
    if (error.status === 401 || error.code === 'CONFIG_CHANGED') {
      activate({ configured: false, revision: null, sync: { status: 'none', lastSyncedAt: null } });
      setConfigError(error);
      void reconcileConfig();
    }
  }, [activate, reconcileConfig]);

  useEffect(() => {
    alive.current = true;
    const controller = new AbortController();
    const generation = ++configGeneration.current;
    apiRequest('/api/config', { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(125000)]) }).then(value => {
      if (!controller.signal.aborted && generation === configGeneration.current) { setConfigError(null); activate(value); }
    }).catch(error => { if (!controller.signal.aborted && generation === configGeneration.current) { setConfigError(backendError(error)); setConfig({ configured: false }); } });
    return () => { alive.current = false; controller.abort(); configController.current?.abort(); };
  }, [activate, bootRefresh]);

  useEffect(() => {
    if (!config?.configured) return;
    const controller = new AbortController();
    const revision = config.revision;
    setEnvironmentError(null);
    apiRequest('/api/environment/default', { method: 'POST', body: {}, revision, signal: controller.signal }).catch(error => {
      if (!controller.signal.aborted && configRef.current?.revision === revision) { setEnvironmentError(error); businessError(error, revision); }
    });
    return () => controller.abort();
  }, [config?.revision, config?.configured, businessError]);

  useEffect(() => {
    if (!config?.configured) return;
    const controller = new AbortController(); listController.current = controller;
    const epoch = ++listEpoch.current; const revision = config.revision;
    setListLoading(true); setListError(null);
    apiRequest('/api/bots', { revision, signal: controller.signal }).then(page => {
      if (epoch !== listEpoch.current || controller.signal.aborted || configRef.current?.revision !== revision) return;
      setBots(before => mergeBots(page.items, before.filter(bot => metadataBlockedIdsRef.current.includes(bot.id)))); setPreviews(page.previews || {}); setNextPage(page.nextPage); setListCache(page.cache || null);
      if (page.cache?.stale) setListError({ message: '显示离线缓存，请恢复网络后刷新' });
    }).catch(error => {
      if (epoch === listEpoch.current && !controller.signal.aborted) { setListError(error); businessError(error, revision); }
    }).finally(() => { if (epoch === listEpoch.current) setListLoading(false); });
    return () => controller.abort();
  }, [config?.revision, config?.configured, listRefresh, businessError]);

  const applySessionResult = useCallback((botId, value, confirmed = false) => {
    if (value.session) {
      const previous = sessionRef.current;
      const next = previous?.id === value.session.id
        ? { ...value.session, welcome: mergeWelcome(previous.welcome, value.session.welcome, confirmed) } : value.session;
      sessionRef.current = next; setSession(next);
    }
    if (value.initializationError || initializationsRef.current[botId] || value.session?.welcome) {
      const entry = { error: value.session?.welcome?.status === 'sent' ? null : value.initializationError || initializationsRef.current[botId]?.error || null };
      initializationsRef.current = { ...initializationsRef.current, [botId]: entry };
      setInitializations(initializationsRef.current);
    }
  }, []);
  const welcomeChanged = useCallback((botId, sessionId, welcome, revision) => {
    const previous = sessionRef.current;
    if (configRef.current?.revision !== revision || selectedRef.current?.id !== botId || previous?.id !== sessionId) return;
    const next = mergeWelcome(previous.welcome, welcome);
    if (JSON.stringify(previous.welcome) !== JSON.stringify(next)) {
      sessionRef.current = { ...previous, welcome: next }; setSession(sessionRef.current);
    }
    if (welcome.status === 'sent' && initializationsRef.current[botId]?.error) {
      initializationsRef.current = { ...initializationsRef.current, [botId]: { error: null } }; setInitializations(initializationsRef.current);
    }
  }, []);

  useEffect(() => {
    if (!selected || !config?.configured) return;
    const controller = new AbortController(); sessionController.current = controller;
    const epoch = ++sessionEpoch.current; const revision = config.revision;
    setSessionLoading(true); setSessionError(null);
    apiRequest(`/api/bots/${encodeURIComponent(selected.id)}/session`, { revision, signal: controller.signal }).then(value => {
      if (epoch !== sessionEpoch.current || controller.signal.aborted || configRef.current?.revision !== revision) return;
      applySessionResult(selected.id, value); setSessionStale(value.cache?.stale === true); setSessionCache(value.cache || null);
    }).catch(error => {
      if (epoch === sessionEpoch.current && !controller.signal.aborted) { setSessionError(error); businessError(error, revision); }
    }).finally(() => { if (epoch === sessionEpoch.current) setSessionLoading(false); });
    return () => controller.abort();
  }, [selected?.id, config?.revision, config?.configured, sessionRefresh, businessError, applySessionResult]);

  // C161: the authoritative roster (GET members) feeds the @ picker; the list projection is
  // only a summary. Read-only, revision/epoch guarded, and refreshed after a member write.
  useEffect(() => {
    rosterController.current?.abort();
    const epoch = ++rosterEpoch.current;
    setGroupRoster(null);
    if (!selected || selected.kind !== 'group' || !config?.configured) { setGroupRosterLoading(false); return undefined; }
    const controller = new AbortController(); rosterController.current = controller;
    const revision = config.revision;
    setGroupRosterLoading(true);
    apiRequest(`/api/bots/${encodeURIComponent(selected.id)}/members`, { revision, signal: controller.signal }).then(value => {
      if (epoch !== rosterEpoch.current || controller.signal.aborted || configRef.current?.revision !== revision) return;
      if (Array.isArray(value?.members)) { setGroupRoster(value.members); setGroupRosters(before => ({ ...before, [selected.id]: value.members })); }
    }).catch(error => {
      if (epoch === rosterEpoch.current && !controller.signal.aborted) businessError(error, revision);
    }).finally(() => {
      if (epoch === rosterEpoch.current && !controller.signal.aborted) setGroupRosterLoading(false);
    });
    return () => controller.abort();
  }, [selected?.id, selected?.kind, config?.revision, config?.configured, rosterRefresh, businessError]);

  useEffect(() => {
    if (!import.meta.env.DEV || import.meta.env.MODE !== 'mock') return;
    const reset = () => setBootRefresh(value => value + 1);
    window.addEventListener('qoderbot:mock-reset', reset);
    return () => window.removeEventListener('qoderbot:mock-reset', reset);
  }, []);

  const saveConfig = async pat => {
    if (configBusy) return false;
    const generation = ++configGeneration.current;
    configController.current?.abort(); const controller = new AbortController(); configController.current = controller;
    const timeout = setTimeout(() => controller.abort(), 125000);
    setConfigBusy(true); setConfigError(null); setDisconnectedNotice(false);
    try {
      const value = await apiRequest('/api/config', { method: 'POST', body: { pat }, signal: controller.signal });
      if (!alive.current || generation !== configGeneration.current) return false;
      activate(value); setShowConfig(false); return true;
    } catch (error) {
      if (alive.current && generation === configGeneration.current) {
        setConfigError(backendError(error));
        if (error.code === 'CONFIG_CHANGED' || !error.status || error.name === 'AbortError' || (error.status >= 200 && error.status < 300)) { activate({ configured: false }); await reconcileConfig(); }
      }
      return false;
    } finally { clearTimeout(timeout); if (alive.current) setConfigBusy(false); }
  };
  const disconnect = async () => {
    const generation = ++configGeneration.current;
    configController.current?.abort(); setConfigBusy(true); setConfigError(null);
    try {
      await apiRequest('/api/config', { method: 'DELETE' });
      if (alive.current && generation === configGeneration.current) { activate({ configured: false }); setShowConfig(false); await reconcileConfig(); if (alive.current) setDisconnectedNotice(true); }
    } catch (error) {
      if (alive.current && generation === configGeneration.current) { activate({ configured: false }); setConfigError(error); await reconcileConfig(); }
    } finally { if (alive.current) setConfigBusy(false); }
  };
  const loadMore = async () => {
    if (listLoading || !nextPage) return;
    const epoch = ++listEpoch.current; const revision = config.revision;
    setListLoading(true);
    try {
      const page = await apiRequest(`/api/bots?page=${encodeURIComponent(nextPage)}`, { revision });
      if (alive.current && epoch === listEpoch.current && configRef.current?.revision === revision) { setBots(before => mergeBots(mergeBots(before, page.items), before.filter(bot => metadataBlockedIdsRef.current.includes(bot.id)))); setPreviews(before => ({ ...before, ...(page.previews || {}) })); setNextPage(page.nextPage); setListCache(page.cache || null); }
    } catch (error) { if (epoch === listEpoch.current) { setListError(error); businessError(error, revision); } }
    finally { if (epoch === listEpoch.current) setListLoading(false); }
  };
  const startSession = async () => {
    if (sessionGuard.current || sessionLoading || sessionStale || environmentError || initializationsRef.current[selected?.id] || !selected || !configRef.current?.configured || selectedRef.current?.id !== selected.id || blockedIdsRef.current.includes(selected.id) || deleting?.id === selected.id || sessionController.current?.signal.aborted !== false) return;
    const target = selected.id; const revision = config.revision; const epoch = sessionEpoch.current;
    sessionGuard.current = true; setSessionStarting(true); setSessionError(null);
    try {
      const response = await apiRequest(`/api/bots/${encodeURIComponent(target)}/session`, { method: 'POST', body: {}, revision, signal: sessionController.current.signal });
      if (alive.current && epoch === sessionEpoch.current && configRef.current?.revision === revision) applySessionResult(target, response);
    } catch (error) { if (epoch === sessionEpoch.current) { setSessionError(error); businessError(error, revision); } }
    finally { if (epoch === sessionEpoch.current) { sessionGuard.current = false; if (alive.current) setSessionStarting(false); } }
  };
  const recoverInitialization = async retry => {
    const botId = selected?.id;
    const initialization = initializationsRef.current[botId];
    const welcome = sessionRef.current?.welcome;
    if (sessionGuard.current || sessionLoading || !botId || !configRef.current?.configured || configRef.current.revision !== config?.revision || selectedRef.current?.id !== botId || blockedIdsRef.current.includes(botId) || deleting?.id === botId) return false;
    if (retry && (sessionStale || environmentError || welcome?.status === 'unknown' || welcome?.status === 'sent' || initialization?.error?.code?.endsWith('OUTCOME_UNKNOWN'))) return false;
    sessionController.current?.abort();
    const controller = new AbortController(); sessionController.current = controller;
    const epoch = ++sessionEpoch.current; const revision = configRef.current.revision;
    sessionGuard.current = true; setSessionStarting(true);
    try {
      const result = await apiRequest(`/api/bots/${encodeURIComponent(botId)}/session`, { ...(retry ? { method: 'POST', body: {} } : {}), revision, signal: controller.signal });
      if (!alive.current || controller.signal.aborted || epoch !== sessionEpoch.current || configRef.current?.revision !== revision || selectedRef.current?.id !== botId || blockedIdsRef.current.includes(botId)) return false;
      applySessionResult(botId, result, retry && !!result.initializationError && result.session?.welcome?.status === 'pending'); setSessionError(null);
      setSessionStale(result.cache?.stale === true); setSessionCache(result.cache || null);
      return result;
    } catch (error) {
      if (alive.current && !controller.signal.aborted && epoch === sessionEpoch.current && configRef.current?.revision === revision) {
        const unknown = initializationsRef.current[botId]?.error?.code?.endsWith('OUTCOME_UNKNOWN');
        const failure = unknown || (retry && (!error.status || error.code?.endsWith('OUTCOME_UNKNOWN') || error.status >= 500))
          ? { ...error, code: unknown ? initializationsRef.current[botId].error.code : sessionRef.current ? 'SEND_OUTCOME_UNKNOWN' : 'CREATE_OUTCOME_UNKNOWN', message: error.message, retryable: false } : error;
        initializationsRef.current = { ...initializationsRef.current, [botId]: { error: failure } }; setInitializations(initializationsRef.current);
        businessError(error, revision);
      }
      return false;
    } finally { if (epoch === sessionEpoch.current) { sessionGuard.current = false; if (alive.current) setSessionStarting(false); } }
  };
  const checkedBots = (page, revision) => {
    if (!alive.current || configRef.current?.revision !== revision) return;
    listEpoch.current++; listController.current?.abort(); setListLoading(false);
    setBots(before => mergeBots(page.items, before.filter(bot => metadataBlockedIdsRef.current.includes(bot.id))));
    setPreviews(page.previews || {});
    setNextPage(page.nextPage); setListCache(page.cache || null);
    setListError(page.cache?.stale ? { message: '显示离线缓存，请恢复网络后刷新' } : null);
  };
  const created = (bot, cacheWarning, result = {}) => {
    listEpoch.current++; listController.current?.abort(); setListLoading(false);
    setBots(before => [bot, ...before.filter(item => item.id !== bot.id)]); setShowCreate(false); select(bot);
    initializationsRef.current = { ...initializationsRef.current, [bot.id]: { error: result.initializationError || null } };
    setInitializations(initializationsRef.current); applySessionResult(bot.id, result);
    if (cacheWarning) setListError({ message: 'Bot已创建，本地缓存写入失败，请刷新同步' });
  };
  // Group creation returns only {bot}: no Session and no welcome flow, so the new group lands
  // on the explicit SessionStart path instead of the welcome-recovery branch.
  const createdGroup = (bot, cacheWarning) => {
    listEpoch.current++; listController.current?.abort(); setListLoading(false);
    setBots(before => [bot, ...before.filter(item => item.id !== bot.id)]); setShowCreateGroup(false); select(bot);
    if (cacheWarning) setListError({ message: '群聊已创建，本地缓存写入失败，请刷新同步' });
  };
  const deleteBot = async () => {
    if (!deleting || deleteGuard.current || blockedIds.includes(deleting.id) || renamePendingIdsRef.current.includes(deleting.id)) return;
    const target = deleting; const revision = config.revision;
    deleteGuard.current = true; setDeleteBusy(true); setDeletePendingId(target.id); setDeleteError(null);
    try {
      const result = await apiRequest(`/api/bots/${encodeURIComponent(target.id)}`, { method: 'DELETE', body: {}, revision });
      if (!alive.current || configRef.current?.revision !== revision) return;
      if (result?.botId !== target.id || result.archived !== true) throw Object.assign(new Error('归档结果待确认'), { code: 'DELETE_OUTCOME_UNKNOWN', status: 502, retryable: false });
      listEpoch.current++; listController.current?.abort(); setListLoading(false);
      setBots(before => before.filter(bot => bot.id !== target.id));
      if (selectedRef.current?.id === target.id) select(null);
      setDeleting(null);
    } catch (error) {
      if (alive.current && configRef.current?.revision === revision) {
        const resultUnknown = !error.status || error.code === 'DELETE_OUTCOME_UNKNOWN';
        if (resultUnknown) setBlockedIds(before => [...new Set([...before, target.id])]);
        setDeleteError(resultUnknown ? { code: 'DELETE_OUTCOME_UNKNOWN', message: '归档结果待确认，请先核对云端状态', retryable: false } : error); businessError(error, revision);
      }
    } finally { deleteGuard.current = false; if (alive.current) { setDeleteBusy(false); if (configRef.current?.revision === revision) setDeletePendingId(null); } }
  };
  const checkDeletion = async () => {
    if (!deleting || deleteGuard.current) return;
    const target = deleting; const revision = config.revision;
    deleteGuard.current = true; setDeleteBusy(true);
    try {
      const result = await apiRequest(`/api/bots/${encodeURIComponent(target.id)}`, { revision });
      if (!alive.current || configRef.current?.revision !== revision) return;
      if (result.archived) {
        listEpoch.current++; listController.current?.abort(); setListLoading(false);
        setBots(before => before.filter(bot => bot.id !== target.id));
        setBlockedIds(before => before.filter(id => id !== target.id));
        if (selectedRef.current?.id === target.id) select(null);
        setDeleting(null);
      } else setDeleteError({ code: 'DELETE_OUTCOME_UNKNOWN', message: '尚未确认归档，请稍后再次核对；不会自动重发删除', retryable: false });
    } catch (error) {
      if (alive.current && configRef.current?.revision === revision) { setDeleteError({ code: 'DELETE_OUTCOME_UNKNOWN', message: `无法核对归档状态：${error.message}`, retryable: false }); businessError(error, revision); }
    } finally { deleteGuard.current = false; if (alive.current) setDeleteBusy(false); }
  };
  const updateBot = useCallback((bot, cacheWarning) => {
    listEpoch.current++; listController.current?.abort(); setListLoading(false);
    setBots(before => before.map(item => item.id === bot.id ? bot : item));
    if (selectedRef.current?.id === bot.id) { selectedRef.current = bot; setSelected(bot); }
    if (cacheWarning) setListError({ message: 'Bot信息已更新，本地缓存写入失败，请刷新同步' });
  }, []);
  const archivedWhileUpdating = useCallback(id => {
    listEpoch.current++; listController.current?.abort(); setListLoading(false);
    setBots(before => before.filter(bot => bot.id !== id));
    if (selectedRef.current?.id === id) select(null);
  }, [select]);
  const grouping = useBotGroups(config?.configured ? config.revision : null, updateBot, businessError, archivedWhileUpdating);
  // #134: a member write invalidates the cached roster before the collage can read it again.
  const membersUpdated = useCallback((bot, cacheWarning) => { updateBot(bot, cacheWarning); setGroupRosters(before => { const next = { ...before }; delete next[bot.id]; return next; }); setRosterRefresh(value => value + 1); }, [updateBot]);
  const groupMembers = useGroupMembers(config?.configured ? config.revision : null, membersUpdated, businessError, archivedWhileUpdating);
  const renaming = useBotRename(config?.configured ? config.revision : null, updateBot, businessError, archivedWhileUpdating, [...blockedIds, ...grouping.movingIds, ...groupMembers.pendingIds, ...(deleting ? [deleting.id] : []), ...(deletePendingId ? [deletePendingId] : [])]);
  renamePendingIdsRef.current = renaming.pendingIds;
  metadataBlockedIdsRef.current = [...blockedIds, ...grouping.movingIds, ...renaming.pendingIds, ...groupMembers.pendingIds];
  const groups = [...new Map(bots.filter(bot => bot.group).map(bot => [bot.group.id, bot.group])).values()];
  const busyChanged = useCallback((sessionId, busy) => { setActiveBusy(busy); }, []);
  const previewChanged = useCallback((botId, text) => { setSelectedPreview(text ? { botId, text } : null); }, []);
  const connectionChanged = useCallback(info => { setChatConnection(info); }, []);
  const routineChanged = useCallback(() => { setRoutineVersion(value => value + 1); }, []);
  // Issue #148: a relayed message that reached its target marks that Bot unread unless it is the
  // one on screen (its own stream shows the message directly). No extra connection is kept.
  const botMessageResult = useCallback(event => {
    const targetBotId = event?.target?.botId;
    if (event?.status !== 'sent' || !targetBotId || selectedRef.current?.id === targetBotId) return;
    setUnreadBotIds(before => before.has(targetBotId) ? before : new Set([...before, targetBotId]));
  }, []);
  // "查看对话": open the target Bot. One it has not listed yet (list paging unfinished) is read
  // by ID, read-only; an archived one cannot be opened.
  const viewBot = useCallback(async targetBotId => {
    const known = botsRef.current.find(bot => bot.id === targetBotId);
    if (known) { select(known); return; }
    const revision = configRef.current?.revision;
    if (!revision) return;
    try {
      const result = await apiRequest(`/api/bots/${encodeURIComponent(targetBotId)}`, { revision });
      if (!alive.current || configRef.current?.revision !== revision) return;
      if (result?.archived || !result?.bot) { setListError({ message: '该 Bot 已归档，无法查看对话' }); return; }
      setBots(before => mergeBots(before, [result.bot]));
      select(result.bot);
    } catch (error) {
      if (alive.current && configRef.current?.revision === revision) businessError(error, revision);
    }
  }, [select, businessError]);
  // Issue #127: the desktop shell shows the same pill and panel as the browser once its restricted
  // bridge carries every operation the panel needs. A bridge without them keeps the pill hidden,
  // exactly as before; nothing ever falls back to the HTTP BFF.
  const propertiesSupported = globalThis.qoderbot === undefined || [
    'listModels', 'getBotModel', 'updateBotModel', 'checkBotModel',
    'listRoutines', 'pauseRoutine', 'resumeRoutine', 'checkRoutine',
  ].every(name => typeof globalThis.qoderbot[name] === 'function');
  const botProperties = useBotProperties({
    open: propertiesSupported && propsOpen && Boolean(selected),
    bot: selected,
    revision: config?.configured ? config.revision : null,
    routineVersion,
    onBusinessError: businessError,
  });
  const openMembers = bot => { if (bot?.kind === 'group' && !renamePendingIdsRef.current.includes(bot.id)) groupMembers.open(bot); };
  const marketplace = useMcpMarketplace({ revision: config?.configured ? config.revision : null, supported: mcpSupported, onBusinessError: businessError, refreshKey: mcpRefresh });
  const openMcp = useCallback(() => { setMcpPanelError(null); setMcpRefresh(value => value + 1); setShowMcp(true); }, []);
  const closeMcp = useCallback(() => { marketplace.clearPendingEnable(); setShowMcp(false); }, [marketplace.clearPendingEnable]);
  // The Bot panel switch and the market page drive the same state and the same operations.
  const mcpService = marketplace.service;
  const mcpBot = mcpService?.enabledBots?.find(entry => entry.botId === selected?.id) ?? null;
  const mcpPanel = mcpSupported && config?.configured && mcpService && selected && selected.kind !== 'group' ? {
    botName: selected.name,
    connection: mcpService.connection,
    enabled: Boolean(mcpBot),
    sessionSync: mcpBot?.sessionSync ?? null,
    unknown: marketplace.isUnknown(selected.id),
    // Only this Bot's own pending disable counts; another Bot's must not leak into this panel.
    pendingDisable: mcpService.connection.pendingDisableBots?.includes(selected.id) === true,
    busy: marketplace.busy,
    error: mcpPanelError,
    notice: mcpPanelNotice,
    pinnedCount: marketplace.pinnedCount(selected.id),
    onRetrySync: () => mcpPanel.onToggle(Boolean(mcpBot)),
    onToggle: async enabled => {
      setMcpPanelError(null); setMcpPanelNotice(null);
      try {
        if (enabled && mcpService.connection.state !== 'connected') {
          // Unconnected: open the market; after the check passes only this Bot is enabled.
          marketplace.requestEnable(selected.id);
          openMcp();
          return;
        }
        await marketplace.setBot(selected.id, enabled);
      } catch (error) { setMcpPanelError(error); }
    },
    onCheck: async () => {
      setMcpPanelError(null); setMcpPanelNotice(null);
      try {
        const target = marketplace.unknown[selected.id]?.enabled ?? mcpBot != null;
        const value = await marketplace.checkBot(selected.id, target);
        const state = value?.enabled ? '开启' : '关闭';
        // A session found out of sync is reported as such, not as a clean result.
        if (value?.sessionSync === 'unconfirmed') setMcpPanelNotice(`已核对：云端配置已${state}，但旧会话尚未同步，仍可能使用 GitHub 服务。请重试同步。`);
        else if (value?.sessionSync === 'rotation_required') setMcpPanelNotice(`已核对：云端配置已${state}，当前会话尚未生效。请重试同步。`);
        else if (value?.sessionSync === 'rotation_pending') setMcpPanelNotice(`已核对：云端配置已${state}，当前会话将在空闲后自动切换。`);
        else if (!value?.confirmed) setMcpPanelNotice(value?.archived ? '该 Bot 已归档。'
          : `已核对：GitHub 服务当前为${state}。如需更改，请重新操作开关。`);
      } catch (error) { setMcpPanelError(error); }
    },
    onOpenMarketplace: openMcp,
  } : null;
  const closeProps = useCallback(() => { setPropsOpen(false); propsOpener.current?.focus(); }, []);
  const modal = !config?.configured || showConfig || showUpdate || showCreate || showCreateGroup || showMcp || deleting || grouping.moving || groupMembers.managing;
  const effectiveConnection = session && chatConnection
    ? chatConnection
    : sessionStale
      ? { tone: 'warning', text: '离线缓存', stale: true }
      : sessionError
        ? { tone: 'danger', text: '连接不可用', stale: false }
        : sessionLoading
          ? { tone: 'neutral', text: '正在检查会话', stale: false }
          : { tone: 'neutral', text: '尚未建立会话', stale: false };
  const propertiesVisible = Boolean(propertiesSupported && config?.configured && selected && propsOpen);

  // 窄屏抽屉：离开窄屏或选中 Bot 后自动收起；打开时把焦点移入侧栏，Escape、点击遮罩或抽屉内的侧栏按钮关闭并归还焦点。
  // 「打开侧栏」按钮只在抽屉收起后才挂载，所以焦点要等收起渲染完成后再归还，关闭当下它还不存在。
  const returnFocus = useRef(false);
  const closeDrawer = useCallback(() => { returnFocus.current = true; setDrawer(false); }, []);
  useEffect(() => { if (!narrow) setDrawer(false); }, [narrow]);
  useEffect(() => { if (returnFocus.current && narrow && !drawer) { returnFocus.current = false; sidebarOpener.current?.focus(); } }, [narrow, drawer]);
  useEffect(() => { if (selected) setDrawer(false); }, [selected]);
  useEffect(() => { if (narrow && drawer) document.querySelector('.dsb-side .qb-side-top button, .dsb-side .dsb-side-foot button')?.focus(); }, [narrow, drawer]);

  // 窄屏抽屉永远是完整列表：桌面折叠偏好只在宽屏生效，不随 data-rail 带进 228px 抽屉（Issue #152）。
  const rail = collapsed && !narrow;
  if (!config) return <div className="qb-boot" role="status">正在检查并自动恢复连接…</div>;
  return <><main className="dsb-frame" data-rail={rail || undefined} data-drawer-open={narrow && drawer || undefined} data-props-open={propertiesVisible && !compactProps || undefined} inert={modal ? true : undefined} onKeyDown={event => {
    if (event.key === 'Escape' && drawer) { closeDrawer(); }
    else if (event.key === 'Escape' && propertiesVisible) { closeProps(); }
  }}>
    {config.configured && <BotSidebar key={config.revision} bots={bots} unreadIds={[...unreadBotIds]} groupRosters={groupRosters} previews={previews} selectedPreview={selectedPreview} selectedId={selected?.id} renaming={renaming} onMove={(bot, group) => { if (!renamePendingIdsRef.current.includes(bot.id)) void grouping.move(bot, group); }} onOpenMove={bot => { if (!renamePendingIdsRef.current.includes(bot.id)) grouping.open(bot); }} movingIds={grouping.movingIds} onSelect={select} onCreate={() => setShowCreate(true)} onCreateGroup={() => setShowCreateGroup(true)} onOpenMembers={openMembers} membersIds={groupMembers.pendingIds} onDelete={bot => { if (renamePendingIdsRef.current.includes(bot.id)) return; setDeleting(bot); setDeleteError(blockedIds.includes(bot.id) ? { code: 'DELETE_OUTCOME_UNKNOWN', message: '归档结果待确认，请先核对云端状态', retryable: false } : null); }} onHome={() => select(null)} onOpenMcpMarketplace={mcpSupported ? openMcp : undefined} inert={narrow && !drawer ? true : undefined} onUpdatePat={() => { setConfigError(null); setShowConfig(true); }} onCheckUpdate={() => setShowUpdate(true)} onDisconnect={() => void disconnect()} configBusy={configBusy} onToggle={() => { if (narrow) closeDrawer(); else setCollapsed(value => !value); }} collapsed={rail} loading={listLoading} error={listError} cache={listCache} nextPage={nextPage} onLoadMore={loadMore} onRefresh={() => setListRefresh(value => value + 1)} blockedIds={blockedIds} activeBusy={activeBusy} />}
    <section className="dsb-main" aria-label="聊天区域" data-bot-pill={propertiesSupported && selected ? true : undefined}>
      {narrow && !drawer && <button type="button" className="dsb-mobile-menu" aria-label="打开侧栏" ref={sidebarOpener} onClick={() => setDrawer(true)}><SidebarIcon /></button>}
      {narrow && drawer && <button type="button" className="dsb-drawer-scrim" aria-label="关闭侧栏" tabIndex={-1} onClick={closeDrawer} />}
      {propertiesSupported && selected && <div className="qb-chat-head">
        <button type="button" ref={propsOpener} className="qb-bot-pill" aria-expanded={propertiesVisible} aria-controls="qb-bot-properties" aria-label={`${selected.name} 属性`} onClick={() => setPropsOpen(value => !value)}>
          <EntityAvatar bot={selected} members={groupRosters[selected.id] ?? selected.members} bots={bots} size={22} label="" />
          <span className="qb-bot-pill-name">{selected.name}</span>
          {selected.kind === 'group' && <span className="qb-kind-badge">群聊</span>}
          <span className="qb-bot-pill-chev" aria-hidden="true"><ChevronRightIcon /></span>
        </button>
      </div>}
      {environmentError && <p role="alert" className="qb-error qb-environment-error">{environmentError.message}</p>}
      {selected ? session
        ? <ChatView key={`${config.revision}:${session.id}`} session={session} revision={config.revision} bot={selected} onError={businessError} onBusy={busyChanged} onPreview={previewChanged} onConnection={connectionChanged} onRoutineChanged={routineChanged} onBotMessageResult={botMessageResult} onViewBot={viewBot} blocked={blockedIds.includes(selected.id) || deleting?.id === selected.id} initializationError={initializations[selected.id]?.error} recovering={sessionStarting || sessionLoading} onRecover={recoverInitialization} onWelcome={welcomeChanged} onRotated={sessionRotated} restoreDraft={rotatedDraftRef.current} onRestoreDone={restoreDone} members={groupRoster} onOpenMcp={mcpSupported ? openMcp : null} />
        : initializations[selected.id] || selected.welcomeEnabled ? <div className="qb-session-start"><EntityAvatar bot={selected} members={selected.kind === 'group' ? groupRosters[selected.id] ?? selected.members : null} bots={bots} label={`${selected.name}头像`} size={72} /><h2>{selected.name}</h2><WelcomeRecovery status="pending" error={initializations[selected.id]?.error || sessionError || { message: '尚未建立欢迎会话', retryable: true }} busy={sessionStarting || sessionLoading} blocked={sessionStale || !!environmentError || blockedIds.includes(selected.id) || deleting?.id === selected.id} onRecover={recoverInitialization} /></div>
        : <SessionStart bot={selected} members={selected.kind === 'group' ? groupRoster ?? groupRosters[selected.id] ?? selected.members : null} bots={bots} loading={sessionLoading} starting={sessionStarting} error={sessionError} onStart={startSession} onRetry={() => setSessionRefresh(value => value + 1)} cache={sessionCache} stale={sessionStale || !!environmentError} blocked={blockedIds.includes(selected.id) || deleting?.id === selected.id} />
        : <div className="qb-welcome"><WorkspaceMascot /></div>}
    </section>
    {propertiesVisible && compactProps && <button type="button" className="qb-props-scrim" aria-label="关闭属性面板" tabIndex={-1} onClick={closeProps} />}
    {propertiesVisible && <BotPropertiesPanel
      bot={selected}
      connectionState={effectiveConnection}
      blocked={blockedIds.includes(selected.id) || deleting?.id === selected.id}
      chatStale={effectiveConnection.stale === true}
      activeBusy={activeBusy}
      properties={botProperties}
      members={groupRoster}
      bots={bots}
      membersLoading={groupRosterLoading}
      onOpenMembers={openMembers}
      membersDisabled={blockedIds.includes(selected.id) || grouping.movingIds.includes(selected.id) || groupMembers.pendingIds.includes(selected.id) || renaming.pendingIds.includes(selected.id)}
      mcp={mcpPanel}
      onClose={closeProps}
    />}
  </main>
  {(!config.configured || showConfig) && <ConfigDialog key={config.revision || 'unconfigured'} configured={config.configured} disconnectedNotice={disconnectedNotice} onSubmit={saveConfig} onDisconnect={disconnect} onClose={() => setShowConfig(false)} onRetry={!config.configured ? () => { setConfig(null); setConfigError(null); setBootRefresh(value => value + 1); } : undefined} error={configError} busy={configBusy} />}
  {showCreate && config.configured && <CreateBotDialog key={config.revision} revision={config.revision} onCreated={created} onChecked={checkedBots} onClose={() => setShowCreate(false)} onBusinessError={businessError} />}
  {showCreateGroup && config.configured && <CreateGroupDialog key={config.revision} revision={config.revision} bots={bots} nextPage={nextPage} loading={listLoading} onLoadMore={loadMore} onCreated={createdGroup} onChecked={checkedBots} onClose={() => setShowCreateGroup(false)} onBusinessError={businessError} />}
  {groupMembers.managing && config.configured && <GroupMembersDialog key={`${config.revision}:${groupMembers.managing.id}`} bot={groupMembers.managing} roster={groupMembers.roster} rosterLoading={groupMembers.rosterLoading} rosterError={groupMembers.rosterError} bots={bots} nextPage={nextPage} loading={listLoading} onLoadMore={loadMore} onUpdate={groupMembers.update} onCheck={groupMembers.check} onClose={groupMembers.close} onRetryRoster={groupMembers.reload} busy={groupMembers.busy} error={groupMembers.error} unknown={groupMembers.unknown} />}
  {deleting && config.configured && <DeleteBotDialog bot={deleting} busy={deleteBusy} error={deleteError} onConfirm={deleteBot} onCheck={checkDeletion} onClose={() => setDeleting(null)} />}
  {showMcp && config.configured && <McpMarketplaceDialog key={`${config.revision}:${showMcp}`} marketplace={marketplace} bots={bots} nextPage={nextPage} loadingBots={listLoading} onLoadMoreBots={loadMore} initialView={marketplace.pendingEnableBotId ? 'manage' : 'home'} onClose={closeMcp} />}
  {showUpdate && config.configured && globalThis.qoderbot !== undefined && <UpdateDialog onClose={() => setShowUpdate(false)} />}
  {grouping.moving && config.configured && <MoveBotDialog key={`${config.revision}:${grouping.moving.id}`} bot={grouping.moving} groups={groups} onMove={grouping.move} onCheck={grouping.check} onClose={grouping.close} busy={grouping.busy} error={grouping.error} unknown={grouping.unknown} nextPage={nextPage} loading={listLoading} onLoadMore={loadMore} />}
  </>;
}
