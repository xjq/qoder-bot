import { StrictMode } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CreateBotDialog } from '../components/CreateBotDialog.jsx';
import { ApiError } from '../api.js';

// Issue #120: the model menu of the creation dialog, against a stubbed BFF.
afterEach(() => vi.unstubAllGlobals());

const catalog = (items = [
  { id: 'mode-qwen', displayName: 'Qwen4-Max', contextWindow: 1000000 },
  { id: 'mode-glm', displayName: 'GLM-5.4', contextWindow: 1000000 },
  { id: 'mode-deepseek', displayName: 'DeepSeek-V4-Pro', contextWindow: 204000 },
], defaultModelId = 'mode-qwen') => ({ items, defaultModelId });
const jsonResponse = (value, status = 200, revision = 'r') => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', 'X-QoderBot-Revision': revision } });
const created = name => jsonResponse({ bot: { id: 'bot-1', name, kind: 'chat', avatar: { shape: 'star', color: 'blue' }, group: null }, session: null }, 201);

// A stubbed BFF: every call is recorded; each route answers with the latest configured reply.
function backend({ models = () => jsonResponse(catalog()), create = body => created(body.name) } = {}) {
  const calls = [];
  const replies = { models, create };
  vi.stubGlobal('fetch', async (url, options = {}) => {
    const path = new URL(url).pathname;
    const call = { path, method: options.method || 'GET', revision: new Headers(options.headers).get('X-QoderBot-Revision'),
      signal: options.signal, body: options.body ? JSON.parse(options.body) : undefined };
    calls.push(call);
    const response = await replies[path === '/api/models' ? 'models' : 'create'](call);
    // Echo the revision the request carried, as the BFF does on every business response.
    return jsonResponse(await response.json(), response.status, call.revision);
  });
  return { calls, set: (route, reply) => { replies[route] = reply; } };
}
const posts = bff => bff.calls.filter(call => call.path === '/api/bots' && call.method === 'POST');
const catalogReads = bff => bff.calls.filter(call => call.path === '/api/models');
const menu = () => screen.getByRole('combobox', { name: '模型' });
const createButton = () => screen.getByRole('button', { name: '创建', exact: true });
const renderDialog = (props = {}) => render(<CreateBotDialog revision="r" onCreated={vi.fn()} onClose={vi.fn()} template="TEST ONLY {{name}}" {...props} />);
const type = async text => userEvent.type(screen.getByLabelText('Bot名字'), text);

describe('新建 Bot 的模型菜单', () => {
  it('打开弹窗即按当前 revision 读取目录；加载期间下拉与创建按钮禁用，名字仍可输入并保持初始焦点', async () => {
    let release;
    const bff = backend({ models: () => new Promise(resolve => { release = resolve; }) });
    renderDialog();
    expect(screen.getByLabelText('Bot名字')).toHaveFocus();
    expect(catalogReads(bff)).toHaveLength(1);
    expect(catalogReads(bff)[0]).toMatchObject({ method: 'GET', revision: 'r' });
    expect(menu()).toBeDisabled();
    expect(menu()).toHaveAttribute('aria-busy', 'true');
    expect(menu()).toHaveTextContent('正在加载可用模型…');
    expect(createButton()).toBeDisabled();
    await type('助手');
    // The name is complete but creation still waits for the catalog.
    expect(createButton()).toBeDisabled();
    expect(screen.getByLabelText('Bot名字')).toBeEnabled();
    await act(async () => { release(jsonResponse(catalog())); });
    await waitFor(() => expect(menu()).toBeEnabled());
    expect(menu()).toHaveAttribute('aria-busy', 'false');
    expect(createButton()).toBeEnabled();
    expect(catalogReads(bff)).toHaveLength(1);
  });

  it('列出全部可用模型并默认选中目录给出的默认模型，提交体携带该 modelId', async () => {
    const onCreated = vi.fn();
    const bff = backend();
    renderDialog({ onCreated });
    await waitFor(() => expect(menu()).toBeEnabled());
    const options = withinMenu();
    expect(options.map(option => option.textContent)).toEqual(['Qwen4-Max', 'GLM-5.4', 'DeepSeek-V4-Pro']);
    expect(menu()).toHaveValue('mode-qwen');
    await type('默认助手');
    await userEvent.click(createButton());
    expect(onCreated).toHaveBeenCalledOnce();
    expect(posts(bff)).toHaveLength(1);
    expect(posts(bff)[0].body).toMatchObject({ name: '默认助手', avatar: { shape: 'star', color: 'blue' }, operationId: expect.any(String), modelId: 'mode-qwen' });
    expect(Object.keys(posts(bff)[0].body).sort()).toEqual(['avatar', 'modelId', 'name', 'operationId', 'system']);
  });

  it('目录不含默认模型时默认选中首个可用模型；模型数据只取白名单字段', async () => {
    const bff = backend({ models: () => jsonResponse(catalog([
      { id: 'mode-glm', displayName: 'GLM-5.4', contextWindow: 1000000, is_vl: true, efforts: ['low'] },
      { id: 'mode-unnamed', contextWindow: 204000 },
    ], null)) });
    renderDialog();
    await waitFor(() => expect(menu()).toBeEnabled());
    expect(menu()).toHaveValue('mode-glm');
    expect(withinMenu().map(option => option.textContent)).toEqual(['GLM-5.4', 'mode-unnamed']);
  });

  it('切换模型即更换草稿：提交体带新 modelId，操作 ID 重新生成并清除上次提交的错误', async () => {
    const bff = backend();
    renderDialog();
    await waitFor(() => expect(menu()).toBeEnabled());
    await type('助手');
    await userEvent.click(createButton());
    expect(posts(bff)).toHaveLength(1);
    const first = posts(bff)[0].body;
    // Re-submitting the unchanged draft keeps the same operation id.
    await userEvent.click(createButton());
    expect(posts(bff)).toHaveLength(2);
    expect(posts(bff)[1].body.operationId).toBe(first.operationId);
    bff.set('create', () => jsonResponse({ error: { code: 'MODEL_UNAVAILABLE', message: '所选模型不可用', retryable: false } }, 409));
    await userEvent.click(createButton());
    const rejected = await screen.findByRole('alert');
    expect(rejected).toHaveTextContent('所选模型不可用');
    expect(menu()).toBeEnabled();
    await userEvent.selectOptions(menu(), 'mode-deepseek');
    expect(screen.queryByRole('alert')).toBeNull();
    await userEvent.click(createButton());
    const last = posts(bff).at(-1).body;
    expect(last.modelId).toBe('mode-deepseek');
    expect(last.operationId).toMatch(/^[0-9a-f-]{36}$/);
    expect(last.operationId).not.toBe(first.operationId);
    expect(last.name).toBe('助手');
  });

  it('提交所选模型被拒绝后可以重新加载目录再提交', async () => {
    const bff = backend();
    renderDialog();
    await waitFor(() => expect(menu()).toBeEnabled());
    await type('助手');
    bff.set('create', () => jsonResponse({ error: { code: 'CONTEXT_WINDOW_UNSUPPORTED', message: '所选模型不支持所需的上下文窗口', retryable: false } }, 409));
    await userEvent.click(createButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('所选模型不支持所需的上下文窗口');
    const reload = screen.getByRole('button', { name: '重新加载模型' });
    let release;
    bff.set('models', () => new Promise(resolve => { release = resolve; }));
    await userEvent.click(reload);
    // The reload the user asked for clears the rejected-model message right away.
    expect(screen.queryByRole('alert')).toBeNull();
    // While the catalog is re-read the menu is disabled even though a list was shown before.
    expect(menu()).toBeDisabled();
    expect(menu()).toHaveTextContent('正在加载可用模型…');
    expect(reload).toBeDisabled();
    expect(createButton()).toBeDisabled();
    await act(async () => { release(jsonResponse(catalog())); });
    await waitFor(() => expect(menu()).toBeEnabled());
    expect(catalogReads(bff)).toHaveLength(2);
    expect(menu()).toHaveValue('mode-qwen');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(createButton()).toBeEnabled();
    await userEvent.click(createButton());
    expect(posts(bff)).toHaveLength(2);
    // Same draft and same catalog after the reload: the operation id is kept for the retry.
    expect(posts(bff)[1].body.operationId).toBe(posts(bff)[0].body.operationId);
  });

  it('目录为空时提示暂无可用模型、禁用创建并提供重试，重试成功后恢复', async () => {
    let empty = true;
    const bff = backend({ models: () => jsonResponse(empty ? catalog([], null) : catalog()) });
    renderDialog();
    await screen.findByText('当前账号暂无可用模型');
    expect(screen.getByRole('alert')).toHaveTextContent('当前账号暂无可用模型');
    expect(menu()).toBeDisabled();
    expect(menu()).toHaveTextContent('暂无可用模型');
    await type('助手');
    expect(createButton()).toBeDisabled();
    expect(screen.getByRole('button', { name: '重新加载模型' })).toBeEnabled();
    empty = false;
    await userEvent.click(screen.getByRole('button', { name: '重新加载模型' }));
    await waitFor(() => expect(menu()).toBeEnabled());
    expect(screen.queryByText('当前账号暂无可用模型')).toBeNull();
    expect(screen.queryByRole('button', { name: '重新加载模型' })).toBeNull();
    expect(catalogReads(bff)).toHaveLength(2);
    expect(createButton()).toBeEnabled();
  });

  it('目录加载失败时展示脱敏错误并通知业务层，提供重试，重试在途禁用', async () => {
    let fail = true;
    const onBusinessError = vi.fn();
    let release;
    const bff = backend({ models: () => fail ? jsonResponse({ error: { code: 'CLOUD_ERROR', message: '服务暂时不可用', retryable: true } }, 502)
      : new Promise(resolve => { release = resolve; }) });
    renderDialog({ onBusinessError });
    await screen.findByText('无法加载可用模型：服务暂时不可用');
    expect(menu()).toBeDisabled();
    expect(menu()).toHaveTextContent('加载模型失败');
    expect(catalogReads(bff)).toHaveLength(1);
    await type('助手');
    expect(createButton()).toBeDisabled();
    const reload = screen.getByRole('button', { name: '重新加载模型' });
    fail = false;
    await userEvent.click(reload);
    // The retry control stays on screen, disabled, while its own reload is in flight.
    await waitFor(() => expect(screen.getByRole('button', { name: '重新加载模型' })).toBeDisabled());
    expect(catalogReads(bff)).toHaveLength(2);
    await act(async () => { release(jsonResponse(catalog())); });
    await waitFor(() => expect(menu()).toBeEnabled());
    expect(screen.queryByText(/无法加载可用模型/)).toBeNull();
    expect(screen.queryByRole('button', { name: '重新加载模型' })).toBeNull();
    expect(createButton()).toBeEnabled();
    expect(onBusinessError).toHaveBeenCalledOnce();
    expect(onBusinessError.mock.calls[0][0]).toMatchObject({ code: 'CLOUD_ERROR', status: 502 });
    expect(onBusinessError.mock.calls[0][1]).toBe('r');
  });

  it('凭据失效的目录错误同样交给业务层处理', async () => {
    const onBusinessError = vi.fn();
    backend({ models: () => jsonResponse({ error: { code: 'PAT_INVALID', message: 'PAT 无效', retryable: false } }, 401) });
    renderDialog({ onBusinessError });
    await screen.findByText('无法加载可用模型：PAT 无效，请核对配置');
    expect(onBusinessError.mock.calls[0][0]).toMatchObject({ code: 'PAT_INVALID', status: 401 });
  });

  it('目录响应形状损坏按加载失败处理，不猜测默认模型', async () => {
    backend({ models: () => jsonResponse({ session: { id: 's' } }) });
    renderDialog();
    expect(await screen.findByRole('alert')).toHaveTextContent('无法加载可用模型');
    await type('助手');
    expect(createButton()).toBeDisabled();
    expect(posts({ calls: [] })).toHaveLength(0);
  });

  it('弹窗卸载时中止在途目录请求，迟到结果不回写也不上报业务错误', async () => {
    let release;
    const onBusinessError = vi.fn();
    const bff = backend({ models: () => new Promise(resolve => { release = resolve; }) });
    const { unmount } = renderDialog({ onBusinessError });
    const signal = catalogReads(bff)[0].signal;
    unmount();
    expect(signal.aborted).toBe(true);
    await act(async () => { release(jsonResponse(catalog())); });
    expect(onBusinessError).not.toHaveBeenCalled();
    expect(catalogReads(bff)).toHaveLength(1);
  });

  it('revision 变化时中止旧目录请求并按新 revision 重新读取', async () => {
    const releases = [];
    const bff = backend({ models: () => new Promise(resolve => { releases.push(resolve); }) });
    const { rerender } = renderDialog({ revision: 'r1' });
    expect(catalogReads(bff)[0].revision).toBe('r1');
    rerender(<CreateBotDialog revision="r2" onCreated={vi.fn()} onClose={vi.fn()} template="TEST ONLY {{name}}" />);
    expect(catalogReads(bff)[0].signal.aborted).toBe(true);
    await waitFor(() => expect(catalogReads(bff)).toHaveLength(2));
    expect(catalogReads(bff)[1].revision).toBe('r2');
    // The late answer of the aborted request must not populate the menu.
    await act(async () => { releases[0](jsonResponse(catalog())); });
    expect(menu()).toHaveTextContent('正在加载可用模型…');
    await act(async () => { releases[1](jsonResponse(catalog())); });
    await waitFor(() => expect(menu()).toBeEnabled());
    expect(menu()).toHaveValue('mode-qwen');
  });

  it('StrictMode 重复挂载不会留下迟到回写，目录只保留最后一次读取的结果', async () => {
    const bff = backend();
    render(<StrictMode><CreateBotDialog revision="r" onCreated={vi.fn()} onClose={vi.fn()} template="TEST ONLY {{name}}" /></StrictMode>);
    await waitFor(() => expect(menu()).toBeEnabled());
    expect(menu()).toHaveValue('mode-qwen');
    expect(catalogReads(bff).every(call => call.revision === 'r')).toBe(true);
  });

  it('创建结果未知后冻结模型菜单，不再更换草稿或重载目录，只保留只读核对', async () => {
    const bff = backend({ create: () => jsonResponse({ error: { code: 'CREATE_OUTCOME_UNKNOWN', message: '创建结果待确认', retryable: false } }, 502) });
    renderDialog();
    await waitFor(() => expect(menu()).toBeEnabled());
    await type('助手');
    await userEvent.click(createButton());
    expect(await screen.findByRole('alert')).toHaveTextContent(/待确认/);
    expect(menu()).toBeDisabled();
    expect(screen.getByLabelText('Bot名字')).toBeDisabled();
    // Changing the model or refreshing the catalog would replace the operation id of a
    // request whose outcome is unknown, so neither is offered.
    expect(screen.queryByRole('button', { name: '重新加载模型' })).toBeNull();
    await userEvent.selectOptions(menu(), 'mode-glm');
    expect(catalogReads(bff)).toHaveLength(1);
    expect(menu()).toHaveValue('mode-qwen');
    expect(posts(bff)).toHaveLength(1);
    expect(screen.getByRole('button', { name: '核对 Bot 列表' })).toBeInTheDocument();
  });

  it('桌面壳未桥接模型目录时不请求目录、不显示模型菜单，提交体不含 modelId', async () => {
    const fetch = vi.fn(() => { throw new Error('不得访问 HTTP BFF'); });
    // A desktop bridge without listModels: the previous dialog behaviour is kept unchanged.
    const createBot = vi.fn(async () => ({ ok: true, data: { bot: { id: 'bot-1', name: '桌面助手' } }, revision: 'r' }));
    const onCreated = vi.fn();
    vi.stubGlobal('qoderbot', { createBot });
    vi.stubGlobal('fetch', fetch);
    const { container } = renderDialog({ onCreated });
    expect(screen.queryByRole('combobox', { name: '模型' })).toBeNull();
    expect(container.querySelector('select')).toBeNull();
    await type('桌面助手');
    expect(createButton()).toBeEnabled();
    await userEvent.click(createButton());
    expect(onCreated).toHaveBeenCalledOnce();
    expect(createBot).toHaveBeenCalledOnce();
    expect(Object.keys(createBot.mock.calls[0][0]).sort()).toEqual(['avatar', 'name', 'operationId', 'system']);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('桌面壳桥接了模型目录时经桌面桥读取目录，不走 HTTP', async () => {
    const fetch = vi.fn(() => { throw new Error('不得访问 HTTP BFF'); });
    const listModels = vi.fn(async () => ({ ok: true, data: catalog(), revision: 'r' }));
    const createBot = vi.fn(async () => ({ ok: true, data: { bot: { id: 'bot-1', name: '助手' } }, revision: 'r' }));
    vi.stubGlobal('qoderbot', { listModels, createBot });
    vi.stubGlobal('fetch', fetch);
    renderDialog();
    await waitFor(() => expect(menu()).toBeEnabled());
    expect(listModels).toHaveBeenCalledWith({}, { requestId: expect.any(String), revision: 'r' });
    await userEvent.selectOptions(menu(), 'mode-glm');
    await type('助手');
    await userEvent.click(createButton());
    expect(createBot).toHaveBeenCalledWith(expect.objectContaining({ name: '助手', modelId: 'mode-glm', operationId: expect.any(String) }),
      { requestId: expect.any(String), revision: 'r' });
    expect(fetch).not.toHaveBeenCalled();
  });
});

function withinMenu() {
  return [...menu().options];
}
