import { EntityAvatar } from './GroupAvatar.jsx';
import { relativeSyncTime } from '../sync-time.js';

export function SessionStart({ bot, members = null, bots = [], loading, starting, error, onStart, onRetry, cache, stale, blocked = false }) {
  return <div className="qb-session-start"><EntityAvatar bot={bot} members={bot.kind === 'group' ? members ?? bot.members : null} bots={bots} label={`${bot.name}头像`} size={72} /><h2>{bot.name}</h2><p className="qb-note">{loading ? '正在恢复云端会话…' : '还没有可用会话，开始后将保留云端聊天历史。'}</p>
    {error && <p role="alert" className="qb-error">{error.message}</p>}
    {cache?.stale && <p className="qb-note" role="status">{cache.syncedAt ? <>上次同步：<time dateTime={cache.syncedAt} title={cache.syncedAt}>{relativeSyncTime(cache.syncedAt)}</time></> : '尚未同步'}</p>}
    {stale && <p className="qb-note">当前是离线缓存，恢复网络后才能开始对话。</p>}
    {blocked && <p className="qb-note">归档结果待确认，核对前不能开始对话。</p>}
    {!loading && !error && <button type="button" className="qb-primary" disabled={starting || stale || blocked} onClick={() => { if (!starting && !stale && !blocked) void onStart(); }}>{starting ? '正在开始' : '开始对话'}</button>}
    {error && <button type="button" className="qb-secondary" onClick={onRetry}>重新同步会话</button>}
  </div>;
}
