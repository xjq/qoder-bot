import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from './api.js';

const isUnknown = error => error?.code === 'UPDATE_OUTCOME_UNKNOWN' || !error?.status || error.status >= 500 || (error.status >= 200 && error.status < 300);

export function useBotProperties({ open, bot, revision, routineVersion = 0, onBusinessError }) {
  const isChat = Boolean(open && bot && bot.kind === 'chat' && revision);
  const botId = bot?.id ?? null;

  const [models, setModels] = useState([]);
  const [modelsLoadedRevision, setModelsLoadedRevision] = useState(null);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState(null);
  const [modelsRefresh, setModelsRefresh] = useState(0);

  const [botModel, setBotModel] = useState(null);
  const [botModelLoading, setBotModelLoading] = useState(false);
  const [botModelError, setBotModelError] = useState(null);
  const [modelSaving, setModelSaving] = useState(false);
  const [modelNotice, setModelNotice] = useState(null);
  const [modelUnknown, setModelUnknown] = useState(null);
  const [botModelRefresh, setBotModelRefresh] = useState(0);

  const [routines, setRoutines] = useState([]);
  const [routinesNextPage, setRoutinesNextPage] = useState(null);
  const [routinesCache, setRoutinesCache] = useState(null);
  const [routinesLoading, setRoutinesLoading] = useState(false);
  const [routinesError, setRoutinesError] = useState(null);
  const [routinesRefresh, setRoutinesRefresh] = useState(0);
  const [togglingIds, setTogglingIds] = useState([]);
  const [routineNotice, setRoutineNotice] = useState(null);
  const [routineErrors, setRoutineErrors] = useState({});
  const [unknownRoutines, setUnknownRoutines] = useState({});

  const revisionRef = useRef(revision);
  revisionRef.current = revision;
  const botIdRef = useRef(botId);
  botIdRef.current = botId;
  const alive = useRef(true);
  const modelEpoch = useRef(0);
  const routineEpoch = useRef(0);
  const modelSavingRef = useRef(false);
  const togglingRef = useRef(new Set());

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  // Reset cached catalog on PAT/revision switch.
  useEffect(() => {
    setModels([]);
    setModelsLoadedRevision(null);
    setModelsError(null);
  }, [revision]);

  // Reset per-Bot ephemeral feedback when switching Bots or closing.
  useEffect(() => {
    modelEpoch.current++;
    routineEpoch.current++;
    modelSavingRef.current = false;
    togglingRef.current.clear();
    setBotModel(null);
    setBotModelError(null);
    setModelSaving(false);
    setModelNotice(null);
    setModelUnknown(null);
    setRoutines([]);
    setRoutinesNextPage(null);
    setRoutinesCache(null);
    setRoutinesError(null);
    setTogglingIds([]);
    setRoutineNotice(null);
    setRoutineErrors({});
    setUnknownRoutines({});
  }, [botId, revision]);

  // Load cloud-authoritative model catalog lazily when a chat Bot's panel is opened.
  useEffect(() => {
    if (!isChat) return undefined;
    if (modelsLoadedRevision === revision) return undefined;
    const controller = new AbortController();
    const activeRevision = revision;
    setModelsLoading(true);
    setModelsError(null);
    apiRequest('/api/models', { revision: activeRevision, signal: controller.signal }).then(data => {
      if (!alive.current || controller.signal.aborted || revisionRef.current !== activeRevision) return;
      setModels(Array.isArray(data?.models) ? data.models : []);
      setModelsLoadedRevision(activeRevision);
    }).catch(error => {
      if (!alive.current || controller.signal.aborted || revisionRef.current !== activeRevision) return;
      setModelsError(error);
      onBusinessError?.(error, activeRevision);
    }).finally(() => {
      if (alive.current && !controller.signal.aborted && revisionRef.current === activeRevision) setModelsLoading(false);
    });
    return () => controller.abort();
  }, [isChat, revision, modelsRefresh, onBusinessError]);

  // Load current Bot's cloud-authoritative model.
  useEffect(() => {
    if (!isChat || !botId) return undefined;
    const controller = new AbortController();
    const epoch = ++modelEpoch.current;
    const activeRevision = revision;
    const targetBotId = botId;
    setBotModelLoading(true);
    setBotModelError(null);
    apiRequest(`/api/bots/${encodeURIComponent(targetBotId)}/model`, { revision: activeRevision, signal: controller.signal }).then(data => {
      if (!alive.current || controller.signal.aborted || epoch !== modelEpoch.current || revisionRef.current !== activeRevision || botIdRef.current !== targetBotId) return;
      setBotModel(data?.model ?? null);
    }).catch(error => {
      if (!alive.current || controller.signal.aborted || epoch !== modelEpoch.current || revisionRef.current !== activeRevision || botIdRef.current !== targetBotId) return;
      setBotModelError(error);
      onBusinessError?.(error, activeRevision);
    }).finally(() => {
      if (alive.current && !controller.signal.aborted && epoch === modelEpoch.current) setBotModelLoading(false);
    });
    return () => controller.abort();
  }, [isChat, botId, revision, botModelRefresh, onBusinessError]);

  // Load current Bot's scheduled routines (C018).
  useEffect(() => {
    if (!isChat || !botId) return undefined;
    const controller = new AbortController();
    const epoch = ++routineEpoch.current;
    const activeRevision = revision;
    const targetBotId = botId;
    setRoutinesLoading(true);
    setRoutinesError(null);
    apiRequest(`/api/bots/${encodeURIComponent(targetBotId)}/routines`, { revision: activeRevision, signal: controller.signal }).then(data => {
      if (!alive.current || controller.signal.aborted || epoch !== routineEpoch.current || revisionRef.current !== activeRevision || botIdRef.current !== targetBotId) return;
      setRoutines(Array.isArray(data?.items) ? data.items : []);
      setRoutinesNextPage(data?.nextPage ?? null);
      setRoutinesCache(data?.cache ?? null);
    }).catch(error => {
      if (!alive.current || controller.signal.aborted || epoch !== routineEpoch.current || revisionRef.current !== activeRevision || botIdRef.current !== targetBotId) return;
      setRoutinesError(error);
      onBusinessError?.(error, activeRevision);
    }).finally(() => {
      if (alive.current && !controller.signal.aborted && epoch === routineEpoch.current) setRoutinesLoading(false);
    });
    return () => controller.abort();
  }, [isChat, botId, revision, routinesRefresh, routineVersion, onBusinessError]);

  const reloadModels = useCallback(() => {
    setModelsLoadedRevision(null);
    setModelsError(null);
    setModelsRefresh(v => v + 1);
    setBotModelRefresh(v => v + 1);
  }, []);

  const reloadRoutines = useCallback(() => {
    setRoutinesRefresh(v => v + 1);
  }, []);

  const loadMoreRoutines = useCallback(async () => {
    if (!isChat || !botId || !routinesNextPage || routinesLoading) return;
    const activeRevision = revisionRef.current;
    const targetBotId = botId;
    const epoch = routineEpoch.current;
    setRoutinesLoading(true);
    try {
      const data = await apiRequest(`/api/bots/${encodeURIComponent(targetBotId)}/routines?page=${encodeURIComponent(routinesNextPage)}`, { revision: activeRevision });
      if (!alive.current || epoch !== routineEpoch.current || revisionRef.current !== activeRevision || botIdRef.current !== targetBotId) return;
      const incoming = Array.isArray(data?.items) ? data.items : [];
      setRoutines(before => [...new Map([...before, ...incoming].map(item => [item.id, item])).values()]);
      setRoutinesNextPage(data?.nextPage ?? null);
      setRoutinesCache(data?.cache ?? null);
    } catch (error) {
      if (!alive.current || epoch !== routineEpoch.current || revisionRef.current !== activeRevision) return;
      setRoutinesError(error);
      onBusinessError?.(error, activeRevision);
    } finally {
      if (alive.current && epoch === routineEpoch.current) setRoutinesLoading(false);
    }
  }, [isChat, botId, routinesNextPage, routinesLoading, onBusinessError]);

  const selectModel = useCallback(async modelId => {
    if (!isChat || !botId || modelSavingRef.current) return false;
    const activeRevision = revisionRef.current;
    const targetBotId = botId;
    const epoch = ++modelEpoch.current;
    modelSavingRef.current = true;
    setModelSaving(true);
    setBotModelError(null);
    setModelNotice(null);
    setModelUnknown(null);
    try {
      const result = await apiRequest(`/api/bots/${encodeURIComponent(targetBotId)}/model`, {
        method: 'POST', body: { modelId }, revision: activeRevision,
      });
      if (!alive.current || epoch !== modelEpoch.current || revisionRef.current !== activeRevision || botIdRef.current !== targetBotId) return false;
      if (result?.model) setBotModel(result.model);
      const syncStatus = result?.sessionSync?.status;
      if (syncStatus === 'updated') {
        setModelNotice({ tone: 'success', text: '模型已切换并同步至当前会话' });
      } else if (syncStatus === 'no_session') {
        setModelNotice({ tone: 'success', text: '模型已切换，开始会话后生效' });
      } else if (syncStatus === 'failed') {
        setModelNotice({ tone: 'warning', text: 'Bot 模型已保存，当前会话同步失败，可重新选择重试或新建会话生效' });
      } else {
        setModelNotice({ tone: 'success', text: '模型已更新' });
      }
      return true;
    } catch (error) {
      if (!alive.current || epoch !== modelEpoch.current || revisionRef.current !== activeRevision || botIdRef.current !== targetBotId) return false;
      if (isUnknown(error)) {
        setModelUnknown({ modelId });
        setBotModelError({ code: 'UPDATE_OUTCOME_UNKNOWN', message: '模型更新结果待确认，请先核对云端状态，勿直接重发' });
      } else if (error.code === 'MODEL_UNAVAILABLE') {
        setBotModelError({ code: error.code, message: '所选模型当前不可用，请刷新模型列表后重试' });
      } else {
        setBotModelError(error);
      }
      onBusinessError?.(error, activeRevision);
      return false;
    } finally {
      modelSavingRef.current = false;
      if (alive.current && epoch === modelEpoch.current) setModelSaving(false);
    }
  }, [isChat, botId, onBusinessError]);

  const checkModel = useCallback(async () => {
    if (!isChat || !botId || !modelUnknown || modelSavingRef.current) return;
    const activeRevision = revisionRef.current;
    const targetBotId = botId;
    const targetModelId = modelUnknown.modelId;
    const epoch = ++modelEpoch.current;
    modelSavingRef.current = true;
    setModelSaving(true);
    setBotModelError(null);
    setModelNotice(null);
    try {
      const result = await apiRequest(`/api/bots/${encodeURIComponent(targetBotId)}/model/check`, {
        method: 'POST', body: { modelId: targetModelId }, revision: activeRevision,
      });
      if (!alive.current || epoch !== modelEpoch.current || revisionRef.current !== activeRevision || botIdRef.current !== targetBotId) return;
      if (result?.model !== undefined) setBotModel(result.model);
      if (result?.archived) {
        setModelUnknown(null);
        setBotModelError({ code: 'BOT_ARCHIVED', message: 'Bot 已归档' });
      } else if (result?.confirmed) {
        setModelUnknown(null);
        setModelNotice({ tone: 'success', text: '已核对云端模型更新成功' });
      } else {
        setBotModelError({ code: 'UPDATE_OUTCOME_UNKNOWN', message: '云端尚未确认此次模型更新，请核对当前显示模型后再决定是否重试' });
        setModelUnknown(null);
      }
    } catch (error) {
      if (!alive.current || epoch !== modelEpoch.current || revisionRef.current !== activeRevision || botIdRef.current !== targetBotId) return;
      setBotModelError(error);
      onBusinessError?.(error, activeRevision);
    } finally {
      modelSavingRef.current = false;
      if (alive.current && epoch === modelEpoch.current) setModelSaving(false);
    }
  }, [isChat, botId, modelUnknown, onBusinessError]);

  const toggleRoutine = useCallback(async routine => {
    if (!isChat || !botId || !routine?.id || togglingRef.current.has(routine.id)) return;
    const activeRevision = revisionRef.current;
    const targetBotId = botId;
    const epoch = routineEpoch.current;
    const operation = routine.enabled ? 'pause' : 'resume';
    togglingRef.current.add(routine.id);
    setTogglingIds([...togglingRef.current]);
    setRoutineNotice(null);
    setRoutineErrors(before => { const next = { ...before }; delete next[routine.id]; return next; });
    try {
      const data = await apiRequest(`/api/bots/${encodeURIComponent(targetBotId)}/routines/${encodeURIComponent(routine.id)}/${operation}`, {
        method: 'POST', body: {}, revision: activeRevision,
      });
      if (!alive.current || epoch !== routineEpoch.current || revisionRef.current !== activeRevision || botIdRef.current !== targetBotId) return;
      if (data?.routine) {
        setRoutines(before => before.map(item => item.id === routine.id ? data.routine : item));
      }
      setUnknownRoutines(before => { const next = { ...before }; delete next[routine.id]; return next; });
      setRoutineNotice(operation === 'resume'
        ? '已开启定时任务，仅恢复后续计划，不补跑停用期间任务'
        : '已暂停定时任务，后续计划不再触发');
    } catch (error) {
      if (!alive.current || epoch !== routineEpoch.current || revisionRef.current !== activeRevision || botIdRef.current !== targetBotId) return;
      if (isUnknown(error)) {
        setUnknownRoutines(before => ({ ...before, [routine.id]: { operation } }));
        setRoutineErrors(before => ({ ...before, [routine.id]: '启停结果待确认，请先核对云端状态' }));
      } else {
        setRoutineErrors(before => ({ ...before, [routine.id]: error.message || '操作失败' }));
      }
      onBusinessError?.(error, activeRevision);
    } finally {
      togglingRef.current.delete(routine.id);
      if (alive.current && epoch === routineEpoch.current) setTogglingIds([...togglingRef.current]);
    }
  }, [isChat, botId, onBusinessError]);

  const checkRoutine = useCallback(async routineId => {
    const pending = unknownRoutines[routineId];
    if (!isChat || !botId || !pending || togglingRef.current.has(routineId)) return;
    const activeRevision = revisionRef.current;
    const targetBotId = botId;
    const epoch = routineEpoch.current;
    togglingRef.current.add(routineId);
    setTogglingIds([...togglingRef.current]);
    try {
      const data = await apiRequest(`/api/bots/${encodeURIComponent(targetBotId)}/routines/${encodeURIComponent(routineId)}/check`, {
        method: 'POST', body: { operation: pending.operation }, revision: activeRevision,
      });
      if (!alive.current || epoch !== routineEpoch.current || revisionRef.current !== activeRevision || botIdRef.current !== targetBotId) return;
      if (data?.routine) {
        setRoutines(before => before.map(item => item.id === routineId ? data.routine : item));
      }
      if (data?.status === 'confirmed') {
        setUnknownRoutines(before => { const next = { ...before }; delete next[routineId]; return next; });
        setRoutineErrors(before => { const next = { ...before }; delete next[routineId]; return next; });
        setRoutineNotice(pending.operation === 'resume' ? '已确认开启（不补跑停用期间任务）' : '已确认暂停');
      } else {
        setRoutineErrors(before => ({ ...before, [routineId]: '云端状态尚未确认目标变更，请稍后再次核对' }));
      }
    } catch (error) {
      if (!alive.current || epoch !== routineEpoch.current || revisionRef.current !== activeRevision || botIdRef.current !== targetBotId) return;
      setRoutineErrors(before => ({ ...before, [routineId]: error.message || '核对失败' }));
      onBusinessError?.(error, activeRevision);
    } finally {
      togglingRef.current.delete(routineId);
      if (alive.current && epoch === routineEpoch.current) setTogglingIds([...togglingRef.current]);
    }
  }, [isChat, botId, unknownRoutines, onBusinessError]);

  return {
    models, modelsLoading, modelsError, reloadModels,
    botModel, botModelLoading, botModelError, modelSaving, modelNotice, modelUnknown, selectModel, checkModel,
    routines, routinesNextPage, routinesCache, routinesLoading, routinesError, reloadRoutines, loadMoreRoutines,
    togglingIds, routineNotice, routineErrors, unknownRoutines, toggleRoutine, checkRoutine,
  };
}
