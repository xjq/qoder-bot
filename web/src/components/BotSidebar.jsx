import { useEffect, useRef, useState } from 'react';
import { StackIcon, GearIcon, PlusIcon, SidebarIcon, DotsIcon, PeopleIcon } from '../dsbot-ui/icons.jsx';
import { BotAvatar } from './BotAvatar.jsx';
import { relativeSyncTime } from '../sync-time.js';

export function BotSidebar({ bots, selectedId, onSelect, onCreate, onCreateGroup, onOpenMembers, onOpenVaults, onDelete, onMove, onOpenMove, onSettings, onToggle, collapsed, loading, error, cache, nextPage, onLoadMore, onRefresh, blockedIds = [], movingIds = [], membersIds = [], vaultsIds = [], activeBusy = false, renaming, previews = {}, selectedPreview = null }) {
  const [menu, setMenu] = useState(null);
  const [folded, setFolded] = useState([]);
  const [dropTarget, setDropTarget] = useState(null);
  const [scrolling, setScrolling] = useState(false);
  const dragged = useRef(null);
  const scrollTimer = useRef(null);
  const menuElement = useRef(null);
  const menuTrigger = useRef(null);
  const nameInput = useRef(null);
  const composing = useRef(false);
  useEffect(() => {
    composing.current = false;
    nameInput.current?.focus(); nameInput.current?.select();
  }, [renaming?.editing?.bot.id]);
  const cancelEdit = () => renaming?.cancel();
  const renameLocked = id => renaming?.pendingIds.includes(id);
  const canDrag = bot => !collapsed && !blockedIds.includes(bot.id) && !movingIds.includes(bot.id)
    && !membersIds.includes(bot.id) && !vaultsIds.includes(bot.id) && !renameLocked(bot.id) && renaming?.editing?.bot.id !== bot.id;
  const closeMenu = () => { setMenu(null); menuTrigger.current?.focus(); };
  const pokeScroll = () => {
    setScrolling(true);
    clearTimeout(scrollTimer.current);
    scrollTimer.current = setTimeout(() => setScrolling(false), 800);
  };
  useEffect(() => () => clearTimeout(scrollTimer.current), []);
  useEffect(() => {
    if (!menu) return;
    menuElement.current?.querySelector('button:not(:disabled)')?.focus();
    const outside = event => {
      if (!menuElement.current?.contains(event.target) && !menuTrigger.current?.contains(event.target)) setMenu(null);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [menu]);
  const menuKey = event => {
    if (event.key === 'Escape') { event.preventDefault(); closeMenu(); }
    if (event.key === 'Tab') setMenu(null);
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const controls = [...menuElement.current.querySelectorAll('button:not(:disabled)')];
      const current = controls.indexOf(document.activeElement);
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? controls.length - 1
        : (current + (event.key === 'ArrowDown' ? 1 : -1) + controls.length) % controls.length;
      controls[index]?.focus();
    }
  };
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
    return <div key={bot.id} className="qb-bot-row" data-kind={bot.kind === 'group' ? 'group' : undefined} draggable={canDrag(bot)}
      onDragStart={event => { if (!canDrag(bot)) { event.preventDefault(); return; } dragged.current = bot.id; setMenu(null); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('application/x-qoderbot-id', bot.id); }}
      onDragEnd={() => { dragged.current = null; setDropTarget(null); }}>
      <Row type={editor ? undefined : 'button'} className="bt-row" aria-label={editor ? undefined : `打开 Bot ${bot.name}`} aria-current={selectedId === bot.id ? 'page' : undefined} onClick={editor ? undefined : () => onSelect(bot)}>
        <BotAvatar avatar={bot.avatar} label={`${bot.name}头像`} size={36} />{!collapsed && <span className="bt-row-body"><span className="bt-row-name">{editor
          ? <input ref={nameInput} className="qb-bot-name" aria-label={`重命名 Bot ${bot.name}`} aria-invalid={!!failure} aria-describedby={failure ? `rename-error-${bot.id}` : undefined} value={editor.name} onChange={event => renaming.change(event.target.value)}
            onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
            onKeyDown={event => {
              if (event.key === 'Escape') { event.preventDefault(); cancelEdit(); menuTrigger.current?.focus(); }
              if (event.key === 'Enter' && !composing.current && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); void renaming.save(bot, true); }
            }} onBlur={() => { if (!composing.current) void renaming.save(bot); }} />
          : <span className="bt-row-title">{bot.name}</span>}{bot.kind === 'group' && <span className="qb-kind-badge" title="群聊">群聊</span>}</span><span className="bt-row-preview">{blockedIds.includes(bot.id) ? '结果待确认' : renameLocked(bot.id) ? state.status === 'pending' ? '正在保存名字' : '重命名待核对' : movingIds.includes(bot.id) ? '分组更新待核对' : selectedId === bot.id && activeBusy ? '正在处理' : (selectedId === bot.id && selectedPreview?.botId === bot.id && selectedPreview.text) || (Object.hasOwn(previews, bot.id) ? previews[bot.id] : '') || '云端对话'}</span></span>}
      </Row>{!collapsed && <button type="button" className="qb-bot-menu" aria-label={`Bot ${bot.name} 操作`} aria-haspopup="menu" aria-expanded={menu === bot.id} onClick={event => { menuTrigger.current = event.currentTarget; setMenu(menu === bot.id ? null : bot.id); }}><DotsIcon /></button>}
      {menu === bot.id && !collapsed && <div ref={menuElement} className="qb-bot-actions" role="menu" aria-label={`Bot ${bot.name} 菜单`} onKeyDown={menuKey}>
        <button type="button" role="menuitem" disabled={blockedIds.includes(bot.id) || movingIds.includes(bot.id) || membersIds.includes(bot.id) || vaultsIds.includes(bot.id) || renameLocked(bot.id) || renaming?.blockedIds.includes(bot.id)} onClick={() => { closeMenu(); renaming?.open(bot); }}>重命名</button>
        <button type="button" role="menuitem" disabled={blockedIds.includes(bot.id) || renameLocked(bot.id) || membersIds.includes(bot.id) || vaultsIds.includes(bot.id)} onClick={() => { closeMenu(); onOpenMove(bot); }}>{movingIds.includes(bot.id) ? '核对分组…' : '移至…'}</button>
        {bot.kind === 'group' && <button type="button" role="menuitem" disabled={blockedIds.includes(bot.id) || movingIds.includes(bot.id) || membersIds.includes(bot.id) || vaultsIds.includes(bot.id) || renameLocked(bot.id)} onClick={() => { closeMenu(); onOpenMembers?.(bot); }}>{membersIds.includes(bot.id) ? '核对群成员…' : '群成员…'}</button>}
        <button type="button" role="menuitem" disabled={blockedIds.includes(bot.id) || movingIds.includes(bot.id) || membersIds.includes(bot.id) || renameLocked(bot.id)} onClick={() => { closeMenu(); onOpenVaults?.(bot); }}>{vaultsIds.includes(bot.id) ? '核对 Vaults…' : '管理 Vaults…'}</button>
        <button type="button" role="menuitem" disabled={renameLocked(bot.id) || movingIds.includes(bot.id) || membersIds.includes(bot.id) || vaultsIds.includes(bot.id) || (!blockedIds.includes(bot.id) && selectedId === bot.id && activeBusy)} onClick={() => { closeMenu(); onDelete(bot); }}>{blockedIds.includes(bot.id) ? '核对归档状态' : '删除 Bot'}</button>
      </div>}
      {!collapsed && failure && <div className="qb-rename-feedback"><p id={`rename-error-${bot.id}`} role="alert" className="qb-error">{failure.message}</p>
        {state?.name && !editor && <p className="qb-note">目标名字：{state.name}</p>}
        {['unknown', 'pending'].includes(state?.status) && state.error && <button type="button" className="qb-secondary" disabled={state.status === 'pending'} onClick={() => void renaming.check(bot)}>{state.status === 'pending' ? '正在核对重命名' : '核对重命名'}</button>}
      </div>}
    </div>;
  };
  return <aside className="dsb-side" aria-label="Bot侧栏"><div className="qb-side-top">
    <div className="bt-brand"><StackIcon size={20} />{!collapsed && <span>QoderBot</span>}</div>
    <button type="button" className="bt-round" aria-label="折叠或展开侧栏" onClick={() => { cancelEdit(); setMenu(null); onToggle(); }}><SidebarIcon /></button>
    {!collapsed && <button type="button" className="bt-round" aria-label="新建 Bot" onClick={onCreate}><PlusIcon /></button>}
    {!collapsed && onCreateGroup && <button type="button" className="bt-round" aria-label="新建群聊" title="新建群聊" onClick={onCreateGroup}><PeopleIcon /></button>}
  </div><div className="dsb-side-list bt-list" data-scrolling={scrolling || undefined} onScroll={() => { setMenu(null); pokeScroll(); }}>
    {loading && !bots.length && <p className="bt-empty">正在加载 Bot…</p>}
    {!loading && !bots.length && <div className="qb-side-empty"><p>还没有 Bot</p><button type="button" className="qb-secondary" onClick={onCreate}>创建第一个 Bot</button></div>}
    {collapsed ? bots.map(row) : [...grouped].map(([key, entry]) => <section key={key} className="qb-bot-group" role="region" aria-label={`分组 ${entry.group?.name || '未分组'}`} data-drop-target={dropTarget === key || undefined}
      onDragOver={event => { if (dragged.current) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setDropTarget(key); } }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setDropTarget(null); }} onDrop={event => drop(event, entry.group)}>
      <button type="button" className="qb-group-heading" aria-label={`展开或收起分组 ${entry.group?.name || '未分组'}`} aria-expanded={!folded.includes(key)} onClick={() => { cancelEdit(); setFolded(before => before.includes(key) ? before.filter(id => id !== key) : [...before, key]); }}>
        <span className="qb-group-chevron" aria-hidden="true">{folded.includes(key) ? '›' : '⌄'}</span><span>{entry.group?.name || '未分组'}</span>
      </button>
      {!folded.includes(key) && entry.bots.map(row)}
    </section>)}
    {cache?.stale && !collapsed && <p className="qb-note" role="status">离线缓存 · {cache.syncedAt ? <>上次同步：<time dateTime={cache.syncedAt} title={cache.syncedAt}>{relativeSyncTime(cache.syncedAt)}</time></> : '尚未同步'}</p>}
    {nextPage && <button type="button" className="qb-load-older" disabled={loading} onClick={() => void onLoadMore()}>加载更多 Bot</button>}
    {error && <div className="qb-sidebar-error"><p role="alert" className="qb-error">{error.message}</p><button type="button" className="qb-secondary" onClick={onRefresh}>刷新列表</button></div>}
  </div><footer className="dsb-side-foot"><span className="qb-connected" title="已连接"><span className="qb-status-dot" />{!collapsed && '已连接'}</span><button type="button" className="bt-round" aria-label="连接设置" onClick={onSettings}><GearIcon /></button>{collapsed && <button type="button" className="bt-round" aria-label="新建 Bot" onClick={onCreate}><PlusIcon /></button>}{collapsed && onCreateGroup && <button type="button" className="bt-round" aria-label="新建群聊" title="新建群聊" onClick={onCreateGroup}><PeopleIcon /></button>}</footer></aside>;
}
