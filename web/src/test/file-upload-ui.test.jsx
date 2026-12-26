import { act, renderHook, waitFor, render, screen, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Composer } from '../components/Composer.jsx';
import { useChatSession } from '../useChatSession.js';
import { makeAttachment } from '../attachments.js';

test('输入框左侧加号按钮展开弹出菜单并触发添加附件，chip 渲染与移除', () => {
  const attachment = { id: 'a1', kind: 'file', name: 'n.md', size: 4, previewUrl: null, error: null };
  const onRemoveAttachment = vi.fn();
  const { container } = render(<Composer draft="" onDraft={() => {}} onSend={() => {}} onCancel={() => {}} ready busy={false} canceling={false}
    attachments={[attachment]} onAttach={() => {}} onRemoveAttachment={onRemoveAttachment} attachError={null} />);
  const card = container.querySelector('[data-composer-card]');
  const trigger = card.querySelector('.qb-attach-btn');
  expect(trigger).not.toBe(null);
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('menu', { name: '输入操作' })).toBe(null);

  fireEvent.click(trigger);
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  const menu = screen.getByRole('menu', { name: '输入操作' });
  const item = screen.getByRole('menuitem', { name: '添加附件' });
  expect(menu.contains(item)).toBe(true);

  const fileInput = container.querySelector('input[type="file"]');
  const clickSpy = vi.spyOn(fileInput, 'click').mockImplementation(() => {});
  fireEvent.click(item);
  expect(clickSpy).toHaveBeenCalledOnce();
  expect(screen.queryByRole('menu', { name: '输入操作' })).toBe(null);

  fireEvent.click(trigger);
  expect(screen.getByRole('menu', { name: '输入操作' })).not.toBe(null);
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('menu', { name: '输入操作' })).toBe(null);

  fireEvent.click(trigger);
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole('menu', { name: '输入操作' })).toBe(null);

  expect(container.querySelector('.qb-attach-chip')).not.toBe(null);
  fireEvent.click(screen.getByLabelText('移除 n.md'));
  expect(onRemoveAttachment).toHaveBeenCalledWith('a1');
});

test('仅附件无文本可发送，错误附件禁发', () => {
  const attachment = { id: 'a1', kind: 'image', name: 'a.png', size: 4, previewUrl: null, error: null };
  const props = { draft: '', onDraft: () => {}, onSend: () => {}, onCancel: () => {}, ready: true, busy: false, canceling: false, attachments: [attachment], onAttach: () => {}, onRemoveAttachment: () => {}, attachError: null };
  const { rerender } = render(<Composer {...props} />);
  expect(screen.getByLabelText('发送').disabled).toBe(false);
  rerender(<Composer {...props} attachments={[{ ...attachment, error: 'FILE_TOO_LARGE' }]} />);
  expect(screen.getByLabelText('发送').disabled).toBe(true);
});

test('桌面模式附件入口可用', () => {
  vi.stubGlobal('qoderbot', {});
  const { container } = render(<Composer draft="" onDraft={() => {}} onSend={() => {}} onCancel={() => {}} ready busy={false} canceling={false}
    attachments={[]} onAttach={() => {}} onRemoveAttachment={() => {}} attachError={null} />);
  const trigger = container.querySelector('[data-composer-card] .qb-attach-btn');
  expect(trigger).not.toBe(null);
  fireEvent.click(trigger);
  expect(screen.getByRole('menuitem', { name: '添加附件' })).not.toBe(null);
  vi.unstubAllGlobals();
});

const session = { id: 's', botId: 'b', environmentId: 'env', status: 'idle', archived: false };
const frame = event => new TextEncoder().encode(`event: qoderbot\ndata: ${JSON.stringify({ sessionId: 's', ...event })}\n\n`);
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', 'X-QoderBot-Revision': 'r' } });
let requests, failSend;

beforeEach(() => {
  requests = []; failSend = false;
  vi.stubGlobal('fetch', async (url, options = {}) => {
    const path = new URL(url).pathname;
    requests.push({ path, options });
    if (path.endsWith('/stream')) return new Response(new ReadableStream({ start(controller) { controller.enqueue(frame({ type: 'ready' })); } }), { headers: { 'Content-Type': 'text/event-stream', 'X-QoderBot-Revision': 'r' } });
    if (options.method === 'POST') {
      if (failSend) throw new TypeError('network failure');
      const text = options.body instanceof FormData ? options.body.get('text') : JSON.parse(options.body).text;
      return json({ sessionId: 's', userMessage: { id: 'u', sessionId: 's', role: 'user', text, images: [], createdAt: null } }, 202);
    }
    if (path.endsWith('/messages')) return json({ items: [], nextPage: null, latestEventId: 'last', session, cache: { source: 'cloud', stale: false, syncedAt: null } });
    return json({ session });
  });
});
afterEach(() => vi.unstubAllGlobals());

test('send 用 FormData 携带附件，失败保留附件', async () => {
  const { result } = renderHook(() => useChatSession(session, 'r'));
  await waitFor(() => expect(result.current.connection).toBe('ready'));
  const attachment = makeAttachment(new File(['# hi'], 'n.md', { type: 'text/markdown' }));
  act(() => result.current.setAttachments([attachment]));
  act(() => result.current.setDraft('读文件'));
  await act(() => result.current.send());
  const post = requests.find(request => request.options.method === 'POST');
  expect(post.options.body).toBeInstanceOf(FormData);
  expect(post.options.body.get('text')).toBe('读文件');
  expect(post.options.body.get('file').name).toBe('n.md');
  expect(result.current.attachments).toEqual([]);
  expect(result.current.draft).toBe('');
});

test('发送失败保留草稿与附件', async () => {
  failSend = true;
  const { result } = renderHook(() => useChatSession(session, 'r'));
  await waitFor(() => expect(result.current.connection).toBe('ready'));
  const attachment = makeAttachment(new File(['# hi'], 'n.md', { type: 'text/markdown' }));
  act(() => result.current.setAttachments([attachment]));
  act(() => result.current.setDraft('读文件'));
  await act(() => result.current.send());
  expect(result.current.attachments.length).toBe(1);
  expect(result.current.draft).toBe('读文件');
});

test('纯附件无文本可发送', async () => {
  const { result } = renderHook(() => useChatSession(session, 'r'));
  await waitFor(() => expect(result.current.connection).toBe('ready'));
  act(() => result.current.setAttachments([makeAttachment(new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'a.png', { type: 'image/png' }))]));
  await act(() => result.current.send());
  const post = requests.find(request => request.options.method === 'POST');
  expect(post.options.body).toBeInstanceOf(FormData);
  expect(post.options.body.get('image').name).toBe('a.png');
});