import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PlusIcon, SidebarIcon, PeopleIcon, ChevronDownIcon, PlugIcon } from '../dsbot-ui/icons.jsx';
import { EntityAvatar } from './GroupAvatar.jsx';
import { SettingsMenu } from './SettingsMenu.jsx';
import { relativeSyncTime } from '../sync-time.js';
import { clampContextMenuPosition } from '../context-menu-position.js';

export function BotSidebar({ bots, selectedId, onSelect, onCreate, onCreateGroup, onOpenMcpMarketplace, onOpenMembers, onDelete, onMove, onOpenMove, onHome, onUpdatePat, onCheckUpdate, onDisconnect, configBusy = false, onToggle, collapsed, loading, error, cache, nextPage, onLoadMore, onRefresh, blockedIds = [], movingIds = [], membersIds = [], groupRosters = {}, activeBusy = false, renaming, previews = {}, selectedPreview = null, unreadIds = [] }) {
  // 右键菜单位于视口坐标；折叠态（窄轨放不下菜单）或目标 Bot 已不在列表时视为关闭。
  const [menu, setMenu] = useState(null);
  const [menuStyle, setMenuStyle] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // 设置菜单与 Bot 行菜单、行内重命名互斥；侧栏其余交互发生时设置菜单自动收起。
  const settingsChange = value => { setSettingsOpen(value); if (value) { cancelEdit(); setMenu(null); } };
  const [folded, setFolded] = useState([]);
  const [dropTarget, setDropTarget] = useState(null);
  const [scrolling, setScrolling] = useState(false);
  const dragged = useRef(null);
  const scrollTimer = useRef(null);
  const menuElement = useRef(null);
  // 行按钮按 Bot id 登记：行内重命名取消后行会由 div 还原为新的按钮节点，需按 id 找回并归还焦点。
  const rowButtons = useRef(new Map());
  const restoreFocus = useRef(null);
  const nameInput = useRef(null);
  const composing = useRef(false);
  useEffect(() => {
    composing.current = false;
    nameInput.current?.focus(); nameInput.current?.select();
  }, [renaming?.editing?.bot.id]);
  useEffect(() => {
    if (restoreFocus.current === null || renaming?.editing) return;
    rowButtons.current.get(restoreFocus.current)?.focus();
    restoreFocus.current = null;
  });
  const cancelEdit = () => renaming?.cancel();
  const renameLocked = id => renaming?.pendingIds.includes(id);
  const canDrag = bot => !collapsed && !blockedIds.includes(bot.id) && !movingIds.includes(bot.id)
    && !membersIds.includes(bot.id) && !renameLocked(bot.id) && renaming?.editing?.bot.id !== bot.id;
  const menuBot = menu && !collapsed ? bots.find(item => item.id === menu.botId) ?? null : null;
  // 关闭菜单时把焦点还给发起右键的那一行。
  const closeMenu = () => {
    const botId = menu?.botId;
    setMenu(null);
    if (botId !== undefined) rowButtons.current.get(botId)?.focus();
  };
  const openMenu = (bot, x, y) => {
    setSettingsOpen(false);
    setMenu({ botId: bot.id, x, y });
  };
  const pokeScroll = () => {
    setScrolling(true);
    clearTimeout(scrollTimer.current);
    scrollTimer.current = setTimeout(() => setScrolling(false), 800);
  };
  useEffect(() => () => clearTimeout(scrollTimer.current), []);
  useEffect(() => {
    if (menu && !menuBot) setMenu(null);
  }, [menu, !!menuBot]);
  useEffect(() => {
    if (!menu || !menuBot) return;
    // 目标 Bot 已归档、切换配置或折叠侧栏后不再渲染菜单，由上面的 effect 清掉状态与全局监听。
    (menuElement.current?.querySelector('button:not(:disabled)') ?? menuElement.current)?.focus();
    const outside = event => {
      if (!menuElement.current?.contains(event.target)) setMenu(null);
    };
    const dismiss = () => setMenu(null);
    document.addEventListener('pointerdown', outside);
    window.addEventListener('resize', dismiss);
    window.addEventListener('blur', dismiss);
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('blur', dismiss);
    };
  }, [menu, !!menuBot]);
  // 先按指针坐标渲染，再在首帧绘制前按菜单实际尺寸做视口防溢出修正，不闪烁。
  useLayoutEffect(() => {
    if (!menu || !menuElement.current) return;
    // 用布局尺寸而非 getBoundingClientRect：入场动画的缩放会改变后者的读数，使翻转定位偏出数像素。
    const element = menuElement.current;
    const { left, top } = clampContextMenuPosition({ x: menu.x, y: menu.y, width: element.offsetWidth, height: element.offsetHeight, viewportWidth: window.innerWidth, viewportHeight: window.innerHeight });
    setMenuStyle({ menu, left, top });
  }, [menu]);
  const menuKey = event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeMenu(); }
    if (event.key === 'Tab') setMenu(null);
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const controls = [...(menuElement.current?.querySelectorAll('button:not(:disabled)') ?? [])];
      if (!controls.length) return;
      const current = controls.indexOf(document.activeElement);
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? controls.length - 1
        : (current + (event.key === 'ArrowDown' ? 1 : -1) + controls.length) % controls.length;
      controls[index]?.focus();
    }
  };
  // 菜单 Portal 到 body：脱离侧栏滚动容器的裁剪，并绕开窄窗抽屉 transform 对 fixed 定位的影响；整棵侧栏只渲染一份。
  const botMenu = menuBot && createPortal(<div ref={menuElement} className="qb-bot-actions" role="menu" aria-label={`Bot ${menuBot.name} 菜单`} tabIndex={-1}
    style={menuStyle?.menu === menu ? { left: menuStyle.left, top: menuStyle.top } : { left: menu.x, top: menu.y }} onKeyDown={menuKey} onContextMenu={event => event.preventDefault()}>
    <button type="button" role="menuitem" disabled={blockedIds.includes(menuBot.id) || movingIds.includes(menuBot.id) || membersIds.includes(menuBot.id) || renameLocked(menuBot.id) || renaming?.blockedIds.includes(menuBot.id)} onClick={() => { closeMenu(); renaming?.open(menuBot); }}>重命名</button>
    <button type="button" role="menuitem" disabled={blockedIds.includes(menuBot.id) || renameLocked(menuBot.id) || membersIds.includes(menuBot.id)} onClick={() => { closeMenu(); onOpenMove(menuBot); }}>{movingIds.includes(menuBot.id) ? '核对分组…' : '移至…'}</button>
    {menuBot.kind === 'group' && <button type="button" role="menuitem" disabled={blockedIds.includes(menuBot.id) || movingIds.includes(menuBot.id) || membersIds.includes(menuBot.id) || renameLocked(menuBot.id)} onClick={() => { closeMenu(); onOpenMembers?.(menuBot); }}>{membersIds.includes(menuBot.id) ? '核对群成员…' : '群成员…'}</button>}
    <button type="button" role="menuitem" disabled={renameLocked(menuBot.id) || movingIds.includes(menuBot.id) || membersIds.includes(menuBot.id) || (!blockedIds.includes(menuBot.id) && selectedId === menuBot.id && activeBusy)} onClick={() => { closeMenu(); onDelete(menuBot); }}>{blockedIds.includes(menuBot.id) ? '核对归档状态' : '删除 Bot'}</button>
  </div>, document.body)
  const grouped = new Map([['ungrouped', { group: null, bots: [] }]]);
  for (const bot of bots) {
    const key = bot.group?.id || 'ungrouped';
    if (!grouped.has(key)) grouped.set(key, { group: bot.group, bots: [] });
    grouped.get(key).bots.push(bot);
  }
  const drop = (event, group) => {
    event.preventDefault();
    const bot = bots.find(item => item.id === dragged.current);
    dragged.current = null; setDropTarget(null);
    if (!bot || !canDrag(bot) || (bot.group?.id || null) === (group?.id || null)) return;
    void onMove(bot, group);
  };
  const row = bot => {
    const editor = renaming?.editing?.bot.id === bot.id && !collapsed ? renaming.editing : null;
    const state = renaming?.renames[bot.id];
    const failure = editor?.error || state?.error;
    const Row = editor ? 'div' : 'button';
    // 右键在指针位置打开操作菜单：仅开菜单，不切换当前 Bot；折叠窄轨、行内编辑中保留系统原生右键菜单。
    const contextMenu = event => {
      if (collapsed || editor || event.target.closest?.('input, textarea')) return;
      event.preventDefault(); event.stopPropagation();
      openMenu(bot, event.clientX, event.clientY);
    };
    const menuKeyShortcut = event => {
      if (editor || collapsed) return;
      if (event.key !== 'ContextMenu' && !(event.key === 'F10' && event.shiftKey)) return;
      event.preventDefault();
      const rect = event.currentTarget.getBoundingClientRect();
      openMenu(bot, rect.left + Math.min(rect.width / 2, 140), rect.bottom);
    };
    const cancelRenameFocus = () => { cancelEdit(); restoreFocus.current = bot.id; };
    return <div key={bot.id} className="qb-bot-row" data-kind={bot.kind === 'group' ? 'group' : undefined} draggable={canDrag(bot)}
      onDragStart={event => { if (!canDrag(bot)) { event.preventDefault(); return; } dragged.current = bot.id; setMenu(null); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('application/x-qoderbot-id', bot.id); }}
      onDragEnd={() => { dragged.current = null; setDropTarget(null); }}>
      <Row ref={editor ? undefined : node => { if (node) rowButtons.current.set(bot.id, node); else rowButtons.current.delete(bot.id); }} type={editor ? undefined : 'button'} className="bt-row" aria-label={editor ? undefined : `打开 Bot ${bot.name}${unreadIds.includes(bot.id) ? '，有来自其他 Bot 的新消息' : ''}`} aria-current={selectedId === bot.id ? 'page' : undefined} onClick={editor ? undefined : () => onSelect(bot)} onContextMenu={contextMenu} onKeyDown={editor ? undefined : menuKeyShortcut}>
        <EntityAvatar bot={bot} members={bot.kind === 'group' ? groupRosters[bot.id] ?? bot.members : null} bots={bots} label={`${bot.name}头像`} size={32} />
        {/* v22: this view just delivered a message to this Bot on the user's behalf; cleared on open. */}
        {unreadIds.includes(bot.id) && <span className="qb-unread-dot" role="img" aria-label="新收到的 Bot 消息" />}
        {!collapsed && <span className="bt-row-body"><span className="bt-row-name">{editor
          ? <input ref={nameInput} className="qb-bot-name" aria-label={`重命名 Bot ${bot.name}`} aria-invalid={!!failure} aria-describedby={failure ? `rename-error-${bot.id}` : undefined} value={editor.name} onChange={event => renaming.change(event.target.value)}
            onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
            onKeyDown={event => {
              if (event.key === 'Escape') { event.preventDefault(); cancelRenameFocus(); }
              if (event.key === 'Enter' && !composing.current && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); void renaming.save(bot, true); }
            }} onBlur={() => { if (!composing.current) void renaming.save(bot); }} />
          : <span className="bt-row-title">{bot.name}</span>}{bot.kind === 'group' && <span className="qb-kind-badge" title="群聊">群聊</span>}</span><span className="bt-row-preview">{blockedIds.includes(bot.id) ? '结果待确认' : renameLocked(bot.id) ? state.status === 'pending' ? '正在保存名字' : '重命名待核对' : movingIds.includes(bot.id) ? '分组更新待核对' : selectedId === bot.id && activeBusy ? '正在处理' : (selectedId === bot.id && selectedPreview?.botId === bot.id && selectedPreview.text) || (Object.hasOwn(previews, bot.id) ? previews[bot.id] : '') || '云端对话'}</span></span>}
      </Row>
      {!collapsed && failure && <div className="qb-rename-feedback"><p id={`rename-error-${bot.id}`} role="alert" className="qb-error">{failure.message}</p>
        {state?.name && !editor && <p className="qb-note">目标名字：{state.name}</p>}
        {['unknown', 'pending'].includes(state?.status) && state.error && <button type="button" className="qb-secondary" disabled={state.status === 'pending'} onClick={() => void renaming.check(bot)}>{state.status === 'pending' ? '正在核对重命名' : '核对重命名'}</button>}
      </div>}
    </div>;
  };
  const toggle = () => { cancelEdit(); setMenu(null); setSettingsOpen(false); onToggle(); };
  const connection = error ? { state: 'danger', text: '同步异常' } : cache?.stale ? { state: 'warning', text: '离线缓存' } : { state: 'success', text: '已连接' };
  return <aside className="dsb-side" aria-label="Bot侧栏"><div className="qb-side-top">
    {!collapsed && <button type="button" className="qb-brand" onClick={() => { cancelEdit(); setMenu(null); setSettingsOpen(false); onHome(); }}>QoderBot</button>}
    <div className="qb-side-actions">
      {!collapsed && onCreateGroup && <button type="button" className="bt-round" aria-label="新建群聊" title="新建群聊" onClick={onCreateGroup}><PeopleIcon /></button>}
      {!collapsed && <button type="button" className="bt-round" aria-label="新建 Bot" title="创建 Bot" onClick={onCreate}><PlusIcon /></button>}
      <button type="button" className="bt-round" aria-label="折叠或展开侧栏" title={collapsed ? '展开侧栏' : '折叠侧栏'} onClick={toggle}><SidebarIcon /></button>
    </div>
  </div><div className="dsb-side-list bt-list" data-scrolling={scrolling || undefined} onScroll={() => { setMenu(null); setSettingsOpen(false); pokeScroll(); }}>
    {loading && !bots.length && <p className="bt-empty">正在加载 Bot…</p>}
    {!loading && !bots.length && <p className="qb-side-empty">还没有 Bot</p>}
    {collapsed ? bots.map(row) : [...grouped].map(([key, entry]) => <section key={key} className="qb-bot-group" role="region" aria-label={`分组 ${entry.group?.name || '未分组'}`} data-drop-target={dropTarget === key || undefined}
      onDragOver={event => { if (dragged.current) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setDropTarget(key); } }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setDropTarget(null); }} onDrop={event => drop(event, entry.group)}>
      <button type="button" className="qb-group-heading" aria-label={`展开或收起分组 ${entry.group?.name || '未分组'}`} aria-expanded={!folded.includes(key)} onClick={() => { cancelEdit(); setMenu(null); setFolded(before => before.includes(key) ? before.filter(id => id !== key) : [...before, key]); }}>
        <span className="qb-group-chevron" aria-hidden="true"><ChevronDownIcon /></span><span className="qb-group-title">{entry.group?.name || '未分组'}</span>
        {/* 数量按已加载的归属数据计算；分页未完时仅表示已加载数量，不断言云端总数。 */}
        <span className="qb-group-count" title={nextPage ? `已加载 ${entry.bots.length} 个，还有未加载的 Bot` : undefined}>{entry.bots.length}</span>
      </button>
      {!folded.includes(key) && entry.bots.map(row)}
    </section>)}
    {cache?.stale && !collapsed && <p className="qb-note" role="status">离线缓存 · {cache.syncedAt ? <>上次同步：<time dateTime={cache.syncedAt} title={cache.syncedAt}>{relativeSyncTime(cache.syncedAt)}</time></> : '尚未同步'}</p>}
    {nextPage && <button type="button" className="qb-load-older" disabled={loading} onClick={() => void onLoadMore()}>加载更多 Bot</button>}
    {error && <div className="qb-sidebar-error"><p role="alert" className="qb-error">{error.message}</p><button type="button" className="qb-secondary" onClick={onRefresh}>刷新列表</button></div>}
  </div><footer className="dsb-side-foot"><span className="qb-connected" data-state={connection.state} title={connection.text}><span className="qb-status-dot" />{!collapsed && connection.text}</span>{collapsed && onCreateGroup && <button type="button" className="bt-round" aria-label="新建群聊" title="新建群聊" onClick={onCreateGroup}><PeopleIcon /></button>}{collapsed && <button type="button" className="bt-round" aria-label="新建 Bot" title="创建 Bot" onClick={onCreate}><PlusIcon /></button>}{typeof onOpenMcpMarketplace === 'function' && <button type="button" className="bt-round" aria-label="MCP 市场" title="MCP 市场" onClick={() => { cancelEdit(); setMenu(null); setSettingsOpen(false); onOpenMcpMarketplace(); }}><PlugIcon /></button>}<SettingsMenu disabled={configBusy} open={settingsOpen} onOpenChange={settingsChange} onUpdatePat={onUpdatePat} onCheckUpdate={onCheckUpdate} onDisconnect={onDisconnect} /></footer>{botMenu}</aside>;
}
