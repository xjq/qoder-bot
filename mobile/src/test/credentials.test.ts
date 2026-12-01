jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    __store: store,
    getItemAsync: jest.fn(async (key: string) => store.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => { store.set(key, value); }),
    deleteItemAsync: jest.fn(async (key: string) => { store.delete(key); }),
  };
});

import * as SecureStore from 'expo-secure-store';
import { createSecureCredentials } from '../business/credentials';

const internal = SecureStore as unknown as {
  __store: Map<string, string>;
  getItemAsync: jest.Mock;
  setItemAsync: jest.Mock;
  deleteItemAsync: jest.Mock;
};

describe('SecureStore PAT credentials', () => {
  beforeEach(() => internal.__store.clear());

  test('save, read and remove stay in the system protected store', async () => {
    const credentials = createSecureCredentials();
    await credentials.save('test-only-pat');
    await expect(credentials.read()).resolves.toBe('test-only-pat');
    await credentials.remove();
    await expect(credentials.read()).resolves.toBeNull();
    expect(internal.__store.size).toBe(0);
  });

  test('native failures are sanitized and never treated as success', async () => {
    const credentials = createSecureCredentials();
    internal.setItemAsync.mockRejectedValueOnce(new Error('native secret detail'));
    await expect(credentials.save('pat')).rejects.toMatchObject({ code: 'CACHE_ERROR' });
    internal.getItemAsync.mockRejectedValueOnce(new Error('native secret detail'));
    await expect(credentials.read()).rejects.toMatchObject({ code: 'CACHE_ERROR' });
    internal.deleteItemAsync.mockRejectedValueOnce(new Error('native secret detail'));
    await expect(credentials.remove()).rejects.toMatchObject({ code: 'CACHE_ERROR' });
  });
});