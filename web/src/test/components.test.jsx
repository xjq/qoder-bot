import { StrictMode } from 'react';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CreateBotDialog } from '../components/CreateBotDialog.jsx';
import appCss from '../styles.css?inline';

afterEach(() => vi.unstubAllGlobals());
// Issue #120: the creation dialog loads the model catalog when it opens. Tests that replace
// fetch wholesale answer that read with this catalog and keep the rest of their routing.
const catalogResponse = () => new Response(JSON.stringify({ items: [
  { id: 'model-qwen', displayName: 'Qwen4-Max', contextWindow: 1000000 },
  { id: 'model-glm', displayName: 'GLM-5.4', contextWindow: 1000000 },
], defaultModelId: 'model-qwen' }), { headers: { 'Content-Type': 'application/json', 'X-QoderBot-Revision': 'r' } });
import { AvatarPicker } from '../components/AvatarPicker.jsx';
import { Composer } from '../components/Composer.jsx';
import { ConfigDialog } from '../components/ConfigDialog.jsx';
import { DeleteBotDialog } from '../components/DeleteBotDialog.jsx';
import { MessageList } from '../components/MessageList.jsx';

describe('视觉组件与操作边界', () => {
  it('头像选择用白名单并保留颜色', async () => {
    const change = vi.fn();
    render(<AvatarPicker value={{ shape: 'star', color: 'blue' }} onChange={change} />);
    expect(screen.getByRole('button', { name: '头像形状 star' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: '头像形状 bunny' }));
    expect(change).toHaveBeenCalledWith({ shape: 'bunny', color: 'blue' });
    expect(screen.getAllByRole('button', { name: /头像形状/ })).toHaveLength(20);
  });
  it('头像选择轮廓使用原始形状遮罩，而非矩形近似', () => {
    render(<AvatarPicker value={{ shape: 'star', color: 'blue' }} onChange={vi.fn()} />);
    const cell = screen.getByRole('button', { name: '头像形状 star' });
    const ring = cell.querySelector('svg.bt-ring');
    expect(ring).not.toBeNull();
    expect(ring).toHaveAttribute('viewBox', '0 0 100 100');
    expect(Number(ring.querySelector('mask g').getAttribute('stroke-width'))).toBeCloseTo(16.6667, 3);
    expect(Number(ring.querySelector('g[mask]').getAttribute('stroke-width'))).toBeCloseTo(22.2222, 3);
    expect(cell.firstElementChild).toBe(ring);
  });
  it('输入框保留原卡片与滚动输入标记，不混用新会话卡片类', () => {
    render(<Composer draft="你好" onDraft={vi.fn()} onSend={vi.fn()} onCancel={vi.fn()} ready busy={false} canceling={false} />);
    const input = screen.getByRole('textbox', { name: '消息' });
    expect(input).toHaveAttribute('data-composer-input', '');
    expect(input.parentElement).toHaveAttribute('data-input-scroll', '');
    expect(input.closest('.dsb-composer')).toHaveAttribute('data-composer-card', '');
    expect(input.closest('.dsb-composer')).not.toHaveClass('bt-nc-card');
    expect(input).toHaveAttribute('rows', '1');
  });
  it('草稿变化后按浏览器scrollHeight重测原生输入高度，保留单行rows基准', () => {
    const props = { onDraft: vi.fn(), onSend: vi.fn(), onCancel: vi.fn(), ready: true, busy: false, canceling: false };
    const { rerender } = render(<Composer {...props} draft="你好" />);
    const input = screen.getByRole('textbox', { name: '消息' });
    Object.defineProperty(input, 'scrollHeight', { configurable: true, value: 76 });
    rerender(<Composer {...props} draft={'第一行\n第二行'} />);
    expect(input.style.height).toBe('76px');
    expect(input).toHaveAttribute('rows', '1');
  });
  it('原卡片规则与原输入盒模型生效，不被全局border-box或新卡片内边距覆盖', () => {
    const style = document.createElement('style');
    style.textContent = appCss;
    document.head.append(style);
    try {
      render(<Composer draft="你好" onDraft={vi.fn()} onSend={vi.fn()} onCancel={vi.fn()} ready busy={false} canceling={false} />);
      const input = screen.getByRole('textbox', { name: '消息' });
      expect(getComputedStyle(input.closest('.dsb-composer')).padding).toBe('7.5px');
      expect(getComputedStyle(input).padding).toBe('2px 0px');
      expect(getComputedStyle(input).boxSizing).toBe('content-box');
    } finally { style.remove(); }
  });
  it('IME组合输入不误发送，Enter发送，Shift Enter换行', () => {
    const send = vi.fn();
    render(<Composer draft="你好" onDraft={vi.fn()} onSend={send} onCancel={vi.fn()} ready busy={false} canceling={false} />);
    const input = screen.getByRole('textbox', { name: '消息' });
    fireEvent.compositionStart(input);
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229, isComposing: true });
    expect(send).not.toHaveBeenCalled();
    fireEvent.compositionEnd(input);
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(send).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(send).toHaveBeenCalledOnce();
  });
  it('打断中禁重复操作，连接前禁发', async () => {
    const send = vi.fn();
    const { rerender } = render(<Composer draft="消息" onDraft={vi.fn()} onSend={send} onCancel={vi.fn()} ready={false} busy={false} canceling={false} />);
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled();
    rerender(<Composer draft="消息" onDraft={vi.fn()} onSend={send} onCancel={vi.fn()} ready busy canceling />);
    expect(screen.getByRole('button', { name: '正在打断' })).toBeDisabled();
  });
  it('桌面配置说明系统加密而非后端明文，重试不指向独立后端', () => {
    vi.stubGlobal('qoderbot', {});
    render(<ConfigDialog configured={false} onSubmit={vi.fn()} onRetry={vi.fn()} error={{ message: '连接检查失败' }} />);
    expect(screen.getByText(/系统保护加密/)).toBeInTheDocument();
    expect(screen.queryByText(/后端明文保存/)).toBeNull();
    expect(screen.getByRole('button', { name: '重新检查连接' })).toBeInTheDocument();
    expect(screen.getByLabelText('Qoder PAT')).toHaveValue('');
  });
  it('PAT表单不回填，明确成功才清空，提交防双击', async () => {
    let finish;
    const submit = vi.fn(() => new Promise(resolve => { finish = resolve; }));
    render(<ConfigDialog configured={false} onSubmit={submit} />);
    const input = screen.getByLabelText('Qoder PAT');
    expect(input).toHaveAttribute('type', 'password');
    await userEvent.type(input, 'demo-pat-a');
    await userEvent.click(screen.getByRole('button', { name: '连接' }));
    expect(submit).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: '正在验证并同步云端状态' })).toBeDisabled();
    await act(async () => finish(true));
    expect(input).toHaveValue('');
  });
  it('创建窗口保留源400px卡片上限，独立尺寸类不影响其它弹窗', () => {
    const style = document.createElement('style');
    style.textContent = appCss;
    document.head.append(style);
    try {
      const { unmount } = render(<CreateBotDialog revision="r" onCreated={vi.fn()} onClose={vi.fn()} />);
      const dialog = screen.getByRole('dialog', { name: '新建 Bot' });
      expect(dialog).toHaveClass('qb-create-dialog');
      expect(getComputedStyle(dialog.querySelector('form')).maxWidth).toBe('400px');
      expect(getComputedStyle(dialog.querySelector('form')).width).toBe('100%');
      unmount();
      render(<ConfigDialog configured={false} onSubmit={vi.fn()} />);
      const config = screen.getByRole('dialog', { name: '连接 Qoder Cloud Agents' });
      expect(config).not.toHaveClass('qb-create-dialog');
      expect(getComputedStyle(config).width).toContain('440px');
      expect(getComputedStyle(config.querySelector('form')).maxWidth).not.toBe('400px');
    } finally { style.remove(); }
  });
  it('创建窗口在StrictMode中初始聚焦名字，不被关闭按钮抢走', () => {
    render(<StrictMode><CreateBotDialog revision="r" onCreated={vi.fn()} onClose={vi.fn()} /></StrictMode>);
    expect(screen.getByLabelText('Bot名字')).toHaveFocus();
  });
  it('创建窗口键盘焦点循环，Escape关闭后恢复到入口', async () => {
    // The model menu is part of the focus order only once its catalog has loaded.
    vi.stubGlobal('fetch', async () => catalogResponse());
    render(<button type="button">打开创建</button>);
    const trigger = screen.getByRole('button', { name: '打开创建' });
    trigger.focus();
    const close = vi.fn();
    const { unmount } = render(<StrictMode><CreateBotDialog revision="r" onCreated={vi.fn()} onClose={close} /></StrictMode>);
    await userEvent.type(screen.getByLabelText('Bot名字'), '键盘助手');
    screen.getByRole('button', { name: '创建', exact: true }).focus();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: '关闭对话框' })).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(screen.getByRole('button', { name: '创建', exact: true })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(close).toHaveBeenCalledOnce();
    unmount();
    expect(trigger).toHaveFocus();
  });
  it('显式没有模板时保留生产创建门禁', async () => {
    const created = vi.fn();
    render(<CreateBotDialog revision="r" onCreated={created} onClose={vi.fn()} template={null} />);
    await userEvent.type(screen.getByLabelText('Bot名字'), '助手');
    expect(screen.getByText('固定提示词尚未配置')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '创建' })).toBeDisabled();
    expect(created).not.toHaveBeenCalled();
  });
  it('创建窗口卸载取消旧请求，迟到成功不能更新新界面', async () => {
    let release;
    const created = vi.fn();
    const fetch = vi.fn((url) => new URL(url).pathname === '/api/models' ? Promise.resolve(catalogResponse())
      : new Promise(resolve => { release = resolve; }));
    vi.stubGlobal('fetch', fetch);
    const { unmount } = render(<CreateBotDialog revision="r" onCreated={created} onClose={vi.fn()} template="TEST ONLY {{name}}" />);
    await userEvent.type(screen.getByLabelText('Bot名字'), '迟到');
    await userEvent.click(screen.getByRole('button', { name: '创建' }));
    unmount();
    await act(async () => { release(new Response(JSON.stringify({ bot: { id: 'b', name: '迟到' } }), { status: 201, headers: { 'Content-Type': 'application/json' } })); });
    expect(fetch.mock.calls.find(call => new URL(call[0]).pathname === '/api/bots')[1].signal.aborted).toBe(true);
    expect(created).not.toHaveBeenCalled();
  });
  it('创建未知提供只读GET列表核对，同名Bot不代表成功也不重发POST', async () => {
    const created = vi.fn();
    const checked = vi.fn();
    const calls = [];
    const page = { items: [{ id: 'other', name: '同名' }], nextPage: null, cache: { source: 'cloud', stale: false, syncedAt: '2026-11-03T10:00:00Z' } };
    vi.stubGlobal('fetch', async (url, options = {}) => {
      calls.push({ path: new URL(url).pathname, method: options.method });
      if (new URL(url).pathname === '/api/models') return catalogResponse();
      return new Response(JSON.stringify(options.method === 'POST' ? { error: { code: 'CREATE_OUTCOME_UNKNOWN', retryable: false } } : page), { status: options.method === 'POST' ? 502 : 200, headers: { 'Content-Type': 'application/json', 'X-QoderBot-Revision': 'r' } });
    });
    render(<CreateBotDialog revision="r" onCreated={created} onChecked={checked} onClose={vi.fn()} template="TEST ONLY {{name}}" />);
    await userEvent.type(screen.getByLabelText('Bot名字'), '同名');
    await userEvent.click(screen.getByRole('button', { name: '创建' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/待确认/);
    await userEvent.click(screen.getByRole('button', { name: '核对 Bot 列表' }));
    expect(checked).toHaveBeenCalledWith(page, 'r');
    expect(created).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: '新建 Bot' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '创建' })).toBeDisabled();
    expect(screen.getByLabelText('Bot名字')).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: '核对 Bot 列表' }));
    // The catalog is read once when the dialog opens; it is not re-read by the checks.
    expect(calls).toEqual([{ path: '/api/models', method: 'GET' }, { path: '/api/bots', method: 'POST' }, { path: '/api/bots', method: 'GET' }, { path: '/api/bots', method: 'GET' }]);
  });
  it('创建未知的列表核对卸载后不回写界面', async () => {
    let release;
    let signal;
    const checked = vi.fn();
    vi.stubGlobal('fetch', async (url, options = {}) => {
      if (new URL(url).pathname === '/api/models') return catalogResponse();
      if (options.method === 'POST') return new Response(JSON.stringify({ error: { code: 'CREATE_OUTCOME_UNKNOWN' } }), { status: 502, headers: { 'Content-Type': 'application/json' } });
      signal = options.signal;
      return new Promise(resolve => { release = resolve; });
    });
    const { unmount } = render(<CreateBotDialog revision="r" onCreated={vi.fn()} onChecked={checked} onClose={vi.fn()} template="TEST ONLY {{name}}" />);
    await userEvent.type(screen.getByLabelText('Bot名字'), '未知');
    await userEvent.click(screen.getByRole('button', { name: '创建' }));
    await screen.findByRole('alert');
    await userEvent.click(screen.getByRole('button', { name: '核对 Bot 列表' }));
    unmount();
    await act(async () => release(new Response(JSON.stringify({ items: [], nextPage: null }), { headers: { 'Content-Type': 'application/json' } })));
    expect(signal.aborted).toBe(true);
    expect(checked).not.toHaveBeenCalled();
  });
  it('创建的2xx响应损坏时保持待核对，不开启重复提交', async () => {
    vi.stubGlobal('fetch', async url => new URL(url).pathname === '/api/models' ? catalogResponse()
      : new Response('{', { status: 201, headers: { 'Content-Type': 'application/json' } }));
    render(<CreateBotDialog revision="r" onCreated={vi.fn()} onClose={vi.fn()} template="TEST ONLY {{name}}" />);
    await userEvent.type(screen.getByLabelText('Bot名字'), '待核对');
    await userEvent.click(screen.getByRole('button', { name: '创建' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/待确认/);
    expect(screen.getByRole('button', { name: '创建' })).toBeDisabled();
  });

  it('配置结果未知后清空输入，不保留明文供自动重发', async () => {
    const props = { configured: false, onSubmit: vi.fn(async () => false) };
    const { rerender } = render(<ConfigDialog {...props} />);
    await userEvent.type(screen.getByLabelText('Qoder PAT'), 'demo-pat-a');
    rerender(<ConfigDialog {...props} error={{ code: 'CLOUD_ERROR', status: 0, message: '结果未知' }} />);
    expect(screen.getByLabelText('Qoder PAT')).toHaveValue('');
  });

  it('删除确认默认焦点取消，并明确历史保留', async () => {
    const confirm = vi.fn();
    const close = vi.fn();
    render(<DeleteBotDialog bot={{ id: 'b', name: '助手' }} busy={false} onConfirm={confirm} onClose={close} />);
    expect(screen.getByRole('button', { name: '取消' })).toHaveFocus();
    expect(screen.getByText(/保留聊天历史/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(confirm).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
  });
  it('未确认打断片段有明确标记，final不带标记且不误报生成', () => {
    const { rerender } = render(<MessageList messages={[{ id: 'm', role: 'assistant', text: '片段', streaming: false, interrupted: true }]} />);
    expect(screen.getByText('片段')).toBeInTheDocument();
    expect(screen.getByText('已打断（未确认完整消息）')).toBeInTheDocument();
    expect(screen.getByRole('log').querySelector('[aria-busy="true"]')).toBeNull();
    expect(screen.queryByText('正在生成…')).toBeNull();
    rerender(<MessageList messages={[{ id: 'm', role: 'assistant', text: '完整全文', createdAt: null }]} />);
    expect(screen.getByText('完整全文')).toBeInTheDocument();
    expect(screen.queryByText('已打断（未确认完整消息）')).toBeNull();
  });
  it('空的已打断临时气泡不展示或误报正在生成', () => {
    render(<MessageList messages={[{ id: 'empty', role: 'assistant', text: '', streaming: false, interrupted: true }]} />);
    expect(screen.getByRole('log').querySelector('[data-message-id="empty"]')).toBeNull();
    expect(screen.queryByText('正在生成…')).toBeNull();
    expect(screen.queryByText('已打断（未确认完整消息）')).toBeNull();
  });
  it('恶意消息作为纯文本而非HTML渲染', () => {
    const text = '<img src=x onerror=alert(1)>';
    render(<MessageList messages={[{ id: 'm', role: 'assistant', text, createdAt: null }]} />);
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(document.querySelector('img')).toBeNull();
  });
});
