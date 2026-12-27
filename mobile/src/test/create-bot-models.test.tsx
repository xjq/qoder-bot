// Issue #122: native model selection when creating a Bot (Android + iOS share this screen).
import React from 'react';
import { Keyboard, KeyboardAvoidingView, Platform, ScrollView, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import type { ModelCatalog } from '../business/types';
import { CreateBotScreen } from '../screens/CreateBotScreen';
import type { ViewStyle } from 'react-native';
import { palette, ThemeContext, themeOf } from '../ui/tokens';

const avatar = { shape: 'star', color: 'blue' };
const insets = { top: 24, right: 0, bottom: 34, left: 0 };
// `dark` selects the appearance the screen renders in; everything else about the fixture is identical.
const boundary = (node: React.ReactNode, dark = false) => (
  <SafeAreaInsetsContext.Provider value={insets}>
    <ThemeContext.Provider value={themeOf(dark)}>{node}</ThemeContext.Provider>
  </SafeAreaInsetsContext.Provider>
);
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const catalog = (entries: [string, string?][], defaultModelId: string | null = null): ModelCatalog => ({
  items: entries.map(([id, displayName]) => ({ id, displayName: displayName ?? id, contextWindow: 1000000 })), defaultModelId,
});
const nameOf = (input: unknown) => (input as { operationId?: string }).operationId;

function mount(props: Partial<React.ComponentProps<typeof CreateBotScreen>> = {}, dark = false) {
  const ids: string[] = [];
  const onCreate = jest.fn(() => Promise.resolve());
  const onClose = jest.fn();
  const onClearError = jest.fn();
  const onCheckBots = jest.fn(() => Promise.resolve());
  const base = {
    onCreate, onClose, onClearError, onCheckBots, canCreate: true, busy: false, error: null,
    newOperationId: () => { ids.push(`op-${ids.length + 1}`); return ids[ids.length - 1]; },
    ...props,
  };
  const view = render(boundary(<CreateBotScreen {...base} />, dark));
  const rerender = (next: Partial<React.ComponentProps<typeof CreateBotScreen>>) =>
    view.rerender(boundary(<CreateBotScreen {...base} {...next} />, dark));
  // Report the callbacks the screen actually received, so an override is the one being asserted on.
  return { view, rerender, ids, onCreate: base.onCreate as jest.Mock, onClose: base.onClose as jest.Mock, onClearError: base.onClearError as jest.Mock, onCheckBots: base.onCheckBots as jest.Mock };
}

describe('创建页模型目录生命周期', () => {
  test('挂载时用 AbortSignal 加载目录，加载期间禁用创建，默认选中 defaultModelId 并随创建提交', async () => {
    const pending = deferred<ModelCatalog>();
    const loadModels = jest.fn((_signal: AbortSignal) => pending.promise);
    const { onCreate, ids } = mount({ loadModels });
    expect(loadModels).toHaveBeenCalledTimes(1);
    expect(loadModels.mock.calls[0][0]).toBeInstanceOf(AbortSignal);
    expect(screen.getByRole('button', { name: '模型' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '创建' })).toBeDisabled();
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), '助手');
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    expect(onCreate).not.toHaveBeenCalled();
    expect(screen.getByText('正在加载可用模型…')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: '模型' }));
    expect(screen.queryByText('选择模型')).toBeNull();
    pending.resolve(catalog([['qwen4max', 'Qwen4-Max'], ['mode-b', 'Mode B']], 'mode-b'));
    await screen.findByText('Mode B');
    expect(screen.getByRole('button', { name: '创建' })).not.toBeDisabled();
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(onCreate.mock.calls[0][0]).toEqual({ name: '助手', avatar, modelId: 'mode-b', operationId: 'op-3' });
    // op-1: the draft at mount. op-2: the catalog's default selection. op-3: the typed name.
    expect(ids).toEqual(['op-1', 'op-2', 'op-3']);
  });

  test('defaultModelId 不在目录时选首项；空 displayName 回退 id，无 id 的条目被过滤', async () => {
    const loadModels = jest.fn(async () => catalog([['mode-a', ''], ['', '无 id'], ['mode-b', 'Mode B']], 'gone'));
    const { onCreate } = mount({ loadModels });
    await screen.findByText('mode-a');
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), '助手');
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    expect(onCreate.mock.calls[0][0]).toMatchObject({ modelId: 'mode-a' });
    expect(screen.queryByText('无 id')).toBeNull();
  });

  test('目录为空时禁用创建、提示暂无可用模型，并提供可用的重新加载入口', async () => {
    const reload = deferred<ModelCatalog>();
    const loadModels = jest.fn().mockResolvedValueOnce(catalog([])).mockReturnValueOnce(reload.promise);
    const { onCreate, onClearError } = mount({ loadModels });
    const button = await screen.findByLabelText('重新加载模型');
    expect(screen.getByRole('alert')).toHaveTextContent('当前账号暂无可用模型');
    expect(screen.getByText('暂无可用模型')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: '模型' })).toBeDisabled();
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), '助手');
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    expect(onCreate).not.toHaveBeenCalled();
    expect(button).not.toBeDisabled();
    onClearError.mockClear();
    fireEvent.press(button);
    await waitFor(() => expect(loadModels).toHaveBeenCalledTimes(2));
    // The control stays in place (disabled) while the reload answers, instead of blinking away.
    const held = screen.getByLabelText('重新加载模型');
    expect(held).toBeDisabled();
    expect(held).toHaveTextContent('重新加载模型');
    expect(screen.getAllByText('正在加载可用模型…')).toHaveLength(1);
    reload.resolve(catalog([['mode-a', 'Mode A']]));
    await screen.findByText('Mode A');
    expect(screen.queryByLabelText('重新加载模型')).toBeNull();
    expect(screen.queryByText('暂无可用模型')).toBeNull();
    expect(onClearError).toHaveBeenCalledTimes(1);
    // The name typed earlier is still there: with a usable catalog the same draft can be created.
    expect(screen.getByLabelText('Bot 名字')).toHaveProp('value', '助手');
    expect(screen.getByRole('button', { name: '创建' })).not.toBeDisabled();
  });

  test('加载失败只显示脱敏文案，重新加载成功后恢复', async () => {
    const raw = 'GET https://cloud.example/models 503 pat=secret-token';
    const loadModels = jest.fn().mockRejectedValueOnce(new Error(raw)).mockResolvedValueOnce(catalog([['mode-a', 'Mode A']]));
    const { onCreate } = mount({ loadModels });
    const reload = await screen.findByLabelText('重新加载模型');
    expect(screen.getByText('加载模型失败')).toBeOnTheScreen();
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('无法加载可用模型：服务暂时不可用');
    expect(screen.queryByText(raw, { exact: false })).toBeNull();
    expect(screen.queryByText(/secret-token/)).toBeNull();
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), '助手');
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    expect(onCreate).not.toHaveBeenCalled();
    fireEvent.press(reload);
    await screen.findByText('Mode A');
    expect(screen.queryByLabelText('重新加载模型')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('目录形状异常按失败处理，不把原始结构渲染到界面', async () => {
    const loadModels = jest.fn(async () => ({ items: 'not-a-list' }) as unknown as ModelCatalog);
    mount({ loadModels });
    await screen.findByLabelText('重新加载模型');
    expect(screen.getByRole('alert')).toHaveTextContent('无法加载可用模型：服务暂时不可用');
    expect(screen.queryByText('not-a-list')).toBeNull();
  });

  test('创建被 MODEL_UNAVAILABLE 拒绝后提供重新加载模型，点击时清空上次错误并重取目录', async () => {
    const loadModels = jest.fn().mockResolvedValue(catalog([['mode-a', 'Mode A']]));
    const { onCreate, rerender, onClearError } = mount({ loadModels });
    await screen.findByText('Mode A');
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), '助手');
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    rerender({ error: '所选模型不可用', errorCode: 'MODEL_UNAVAILABLE' });
    await screen.findByLabelText('重新加载模型');
    expect(screen.getByText('所选模型不可用')).toBeOnTheScreen();
    onClearError.mockClear();
    fireEvent.press(screen.getByLabelText('重新加载模型'));
    await waitFor(() => expect(loadModels).toHaveBeenCalledTimes(2));
    expect(onClearError).toHaveBeenCalledTimes(1);
    // The owner clears the rejection with the reload; the same catalog leaves nothing to retry.
    rerender({ error: null, errorCode: null });
    await waitFor(() => expect(screen.queryByLabelText('重新加载模型')).toBeNull());
    // A definite rejection is retried with the same draft and the same operation id.
    expect(screen.getByRole('button', { name: '创建' })).not.toBeDisabled();
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    expect(onCreate).toHaveBeenCalledTimes(2);
    expect(onCreate.mock.calls[1][0]).toEqual(onCreate.mock.calls[0][0]);
    expect(nameOf(onCreate.mock.calls[0][0])).not.toBe('op-1');
  });

  test('CONTEXT_WINDOW_UNSUPPORTED 同样提供重新加载模型', async () => {
    const { rerender } = mount({ loadModels: async () => catalog([['mode-a', 'Mode A']]) });
    await screen.findByText('Mode A');
    rerender({ error: '所选模型不支持所需的上下文窗口', errorCode: 'CONTEXT_WINDOW_UNSUPPORTED' });
    await screen.findByLabelText('重新加载模型');
    expect(screen.getByText('所选模型不支持所需的上下文窗口')).toBeOnTheScreen();
  });

  test('其他明确错误不显示重新加载模型', async () => {
    const { rerender } = mount({ loadModels: async () => catalog([['mode-a', 'Mode A']]) });
    await screen.findByText('Mode A');
    rerender({ error: '服务暂时不可用', errorCode: 'CLOUD_ERROR' });
    expect(screen.queryByLabelText('重新加载模型')).toBeNull();
  });

  test('卸载时中止在途目录请求，迟到的结果不再回写', () => {
    const pending = deferred<ModelCatalog>();
    const loadModels = jest.fn((_signal: AbortSignal) => pending.promise);
    const { view } = mount({ loadModels });
    const signal = loadModels.mock.calls[0][0];
    expect(signal.aborted).toBe(false);
    view.unmount();
    expect(signal.aborted).toBe(true);
  });

  test('revision 变化时中止旧请求并重新加载；父组件每次渲染传入新函数不会重复加载', async () => {
    const first = deferred<ModelCatalog>();
    // The first load hangs; the one after the revision change answers at once.
    const signals: AbortSignal[] = [];
    const answers = [first.promise, Promise.resolve(catalog([['mode-b', 'Mode B']]))];
    const loadModels = jest.fn((signal: AbortSignal): Promise<ModelCatalog> => {
      signals.push(signal);
      return answers[signals.length - 1];
    });
    const { rerender } = mount({ loadModels, revision: 'r1' });
    const stale = signals[0];
    rerender({ loadModels: () => first.promise, revision: 'r1' });
    rerender({ revision: 'r1' });
    expect(loadModels).toHaveBeenCalledTimes(1);
    rerender({ revision: 'r2' });
    await screen.findByText('Mode B');
    expect(loadModels).toHaveBeenCalledTimes(2);
    expect(stale.aborted).toBe(true);
  });

  test('未传入 loadModels 时不请求目录、不显示模型区，提交体只有名字与头像', () => {
    const { onCreate } = mount();
    expect(screen.queryByRole('button', { name: '模型' })).toBeNull();
    expect(screen.queryByText('模型')).toBeNull();
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), '助手');
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    expect(onCreate).toHaveBeenCalledWith({ name: '助手', avatar });
  });
});

describe('创建页模型选择弹层', () => {
  const open = async () => {
    fireEvent.press(screen.getByRole('button', { name: '模型' }));
    await screen.findByText('选择模型');
  };

  test('打开前收起软键盘；选择另一模型会关闭弹层、轮换 operationId 并清空上次错误', async () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => undefined);
    try {
      const { onCreate, onClearError, rerender } = mount({ loadModels: async () => catalog([['mode-a', 'Mode A'], ['mode-b', 'Mode B']], 'mode-a') });
      await screen.findByText('Mode A');
      rerender({ error: '服务暂时不可用', errorCode: 'CLOUD_ERROR' });
      onClearError.mockClear();
      fireEvent.press(screen.getByRole('button', { name: '模型' }));
      expect(dismiss).toHaveBeenCalledTimes(1);
      await screen.findByText('选择模型');
      fireEvent.changeText(screen.getByLabelText('Bot 名字'), '助手');
      onClearError.mockClear();
      fireEvent.press(screen.getByLabelText('选择模型 Mode B'));
      await waitFor(() => expect(screen.queryByText('选择模型')).toBeNull());
      expect(screen.getByText('Mode B')).toBeOnTheScreen();
      expect(onClearError).toHaveBeenCalledTimes(1);
      fireEvent.press(screen.getByRole('button', { name: '创建' }));
      expect(onCreate.mock.calls[0][0]).toMatchObject({ name: '助手', avatar, modelId: 'mode-b' });
      expect(nameOf(onCreate.mock.calls[0][0])).not.toBe('op-1');
    } finally { dismiss.mockRestore(); }
  });

  test('重复点选当前模型只关闭弹层，不轮换 operationId', async () => {
    const { onCreate, onClearError, ids } = mount({ loadModels: async () => catalog([['mode-a', 'Mode A']], 'mode-a') });
    await screen.findByText('Mode A');
    await open();
    const current = screen.getByLabelText('选择模型 Mode A');
    expect(current.props.accessibilityState).toEqual({ selected: true });
    fireEvent.press(current);
    await waitFor(() => expect(screen.queryByText('选择模型')).toBeNull());
    expect(onClearError).not.toHaveBeenCalled();
    // op-1: the draft at mount. op-2: the catalog's default selection. Re-picking it added none.
    expect(ids).toHaveLength(2);
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), '助手');
    expect(ids).toHaveLength(3);
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    expect(nameOf(onCreate.mock.calls[0][0])).toBe('op-3');
  });

  test('真实账号规模（24 个模型）全部可滚动选择，选中项高亮；遮罩与取消均可关闭', async () => {
    const entries: [string, string][] = Array.from({ length: 24 }, (_, index) => [`mode-${index}`, `Model ${index}`] as [string, string]);
    const { onCreate } = mount({ loadModels: async () => catalog(entries, 'mode-17') });
    await screen.findByText('Model 17');
    await open();
    expect(screen.getAllByLabelText(/^选择模型 /)).toHaveLength(24);
    fireEvent.press(screen.getByLabelText('选择模型 Model 23'));
    await waitFor(() => expect(screen.queryByText('选择模型')).toBeNull());
    await open();
    fireEvent.press(screen.getByLabelText('关闭弹窗'));
    await waitFor(() => expect(screen.queryByText('选择模型')).toBeNull());
    await open();
    fireEvent.press(screen.getByLabelText('取消'));
    await waitFor(() => expect(screen.queryByText('选择模型')).toBeNull());
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), '助手');
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    expect(onCreate.mock.calls[0][0]).toMatchObject({ modelId: 'mode-23' });
  });

  test('目录加载中或为空时触发器禁用，不打开弹层', async () => {
    const pending = deferred<ModelCatalog>();
    const { rerender } = mount({ loadModels: () => pending.promise });
    const trigger = screen.getByRole('button', { name: '模型' });
    expect(trigger).toBeDisabled();
    expect(trigger.props.accessibilityState).toEqual({ disabled: true, busy: true });
    fireEvent.press(trigger);
    expect(screen.queryByText('选择模型')).toBeNull();
    pending.resolve(catalog([]));
    await screen.findByText('暂无可用模型');
    expect(trigger).toBeDisabled();
    fireEvent.press(trigger);
    expect(screen.queryByText('选择模型')).toBeNull();
    rerender({});
  });
});

describe('创建页幂等键与结果未知冻结', () => {
  const ready = (props: Partial<React.ComponentProps<typeof CreateBotScreen>> = {}) =>
    mount({ loadModels: async () => catalog([['mode-a', 'Mode A'], ['mode-b', 'Mode B']], 'mode-a'), ...props });

  test('修改名字或头像都会轮换 operationId', async () => {
    const { onCreate, ids } = ready();
    await screen.findByText('Mode A');
    expect(ids).toHaveLength(2);
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), '第一位');
    expect(ids).toHaveLength(3);
    fireEvent.press(screen.getByRole('button', { name: '头像 bunny' }));
    expect(ids).toHaveLength(4);
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    expect(onCreate.mock.calls[0][0]).toEqual({ name: '第一位', avatar: { shape: 'bunny', color: 'blue' }, modelId: 'mode-a', operationId: 'op-4' });
  });

  test('重载目录后默认项变化会轮换 operationId；默认项不变则不轮换', async () => {
    const loadModels = jest.fn().mockResolvedValueOnce(catalog([['mode-a', 'Mode A']], 'mode-a'))
      .mockResolvedValueOnce(catalog([['mode-a', 'Mode A'], ['mode-b', 'Mode B']], 'mode-b'))
      .mockResolvedValueOnce(catalog([['mode-a', 'Mode A'], ['mode-b', 'Mode B']], 'mode-b'));
    const { onCreate, rerender, ids, onClearError } = mount({ loadModels });
    await screen.findByText('Mode A');
    expect(ids).toHaveLength(2);
    rerender({ revision: 'r2' });
    await screen.findByText('Mode B');
    expect(ids).toHaveLength(3);
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), '助手');
    onClearError.mockClear();
    // The same catalog again keeps the same selection: no new id and no error clearing.
    rerender({ revision: 'r3' });
    await waitFor(() => expect(loadModels).toHaveBeenCalledTimes(3));
    expect(ids).toHaveLength(4);
    expect(onClearError).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    expect(onCreate.mock.calls[0][0]).toMatchObject({ modelId: 'mode-b', operationId: 'op-4' });
  });

  test('提交在途时不能重复提交，模型选择器保持禁用', async () => {
    const pending = deferred<void>();
    const { onCreate, rerender } = ready({ onCreate: jest.fn(() => pending.promise) });
    await screen.findByText('Mode A');
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), '助手');
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    const trigger = screen.getByRole('button', { name: '模型' });
    expect(trigger).toBeDisabled();
    fireEvent.press(trigger);
    expect(screen.queryByText('选择模型')).toBeNull();
    expect(onCreate).toHaveBeenCalledTimes(1);
    // The owner reports the request in flight, then finished; the result is what unlocks the draft.
    rerender({ busy: true });
    expect(trigger).toBeDisabled();
    rerender({ busy: false });
    await act(async () => { pending.resolve(); });
    expect(screen.getByRole('button', { name: '模型' })).not.toBeDisabled();
  });

  test('明确失败后同一草稿再次创建复用原 operationId', async () => {
    const pending = deferred<void>();
    const { onCreate, rerender } = ready({ onCreate: jest.fn().mockImplementationOnce(() => pending.promise).mockResolvedValue(undefined) });
    await screen.findByText('Mode A');
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), '助手');
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    rerender({ busy: true });
    rerender({ error: '服务暂时不可用', errorCode: 'CLOUD_ERROR', busy: false });
    await act(async () => { pending.reject(new Error('private upstream detail')); });
    expect(screen.getByText('服务暂时不可用')).toBeOnTheScreen();
    expect(screen.queryByText('private upstream detail')).toBeNull();
    expect(screen.getByRole('button', { name: '创建' })).not.toBeDisabled();
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    expect(onCreate).toHaveBeenCalledTimes(2);
    expect(nameOf(onCreate.mock.calls[0][0])).toBe(nameOf(onCreate.mock.calls[1][0]));
  });

  test('CREATE_OUTCOME_UNKNOWN 冻结名字、模型与创建，隐藏重新加载模型，只读核对不重发创建', async () => {
    const pending = deferred<void>();
    const { onCreate, onCheckBots, rerender } = ready({
      onCreate: jest.fn().mockImplementationOnce(() => pending.promise),
      error: '创建结果待确认，请核对 Bot 列表', errorCode: 'CREATE_OUTCOME_UNKNOWN',
    });
    await screen.findByText('Mode A');
    expect(screen.getByLabelText('Bot 名字')).toHaveProp('editable', false);
    expect(screen.getByRole('button', { name: '模型' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '创建' })).toBeDisabled();
    expect(screen.queryByLabelText('重新加载模型')).toBeNull();
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), '改名重试');
    fireEvent.press(screen.getByRole('button', { name: '模型' }));
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    expect(screen.getByLabelText('Bot 名字')).toHaveProp('value', '');
    expect(screen.queryByText('选择模型')).toBeNull();
    expect(onCreate).not.toHaveBeenCalled();
    fireEvent.press(screen.getByLabelText('核对 Bot 列表'));
    await waitFor(() => expect(onCheckBots).toHaveBeenCalledTimes(1));
    expect(onCreate).not.toHaveBeenCalled();
    // 核对在途时按钮禁用并切换文案。
    rerender({ busy: true });
    const checking = screen.getByLabelText('核对 Bot 列表');
    expect(checking).toBeDisabled();
    expect(checking).toHaveTextContent('正在核对 Bot 列表');
    rerender({ busy: false, error: '已核对 Bot 列表，创建结果仍待确认；不会按同名判断成功或自动重发' });
    expect(screen.getByText('已核对 Bot 列表，创建结果仍待确认；不会按同名判断成功或自动重发')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: '创建' })).toBeDisabled();
    expect(screen.queryByLabelText('重新加载模型')).toBeNull();
    // 旧创建的迟到结果不改变冻结状态。
    await act(async () => { pending.resolve(); });
    expect(screen.getByRole('button', { name: '创建' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '模型' })).toBeDisabled();
  });

  test('结果未知时头像同样冻结：改头像不会解冻草稿、轮换 operationId 或清空错误', async () => {
    const { onCreate, onClearError, ids } = ready({ error: '创建结果待确认，请核对 Bot 列表', errorCode: 'CREATE_OUTCOME_UNKNOWN' });
    await screen.findByText('Mode A');
    // The frozen picker is hidden from assistive technology, as it already is while a request runs.
    expect(screen.queryByRole('button', { name: '头像 bunny' })).toBeNull();
    expect(screen.queryByRole('button', { name: '颜色 red' })).toBeNull();
    const before = ids.length;
    // A stray tap on the hidden controls changes nothing either.
    fireEvent.press(screen.getByLabelText('头像 bunny', { includeHiddenElements: true }));
    fireEvent.press(screen.getByLabelText('颜色 red', { includeHiddenElements: true }));
    expect(onClearError).not.toHaveBeenCalled();
    expect(ids).toHaveLength(before);
    expect(screen.getByText('创建结果待确认，请核对 Bot 列表')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: '创建' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '模型' })).toBeDisabled();
    expect(onCreate).not.toHaveBeenCalled();
  });

  test('未提供核对入口时不显示核对按钮，同样保持冻结', async () => {
    ready({ error: '创建结果待确认，请核对 Bot 列表', errorCode: 'CREATE_OUTCOME_UNKNOWN', onCheckBots: undefined });
    await screen.findByText('Mode A');
    expect(screen.queryByLabelText('核对 Bot 列表')).toBeNull();
    expect(screen.getByRole('button', { name: '创建' })).toBeDisabled();
  });

  test('组件自身观察到未知结果且未提供 errorCode 时，同样冻结并保留核对入口', async () => {
    const { onCheckBots } = ready({ onCreate: jest.fn(() => Promise.reject(new Error('private-detail'))) });
    await screen.findByText('Mode A');
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), '助手');
    fireEvent.press(screen.getByRole('button', { name: '创建' }));
    await screen.findByText('创建结果未知，请核对记录后重试');
    expect(screen.queryByText('private-detail')).toBeNull();
    expect(screen.getByRole('button', { name: '创建' })).toBeDisabled();
    expect(screen.queryByLabelText('重新加载模型')).toBeNull();
    fireEvent.press(screen.getByLabelText('核对 Bot 列表'));
    await waitFor(() => expect(onCheckBots).toHaveBeenCalledTimes(1));
  });
});

describe('创建页双平台适配', () => {
  let platformRestore: (() => void) | null = null;
  const setPlatform = (os: 'android' | 'ios') => {
    const replaced = jest.replaceProperty(Platform, 'OS', os);
    platformRestore = () => replaced.restore();
  };
  afterEach(() => { platformRestore?.(); platformRestore = null; });

  test('iOS 由 padding KeyboardAvoidingView 包裹 ScrollView，保留 create-safe-area 底部内边距', async () => {
    setPlatform('ios');
    mount({ loadModels: async () => catalog([['mode-a', 'Mode A']]) });
    await screen.findByText('Mode A');
    const kav = screen.UNSAFE_getByType(KeyboardAvoidingView);
    expect(kav.props.behavior).toBe('padding');
    const scroll = kav.findAll((node: { type: unknown }) => node.type === ScrollView);
    expect(scroll).toHaveLength(1);
    expect(screen.getByTestId('create-safe-area').props.style[1]).toEqual({ paddingBottom: 34 });
    expect(scroll[0].props.keyboardShouldPersistTaps).toBe('handled');
  });

  test('Android KeyboardAvoidingView 保持 undefined，模型区与创建按钮照常渲染', async () => {
    setPlatform('android');
    mount({ loadModels: async () => catalog([['mode-a', 'Mode A']]) });
    await screen.findByText('Mode A');
    expect(screen.UNSAFE_getByType(KeyboardAvoidingView).props.behavior).toBeUndefined();
    expect(screen.getByRole('button', { name: '模型' })).not.toBeDisabled();
  });
});

// Issue #122: the model picker and the frozen states use theme tokens only, so both appearances
// must be asserted. Each case runs once per appearance against that appearance's own palette.
describe('创建页模型区浅色/深色主题', () => {
  const light = palette(false);
  const dark = palette(true);
  const entry = (p: ReturnType<typeof palette>) => [
    ['card', p.card], ['ink', p.ink], ['accent', p.accent], ['active', p.active], ['danger', p.danger], ['scrim', p.scrim], ['line', p.line],
  ] as const;

  test('主题夹具覆盖两种不同的外观，而非同一组颜色', () => {
    for (const [key, value] of entry(light)) {
      expect(value).not.toBe(dark[key]);
    }
    // Anchored to the design tokens' panel surfaces, so a renamed token cannot silently pass.
    expect(light.card).toBe('#FFFFFF');
    expect(dark.card).toBe('#1F1F1C');
  });

  // The host element that directly contains the element with `testID`, read from the rendered tree.
  const hostParentOf = (testID: string) => {
    const walk = (node: { props?: Record<string, unknown>; children?: unknown[] } | null, parent: unknown): unknown => {
      if (!node || typeof node !== 'object') return null;
      if (node.props?.testID === testID) return parent;
      for (const child of [node.children ?? []].flat()) {
        const hit = walk(child as never, node);
        if (hit) return hit;
      }
      return null;
    };
    const found = walk(screen.toJSON() as never, null) as { props: { style: ViewStyle } } | null;
    if (!found) throw new Error(`no rendered parent for ${testID}`);
    return found;
  };

  test.each([false, true])('模型弹层在深色=%s 下使用该主题的文字、卡片、选中态与遮罩', async isDark => {
    const p = isDark ? dark : light;
    const { rerender } = mount({ loadModels: async () => catalog([['mode-a', 'Mode A'], ['mode-b', 'Mode B']], 'mode-a') }, isDark);
    await screen.findByText('Mode A');
    fireEvent.press(screen.getByRole('button', { name: '模型' }));
    await screen.findByText('选择模型');
    expect(screen.getByTestId('model-picker')).toHaveStyle({ backgroundColor: p.card, borderColor: p.line });
    // The backdrop carries the theme scrim, and the modal shadow takes the appearance's opacity.
    expect(StyleSheet.flatten(hostParentOf('model-picker').props.style ?? undefined)?.backgroundColor).toBe(p.scrim);
    const sheetStyle = StyleSheet.flatten(screen.getByTestId('model-picker').props.style) ?? {};
    expect(sheetStyle.shadowOpacity).toBe(isDark ? 0.52 : 0.16);
    expect(screen.getByText('选择模型')).toHaveStyle({ color: p.ink });
    const selected = screen.getByLabelText('选择模型 Mode A');
    const other = screen.getByLabelText('选择模型 Mode B');
    expect(selected).toHaveStyle({ backgroundColor: p.active });
    // The selected row reads in the accent ink; the unselected row in the theme's primary ink.
    expect(within(selected).getByText('Mode A')).toHaveStyle({ color: p.accent });
    expect(other).toHaveStyle({ backgroundColor: p.card });
    expect(screen.getByText('Mode B')).toHaveStyle({ color: p.ink });
    expect(screen.getByLabelText('取消')).toHaveStyle({ borderColor: p.line2 });
    expect(screen.getByText('取消')).toHaveStyle({ color: p.ink });
    fireEvent.press(other);
    await waitFor(() => expect(screen.queryByText('选择模型')).toBeNull());
    // Closed: the trigger shows the selection with the same theme's ink on the card surface.
    expect(screen.getByRole('button', { name: '模型' })).toHaveStyle({ backgroundColor: p.card, borderColor: p.line2 });
    expect(screen.getByText('Mode B')).toHaveStyle({ color: p.ink });
    expect(screen.getByText('模型')).toHaveStyle({ color: p.ink2 });
    rerender({});
  });

  test.each([false, true])('目录加载失败在深色=%s 下以主题警示色提示，创建按钮使用主题禁用色', async isDark => {
    const p = isDark ? dark : light;
    const loadModels = jest.fn().mockRejectedValue(new Error('private upstream detail'));
    mount({ loadModels }, isDark);
    await screen.findByLabelText('重新加载模型');
    expect(screen.getByRole('alert')).toHaveStyle({ color: p.danger });
    expect(screen.getByRole('alert')).toHaveTextContent('无法加载可用模型：服务暂时不可用');
    expect(screen.getByRole('button', { name: '创建' })).toHaveStyle({ backgroundColor: p.primaryDisabledBg });
    expect(screen.getByText('创建')).toHaveStyle({ color: p.primaryDisabledInk });
    expect(screen.getByLabelText('Bot 名字')).toHaveStyle({ color: p.ink, backgroundColor: p.card });
    expect(screen.getByLabelText('重新加载模型')).toHaveStyle({ borderColor: p.line2 });
  });

  test.each([false, true])('创建结果未知冻结态在深色=%s 下同样只取主题色', async isDark => {
    const p = isDark ? dark : light;
    const { onCreate } = mount({
      loadModels: async () => catalog([['mode-a', 'Mode A']]),
      error: '创建结果待确认，请核对 Bot 列表', errorCode: 'CREATE_OUTCOME_UNKNOWN',
    }, isDark);
    await screen.findByText('Mode A');
    expect(screen.getByText('创建结果待确认，请核对 Bot 列表')).toHaveStyle({ color: p.danger });
    expect(screen.getByRole('button', { name: '核对 Bot 列表' })).toHaveStyle({ borderColor: p.line2 });
    expect(screen.getByText('核对 Bot 列表')).toHaveStyle({ color: p.ink });
    expect(screen.getByRole('button', { name: '创建' })).toHaveStyle({ backgroundColor: p.primaryDisabledBg });
    fireEvent.changeText(screen.getByLabelText('Bot 名字'), '改名重试');
    expect(onCreate).not.toHaveBeenCalled();
  });
});
