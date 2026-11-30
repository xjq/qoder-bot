import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, relative, resolve } from 'node:path';

const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const reject = (res, status, message) => {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify({ error: { code: status === 403 ? 'FORBIDDEN_ORIGIN' : 'CLOUD_ERROR', message, retryable: status >= 500 } }));
};

export async function createFrontendServer({ root, port = 8080 }) {
  const directory = resolve(root);
  const server = createServer(async (req, res) => {
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; frame-src 'none'; form-action 'none'; frame-ancestors 'none'");
    const activePort = server.address().port;
    const hosts = [`127.0.0.1:${activePort}`, `localhost:${activePort}`];
    const origin = `http://127.0.0.1:${activePort}`;
    if (!hosts.includes(req.headers.host?.toLowerCase())) return reject(res, 403, '请求来源不允许');
    if (req.headers.origin !== undefined && !hosts.map(host => `http://${host}`).includes(req.headers.origin)) return reject(res, 403, '请求来源不允许');
    let url;
    try { url = new URL(req.url, origin); } catch { return reject(res, 400, '请求路径无效'); }
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return reject(res, 404, '桌面业务仅允许 IPC');
    if (!['GET', 'HEAD'].includes(req.method)) return reject(res, 405, '静态资源不允许写入');
    let filename;
    try {
      const decoded = decodeURIComponent(url.pathname);
      if (/[\\\0]/.test(decoded)) return reject(res, 403, '请求路径不允许');
      filename = resolve(directory, `.${decoded}`);
      if (relative(directory, filename).startsWith('..')) return reject(res, 403, '请求路径不允许');
      const file = await stat(filename).catch(() => null);
      if (!file?.isFile()) {
        if (extname(filename)) return reject(res, 404, '静态资源不存在');
        filename = join(directory, 'index.html');
      }
      const body = await readFile(filename);
      res.writeHead(200, { 'Content-Type': mime[extname(filename)] || 'application/octet-stream', 'Content-Length': body.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch { reject(res, 500, '前端资源不可用'); }
  });
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(port, '127.0.0.1', resolveListen);
  });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: async () => { server.closeAllConnections(); await new Promise(resolveClose => server.close(resolveClose)); },
  };
}
