import { AppError } from './errors.mjs';

export function validateObject(value, fields = []) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))
    || Reflect.ownKeys(value).some(key => typeof key !== 'string' || !fields.includes(key))) throw new AppError('INVALID_INPUT');
  return value;
}

export function validatePage(page) {
  if (page !== undefined && (typeof page !== 'string' || !page || page.length > 16000 || !page.isWellFormed() || /\p{Cc}/u.test(page))) {
    throw new AppError('INVALID_INPUT');
  }
  return page ?? null;
}

export function validateId(id) {
  if (typeof id !== 'string' || !id || id.length > 16000 || !id.isWellFormed() || id === '.' || id === '..' || /[\p{Cc}\s/\\?#]/u.test(id)) {
    throw new AppError('INVALID_INPUT');
  }
  try { encodeURIComponent(id); } catch { throw new AppError('INVALID_INPUT'); }
  return id;
}

export function validatePat(pat) {
  if (typeof pat !== 'string' || /[\r\n\0]/.test(pat) || !pat.trim() || [...pat.trim()].length > 16000) {
    throw new AppError('INVALID_INPUT');
  }
  return pat.trim();
}

export function validateCursor(cursor) {
  if (cursor !== undefined && cursor !== null
    && (typeof cursor !== 'string' || !cursor || cursor.length > 16000 || /[\r\n\0]/.test(cursor))) throw new AppError('INVALID_INPUT');
  return cursor ?? null;
}
