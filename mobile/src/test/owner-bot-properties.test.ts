// Issue #127: the business owner passes the single-chat Bot model and routine operations to the
// shared core with their exact inputs, and a locally cancelled read is not a configuration change.
jest.mock('expo-crypto', () => ({ randomUUID: () => '11111111-1111-4111-8111-111111111111' }));

import { BusinessOwner } from '../business/owner';

const envelope = <T,>(data: T) => ({ data, revision: 'r1' });

async function configured() {
  const execute = jest.fn().mockResolvedValue({ data: { configured: true, revision: 'r1', sync: { status: 'ok', lastSyncedAt: null } }, revision: 'r1' });
  const owner = new BusinessOwner({ execute, subscribe: jest.fn(), shutdown: jest.fn().mockResolvedValue(undefined) } as never);
  await owner.init();
  execute.mockClear();
  return { owner, execute };
}

describe('mobile business owner: Bot model and routines', () => {
  test('the seven operations send their fixed inputs with the active revision', async () => {
    const { owner, execute } = await configured();
    const table: [string, () => Promise<unknown>, string, Record<string, unknown>][] = [
      ['getBotModel', () => owner.getBotModel('bot-1'), 'getBotModel', { botId: 'bot-1' }],
      ['updateBotModel', () => owner.updateBotModel('bot-1', 'mode-a'), 'updateBotModel', { botId: 'bot-1', modelId: 'mode-a' }],
      ['checkBotModel', () => owner.checkBotModel('bot-1', 'mode-a'), 'checkBotModel', { botId: 'bot-1', modelId: 'mode-a' }],
      ['listRoutines', () => owner.listRoutines('bot-1'), 'listRoutines', { botId: 'bot-1' }],
      ['listRoutines (page)', () => owner.listRoutines('bot-1', 'p2'), 'listRoutines', { botId: 'bot-1', page: 'p2' }],
      ['pauseRoutine', () => owner.pauseRoutine('bot-1', 'r1'), 'pauseRoutine', { botId: 'bot-1', routineId: 'r1' }],
      ['resumeRoutine', () => owner.resumeRoutine('bot-1', 'r1'), 'resumeRoutine', { botId: 'bot-1', routineId: 'r1' }],
      ['checkRoutine', () => owner.checkRoutine('bot-1', 'r1', { operation: 'pause' }), 'checkRoutine', { botId: 'bot-1', routineId: 'r1', operation: 'pause' }],
    ];
    for (const [name, call, method, input] of table) {
      execute.mockResolvedValueOnce(envelope({ value: name }));
      await expect(call()).resolves.toMatchObject({ data: { value: name } });
      expect(execute).toHaveBeenLastCalledWith(method, input, { revision: 'r1' });
    }
  });

  test('reads carry the caller signal; writes never do', async () => {
    const { owner, execute } = await configured();
    const controller = new AbortController();
    await owner.listModels({ signal: controller.signal });
    await owner.getBotModel('bot-1', { signal: controller.signal });
    await owner.listRoutines('bot-1', undefined, { signal: controller.signal });
    for (const [index, method] of ['listModels', 'getBotModel', 'listRoutines'].entries()) {
      expect(execute.mock.calls[index][0]).toBe(method);
      expect(execute.mock.calls[index][2]).toEqual({ revision: 'r1', signal: controller.signal });
    }
    await owner.updateBotModel('bot-1', 'mode-a');
    await owner.pauseRoutine('bot-1', 'r1');
    await owner.resumeRoutine('bot-1', 'r1');
    expect(execute.mock.calls.slice(3).every(call => call[2] === undefined || Object.keys(call[2]).join() === 'revision')).toBe(true);
  });

  test('a locally cancelled read is not a configuration change and starts no reconcile', async () => {
    const { owner, execute } = await configured();
    const controller = new AbortController();
    execute.mockImplementation(async () => { controller.abort(); throw Object.assign(new Error('cancelled'), { code: 'CONFIG_CHANGED' }); });
    await expect(owner.getBotModel('bot-1', { signal: controller.signal })).rejects.toMatchObject({ code: 'CONFIG_CHANGED' });
    await expect(owner.listRoutines('bot-1', undefined, { signal: controller.signal })).rejects.toMatchObject({ code: 'CONFIG_CHANGED' });
    // Only the two rejected reads ran: getConfig was never called again, and the revision stands.
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute.mock.calls.every(call => call[0] !== 'getConfig')).toBe(true);
    expect(owner.configState?.revision).toBe('r1');
  });

  test('a real configuration change on a model read reconciles once and rethrows', async () => {
    const { owner, execute } = await configured();
    execute.mockRejectedValueOnce(Object.assign(new Error('changed'), { code: 'CONFIG_CHANGED' }));
    execute.mockResolvedValueOnce({ data: { configured: false, revision: 'r2', sync: { status: 'none', lastSyncedAt: null } }, revision: 'r2' });
    await expect(owner.getBotModel('bot-1')).rejects.toMatchObject({ code: 'CONFIG_CHANGED' });
    expect(owner.configState).toMatchObject({ revision: 'r2', configured: false });
  });
});
