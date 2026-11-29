import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useBotGroups } from '../useBotGroups.js';

const group = { id: '11111111-1111-4111-8111-111111111111', name: '工作' };
const a = { id: 'a', name: '甲', avatar: { shape: 'star', color: 'blue' }, group: null };
const b = { ...a, id: 'b', name: '乙' };
const deferred = () => { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; };
const json = value => Response.json(value, { headers: { 'X-QoderBot-Revision': 'r' } });
let calls, updated, handler;
beforeEach(() => {
  calls = []; updated = [];
  vi.stubGlobal('fetch', (url, options) => {
    const path = new URL(url).pathname;
    calls.push({ path, method: options.method, body: options.body ? JSON.parse(options.body) : null });
    return handler(path, options);
  });
});
afterEach(() => vi.unstubAllGlobals());
const mount = () => renderHook(() => useBotGroups('r', bot => updated.push(bot), () => {}, () => {}));

it('treats a noncanonical proxy 502 as unknown and refuses a second write before checking', async () => {
  handler = () => Promise.resolve(new Response('<html>proxy failed</html>', { status: 502, headers: { 'Content-Type': 'text/html' } }));
  const view = mount();
  await act(() => view.result.current.move(a, group));
  expect(view.result.current.movingIds).toContain('a');
  expect(view.result.current.unknown).toBe(true);
  await act(() => view.result.current.move(a, group));
  expect(calls.filter(call => call.path.endsWith('/group'))).toHaveLength(1);
});

it('normalized null is display-only and cannot substitute for strict server removal confirmation', async () => {
  handler = path => path.endsWith('/group')
    ? Promise.resolve(Response.json({ error: { code: 'UPDATE_OUTCOME_UNKNOWN', retryable: false } }, { status: 502 }))
    : Promise.resolve(json({ bot: a, archived: false, confirmed: false }));
  const view = mount();
  await act(() => view.result.current.move({ ...a, group }, null));
  await act(() => view.result.current.check(a));
  expect(updated).toEqual([]);
  expect(view.result.current.unknown).toBe(true);
  expect(calls.at(-1)).toEqual({ path: '/api/bots/a/group/check', method: 'POST', body: { group: null } });
});

it('a late failed move updates its own record without replacing another Bot dialog', async () => {
  const pending = deferred(); handler = () => pending.promise;
  const view = mount();
  act(() => view.result.current.open(a));
  let moving;
  act(() => { moving = view.result.current.move(a, group); });
  act(() => { view.result.current.close(); view.result.current.open(b); });
  await act(async () => { pending.resolve(Response.json({ error: { code: 'CLOUD_FORBIDDEN', retryable: false } }, { status: 403 })); await moving; });
  expect(view.result.current.moving.id).toBe('b');
  expect(view.result.current.error).toBeUndefined();
});

it('late confirmation does not close a different Bot dialog', async () => {
  const pending = deferred();
  handler = path => path.endsWith('/group')
    ? Promise.resolve(Response.json({ error: { code: 'UPDATE_OUTCOME_UNKNOWN', retryable: false } }, { status: 502 }))
    : pending.promise;
  const view = mount();
  act(() => view.result.current.open(a));
  await act(() => view.result.current.move(a, group));
  let checking;
  act(() => { checking = view.result.current.check(a); });
  act(() => { view.result.current.close(); view.result.current.open(b); });
  await act(async () => { pending.resolve(json({ bot: { ...a, group }, archived: false, confirmed: true })); await checking; });
  expect(updated).toEqual([{ ...a, group }]);
  expect(view.result.current.moving.id).toBe('b');
});

it('opaque Bot IDs cannot mutate the pending-record object prototype', async () => {
  const pending = deferred(); handler = () => pending.promise;
  const view = mount();
  let moving;
  act(() => { moving = view.result.current.move({ ...a, id: '__proto__' }, group); });
  await waitFor(() => expect(view.result.current.movingIds).toContain('__proto__'));
  await act(async () => { pending.resolve(json({ bot: { ...a, id: '__proto__', group } })); await moving; });
});
