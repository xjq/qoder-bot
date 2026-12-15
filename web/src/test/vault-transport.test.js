import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '../api.js';

afterEach(() => vi.unstubAllGlobals());

const vaultRoutes = [
  ['/api/vaults', 'GET', undefined, 'listVaults', {}],
  ['/api/vaults?page=next%2Bpage', 'GET', undefined, 'listVaults', { page: 'next+page' }],
  ['/api/vaults/v/entries', 'GET', undefined, 'listVaultAuthEntries', { vaultId: 'v' }],
  ['/api/vaults/v/entries?page=p2', 'GET', undefined, 'listVaultAuthEntries', { vaultId: 'v', page: 'p2' }],
  ['/api/bots/b/vaults', 'POST', { vaultIds: ['v1', 'v2'] }, 'updateBotVaults', { botId: 'b', vaultIds: ['v1', 'v2'] }],
  ['/api/bots/b/vaults', 'POST', { vaultIds: [] }, 'updateBotVaults', { botId: 'b', vaultIds: [] }],
  ['/api/bots/b/vaults/check', 'POST', { vaultIds: ['v1'] }, 'checkBotVaults', { botId: 'b', vaultIds: ['v1'] }],
];

describe('C181 桌面受限桥 Vault 传输（v19 纯加法映射）', () => {
  it.each(vaultRoutes)('桌面 %s %s 只调用固定 Vault 业务入口，不回退 HTTP', async (path, method, body, operation, input) => {
    const call = vi.fn(async () => ({ ok: true, data: { value: 'confirmed' }, revision: 'r' }));
    const fetch = vi.fn(() => { throw new Error('不得访问 HTTP BFF'); });
    vi.stubGlobal('qoderbot', { [operation]: call });
    vi.stubGlobal('fetch', fetch);
    expect(await apiRequest(path, { method, body, revision: 'r' })).toEqual({ value: 'confirmed' });
    expect(call).toHaveBeenCalledWith(input, { requestId: expect.any(String), revision: 'r' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('缺少 Vault 桥方法时失败关闭，绝不回退 HTTP', async () => {
    const fetch = vi.fn(() => { throw new Error('不得访问 HTTP BFF'); });
    vi.stubGlobal('qoderbot', {});
    vi.stubGlobal('fetch', fetch);
    await expect(apiRequest('/api/vaults', { revision: 'r' })).rejects.toMatchObject({ code: 'CLOUD_ERROR' });
    await expect(apiRequest('/api/vaults/v/entries', { revision: 'r' })).rejects.toMatchObject({ code: 'CLOUD_ERROR' });
    await expect(apiRequest('/api/bots/b/vaults', { method: 'POST', body: { vaultIds: [] }, revision: 'r' })).rejects.toMatchObject({ code: 'CLOUD_ERROR' });
    await expect(apiRequest('/api/bots/b/vaults/check', { method: 'POST', body: { vaultIds: [] }, revision: 'r' })).rejects.toMatchObject({ code: 'CLOUD_ERROR' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('未知 Vault 子路径与非法查询参数仍失败关闭', async () => {
    const fetch = vi.fn(() => { throw new Error('不得访问 HTTP BFF'); });
    vi.stubGlobal('qoderbot', {});
    vi.stubGlobal('fetch', fetch);
    await expect(apiRequest('/api/vaults/v/unknown', { revision: 'r' })).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
    await expect(apiRequest('/api/vaults?cursor=x', { revision: 'r' })).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
    await expect(apiRequest('/api/bots/b/vaults', { method: 'POST', body: { vaultIds: [], botId: 'other' }, revision: 'r' })).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('Vault 错误码脱敏且未知结果不可重试', async () => {
    vi.stubGlobal('qoderbot', { updateBotVaults: async () => ({ ok: false, status: 409, error: { code: 'BOT_UPDATE_CONFLICT', message: 'SYNTHETIC_SECRET', retryable: true } }) });
    const conflict = await apiRequest('/api/bots/b/vaults', { method: 'POST', body: { vaultIds: ['v'] }, revision: 'r' }).catch(value => value);
    expect(conflict).toMatchObject({ code: 'BOT_UPDATE_CONFLICT', retryable: false, status: 409 });
    expect(conflict.message).not.toContain('SYNTHETIC_SECRET');
    vi.stubGlobal('qoderbot', { updateBotVaults: async () => ({ ok: false, status: 502, error: { code: 'UPDATE_OUTCOME_UNKNOWN', message: 'SYNTHETIC_SECRET', retryable: true } }) });
    const unknown = await apiRequest('/api/bots/b/vaults', { method: 'POST', body: { vaultIds: ['v'] }, revision: 'r' }).catch(value => value);
    expect(unknown).toMatchObject({ code: 'UPDATE_OUTCOME_UNKNOWN', retryable: false, status: 502 });
    expect(unknown.message).not.toContain('SYNTHETIC_SECRET');
    vi.stubGlobal('qoderbot', { listVaultAuthEntries: async () => ({ ok: false, status: 409, error: { code: 'VAULT_UNAVAILABLE', message: 'SYNTHETIC_SECRET', retryable: true } }) });
    const unavailable = await apiRequest('/api/vaults/v/entries', { revision: 'r' }).catch(value => value);
    expect(unavailable).toMatchObject({ code: 'VAULT_UNAVAILABLE', retryable: false, status: 409 });
    expect(unavailable.message).not.toContain('SYNTHETIC_SECRET');
  });
});