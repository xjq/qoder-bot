import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { AppError } from '../../server/errors.mjs';

function validPat(pat) {
  return typeof pat === 'string' && pat.length > 0 && pat.length <= 16000
    && !/[\s\x00-\x1f\x7f]/u.test(pat);
}

export function createDesktopCredentials({ directory, safeStorage }) {
  if (typeof directory !== 'string' || !isAbsolute(directory)) throw new AppError('CACHE_ERROR');
  const filename = join(directory, 'pat.bin');
  function protectedStorage() {
    if (!safeStorage?.isEncryptionAvailable()) throw new AppError('CACHE_ERROR');
  }
  function guarded(action) {
    try { return action(); } catch { throw new AppError('CACHE_ERROR'); }
  }
  return Object.freeze({
    read() {
      return guarded(() => {
        protectedStorage();
        let stat;
        try { stat = lstatSync(filename); } catch (error) {
          if (error.code === 'ENOENT') return null;
          throw error;
        }
        if (!stat.isFile() || stat.size === 0 || stat.size > 1024 * 1024) throw new AppError('CACHE_ERROR');
        const pat = safeStorage.decryptString(readFileSync(filename));
        if (!validPat(pat)) throw new AppError('CACHE_ERROR');
        return pat;
      });
    },
    save(pat) {
      return guarded(() => {
        protectedStorage();
        if (!validPat(pat)) throw new AppError('CACHE_ERROR');
        const encrypted = safeStorage.encryptString(pat);
        if (!Buffer.isBuffer(encrypted) || !encrypted.length || encrypted.length > 1024 * 1024) throw new AppError('CACHE_ERROR');
        mkdirSync(directory, { recursive: true });
        const temporary = join(directory, `pat.${randomUUID()}.tmp`);
        let created = false;
        let descriptor;
        try {
          // Mark ownership before writing so even partial writes are cleaned up.
          descriptor = openSync(temporary, 'wx');
          created = true;
          writeFileSync(descriptor, encrypted);
          closeSync(descriptor);
          descriptor = undefined;
          renameSync(temporary, filename);
          created = false;
        } finally {
          try { if (descriptor !== undefined) closeSync(descriptor); }
          finally { if (created) unlinkSync(temporary); }
        }
      });
    },
    remove() {
      return guarded(() => {
        try { unlinkSync(filename); } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      });
    },
  });
}
