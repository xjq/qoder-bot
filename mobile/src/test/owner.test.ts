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
    execute.mockResolvedValueOnce({ data: { items: [], nextPage: null, previews: {} }, revision: 'r1' });
    await expect(owner.listBots('page-2')).resolves.toMatchObject({ data: { items: [], nextPage: null, previews: {} }, revision: 'r1' });
    expect(execute).toHaveBeenLastCalledWith('listBots', { page: 'page-2' }, { revision: 'r1' });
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

// Issue #122: model catalog read-through and optional modelId on Bot creation.
describe('mobile business owner model catalog', () => {
  const catalog = { items: [{ id: 'qwen4max', displayName: 'Qwen4-Max', contextWindow: 1000000 }], defaultModelId: 'qwen4max' };

  test('listModels sends the active revision together with the caller signal', async () => {
    const { owner, execute } = setup();
    execute.mockResolvedValueOnce({ data: config('r1'), revision: 'r1' });
    await owner.init();
    execute.mockResolvedValueOnce({ data: catalog, revision: 'r1' });
    const controller = new AbortController();
    await expect(owner.listModels({ signal: controller.signal })).resolves.toMatchObject({ data: catalog, revision: 'r1' });
    expect(execute).toHaveBeenLastCalledWith('listModels', {}, { revision: 'r1', signal: controller.signal });
  });

  test('listModels before any configuration is known sends only the signal', async () => {
    const { owner, execute } = setup();
    execute.mockResolvedValueOnce({ data: catalog, revision: 'r1' });
    execute.mockResolvedValueOnce({ data: config('r1'), revision: 'r1' });
    execute.mockResolvedValueOnce({ data: catalog, revision: 'r1' });
    execute.mockResolvedValueOnce({ data: config('r1'), revision: 'r1' });
    const controller = new AbortController();
    await owner.listModels({ signal: controller.signal });
    await owner.listModels();
    await owner.reconcile();
    // Like every other call, a catalog read that learns a revision triggers a configuration sync,
    // and the next call sends that revision.
    expect(execute.mock.calls.map(call => call[0])).toEqual(['listModels', 'getConfig', 'listModels', 'getConfig']);
    expect(execute.mock.calls.filter(call => call[0] === 'listModels')).toEqual([
      ['listModels', {}, { signal: controller.signal }],
      ['listModels', {}, { revision: 'r1' }],
    ]);
  });

  test('a locally aborted listModels reports CONFIG_CHANGED without starting a reconcile', async () => {
    const { owner, execute } = setup();
    execute.mockResolvedValueOnce({ data: config('r1'), revision: 'r1' });
    await owner.init();
    execute.mockImplementationOnce((_method: string, _input: unknown, options: { signal: AbortSignal }) => new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(Object.assign(new Error('private abort detail'), { code: 'CONFIG_CHANGED' })), { once: true });
    }));
    const controller = new AbortController();
    const running = owner.listModels({ signal: controller.signal }).catch((error: unknown) => error);
    controller.abort();
    await expect(running).resolves.toMatchObject({ code: 'CONFIG_CHANGED' });
    // Exactly one runtime call: the catalog read. No getConfig followed it.
    expect(execute).toHaveBeenCalledTimes(2);
    expect(owner.configState).toMatchObject({ revision: 'r1' });
  });

  test.each(['CONFIG_CHANGED', 'PAT_INVALID'])('a real %s from listModels still reconciles once', async code => {
    const { owner, execute } = setup();
    execute.mockResolvedValueOnce({ data: config('r1'), revision: 'r1' });
    await owner.init();
    execute.mockRejectedValueOnce(Object.assign(new Error('changed'), { code }));
    execute.mockResolvedValueOnce({ data: config('r2', false), revision: 'r2' });
    await expect(owner.listModels()).rejects.toMatchObject({ code });
    expect(owner.configState).toMatchObject({ revision: 'r2', configured: false });
    expect(execute).toHaveBeenCalledTimes(3);
  });

  test('a CONFIG_CHANGED that arrives while the caller signal is intact still reconciles', async () => {
    const { owner, execute } = setup();
    execute.mockResolvedValueOnce({ data: config('r1'), revision: 'r1' });
    await owner.init();
    execute.mockRejectedValueOnce(Object.assign(new Error('changed'), { code: 'CONFIG_CHANGED' }));
    execute.mockResolvedValueOnce({ data: config('r2'), revision: 'r2' });
    const controller = new AbortController();
    await expect(owner.listModels({ signal: controller.signal })).rejects.toMatchObject({ code: 'CONFIG_CHANGED' });
    expect(owner.configState).toMatchObject({ revision: 'r2' });
  });

  test('createBot carries modelId only when one is given', async () => {
    const { owner, execute } = setup();
    execute.mockResolvedValueOnce({ data: config('r1'), revision: 'r1' });
    await owner.init();
    execute.mockResolvedValue({ data: { bot: { id: 'bot-1' }, session: {} }, revision: 'r1' });
    const avatar = { shape: 'star', color: 'blue' };
    await owner.createBot('助手', avatar, 'system', 'op-1');
    expect(execute).toHaveBeenLastCalledWith('createBot', { name: '助手', avatar, system: 'system', operationId: 'op-1' }, { revision: 'r1' });
    await owner.createBot('助手', avatar, 'system', 'op-2', 'mode-b');
    expect(execute).toHaveBeenLastCalledWith('createBot', { name: '助手', avatar, system: 'system', operationId: 'op-2', modelId: 'mode-b' }, { revision: 'r1' });
  });

  test('group Bot creation stays on the default model: no modelId in its input', async () => {
    const { owner, execute } = setup();
    execute.mockResolvedValue({ data: { bot: { id: 'group-1' } }, revision: 'r1' });
    await owner.createGroupBot('研发群', ['bot-1'], 'op-3');
    // Issue #136: a group Bot is created without an avatar; its mark is the members' collage.
    for (const [method, input] of execute.mock.calls.filter(call => call[0] === 'createGroupBot')) {
      expect(method).toBe('createGroupBot');
      expect(input).not.toHaveProperty('avatar');
      expect(input).not.toHaveProperty('modelId');
    }
    expect(execute.mock.calls.filter(call => call[0] === 'createGroupBot')).toEqual([
      ['createGroupBot', { name: '研发群', members: ['bot-1'], operationId: 'op-3' }, {}],
    ]);
  });
});
