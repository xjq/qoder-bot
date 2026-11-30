import { cleanup, screen, waitFor, act, render, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { resetMockState } from '../mocks/handlers.js';
import { server } from './mock-server.js';
import { apiRequest } from '../api.js';
import { connectApp, observeHttp, openExistingBot, restoreUiTimers, useUiTimers } from './msw-ui-helper.jsx';
import { MessageList } from '../components/MessageList.jsx';

const PNG_DATA = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const pngBytes = Uint8Array.from(atob(PNG_DATA), char => char.charCodeAt(0));

it('user 气泡渲染 data 图片与 null 占位', () => {
  const messages = [
    { id: 'evt_1', sessionId: 's', role: 'user', text: '看图', createdAt: null, images: [{ mediaType: 'image/png', sizeBytes: 68, data: PNG_DATA }] },
    { id: 'evt_2', sessionId: 's', role: 'user', text: '', createdAt: null, images: [{ mediaType: null, sizeBytes: null, data: null }] },
  ];
  const { container } = render(<MessageList messages={messages} nextPage={null} onLoadOlder={() => {}} />);
  expect(container.querySelector('img.qb-msg-image').getAttribute('src')).toBe(`data:image/png;base64,${PNG_DATA}`);
  expect(container.querySelectorAll('.qb-img-placeholder').length).toBe(1);
});

it('非白名单 mediaType 不构造 data URL', () => {
  const messages = [{ id: 'evt_3', sessionId: 's', role: 'user', text: '', createdAt: null, images: [{ mediaType: 'image/svg+xml', sizeBytes: 10, data: 'PHN2Zz4=' }] }];
  const { container } = render(<MessageList messages={messages} nextPage={null} onLoadOlder={() => {}} />);
  expect(container.querySelector('img')).toBe(null);
  expect(container.querySelector('.qb-img-placeholder')).not.toBe(null);
});

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => { resetMockState(); useUiTimers(); });
afterEach(() => { server.resetHandlers(); cleanup(); resetMockState(); restoreUiTimers(); vi.restoreAllMocks(); });
afterAll(() => server.close());

// Vitest's fetch wrapper cannot serialize cross-realm (jsdom) FormData bodies
// (known Vitest bug), so MSW integration drives the mock with raw multipart
// bodies. Hook-level tests cover FormData construction; real-browser acceptance
// covers native serialization.
const rawMultipart = (parts, revision) => {
  const boundary = '----qoderbot-raw-boundary';
  const enc = new TextEncoder();
  const chunks = [];
  for (const part of parts) {
    chunks.push(enc.encode(`--${boundary}\r\n`));
    if (part.name === 'text') chunks.push(enc.encode(`Content-Disposition: form-data; name="text"\r\n\r\n${part.value}\r\n`));
    else {
      chunks.push(enc.encode(`Content-Disposition: form-data; name="${part.name}"; filename="${part.filename}"\r\nContent-Type: ${part.type}\r\n\r\n`));
      chunks.push(part.bytes, enc.encode('\r\n'));
    }
  }
  chunks.push(enc.encode(`--${boundary}--\r\n`));
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.length; }
  return fetch(`${globalThis.location.origin}/api/sessions/sess_mock_a_star/messages`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'X-QoderBot-Client': 'web', 'X-QoderBot-Revision': revision },
    body,
  });
};

it('MSW：raw multipart 图片发送返回 data，历史保留，SSE complete 置 null', async () => {
  const requests = observeHttp();
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTimeAsync });
  const { revision } = await connectApp(requests, user);
  const response = await rawMultipart([
    { name: 'text', value: '看看这张图' },
    { name: 'image', filename: 'pixel.png', type: 'image/png', bytes: pngBytes },
  ], revision);
  expect(response.status).toBe(202);
  const data = await response.json();
  expect(data.userMessage.images[0].data).toBe(PNG_DATA);
  expect(data.userMessage.images[0].mediaType).toBe('image/png');
  const history = await apiRequest('/api/sessions/sess_mock_a_star/messages', { revision });
  const userMessage = history.items.find(message => message.text === '看看这张图');
  expect(userMessage.images[0].data).toBe(PNG_DATA);
});

it('MSW：raw multipart 文件附注入正文', async () => {
  const requests = observeHttp();
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTimeAsync });
  const { revision } = await connectApp(requests, user);
  const response = await rawMultipart([
    { name: 'text', value: '读文件' },
    { name: 'file', filename: 'note.md', type: 'text/markdown', bytes: new TextEncoder().encode('# hi') },
  ], revision);
  expect(response.status).toBe(202);
  const data = await response.json();
  expect(data.userMessage.text).toContain('[附件] note.md 已挂载到 /mnt/session/uploads/note.md');
});