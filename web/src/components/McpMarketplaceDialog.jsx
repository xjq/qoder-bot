import { useEffect, useState } from 'react';
import { Dialog } from './Dialog.jsx';
import { PlugIcon } from '../dsbot-ui/icons.jsx';

// Issue #149: the MCP marketplace (GitHub read-only first). Three views: the catalog card,
// connection and Bot management, and the disconnect confirmation. No custom MCP, JSON or
// command import, per-tool permissions or ranking: the catalog is decided by the product.
const SESSION_LABELS = {
  effective: '当前会话已生效',
  rotated: '已切换到新会话并生效',
  rotation_pending: '待当前会话空闲后自动切换',
  rotation_required: '当前会话未生效，请重试同步',
  no_session: '新会话生效',
  not_effective: '当前会话未生效',
  unconfirmed: '停用待确认',
  pending_confirmation: '停用待确认',
};
const CONNECTION_LABELS = {
  connected: botCount => botCount ? `已连接 · ${botCount} 个 Bot 使用` : '已连接 · 0 个 Bot 使用',
  credential_missing: () => '凭据异常',
  disconnected: () => '未连接',
};

export function mcpStatusText(service) {
  const connection = service?.connection;
  if (!connection) return '未连接';
  if (service.unconfirmed) return '停用待确认';
  if (connection.pendingDisableBots?.length) return '停用待确认';
  if (connection.state === 'credential_missing') return '凭据异常';
  if (connection.state === 'disconnected') return '未连接';
  const label = CONNECTION_LABELS[connection.state];
  return label ? label(service.botCount ?? 0) : '未连接';
}

function Note({ children, tone }) {
  return <p className="qb-mcp-note" data-tone={tone} role={tone === 'danger' ? 'alert' : 'status'}>{children}</p>;
}

function ConnectionView({ marketplace }) {
  const { service, connect, busy } = marketplace;
  const connection = service.connection;
  const [token, setToken] = useState('');
  const [editingToken, setEditingToken] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState(null);
  const recheck = async () => {
    setChecking(true); setError(null);
    try { await connect(connection.vault?.id ?? undefined); }
    catch (failure) { setError(failure); }
    finally { setChecking(false); }
  };
  const submitPat = async event => {
    event.preventDefault();
    const trimmed = token.trim();
    if (!trimmed || checking || busy) return;
    setChecking(true); setError(null);
    try {
      const value = await connect({ token: trimmed });
      if (value?.status === 'connected') {
        setToken('');
        setEditingToken(false);
      }
    } catch (failure) { setError(failure); }
    finally { setChecking(false); }
  };
  const showPatForm = connection.state !== 'connected' || editingToken;
  return <section className="qb-mcp-block" aria-label="GitHub 连接">
    <div className="qb-mcp-block-head"><h3>连接 GitHub</h3>{connection.state === 'connected' && !editingToken
      ? <div className="qb-mcp-connect-actions">
        <button type="button" className="qb-secondary" disabled={checking || busy} onClick={() => { setError(null); setEditingToken(true); }}>更换 PAT</button>
        <button type="button" className="qb-secondary" disabled={checking || busy} onClick={() => void recheck()}>{checking ? '正在检查…' : '重新检查连接'}</button>
      </div> : null}</div>
    {connection.state === 'connected' && connection.identity
      ? <p className="qb-mcp-identity" role="status">已验证身份：<strong>@{connection.identity.login}</strong>{connection.identity.displayName ? `（${connection.identity.displayName}）` : ''}
        {connection.vault?.displayName ? ` · 凭据来自 QCA Vault「${connection.vault.displayName}」` : ''}</p>
      : null}
    {connection.state === 'connected' && !connection.identity && <Note>连接可用，但未能识别 GitHub 身份。可点击「重新检查连接」再试。</Note>}
    {connection.state === 'credential_missing' && <Note tone="danger">此前连接的凭据已失效或不存在，请重新输入 GitHub PAT 连接。</Note>}
    {/* Connected: the account uses the verified Vault; the PAT form is shown when unconnected,
        missing credentials, or explicitly rotating the PAT. */}
    {showPatForm && <form className="qb-mcp-pat-form" onSubmit={event => void submitPat(event)}>
      <label className="bt-field" htmlFor="qb-mcp-github-pat">
        <span className="bt-field-label">GitHub Personal Access Token (PAT)</span>
        <input id="qb-mcp-github-pat" className="bt-input" type="password" value={token} onChange={event => setToken(event.target.value)}
          placeholder="ghp_... 或 github_pat_..." autoComplete="off" spellCheck={false} disabled={checking || busy} />
      </label>
      <p className="qb-note">输入 GitHub PAT，QoderBot 将自动创建 QCA Vault 写入凭据并验证连接（不在本地保存令牌，读写权限由 PAT 决定）。
        {service.guidance?.revokeUrl ? <> <a className="qb-mcp-link" href={service.guidance.revokeUrl} target="_blank" rel="noopener noreferrer">获取 PAT</a></> : null}</p>
      <div className="qb-mcp-connect-actions">
        <button type="submit" className="qb-primary" disabled={!token.trim() || checking || busy}>
          {checking ? '正在保存并验证…' : connection.state === 'connected' ? '保存并验证' : connection.state === 'credential_missing' ? '重新连接' : '连接 GitHub'}
        </button>
        {editingToken && <button type="button" className="qb-secondary" disabled={checking || busy} onClick={() => { setEditingToken(false); setToken(''); setError(null); }}>取消</button>}
      </div>
    </form>}
    {error && <Note tone="danger">{error.message}</Note>}
  </section>;
}

function BotRow({ bot, service, marketplace }) {
  const enabled = service.enabledBots.find(entry => entry.botId === bot.id);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const unknown = marketplace.isUnknown?.(bot.id);
  // This Bot's own pending state: a disable still to be confirmed, or a session that the cloud
  // configuration has not reached yet. Neither is cleared by a read; both offer a retry.
  const pendingDisable = !enabled && service.connection.pendingDisableBots?.includes(bot.id) === true;
  const unsynced = ['unconfirmed', 'rotation_required'].includes(enabled?.sessionSync);
  const switchBot = async value => {
    setSaving(true); setError(null); setNotice(null);
    try { await marketplace.setBot(bot.id, value); }
    catch (failure) { setError(failure); }
    finally { setSaving(false); }
  };
  // After an unknown switch outcome the only action is the read-only check. It never repeats
  // the write: it reports what the cloud holds now, and the user decides whether to switch again.
  const verify = async () => {
    setSaving(true); setError(null); setNotice(null);
    try {
      const result = await marketplace.checkBot(bot.id, unknown.enabled);
      const state = result?.enabled ? '开启' : '关闭';
      if (result?.archived) setNotice('该 Bot 已归档。');
      else if (result?.confirmed) setNotice(`已核对：GitHub 服务已${state}。`);
      // A read that finds a session out of sync is not a clean result: say what is still wrong
      // and keep the retry entry (the Bot is also on the pending list reported by the server).
      else if (result?.sessionSync === 'unconfirmed') setNotice(`已核对：云端配置已${state}，但旧会话尚未同步，仍可能使用 GitHub 服务。请重试同步。`);
      else if (result?.sessionSync === 'rotation_required') setNotice(`已核对：云端配置已${state}，当前会话尚未生效。请重试同步。`);
      else if (result?.sessionSync === 'rotation_pending') setNotice(`已核对：云端配置已${state}，当前会话将在空闲后自动切换。`);
      else setNotice(`已核对：GitHub 服务当前为${state}。如需更改，请重新操作开关。`);
    } catch (failure) { setError(failure); }
    finally { setSaving(false); }
  };
  return <li className="qb-mcp-bot" data-enabled={enabled ? true : undefined}>
    <span className="qb-mcp-bot-name" title={bot.name}>{bot.name}</span>
    <span className="qb-mcp-bot-state">{unknown ? '更新结果待核对' : pendingDisable ? '停用待确认'
      : enabled ? (SESSION_LABELS[enabled.sessionSync] ?? '已开启') : '未开启'}</span>
    <button type="button" role="switch" className="qb-switch" aria-checked={Boolean(enabled)} aria-label={`${enabled ? '关闭' : '开启'} ${bot.name} 的 GitHub 服务`}
      disabled={saving || marketplace.busy || (service.connection?.state !== 'connected' && !enabled) || unknown}
      onClick={() => void switchBot(!enabled)}><span className="qb-switch-knob" /></button>
    {(error || unknown || notice) && <div className="qb-mcp-bot-feedback">
      {error && <p className="qb-error" role="alert">{error.message}</p>}
      {notice && <p className="qb-note" role="status">{notice}</p>}
      {unknown && <button type="button" className="qb-secondary" disabled={saving || marketplace.busy} onClick={() => void verify()}>{saving ? '核对中…' : '核对状态'}</button>}
      {!unknown && (pendingDisable || unsynced) && <button type="button" className="qb-secondary" disabled={saving || marketplace.busy}
        onClick={() => void switchBot(Boolean(enabled))}>{saving ? '正在同步…' : '重试同步'}</button>}
    </div>}
  </li>;
}

export function McpMarketplaceDialog({ marketplace, bots = [], nextPage = null, loadingBots = false, onLoadMoreBots, onClose, initialView = 'home' }) {
  const { service, loading, error, load, busy } = marketplace;
  const [view, setView] = useState(initialView);
  const [disconnecting, setDisconnecting] = useState(false);
  const [impact, setImpact] = useState(null);
  const [syncPinned, setSyncPinned] = useState(false);
  const [result, setResult] = useState(null);
  const [pendingError, setPendingError] = useState(null);
  useEffect(() => { if (view === 'disconnect') void refreshImpact(); }, [view]);
  const refreshImpact = async () => {
    setDisconnecting(true); setPendingError(null);
    try { setImpact(await marketplace.impact()); }
    catch (failure) { setPendingError(failure); }
    finally { setDisconnecting(false); }
  };
  const confirmDisconnect = async () => {
    setDisconnecting(true); setPendingError(null);
    try {
      const value = await marketplace.disconnect({ syncPinned });
      setResult(value);
      if (value?.status === 'pending_confirmation') await refreshImpact();
    } catch (failure) { setPendingError(failure); }
    finally { setDisconnecting(false); }
  };
  // The impact read is asynchronous: nothing is listed or offered until it has arrived.
  const shown = result?.impact ?? impact ?? null;
  const pendingTargets = shown ? [
    ...shown.pinnedGroups.map(entry => ({ kind: 'group', id: entry.groupId, botId: entry.botId })),
    ...shown.pinnedRoutines.map(entry => ({ kind: 'routine', id: entry.routineId, botId: entry.botId })),
  ] : [];
  const syncPending = async () => {
    setDisconnecting(true); setPendingError(null);
    try {
      await marketplace.syncPinned(pendingTargets);
      await confirmDisconnect();
    } catch (failure) { setPendingError(failure); setDisconnecting(false); }
  };
  const status = mcpStatusText(service);
  const connected = service?.connection?.state === 'connected';
  const chatBots = bots.filter(bot => bot.kind !== 'group');
  // Bots the server reports as pending: listed by name, each with its own retry.
  const pendingBots = service ? chatBots.flatMap(bot => {
    const entry = service.enabledBots.find(item => item.botId === bot.id);
    return service.connection.pendingDisableBots?.includes(bot.id) || entry?.sessionSync === 'unconfirmed' ? [{ bot, enabled: Boolean(entry) }] : [];
  }) : [];
  const retrySync = async (botId, enabled) => {
    setPendingError(null);
    try { await marketplace.setBot(botId, enabled); }
    catch (failure) { setPendingError(failure); }
  };
  return <Dialog title="MCP 市场" className="qb-mcp-dialog" onClose={onClose} busy={busy || disconnecting}>
    {view === 'home' ? <div className="qb-mcp-market">
      {loading && !service && <p className="qb-note qb-mcp-span" role="status">正在读取市场服务…</p>}
      {error && !service && <div className="qb-mcp-feedback qb-mcp-span"><p className="qb-error" role="alert">{error.message}</p><button type="button" className="qb-secondary" onClick={() => void load()}>重试</button></div>}
      {service && <article className="qb-mcp-card" aria-label={service.name}>
        <div className="qb-mcp-card-head"><span className="qb-mcp-card-icon" aria-hidden="true"><PlugIcon /></span>
          <h3>{service.name}</h3></div>
        <p className="qb-mcp-desc">{service.description}</p>
        <div className="qb-mcp-card-foot">
          <p className="qb-mcp-status" data-state={status.includes('已连接') ? 'success' : status === '未连接' ? 'neutral' : 'warning'} role="status">{service.unconfirmed ? '停用待确认' : status}</p>
          <div className="qb-mcp-card-actions">
            {connected || status !== '未连接'
              ? <button type="button" className="qb-primary" onClick={() => setView('manage')}>管理</button>
              : <button type="button" className="qb-primary" onClick={() => setView('manage')}>连接 GitHub</button>}
          </div>
        </div>
      </article>}
    </div> : null}
    {view === 'manage' && service && <div className="qb-mcp-manage">
      <p className="qb-mcp-status" data-state={connected ? 'success' : 'neutral'} role="status">{mcpStatusText(service)}</p>
      <ConnectionView marketplace={marketplace} />
      <section className="qb-mcp-block" aria-label="启用 GitHub 的 Bot">
        <div className="qb-mcp-block-head"><h3>启用 GitHub 的 Bot</h3>{service.botCount > 0 && <span className="qb-props-badge">{service.botCount}</span>}</div>
        <ul className="qb-mcp-bots">
          {chatBots.map(bot => <BotRow key={bot.id} bot={bot} service={service} marketplace={marketplace} />)}
          {!chatBots.length && <li className="qb-mcp-empty">暂无可用的单聊 Bot</li>}
        </ul>
        {nextPage && <button type="button" className="qb-secondary" disabled={loadingBots} onClick={() => void onLoadMoreBots?.()}>加载更多 Bot</button>}
        <p className="qb-note">默认不全选。关闭某个 Bot 只影响它自己，其他 Bot 的授权保持不变。</p>
      </section>
      {(service.unconfirmed || service.connection?.pendingDisableBots?.length > 0) && <section className="qb-mcp-block" aria-label="停用待确认">
        <h3>停用待确认</h3>
        <p className="qb-error" role="alert">有 Bot 的旧会话尚未与云端配置同步，仍可能使用 GitHub 服务，尚未确认全部停用。</p>
        <ul className="qb-mcp-bots">
          {pendingBots.map(entry => <li key={entry.bot.id} className="qb-mcp-bot">
            <span className="qb-mcp-bot-name" title={entry.bot.name}>{entry.bot.name}</span>
            <span className="qb-mcp-bot-state">停用待确认</span>
            <button type="button" className="qb-secondary" disabled={busy || disconnecting} onClick={() => void retrySync(entry.bot.id, entry.enabled)}>重试同步</button>
          </li>)}
        </ul>
        <button type="button" className="qb-secondary" disabled={busy || disconnecting} onClick={() => setView('disconnect')}>查看受影响对象</button>
        {pendingError && <Note tone="danger">{pendingError.message}</Note>}
      </section>}
      <div className="qb-dialog-actions">
        <button type="button" className="qb-secondary" onClick={() => setView('home')}>返回</button>
        {connected && <button type="button" className="qb-danger-button" onClick={() => { setResult(null); setView('disconnect'); }}>断开 GitHub</button>}
      </div>
    </div>}
    {view === 'disconnect' && service && <div className="qb-mcp-disconnect">
      {result?.status === 'disconnected' ? <>
        <p className="qb-mcp-identity" role="status">已解除 GitHub 连接，所有 Bot 的 GitHub 服务均已停用。</p>
        <p className="qb-note">{service.guidance?.revokeUrl ? <>如不再需要，请在 GitHub 撤销令牌以使其彻底失效：<a className="qb-mcp-link" href={service.guidance.revokeUrl} target="_blank" rel="noopener noreferrer">{service.guidance.revokeUrl}</a></> : null}</p>
        <div className="qb-dialog-actions"><button type="button" className="qb-primary" onClick={onClose}>完成</button></div>
      </> : <>
        <h3>断开 GitHub 连接</h3>
        {disconnecting && <p className="qb-note" role="status">正在核对受影响对象…</p>}
        {shown && <div className="qb-mcp-impact">
          <ul>
            <li>将停用 { shown.enabledBots.length } 个 Bot 的 GitHub 服务。</li>
            {shown.pinnedGroups.length > 0 && <li>{shown.pinnedGroups.length} 个群聊仍固定使用旧版本成员。</li>}
            {shown.pinnedRoutines.length > 0 && <li>{shown.pinnedRoutines.length} 个定时任务仍固定使用旧版本。</li>}
            {shown.openGroupSessions.length > 0 && <li>{shown.openGroupSessions.length} 个已打开的群会话需要单独核对。</li>}
            {shown.runningRunsStatus === 'unknown' && <li>定时任务是否正在运行暂时无法确认。</li>}
            {shown.runningRuns > 0 && <li>{shown.runningRuns} 个定时任务正在运行。</li>}
          </ul>
          <p className="qb-note">{shown.disclosure?.botDisable}</p>
          <p className="qb-note">{shown.disclosure?.disconnect}</p>
          <p className="qb-note">{shown.disclosure?.revoke}{service.guidance?.revokeUrl ? <>（<a className="qb-mcp-link" href={service.guidance.revokeUrl} target="_blank" rel="noopener noreferrer">{service.guidance.revokeUrl}</a>）</> : null}</p>
          {pendingTargets.length > 0 && <label className="qb-mcp-check"><input type="checkbox" checked={syncPinned} onChange={event => setSyncPinned(event.target.checked)} />同时把固定旧版的群聊与定时任务更新到最新版本。同步更新可能带入模型、提示词等其他 Bot 属性。</label>}
        </div>}
        {pendingError && <Note tone="danger">{pendingError.message}</Note>}
        {result?.status === 'pending_confirmation' && <Note tone="warning">仍未确认全部停用：请先关闭已打开的群会话，或对固定旧版的对象执行同步更新，然后重试。</Note>}
        <div className="qb-dialog-actions">
          <button type="button" className="qb-secondary" disabled={disconnecting || busy} onClick={() => setView('manage')}>返回</button>
          {pendingTargets.length > 0 && <button type="button" className="qb-secondary" disabled={disconnecting || busy} onClick={() => void syncPending()}>同步更新</button>}
          <button type="button" className="qb-danger-button" disabled={disconnecting || busy} onClick={() => void confirmDisconnect()}>{result?.status === 'pending_confirmation' ? '重试核对并断开' : '断开 GitHub'}</button>
        </div>
      </>}
    </div>}
  </Dialog>;
}
