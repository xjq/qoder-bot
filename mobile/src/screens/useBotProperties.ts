// Issue #127: state for the native Bot properties panel, aligned item by item with
// web/src/useBotProperties.js. Only a single-chat Bot reads the model catalog, its current model
// and its routines; a group never issues those requests. Reads are cancelled locally when the panel
// closes or the Bot/configuration changes; a write that already left the App is never replayed.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { BusinessOwner } from '../business/owner';
import { toUiError, unknownOutcome } from '../business/errors';
import type {
  Bot, BotModel, ErrorPayload, ModelCatalogItem, Routine, RoutineCheck,
} from '../business/types';

export interface ChatConnectionState { tone: 'neutral' | 'success' | 'warning' | 'danger'; text: string; stale: boolean }

export interface BotPropertiesProps {
  owner: BusinessOwner;
  bot: Bot;
  revision: string;
  /** Bumped by the chat stream on every routine.result frame. */
  routineVersion?: number;
  /** A read-only check found the Bot archived; the chat screen leaves the conversation. */
  onArchived?: (botId: string) => void;
}

const UNKNOWN_MODEL_MESSAGE = '模型更新结果待确认，请先核对云端状态，勿直接重发';

export function isUnknownWrite(code: string | undefined): boolean {
  // A timeout or an unavailable cloud after a write says nothing about whether it was applied.
  return unknownOutcome(code) || code === 'CLOUD_TIMEOUT' || code === 'CLOUD_ERROR';
}

export function useBotProperties({ owner, bot, revision, routineVersion = 0, onArchived }: BotPropertiesProps) {
  const isChat = Boolean(bot && bot.kind === 'chat' && revision);
  const botId = bot?.id ?? null;

  const [models, setModels] = useState<ModelCatalogItem[]>([]);
  const [modelsLoadedRevision, setModelsLoadedRevision] = useState<string | null>(null);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState<ErrorPayload | null>(null);
  const [modelsRefresh, setModelsRefresh] = useState(0);

  const [botModel, setBotModel] = useState<BotModel | null>(null);
  const [botModelLoading, setBotModelLoading] = useState(false);
  const [botModelError, setBotModelError] = useState<ErrorPayload | null>(null);
  const [modelSaving, setModelSaving] = useState(false);
  const [modelNotice, setModelNotice] = useState<{ tone: 'success' | 'warning'; text: string } | null>(null);
  const [modelUnknown, setModelUnknown] = useState<{ modelId: string } | null>(null);
  const [botModelRefresh, setBotModelRefresh] = useState(0);

  const [routines, setRoutines] = useState<Routine[]>([]);
  const [routinesNextPage, setRoutinesNextPage] = useState<string | null>(null);
  const [routinesCache, setRoutinesCache] = useState<{ stale: boolean } | null>(null);
  const [routinesLoading, setRoutinesLoading] = useState(false);
  const [routinesError, setRoutinesError] = useState<ErrorPayload | null>(null);
  const [routinesRefresh, setRoutinesRefresh] = useState(0);
  const [togglingIds, setTogglingIds] = useState<string[]>([]);
  const [routineNotice, setRoutineNotice] = useState<string | null>(null);
  const [routineErrors, setRoutineErrors] = useState<Record<string, ErrorPayload>>({});
  const [unknownRoutines, setUnknownRoutines] = useState<Record<string, { operation: 'pause' | 'resume' }>>({});

  const revisionRef = useRef(revision);
  revisionRef.current = revision;
  const botIdRef = useRef(botId);
  botIdRef.current = botId;
  const alive = useRef(true);
  const modelEpoch = useRef(0);
  const routineEpoch = useRef(0);
  const modelSavingRef = useRef(false);
  const togglingRef = useRef(new Set<string>());
  const onArchivedRef = useRef(onArchived);
  onArchivedRef.current = onArchived;

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  // Per-Bot feedback never crosses a Bot or configuration change.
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

  // The catalog is read once per configuration while the panel is open for a single-chat Bot.
  useEffect(() => {
    if (!isChat || modelsLoadedRevision === revision) return undefined;
    const controller = new AbortController();
    const activeRevision = revision;
    setModelsLoading(true);
    setModelsError(null);
    owner.listModels({ signal: controller.signal }).then(result => {
      if (!alive.current || controller.signal.aborted || revisionRef.current !== activeRevision) return;
      setModels(Array.isArray(result.data?.items) ? result.data.items : []);
      setModelsLoadedRevision(activeRevision);
    }).catch((error: unknown) => {
      if (!alive.current || controller.signal.aborted || revisionRef.current !== activeRevision) return;
      setModelsError(toUiError(error));
    }).finally(() => {
      if (alive.current && !controller.signal.aborted && revisionRef.current === activeRevision) setModelsLoading(false);
    });
    return () => controller.abort();
  }, [isChat, revision, owner, modelsLoadedRevision, modelsRefresh]);

  useEffect(() => {
    if (!isChat || !botId) return undefined;
    const controller = new AbortController();
    const epoch = ++modelEpoch.current;
    const activeRevision = revision;
    const targetBotId = botId;
    setBotModelLoading(true);
    setBotModelError(null);
    owner.getBotModel(targetBotId, { signal: controller.signal }).then(result => {
      if (!alive.current || controller.signal.aborted || epoch !== modelEpoch.current || revisionRef.current !== activeRevision || botIdRef.current !== targetBotId) return;
      setBotModel(result.data?.model ?? null);
    }).catch((error: unknown) => {
      if (!alive.current || controller.signal.aborted || epoch !== modelEpoch.current || revisionRef.current !== activeRevision || botIdRef.current !== targetBotId) return;
      setBotModelError(toUiError(error));
    }).finally(() => {
      if (alive.current && !controller.signal.aborted && epoch === modelEpoch.current) setBotModelLoading(false);
    });
    return () => controller.abort();
  }, [isChat, botId, revision, owner, botModelRefresh]);

  useEffect(() => {
    if (!isChat || !botId) return undefined;
    const controller = new AbortController();
    const epoch = ++routineEpoch.current;
    const activeRevision = revision;
    const targetBotId = botId;
    setRoutinesLoading(true);
    setRoutinesError(null);
    owner.listRoutines(targetBotId, undefined, { signal: controller.signal }).then(result => {
      if (!alive.current || controller.signal.aborted || epoch !== routineEpoch.current || revisionRef.current !== activeRevision || botIdRef.current !== targetBotId) return;
      setRoutines(Array.isArray(result.data?.items) ? result.data.items : []);
      setRoutinesNextPage(result.data?.nextPage ?? null);
      setRoutinesCache(result.data?.cache ?? null);
    }).catch((error: unknown) => {
      if (!alive.current || controller.signal.aborted || epoch !== routineEpoch.current || revisionRef.current !== activeRevision || botIdRef.current !== targetBotId) return;
      setRoutinesError(toUiError(error));
    }).finally(() => {
      if (alive.current && !controller.signal.aborted && epoch === routineEpoch.current) setRoutinesLoading(false);
    });
    return () => controller.abort();
  }, [isChat, botId, revision, owner, routinesRefresh, routineVersion]);

  const reloadModels = useCallback(() => {
    setModelsLoadedRevision(null);
    setModelsError(null);
    setModelsRefresh(value => value + 1);
    setBotModelRefresh(value => value + 1);
  }, []);

  const reloadRoutines = useCallback(() => { setRoutinesRefresh(value => value + 1); }, []);

  const loadMoreRoutines = useCallback(async () => {
    if (!isChat || !botId || !routinesNextPage || routinesLoading) return;
    const activeRevision = revisionRef.current;
    const targetBotId = botId;
    const epoch = routineEpoch.current;
    setRoutinesLoading(true);
    try {
      const result = await owner.listRoutines(targetBotId, routinesNextPage);
      if (!alive.current || epoch !== routineEpoch.current || revisionRef.current !== activeRevision || botIdRef.current !== targetBotId) return;
      const incoming = Array.isArray(result.data?.items) ? result.data.items : [];
      setRoutines(before => [...new Map([...before, ...incoming].map(item => [item.id, item])).values()]);
      setRoutinesNextPage(result.data?.nextPage ?? null);
      setRoutinesCache(result.data?.cache ?? null);
    } catch (error) {
      if (!alive.current || epoch !== routineEpoch.current || revisionRef.current !== activeRevision) return;
      setRoutinesError(toUiError(error));
    } finally {
      if (alive.current && epoch === routineEpoch.current) setRoutinesLoading(false);
    }
  }, [isChat, botId, routinesNextPage, routinesLoading, owner]);

  const selectModel = useCallback(async (modelId: string) => {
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
      const result = await owner.updateBotModel(targetBotId, modelId);
      if (!alive.current || epoch !== modelEpoch.current || revisionRef.current !== activeRevision || botIdRef.current !== targetBotId) return false;
      if (result.data?.model) setBotModel(result.data.model);
      const syncStatus = result.data?.sessionSync?.status;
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
      const failure = toUiError(error);
      if (isUnknownWrite(failure.code)) {
        setModelUnknown({ modelId });
        setBotModelError({ code: 'UPDATE_OUTCOME_UNKNOWN', message: UNKNOWN_MODEL_MESSAGE, retryable: false });
      } else if (failure.code === 'MODEL_UNAVAILABLE') {
        setBotModelError({ code: failure.code, message: '所选模型当前不可用，请刷新模型列表后重试', retryable: false });
      } else {
        setBotModelError(failure);
      }
      return false;
    } finally {
      modelSavingRef.current = false;
      if (alive.current && epoch === modelEpoch.current) setModelSaving(false);
    }
  }, [isChat, botId, owner]);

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
      const result = await owner.checkBotModel(targetBotId, targetModelId);
      if (!alive.current || epoch !== modelEpoch.current || revisionRef.current !== activeRevision || botIdRef.current !== targetBotId) return;
      const data = result.data;
      if (data?.model !== undefined) setBotModel(data.model ?? null);
      if (data?.archived) {
        setModelUnknown(null);
        setBotModelError({ code: 'BOT_ARCHIVED', message: 'Bot 已归档', retryable: false });
        onArchivedRef.current?.(targetBotId);
      } else if (data?.confirmed) {
        setModelUnknown(null);
        setModelNotice({ tone: 'success', text: '已核对云端模型更新成功' });
      } else {
        setModelUnknown(null);
        setBotModelError({ code: 'UPDATE_OUTCOME_UNKNOWN', message: '云端尚未确认此次模型更新，请核对当前显示模型后再决定是否重试', retryable: false });
      }
    } catch (error) {
      if (!alive.current || epoch !== modelEpoch.current || revisionRef.current !== activeRevision || botIdRef.current !== targetBotId) return;
      setBotModelError(toUiError(error));
    } finally {
      modelSavingRef.current = false;
      if (alive.current && epoch === modelEpoch.current) setModelSaving(false);
    }
  }, [isChat, botId, modelUnknown, owner]);

  const toggleRoutine = useCallback(async (routine: Routine) => {
    const routineId = routine?.id;
    if (!isChat || !botId || !routineId || togglingRef.current.has(routineId)) return;
    const activeRevision = revisionRef.current;
    const targetBotId = botId;
    const epoch = routineEpoch.current;
    const operation = routine.enabled ? 'pause' : 'resume';
    togglingRef.current.add(routineId);
    setTogglingIds([...togglingRef.current]);
    setRoutineNotice(null);
    setRoutineErrors(before => { const next = { ...before }; delete next[routineId]; return next; });
    try {
      const result = operation === 'pause'
        ? await owner.pauseRoutine(targetBotId, routineId)
        : await owner.resumeRoutine(targetBotId, routineId);
      if (!alive.current || epoch !== routineEpoch.current || revisionRef.current !== activeRevision || botIdRef.current !== targetBotId) return;
      if (result.data?.routine) {
        setRoutines(before => before.map(item => item.id === routineId ? result.data.routine : item));
      }
      setUnknownRoutines(before => { const next = { ...before }; delete next[routineId]; return next; });
      setRoutineNotice(operation === 'resume'
        ? '已开启定时任务，仅恢复后续计划，不补跑停用期间任务'
        : '已暂停定时任务，后续计划不再触发');
    } catch (error) {
      if (!alive.current || epoch !== routineEpoch.current || revisionRef.current !== activeRevision || botIdRef.current !== targetBotId) return;
      const failure = toUiError(error);
      if (isUnknownWrite(failure.code)) {
        setUnknownRoutines(before => ({ ...before, [routineId]: { operation } }));
        setRoutineErrors(before => ({ ...before, [routineId]: { code: 'UPDATE_OUTCOME_UNKNOWN', message: '启停结果待确认，请先核对云端状态', retryable: false } }));
      } else {
        setRoutineErrors(before => ({ ...before, [routineId]: failure }));
      }
    } finally {
      togglingRef.current.delete(routineId);
      if (alive.current && epoch === routineEpoch.current) setTogglingIds([...togglingRef.current]);
    }
  }, [isChat, botId, owner]);

  const checkRoutine = useCallback(async (routineId: string): Promise<RoutineCheck | null> => {
    const pending = unknownRoutines[routineId];
    if (!isChat || !botId || !pending || togglingRef.current.has(routineId)) return null;
    const activeRevision = revisionRef.current;
    const targetBotId = botId;
    const epoch = routineEpoch.current;
    togglingRef.current.add(routineId);
    setTogglingIds([...togglingRef.current]);
    let outcome: RoutineCheck | null = null;
    try {
      const result = await owner.checkRoutine(targetBotId, routineId, { operation: pending.operation });
      if (!alive.current || epoch !== routineEpoch.current || revisionRef.current !== activeRevision || botIdRef.current !== targetBotId) return null;
      const data = result.data;
      outcome = data;
      if (data?.routine) {
        setRoutines(before => before.map(item => item.id === routineId ? data.routine as Routine : item));
      }
      if (data?.status === 'confirmed') {
        setUnknownRoutines(before => { const next = { ...before }; delete next[routineId]; return next; });
        setRoutineErrors(before => { const next = { ...before }; delete next[routineId]; return next; });
        setRoutineNotice(pending.operation === 'resume' ? '已确认开启（不补跑停用期间任务）' : '已确认暂停');
      } else {
        setRoutineErrors(before => ({ ...before, [routineId]: { code: 'UPDATE_OUTCOME_UNKNOWN', message: '云端状态尚未确认目标变更，请稍后再次核对', retryable: false } }));
      }
    } catch (error) {
      if (!alive.current || epoch !== routineEpoch.current || revisionRef.current !== activeRevision || botIdRef.current !== targetBotId) return null;
      setRoutineErrors(before => ({ ...before, [routineId]: toUiError(error) }));
    } finally {
      togglingRef.current.delete(routineId);
      if (alive.current && epoch === routineEpoch.current) setTogglingIds([...togglingRef.current]);
    }
    return outcome;
  }, [isChat, botId, unknownRoutines, owner]);

  return {
    models, modelsLoading, modelsError, reloadModels,
    botModel, botModelLoading, botModelError, modelSaving, modelNotice, modelUnknown, selectModel, checkModel,
    routines, routinesNextPage, routinesCache, routinesLoading, routinesError, reloadRoutines, loadMoreRoutines,
    togglingIds, routineNotice, routineErrors, unknownRoutines, toggleRoutine, checkRoutine,
  };
}

export type BotPropertiesState = ReturnType<typeof useBotProperties>;
