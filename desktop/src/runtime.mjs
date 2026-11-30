import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createDesktopCredentials } from './credentials.mjs';

export async function createDesktopRuntime({ businessRoot, dataDirectory, safeStorage, fetchImpl = fetch }) {
  const load = path => import(pathToFileURL(join(businessRoot, path)).href);
  const [{ createBusinessRuntime }, { openPatCache }, { createQcaClient }, { AppError }] = await Promise.all([
    load('server/runtime.mjs'), load('server/cache-store.mjs'), load('server/qca-client.mjs'), load('server/errors.mjs'),
  ]);
  if (!safeStorage.isEncryptionAvailable()) throw new AppError('CACHE_ERROR');
  const directory = join(dataDirectory, 'client-v1');
  const credentials = createDesktopCredentials({ directory: join(directory, 'secure'), safeStorage });
  return createBusinessRuntime({
    credentials,
    openCache: pat => openPatCache({ cacheDir: join(directory, 'cache', 'pats'), pat }),
    clientFor: (pat, signal, timeoutMs = 30000) => createQcaClient({ fetchImpl, pat, signal, timeoutMs }),
    randomUUID,
    hashPrompt: text => createHash('sha256').update(text).digest('hex'),
  });
}
