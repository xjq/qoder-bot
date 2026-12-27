import { useEffect, useRef, useState } from 'react';
import { DEFAULT_AVATAR } from '../avatar.js';
import { buildSystemPrompt, BOT_SYSTEM_TEMPLATE } from '../bot-prompt.js';
import { apiRequest, ApiError } from '../api.js';
import { randomUUID } from '../uuid.js';
import { BotAvatar } from './BotAvatar.jsx';
import { AvatarPicker } from './AvatarPicker.jsx';
import { Dialog } from './Dialog.jsx';

// Issue #120: the model menu needs the catalog operation. A desktop shell whose bridge has no
// listModels keeps the previous dialog (no catalog call, no model menu, no modelId on submit).
const canListModels = () => globalThis.qoderbot === undefined || typeof globalThis.qoderbot?.listModels === 'function';
const selectable = items => items.filter(model => model && typeof model.id === 'string' && model.id)
  .map(model => ({ id: model.id, displayName: typeof model.displayName === 'string' && model.displayName ? model.displayName : model.id }));

export function CreateBotDialog({ revision, onCreated, onChecked, onClose, onBusinessError, template = BOT_SYSTEM_TEMPLATE }) {
  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState({ ...DEFAULT_AVATAR });
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState(null);
  const [modelId, setModelId] = useState('');
  // Catalog state: modelsLoading → models (non-empty list) | modelsError | neither (empty catalog).
  const [selectModel] = useState(canListModels);
  const [modelsLoading, setModelsLoading] = useState(selectModel);
  const [models, setModels] = useState([]);
  const [modelsError, setModelsError] = useState(null);
  // True once a load has shown the catalog unusable (failed or empty); it stays true through
  // a reload so the retry control does not blink away, and clears on a non-empty catalog.
  const [catalogBlocked, setCatalogBlocked] = useState(false);
  // A reload the user asked for keeps its control on screen (disabled) until it has answered.
  const [reloadPending, setReloadPending] = useState(false);
  const pending = useRef(false);
  const operation = useRef(randomUUID());
  const nameInput = useRef(null);
  const controller = useRef(null);
  const modelsRequest = useRef(null);
  const currentRevision = useRef(revision);
  currentRevision.current = revision;
  useEffect(() => {
    const current = new AbortController();
    controller.current = current;
    return () => current.abort();
  }, []);
  // Each load owns its AbortController: an unmount, a newer load or a revision change aborts
  // the one in flight, and its late result never reaches state.
  const loadModels = async () => {
    modelsRequest.current?.abort();
    const current = new AbortController();
    modelsRequest.current = current;
    setModelsLoading(true);
    try {
      const result = await apiRequest('/api/models', { revision: currentRevision.current, signal: current.signal });
      if (modelsRequest.current !== current) return;
      if (!result || typeof result !== 'object' || !Array.isArray(result.items)) throw new ApiError('CLOUD_ERROR', '服务暂时不可用');
      const items = selectable(result.items);
      setModels(items); setModelsError(null); setCatalogBlocked(items.length === 0); setReloadPending(false);
      const nextId = items.find(model => model.id === result.defaultModelId)?.id ?? items[0]?.id ?? '';
      // A different selection is a changed draft: new operation id.
      if (nextId !== modelId) { setModelId(nextId); operation.current = randomUUID(); }
    } catch (failure) {
      if (modelsRequest.current !== current) return;
      setModelsError(failure); setCatalogBlocked(true); setReloadPending(false);
      onBusinessError?.(failure, currentRevision.current);
    } finally { if (modelsRequest.current === current) setModelsLoading(false); }
  };
  useEffect(() => {
    if (!selectModel) return;
    void loadModels();
    return () => { modelsRequest.current?.abort(); modelsRequest.current = null; };
  }, [selectModel, revision]);
  const trimmed = name.trim();
  const resultUnknown = error?.code?.endsWith('OUTCOME_UNKNOWN');
  const modelReady = !selectModel || (!modelsLoading && !catalogBlocked && models.length > 0 && modelId !== '');
  const enabled = trimmed.length > 0 && trimmed.length <= 100 && typeof template === 'string' && !!template.trim() && !resultUnknown && modelReady;
  const editName = value => { if (resultUnknown) return; setName(value); operation.current = randomUUID(); setError(null); };
  const editAvatar = value => { if (resultUnknown) return; setAvatar(value); operation.current = randomUUID(); setError(null); };
  // A reload the user asked for starts over: the previous submit result no longer applies.
  const reloadModels = () => { if (busy || resultUnknown) return; setError(null); setReloadPending(true); void loadModels(); };
  const editModel = nextId => {
    if (resultUnknown || busy || nextId === modelId) return;
    setModelId(nextId); operation.current = randomUUID(); setError(null);
  };
  const checkList = async () => {
    const signal = controller.current?.signal;
    if (!resultUnknown || pending.current || !signal || signal.aborted) return;
    const active = () => controller.current?.signal === signal && !signal.aborted;
    pending.current = true; setBusy(true); setChecking(true);
    try {
      const page = await apiRequest('/api/bots', { revision, signal });
      if (!active()) return;
      onChecked?.(page, revision);
      setError({ code: 'CREATE_OUTCOME_UNKNOWN', message: '已核对 Bot 列表，创建结果仍待确认；不会按同名判断成功或自动重发', retryable: false });
    } catch (failure) {
      if (!active()) return;
      setError({ code: 'CREATE_OUTCOME_UNKNOWN', message: `无法核对 Bot 列表：${failure.message}；创建结果仍待确认`, retryable: false });
      onBusinessError?.(failure, revision);
    } finally { if (active()) { pending.current = false; setBusy(false); setChecking(false); } }
  };
  const submit = async event => {
    event.preventDefault();
    const signal = controller.current?.signal;
    if (!enabled || pending.current || event.nativeEvent.isComposing || !signal || signal.aborted) return;
    const active = () => controller.current?.signal === signal && !signal.aborted;
    pending.current = true; setBusy(true); setError(null);
    try {
      const result = await apiRequest('/api/bots', { method: 'POST', revision, signal,
        body: { name: trimmed, avatar, system: buildSystemPrompt(trimmed, template), operationId: operation.current, ...(selectModel ? { modelId } : {}) } });
      if (active()) onCreated(result.bot, result.cacheWarning, result);
    } catch (failure) {
      if (!active()) return;
      const unknown = !failure.status || failure.status >= 500 || (failure.status >= 200 && failure.status < 300);
      const next = unknown ? { code: 'CREATE_OUTCOME_UNKNOWN', message: '创建结果待确认，请先同步 Bot 列表，勿直接重试', retryable: false } : failure;
      setError(next);
      onBusinessError?.(failure, revision);
    } finally { if (active()) { pending.current = false; setBusy(false); } }
  };
  const modelRejected = error?.code === 'MODEL_UNAVAILABLE' || error?.code === 'CONTEXT_WINDOW_UNSUPPORTED';
  const modelFrozen = busy || resultUnknown;
  let modelStatus = null, modelHint = null;
  if (modelsLoading) modelStatus = '正在加载可用模型…';
  else if (catalogBlocked) {
    modelStatus = modelsError ? '加载模型失败' : '暂无可用模型';
    modelHint = modelsError ? `无法加载可用模型：${modelsError.message}` : '当前账号暂无可用模型';
  }
  return <Dialog title="新建 Bot" onClose={onClose} busy={busy} initialFocus={nameInput} className="qb-create-dialog"><form className="qb-form" onSubmit={submit} onKeyDown={event => { if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault(); }}>
    <div className="bt-create-preview"><BotAvatar avatar={avatar} size={64} /><span className="bt-create-name">{trimmed || '新 Bot'}</span></div>
    <label className="bt-field"><span className="bt-field-label">Bot名字</span><input className="bt-input" aria-label="Bot名字" ref={nameInput} value={name} onChange={event => editName(event.target.value)} disabled={busy || resultUnknown} maxLength={100} /></label>
    {selectModel && <div className="bt-field qb-model-field">
      <label><span className="bt-field-label">模型</span><select className="bt-input qb-model-select" aria-label="模型" tabIndex={0} value={modelId} onChange={event => editModel(event.target.value)} disabled={modelFrozen || modelsLoading || models.length === 0} aria-busy={modelsLoading}>
        {modelStatus ? <option value="">{modelStatus}</option> : models.map(model => <option key={model.id} value={model.id}>{model.displayName}</option>)}
      </select></label>
      {modelHint && <p role="alert" className="qb-note qb-model-note">{modelHint}</p>}
      {(catalogBlocked || modelRejected || reloadPending) && <button type="button" className="qb-secondary qb-model-retry" disabled={modelFrozen || modelsLoading} onClick={reloadModels}>重新加载模型</button>}
    </div>}
    <AvatarPicker value={avatar} onChange={editAvatar} disabled={busy || resultUnknown} />
    {typeof template !== 'string' && <p role="status" className="qb-note">固定提示词尚未配置</p>}
    {error && <p role="alert" className="qb-error">{error.message}</p>}
    {resultUnknown && <button type="button" className="qb-secondary" disabled={busy} onClick={() => void checkList()}>{checking ? '正在核对 Bot 列表' : '核对 Bot 列表'}</button>}
    <div className="qb-dialog-actions"><button type="button" className="qb-secondary" disabled={busy} onClick={onClose}>取消</button><button type="submit" className="qb-primary" disabled={busy || !enabled}>{busy && !checking ? '正在创建' : '创建'}</button></div>
  </form></Dialog>;
}
