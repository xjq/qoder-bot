import { AppError } from './errors.mjs';

const DEFAULT_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173',
  'http://localhost:4000', 'http://127.0.0.1:4000', 'http://localhost:8080', 'http://127.0.0.1:8080'];
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function validateObject(value, fields = []) {
  if (!object(value) || Object.keys(value).some(key => !fields.includes(key))) throw new AppError('INVALID_INPUT');
  return value;
}

export function readPageParameter(req) {
  const page = req.query.page;
  if (page !== undefined && (typeof page !== 'string' || !page || page.length > 16000 || /[\r\n]/.test(page))) {
    throw new AppError('INVALID_INPUT');
  }
  return page ?? null;
}

export function createSecurityMiddleware({ allowedOrigins = DEFAULT_ORIGINS } = {}) {
  const origins = new Set(allowedOrigins.filter(value => {
    try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) && url.origin === value; }
    catch { return false; }
  }));
  return (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    const host = req.headers.host;
    const match = typeof host === 'string' && /^(localhost|127\.0\.0\.1|\[::1\])(?::([0-9]{1,5}))?$/i.exec(host);
    if (!match || (match[2] !== undefined && (Number(match[2]) < 1 || Number(match[2]) > 65535))) {
      return next(new AppError('FORBIDDEN_ORIGIN'));
    }
    const origin = req.headers.origin;
    if (origin !== undefined && (typeof origin !== 'string' || !origins.has(origin))) return next(new AppError('FORBIDDEN_ORIGIN'));
    if (origin) {
      res.set('Access-Control-Allow-Origin', origin);
      res.vary('Origin');
      res.set('Access-Control-Expose-Headers', 'X-QoderBot-Revision, X-QoderBot-Cache-Status, Retry-After');
    }
    if (req.method === 'OPTIONS') {
      res.set('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.set('Access-Control-Allow-Headers', 'Content-Type, X-QoderBot-Client, X-QoderBot-Revision, Last-Event-ID');
      return res.status(204).end();
    }
    const contentType = req.headers['content-type'] ?? '';
    const isJson = /^application\/json(?:\s*;|\s*$)/i.test(contentType);
    const isMultipart = req.method === 'POST' && /^\/api\/sessions\/[^/]+\/messages\/?$/.test(req.path)
      && /^multipart\/form-data(?:\s*;|\s*$)/i.test(contentType);
    if (!['GET', 'HEAD'].includes(req.method)
      && (req.headers['x-qoderbot-client'] !== 'web' || (!isJson && !isMultipart))) {
      return next(new AppError('INVALID_INPUT'));
    }
    next();
  };
}
