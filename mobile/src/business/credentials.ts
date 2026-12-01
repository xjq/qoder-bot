import * as SecureStore from 'expo-secure-store';
import { AppError } from '../../../server/errors.mjs';

const PAT_KEY = 'qoderbot.pat';

export interface Credentials {
  read(): Promise<string | null>;
  save(pat: string): Promise<void>;
  remove(): Promise<void>;
}

export function createSecureCredentials(): Credentials {
  return {
    async read() {
      try { return await SecureStore.getItemAsync(PAT_KEY); } catch { throw new AppError('CACHE_ERROR'); }
    },
    async save(pat) {
      try { await SecureStore.setItemAsync(PAT_KEY, pat); } catch { throw new AppError('CACHE_ERROR'); }
    },
    async remove() {
      try { await SecureStore.deleteItemAsync(PAT_KEY); } catch { throw new AppError('CACHE_ERROR'); }
    },
  };
}