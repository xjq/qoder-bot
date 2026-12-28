import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AvatarPicker } from '../components/AvatarPicker';
import { toUiError, unknownOutcome } from '../business/errors';
import type { ModelCatalog, ModelCatalogItem } from '../business/types';
import type { Avatar } from '../types';
import { CheckIcon, ChevronDownIcon, CloseIcon } from '../ui/icons';
import { DEFAULT_AVATAR, Mark } from '../ui/marks';
import { layout, radius, type, useTheme } from '../ui/tokens';

export interface CreateBotInput {
  name: string;
  avatar: Avatar;
  /** Present only when the screen has a model catalog to choose from (Issue #122). */
  modelId?: string;
  operationId?: string;
}
export interface CreateBotScreenProps {
  onCreate: (input: CreateBotInput) => void | Promise<void>;
  onClose: () => void;
  canCreate: boolean;
  busy: boolean;
  error: string | null;
  /** Code of `error`, when the owner reported one; drives the model-retry and outcome-unknown states. */
  errorCode?: string | null;
  /** A configuration change reloads the catalog and closes the model dropdown. */
  revision?: string;
  /** Without it the screen sends no catalog request and submits only name and avatar. */
  loadModels?: (signal: AbortSignal) => Promise<ModelCatalog>;
  newOperationId?: () => string;
  onClearError?: () => void;
  /** Read-only Bot list refresh offered while a creation result is unknown. */
  onCheckBots?: () => void | Promise<void>;
  /**
   * Issue #129: the owner (HomeScreen) calls it on Android back. The model dropdown is an inline
   * layer, not a native Modal, so it cannot take the back press itself. Returns false when the
   * dropdown is closed. CreateBotScreen registers no BackHandler of its own.
   */
  dismissPickerRef?: MutableRefObject<(() => boolean) | null>;
}

// What the dropdown shows for one model. The context tier stays out of the screen by design.
interface PickableModel { id: string; displayName: string }

// Only well-formed entries reach the dropdown; a blank display name falls back to the id.
const selectable = (items: ModelCatalogItem[]): PickableModel[] => items
  .filter(model => model && typeof model.id === 'string' && model.id)
  .map(model => ({ id: model.id, displayName: typeof model.displayName === 'string' && model.displayName.trim() ? model.displayName : model.id }));

export function CreateBotScreen({
  onCreate, onClose, canCreate, busy, error, errorCode, revision, loadModels, newOperationId, onClearError, onCheckBots, dismissPickerRef,
}: CreateBotScreenProps) {
  const { dark, p } = useTheme();
  const insets = useSafeAreaInsets();
  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState<Avatar>({ ...DEFAULT_AVATAR });
  const [locked, setLocked] = useState(false);
  const [unknown, setUnknown] = useState(false);
  const [modelId, setModelId] = useState('');
  // Catalog state: modelsLoading → models (non-empty list) | modelsError | neither (empty catalog).
  const [modelsLoading, setModelsLoading] = useState(Boolean(loadModels));
  const [models, setModels] = useState<PickableModel[]>([]);
  const [modelsError, setModelsError] = useState<string | null>(null);
  // True once a load has shown the catalog unusable (failed or empty). It stays true through a reload
  // so the retry control does not blink away, and clears only on a non-empty catalog.
  const [catalogBlocked, setCatalogBlocked] = useState(false);
  // A reload the user asked for keeps its control on screen (disabled) until it has answered.
  const [reloadPending, setReloadPending] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const submitted = useRef<{ name: string; avatar: Avatar; modelId: string; error: string | null; inFlight: boolean; acknowledged: boolean; sawBusy: boolean } | null>(null);
  const mounted = useRef(true);
  const modelsRequest = useRef<AbortController | null>(null);
  const modelIdRef = useRef('');
  // The operation id belongs to one draft: any edit of name, avatar or model starts a new id, and the
  // same draft resubmitted after a definite rejection reuses it. Minted once, not on every render.
  const operation = useRef<string | undefined>(undefined);
  if (operation.current === undefined) operation.current = newOperationId?.();
  // Callbacks are read through refs so an inline function from a parent never re-runs a catalog load.
  const loadModelsRef = useRef(loadModels);
  const newOperationIdRef = useRef(newOperationId);
  const onClearErrorRef = useRef(onClearError);
  loadModelsRef.current = loadModels;
  newOperationIdRef.current = newOperationId;
  onClearErrorRef.current = onClearError;
  const selectModel = typeof loadModels === 'function';
  const selectModelRef = useRef(selectModel);
  selectModelRef.current = selectModel;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; submitted.current = null; };
  }, []);

  // Each load owns its AbortController: an unmount, a newer load or a revision change aborts the one
  // in flight, and its late result or failure never reaches state.
  const loadCatalog = async () => {
    const fetchCatalog = loadModelsRef.current;
    if (!fetchCatalog) return;
    modelsRequest.current?.abort();
    const current = new AbortController();
    modelsRequest.current = current;
    setModelsLoading(true);
    try {
      const result = await fetchCatalog(current.signal);
      if (modelsRequest.current !== current || !mounted.current) return;
      if (!result || typeof result !== 'object' || !Array.isArray(result.items)) throw new Error('catalog shape');
      const items = selectable(result.items);
      setModels(items); setModelsError(null); setCatalogBlocked(items.length === 0); setReloadPending(false);
      const nextId = items.find(model => model.id === result.defaultModelId)?.id ?? items[0]?.id ?? '';
      // A different selection is a changed draft: new operation id. The first load has no earlier
      // submit result to clear; a selection replaced by a reload does.
      if (nextId !== modelIdRef.current) {
        const replaced = modelIdRef.current !== '';
        modelIdRef.current = nextId; setModelId(nextId);
        operation.current = newOperationIdRef.current?.();
        if (replaced) onClearErrorRef.current?.();
      }
    } catch (failure) {
      if (modelsRequest.current !== current || !mounted.current) return;
      // Only the sanitized message is shown; the original error never reaches the screen.
      setModelsError(toUiError(failure).message); setCatalogBlocked(true); setReloadPending(false);
    } finally { if (modelsRequest.current === current) setModelsLoading(false); }
  };
  useEffect(() => {
    if (!selectModelRef.current) return;
    void loadCatalog();
    return () => { modelsRequest.current?.abort(); modelsRequest.current = null; };
  }, [revision]);

  const resultUnknown = unknown || unknownOutcome(errorCode ?? undefined);
  // While a creation is in flight, or its outcome is unknown, the model belongs to a frozen draft.
  const modelFrozen = busy || locked || resultUnknown;
  const avatarFrozen = busy || resultUnknown;
  // A frozen draft or a configuration change leaves nothing to pick from.
  useEffect(() => { if (modelFrozen) setPickerOpen(false); }, [modelFrozen, revision]);

  useEffect(() => {
    const current = submitted.current;
    if (!current) return;
    if (busy) current.sawBusy = true;
    if (name !== current.name || avatar !== current.avatar || modelId !== current.modelId || error !== current.error || (current.sawBusy && !busy)) {
      current.acknowledged = true; setUnknown(false);
    }
    if (current.acknowledged && !current.inFlight) { submitted.current = null; setLocked(false); }
  }, [busy, error, name, avatar, modelId]);

  const editDraft = () => {
    operation.current = newOperationIdRef.current?.();
    onClearErrorRef.current?.();
  };
  // An unknown outcome leaves the draft as submitted: the idempotency key must keep matching it.
  const editName = (value: string) => { if (resultUnknown) return; setName(value); editDraft(); };
  const editAvatar = (value: Avatar) => { setAvatar(value); editDraft(); };
  const editModel = (nextId: string) => {
    // Choosing the model that is already selected changes nothing: same draft, same operation id.
    if (nextId === modelIdRef.current) return;
    modelIdRef.current = nextId; setModelId(nextId); editDraft();
  };
  // A reload the user asked for starts over: the previous submit result no longer applies.
  const reloadModels = () => {
    if (busy || locked || resultUnknown) return;
    onClearErrorRef.current?.(); setReloadPending(true); void loadCatalog();
  };
  const togglePicker = () => {
    if (modelFrozen || modelsLoading || models.length === 0) return;
    if (!pickerOpen) Keyboard.dismiss();
    setPickerOpen(open => !open);
  };
  const closePicker = () => setPickerOpen(false);
  useEffect(() => {
    if (!dismissPickerRef) return undefined;
    dismissPickerRef.current = () => {
      if (!pickerOpen) return false;
      setPickerOpen(false);
      return true;
    };
    return () => { dismissPickerRef.current = null; };
  }, [dismissPickerRef, pickerOpen]);
  const checkBots = () => { if (!busy) void onCheckBots?.(); };

  const trimmedName = name.trim();
  const oversized = trimmedName.length > 100;
  const modelReady = !selectModel || (!modelsLoading && !catalogBlocked && models.length > 0 && modelId !== '');
  const enabled = canCreate && !busy && !locked && trimmedName.length >= 1 && !oversized && modelReady && !resultUnknown;
  const create = () => {
    if (!enabled || submitted.current) return;
    const current = { name, avatar, modelId, error, inFlight: true, acknowledged: false, sawBusy: false };
    submitted.current = current; setLocked(true); setUnknown(false);
    const settle = (failed = false) => {
      if (!mounted.current || submitted.current !== current) return;
      current.inFlight = false;
      if (failed && !current.acknowledged) setUnknown(true);
      if (current.acknowledged) { submitted.current = null; setLocked(false); }
    };
    const input: CreateBotInput = { name: trimmedName, avatar };
    if (selectModel) { input.modelId = modelId; input.operationId = operation.current; }
    try {
      const outcome = onCreate(input);
      if (outcome) void Promise.resolve(outcome).then(() => settle(), () => settle(true));
      else settle();
    } catch { settle(true); }
  };

  const modelRejected = errorCode === 'MODEL_UNAVAILABLE' || errorCode === 'CONTEXT_WINDOW_UNSUPPORTED';
  const triggerDisabled = modelFrozen || modelsLoading || models.length === 0;
  let modelStatus: string;
  let modelHint: string | null = null;
  if (modelsLoading) modelStatus = '正在加载可用模型…';
  else if (catalogBlocked) {
    modelStatus = modelsError ? '加载模型失败' : '暂无可用模型';
    modelHint = modelsError ? `无法加载可用模型：${modelsError}` : '当前账号暂无可用模型';
  } else modelStatus = models.find(model => model.id === modelId)?.displayName ?? '';
  const showReload = Boolean(selectModel && !resultUnknown && (catalogBlocked || modelRejected || reloadPending));

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: p.sidebar }}>
      <View style={[styles.header, { paddingTop: insets.top, minHeight: layout.headerMinHeight + insets.top }]}>
        <Text style={[type.headerTitle, { color: p.ink }]}>创建 Bot</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="关闭" onPress={onClose} style={styles.close}>
          <CloseIcon size={18} color={p.ink2} />
        </Pressable>
      </View>

      <ScrollView keyboardShouldPersistTaps="handled" nestedScrollEnabled style={{ flex: 1 }} contentContainerStyle={styles.screen}>
        {/* Preview + Name Card */}
        <View style={[styles.card, styles.identityCard, { backgroundColor: p.card, borderColor: p.line }]}>
          <Mark look={avatar} dark={dark} size={46} />
          <TextInput accessibilityLabel="Bot 名字" value={name} onChangeText={editName} editable={!busy && !resultUnknown}
            placeholder="Bot 名字" placeholderTextColor={p.ink3}
            style={[styles.input, { color: p.ink, backgroundColor: p.sidebar, borderColor: p.line2 }]} />
        </View>

        {/* Inline Model Dropdown Card (no stacked modal) */}
        {selectModel ? (
          <View style={styles.modelField}>
            <Text accessible={false} style={[type.group, styles.sectionLabel, { color: p.ink2 }]}>模型</Text>
            <View style={[styles.card, { backgroundColor: p.card, borderColor: p.line }]}>
              <Pressable accessibilityRole="button" accessibilityLabel="模型" disabled={triggerDisabled}
                accessibilityState={{ disabled: triggerDisabled, busy: modelsLoading, expanded: pickerOpen }}
                onPress={togglePicker}
                style={[styles.trigger, { backgroundColor: p.card, opacity: triggerDisabled ? 0.45 : 1 }]}>
                <Text style={[type.rowName, { color: p.ink }]}>默认模型</Text>
                <View style={styles.triggerValue}>
                  <Text numberOfLines={1} style={[type.rowName, { color: p.ink, flexShrink: 1 }]}>{modelStatus}</Text>
                  <View style={{ transform: [{ rotate: pickerOpen ? '180deg' : '0deg' }] }}>
                    <ChevronDownIcon size={16} color={p.ink3} />
                  </View>
                </View>
              </Pressable>
              {pickerOpen ? (
                <View testID="model-picker" style={[styles.dropdown, { backgroundColor: p.card, borderColor: p.line }]}>
                  <ScrollView style={styles.list} nestedScrollEnabled keyboardShouldPersistTaps="handled">
                    {models.map(model => {
                      const selected = model.id === modelId;
                      return (
                        <Pressable key={model.id} accessibilityRole="button" accessibilityLabel={`选择模型 ${model.displayName}`}
                          accessibilityState={{ selected }} onPress={() => { editModel(model.id); closePicker(); }}
                          style={[styles.option, { backgroundColor: selected ? p.accentSoft : p.card }]}>
                          <Text numberOfLines={1} style={[type.rowName, { color: selected ? p.accent : p.ink, flex: 1 }]}>{model.displayName}</Text>
                          {selected ? <CheckIcon /> : null}
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                </View>
              ) : null}
            </View>
            {modelHint ? <Text accessibilityRole="alert" style={[type.small, { color: p.danger, paddingHorizontal: 2 }]}>{modelHint}</Text> : null}
            {showReload ? (
              <Pressable accessibilityRole="button" accessibilityLabel="重新加载模型" disabled={busy || locked || modelsLoading}
                accessibilityState={{ disabled: busy || locked || modelsLoading, busy: modelsLoading }} onPress={reloadModels}
                style={[styles.reload, { backgroundColor: p.card, borderColor: p.line2, opacity: busy || locked || modelsLoading ? 0.45 : 1 }]}>
                <Text style={[type.button, { color: p.ink }]}>重新加载模型</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {/* An unknown outcome freezes the avatar with the rest of the submitted draft. */}
        <View pointerEvents={avatarFrozen ? 'none' : 'auto'} accessibilityElementsHidden={avatarFrozen} importantForAccessibility={avatarFrozen ? 'no-hide-descendants' : 'auto'}>
          <AvatarPicker value={avatar} onChange={value => { if (!avatarFrozen) editAvatar(value); }} />
        </View>
      </ScrollView>

      {/* Sticky Footer Action Bar */}
      <View testID="create-safe-area" style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 12) }, { borderColor: p.line, backgroundColor: p.sidebar }]}>
        {oversized ? <Text accessibilityRole="alert" style={[type.small, { color: p.danger }]}>Bot 名字须为 1–100 个字符</Text> : null}
        {!canCreate ? <Text accessibilityRole="alert" style={[type.small, { color: p.ink2 }]}>固定提示词尚未配置</Text> : null}
        {error || unknown ? <Text accessibilityRole="alert" style={[type.small, { color: p.danger }]}>{error || '创建结果未知，请核对记录后重试'}</Text> : null}
        {resultUnknown && onCheckBots ? (
          <Pressable accessibilityRole="button" accessibilityLabel="核对 Bot 列表" disabled={busy} accessibilityState={{ disabled: busy, busy }}
            onPress={checkBots} style={[styles.secondary, { backgroundColor: p.card, borderColor: p.line2, opacity: busy ? 0.45 : 1 }]}>
            <Text style={[type.button, { color: p.ink }]}>{busy ? '正在核对 Bot 列表' : '核对 Bot 列表'}</Text>
          </Pressable>
        ) : null}
        <Pressable accessibilityRole="button" accessibilityLabel="创建" disabled={!enabled} accessibilityState={{ disabled: !enabled }} onPress={create}
          style={[styles.create, { backgroundColor: enabled ? p.primaryBg : p.primaryDisabledBg }]}>
          <Text style={[type.button, { color: enabled ? p.primaryInk : p.primaryDisabledInk }]}>{busy ? '创建中…' : '创建'}</Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 18, paddingRight: 8, paddingBottom: 4 },
  close: { minHeight: layout.touchTarget, minWidth: layout.touchTarget, alignItems: 'center', justifyContent: 'center' },
  screen: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 20, gap: 16 },
  sectionLabel: { paddingHorizontal: 4 },
  card: { borderWidth: 1, borderRadius: radius.card, overflow: 'hidden' },
  identityCard: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  input: { ...type.rowName, flex: 1, minHeight: 48, borderWidth: 1, borderRadius: radius.input, paddingHorizontal: 12, paddingVertical: 10 },
  modelField: { gap: 8 },
  trigger: { minHeight: layout.touchTarget, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 14 },
  triggerValue: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 6 },
  dropdown: { borderTopWidth: 1, padding: 6 },
  list: { maxHeight: 240 },
  option: { minHeight: layout.touchTarget, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, borderRadius: radius.control },
  reload: { minHeight: layout.touchTarget, borderWidth: 1, borderRadius: radius.control, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-start' },
  footer: { borderTopWidth: 1, paddingHorizontal: 16, paddingTop: 12, gap: 10 },
  secondary: { minHeight: layout.touchTarget, borderWidth: 1, borderRadius: radius.card, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' },
  create: { minHeight: 48, borderRadius: radius.card, alignItems: 'center', justifyContent: 'center' },
});
