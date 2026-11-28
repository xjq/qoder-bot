import { setupWorker } from 'msw/browser';
import { handlers } from './handlers.js';

let startup;

export async function startMocks() {
  if (!import.meta.env.DEV || import.meta.env.MODE !== 'mock') return;
  if (!startup) {
    const worker = setupWorker(...handlers);
    startup = worker.start({
      quiet: true,
      serviceWorker: { url: '/mockServiceWorker.js' },
      onUnhandledRequest(request) {
        if (new URL(request.url).pathname.startsWith('/api/')) {
          throw new Error('Unhandled local mock API request');
        }
      },
    }).catch((error) => {
      startup = undefined;
      throw error;
    });
  }
  await startup;
}
