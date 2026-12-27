import { fetch as expoFetch } from 'expo/fetch';
import * as Crypto from 'expo-crypto';
import { createBusinessRuntime } from '../../../server/runtime.mjs';
import { createQcaClient } from '../../../server/qca-client.mjs';
import { createSecureCredentials } from './credentials';
import { openPatCache } from './sqlite-cache';
import { encodeMultipartFile } from './multipart';

export function createMobileRuntime() {
  return createBusinessRuntime({
    credentials: createSecureCredentials(),
    openCache: (pat: string) => openPatCache({ pat }),
    clientFor: (pat: string, signal: AbortSignal, timeoutMs = 30000) => createQcaClient({
      fetchImpl: expoFetch, pat, signal, timeoutMs,
      // Plain byte multipart: the native request body skips runtime-specific form encoding.
      encodeFileUpload: ({ buffer, filename, mimeType }: { buffer: Uint8Array; filename: string; mimeType: string }) =>
        encodeMultipartFile({ buffer, filename, mimeType, boundary: `qoderbot${Crypto.randomUUID().replace(/-/g, '')}` }),
    } as Parameters<typeof createQcaClient>[0]),
    randomUUID: () => Crypto.randomUUID(),
    hashPrompt: (text: string) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text),
  });
}