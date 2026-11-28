import { StackIcon, GearIcon, PlusIcon, SidebarIcon, DotsIcon } from '../dsbot-ui/icons.jsx';
import { BotAvatar } from './BotAvatar.jsx';

export function BotSidebar({ bots, selectedId, onSelect, onCreate, onDelete, onSettings, onToggle, collapsed, loading, error, cache, nextPage, onLoadMore, onRefresh, blockedIds = [], activeBusy = false }) {
  return <aside className="dsb-side" aria-label="Bot侧栏"><div className="qb-side-top">
    <div className="bt-brand"><StackIcon size={20} />{!collapsed && <span>QoderBot</span>}</div>
    <button type="button" className="bt-round" aria-label="折叠或展开侧栏" onClick={onToggle}><SidebarIcon /></button>
    {!collapsed && <button type="button" className="bt-round" aria-label="新建 Bot" onClick={onCreate}><PlusIcon /></button>}
  </div><div className="dsb-side-list bt-list">
    {loading && !bots.length && <p className="bt-empty">正在加载 Bot…</p>}
    {!loading && !bots.length && <div className="qb-side-empty"><p>还没有 Bot</p><button type="button" className="qb-secondary" onClick={onCreate}>创建第一个 Bot</button></div>}
    {bots.map(bot => <div key={bot.id} className="qb-bot-row"><button type="button" className="bt-row" aria-label={`打开 Bot ${bot.name}`} aria-current={selectedId === bot.id ? 'page' : undefined} onClick={() => onSelect(bot)}>
      <BotAvatar avatar={bot.avatar} label={`${bot.name}头像`} size={36} />{!collapsed && <span className="bt-row-body"><span className="bt-row-name"><span className="bt-row-title">{bot.name}</span></span><span className="bt-row-preview">{blockedIds.includes(bot.id) ? '结果待确认' : selectedId === bot.id && activeBusy ? '正在处理' : '云端对话'}</span></span>}
    </button>{!collapsed && <button type="button" className="qb-bot-menu" aria-label={`${blockedIds.includes(bot.id) ? '核对' : '删除'} Bot ${bot.name}`} disabled={!blockedIds.includes(bot.id) && selectedId === bot.id && activeBusy} onClick={() => onDelete(bot)}><DotsIcon /></button>}</div>)}
    {cache && !collapsed && <p className="qb-note" role="status">{cache.syncedAt ? <>上次同步：<time dateTime={cache.syncedAt}>{cache.syncedAt}</time></> : '尚未同步'}</p>}
    {nextPage && <button type="button" className="qb-load-older" disabled={loading} onClick={() => void onLoadMore()}>加载更多 Bot</button>}
    {error && <div className="qb-sidebar-error"><p role="alert" className="qb-error">{error.message}</p><button type="button" className="qb-secondary" onClick={onRefresh}>刷新列表</button></div>}
  </div><footer className="dsb-side-foot"><span className="qb-connected" title="已连接"><span className="qb-status-dot" />{!collapsed && '已连接'}</span><button type="button" className="bt-round" aria-label="连接设置" onClick={onSettings}><GearIcon /></button>{collapsed && <button type="button" className="bt-round" aria-label="新建 Bot" onClick={onCreate}><PlusIcon /></button>}</footer></aside>;
}
