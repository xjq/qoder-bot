import { configure, getConfig, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import App from '../App.jsx';

let restoreAsyncWrapper;
export function useUiTimers() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const { asyncWrapper } = getConfig();
  restoreAsyncWrapper = () => configure({ asyncWrapper });
  // RTL only auto-drains fake timers when Jest is present. Drain zero-time work
  // under Vitest too, without advancing reply/cancel deadlines during queries.
  configure({ asyncWrapper: async callback => {
    const previous = globalThis.IS_REACT_ACT_ENVIRONMENT;
    globalThis.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      const result = await callback();
      await vi.advanceTimersByTimeAsync(0);
      return result;
    } finally { globalThis.IS_REACT_ACT_ENVIRONMENT = previous; }
  } });
}

export function restoreUiTimers() {
  restoreAsyncWrapper?.();
  vi.useRealTimers();
}

// Observe the intercepted fetch without replacing MSW's responses or stream.
export function observeHttp() {
  const interceptedFetch = globalThis.fetch;
  const requests = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options = {}) => {
    const entry = {
      path: new URL(url).pathname,
      method: options.method || 'GET',
      revision: new Headers(options.headers).get('X-QoderBot-Revision'),
      body: options.body instanceof FormData ? { formData: true } : typeof options.body === 'string' ? JSON.parse(options.body) : options.body ? { raw: true } : undefined,
      signal: options.signal,
    };
    requests.push(entry);
    const response = await interceptedFetch(url, options);
    entry.status = response.status;
    entry.responseRevision = response.headers.get('X-QoderBot-Revision');
    if (response.headers.get('Content-Type')?.includes('application/json')) {
      entry.data = await response.clone().json();
    }
    return response;
  });
  return requests;
}

export async function connectApp(requests, user) {
  render(<App />);
  await user.type(await screen.findByLabelText('Qoder PAT'), 'demo-pat-a');
  await user.click(screen.getByRole('button', { name: '连接' }));
  await screen.findAllByRole('button', { name: /打开 Bot/ });
  const config = requests.find(request => request.path === '/api/config' && request.method === 'POST');
  const list = requests.find(request => request.path === '/api/bots' && request.method === 'GET');
  return { bots: list.data.items, revision: config.data.revision };
}

export async function openExistingBot(bot, requests, user) {
  await user.click(screen.getByRole('button', { name: `打开 Bot ${bot.name}` }));
  const input = await screen.findByRole('textbox', { name: '消息' });
  await waitFor(() => {
    if (input.disabled) throw new Error('Waiting for the existing session to be ready');
  });
  const { session } = requests.find(request => request.path === `/api/bots/${encodeURIComponent(bot.id)}/session`).data;
  const path = `/api/sessions/${encodeURIComponent(session.id)}`;
  return {
    input, session, path,
    history: requests.find(request => request.path === `${path}/messages` && request.method === 'GET').data.items,
    stream: requests.find(request => request.path === `${path}/stream`),
  };
}
