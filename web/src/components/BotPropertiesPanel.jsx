import { useEffect, useRef, useState } from 'react';
import { BotAvatar } from './BotAvatar.jsx';
import { EntityAvatar } from './GroupAvatar.jsx';
import { CheckIcon, ChevronDownIcon, ClockIcon, CloseIcon, PlugIcon } from '../dsbot-ui/icons.jsx';
import { formatContextWindow, formatNextRun, formatRoutineSchedule } from '../routine-schedule.js';

const MCP_STATE_LABELS = {
  effective: '已开启 · 当前会话已生效',
  rotated: '已开启 · 已切换到新会话并生效',
  rotation_pending: '已开启 · 待当前会话空闲后自动切换',
  no_session: '已开启 · 新会话生效',
  not_effective: '已开启 · 当前会话未生效',
  rotation_required: '已开启 · 当前会话未生效，请重试同步',
  unconfirmed: '停用待确认',
};
// Issue #149: one GitHub switch per single-chat Bot, sharing the marketplace state.
function McpSection({ mcp }) {
  const { botName, connection, enabled, sessionSync, unknown, pendingDisable, busy, error, notice, pinnedCount, onToggle, onOpenMarketplace, onCheck, onRetrySync } = mcp;
  // The cloud configuration has not reached a session yet: the user retries the switch (the
  // Agent write is skipped as a no-op; only the session is synchronized).
  const needsSync = pendingDisable === true || ['unconfirmed', 'rotation_required'].includes(sessionSync);
  const connected = connection.state === 'connected';
  // Per Bot: this Bot's own unconfirmed session or its own pending disable, never another Bot's.
  const unconfirmed = sessionSync === 'unconfirmed' || pendingDisable === true;
  const label = !connected
    ? connection.state === 'credential_missing' ? '凭据异常，请在 MCP 市场重新连接' : '未连接，开启前需先在 MCP 市场连接 GitHub'
    : unknown ? '更新结果待核对' : unconfirmed ? '停用待确认' : enabled ? (MCP_STATE_LABELS[sessionSync] ?? '已开启') : '已连接，未开启';
  return <section className="qb-props-section" aria-label="MCP 服务">
    <div className="qb-props-section-head">
      <span className="qb-props-section-left"><span className="qb-props-section-label">MCP 服务</span></span>
      <button type="button" className="qb-props-link" onClick={onOpenMarketplace}>MCP 市场</button>
    </div>
    <div className="qb-props-card">
      <div className="qb-routine-item">
        <div className="qb-routine-row">
          <span className="qb-routine-icon" aria-hidden="true"><PlugIcon /></span>
          <div className="qb-routine-info">
            <span className="qb-routine-name">GitHub</span>
            <span className="qb-routine-sub">{label}</span>
          </div>
          <button type="button" role="switch" className="qb-switch" aria-checked={enabled}
            aria-label={`${enabled ? '关闭' : '开启'} ${botName} 的 GitHub 服务`}
            disabled={busy || unknown} onClick={() => void onToggle(!enabled)}><span className="qb-switch-knob" /></button>
        </div>
      </div>
    </div>
    {error && <p className="qb-error" role="alert">{error.message}</p>}
    {notice && <p className="qb-note" role="status">{notice}</p>}
    {unknown && <button type="button" className="qb-secondary qb-props-action-btn" disabled={busy} onClick={() => void onCheck()}>{busy ? '核对中…' : '核对状态'}</button>}
    {needsSync && !unknown && <div className="qb-routine-row-error">
      <p className="qb-note" role="status">{sessionSync === 'rotation_required' ? '当前会话尚未生效，GitHub 服务暂不可用。' : '旧会话尚未与云端配置同步，仍可能使用 GitHub 服务。'}</p>
      <button type="button" className="qb-secondary qb-props-action-btn" disabled={busy} onClick={() => void onRetrySync()}>{busy ? '正在同步…' : '重试同步'}</button>
    </div>}
    {unconfirmed && !unknown && <p className="qb-note" role="status"><button type="button" className="qb-props-link" onClick={onOpenMarketplace}>查看受影响对象</button></p>}
    {sessionSync === 'rotation_pending' && <p className="qb-note" role="status">当前会话将在空闲后自动切换，届时 GitHub 服务生效。</p>}
    {pinnedCount > 0 && !unconfirmed && <p className="qb-note" role="status">{pinnedCount} 个群聊或定时任务仍固定使用旧版本，可能继续使用 GitHub 服务。<button type="button" className="qb-props-link" onClick={onOpenMarketplace}>前往同步更新</button></p>}
    <p className="qb-note">访问 GitHub 仓库、代码、Issue、PR 与提交（读写权限由 PAT 决定）。个人 GitHub 凭据不会带入群聊或定时任务。</p>
  </section>;
}

export function BotPropertiesPanel({
  id = 'qb-bot-properties',
  bot,
  connectionState = { tone: 'neutral', text: '尚未建立会话' },
  blocked = false,
  chatStale = false,
  activeBusy = false,
  properties,
  members = null,
  bots = [],
  membersLoading = false,
  onOpenMembers,
  membersDisabled = false,
  mcp = null,
  onClose,
}) {
  const [modelOpen, setModelOpen] = useState(false);
  const modelBoxRef = useRef(null);
  const isGroup = bot?.kind === 'group';

  useEffect(() => { setModelOpen(false); }, [bot?.id]);

  useEffect(() => {
    if (!modelOpen) return undefined;
    const onPointerDown = event => {
      if (!modelBoxRef.current?.contains(event.target)) setModelOpen(false);
    };
    const onKeyDown = event => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setModelOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [modelOpen]);

  if (!bot) return null;

  const {
    models = [], modelsLoading = false, modelsError = null, reloadModels,
    botModel = null, botModelLoading = false, botModelError = null,
    modelSaving = false, modelNotice = null, modelUnknown = null, selectModel, checkModel,
    routines = [], routinesNextPage = null, routinesCache = null, routinesLoading = false,
    routinesError = null, reloadRoutines, loadMoreRoutines,
    togglingIds = [], routineNotice = null, routineErrors = {}, unknownRoutines = {},
    toggleRoutine, checkRoutine,
  } = properties ?? {};

  const matchedModel = botModel ? models.find(entry => entry.id === botModel.id) : null;
  const activeModelName = botModelLoading && !botModel
    ? '加载中…'
    : matchedModel?.displayName || botModel?.id || (botModelError ? '获取失败' : '未配置');
  const activeCtx = formatContextWindow(botModel?.contextWindow ?? null);
  const modelDisabled = blocked || chatStale || modelSaving || Boolean(modelUnknown) || (modelsLoading && !models.length);

  // Authoritative group roster from GET /members, falling back to Bot summary only while loading.
  const displayMembers = Array.isArray(members)
    ? members
    : Array.isArray(bot.members)
      ? bot.members.map(entry => ({
        botId: entry.botId,
        name: entry.name,
        avatar: entry.avatar,
        archived: entry.state === 'archived',
      }))
      : [];

  return (
    <aside id={id} className="qb-props" aria-label={isGroup ? '群聊属性' : 'Bot 属性'}>
      <div className="qb-props-inner">
        <header className="qb-props-top">
          <h2 className="qb-props-title">{isGroup ? '群聊属性' : 'Bot 属性'}</h2>
          <button type="button" className="bt-round qb-props-close" aria-label="关闭属性面板" title="关闭" onClick={onClose}>
            <CloseIcon />
          </button>
        </header>

        <div className="qb-props-scroll">
          <div className="qb-props-hero">
            <EntityAvatar bot={bot} members={isGroup ? displayMembers : null} bots={bots} size={60} label={`${bot.name}头像`} />
            <div className="qb-props-name-row">
              <h3 className="qb-props-name" title={bot.name}>{bot.name}</h3>
              {isGroup && <span className="qb-kind-badge">群聊</span>}
            </div>
            <div className="qb-props-meta">
              <span className="qb-props-conn" data-state={connectionState.tone}>
                <span className="qb-status-dot" aria-hidden="true" />
                {connectionState.text}
              </span>
              {bot.group?.name && <span className="qb-props-tag">{bot.group.name}</span>}
            </div>
          </div>

          {isGroup ? (
            <section className="qb-props-section" aria-label="群成员">
              <div className="qb-props-section-head">
                <span className="qb-props-section-left">
                  <span className="qb-props-section-label">群成员</span>
                  <span className="qb-props-badge">{displayMembers.length}</span>
                </span>
                {onOpenMembers && (
                  <button type="button" className="qb-props-link" disabled={membersDisabled} onClick={() => onOpenMembers(bot)}>
                    管理成员
                  </button>
                )}
              </div>
              <div className="qb-props-card">
                {membersLoading && !displayMembers.length ? (
                  <div className="qb-props-empty">正在读取群成员…</div>
                ) : displayMembers.length ? (
                  <ul className="qb-props-member-list">
                    {displayMembers.map(member => (
                      <li key={member.botId} className="qb-props-member-row" data-archived={member.archived || undefined}>
                        {member.avatar
                          ? <BotAvatar avatar={member.avatar} size={28} label={`${member.name || member.botId}头像`} />
                          : <span className="qb-props-avatar-fallback" aria-hidden="true">•</span>}
                        <span className="qb-props-member-name" title={member.name || member.botId}>
                          {member.name || '未知成员'}
                        </span>
                        {member.archived && <span className="qb-speaker-archived">已归档</span>}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="qb-props-empty">暂无成员信息</div>
                )}
              </div>
              <p className="qb-note">群聊不支持切换模型；增删群成员对之后新建会话生效。</p>
            </section>
          ) : (
            <>
              <section className="qb-props-section" aria-label="模型选择">
                <div className="qb-props-section-head">
                  <span className="qb-props-section-label">模型</span>
                  {(modelsError || botModelError) && (
                    <button type="button" className="qb-props-link" disabled={modelsLoading || botModelLoading || modelSaving} onClick={reloadModels}>
                      刷新
                    </button>
                  )}
                </div>
                <div className="qb-props-card" ref={modelBoxRef}>
                  <button
                    type="button"
                    className="qb-model-trigger"
                    aria-label="选择模型"
                    aria-haspopup="listbox"
                    aria-expanded={modelOpen}
                    disabled={modelDisabled}
                    onClick={() => setModelOpen(value => !value)}
                  >
                    <span className="qb-model-row-label">当前模型</span>
                    <span className="qb-model-value">
                      <span className="qb-model-value-text" title={activeModelName}>
                        {modelSaving ? '保存中…' : activeModelName}
                      </span>
                      <span className="qb-model-chev" data-open={modelOpen || undefined} aria-hidden="true">
                        <ChevronDownIcon />
                      </span>
                    </span>
                  </button>
                  {modelOpen && (
                    <div className="qb-model-menu" role="listbox" aria-label="可选模型">
                      {modelsLoading && !models.length ? (
                        <div className="qb-props-empty">正在读取可用模型…</div>
                      ) : models.length ? (
                        models.map(item => {
                          const selectedOption = botModel?.id === item.id;
                          const ctxLabel = formatContextWindow(item.maxContextWindow);
                          return (
                            <button
                              key={item.id}
                              type="button"
                              role="option"
                              className="qb-model-option"
                              aria-selected={selectedOption}
                              onClick={async () => {
                                setModelOpen(false);
                                await selectModel(item.id);
                              }}
                            >
                              <span className="qb-model-opt-main">
                                <span className="qb-model-opt-name">{item.displayName}</span>
                                {ctxLabel && <span className="qb-model-opt-desc">自动最大上下文 {ctxLabel}</span>}
                              </span>
                              {selectedOption && <span className="qb-model-check" aria-hidden="true"><CheckIcon /></span>}
                            </button>
                          );
                        })
                      ) : (
                        <div className="qb-props-empty">暂无可选模型</div>
                      )}
                    </div>
                  )}
                </div>
                {modelNotice && (
                  <p className="qb-props-notice" data-tone={modelNotice.tone} role="status">
                    {modelNotice.text}
                  </p>
                )}
                {(modelsError || botModelError) && (
                  <div className="qb-props-feedback">
                    <p className="qb-error" role="alert">{(botModelError || modelsError).message}</p>
                    {modelUnknown && (
                      <button type="button" className="qb-secondary qb-props-action-btn" disabled={modelSaving} onClick={() => void checkModel()}>
                        {modelSaving ? '正在核对…' : '核对模型状态'}
                      </button>
                    )}
                  </div>
                )}
                <p className="qb-note">
                  自动使用该模型支持的最大上下文窗口{activeCtx ? `（当前 ${activeCtx}）` : ''}，并尝试同步至当前会话。
                  {activeBusy ? ' 当前有回复生成中，切换可能等待或于新会话生效。' : ''}
                </p>
              </section>

              <section className="qb-props-section" aria-label="定时任务">
                <div className="qb-props-section-head">
                  <span className="qb-props-section-left">
                    <span className="qb-props-section-label">定时任务</span>
                    {!routinesLoading && <span className="qb-props-badge">{routines.length}</span>}
                  </span>
                  {routinesError && (
                    <button type="button" className="qb-props-link" disabled={routinesLoading} onClick={reloadRoutines}>
                      重试
                    </button>
                  )}
                </div>
                <div className="qb-props-card">
                  {routinesLoading && !routines.length ? (
                    <div className="qb-props-empty">正在读取定时任务…</div>
                  ) : routinesError && !routines.length ? (
                    <div className="qb-props-empty">
                      <p className="qb-error" role="alert">{routinesError.message}</p>
                    </div>
                  ) : routines.length ? (
                    <ul className="qb-routine-list">
                      {routines.map(routine => {
                        const busy = togglingIds.includes(routine.id);
                        const unknown = Boolean(unknownRoutines[routine.id]);
                        const rowError = routineErrors[routine.id];
                        return (
                          <li key={routine.id} className="qb-routine-item" data-paused={!routine.enabled || undefined}>
                            <div className="qb-routine-row">
                              <span className="qb-routine-icon" aria-hidden="true"><ClockIcon /></span>
                              <div className="qb-routine-info">
                                <span className="qb-routine-name" title={routine.name}>{routine.name}</span>
                                <span className="qb-routine-sub">{formatRoutineSchedule(routine.cron, routine.timezone)}</span>
                                <span className="qb-routine-next">{formatNextRun(routine)}</span>
                              </div>
                              <button
                                type="button"
                                role="switch"
                                className="qb-switch"
                                aria-checked={routine.enabled}
                                aria-label={`${routine.enabled ? '暂停' : '开启'}定时任务 ${routine.name}`}
                                disabled={busy || blocked || routinesCache?.stale === true || unknown}
                                onClick={() => void toggleRoutine(routine)}
                              >
                                <span className="qb-switch-knob" />
                              </button>
                            </div>
                            {rowError && (
                              <div className="qb-routine-row-error">
                                <p className="qb-error" role="alert">{rowError}</p>
                                {unknown && (
                                  <button type="button" className="qb-secondary qb-props-action-btn" disabled={busy} onClick={() => void checkRoutine(routine.id)}>
                                    {busy ? '核对中…' : '核对状态'}
                                  </button>
                                )}
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <div className="qb-props-empty">暂无定时任务</div>
                  )}
                </div>
                {routinesCache?.stale && (
                  <p className="qb-note" role="status">当前展示离线缓存，恢复网络后可启停定时任务。</p>
                )}
                {routinesNextPage && (
                  <button type="button" className="qb-secondary qb-props-action-btn" disabled={routinesLoading} onClick={() => void loadMoreRoutines()}>
                    {routinesLoading ? '加载中…' : '加载更多定时任务'}
                  </button>
                )}
                {routineNotice && <p className="qb-props-notice" data-tone="success" role="status">{routineNotice}</p>}
                <p className="qb-note">在对话中用自然语言创建或修改定时任务；重新开启仅恢复后续计划，不补跑。</p>
              </section>

              {/* Issue #149: after 定时任务, single-chat Bots only (a group never receives the credential). */}
              {mcp && <McpSection mcp={mcp} />}
            </>
          )}
        </div>
      </div>
    </aside>
  );
}
