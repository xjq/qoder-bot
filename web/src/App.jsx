import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from './api.js';
import { useChatSession } from './useChatSession.js';
import { StackIcon } from './dsbot-ui/icons.jsx';
import { BotAvatar } from './components/BotAvatar.jsx';
import { BotSidebar } from './components/BotSidebar.jsx';
import { ConfigDialog } from './components/ConfigDialog.jsx';
import { CreateBotDialog } from './components/CreateBotDialog.jsx';
import { DeleteBotDialog } from './components/DeleteBotDialog.jsx';
import { MoveBotDialog } from './components/MoveBotDialog.jsx';
import { useBotGroups } from './useBotGroups.js';
import { SessionStart } from './components/SessionStart.jsx';
import { MessageList } from './components/MessageList.jsx';
import { Composer } from './components/Composer.jsx';

const mergeBots = (before, after) => [...new Map([...before, ...after].map(bot => [bot.id, bot])).values()];
const backendError = error => error.status === 404 ? { ...error, message: '后端接口不可用，请检查服务及 /api 代理' } : error;

function ChatView({ session, revision, bot, onError, onBusy, blocked }) {
  const chat = useChatSession(session, revision, blocked);
  const busy = chat.submitting || chat.turnPending || chat.status === 'running';
  useEffect(() => { onBusy(session.id, busy || chat.canceling); }, [session.id, busy, chat.canceling, onBusy]);
  useEffect(() => { if (chat.error) onError(chat.error, revision); }, [chat.error, revision, onError]);
  const connection = { loading: '正在读取历史', syncing: '正在同步会话状态', ready: '云端已连接', reconnecting: '连接中断，正在重新同步', error: '连接不可用' }[chat.connection];
  return <><div className="dsb-head"><div className="bt-head"><div className="bt-pill"><BotAvatar avatar={bot.avatar} size={24} label={`${bot.name}头像`} /><span className="bt-pill-name">{bot.name}</span></div></div></div>
    <div className="qb-chat-status" role="status">{connection}{chat.cache?.stale && ' · 当前为离线缓存'}{chat.cache && <> · {chat.cache.syncedAt ? <>上次同步：<time dateTime={chat.cache.syncedAt}>{chat.cache.syncedAt}</time></> : '尚未同步'}</>}</div>
    {chat.error && <div className="qb-chat-error"><p role="alert" className="qb-error">{chat.error.message}</p><button type="button" className="qb-secondary" onClick={() => void chat.resync()}>同步历史与状态</button></div>}
    <div className="dsb-chat"><MessageList messages={chat.messages} nextPage={chat.nextPage} onLoadOlder={chat.loadOlder} /><Composer draft={chat.draft} onDraft={chat.setDraft} onSend={chat.send} onCancel={chat.cancel} ready={chat.connection === 'ready' && !blocked && chat.status !== 'unavailable'} busy={busy} canceling={chat.canceling} /></div>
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
  const [bots, setBots] = useState([]);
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
  const [sessionLoading, setSessionLoading] = useState(false);
  const [sessionStarting, setSessionStarting] = useState(false);
  const [sessionError, setSessionError] = useState(null);
  const [sessionStale, setSessionStale] = useState(false);
  const [sessionCache, setSessionCache] = useState(null);
  const [sessionRefresh, setSessionRefresh] = useState(0);
  const sessionEpoch = useRef(0);
  const sessionController = useRef(null);
  const sessionGuard = useRef(false);
  const [activeBusy, setActiveBusy] = useState(false);
  const [environmentError, setEnvironmentError] = useState(null);
  const [showCreate, setShowCreate] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const [deleteError, setDeleteError] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const deleteGuard = useRef(false);
  const [blockedIds, setBlockedIds] = useState([]);
  const blockedIdsRef = useRef(blockedIds);
  blockedIdsRef.current = blockedIds;
  const [collapsed, setCollapsed] = useState(false);
  const [bootRefresh, setBootRefresh] = useState(0);
  const alive = useRef(true);

  const select = useCallback(bot => {
    if (bot && selectedRef.current?.id === bot.id) return;
    sessionController.current?.abort(); sessionEpoch.current++;
    selectedRef.current = bot; setSelected(bot); setSession(null); setSessionError(null); setActiveBusy(false); setSessionStale(false); setSessionCache(null);
  }, []);
  const activate = useCallback(value => {
    const previous = configRef.current;
    if (previous && previous.revision === value.revision && previous.configured === value.configured) {
      configRef.current = value; setConfig(value);
      return;
    }
    listController.current?.abort(); sessionController.current?.abort(); listEpoch.current++; sessionEpoch.current++;
    configRef.current = value; setConfig(value); setBots([]); setNextPage(null); select(null);
    setShowCreate(false); setDeleting(null); setBlockedIds([]); setListError(null); setListCache(null);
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
      setBots(before => mergeBots(before.filter(bot => blockedIdsRef.current.includes(bot.id)), page.items)); setNextPage(page.nextPage); setListCache(page.cache || null);
      if (page.cache?.stale) setListError({ message: '显示离线缓存，请恢复网络后刷新' });
    }).catch(error => {
      if (epoch === listEpoch.current && !controller.signal.aborted) { setListError(error); businessError(error, revision); }
    }).finally(() => { if (epoch === listEpoch.current) setListLoading(false); });
    return () => controller.abort();
  }, [config?.revision, config?.configured, listRefresh, businessError]);

  useEffect(() => {
    if (!selected || !config?.configured) return;
    const controller = new AbortController(); sessionController.current = controller;
    const epoch = ++sessionEpoch.current; const revision = config.revision;
    setSessionLoading(true); setSessionError(null);
    apiRequest(`/api/bots/${encodeURIComponent(selected.id)}/session`, { revision, signal: controller.signal }).then(value => {
      if (epoch !== sessionEpoch.current || controller.signal.aborted || configRef.current?.revision !== revision) return;
      setSession(value.session); setSessionStale(value.cache?.stale === true); setSessionCache(value.cache || null);
    }).catch(error => {
      if (epoch === sessionEpoch.current && !controller.signal.aborted) { setSessionError(error); businessError(error, revision); }
    }).finally(() => { if (epoch === sessionEpoch.current) setSessionLoading(false); });
    return () => controller.abort();
  }, [selected?.id, config?.revision, config?.configured, sessionRefresh, businessError]);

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
    setConfigBusy(true); setConfigError(null);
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
      if (alive.current && generation === configGeneration.current) { activate({ configured: false }); setShowConfig(false); await reconcileConfig(); }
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
      if (alive.current && epoch === listEpoch.current && configRef.current?.revision === revision) { setBots(before => mergeBots(before, page.items)); setNextPage(page.nextPage); setListCache(page.cache || null); }
    } catch (error) { if (epoch === listEpoch.current) { setListError(error); businessError(error, revision); } }
    finally { if (epoch === listEpoch.current) setListLoading(false); }
  };
  const startSession = async () => {
    if (sessionGuard.current || sessionLoading || sessionStale || environmentError || !selected || !configRef.current?.configured || selectedRef.current?.id !== selected.id || blockedIdsRef.current.includes(selected.id) || deleting?.id === selected.id || sessionController.current?.signal.aborted !== false) return;
    const target = selected.id; const revision = config.revision; const epoch = sessionEpoch.current;
    sessionGuard.current = true; setSessionStarting(true); setSessionError(null);
    try {
      const response = await apiRequest(`/api/bots/${encodeURIComponent(target)}/session`, { method: 'POST', body: {}, revision, signal: sessionController.current.signal });
      if (alive.current && epoch === sessionEpoch.current && configRef.current?.revision === revision) setSession(response.session);
    } catch (error) { if (epoch === sessionEpoch.current) { setSessionError(error); businessError(error, revision); } }
    finally { sessionGuard.current = false; if (alive.current) setSessionStarting(false); }
  };
  const checkedBots = (page, revision) => {
    if (!alive.current || configRef.current?.revision !== revision) return;
    listEpoch.current++; listController.current?.abort(); setListLoading(false);
    setBots(before => mergeBots(before.filter(bot => blockedIdsRef.current.includes(bot.id)), page.items));
    setNextPage(page.nextPage); setListCache(page.cache || null);
    setListError(page.cache?.stale ? { message: '显示离线缓存，请恢复网络后刷新' } : null);
  };
  const created = (bot, cacheWarning) => {
    listEpoch.current++; listController.current?.abort(); setListLoading(false);
    setBots(before => [bot, ...before.filter(item => item.id !== bot.id)]); setShowCreate(false); select(bot);
    if (cacheWarning) setListError({ message: 'Bot已创建，本地缓存写入失败，请刷新同步' });
  };
  const deleteBot = async () => {
    if (!deleting || deleteGuard.current || blockedIds.includes(deleting.id)) return;
    const target = deleting; const revision = config.revision;
    deleteGuard.current = true; setDeleteBusy(true); setDeleteError(null);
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
    } finally { deleteGuard.current = false; if (alive.current) setDeleteBusy(false); }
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
  const updateGroupedBot = useCallback((bot, cacheWarning) => {
    listEpoch.current++; listController.current?.abort(); setListLoading(false);
    setBots(before => before.map(item => item.id === bot.id ? bot : item));
    if (selectedRef.current?.id === bot.id) { selectedRef.current = bot; setSelected(bot); }
    if (cacheWarning) setListError({ message: '分组已更新，本地缓存写入失败，请刷新同步' });
  }, []);
  const archivedWhileMoving = useCallback(id => {
    listEpoch.current++; listController.current?.abort(); setListLoading(false);
    setBots(before => before.filter(bot => bot.id !== id));
    if (selectedRef.current?.id === id) select(null);
  }, [select]);
  const grouping = useBotGroups(config?.configured ? config.revision : null, updateGroupedBot, businessError, archivedWhileMoving);
  const groups = [...new Map(bots.filter(bot => bot.group).map(bot => [bot.group.id, bot.group])).values()];
  const busyChanged = useCallback((sessionId, busy) => { setActiveBusy(busy); }, []);
  const modal = !config?.configured || showConfig || showCreate || deleting || grouping.moving;

  if (!config) return <div className="qb-boot" role="status">正在检查并自动恢复连接…</div>;
  return <><main className="dsb-frame" data-rail={collapsed || undefined} inert={modal ? true : undefined}>
    {config.configured && <BotSidebar key={config.revision} bots={bots} selectedId={selected?.id} onMove={grouping.move} onOpenMove={grouping.open} movingIds={grouping.movingIds} onSelect={select} onCreate={() => setShowCreate(true)} onDelete={bot => { setDeleting(bot); setDeleteError(blockedIds.includes(bot.id) ? { code: 'DELETE_OUTCOME_UNKNOWN', message: '归档结果待确认，请先核对云端状态', retryable: false } : null); }} onSettings={() => { setConfigError(null); setShowConfig(true); }} onToggle={() => setCollapsed(value => !value)} collapsed={collapsed} loading={listLoading} error={listError} cache={listCache} nextPage={nextPage} onLoadMore={loadMore} onRefresh={() => setListRefresh(value => value + 1)} blockedIds={blockedIds} activeBusy={activeBusy} />}
    <section className="dsb-main" aria-label="聊天区域">{environmentError && <p role="alert" className="qb-error qb-environment-error">{environmentError.message}</p>}
      {selected ? session
        ? <ChatView key={`${config.revision}:${session.id}`} session={session} revision={config.revision} bot={selected} onError={businessError} onBusy={busyChanged} blocked={blockedIds.includes(selected.id) || deleting?.id === selected.id} />
        : <SessionStart bot={selected} loading={sessionLoading} starting={sessionStarting} error={sessionError} onStart={startSession} onRetry={() => setSessionRefresh(value => value + 1)} cache={sessionCache} stale={sessionStale || !!environmentError} blocked={blockedIds.includes(selected.id) || deleting?.id === selected.id} />
        : <div className="qb-welcome"><StackIcon size={42} /><h1>QoderBot</h1><p>选择一个 Bot，继续云端对话。</p>{config.configured && <button type="button" className="qb-primary" onClick={() => setShowCreate(true)}>创建一个 Bot</button>}</div>}
    </section>
  </main>
  {(!config.configured || showConfig) && <ConfigDialog key={config.revision || 'unconfigured'} configured={config.configured} onSubmit={saveConfig} onDisconnect={disconnect} onClose={() => setShowConfig(false)} onRetry={!config.configured ? () => { setConfig(null); setConfigError(null); setBootRefresh(value => value + 1); } : undefined} error={configError} busy={configBusy} />}
  {showCreate && config.configured && <CreateBotDialog key={config.revision} revision={config.revision} onCreated={created} onChecked={checkedBots} onClose={() => setShowCreate(false)} onBusinessError={businessError} />}
  {deleting && config.configured && <DeleteBotDialog bot={deleting} busy={deleteBusy} error={deleteError} onConfirm={deleteBot} onCheck={checkDeletion} onClose={() => setDeleting(null)} />}
  {grouping.moving && config.configured && <MoveBotDialog key={`${config.revision}:${grouping.moving.id}`} bot={grouping.moving} groups={groups} onMove={grouping.move} onCheck={grouping.check} onClose={grouping.close} busy={grouping.busy} error={grouping.error} unknown={grouping.unknown} nextPage={nextPage} loading={listLoading} onLoadMore={loadMore} />}
  </>;
}
