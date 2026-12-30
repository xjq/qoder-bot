import { createElement } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import App from '../App.jsx';
import { server } from './mock-server.js';
import { resetMockState, setScenario } from '../mocks/handlers.js';
import { apiRequest } from '../api.js';

const id = 'agent_mock_a_star';
let revision;
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(async () => {
  resetMockState();
  ({ revision } = await apiRequest('/api/config', { method: 'POST', body: { pat: 'demo-pat-a' } }));
});
afterEach(() => { server.resetHandlers(); resetMockState(); });
afterAll(() => server.close());
const rename = name => apiRequest(`/api/bots/${id}/name`, { method: 'POST', body: { name }, revision });
const check = name => apiRequest(`/api/bots/${id}/name/check`, { method: 'POST', body: { name }, revision });

it('renames using only name, preserves full Bot and session/history, and restores in pages', async () => {
  const before = await apiRequest(`/api/bots/${id}`, { revision });
  const session = await apiRequest(`/api/bots/${id}/session`, { revision });
  const history = await apiRequest(`/api/sessions/${session.session.id}/messages`, { revision });
  expect(await rename('  新名字  ')).toEqual({ bot: { ...before.bot, name: '新名字' } });
  expect((await apiRequest('/api/bots', { revision })).items.find(bot => bot.id === id)).toEqual({ ...before.bot, name: '新名字' });
  expect(await apiRequest(`/api/bots/${id}/session`, { revision })).toEqual(session);
  expect((await apiRequest(`/api/sessions/${session.session.id}/messages`, { revision })).items).toEqual(history.items);
});

it('name/check is read-only, requires an observed target and reports archived independently', async () => {
  expect(await check('星星助手 A')).toMatchObject({ confirmed: false, archived: false });
  expect(await check('不应写入')).toMatchObject({ bot: { name: '星星助手 A' }, confirmed: false });
  await rename('已观察');
  expect(await check(' 已观察 ')).toMatchObject({ bot: { name: '已观察' }, confirmed: true, archived: false });
  expect(await check('另一个')).toMatchObject({ bot: { name: '已观察' }, confirmed: false });
  await apiRequest(`/api/bots/${id}`, { method: 'DELETE', body: {}, revision });
  expect(await check('已观察')).toMatchObject({ archived: true, confirmed: false });
});

it.each(['', ' ', '😀'.repeat(101), 'a\u0001b', 'a\u0085b', '\ud800', '\udc00', 123])('rejects invalid name on write and check without changing Bot %j', async value => {
  await expect(rename(value)).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
  await expect(check(value)).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
  expect(await apiRequest(`/api/bots/${id}`, { revision })).toMatchObject({ bot: { name: '星星助手 A' } });
});

it('accepts 100 Unicode code points and rejects extra UI/system fields on both routes', async () => {
  expect(await rename('😀'.repeat(100))).toMatchObject({ bot: { name: '😀'.repeat(100) } });
  for (const suffix of ['name', 'name/check']) {
    for (const extra of [{ system: 'not accepted' }, { avatar: { shape: 'star', color: 'blue' } }, { group: null }]) {
      await expect(apiRequest(`/api/bots/${id}/${suffix}`, { method: 'POST', body: { name: '新名字', ...extra }, revision })).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
    }
  }
});

it('App saves inline through the independent MSW route while keeping the live session and draft', async () => {
  const requests = [];
  const observe = ({ request }) => requests.push({ path: new URL(request.url).pathname, method: request.method, signal: request.signal, body: request.method === 'POST' ? request.clone().json() : null });
  server.events.on('request:start', observe);
  try {
    render(createElement(App));
    await userEvent.click(await screen.findByRole('button', { name: '打开 Bot 星星助手 A' }));
    await screen.findByText('从一个小目标开始。');
    const draft = screen.getByRole('textbox', { name: '消息' });
    await waitFor(() => expect(draft).not.toBeDisabled());
    await userEvent.type(draft, '保留的草稿');
    const stream = requests.find(request => request.path.endsWith('/stream'));
    fireEvent.contextMenu(screen.getByRole('button', { name: `打开 Bot 星星助手 A` }), { clientX: 160, clientY: 240 });
    await userEvent.click(screen.getByRole('menuitem', { name: '重命名' }));
    const input = screen.getByRole('textbox', { name: '重命名 Bot 星星助手 A' });
    await userEvent.clear(input);
    await userEvent.type(input, '新星助手{Enter}');
    expect(await screen.findByRole('button', { name: '打开 Bot 新星助手' })).toHaveAttribute('aria-current', 'page');
    // 顶部 Bot 胶囊随当前 Bot 重命名即时同步更新。
    expect(within(screen.getByRole('region', { name: '聊天区域' })).getByRole('button', { name: '新星助手 属性' })).toBeInTheDocument();
    expect(draft).toHaveValue('保留的草稿');
    expect(stream.signal.aborted).toBe(false);
    expect(requests.filter(request => request.path.endsWith('/stream'))).toHaveLength(1);
    expect(requests.filter(request => request.path.endsWith('/session'))).toHaveLength(1);
    const writes = requests.filter(request => request.path.endsWith('/name'));
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ path: '/api/bots/agent_mock_a_star/name', method: 'POST' });
    expect(await writes[0].body).toEqual({ name: '新星助手' });
  } finally { server.events.removeListener('request:start', observe); }
});

it('requires current revision, isolates identities, and does not treat cache failure as rename failure', async () => {
  setScenario('cache-error');
  expect(await rename('仅A')).toMatchObject({ bot: { name: '仅A' }, cacheWarning: 'CACHE_ERROR' });
  setScenario('normal');
  const b = await apiRequest('/api/config', { method: 'POST', body: { pat: 'demo-pat-b' } });
  await expect(rename('旧请求')).rejects.toMatchObject({ code: 'CONFIG_CHANGED' });
  expect((await apiRequest('/api/bots', { revision: b.revision })).items.map(bot => bot.name)).toEqual(['星星助手 B', '灵感兔 B']);
  ({ revision } = await apiRequest('/api/config', { method: 'POST', body: { pat: 'demo-pat-a' } }));
  expect(await apiRequest(`/api/bots/${id}`, { revision })).toMatchObject({ bot: { name: '仅A' } });
});
