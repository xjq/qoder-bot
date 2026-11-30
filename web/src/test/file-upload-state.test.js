import { test, expect, vi } from 'vitest';
import { chatReducer, initialChatState } from '../chat-state.js';
import { apiRequest } from '../api.js';

test('attachments.changed 与 send.accepted 清空附件', () => {
  const attachment = { id: 'a1', kind: 'image', name: 'a.png' };
  let state = chatReducer(initialChatState, { type: 'attachments.changed', attachments: [attachment] });
  expect(state.attachments).toEqual([attachment]);
  state = chatReducer({ ...state, draft: '看图' }, { type: 'send.accepted', message: { id: 'evt_1', role: 'user', text: '看图', images: [] }, draft: '看图' });
  expect(state.attachments).toEqual([]);
  expect(state.draft).toBe('');
});

test('send.failed 保留附件', () => {
  const attachment = { id: 'a1', kind: 'file', name: 'n.md' };
  let state = chatReducer(initialChatState, { type: 'attachments.changed', attachments: [attachment] });
  state = chatReducer(state, { type: 'send.failed', unknown: false, error: { code: 'CLOUD_ERROR' } });
  expect(state.attachments).toEqual([attachment]);
});

test('upsert 保留已知 image data，不被 SSE null 覆盖', () => {
  const withData = { id: 'evt_1', sessionId: 's', role: 'user', text: '', createdAt: null, images: [{ mediaType: 'image/png', sizeBytes: 68, data: 'AA==' }] };
  const fromSse = { ...withData, images: [{ mediaType: 'image/png', sizeBytes: 68, data: null }] };
  let state = chatReducer(initialChatState, { type: 'stream.event', payload: { event: { type: 'message.complete', message: withData }, frameId: 'evt_1' } });
  state = chatReducer(state, { type: 'stream.event', payload: { event: { type: 'message.complete', message: fromSse }, frameId: 'evt_2' } });
  expect(state.messages.find(m => m.id === 'evt_1').images[0].data).toBe('AA==');
});

test('cancel.confirmed 保留纯图片临时消息', () => {
  const imageOnly = { id: 'evt_t', sessionId: 's', role: 'assistant', text: '', createdAt: null, images: [{ mediaType: 'image/png', sizeBytes: 1, data: null }], streaming: true };
  let state = { ...initialChatState, messages: [imageOnly], cancelHttp: true, anchors: { evt_t: 'evt_0' }, hasAnchor: true, recoveryAnchor: 'evt_0' };
  state = chatReducer(state, { type: 'cancel.confirmed', status: 'idle' });
  expect(state.messages.length).toBe(1);
  expect(state.messages[0].interrupted).toBe(true);
});

test('apiRequest FormData 直传且不设 Content-Type', async () => {
  let seen;
  vi.stubGlobal('fetch', async (url, init) => {
    seen = { url, init };
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  const form = new FormData();
  form.append('text', '你好');
  const result = await apiRequest('/api/sessions/s1/messages', { method: 'POST', body: form });
  expect(result.ok).toBe(true);
  expect(seen.init.body).toBe(form);
  expect(seen.init.headers.get('Content-Type')).toBe(null);
  expect(seen.init.headers.get('X-QoderBot-Client')).toBe('web');
  vi.unstubAllGlobals();
});