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

// Issue #140：Bot 回复与用户消息一样使用独立气泡。jsdom 不做布局计算，几何一致性以样式源断言保证，
// 包裹关系与左右归属以真实渲染出的 DOM 结构断言保证。
// 覆盖规则取 styles.css 自身的最后一条同名规则；冻结 chat.css 经 @import 内联在前，不作断言对象。
const appRules = appCss.replace(/\/\*[\s\S]*?\*\//g, '');
const bubbleRule = selector => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\n/g, '\\s*');
  const match = [...appRules.matchAll(new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`, 'g'))].pop();
  expect(match, `缺少样式规则 ${selector}`).not.toBeNull();
  return Object.fromEntries(match[1].split(';').map(part => part.split(':').map(side => side.trim())).filter(([name]) => name));
};
const geometry = rule => ['border-radius', 'padding', 'max-width', 'min-width'].map(name => rule[name]);

describe('Issue #140 Bot 回复消息气泡', () => {
  const messages = [
    { id: 'u1', role: 'user', text: '你好', createdAt: null },
    { id: 'a1', role: 'assistant', text: '第一条回复', createdAt: null },
    { id: 'g1', role: 'assistant', text: '群聊回复', speaker: { id: 'm1', name: '成员甲', avatar: { shape: 'star', color: 'blue' } }, createdAt: null },
  ];

  it('Bot 气泡与用户气泡的圆角、内边距与最大宽度一致，并保留左右位置区分', () => {
    const bot = bubbleRule('.bt-bubble');
    const user = bubbleRule('.bt-ububble');
    expect(geometry(bot)).toEqual(geometry(user));
    expect(bot).toMatchObject({ 'border-radius': '12px', padding: '8px 14px', 'max-width': 'calc(var(--bt-msg-w) * 100%)', 'min-width': '0' });
    expect(user).toMatchObject({ 'border-radius': '12px', padding: '8px 14px', 'max-width': 'calc(var(--bt-msg-w) * 100%)', 'min-width': '0' });
    expect(bot.background).toBe('var(--qb-color-chat-assistant-background)');
    expect(bot.color).toBe('var(--qb-color-chat-assistant-foreground)');
    expect(bot.border).toBe('1px solid var(--qb-color-border-subtle)');
    expect(user.background).toBe('var(--qb-color-chat-user-background)');
    expect(user.border).toBeUndefined();
    // Bot 左对齐、用户右对齐沿用冻结 chat.css 的排布规则。
    expect(appCss).toMatch(/\.bt-astack\s*\{[^}]*align-items:\s*flex-start/);
    expect(appCss).toMatch(/\.bt-urow\s*\{[^}]*align-items:\s*flex-end/);
  });

  it('群聊发言者头栏不会让 Bot 气泡顶角或底角被缩减为 6px', () => {
    const first = bubbleRule('.bt-msg:not(:first-child) > .bt-msg-line > .bt-bubble,\n.bt-msg:not(:last-child) > .bt-msg-line > .bt-bubble');
    expect(first['border-radius']).toBe('12px');
    expect(appCss).not.toMatch(/\.bt-bubble\s*\{[^}]*border-radius:\s*0/);
  });

  it('窄屏下双方气泡同为 88% 最大宽度，不铺满整行', () => {
    const narrow = appCss.slice(appCss.indexOf('@media (max-width: 768px)'));
    expect(narrow).toContain('.bt-bubble, .bt-ububble { max-width: 88%; }');
    expect(narrow).not.toContain('.bt-bubble { max-width: 100%; }');
  });

  it('气泡内代码区使用画布底色与细描边，与气泡底色保持层次', () => {
    expect(bubbleRule('.bt-bubble .md-code pre')).toMatchObject({ background: 'var(--qb-color-surface-canvas)', border: '1px solid var(--qb-color-border-subtle)' });
    expect(bubbleRule('.bt-bubble .md_markdown :not(pre) > code').background).toBe('color-mix(in srgb, var(--qb-color-text-primary) 7%, transparent)');
    expect(appCss).toContain('.md_markdown pre { white-space: pre; overflow-wrap: normal; }');
  });

  it('每条回复由独立气泡包裹：Bot 在左、用户在右，群聊头栏位于气泡之外', () => {
    render(<MessageList messages={messages} />);
    const bot = screen.getByRole('log').querySelector('[data-message-id="a1"]');
    expect(bot.matches('.bt-astack')).toBe(true);
    expect(bot.querySelector(':scope > .bt-msg > .bt-msg-line > .bt-bubble > .md_markdown')?.textContent).toBe('第一条回复');
    expect(bot.querySelector('.bt-ububble')).toBeNull();

    const user = screen.getByRole('log').querySelector('[data-message-id="u1"]');
    expect(user.matches('.bt-urow')).toBe(true);
    expect(user.querySelector(':scope > .bt-ububble > .md_markdown')?.textContent).toBe('你好');
    expect(user.querySelector('.bt-bubble')).toBeNull();

    const group = screen.getByRole('log').querySelector('[data-message-id="g1"][data-speaker="member"]');
    const line = group.querySelector(':scope > .bt-msg > .bt-msg-line');
    expect(group.firstElementChild.matches('.qb-speaker')).toBe(true);
    expect(group.lastElementChild.matches('.bt-msg')).toBe(true);
    // 头栏占位使 .bt-msg 命中 :not(:first-child)（冻结样式的 6px 顶角规则随之生效），由 12px 覆写规则兜底。
    expect(line.parentElement.matches('.bt-msg:not(:first-child)')).toBe(true);
    expect(line.matches('.bt-msg:not(:first-child) > .bt-msg-line')).toBe(true);
  });

  it('每条回复的 .bt-msg 都是各自 .bt-astack 的独立子树，带发言者头栏时才命中首角缩减选择器', () => {
    render(<MessageList messages={[messages[1], { ...messages[1], id: 'a2', text: '第二条回复' }, messages[2]]} />);
    const rows = [...screen.getByRole('log').querySelectorAll('.bt-astack > .bt-msg')];
    expect(rows).toHaveLength(3);
    // 单聊：.bt-msg 是唯一子节点，冻结样式的 6px 首角/尾角规则均不命中。
    // 群聊：头栏在前使 :not(:first-child) 命中，由 styles.css 的 12px 覆写规则抵消；
    // :not(:last-child) 规则当前 DOM 不会命中，覆写仅作防御性保证。
    expect(rows.map(row => row.matches('.bt-msg:not(:first-child)'))).toEqual([false, false, true]);
    expect(rows.map(row => row.matches('.bt-msg:not(:last-child)'))).toEqual([false, false, false]);
    expect(rows.map(row => row.matches('.bt-msg:has(> .bt-msg-line:only-child > .bt-bubble:only-child)'))).toEqual([true, true, true]);
    const bubbling = rows.filter(row => row.querySelector('.bt-msg:not(:first-child) > .bt-msg-line > .bt-bubble'));
    expect(bubbling.map(row => row.parentElement.dataset.messageId)).toEqual(['g1']);
  });

  it('长回复的段落、列表、引用、超长字符串与围栏代码全部位于同一个气泡内', () => {
    const long = 'x'.repeat(2000);
    const text = ['# 标题', '', `超长字符串 ${long}`, '', '- 项目一', '- 项目二', '', '> 引用', '', '```js', `const line = "${long}";`, '```'].join('\n');
    const { container } = render(<MessageList messages={[{ id: 'long', role: 'assistant', text, createdAt: null }]} />);
    const bubbles = container.querySelectorAll('[data-message-id="long"] .bt-bubble');
    expect(bubbles).toHaveLength(1);
    const bubble = bubbles[0];
    expect(bubble.querySelector('h1, ul, ol, blockquote')).not.toBeNull();
    expect(bubble.querySelector('p').textContent).toBe(`超长字符串 ${long}`);
    expect(bubble.querySelector('.md-code pre code').textContent).toBe(`const line = "${long}";`);
    // 流内所有正文与代码节点都必须落在气泡内，没有内容溢出到气泡之外。
    const content = container.querySelectorAll('.dsb-flow h1, .dsb-flow p, .dsb-flow li, .dsb-flow blockquote, .dsb-flow pre');
    expect(content.length).toBeGreaterThan(4);
    expect([...content].every(node => bubble.contains(node))).toBe(true);
  });

  it('流式占位、增量内容与打断提示都在气泡内，空打断消息不渲染空气泡', () => {
    const { rerender } = render(<MessageList messages={[{ id: 's', role: 'assistant', text: '', streaming: true }]} />);
    let bubble = screen.getByRole('log').querySelector('[data-message-id="s"] .bt-bubble');
    expect(bubble.getAttribute('aria-busy')).toBe('true');
    expect(bubble.textContent).toBe('正在生成…');
    rerender(<MessageList messages={[{ id: 's', role: 'assistant', text: '已生成的片段', streaming: true, interrupted: true }]} />);
    bubble = screen.getByRole('log').querySelector('[data-message-id="s"] .bt-bubble');
    expect(bubble.getAttribute('aria-busy')).toBe('true');
    expect(bubble.querySelector('.md_markdown').textContent).toBe('已生成的片段');
    expect(bubble.querySelector('.qb-interrupted').textContent).toBe('已打断（未确认完整消息）');
    rerender(<MessageList messages={[{ id: 's', role: 'assistant', text: '', streaming: false, interrupted: true }]} />);
    expect(screen.getByRole('log').querySelector('.bt-bubble')).toBeNull();
  });
});
