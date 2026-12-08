jest.mock('expo-crypto', () => ({ randomUUID: () => '11111111-1111-4111-8111-111111111111' }));

import { BusinessOwner } from '../business/owner';
import type { ConfigState } from '../business/types';

const config = (revision: string, configured = true): ConfigState => ({
  configured, revision, sync: { status: configured ? 'ok' : 'none', lastSyncedAt: null },
});

function setup() {
  const execute = jest.fn();
  const subscribe = jest.fn();
  const shutdown = jest.fn().mockResolvedValue(undefined);
  const owner = new BusinessOwner({ execute, subscribe, shutdown } as never);
  return { owner, execute, subscribe, shutdown };
}

describe('mobile business owner', () => {
  test('init adopts the restored config and notifies listeners', async () => {
    const { owner, execute } = setup();
    execute.mockResolvedValueOnce({ data: config('r1'), revision: 'r1' });
    const listener = jest.fn();
    owner.onConfig(listener);
    await expect(owner.init()).resolves.toMatchObject({ revision: 'r1', configured: true });
    expect(execute).toHaveBeenCalledWith('getConfig');
    expect(listener).toHaveBeenCalledWith(config('r1'));
  });

  test('business calls send the active revision', async () => {
    const { owner, execute } = setup();
    execute.mockResolvedValueOnce({ data: config('r1'), revision: 'r1' });
    await owner.init();
    execute.mockResolvedValueOnce({ data: { items: [], nextPage: null }, revision: 'r1' });
    await owner.listBots('page-2');
    expect(execute).toHaveBeenLastCalledWith('listBots', { page: 'page-2' }, { revision: 'r1' });
  });

  test('listBots passes through the optional preview field untouched', async () => {
    const { owner, execute } = setup();
    execute.mockResolvedValueOnce({ data: config('r1'), revision: 'r1' });
    await owner.init();
    const page = { items: [
      { id: 'agent_1', name: '已聊', avatar: { shape: 'star', color: 'blue' }, group: null, preview: '从一个小目标开始。' },
      { id: 'agent_2', name: '未聊', avatar: { shape: 'bunny', color: 'orange' }, group: null },
    ], nextPage: null };
    execute.mockResolvedValueOnce({ data: page, revision: 'r1' });
    await expect(owner.listBots()).resolves.toMatchObject({ data: page });
  });

  test('configure adopts the new revision and aborts the running subscription', async () => {
    const { owner, execute, subscribe } = setup();
    execute.mockResolvedValueOnce({ data: config('r1'), revision: 'r1' });
    await owner.init();
    let signal: AbortSignal | undefined;
    subscribe.mockImplementation((_id: string, options: { signal: AbortSignal }) => {
      signal = options.signal;
      return new Promise<void>(resolve => options.signal.addEventListener('abort', () => resolve(), { once: true }));
    });
    const running = owner.subscribeSession('session-1', null, { onEvent: () => undefined }).catch(() => undefined);
    execute.mockResolvedValueOnce({ data: config('r2'), revision: 'r2' });
    await owner.configure('pat-only-in-memory');
    expect(owner.configState?.revision).toBe('r2');
    expect(signal?.aborted).toBe(true);
    await running;
  });

  test('config change or PAT rejection reconciles once and rethrows the safe error', async () => {
    const { owner, execute } = setup();
    execute.mockResolvedValueOnce({ data: config('r1'), revision: 'r1' });
    await owner.init();
    execute.mockRejectedValueOnce(Object.assign(new Error('changed'), { code: 'CONFIG_CHANGED' }));
    execute.mockResolvedValueOnce({ data: config('r2', false), revision: 'r2' });
    await expect(owner.listBots()).rejects.toMatchObject({ code: 'CONFIG_CHANGED' });
    expect(owner.configState).toMatchObject({ revision: 'r2', configured: false });
  });

  test('subscription events stop flowing once its revision is replaced', async () => {
    const { owner, execute, subscribe } = setup();
    execute.mockResolvedValueOnce({ data: config('r1'), revision: 'r1' });
    await owner.init();
    let received = 0;
    subscribe.mockImplementation((_id: string, options: {
      signal: AbortSignal; onEvent: (frame: unknown) => void;
    }) => {
      options.onEvent({ event: { type: 'ready', sessionId: 's' }, frameId: null });
      received++;
      return new Promise<void>(resolve => options.signal.addEventListener('abort', () => {
        options.onEvent({ event: { type: 'ready', sessionId: 's' }, frameId: null });
        resolve();
      }, { once: true }));
    });
    const running = owner.subscribeSession('s', null, { onEvent: () => undefined }).catch(() => undefined);
    expect(received).toBe(1);
    execute.mockResolvedValueOnce({ data: config('r2'), revision: 'r2' });
    await owner.configure('other-pat');
    await running;
    expect(received).toBe(1);
  });
});