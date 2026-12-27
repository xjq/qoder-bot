import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CreateBotDialog } from '../components/CreateBotDialog.jsx';
import { MoveBotDialog } from '../components/MoveBotDialog.jsx';
import { ErrorBoundary } from '../components/ErrorBoundary.jsx';
import { makeAttachment } from '../attachments.js';
import { apiRequest } from '../api.js';

vi.mock('../api.js', () => ({ apiRequest: vi.fn() }));

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'a.png', { type: 'image/png' });

// 模拟公网 HTTP 非安全上下文：crypto.randomUUID 不可用，getRandomValues 仍可用
beforeEach(() => {
  const real = globalThis.crypto;
  vi.stubGlobal('crypto', { getRandomValues: array => real.getRandomValues(array) });
});
afterEach(() => vi.unstubAllGlobals());

describe('非安全上下文下的浏览器侧 UUID 调用点', () => {
  it('新建 Bot 弹窗可挂载并提交合法 operationId，不再整页崩溃', async () => {
    // The catalog read is answered separately; only the creation POST is inspected here.
    apiRequest.mockImplementation(path => Promise.resolve(path === '/api/models'
      ? { items: [{ id: 'model-qwen', displayName: 'Qwen4-Max', contextWindow: 1000000 }], defaultModelId: 'model-qwen' }
      : { bot: { id: 'bot-1', name: '测试' }, cacheWarning: null }));
    const created = vi.fn();
    render(<CreateBotDialog revision="r" onCreated={created} onClose={vi.fn()} template="TEST ONLY {{name}}" />);
    expect(screen.getByRole('dialog', { name: '新建 Bot' })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Bot名字'), '测试助手');
    await userEvent.click(screen.getByRole('button', { name: '创建', exact: true }));
    expect(apiRequest).toHaveBeenCalledWith('/api/bots', expect.objectContaining({ method: 'POST' }));
    const body = apiRequest.mock.calls.find(call => call[0] === '/api/bots')[1].body;
    expect(body.operationId).toMatch(UUID_V4);
    expect(created).toHaveBeenCalled();
  });

  it('创建新分组提交时生成合法分组 ID', async () => {
    const onMove = vi.fn();
    const bot = { id: 'bot-1', name: '测试', group: null };
    render(<MoveBotDialog bot={bot} groups={[]} onMove={onMove} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: '创建新分组…' }));
    await userEvent.type(screen.getByLabelText('分组名称'), '工作');
    await userEvent.click(screen.getByRole('button', { name: '创建并移入' }));
    expect(onMove).toHaveBeenCalledWith(bot, expect.objectContaining({ name: '工作' }));
    expect(onMove.mock.calls[0][1].id).toMatch(UUID_V4);
  });

  it('添加附件生成合法附件 ID', () => {
    const attachment = makeAttachment(png);
    expect(attachment.id).toMatch(UUID_V4);
    expect(attachment.kind).toBe('image');
  });
});

describe('顶层错误边界', () => {
  function Boom() { throw new Error('render crash'); }

  it('子组件渲染异常时降级提示而非清空整页', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { container } = render(<ErrorBoundary><Boom /></ErrorBoundary>);
    expect(container.innerHTML).not.toBe('');
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '刷新页面' })).toBeInTheDocument();
    spy.mockRestore();
  });

  it('正常子组件原样渲染', () => {
    render(<ErrorBoundary><p>正常内容</p></ErrorBoundary>);
    expect(screen.getByText('正常内容')).toBeInTheDocument();
  });
});