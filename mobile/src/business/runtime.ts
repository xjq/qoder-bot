import { fetch as expoFetch } from 'expo/fetch';
import * as Crypto from 'expo-crypto';
import { createBusinessRuntime } from '../../../server/runtime.mjs';
import { createQcaClient } from '../../../server/qca-client.mjs';
import { createSecureCredentials } from './credentials';
import { openPatCache } from './sqlite-cache';

export function createMobileRuntime() {
  return createBusinessRuntime({
    credentials: createSecureCredentials(),
    openCache: (pat: string) => openPatCache({ pat }),
    clientFor: (pat: string, signal: AbortSignal, timeoutMs = 30000) => createQcaClient({
      fetchImpl: expoFetch, pat, signal, timeoutMs,
    } as Parameters<typeof createQcaClient>[0]),
    randomUUID: () => Crypto.randomUUID(),
    hashPrompt: (text: string) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text),
  });
}