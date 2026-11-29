import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { server } from './mock-server.js';
import { resetMockState } from '../mocks/handlers.js';
import { apiRequest } from '../api.js';

const group = { id: '11111111-1111-4111-8111-111111111111', name: '工作' };
const botId = 'agent_mock_a_star';
let revision;
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(async () => {
  resetMockState();
  ({ revision } = await apiRequest('/api/config', { method: 'POST', body: { pat: 'demo-pat-a' } }));
});
afterEach(() => { server.resetHandlers(); resetMockState(); });
afterAll(() => server.close());
const move = value => apiRequest(`/api/bots/${botId}/group`, { method: 'POST', body: { group: value }, revision });

it('stores a group only on its member and restores the same shape in Bot detail and pages', async () => {
  expect(await move(group)).toMatchObject({ bot: { id: botId, avatar: { shape: 'star', color: 'blue' }, group } });
  expect(await apiRequest(`/api/bots/${botId}`, { revision })).toMatchObject({ bot: { group }, archived: false });
  expect((await apiRequest('/api/bots', { revision })).items.find(bot => bot.id === botId).group).toEqual(group);
  expect(await move(null)).toMatchObject({ bot: { group: null } });
});

it('checks report success only for an observed target and never send a second update', async () => {
  const check = value => apiRequest(`/api/bots/${botId}/group/check`, { method: 'POST', body: { group: value }, revision });
  expect(await check(null)).toMatchObject({ confirmed: false, archived: false });
  await move(group);
  expect(await check(group)).toMatchObject({ confirmed: true, bot: { group } });
  expect(await check(null)).toMatchObject({ confirmed: false, bot: { group } });
});

it('new Bot creation defaults to ungrouped and rejects assigning a group in the creation request', async () => {
  const body = { name: '新助手', system: 'TEST ONLY', avatar: { shape: 'star', color: 'blue' }, operationId: 'create-group-test' };
  expect(await apiRequest('/api/bots', { method: 'POST', body, revision })).toMatchObject({ bot: { group: null } });
  await expect(apiRequest('/api/bots', { method: 'POST', body: { ...body, group }, revision })).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
});

it.each([{}, { id: 'not-uuid', name: '工作' }, { id: group.id, name: '' }, { id: group.id, name: '未分组' }, { id: group.id, name: 'a\u0085b' }, { id: group.id, name: '\ud800' }, { ...group, url: 'javascript:bad' }])('rejects invalid group metadata without altering the Bot %#', async value => {
  await expect(move(value)).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
  expect(await apiRequest(`/api/bots/${botId}`, { revision })).toMatchObject({ bot: { group: null } });
});

it('retains A grouping on reconnect but exposes no A group to identity B', async () => {
  await move(group);
  await apiRequest('/api/config', { method: 'DELETE' });
  const b = await apiRequest('/api/config', { method: 'POST', body: { pat: 'demo-pat-b' } });
  expect((await apiRequest('/api/bots', { revision: b.revision })).items.every(bot => bot.group === null)).toBe(true);
  const a = await apiRequest('/api/config', { method: 'POST', body: { pat: 'demo-pat-a' } });
  expect(await apiRequest(`/api/bots/${botId}`, { revision: a.revision })).toMatchObject({ bot: { group } });
});
