import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from '../uuid.js';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// 与服务端 server/bot-format.mjs 的校验保持一致
const SERVER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

afterEach(() => vi.unstubAllGlobals());

describe('非安全上下文 UUID 回退', () => {
  it('安全上下文优先使用 crypto.randomUUID', () => {
    const spy = vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    expect(randomUUID()).toBe('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    spy.mockRestore();
  });

  it('randomUUID 缺失时用 getRandomValues 拼装合法 UUID v4', () => {
    const real = globalThis.crypto;
    vi.stubGlobal('crypto', { getRandomValues: array => real.getRandomValues(array) });
    const id = randomUUID();
    expect(id).toMatch(UUID_V4);
    expect(id).toMatch(SERVER_UUID);
  });

  it('回退生成的 ID 连续调用不重复', () => {
    const real = globalThis.crypto;
    vi.stubGlobal('crypto', { getRandomValues: array => real.getRandomValues(array) });
    const ids = new Set(Array.from({ length: 200 }, () => randomUUID()));
    expect(ids.size).toBe(200);
  });

  it('crypto 完全不可用时抛出明确错误而非静默返回弱 ID', () => {
    vi.stubGlobal('crypto', undefined);
    expect(() => randomUUID()).toThrow();
  });
});